import type { Client } from "pg";
import type { ChapterSummary } from "../../src/features/postgres/types";
import type { readStoryBackup } from "../../src/features/postgres/storyBackup";
import { emptyStoryContext, remapStoryContext, type StoryContextDetails, type WorkspaceStoryContextData } from "../../src/features/postgres/storyContextData";
import { uuidPattern } from "../../src/features/postgres/writingData";
import { ApiError } from "./http";

export async function loadStoryContext(client: Client, storyId: string): Promise<WorkspaceStoryContextData> {
    const { rows: [row] } = await client.query<{ details: StoryContextDetails; revision: number }>(
        "SELECT details, revision FROM workspace_story_context WHERE story_id = $1", [storyId],
    );
    return row ? { ...row.details, revision: row.revision } : { ...emptyStoryContext, revision: 0 };
}

export function applyStoryContextLinks(details: StoryContextDetails, chapters: Pick<ChapterSummary, "id" | "position">[]) {
    const chapterIds = new Map(chapters.map(({ id }) => [id, id]));
    const loreIds = new Map(details.lorebookEntries.map(({ id }) => [id, id]));
    const linked = remapStoryContext(details, chapterIds, loreIds);
    const positions = new Map(chapters.map(({ id, position }) => [id, position]));
    return { ...linked, timelineEvents: linked.timelineEvents.map((event) => ({
        ...event, chapterOrder: event.chapterId ? positions.get(event.chapterId) : event.chapterOrder,
    })) };
}

export async function importStoryContext(client: Client, storyId: string, chapterIds: Map<string, string>,
    insertedChapters: { id: string; position: number }[], backup: ReturnType<typeof readStoryBackup>) {
    const loreIds = new Map<string, string>();
    const lorebookEntries = backup.lorebookEntries.map((entry) => {
        if (!loreIds.has(entry.id)) {
            loreIds.set(entry.id, crypto.randomUUID());
            return entry;
        }
        throw new ApiError(400, "The backup contains duplicate lorebook entry IDs.");
    });
    const details = remapStoryContext({
        chapters: {},
        lorebookEntries,
        timelineEvents: backup.timelineEvents.map((event) => ({ ...event, id: crypto.randomUUID() })),
    }, chapterIds, loreIds);
    details.chapters = Object.fromEntries(insertedChapters.flatMap(({ id, position }) => {
        const { outline, notes } = backup.chapters[position - 1];
        return outline || notes ? [[id, { outline, notes }]] : [];
    }));
    if (Object.keys(details.chapters).length || details.lorebookEntries.length || details.timelineEvents.length) {
        await client.query("INSERT INTO workspace_story_context (story_id, details) VALUES ($1, $2)", [storyId, details]);
    }
}

export async function saveStoryContext(client: Client, storyId: string, update: WorkspaceStoryContextData, chapters: ChapterSummary[]) {
    const { revision, ...details } = update;
    for (const entries of [details.lorebookEntries, details.timelineEvents]) {
        const ids = new Set(entries.map(({ id }) => id));
        if (ids.size !== entries.length || [...ids].some((id) => !uuidPattern.test(id))) {
            throw new ApiError(400, "Story context records need unique IDs.");
        }
    }
    const current = await loadStoryContext(client, storyId);
    const chapterIds = new Set(chapters.map(({ id }) => id));
    if (current.revision !== revision || Object.keys(details.chapters).some((id) => !chapterIds.has(id)) ||
        details.timelineEvents.some(({ chapterId }) => chapterId && !chapterIds.has(chapterId))) {
        throw new ApiError(409, "Story context changed. Reload it before saving.");
    }
    const next = applyStoryContextLinks(details, chapters);
    const { rows: [saved] } = await client.query<{ revision: number }>(
        `INSERT INTO workspace_story_context (story_id, details) VALUES ($1, $2)
         ON CONFLICT (story_id) DO UPDATE SET details = EXCLUDED.details, revision = workspace_story_context.revision + 1
         RETURNING revision`, [storyId, next],
    );
    return { ...next, revision: saved.revision };
}

export async function detachChapterContext(client: Client, storyId: string, chapterId: string) {
    await client.query(`UPDATE workspace_story_context
        SET details = jsonb_set(details #- ARRAY['chapters', $2], '{timelineEvents}', COALESCE((
            SELECT jsonb_agg(CASE WHEN event->>'chapterId' = $2 THEN event - 'chapterId' - 'chapterOrder' ELSE event END ORDER BY position)
            FROM jsonb_array_elements(details->'timelineEvents') WITH ORDINALITY AS events(event, position)
        ), '[]')), revision = revision + 1
        WHERE story_id = $1 AND (details->'chapters' ? $2 OR EXISTS (
            SELECT 1 FROM jsonb_array_elements(details->'timelineEvents') AS event WHERE event->>'chapterId' = $2
        ))`, [storyId, chapterId]);
}
