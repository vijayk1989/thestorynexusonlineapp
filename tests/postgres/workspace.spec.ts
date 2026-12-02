import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { EMPTY_CHAPTER_CONTENT } from "../../src/features/chapters/utils/emptyChapterContent";
import type { StoryJsonBackup } from "../../src/features/postgres/storyBackup";
import type { WorkspaceStoryContextData } from "../../src/features/postgres/storyContextData";
import type { ChapterSummary, LocalWriter, WorkspaceChapter, WorkspaceStory } from "../../src/features/postgres/types";

async function signIn(api: APIRequestContext, writer: LocalWriter = "Writer One") {
    const response = await api.post("/api/session", { data: { writer } });
    expect(response.ok(), await response.text()).toBe(true);
}

async function createChapter(api: APIRequestContext) {
    const storyResponse = await api.post("/api/stories", {
        data: { title: "Integration story", author: "Test author", language: "English" },
    });
    expect(storyResponse.status(), await storyResponse.text()).toBe(201);
    const story: WorkspaceStory = await storyResponse.json();
    return { story, chapter: await appendChapter(api, story.id, "Chapter 1") };
}

async function appendChapter(api: APIRequestContext, storyId: string, title: string) {
    const chapterResponse = await api.post(`/api/stories/${storyId}/chapters`, { data: { title } });
    expect(chapterResponse.status(), await chapterResponse.text()).toBe(201);
    return await chapterResponse.json() as WorkspaceChapter;
}

function serializedProse(text: string) {
    const state = JSON.parse(EMPTY_CHAPTER_CONTENT);
    state.root.children[0].children = [
        { type: "text", version: 1, text, format: 0, detail: 0, mode: "normal", style: "" },
    ];
    return JSON.stringify(state);
}

function legacyStoryBackup() {
    const storyId = crypto.randomUUID();
    const chapter = (title: string, order: number, content: string) => ({
        id: crypto.randomUUID(), storyId, title, order, content, createdAt: "2025-01-01T00:00:00.000Z", wordCount: 0,
    });
    const legacyBlocks = JSON.parse(serializedProse("Prose next to a legacy SceneBeat."));
    legacyBlocks.root.children.push({ type: "scene-beat", version: 1, sceneBeatId: crypto.randomUUID(), command: "The reveal" });
    legacyBlocks.root.children.push({ type: "asset-image", version: 1, assetId: crypto.randomUUID() });
    const formatted = JSON.parse(serializedProse("The opening line."));
    formatted.root.children[0].children[0].format = 1;
    formatted.root.children[0].type = "heading";
    formatted.root.children[0].tag = "h2";
    const opening = { ...chapter("Opening", 2, JSON.stringify(formatted, null, 2)),
        outline: { content: "Find the gate", lastUpdated: "2025-01-01T00:00:00.000Z" },
        notes: { content: "<p>Remember the <b>bell</b>.</p>", lastUpdated: "2025-01-01T00:00:00.000Z" } };
    const characterId = crypto.randomUUID();
    const locationId = crypto.randomUUID();
    return {
        version: "1.0",
        type: "story",
        exportDate: "2025-01-02T00:00:00.000Z",
        story: { id: storyId, title: `Imported story ${crypto.randomUUID()}`, author: "An author", language: "French", synopsis: "A portable story.", createdAt: "2025-01-01T00:00:00.000Z" },
        chapters: [chapter("Legacy blocks", 7, JSON.stringify(legacyBlocks)), opening, chapter("Blank", 10, "")],
        lorebookEntries: [{ id: characterId, name: "Mara", category: "character",
            metadata: { relationships: [{ targetId: locationId, type: "Visits" }] } },
        { id: locationId, name: "The Gate", category: "location" }],
        timelineEvents: [{ id: crypto.randomUUID(), chapterId: opening.id, chapterOrder: opening.order,
            title: "Find the gate", eventOrder: 1, participantIds: [characterId], locationId, relatedLorebookEntryIds: [locationId] }],
        sceneBeats: [{ command: "The reveal" }],
        aiChats: [{ draftInput: "An unfinished chat stays in the backup." }],
    };
}

test("separates accounts and accepts only one of two competing saves", async ({ request, playwright, baseURL }) => {
    expect((await request.get("/api/stories")).status()).toBe(401);
    await signIn(request);
    const { story, chapter } = await createChapter(request);
    const other = await playwright.request.newContext({ baseURL });
    try {
        await signIn(other, "Writer Two");
        const stories = await (await other.get("/api/stories")).json() as WorkspaceStory[];
        expect(stories.map((item) => item.id)).not.toContain(story.id);
        const storyChapters = `/api/stories/${story.id}/chapters`;
        const path = `/api/chapters/${chapter.id}`;
        expect((await other.get(storyChapters)).status()).toBe(404);
        expect((await other.post(storyChapters, { data: { title: "Other writer" } })).status()).toBe(404);
        expect((await other.get(path)).status()).toBe(404);
        expect((await other.put(path, { data: { content: chapter.content, revision: 0 } })).status()).toBe(404);

        const content = [serializedProse("First revision"), serializedProse("Second revision")];
        const results = await Promise.all(content.map((draft) => request.put(path, {
            data: { content: draft, revision: chapter.revision },
        })));
        const statuses = results.map((response) => response.status());
        expect([...statuses].sort()).toEqual([200, 409]);
        const saved: WorkspaceChapter = await (await request.get(path)).json();
        expect(saved.revision).toBe(chapter.revision + 1);
        expect(saved.content).toBe(content[statuses.indexOf(200)]);
    } finally {
        await other.dispose();
    }
});

