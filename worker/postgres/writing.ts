import type { Client } from "pg";
import { getResponseRules } from "../../src/features/response-rules/responseRules";
import { readWorkspaceText, type readStoryBackup } from "../../src/features/postgres/storyBackup";
import { readChatText, readDraftInput, readResponseRules, uuidPattern, uuidSource,
    type WorkspaceChat, type WorkspaceDraft } from "../../src/features/postgres/writingData";
import { ApiError, json, readBody } from "./http";

const storyWritingPath = new RegExp(`^/api/stories/(${uuidSource})/(brainstorm|prompt-drafts)$`, "i");
const itemPath = new RegExp(`^/api/(brainstorm|prompt-drafts)/(${uuidSource})$`, "i");
const storyChapters = "story_id IN (SELECT id FROM stories WHERE owner_id = $2)";
const chatFields = `id, story_id AS "storyId", chapter_id AS "chapterId", title, messages, draft_input AS "draftInput",
    prompt_id AS "promptId", universal_system_prompt_id AS "universalSystemPromptId", revision,
    created_at AS "createdAt", updated_at AS "updatedAt"`;
const draftFields = `id, story_id AS "storyId", chapter_id AS "chapterId", chapter_title AS "chapterTitle", source,
    name, content, prompt_id AS "promptId", model, created_at AS "createdAt", updated_at AS "updatedAt"`;

function validated<T>(action: () => T): T {
    try {
        return action();
    } catch (error) {
        throw new ApiError(400, (error as Error).message);
    }
}

export async function loadStoryWriting(client: Client, storyId: string) {
    const { rows: aiChats } = await client.query<WorkspaceChat>(
        `SELECT ${chatFields} FROM workspace_brainstorm_chats WHERE story_id = $1 ORDER BY created_at, id`, [storyId],
    );
    const { rows: promptDrafts } = await client.query<WorkspaceDraft>(
        `SELECT ${draftFields} FROM workspace_prompt_drafts WHERE story_id = $1 ORDER BY created_at, id`, [storyId],
    );
    return { aiChats: aiChats.map(({ revision, ...record }) => record), promptDrafts };
}

export async function importStoryWriting(client: Client, storyId: string, chapters: Map<string, string>, backup: ReturnType<typeof readStoryBackup>) {
    if (backup.aiChats.length) {
        const chats = backup.aiChats.map((chat) => ({ ...chat, chapterId: chapters.get(chat.chapterId) ?? null }));
        await client.query(`INSERT INTO workspace_brainstorm_chats (story_id, chapter_id, title, messages, draft_input, prompt_id,
            universal_system_prompt_id, created_at, updated_at)
            SELECT $1, c."chapterId", c.title, c.messages, c."draftInput", c."promptId", c."universalSystemPromptId",
                   COALESCE(c."createdAt", now()), COALESCE(c."updatedAt", c."createdAt", now())
            FROM jsonb_to_recordset($2::jsonb) AS c("chapterId" uuid, title text, messages jsonb, "draftInput" text,
                "promptId" text, "universalSystemPromptId" text, "createdAt" timestamptz, "updatedAt" timestamptz)`,
        [storyId, JSON.stringify(chats)]);
    }
    if (backup.promptDrafts.length) {
        const drafts = backup.promptDrafts.map((draft) => ({ ...draft, chapterId: chapters.get(draft.chapterId) ?? null }));
        await client.query(`INSERT INTO workspace_prompt_drafts (story_id, chapter_id, chapter_title, source, name, content, prompt_id,
            model, created_at, updated_at)
            SELECT $1, d."chapterId", d."chapterTitle", d.source, d.name, d.content, d."promptId", d.model,
                   COALESCE(d."createdAt", now()), COALESCE(d."updatedAt", d."createdAt", now())
            FROM jsonb_to_recordset($2::jsonb) AS d("chapterId" uuid, "chapterTitle" text, source text, name text, content text,
                "promptId" text, model jsonb, "createdAt" timestamptz, "updatedAt" timestamptz)`, [storyId, JSON.stringify(drafts)]);
    }
}

async function responseRules(client: Client, request: Request, writer: string) {
    if (request.method === "GET") {
        const { rows: [settings] } = await client.query("SELECT rules FROM workspace_response_rules WHERE owner_id = $1", [writer]);
        return json(settings?.rules ?? getResponseRules());
    }
    if (request.method !== "PUT") throw new ApiError(405, "Method not allowed.");
    const body = await readBody(request, 1024 * 1024);
    const rules = validated(() => readResponseRules(body.rules));
    await client.query(`INSERT INTO workspace_response_rules (owner_id, rules) VALUES ($1, $2)
        ON CONFLICT (owner_id) DO UPDATE SET rules = EXCLUDED.rules`, [writer, JSON.stringify(rules)]);
    return json(rules);
}

