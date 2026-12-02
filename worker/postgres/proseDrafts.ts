import type { Client } from "pg";
import { readProseDraft, type WorkspaceProseDraft } from "../../src/features/postgres/savedWritingData";
import type { readStoryBackup } from "../../src/features/postgres/storyBackup";
import { uuidPattern, uuidSource } from "../../src/features/postgres/writingData";
import { ApiError, json, readBody } from "./http";

const storyDraftsPath = new RegExp(`^/api/stories/(${uuidSource})/prose-drafts$`, "i");
const draftPath = new RegExp(`^/api/prose-drafts/(${uuidSource})$`, "i");
const draftFields = `details || jsonb_build_object('id', id, 'storyId', story_id, 'chapterId', chapter_id,
    'chapterTitle', chapter_title, 'name', name, 'content', content, 'wordCount', word_count, 'createdAt', created_at)`;

export async function loadProseDrafts(client: Client, storyId: string) {
    const { rows } = await client.query<{ draft: WorkspaceProseDraft }>(
        `SELECT ${draftFields} AS draft FROM workspace_prose_drafts WHERE story_id = $1 ORDER BY created_at DESC, id`, [storyId],
    );
    return rows.map(({ draft }) => draft);
}

export async function importProseDrafts(client: Client, storyId: string, chapters: Map<string, string>, backup: ReturnType<typeof readStoryBackup>) {
    if (!backup.drafts.length) return;
    const drafts = backup.drafts.map(({ chapterId, chapterTitle, name, content, wordCount, createdAt, ...details }) => ({
        chapterId: chapterId ? chapters.get(chapterId) : null, chapterTitle, name, content, wordCount, createdAt, details,
    }));
    await client.query(`INSERT INTO workspace_prose_drafts (story_id, chapter_id, chapter_title, name, content, word_count, details, created_at)
        SELECT $1, d."chapterId", COALESCE(c.title, d."chapterTitle"), d.name, d.content, d."wordCount", d.details, COALESCE(d."createdAt", now())
        FROM jsonb_to_recordset($2::jsonb) AS d("chapterId" uuid, "chapterTitle" text, name text, content text,
            "wordCount" integer, details jsonb, "createdAt" timestamptz)
        LEFT JOIN chapters c ON c.id = d."chapterId" AND c.story_id = $1`, [storyId, JSON.stringify(drafts)]);
}

async function storyDrafts(client: Client, request: Request, writer: string, storyId: string) {
    if (request.method === "GET") {
        const { rows: [row] } = await client.query(
            `SELECT COALESCE((SELECT jsonb_agg(${draftFields} ORDER BY created_at DESC, id)
                    FROM workspace_prose_drafts WHERE story_id = s.id), '[]') AS drafts
             FROM stories s WHERE s.id = $1 AND s.owner_id = $2`, [storyId, writer],
        );
        if (!row) throw new ApiError(404, "Story not found.");
        return json(row.drafts);
    }
    if (request.method !== "POST") throw new ApiError(405, "Method not allowed.");
    const body = await readBody(request, 4 * 1024 * 1024);
    let input: ReturnType<typeof readProseDraft>;
    try {
        input = readProseDraft(body);
    } catch (error) {
        throw new ApiError(400, (error as Error).message);
    }
    if (!input.chapterId || !uuidPattern.test(input.chapterId)) throw new ApiError(400, "Choose a chapter for this draft.");
    const { rows: [row] } = await client.query<{ draft: WorkspaceProseDraft }>(
        `INSERT INTO workspace_prose_drafts (story_id, chapter_id, chapter_title, name, content, word_count, details)
         SELECT s.id, c.id, c.title, $4, $5, $6, $7
         FROM stories s JOIN chapters c ON c.story_id = s.id AND c.id = $3
         WHERE s.id = $1 AND s.owner_id = $2 FOR KEY SHARE OF s, c RETURNING ${draftFields} AS draft`,
        [storyId, writer, input.chapterId, input.name, input.content, input.wordCount, input.details],
    );
    if (!row) throw new ApiError(404, "Story or chapter not found.");
    return json(row.draft, 201);
}

async function deleteDraft(client: Client, request: Request, writer: string, id: string) {
    if (request.method !== "DELETE") throw new ApiError(405, "Method not allowed.");
    const result = await client.query(`DELETE FROM workspace_prose_drafts d USING stories s
        WHERE d.id = $1 AND d.story_id = s.id AND s.owner_id = $2`, [id, writer]);
    if (!result.rowCount) throw new ApiError(404, "Prose draft not found.");
    return json({});
}

export function handleProseDraftRequest(client: Client, request: Request, path: string, writer: string) {
    const storyId = storyDraftsPath.exec(path)?.[1];
    if (storyId) return storyDrafts(client, request, writer, storyId);
    const id = draftPath.exec(path)?.[1];
    if (id) return deleteDraft(client, request, writer, id);
}