function editor(page: Page) {
    return page.getByRole("textbox", { name: "Chapter editor" });
}

test("limits metadata edits to the owner and keeps chapter revisions independent", async ({ request, playwright, baseURL }) => {
    await signIn(request);
    const { story, chapter } = await createChapter(request);
    const storyPath = `/api/stories/${story.id}`;
    const chapterPath = `/api/chapters/${chapter.id}`;
    const details = { title: "Revised story", author: "Revised author", language: "French", synopsis: "A new synopsis." };
    const other = await playwright.request.newContext({ baseURL });
    try {
        await signIn(other, "Writer Two");
        expect((await other.put(storyPath, { data: details })).status()).toBe(404);
        expect((await other.patch(chapterPath, { data: { title: "Other writer" } })).status()).toBe(404);
    } finally {
        await other.dispose();
    }

    expect((await request.patch(chapterPath, { data: { title: " " } })).status()).toBe(400);
    expect((await request.put(storyPath, { data: { ...details, author: "" } })).status()).toBe(400);
    const updated = await request.put(storyPath, { data: details });
    expect(updated.status(), await updated.text()).toBe(200);
    expect(await updated.json()).toEqual({ id: story.id, ...details });

    const content = serializedProse("Saved during a rename.");
    const [save, rename] = await Promise.all([
        request.put(chapterPath, { data: { content, revision: chapter.revision } }),
        request.patch(chapterPath, { data: { title: "Revised chapter", content: "ignored", revision: 50 } }),
    ]);
    expect(save.status(), await save.text()).toBe(200);
    expect(rename.status(), await rename.text()).toBe(200);
    expect(await (await request.get(chapterPath)).json()).toEqual({
        ...chapter, title: "Revised chapter", content, revision: chapter.revision + 1,
    });
});

test("edits story details and renames an open chapter during autosave", async ({ page }) => {
    await signIn(page.request);
    const { story, chapter } = await createChapter(page.request);
    const workspaceUrl = `/?story=${story.id}&chapter=${chapter.id}`;
    await page.goto(workspaceUrl);
    await expect(editor(page)).toBeVisible();

    await page.route(`**/api/stories/${story.id}`, (route) =>
        route.fulfill({ status: 503, json: { error: "Temporary database outage" } }), { times: 1 });
    await page.getByRole("button", { name: "Edit Story", exact: true }).click();
    const storyDialog = page.getByRole("dialog", { name: "Edit Story" });
    await expect(storyDialog.getByLabel("Title", { exact: true })).toHaveValue(story.title);
    const title = `Revised story ${crypto.randomUUID()}`;
    await storyDialog.getByLabel("Title", { exact: true }).fill(title);
    await storyDialog.getByLabel("Author", { exact: true }).fill("Revised author");
    await storyDialog.getByRole("combobox", { name: "Language" }).click();
    await page.getByRole("option", { name: "French", exact: true }).click();
    await storyDialog.getByLabel("Synopsis", { exact: true }).fill("A new synopsis.");
    await storyDialog.getByRole("button", { name: "Save Changes", exact: true }).click();
    await expect(storyDialog.getByRole("alert")).toHaveText("Temporary database outage");
    await expect(storyDialog.getByLabel("Title", { exact: true })).toHaveValue(title);
    await storyDialog.getByRole("button", { name: "Save Changes", exact: true }).click();
    await expect(storyDialog).toBeHidden();
    const currentStory = page.getByLabel("Story", { exact: true }).locator("option:checked");
    await expect(currentStory).toHaveText(title);

    let releaseSave: () => void;
    const heldSave = new Promise<void>((resolve) => { releaseSave = resolve; });
    const chapterPath = `/api/chapters/${chapter.id}`;
    await page.route(`**${chapterPath}`, async (route) => {
        if (route.request().method() === "PUT") await heldSave;
        await route.continue();
    });
    const prose = "The name changes while this text saves.";
    try {
        const started = page.waitForRequest((request) => request.url().endsWith(chapterPath) && request.method() === "PUT");
        await editor(page).fill(prose);
        await started;
        await page.getByRole("button", { name: `Rename chapter 1. ${chapter.title}`, exact: true }).click();
        const rename = page.getByRole("dialog", { name: "Rename Chapter" });
        await expect(rename.getByLabel("Title", { exact: true })).toHaveValue(chapter.title);
        await rename.getByLabel("Title", { exact: true }).fill("A new chapter title");
        await rename.getByRole("button", { name: "Save Changes", exact: true }).click();
        await expect(rename).toBeHidden();
        await expect(page.getByRole("main").getByText("A new chapter title", { exact: true })).toBeVisible();
        await expect(editor(page)).toHaveText(prose);
    } finally {
        releaseSave();
    }

    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
    await page.reload();
    await expect(currentStory).toHaveText(title);
    await expect(page.getByRole("button", { name: "1. A new chapter title", exact: true })).toBeVisible();
    await expect(editor(page)).toHaveText(prose);
    await page.getByRole("button", { name: "Edit Story", exact: true }).click();
    await expect(storyDialog.getByLabel("Author", { exact: true })).toHaveValue("Revised author");
    await expect(storyDialog.getByRole("combobox", { name: "Language" })).toHaveText("French");
    await expect(storyDialog.getByLabel("Synopsis", { exact: true })).toHaveValue("A new synopsis.");
});

