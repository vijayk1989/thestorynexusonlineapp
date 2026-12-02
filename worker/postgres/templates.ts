import type { Client } from "pg";
import { maxTemplatesImportBytes, readTemplate, type WorkspaceTemplate } from "../../src/features/postgres/savedWritingData";
import { asRecord, uuidSource } from "../../src/features/postgres/writingData";
import { ApiError, json, readBody } from "./http";

const templatePath = new RegExp(`^/api/templates/(${uuidSource})$`, "i");
const templateFields = 'id, name, content, template_type AS "templateType", created_at AS "createdAt"';

async function listTemplates(client: Client, writer: string) {
    const { rows } = await client.query<WorkspaceTemplate>(
        `SELECT ${templateFields} FROM workspace_templates WHERE owner_id = $1 ORDER BY lower(name), id`, [writer],
    );
    return rows;
}

async function importTemplates(client: Client, request: Request, writer: string) {
    if (request.method !== "POST") throw new ApiError(405, "Method not allowed.");
    const { templates } = await readBody(request, maxTemplatesImportBytes);
    if (!Array.isArray(templates) || templates.length > 1_000) throw new ApiError(400, "Choose a JSON array with up to 1,000 templates.");
    const records = templates.flatMap((value) => {
        const record = asRecord(value);
        if (!record || record.isSystem === true) return [];
        try {
            return [readTemplate(record)];
        } catch {
            return [];
        }
    });
    const result = await client.query(`INSERT INTO workspace_templates (owner_id, name, content, template_type)
        SELECT $1, t.name, t.content, t."templateType"
        FROM jsonb_to_recordset($2::jsonb) AS t(name text, content text, "templateType" text)
        ON CONFLICT (owner_id, lower(name)) DO NOTHING`, [writer, JSON.stringify(records)]);
    return json({ imported: result.rowCount, skipped: templates.length - result.rowCount, templates: await listTemplates(client, writer) });
}

export async function handleTemplates(client: Client, request: Request, path: string, writer: string) {
    if (path === "/api/templates/import") return importTemplates(client, request, writer);
    const id = templatePath.exec(path)?.[1];
    if (!id && path !== "/api/templates") throw new ApiError(404, "Endpoint not found.");
    if (!id && request.method === "GET") return json(await listTemplates(client, writer));
    if (id && request.method === "DELETE") {
        const result = await client.query("DELETE FROM workspace_templates WHERE owner_id = $1 AND id = $2", [writer, id]);
        if (!result.rowCount) throw new ApiError(404, "Template not found.");
        return json({});
    }
    if (request.method !== (id ? "PUT" : "POST")) throw new ApiError(405, "Method not allowed.");
    const body = await readBody(request, 512 * 1024);
    let input: ReturnType<typeof readTemplate>;
    try {
        input = readTemplate(body);
    } catch (error) {
        throw new ApiError(400, (error as Error).message);
    }
    try {
        const parameters = [writer, input.name, input.content, input.templateType];
        const { rows: [saved] } = id ? await client.query<WorkspaceTemplate>(
            `UPDATE workspace_templates SET name = $2, content = $3, template_type = $4
             WHERE owner_id = $1 AND id = $5 RETURNING ${templateFields}`, [...parameters, id],
        ) : await client.query<WorkspaceTemplate>(
            `INSERT INTO workspace_templates (owner_id, name, content, template_type) VALUES ($1, $2, $3, $4)
             RETURNING ${templateFields}`, parameters,
        );
        if (!saved) throw new ApiError(404, "Template not found.");
        return json(saved, id ? 200 : 201);
    } catch (error) {
        if (asRecord(error)?.code === "23505") throw new ApiError(409, "A template with this name already exists.");
        throw error;
    }
}