async function storyItems(client: Client, request: Request, writer: string, storyId: string, kind: string) {
    const chats = kind === "brainstorm";
    if (request.method === "GET") {
        const owned = await client.query("SELECT 1 FROM stories WHERE id = $1 AND owner_id = $2", [storyId, writer]);
        if (!owned.rowCount) throw new ApiError(404, "Story not found.");
        const fields = chats ? chatFields : draftFields;
        const table = chats ? "workspace_brainstorm_chats" : "workspace_prompt_drafts";
        const result = await client.query(`SELECT ${fields} FROM ${table} WHERE story_id = $1 ORDER BY updated_at DESC, id`, [storyId]);
        return json(result.rows);
    }
    if (request.method !== "POST") throw new ApiError(405, "Method not allowed.");
    const body = await readBody(request, 512 * 1024);
    if (chats) {
        const title = validated(() => readWorkspaceText(body.title ?? "New Brainstorm", "Chat title"));
        const result = await client.query(`INSERT INTO workspace_brainstorm_chats (story_id, title)
            SELECT id, $3 FROM stories WHERE id = $1 AND owner_id = $2 RETURNING ${chatFields}`, [storyId, writer, title]);
        if (!result.rowCount) throw new ApiError(404, "Story not found.");
        return json(result.rows[0], 201);
    }

    const draft = validated(() => readDraftInput(body));
    if (draft.chapterId && !uuidPattern.test(draft.chapterId)) throw new ApiError(400, "Invalid chapter ID.");
    const name = draft.content.trim().split(/\r?\n/)[0].slice(0, 80);
    const result = await client.query(`INSERT INTO workspace_prompt_drafts (story_id, chapter_id, chapter_title, source, name, content, prompt_id, model)
        SELECT s.id, c.id, c.title, $4, $5, $6, $7, $8 FROM stories s LEFT JOIN chapters c ON c.story_id = s.id AND c.id = $3
        WHERE s.id = $1 AND s.owner_id = $2 AND ($3::uuid IS NULL OR c.id IS NOT NULL) RETURNING ${draftFields}`,
        [storyId, writer, draft.chapterId, draft.source, name, draft.content, draft.promptId, draft.model]);
    if (!result.rowCount) throw new ApiError(404, "Story or chapter not found.");
    return json(result.rows[0], 201);
}

async function writeChat(client: Client, request: Request, writer: string, id: string) {
    if (request.method === "GET") {
        const result = await client.query(`SELECT ${chatFields} FROM workspace_brainstorm_chats WHERE id = $1 AND ${storyChapters}`, [id, writer]);
        if (!result.rowCount) throw new ApiError(404, "Chat not found.");
        return json(result.rows[0]);
    }
    if (request.method !== "PUT") throw new ApiError(405, "Method not allowed.");
    const body = await readBody(request, 8 * 1024 * 1024);
    const { revision } = body;
    if (typeof revision !== "number" || !Number.isInteger(revision) || revision < 0 || revision >= 2_147_483_647) {
        throw new ApiError(400, "Invalid chat revision.");
    }
    const { title, messages, draftInput, promptId, universalSystemPromptId } = validated(() => readChatText(body));
    const parameters = [id, writer, title, JSON.stringify(messages), draftInput, promptId, universalSystemPromptId, revision];
    const result = await client.query(`UPDATE workspace_brainstorm_chats SET title = $3, messages = $4, draft_input = $5,
        prompt_id = $6, universal_system_prompt_id = $7, revision = revision + 1, updated_at = now()
        WHERE id = $1 AND ${storyChapters} AND revision = $8 RETURNING ${chatFields}`, parameters);
    if (result.rowCount) return json(result.rows[0]);

    const existing = await client.query(`SELECT ${chatFields}, (
        title = $3 AND messages = $4 AND draft_input = $5 AND prompt_id IS NOT DISTINCT FROM $6
        AND universal_system_prompt_id IS NOT DISTINCT FROM $7 AND revision = $8 + 1) AS retry
        FROM workspace_brainstorm_chats WHERE id = $1 AND ${storyChapters}`, parameters);
    if (!existing.rowCount) throw new ApiError(404, "Chat not found.");
    const { retry, ...saved } = existing.rows[0];
    if (retry) return json(saved);
    throw new ApiError(409, "This chat changed in another tab. Copy any unsaved text before reloading it.");
}

async function writeDraft(client: Client, request: Request, writer: string, id: string) {
    if (request.method !== "PATCH") throw new ApiError(405, "Method not allowed.");
    const body = await readBody(request, 16 * 1024);
    const name = validated(() => readWorkspaceText(body.name, "Draft name"));
    const result = await client.query(`UPDATE workspace_prompt_drafts SET name = $3, updated_at = now()
        WHERE id = $1 AND ${storyChapters} RETURNING ${draftFields}`, [id, writer, name]);
    if (!result.rowCount) throw new ApiError(404, "Prompt draft not found.");
    return json(result.rows[0]);
}

export function handleWritingRequest(client: Client, request: Request, path: string, writer: string): Promise<Response> | undefined {
    if (path === "/api/response-rules") return responseRules(client, request, writer);
    const storyRoute = storyWritingPath.exec(path);
    if (storyRoute) return storyItems(client, request, writer, storyRoute[1], storyRoute[2].toLowerCase());
    const route = itemPath.exec(path);
    if (!route) return;
    const chat = route[1].toLowerCase() === "brainstorm";
    const id = route[2];
    if (request.method !== "DELETE") return chat ? writeChat(client, request, writer, id) : writeDraft(client, request, writer, id);
    return (async () => {
        const table = chat ? "workspace_brainstorm_chats" : "workspace_prompt_drafts";
        const result = await client.query(`DELETE FROM ${table} WHERE id = $1 AND ${storyChapters}`, [id, writer]);
        if (!result.rowCount) throw new ApiError(404, "Item not found.");
        return json({});
    })();
}