test("serializes competing orders and chapter changes without losing a manuscript save", async ({ request, playwright, baseURL }) => {
    await signIn(request);
    const { story, chapter } = await createChapter(request);
    const second = await appendChapter(request, story.id, "Second chapter");
    const third = await appendChapter(request, story.id, "Third chapter");
    const storyPath = `/api/stories/${story.id}`;
    const chaptersPath = `${storyPath}/chapters`;
    const orderPath = `${chaptersPath}/order`;
    const deletePath = `${chaptersPath}/${second.id}`;
    const chapterPath = `/api/chapters/${chapter.id}`;
    const previousChapterIds = [chapter.id, second.id, third.id];
    const orders = [
        { previousChapterIds, chapterIds: [second.id, chapter.id, third.id] },
        { previousChapterIds, chapterIds: [third.id, chapter.id, second.id] },
    ];
    const other = await playwright.request.newContext({ baseURL });
    try {
        await signIn(other, "Writer Two");
        expect((await other.put(orderPath, { data: orders[0] })).status()).toBe(404);
        expect((await other.delete(deletePath)).status()).toBe(404);
        expect((await other.delete(storyPath)).status()).toBe(404);
    } finally {
        await other.dispose();
    }
    const invalid = { previousChapterIds, chapterIds: [chapter.id, second.id, chapter.id.toUpperCase()] };
    expect((await request.put(orderPath, { data: invalid })).status()).toBe(400);

    const content = serializedProse("Saved while the chapter order is changing.");
    const [first, competing, save] = await Promise.all([
        ...orders.map((order) => request.put(orderPath, { data: order })),
        request.put(chapterPath, { data: { content, revision: chapter.revision } }),
    ]);
    const statuses = [first.status(), competing.status()];
    expect([...statuses].sort()).toEqual([200, 409]);
    expect(save.status(), await save.text()).toBe(200);
    const winning = orders[statuses.indexOf(200)];
    const retry = await request.put(orderPath, { data: winning });
    expect(retry.status(), await retry.text()).toBe(200);
    const ordered: ChapterSummary[] = await retry.json();
    expect(ordered.map((row) => [row.id, row.position])).toEqual(winning.chapterIds.map((id, index) => [id, index + 1]));
    expect(await (await request.get(chapterPath)).json()).toMatchObject({ content, revision: 1, position: 2 });

    const [removed, appended, savingDeleted] = await Promise.all([
        request.delete(deletePath),
        appendChapter(request, story.id, "Appended during deletion"),
        request.put(`/api/chapters/${second.id}`, { data: { content, revision: second.revision } }),
    ]);
    expect(removed.status(), await removed.text()).toBe(200);
    expect([200, 404]).toContain(savingDeleted.status());
    const remaining: ChapterSummary[] = await (await request.delete(deletePath)).json();
    expect(remaining.map((row) => row.id)).toEqual([...winning.chapterIds.filter((id) => id !== second.id), appended.id]);
    expect(remaining.map((row) => row.position)).toEqual([1, 2, 3]);
    expect((await request.put(orderPath, { data: winning })).status()).toBe(409);
    expect((await request.get(`/api/chapters/${second.id}`)).status()).toBe(404);
    expect(await (await request.get(chapterPath)).json()).toMatchObject({ content, revision: 1 });

    expect((await request.delete(storyPath)).status()).toBe(200);
    expect((await request.get(chaptersPath)).status()).toBe(404);
    for (const row of remaining) expect((await request.get(`/api/chapters/${row.id}`)).status()).toBe(404);
    expect((await request.put(chapterPath, { data: { content, revision: 1 } })).status()).toBe(404);
});

