import { expect, test, type APIRequestContext } from "@playwright/test";
import type { ResponseRule } from "../../src/types/story";
import type { WorkspaceStory, WorkspaceChapter } from "../../src/features/postgres/types";
import type { WorkspaceChat, WorkspaceDraft } from "../../src/features/postgres/writingData";
import type { StoryJsonBackup } from "../../src/features/postgres/storyBackup";
import type { WorkspaceProseDraft, WorkspaceTemplate } from "../../src/features/postgres/savedWritingData";

async function signIn(request: APIRequestContext, writer = "Writer One") {
    expect((await request.post("/api/session", { data: { writer } })).status()).toBe(200);
}

async function createStory(request: APIRequestContext) {
    const response = await request.post("/api/stories", { data: {
        title: `Writing workflow ${crypto.randomUUID()}`, author: "Writer", language: "French",
    } });
    expect(response.status(), await response.text()).toBe(201);
    const story: WorkspaceStory = await response.json();
    const result = await request.post(`/api/stories/${story.id}/chapters`, { data: { title: "The lamp" } });
    expect(result.status(), await result.text()).toBe(201);
    const chapter: WorkspaceChapter = await result.json();
    return { story, chapter };
}

const rule: ResponseRule = { id: "test-rule", name: "Lamp wording", pattern: "lantern", flags: "gi", replacement: "lamp",
    enabled: true, action: "italic", sceneBeat: true, brainstorm: true };

test("keeps prose drafts and templates private and remaps prose drafts in story transfers", async ({ request, playwright, baseURL }) => {
    await signIn(request);
    const other = await playwright.request.newContext({ baseURL });
    const name = `Scene directions ${crypto.randomUUID()}`;
    let templateId: string | undefined;
    try {
        await signIn(other, "Writer Two");
        const { story, chapter } = await createStory(request);
        const { chapter: unrelatedChapter } = await createStory(request);
        const storyPath = `/api/stories/${story.id}`;
        const draftsPath = `${storyPath}/prose-drafts`;
        const data = { chapterId: chapter.id, name: "Alternate scene", content: "The lantern went dark.", wordCount: 90, lorebookContext: ["The Keeper"] };
        expect((await request.post(draftsPath, { data: { ...data, chapterId: unrelatedChapter.id } })).status()).toBe(404);
        expect((await other.get(draftsPath)).status()).toBe(404);
        expect((await other.post(draftsPath, { data })).status()).toBe(404);
        const saved = await request.post(draftsPath, { data });
        expect(saved.status(), await saved.text()).toBe(201);
        const draft: WorkspaceProseDraft = await saved.json();
        expect(draft).toMatchObject({ ...data, wordCount: 4, storyId: story.id });
        expect((await other.delete(`/api/prose-drafts/${draft.id}`)).status()).toBe(404);

        const template = { name, content: "Suggest three ways to open the chapter." };
        const outcomes = await Promise.all([template, { ...template, name: name.toUpperCase() }].map((data) => request.post("/api/templates", { data })));
        expect(outcomes.map((response) => response.status()).sort()).toEqual([201, 409]);
        templateId = ((await outcomes.find((response) => response.status() === 201)?.json()) as WorkspaceTemplate).id;
        expect((await other.put(`/api/templates/${templateId}`, { data: template })).status()).toBe(404);
        expect((await other.delete(`/api/templates/${templateId}`)).status()).toBe(404);
        expect((await (await other.get("/api/templates")).json()).map(({ id }) => id)).not.toContain(templateId);

        const exported: StoryJsonBackup = await (await request.get(`${storyPath}/export`)).json();
        expect(exported.drafts).toEqual([draft]);
        expect(exported).not.toHaveProperty("templates");
        const imported = await other.post("/api/stories/import", { data: { ...exported, importKey: crypto.randomUUID() } });
        expect(imported.status(), await imported.text()).toBe(201);
        const copy = await imported.json();
        const copyPath = `/api/stories/${copy.id}`;
        const copyBackup: StoryJsonBackup = await (await other.get(`${copyPath}/export`)).json();
        const copyDraft = copyBackup.drafts[0];
        expect(copyDraft).toMatchObject({ name: draft.name, content: draft.content, lorebookContext: draft.lorebookContext,
            chapterId: copyBackup.chapters[0].id, storyId: copy.id });
        expect(copyDraft.id).not.toBe(draft.id);
        expect((await other.delete(`${copyPath}/chapters/${copyDraft.chapterId}`)).status()).toBe(200);
        expect((await (await other.get(`${copyPath}/prose-drafts`)).json())[0]).toMatchObject({ chapterId: null, chapterTitle: chapter.title });
        expect((await other.delete(`/api/prose-drafts/${copyDraft.id}`)).status()).toBe(200);
        expect(await (await other.get(`${copyPath}/prose-drafts`)).json()).toEqual([]);
    } finally {
        if (templateId) await request.delete(`/api/templates/${templateId}`);
        await other.dispose();
    }
});

