import { Client } from "pg";
import { EMPTY_CHAPTER_CONTENT } from "../../src/features/chapters/utils/emptyChapterContent";
import { countWordsInText, lexicalToPlainText } from "../../src/components/editor/mainLexicalEditor/serialization/lexicalToPlainText";
import { inspectChapterContent, maxChapterContentLength, maxStoryImportBytes, readStoryBackup, readWorkspaceText,
    type StoryJsonBackup } from "../../src/features/postgres/storyBackup";
import { localWriters, type ChapterSummary, type WorkspaceStory } from "../../src/features/postgres/types";
import { ApiError, json, readBody } from "./http";
import { generateLocalWriting } from "./localGeneration";
import { handlePrompts } from "./prompts";
import { handleWritingRequest, importStoryWriting, loadStoryWriting } from "./writing";
import { handleProseDraftRequest, importProseDrafts, loadProseDrafts } from "./proseDrafts";
import { handleTemplates } from "./templates";
import { applyStoryContextLinks, detachChapterContext, importStoryContext, loadStoryContext, saveStoryContext } from "./storyContext";
import { readStoryContext } from "../../src/features/postgres/storyContextData";
import { finishGoogleSignIn, getNeonWriter, googleCallbackPath, handleNeonSession, startGoogleSignIn } from "./neonAuth";

type Env = {
    ASSETS: { fetch(request: Request): Promise<Response> };
    HYPERDRIVE: { connectionString: string };
    LOCAL_TEST_AUTH?: string;
    NEON_AUTH_BASE_URL?: string;
};

const sessionCookie = "sn_local_writer";
const storyFields = "id, title, author, language, synopsis";
const chapterSummaryFields = 'id, story_id AS "storyId", title, position';
const chapterFields = `${chapterSummaryFields}, content, revision`;
const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const uuidPattern = new RegExp(`^${uuid}$`, "i");
const story = new RegExp(`^/api/stories/(${uuid})$`, "i");
const storyExport = new RegExp(`^/api/stories/(${uuid})/export$`, "i");
const storyContext = new RegExp(`^/api/stories/(${uuid})/context$`, "i");
const storyChapters = new RegExp(`^/api/stories/(${uuid})/chapters$`, "i");
const chapterOrder = new RegExp(`^/api/stories/(${uuid})/chapters/order$`, "i");
const storyChapter = new RegExp(`^/api/stories/(${uuid})/chapters/(${uuid})$`, "i");
const chapter = new RegExp(`^/api/chapters/(${uuid})$`, "i");

function requiredText(value: unknown, label: string) {
    try {
        return readWorkspaceText(value, label);
    } catch (error) {
        throw new ApiError(400, (error as Error).message);
    }
}

function getLocalWriter(request: Request) {
    const cookie = request.headers.get("Cookie")?.split(";").map((part) => part.trim()) ?? [];
    const name = localWriters.find((writer) => cookie.includes(`${sessionCookie}=${encodeURIComponent(writer)}`));
    return name ? { id: name, name } : null;
}

async function handleLocalSession(request: Request) {
    switch (request.method) {
        case "GET": {
            return json({ mode: "local", writer: getLocalWriter(request) });
        }
        case "POST": {
            const { writer } = await readBody(request);
            const identity = localWriters.find((candidate) => candidate === writer);
            if (!identity) throw new ApiError(400, "Choose a local test writer.");
            const cookie = `${sessionCookie}=${encodeURIComponent(identity)}; Path=/api; HttpOnly; SameSite=Strict`;
            return json({ writer: { id: identity, name: identity } }, 200, { "Set-Cookie": cookie });
        }
        case "DELETE":
            return json({}, 200, {
                "Set-Cookie": `${sessionCookie}=; Max-Age=0; Path=/api; HttpOnly; SameSite=Strict`,
            });
        default:
            throw new ApiError(405, "Method not allowed.");
    }
}

async function checkStoryOwner(client: Client, storyId: string, writer: string, lock = false) {
    const result = await client.query(
        `SELECT id FROM stories WHERE id = $1 AND owner_id = $2 ${lock ? "FOR NO KEY UPDATE" : ""}`,
        [storyId, writer],
    );
    if (!result.rowCount) throw new ApiError(404, "Story not found.");
}