test("reorders an open chapter during autosave and refreshes a stale chapter list", async ({ page }) => {
    await signIn(page.request);
    const { story, chapter } = await createChapter(page.request);
    const second = await appendChapter(page.request, story.id, "Second chapter");
    await page.goto(`/?story=${story.id}`);
    await expect(editor(page)).toBeVisible();

    const chapterPath = `/api/chapters/${chapter.id}`;
    let releaseSave: () => void;
    const heldSave = new Promise<void>((resolve) => { releaseSave = resolve; });
    await page.route(`**${chapterPath}`, async (route) => {
        if (route.request().method() === "PUT") await heldSave;
        await route.continue();
    });
    const draft = "This draft stays open when I move the chapter.";
    try {
        const started = page.waitForRequest((request) => request.url().endsWith(chapterPath) && request.method() === "PUT");
        await editor(page).fill(draft);
        await started;
        await page.getByRole("button", { name: "Manage chapter 1. Chapter 1" }).click();
        await expect(page.getByRole("menuitem", { name: "Delete chapter" })).toBeDisabled();
        await page.getByRole("menuitem", { name: "Move down" }).click();
        await expect(page.getByRole("button", { name: "2. Chapter 1", exact: true })).toHaveAttribute("aria-current", "true");
        await expect(editor(page)).toHaveText(draft);
    } finally {
        releaseSave();
    }
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("button", { name: "2. Chapter 1", exact: true })).toHaveAttribute("aria-current", "true");
    await expect(editor(page)).toHaveText(draft);

    await appendChapter(page.request, story.id, "Added in another tab");
    await page.getByRole("button", { name: "Manage chapter 2. Chapter 1" }).click();
    await page.getByRole("menuitem", { name: "Move up" }).click();
    await expect(page.getByRole("alert")).toHaveText("The chapter list changed in another tab.");
    await page.getByRole("button", { name: "Refresh chapters" }).click();
    await expect(page.getByRole("button", { name: "3. Added in another tab", exact: true })).toBeVisible();
    await expect(editor(page)).toHaveText(draft);
    expect((await (await page.request.get(`/api/chapters/${second.id}`)).json()).position).toBe(1);
});

test("requires confirmation before deleting chapters and their story", async ({ page }) => {
    await signIn(page.request);
    const { story, chapter } = await createChapter(page.request);
    const second = await appendChapter(page.request, story.id, "Second chapter");
    await page.goto(`/?story=${story.id}&chapter=${chapter.id}`);
    await expect(editor(page)).toBeVisible();

    const manage = page.getByRole("button", { name: "Manage chapter 1. Chapter 1" });
    const chapterDialog = page.getByRole("alertdialog", { name: "Delete Chapter" });
    await manage.click();
    await page.getByRole("menuitem", { name: "Delete chapter" }).click();
    await expect(chapterDialog).toContainText(chapter.title);
    await chapterDialog.getByRole("button", { name: "Cancel" }).click();
    await expect(manage).toBeVisible();
    await expect(editor(page)).toBeVisible();

    await page.route(`**/api/stories/${story.id}/chapters/${chapter.id}`, (route) =>
        route.fulfill({ status: 503, json: { error: "Temporary database outage" } }), { times: 1 });
    await manage.click();
    await page.getByRole("menuitem", { name: "Delete chapter" }).click();
    await chapterDialog.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(chapterDialog.getByRole("alert")).toHaveText("Temporary database outage");
    await chapterDialog.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(chapterDialog).toBeHidden();
    await expect(manage).toBeHidden();
    await expect(page.getByRole("button", { name: "1. Second chapter", exact: true })).toHaveAttribute("aria-current", "true");
    await expect(page).toHaveURL(new RegExp(`chapter=${second.id}`));
    await page.reload();
    await expect(editor(page)).toBeVisible();
    await expect(manage).toBeHidden();

    const storyDialog = page.getByRole("alertdialog", { name: "Delete Story" });
    await page.getByRole("button", { name: "Delete Story", exact: true }).click();
    await expect(storyDialog).toContainText("all of its chapters");
    await storyDialog.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByLabel("Story", { exact: true })).toHaveValue(story.id);
    await page.getByRole("button", { name: "Delete Story", exact: true }).click();
    await storyDialog.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(storyDialog).toBeHidden();
    await expect(page.getByLabel("Story", { exact: true }).locator(`option[value="${story.id}"]`)).toHaveCount(0);
    expect((await page.request.get(`/api/chapters/${second.id}`)).status()).toBe(404);
});

test("keeps an unsent draft available when another tab deletes its chapter", async ({ page }) => {
    await signIn(page.request);
    const { story, chapter } = await createChapter(page.request);
    await page.goto(`/?story=${story.id}&chapter=${chapter.id}`);
    await expect(editor(page)).toBeVisible();
    expect((await page.request.delete(`/api/stories/${story.id}/chapters/${chapter.id}`)).status()).toBe(200);
    const draft = "Unsaved text I can copy before reloading.";
    await editor(page).fill(draft);
    await expect(page.getByRole("alert")).toContainText("This chapter was deleted.");
    await expect(editor(page)).toHaveText(draft);
    page.once("dialog", (dialog) => dialog.accept());
    await page.getByRole("button", { name: "Reload workspace" }).click();
    await expect(page.getByText("Create a chapter to start writing.")).toBeVisible();
});