test("manages and transfers templates, then inserts one into an autosaved Brainstorm input", async ({ page }) => {
    await signIn(page.request);
    const { story, chapter } = await createStory(page.request);
    const name = `Chapter opener ${crypto.randomUUID()}`;
    const importedName = `Revision notes ${crypto.randomUUID()}`;
    try {
        await page.goto(`/?story=${story.id}&chapter=${chapter.id}`);
        await page.getByRole("button", { name: "Brainstorm", exact: true }).click();
        const brainstorm = page.getByRole("dialog", { name: "Brainstorm" });
        await brainstorm.getByRole("button", { name: "New Chat" }).click();
        await brainstorm.getByRole("button", { name: "Manage Templates" }).click();
        const manager = page.getByRole("dialog", { name: "Manage Templates" });
        await manager.getByLabel("Template name").fill(name);
        await manager.getByLabel("Template content").fill("Suggest a quieter opening.");
        await manager.getByRole("button", { name: "Create Template" }).click();
        await expect(manager.getByRole("status")).toHaveText("Template saved.");
        const content = "Suggest two quieter openings.";
        await manager.getByLabel("Template content").fill(content);
        await manager.getByRole("button", { name: "Save Changes" }).click();
        await expect(manager.getByRole("status")).toHaveText("Template saved.");

        await manager.getByLabel("Templates JSON file").setInputFiles({ name: "templates.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify([
            { name: importedName, content: "Check continuity.", templateType: "other" },
            { name: name.toUpperCase(), content: "Duplicate" },
            { name: "Invalid" },
        ])) });
        await expect(manager.getByRole("status")).toHaveText("Imported 1 template. Skipped 2.");
        const downloadPromise = page.waitForEvent("download");
        await manager.getByRole("button", { name: "Export JSON" }).click();
        const download = await downloadPromise;
        const stream = await download.createReadStream();
        const chunks = [];
        for await (const chunk of stream) chunks.push(chunk);
        expect(JSON.parse(Buffer.concat(chunks).toString("utf8"))).toEqual(expect.arrayContaining([
            { name, content, templateType: "chat" },
            { name: importedName, content: "Check continuity.", templateType: "other" },
        ]));
        await manager.getByRole("button", { name: "Close" }).click();

        const input = brainstorm.getByLabel("Brainstorm input");
        await input.fill("Consider the setting.");
        await brainstorm.getByRole("combobox", { name: "Insert template" }).selectOption({ label: name });
        await expect(input).toHaveValue(`Consider the setting.\n\n${content}`);
        await expect(brainstorm.getByText("Chat saved", { exact: true })).toBeVisible();
        await page.reload();
        await page.getByRole("button", { name: "Brainstorm", exact: true }).click();
        await expect(input).toHaveValue(`Consider the setting.\n\n${content}`);
        await brainstorm.getByRole("button", { name: "Manage Templates" }).click();
        await manager.getByRole("combobox", { name: "Template", exact: true }).selectOption({ label: importedName });
        page.once("dialog", (dialog) => dialog.accept());
        await manager.getByRole("button", { name: "Delete Template" }).click();
        await expect(manager.getByRole("status")).toHaveText("Template deleted.");
    } finally {
        const templates: WorkspaceTemplate[] = await (await page.request.get("/api/templates")).json();
        for (const template of templates.filter((item) => [name, importedName].includes(item.name))) {
            await page.request.delete(`/api/templates/${template.id}`);
        }
    }
});