async function handleStories(client: Client, request: Request, writer: string) {
    if (request.method === "GET") {
        const result = await client.query(
            `SELECT ${storyFields} FROM stories WHERE owner_id = $1 ORDER BY created_at, id`,
            [writer],
        );
        return json(result.rows);
    }
    if (request.method !== "POST") throw new ApiError(405, "Method not allowed.");
    const details = await readStoryDetails(request);
    const result = await client.query(
        `INSERT INTO stories (owner_id, title, author, language, synopsis) VALUES ($1, $2, $3, $4, $5)
         RETURNING ${storyFields}`,
        [writer, ...details],
    );
    return json(result.rows[0], 201);
}

async function readStoryDetails(request: Request) {
    const { title, author, language, synopsis } = await readBody(request);
    return [
        requiredText(title, "Title"),
        requiredText(author, "Author"),
        requiredText(language, "Language"),
        typeof synopsis === "string" ? synopsis : "",
    ];
}

async function handleStory(client: Client, request: Request, storyId: string, writer: string) {
    if (request.method === "DELETE") {
        const result = await client.query("DELETE FROM stories WHERE id = $1 AND owner_id = $2", [storyId, writer]);
        if (!result.rowCount) throw new ApiError(404, "Story not found.");
        return json({});
    }
    if (request.method !== "PUT") throw new ApiError(405, "Method not allowed.");
    const details = await readStoryDetails(request);
    const result = await client.query(
        `UPDATE stories SET title = $3, author = $4, language = $5, synopsis = $6
         WHERE id = $1 AND owner_id = $2 RETURNING ${storyFields}`,
        [storyId, writer, ...details],
    );
    if (!result.rowCount) throw new ApiError(404, "Story not found.");
    return json(result.rows[0]);
}

async function listChapters(client: Client, storyId: string) {
    const result = await client.query<ChapterSummary>(
        `SELECT ${chapterSummaryFields} FROM chapters WHERE story_id = $1 ORDER BY position`,
        [storyId],
    );
    return result.rows;
}

async function inTransaction<T>(client: Client, operation: () => Promise<T>, begin = "BEGIN") {
    await client.query(begin);
    try {
        const result = await operation();
        await client.query("COMMIT");
        return result;
    } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw error;
    }
}

function changeStoryChapters<T>(client: Client, storyId: string, writer: string, change: () => Promise<T>) {
    return inTransaction(client, async () => {
        await checkStoryOwner(client, storyId, writer, true);
        return change();
    });
}

async function importStory(client: Client, request: Request, writer: string) {
    if (request.method !== "POST") throw new ApiError(405, "Method not allowed.");
    const body = await readBody(request, maxStoryImportBytes, "Story details and chapters exceed the 16 MB import limit.");
    const { importKey } = body;
    if (typeof importKey !== "string" || !uuidPattern.test(importKey)) {
        throw new ApiError(400, "Invalid story import key.");
    }
    let backup: ReturnType<typeof readStoryBackup>;
    try {
        backup = readStoryBackup(body);
    } catch (error) {
        throw new ApiError(400, (error as Error).message);
    }
    const { story: { title, author, language, synopsis }, chapters } = backup;

    return inTransaction(client, async () => {
        const { rows: [created] } = await client.query<WorkspaceStory>(
            `INSERT INTO stories (owner_id, import_key, title, author, language, synopsis) VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT (owner_id, import_key) WHERE import_key IS NOT NULL DO NOTHING RETURNING ${storyFields}`,
            [writer, importKey, title, author, language, synopsis],
        );
        if (!created) {
            const { rows: [existing] } = await client.query<WorkspaceStory>(
                `SELECT ${storyFields} FROM stories WHERE owner_id = $1 AND import_key = $2`, [writer, importKey],
            );
            if (!existing) throw new ApiError(409, "The imported story was removed. Choose the backup again.");
            return json(existing);
        }

        const chapterIds = new Map<string, string>();
        let insertedChapters: { id: string; position: number }[] = [];
        if (chapters.length) {
            const { rows } = await client.query<{ id: string; position: number }>(
                `INSERT INTO chapters (story_id, title, content, position)
                 SELECT $1, chapter.title, chapter.content, chapter.position
                 FROM unnest($2::text[], $3::text[]) WITH ORDINALITY AS chapter(title, content, position)
                 RETURNING id, position`,
                [created.id, chapters.map((chapter) => chapter.title), chapters.map((chapter) => chapter.content)],
            );
            insertedChapters = rows;
            for (const row of rows) {
                const sourceId = chapters[row.position - 1].id;
                if (sourceId) chapterIds.set(sourceId, row.id);
            }
        }
        await importStoryContext(client, created.id, chapterIds, insertedChapters, backup);
        await importStoryWriting(client, created.id, chapterIds, backup);
        await importProseDrafts(client, created.id, chapterIds, backup);
        return json(created, 201);
    });
}