test("imports a backup atomically, keeps retries owner-scoped, and exports exact chapter content", async ({ request, playwright, baseURL }) => {
    const backup = legacyStoryBackup();
    const importPath = "/api/stories/import";
    const importKey = crypto.randomUUID();
    const data = { ...backup, importKey, story: { ...backup.story, owner_id: "Writer Two" } };
    expect((await request.post(importPath, { data })).status()).toBe(401);
    await signIn(request);

    const invalid = { ...data, chapters: [...backup.chapters, { order: 20, title: "Invalid", content: '{"root":{"type":"root","children":[null]}}' }] };
    const failed = await request.post(importPath, { data: invalid });
    expect(failed.status()).toBe(400);
    expect(await failed.json()).toEqual({ error: "Chapter 4 contains invalid Lexical content." });
    const before: WorkspaceStory[] = await (await request.get("/api/stories")).json();
    expect(before.some((story) => story.title === backup.story.title)).toBe(false);

    const responses = await Promise.all([request.post(importPath, { data }), request.post(importPath, { data })]);
    expect(responses.map((response) => response.status()).sort()).toEqual([200, 201]);
    const [story, retried]: WorkspaceStory[] = await Promise.all(responses.map((response) => response.json()));
    expect(story).toEqual(retried);
    expect(story.id).not.toBe(backup.story.id);
    expect(story).toMatchObject({ title: backup.story.title, language: "French", author: "An author", synopsis: "A portable story." });

    const exportPath = `/api/stories/${story.id}/export`;
    const response = await request.get(exportPath);
    expect(response.status(), await response.text()).toBe(200);
    expect(response.headers()["cache-control"]).toBe("no-store");
    const exported: StoryJsonBackup = await response.json();
    expect(exported).toMatchObject({ type: "story", version: "1.0", story, sceneBeats: [],
        aiChats: [{ draftInput: "An unfinished chat stays in the backup." }] });
    expect(exported.chapters[0]).toMatchObject({ outline: backup.chapters[1].outline, notes: backup.chapters[1].notes });
    const [character, location] = exported.lorebookEntries;
    expect(character.id).not.toBe(backup.lorebookEntries[0].id);
    expect(character.metadata?.relationships).toEqual([{ targetId: location.id, type: "Visits" }]);
    expect(exported.timelineEvents[0]).toMatchObject({ chapterId: exported.chapters[0].id, chapterOrder: 1,
        participantIds: [character.id], locationId: location.id, relatedLorebookEntryIds: [location.id] });
    expect(exported.story).not.toHaveProperty("owner_id");
    expect(exported.story).not.toHaveProperty("import_key");
    expect(exported.chapters.map(({ order, title, content, storyId }) => [order, title, content, storyId])).toEqual([
        [1, "Opening", backup.chapters[1].content, story.id],
        [2, "Legacy blocks", backup.chapters[0].content, story.id],
        [3, "Blank", EMPTY_CHAPTER_CONTENT, story.id],
    ]);
    for (const chapter of exported.chapters) {
        expect(backup.chapters.map((item) => item.id)).not.toContain(chapter.id);
        expect(await (await request.get(`/api/chapters/${chapter.id}`)).json()).toMatchObject({ revision: 0 });
    }

    const other = await playwright.request.newContext({ baseURL });
    try {
        await signIn(other, "Writer Two");
        expect((await other.get(exportPath)).status()).toBe(404);
        const contextPath = `/api/stories/${story.id}/context`;
        const context: WorkspaceStoryContextData = await (await request.get(contextPath)).json();
        expect((await other.get(contextPath)).status()).toBe(404);
        expect((await other.put(contextPath, { data: context })).status()).toBe(404);
        const concurrent = await Promise.all(["First title", "Second title"].map((title) => request.put(contextPath, {
            data: { ...context, timelineEvents: [{ ...context.timelineEvents[0], title }] },
        })));
        expect(concurrent.map((response) => response.status()).sort()).toEqual([200, 409]);
        const imported = await other.post(importPath, { data: { ...exported, importKey } });
        expect(imported.status(), await imported.text()).toBe(201);
        const copy: WorkspaceStory = await imported.json();
        expect(copy.id).not.toBe(story.id);
        expect((await request.get(`/api/stories/${copy.id}/export`)).status()).toBe(404);
        const copyBackup: StoryJsonBackup = await (await other.get(`/api/stories/${copy.id}/export`)).json();
        expect(copyBackup.chapters.map(({ content }) => content)).toEqual(exported.chapters.map(({ content }) => content));
        const copyContextPath = `/api/stories/${copy.id}/context`;
        const copyContext: WorkspaceStoryContextData = await (await other.get(copyContextPath)).json();
        const openingId = copyBackup.chapters[0].id;
        expect(copyContext.timelineEvents[0]).toMatchObject({ chapterId: openingId,
            locationId: copyBackup.lorebookEntries[1].id, participantIds: [copyBackup.lorebookEntries[0].id] });
        const chapterPath = `/api/stories/${copy.id}/chapters`;
        const ids = copyBackup.chapters.map(({ id }) => id);
        expect((await other.put(`${chapterPath}/order`, { data: { previousChapterIds: ids, chapterIds: [...ids].reverse() } })).status()).toBe(200);
        expect((await (await other.get(copyContextPath)).json()).timelineEvents[0].chapterOrder).toBe(3);
        const deleted = await other.delete(`${chapterPath}/${openingId}`);
        expect(deleted.ok(), await deleted.text()).toBe(true);
        const detached: WorkspaceStoryContextData = await (await other.get(copyContextPath)).json();
        expect(detached.chapters).not.toHaveProperty(openingId);
        expect(detached.timelineEvents[0]).not.toHaveProperty("chapterId");
        expect((await other.put(copyContextPath, { data: copyContext })).status()).toBe(409);
    } finally {
        await other.dispose();
    }
});

