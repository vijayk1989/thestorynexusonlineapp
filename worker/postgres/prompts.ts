import type { Client } from "pg";
import { defaultTypes, readPromptInput, type PromptDefaultType, type WorkspacePrompt } from "../../src/features/postgres/promptData";
import { ApiError, json, readBody } from "./http";

const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const promptPath = new RegExp(`^/api/prompts/(${uuid})$`, "i");
const uuidPattern = new RegExp(`^${uuid}$`, "i");
const defaultPath = /^\/api\/prompts\/defaults\/(\w+)$/;
const promptFields = `details || jsonb_build_object('id', id, 'name', name, 'promptType', prompt_type, 'createdAt', created_at)`;
const maxPromptFileBytes = 8 * 1024 * 1024;

function readPrompt(value: unknown) {
    try {
        const { name, promptType, ...details } = readPromptInput(value);
        return { name, promptType, details };
    } catch (error) {
        throw new ApiError(400, (error as Error).message);
    }
}

async function library(client: Client, owner: string) {
    const { rows: [row] } = await client.query(
        `SELECT COALESCE((SELECT jsonb_agg(${promptFields} ORDER BY name, id) FROM workspace_prompts WHERE owner_id = $1), '[]') AS prompts,
                COALESCE((SELECT jsonb_object_agg(prompt_type, prompt_id) FROM workspace_prompt_defaults WHERE owner_id = $1), '{}') AS defaults`,
        [owner],
    );
    return row;
}

async function changePrompt(client: Client, request: Request, owner: string, id?: string) {
    if (id && request.method === "DELETE") {
        const result = await client.query("DELETE FROM workspace_prompts WHERE owner_id = $1 AND id = $2", [owner, id]);
        if (!result.rowCount) throw new ApiError(404, "Prompt not found.");
        return json({});
    }
    if (request.method !== (id ? "PUT" : "POST")) throw new ApiError(405, "Method not allowed.");
    const { name, promptType, details } = readPrompt(await readBody(request, maxPromptFileBytes));
    const result = id ? await client.query<{ prompt: WorkspacePrompt }>(
        `WITH updated AS (
             UPDATE workspace_prompts SET name = $2, prompt_type = $3, details = $4
             WHERE owner_id = $1 AND id = $5 RETURNING id, prompt_type, ${promptFields} AS prompt
         ), cleared AS (
             DELETE FROM workspace_prompt_defaults d USING updated u
             WHERE d.owner_id = $1 AND d.prompt_id = u.id AND d.prompt_type <> u.prompt_type
         )
         SELECT prompt FROM updated`, [owner, name, promptType, details, id],
    ) : await client.query<{ prompt: WorkspacePrompt }>(
        `INSERT INTO workspace_prompts (owner_id, name, prompt_type, details) VALUES ($1, $2, $3, $4)
         RETURNING ${promptFields} AS prompt`, [owner, name, promptType, details],
    );
    if (!result.rows[0]) throw new ApiError(404, "Prompt not found.");
    return json(result.rows[0].prompt, id ? 200 : 201);
}

async function importPrompts(client: Client, request: Request, owner: string) {
    if (request.method !== "POST") throw new ApiError(405, "Method not allowed.");
    const { type, prompts } = await readBody(request, maxPromptFileBytes);
    if (type !== "prompts" || !Array.isArray(prompts) || prompts.length > 200) {
        throw new ApiError(400, "Choose a Story Nexus prompts JSON file with up to 200 prompts.");
    }
    const records = prompts.filter((item) => item?.promptType !== "image_gen").map(readPrompt);
    const result = await client.query(
        `INSERT INTO workspace_prompts (owner_id, name, prompt_type, details)
         SELECT $1, item.name, item."promptType", item.details
         FROM jsonb_to_recordset($2::jsonb) AS item(name text, "promptType" text, details jsonb)
         ON CONFLICT (owner_id, name) DO NOTHING`, [owner, JSON.stringify(records)],
    );
    return json({ imported: result.rowCount, skipped: prompts.length - result.rowCount, library: await library(client, owner) });
}

async function setDefault(client: Client, request: Request, owner: string, type: PromptDefaultType) {
    if (request.method !== "PUT") throw new ApiError(405, "Method not allowed.");
    const { promptId } = await readBody(request);
    if (promptId === null) {
        await client.query("DELETE FROM workspace_prompt_defaults WHERE owner_id = $1 AND prompt_type = $2", [owner, type]);
    } else {
        if (typeof promptId !== "string" || !uuidPattern.test(promptId)) throw new ApiError(400, "Invalid prompt ID.");
        const result = await client.query(
            `INSERT INTO workspace_prompt_defaults (owner_id, prompt_type, prompt_id)
             SELECT owner_id, prompt_type, id FROM workspace_prompts WHERE owner_id = $1 AND prompt_type = $2 AND id = $3
             ON CONFLICT (owner_id, prompt_type) DO UPDATE SET prompt_id = EXCLUDED.prompt_id`, [owner, type, promptId],
        );
        if (!result.rowCount) throw new ApiError(404, "Prompt not found for this default.");
    }
    return json(await library(client, owner));
}

export async function handlePrompts(client: Client, request: Request, path: string, owner: string) {
    try {
        if (path === "/api/prompts" && request.method === "GET") return json(await library(client, owner));
        if (path === "/api/prompts") return await changePrompt(client, request, owner);
        if (path === "/api/prompts/import") return await importPrompts(client, request, owner);
        const preference = defaultPath.exec(path)?.[1];
        if (preference && defaultTypes.includes(preference as PromptDefaultType)) {
            return await setDefault(client, request, owner, preference as PromptDefaultType);
        }
        const id = promptPath.exec(path)?.[1];
        if (id) return await changePrompt(client, request, owner, id);
        throw new ApiError(404, "Endpoint not found.");
    } catch (error) {
        if (error && typeof error === "object" && "code" in error) {
            if (error.code === "23505") throw new ApiError(409, "A prompt with this name already exists.");
            if (error.code === "23503") throw new ApiError(409, "The prompt changed in another tab. Try again.");
        }
        throw error;
    }
}