async function exportStory(client: Client, request: Request, storyId: string, writer: string) {
    if (request.method !== "GET") throw new ApiError(405, "Method not allowed.");
    const { story, chapters, context, ...writing } = await inTransaction(client, async () => {
        const { rows: [story] } = await client.query<StoryJsonBackup["story"]>(
            `SELECT ${storyFields}, created_at AS "createdAt" FROM stories WHERE id = $1 AND owner_id = $2`,
            [storyId, writer],
        );
        if (!story) throw new ApiError(404, "Story not found.");
        const { rows: chapters } = await client.query<Omit<StoryJsonBackup["chapters"][number], "wordCount">>(
            `SELECT id, story_id AS "storyId", title, position AS "order", content, created_at AS "createdAt"
             FROM chapters WHERE story_id = $1 ORDER BY position`, [storyId],
        );
        const context = applyStoryContextLinks(await loadStoryContext(client, storyId),
            chapters.map(({ id, order }) => ({ id, position: order })));
        return { story, chapters, context, ...await loadStoryWriting(client, storyId), drafts: await loadProseDrafts(client, storyId) };
    }, "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const backup: StoryJsonBackup = {
        type: "story", version: "1.0", exportDate: new Date().toISOString(), story,
        chapters: chapters.map((chapter) => ({ ...chapter, ...context.chapters[chapter.id],
            wordCount: countWordsInText(lexicalToPlainText(chapter.content)) })),
        lorebookEntries: context.lorebookEntries.map((entry) => ({ ...entry, storyId })),
        timelineEvents: context.timelineEvents.map((event) => ({ ...event, storyId })),
        sceneBeats: [], ...writing,
    };
    return json(backup);
}