test("imports a legacy JSON file and downloads the saved story without losing legacy blocks", async ({ page }) => {
    await signIn(page.request);
    await page.goto("/");
    const backup = legacyStoryBackup();
    await page.getByRole("button", { name: "Import Story", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Import Story" });
    const fileInput = dialog.getByLabel("Story JSON file");
    const selectFile = (text: string) => fileInput.setInputFiles({ name: "story.json", mimeType: "application/json", buffer: Buffer.from(text) });
    const submit = dialog.getByRole("button", { name: "Import Story", exact: true });
    await selectFile("not JSON");
    await submit.click();
    await expect(dialog.getByRole("alert")).toHaveText("The selected file does not contain valid JSON.");

    let committedId: string;
    await page.route("**/api/stories/import", async (route) => {
        const data = route.request().postDataJSON();
        expect(data.aiChats).toMatchObject([{ draftInput: "An unfinished chat stays in the backup." }]);
        expect(data).not.toHaveProperty("sceneBeats");
        const saved = await route.fetch();
        expect(saved.status(), await saved.text()).toBe(201);
        committedId = (await saved.json()).id;
        await route.fulfill({ status: 503, json: { error: "The connection dropped after import." } });
    }, { times: 1 });
    await selectFile(JSON.stringify(backup));
    await submit.click();
    await expect(dialog.getByRole("alert")).toHaveText("The connection dropped after import.");
    await submit.click();
    await expect(dialog).toBeHidden();
    await expect(page.getByLabel("Story", { exact: true })).toHaveValue(committedId);
    await expect(editor(page).getByRole("heading", { name: "The opening line.", level: 2 })).toBeVisible();
    await page.getByRole("button", { name: "Story Context", exact: true }).click();
    const context = page.getByRole("dialog", { name: "Story Context", exact: true });
    await expect(context.getByLabel("Chapter outline")).toHaveValue("Find the gate");
    await expect(context.getByLabel("Chapter notes")).toHaveValue("Remember the bell.");
    await context.getByRole("button", { name: "Close", exact: true }).click();

    const exportButton = page.getByRole("button", { name: "Export JSON" });
    const draft = "The opening after a new save.";
    await editor(page).fill(draft);
    await expect(exportButton).toBeDisabled();
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "2. Legacy blocks", exact: true }).click();
    await expect(page.getByRole("status")).toContainText("This chapter is read-only here");
    await expect(page.getByText("Prose next to a legacy SceneBeat.")).toBeVisible();
    await expect(editor(page)).toHaveCount(0);
    await page.reload();
    await expect(page.getByText("Prose next to a legacy SceneBeat.")).toBeVisible();

    const done = page.waitForEvent("download");
    await exportButton.click();
    const download = await done;
    expect(download.suggestedFilename()).toMatch(/^story-.*\.json$/);
    const chunks: Buffer[] = [];
    for await (const chunk of await download.createReadStream()) chunks.push(chunk);
    const exported: StoryJsonBackup = JSON.parse(Buffer.concat(chunks).toString("utf-8"));
    expect(exported.story.title).toBe(backup.story.title);
    expect(exported.chapters[0].content).toContain(draft);
    expect(exported.chapters[1].content).toBe(backup.chapters[0].content);
});