test("scopes rules, chats and drafts to their owners and round-trips chapter links", async ({ request, playwright, baseURL }) => {
    await signIn(request);
    const rulesPath = "/api/response-rules";
    const initial = await (await request.get(rulesPath)).json();
    const other = await playwright.request.newContext({ baseURL });
    try {
        await signIn(other, "Writer Two");
        const otherRules = await (await other.get(rulesPath)).json();
        expect((await request.put(rulesPath, { data: { rules: [{ ...rule, pattern: "[" }] } })).status()).toBe(400);
        expect(await (await request.put(rulesPath, { data: { rules: [] } })).json()).toEqual([]);
        expect(await (await request.get(rulesPath)).json()).toEqual([]);
        expect(await (await other.get(rulesPath)).json()).toEqual(otherRules);

        const { story, chapter } = await createStory(request);
        const { story: separate } = await createStory(request);
        const storyPath = `/api/stories/${story.id}`;
        const chats = `${storyPath}/brainstorm`;
        const drafts = `${storyPath}/prompt-drafts`;
        const created = await request.post(chats, { data: { title: "Private ideas" } });
        expect(created.status(), await created.text()).toBe(201);
        const chat: WorkspaceChat = await created.json();
        const update = { ...chat, draftInput: "An unsent question", messages: [
            { id: crypto.randomUUID(), role: "user", content: "Why is the lamp lit?", timestamp: new Date().toISOString() },
        ] };
        const chatPath = `/api/brainstorm/${chat.id}`;
        const saved = await request.put(chatPath, { data: update });
        expect(saved.status(), await saved.text()).toBe(200);
        expect(await saved.json()).toMatchObject({ revision: 1, draftInput: update.draftInput, messages: update.messages });
        const retry = await request.put(chatPath, { data: update });
        expect(retry.status(), await retry.text()).toBe(200);
        expect((await retry.json()).revision).toBe(1);
        expect((await request.put(chatPath, { data: { ...update, draftInput: "Stale edit" } })).status()).toBe(409);
        expect((await other.get(chats)).status()).toBe(404);
        expect((await other.get(chatPath)).status()).toBe(404);
        expect((await other.put(chatPath, { data: update })).status()).toBe(404);
        expect((await other.delete(chatPath)).status()).toBe(404);

        const input = { source: "scene_beat", content: "The lamp goes out.", chapterId: chapter.id, promptId: "scene-beat-system" };
        expect((await request.post(`/api/stories/${separate.id}/prompt-drafts`, { data: input })).status()).toBe(404);
        expect((await other.post(drafts, { data: input })).status()).toBe(404);
        expect((await other.get(drafts)).status()).toBe(404);
        const draftResponse = await request.post(drafts, { data: input });
        expect(draftResponse.status(), await draftResponse.text()).toBe(201);
        const draft: WorkspaceDraft = await draftResponse.json();
        expect(draft).toMatchObject({ ...input, chapterTitle: chapter.title });
        expect((await other.patch(`/api/prompt-drafts/${draft.id}`, { data: { name: "Other writer" } })).status()).toBe(404);
        expect((await other.delete(`/api/prompt-drafts/${draft.id}`)).status()).toBe(404);

        const exported: StoryJsonBackup = await (await request.get(`${storyPath}/export`)).json();
        expect(exported.aiChats[0]).toMatchObject({ draftInput: update.draftInput, messages: update.messages });
        expect(exported.promptDrafts).toEqual([draft]);
        expect(exported).not.toHaveProperty("responseRules");
        const imported = await other.post("/api/stories/import", { data: { ...exported, importKey: crypto.randomUUID() } });
        expect(imported.status(), await imported.text()).toBe(201);
        const copy = await imported.json();
        const copyBackup: StoryJsonBackup = await (await other.get(`/api/stories/${copy.id}/export`)).json();
        expect(copyBackup.promptDrafts[0]).toMatchObject({ content: draft.content, chapterId: copyBackup.chapters[0].id });
        expect(copyBackup.promptDrafts[0].id).not.toBe(draft.id);
        expect(copyBackup.aiChats[0]).toMatchObject({ draftInput: update.draftInput, messages: update.messages });
        expect(copyBackup.aiChats[0].id).not.toBe(chat.id);
    } finally {
        await request.put(rulesPath, { data: { rules: initial } });
        await other.dispose();
    }
});