async function handleStoryContext(client: Client, request: Request, storyId: string, writer: string) {
    if (request.method === "GET") {
        return inTransaction(client, async () => {
            await checkStoryOwner(client, storyId, writer);
            const data = await loadStoryContext(client, storyId);
            return json({ ...applyStoryContextLinks(data, await listChapters(client, storyId)), revision: data.revision });
        }, "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    }
    if (request.method !== "PUT") throw new ApiError(405, "Method not allowed.");
    const body = await readBody(request, maxStoryImportBytes);
    let update: ReturnType<typeof readStoryContext>;
    try {
        update = readStoryContext(body);
    } catch (error) {
        throw new ApiError(400, (error as Error).message);
    }
    return changeStoryChapters(client, storyId, writer, async () => json(
        await saveStoryContext(client, storyId, update, await listChapters(client, storyId)),
    ));
}

async function handleStoryChapters(client: Client, request: Request, storyId: string, writer: string) {
    if (request.method === "GET") {
        await checkStoryOwner(client, storyId, writer);
        return json(await listChapters(client, storyId));
    }
    if (request.method !== "POST") throw new ApiError(405, "Method not allowed.");
    const title = requiredText((await readBody(request)).title, "Title");
    const chapter = await changeStoryChapters(client, storyId, writer, async () => {
        const result = await client.query(
            `INSERT INTO chapters (story_id, title, content, position)
             SELECT $1, $2, $3, COALESCE(MAX(position), 0) + 1 FROM chapters WHERE story_id = $1
             RETURNING ${chapterFields}`,
            [storyId, title, EMPTY_CHAPTER_CONTENT],
        );
        return result.rows[0];
    });
    return json(chapter, 201);
}

function readChapterIds(value: unknown) {
    if (!Array.isArray(value) || !value.every((id) => typeof id === "string" && uuidPattern.test(id))) {
        throw new ApiError(400, "Expected a list of chapter IDs.");
    }
    return value.map((id: string) => id.toLowerCase());
}

function sameOrder(rows: ChapterSummary[], ids: string[]) {
    return rows.length === ids.length && rows.every((row, index) => row.id === ids[index]);
}

async function handleChapterOrder(client: Client, request: Request, storyId: string, writer: string) {
    if (request.method !== "PUT") throw new ApiError(405, "Method not allowed.");
    const body = await readBody(request);
    const previous = readChapterIds(body.previousChapterIds);
    const ordered = readChapterIds(body.chapterIds);
    const orderedIds = new Set(ordered);
    if (orderedIds.size !== ordered.length || new Set(previous).size !== ordered.length ||
        previous.length !== ordered.length || !previous.every((id) => orderedIds.has(id))) {
        throw new ApiError(400, "The new order must include each chapter once.");
    }

    const rows = await changeStoryChapters(client, storyId, writer, async () => {
        const current = await listChapters(client, storyId);
        if (sameOrder(current, ordered)) return current;
        if (!sameOrder(current, previous)) throw new ApiError(409, "The chapter list changed in another tab.");

        await client.query(
            `UPDATE chapters SET position = ordering.position
             FROM unnest($2::uuid[]) WITH ORDINALITY AS ordering(id, position)
             WHERE chapters.story_id = $1 AND chapters.id = ordering.id AND chapters.position <> ordering.position`,
            [storyId, ordered],
        );
        return listChapters(client, storyId);
    });
    return json(rows);
}

async function deleteChapter(client: Client, request: Request, storyId: string, chapterId: string, writer: string) {
    if (request.method !== "DELETE") throw new ApiError(405, "Method not allowed.");
    const rows = await changeStoryChapters(client, storyId, writer, async () => {
        const removed = await client.query<{ position: number }>(
            "DELETE FROM chapters WHERE story_id = $1 AND id = $2 RETURNING position",
            [storyId, chapterId],
        );
        if (removed.rows[0]) {
            await detachChapterContext(client, storyId, chapterId);
            await client.query("UPDATE chapters SET position = position - 1 WHERE story_id = $1 AND position > $2", [
                storyId, removed.rows[0].position,
            ]);
        }
        return listChapters(client, storyId);
    });
    return json(rows);
}

function readChapterSave(body: Record<string, unknown>) {
    const { content, revision } = body;
    if (typeof revision !== "number" || !Number.isInteger(revision) || revision < 0 || revision >= 2_147_483_647) {
        throw new ApiError(400, "Invalid chapter revision.");
    }
    if (typeof content !== "string" || content.length > maxChapterContentLength) {
        throw new ApiError(400, "Chapter content must be a serialized Lexical document under 2 million characters.");
    }
    try {
        if (!inspectChapterContent(content).empty) return { content, revision };
    } catch {
        // Report invalid documents consistently.
    }
    throw new ApiError(400, "Invalid Lexical chapter content.");
}

async function handleChapter(client: Client, request: Request, chapterId: string, writer: string) {
    const ownedChapter = "id = $1 AND story_id IN (SELECT id FROM stories WHERE owner_id = $2)";
    if (request.method === "GET") {
        const result = await client.query(`SELECT ${chapterFields} FROM chapters WHERE ${ownedChapter}`, [chapterId, writer]);
        if (!result.rowCount) throw new ApiError(404, "Chapter not found.");
        return json(result.rows[0]);
    }
    if (request.method === "PATCH") {
        const title = requiredText((await readBody(request)).title, "Title");
        const result = await client.query(
            `UPDATE chapters SET title = $3 WHERE ${ownedChapter} RETURNING title`,
            [chapterId, writer, title],
        );
        if (!result.rowCount) throw new ApiError(404, "Chapter not found.");
        return json(result.rows[0]);
    }
    if (request.method !== "PUT") throw new ApiError(405, "Method not allowed.");

    const { content, revision } = readChapterSave(await readBody(request));
    const result = await client.query(
        `UPDATE chapters SET content = $3, revision = revision + 1
         WHERE ${ownedChapter} AND revision = $4 RETURNING revision`,
        [chapterId, writer, content, revision],
    );
    if (result.rowCount) return json(result.rows[0]);
    const existing = await client.query(`SELECT 1 FROM chapters WHERE ${ownedChapter}`, [chapterId, writer]);
    if (!existing.rowCount) throw new ApiError(404, "Chapter not found.");
    throw new ApiError(409, "This chapter changed in another tab.");
}

export default {
    async fetch(request: Request, env: Env) {
        const url = new URL(request.url);
        if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);

        try {
            const localAuth = !env.NEON_AUTH_BASE_URL && env.LOCAL_TEST_AUTH === "enabled" &&
                ["127.0.0.1", "localhost"].includes(url.hostname);
            const neonAuth = url.protocol === "https:" && env.NEON_AUTH_BASE_URL?.startsWith("https://")
                ? env.NEON_AUTH_BASE_URL : undefined;
            if (!localAuth && !neonAuth) {
                throw new ApiError(503, "Workspace authentication is unavailable.");
            }
            const origin = request.headers.get("Origin");
            if ((origin || (neonAuth && request.method !== "GET")) && origin !== url.origin) {
                throw new ApiError(403, "Origin not allowed.");
            }
            if (neonAuth) {
                if (url.pathname === "/api/session") return await handleNeonSession(request, neonAuth, url.origin);
                if (url.pathname === "/api/session/google" && request.method === "POST") {
                    return await startGoogleSignIn(neonAuth, url.origin);
                }
                if (url.pathname === googleCallbackPath && request.method === "GET") {
                    return await finishGoogleSignIn(request, neonAuth, url);
                }
            }
            if (localAuth && url.pathname === "/api/session") return await handleLocalSession(request);
            const writer = neonAuth ? await getNeonWriter(request, neonAuth, url.origin) : getLocalWriter(request);
            if (!writer) throw new ApiError(401, "Sign in to your workspace.");
            if (localAuth && ["/api/local-ai/scene-beat", "/api/local-ai/brainstorm"].includes(url.pathname)) {
                return await generateLocalWriting(request);
            }

            const client = new Client({ connectionString: env.HYPERDRIVE.connectionString, connectionTimeoutMillis: 5_000 });
            try {
                await client.connect();
                const writingRequest = handleWritingRequest(client, request, url.pathname, writer.id);
                if (writingRequest) return await writingRequest;
                const proseDraftRequest = handleProseDraftRequest(client, request, url.pathname, writer.id);
                if (proseDraftRequest) return await proseDraftRequest;
                if (/^\/api\/templates(?:\/|$)/.test(url.pathname)) return await handleTemplates(client, request, url.pathname, writer.id);
                if (/^\/api\/prompts(?:\/|$)/.test(url.pathname)) return await handlePrompts(client, request, url.pathname, writer.id);
                if (url.pathname === "/api/stories") return await handleStories(client, request, writer.id);
                if (url.pathname === "/api/stories/import") return await importStory(client, request, writer.id);
                const storyExportMatch = url.pathname.match(storyExport);
                if (storyExportMatch) return await exportStory(client, request, storyExportMatch[1], writer.id);
                const storyContextMatch = url.pathname.match(storyContext);
                if (storyContextMatch) return await handleStoryContext(client, request, storyContextMatch[1], writer.id);
                const storyMatch = url.pathname.match(story);
                if (storyMatch) return await handleStory(client, request, storyMatch[1], writer.id);
                const storyChaptersMatch = url.pathname.match(storyChapters);
                if (storyChaptersMatch) return await handleStoryChapters(client, request, storyChaptersMatch[1], writer.id);
                const chapterOrderMatch = url.pathname.match(chapterOrder);
                if (chapterOrderMatch) return await handleChapterOrder(client, request, chapterOrderMatch[1], writer.id);
                const storyChapterMatch = url.pathname.match(storyChapter);
                if (storyChapterMatch) return await deleteChapter(client, request, storyChapterMatch[1], storyChapterMatch[2], writer.id);
                const chapterMatch = url.pathname.match(chapter);
                if (chapterMatch) return await handleChapter(client, request, chapterMatch[1], writer.id);
                throw new ApiError(404, "Endpoint not found.");
            } finally {
                await client.end();
            }
        } catch (error) {
            if (error instanceof ApiError) return json({ error: error.message }, error.status);
            console.error("Postgres workspace request failed:", error);
            return json({ error: "The database request failed. Try again." }, 503);
        }
    },
};