test("generates from a saved SceneBeat, restores its response, then saves accepted prose", async ({ page }) => {
    await signIn(page.request);
    const { story, chapter } = await createChapter(page.request);
    const path = `/api/chapters/${chapter.id}`;
    const endpoint = "/api/local-ai/scene-beat";
    const prompt = { system: "System", prompt: "Text" };
    expect((await page.request.post(endpoint, { data: prompt })).status()).toBe(403);
    expect((await page.request.post(endpoint, { data: prompt, headers: { Origin: "http://other.invalid" } })).status()).toBe(403);

    await page.goto(`/?story=${story.id}&chapter=${chapter.id}`);
    await page.getByRole("button", { name: "Story Context", exact: true }).click();
    const context = page.getByRole("dialog", { name: "Story Context", exact: true });
    await context.getByLabel("Chapter outline").fill("Mara visits a ruined tower.");
    await context.getByLabel("Chapter notes").fill("The gate is shut.\nRing the bell.");
    await context.getByRole("tab", { name: "Lorebook" }).click();
    await context.getByRole("button", { name: "New Entry" }).click();
    await context.getByLabel("Entry name").fill("Mara");
    await context.getByLabel("Description").fill("A cartographer.");
    await context.getByRole("tab", { name: "Timeline" }).click();
    await context.getByRole("button", { name: "New Event" }).click();
    await context.getByLabel("Event title").fill("Mara arrives");
    await context.getByLabel("Summary", { exact: true }).fill("She left the road at dawn.");
    await context.getByLabel("Linked chapter").selectOption(chapter.id);
    await context.getByRole("listbox", { name: "Participants", exact: true }).selectOption({ label: "Mara" });
    await context.getByRole("button", { name: "Save Story Context" }).click();
    await expect(context.getByRole("status")).toHaveText("Saved");
    await context.getByRole("button", { name: "Close", exact: true }).click();
    const chapterEditor = editor(page);
    const beat = page.getByRole("region", { name: "SceneBeat", exact: true });
    const instruction = beat.getByRole("textbox", { name: "SceneBeat instruction" });
    const response = beat.getByLabel("SceneBeat response");
    const saved = page.getByText("Saved", { exact: true });
    const readNodes = async () => {
        const current: WorkspaceChapter = await (await page.request.get(path)).json();
        return JSON.parse(current.content).root.children;
    };

    await chapterEditor.fill("Mara waited by the stone door.");
    await chapterEditor.press("Alt+s");
    const command = "Mara hears a bell from behind the door.";
    await instruction.fill(command);
    await expect.poll(async () => (await readNodes()).find((node) => node.type === "scene-beat")?.command).toBe(command);
    await expect(saved).toBeVisible();
    await page.reload();
    await expect(instruction).toHaveValue(command);
    await beat.getByLabel("SceneBeat prompt").selectOption("scene-beat-system");

    await page.route(`**${endpoint}`, (route) => route.fulfill({ status: 503, json: { error: "Load a model in LM Studio and try again." } }), { times: 1 });
    await beat.getByRole("button", { name: "Generate", exact: true }).click();
    await expect(beat.getByRole("alert")).toHaveText("Load a model in LM Studio and try again.");

    await page.route(`**${endpoint}`, (route) => {
        const body = route.request().postDataJSON();
        expect(body.messages.some((message) => message.role === "user" && message.content.includes(command))).toBe(true);
        expect(body.messages.some((message) => message.content.includes("Mara waited by the stone door."))).toBe(true);
        const promptText = body.messages.map((message) => message.content).join("\n");
        expect(promptText).toContain("Mara visits a ruined tower.");
        expect(promptText).toContain("The gate is shut.\nRing the bell.");
        expect(promptText).toContain("A cartographer.");
        expect(promptText).toContain("Participants: Mara");
        const events = ["<thi", "nk>hidden</think>The bell rang", "—*once*."]
            .map((content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\r\n\r\n`);
        return route.fulfill({
            contentType: "text/event-stream",
            headers: { "X-Story-Nexus-Model": "fixture-local" },
            body: `${events.join("")}data: [DONE]\n\n`,
        });
    });
    await beat.getByRole("button", { name: "Generate", exact: true }).click();
    await expect(response).toHaveText("The bell rang, once.");
    await expect(response.locator("em")).toHaveText("once");
    await expect.poll(async () => (await readNodes()).find((node) => node.type === "scene-beat")?.generatedContent).toBe("The bell rang, *once*.");
    await expect(saved).toBeVisible();
    await page.reload();
    await expect(response).toHaveText("The bell rang, once.");
    await beat.getByRole("button", { name: "Save Prose Draft" }).click();
    const saveDraft = page.getByRole("dialog", { name: "Save Prose Draft" });
    await saveDraft.getByLabel("Draft name").fill("The first bell");
    await saveDraft.getByRole("button", { name: "Save Draft", exact: true }).click();
    await expect(beat.getByText("Prose draft saved")).toBeVisible();
    await beat.getByRole("button", { name: "Accept response" }).click();
    await expect(beat.getByRole("button", { name: "Accept response" })).toHaveCount(0);
    await expect.poll(async () => (await readNodes()).find((node) => node.type === "generated-prose")).toMatchObject({
        generation: { sceneBeatCommand: command, model: { id: "fixture-local", provider: "local" } },
        children: [{ children: [{ text: "The bell rang, " }, { text: "once", format: 2 }, { text: "." }] }],
    });
    const backup: StoryJsonBackup = await (await page.request.get(`/api/stories/${story.id}/export`)).json();
    expect(JSON.parse(backup.chapters[0].content).root.children).toEqual(await readNodes());
    expect(backup.drafts).toMatchObject([{ name: "The first bell", chapterId: chapter.id,
        sceneBeatCommand: command, modelName: "fixture-local", content: "The bell rang, *once*." }]);
    await expect(saved).toBeVisible();
    await page.reload();
    await expect(chapterEditor.getByText("The bell rang,")).toBeVisible();
    await page.getByRole("button", { name: "Prose Drafts", exact: true }).click();
    const drafts = page.getByRole("dialog", { name: "Prose Drafts" });
    await drafts.getByText("The first bell", { exact: true }).click();
    await expect(drafts.locator("em")).toHaveText("once");
    await drafts.getByRole("button", { name: "Close", exact: true }).click();
    await beat.getByRole("button", { name: "Remove SceneBeat" }).click();
    await expect(beat).toHaveCount(0);
    await expect(saved).toBeVisible();
    expect((await readNodes()).some((node) => node.type === "generated-prose")).toBe(true);
    expect((await readNodes()).some((node) => node.type === "scene-beat")).toBe(false);

    await chapterEditor.press("Control+End");
    await chapterEditor.press("Alt+s");
    await expect(instruction).toBeFocused();
    await chapterEditor.press("Control+End");
    await chapterEditor.press("Backspace");
    await expect(beat).toHaveCount(0);
    await expect(saved).toBeVisible();
    expect((await readNodes()).some((node) => node.type === "scene-beat")).toBe(false);
});

test("keeps streamed prose when the writer stops a SceneBeat response", async ({ page }) => {
    await signIn(page.request);
    const { story, chapter } = await createChapter(page.request);
    await page.addInitScript(() => {
        const fetchRequest = window.fetch;
        window.fetch = (url, options) => {
            if (url !== "/api/local-ai/scene-beat") return fetchRequest(url, options);
            const body = new ReadableStream({
                start(controller) {
                    controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"The bell rang."}}]}\n\n'));
                    options.signal.addEventListener("abort", () => controller.error(options.signal.reason), { once: true });
                },
            });
            return Promise.resolve(new Response(body, { headers: { "X-Story-Nexus-Model": "fixture-local" } }));
        };
    });
    await page.goto(`/?story=${story.id}&chapter=${chapter.id}`);
    await editor(page).press("Alt+s");
    const beat = page.getByRole("region", { name: "SceneBeat", exact: true });
    await beat.getByRole("textbox", { name: "SceneBeat instruction" }).fill("Ring the bell.");
    await beat.getByRole("button", { name: "Generate", exact: true }).click();
    await expect(beat.getByLabel("SceneBeat response")).toHaveText("The bell rang.");
    await beat.getByRole("button", { name: "Stop", exact: true }).click();
    await expect(beat.getByRole("button", { name: "Accept response" })).toBeVisible();
    await expect.poll(async () => {
        const saved: WorkspaceChapter = await (await page.request.get(`/api/chapters/${chapter.id}`)).json();
        return JSON.parse(saved.content).root.children.find((node) => node.type === "scene-beat")?.generatedContent;
    }).toBe("The bell rang.");
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
    await page.reload();
    await expect(beat.getByLabel("SceneBeat response")).toHaveText("The bell rang.");
});

test("creates and edits a chapter, retries a failed save, and reopens it in a fresh browser context", async ({ page, browser, baseURL }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Continue as Writer One" }).click();
    const title = `Chromium Story ${"with a long title ".repeat(6)}${crypto.randomUUID()}`;
    await page.getByRole("button", { name: "New Story", exact: true }).click();
    const story = page.getByRole("dialog", { name: "Create New Story" });
    await story.getByLabel("Title", { exact: true }).fill(title);
    await story.getByLabel("Author", { exact: true }).fill("Test author");
    await story.getByRole("button", { name: "Create Story", exact: true }).click();
    await expect(page.getByLabel("Story", { exact: true }).locator("option:checked")).toHaveText(title);
    await page.getByRole("button", { name: "New Chapter", exact: true }).click();
    const chapter = page.getByRole("dialog", { name: "Create Chapter" });
    await chapter.getByLabel("Title", { exact: true }).fill("The lantern on the north wall ".repeat(4).trim());
    await chapter.getByRole("button", { name: "Create Chapter", exact: true }).click();
    await expect(editor(page)).toBeVisible();
    const sidebar = page.getByRole("complementary", { name: "Writing workspace" });
    const sidebarFits = () => sidebar.evaluate((rail) => {
        const { left, right } = rail.getBoundingClientRect();
        return Array.from(rail.querySelectorAll("select, button")).every((control) => {
            const bounds = control.getBoundingClientRect();
            return bounds.left >= left && bounds.right <= right;
        });
    });
    await expect.poll(sidebarFits, { message: "Story and chapter controls fit within the desktop sidebar" }).toBe(true);
    const desktopViewport = page.viewportSize();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(sidebarFits, { message: "Story and chapter controls fit within the mobile sidebar" }).toBe(true);
    if (desktopViewport) await page.setViewportSize(desktopViewport);

    let refused = false;
    await page.route("**/api/chapters/*", async (route) => {
        if (route.request().method() === "PUT" && !refused) {
            refused = true;
            await route.fulfill({ status: 503, json: { error: "Test connection outage" } });
        } else {
            await route.continue();
        }
    });
    const prose = "The lantern cast a shadow along the north wall.";
    await editor(page).fill(prose);
    await expect(page.getByText("Save failed", { exact: true })).toBeVisible();
    await expect(editor(page)).toHaveText(prose);
    await page.getByRole("button", { name: "Retry save" }).click();
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();

    const freshContext = await browser.newContext({ baseURL });
    try {
        const fresh = await freshContext.newPage();
        await fresh.goto(page.url());
        await fresh.getByRole("button", { name: "Continue as Writer One" }).click();
        await expect(editor(fresh)).toHaveText(prose);
        await editor(fresh).fill("Changed in another tab.");
        await expect(fresh.getByText("Saved", { exact: true })).toBeVisible();

        await editor(page).fill("My unsent manuscript.");
        await expect(page.getByRole("alert")).toContainText("changed in another tab");
        await expect(editor(page)).toHaveText("My unsent manuscript.");
        page.once("dialog", (dialog) => dialog.accept());
        await page.getByRole("button", { name: "Reload saved chapter" }).click();
        await expect(editor(page)).toHaveText("Changed in another tab.");
    } finally {
        await freshContext.close();
    }
});