test("edits response rules, reuses a SceneBeat draft in Brainstorm, and reloads chat history and unsent text", async ({ page }) => {
    await signIn(page.request);
    const rulesPath = "/api/response-rules";
    const initial = await (await page.request.get(rulesPath)).json();
    const { story, chapter } = await createStory(page.request);
    const context = await page.request.put(`/api/stories/${story.id}/context`, { data: {
        revision: 0, chapters: { [chapter.id]: { outline: { content: "Reveal the lamp's maker." } } },
        lorebookEntries: [{ id: crypto.randomUUID(), name: "The Keeper", aliases: ["lantern"], category: "character",
            description: "Tends the fire." }],
        timelineEvents: [{ id: crypto.randomUUID(), chapterId: chapter.id, title: "The lamp was lit" }],
    } });
    expect(context.status(), await context.text()).toBe(200);
    const promptResponse = await page.request.post("/api/prompts", { data: {
        name: `Private Brainstorm ${crypto.randomUUID()}`, promptType: "brainstorm", maxTokens: 130,
        messages: [{ role: "system", content: "Brainstorm in {{story_language}}.\n{{chapter_outline}}\n{{character lantern}}\n{{timeline_current_chapter}}" },
            { role: "user", content: "{{chat_history}}\n{{user_input}}" }],
    } });
    expect(promptResponse.status(), await promptResponse.text()).toBe(201);
    const prompt = await promptResponse.json();
    try {
        await page.goto(`/?story=${story.id}&chapter=${chapter.id}`);
        await page.getByRole("button", { name: "Response Rules", exact: true }).click();
        const settings = page.getByRole("dialog", { name: "Response Rules" });
        await settings.getByLabel("Response rules JSON file").setInputFiles({ name: "rules.json", mimeType: "application/json", buffer: Buffer.from(
            JSON.stringify({ data: { responseRules: [{ ...rule, replacement: "light" }], openaiKey: "not-sent" } }),
        ) });
        await expect(settings.getByText("Imported into the editor. Save rules to apply them.")).toBeVisible();
        await settings.getByLabel("Replacement", { exact: true }).fill("lamp");
        await settings.getByRole("button", { name: "Save rules" }).click();
        await expect.poll(async () => (await (await page.request.get(rulesPath)).json())[0]).toEqual(rule);
        await settings.getByRole("button", { name: "Close" }).click();

        await page.getByRole("textbox", { name: "Chapter editor" }).press("Alt+s");
        const beat = page.getByRole("region", { name: "SceneBeat", exact: true });
        const instruction = "What lights the lantern?";
        await beat.getByRole("textbox", { name: "SceneBeat instruction" }).fill(instruction);
        await beat.getByRole("button", { name: "Prompt drafts" }).click();
        await page.getByRole("menuitem", { name: "Save prompt draft" }).click();
        await expect.poll(async () => (await (await page.request.get(`/api/stories/${story.id}/prompt-drafts`)).json())[0]?.content).toBe(instruction);

        await page.getByRole("button", { name: "Brainstorm", exact: true }).click();
        const panel = page.getByRole("dialog", { name: "Brainstorm", exact: true });
        await panel.getByRole("button", { name: "New Chat" }).click();
        await panel.getByLabel("Chat title").fill("The lamp discussion");
        const input = panel.getByLabel("Brainstorm input");
        await input.fill("An unfinished thought");
        await expect(panel.getByText("Chat saved", { exact: true })).toBeVisible();
        await page.reload();
        await page.getByRole("button", { name: "Brainstorm", exact: true }).click();
        await expect(input).toHaveValue("An unfinished thought");
        await expect(panel.getByLabel("Chat title")).toHaveValue("The lamp discussion");
        await panel.getByLabel("Brainstorm prompt").selectOption(prompt.id);
        await expect(panel.getByLabel("Brainstorm prompt")).toHaveValue(prompt.id);
        await panel.getByLabel("Universal System prompt").selectOption("none");
        await expect(panel.getByLabel("Universal System prompt")).toHaveValue("none");
        await panel.getByRole("button", { name: "Prompt drafts" }).click();
        await page.getByRole("menuitem", { name: "Load prompt draft" }).click();
        const drafts = page.getByRole("dialog", { name: "Load prompt draft", exact: true });
        await drafts.getByRole("article", { name: `Prompt draft: ${instruction}` }).getByRole("button", { name: "Load", exact: true }).click();
        await page.getByRole("alertdialog", { name: "Use this prompt draft?" }).getByRole("button", { name: "Replace input" }).click();
        await expect(input).toHaveValue(instruction);

        let requests = 0;
        await page.route("**/api/local-ai/brainstorm", (route) => {
            const body = route.request().postDataJSON();
            expect(body.maxTokens).toBe(130);
            expect(body.messages[0]).toMatchObject({ role: "system", content: expect.stringContaining("Brainstorm in French.") });
            expect(body.messages[0].content).toContain("Reveal the lamp's maker.");
            expect(body.messages[0].content).toContain("CHARACTER: The Keeper");
            expect(body.messages[0].content).toContain("The lamp was lit");
            requests++;
            if (requests === 1) {
                expect(body.messages[1].content).toBe(instruction);
                return route.fulfill({ status: 503, json: { error: "Test connection outage" } });
            }
            if (requests === 3) expect(body.messages[1].content).toContain("Assistant: A *lamp* glows.");
            return route.fulfill({ contentType: "text/event-stream", body:
                'data: {"choices":[{"delta":{"content":"A lantern glows."}}]}\n\ndata: [DONE]\n\n' });
        });
        await panel.getByRole("button", { name: "Send", exact: true }).click();
        await expect(panel.getByRole("alert")).toHaveText("Test connection outage");
        await panel.getByRole("button", { name: "Retry response" }).click();
        await expect(panel.getByRole("article", { name: "Brainstorm response" }).locator("em")).toHaveText("lamp");
        await expect(panel.getByText("Chat saved", { exact: true })).toBeVisible();
        await expect(panel.getByRole("article", { name: "Writer message" })).toHaveCount(1);
        await input.fill("And what goes out?");
        await panel.getByRole("button", { name: "Send", exact: true }).click();
        await expect(panel.getByRole("article", { name: "Brainstorm response" })).toHaveCount(2);
        await expect(panel.getByText("Chat saved", { exact: true })).toBeVisible();
        await input.fill("Keep this follow-up.");
        await expect(panel.getByText("Chat saved", { exact: true })).toBeVisible();
        await page.reload();
        await page.getByRole("button", { name: "Brainstorm", exact: true }).click();
        await expect(panel.getByRole("article", { name: "Brainstorm response" })).toHaveCount(2);
        await expect(input).toHaveValue("Keep this follow-up.");
        await expect(panel.getByLabel("Brainstorm prompt")).toHaveValue(prompt.id);
        await expect(panel.getByLabel("Universal System prompt")).toHaveValue("none");
    } finally {
        await page.request.put(rulesPath, { data: { rules: initial } });
        await page.request.delete(`/api/prompts/${prompt.id}`);
    }
});
