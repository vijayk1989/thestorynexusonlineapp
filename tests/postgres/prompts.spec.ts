import { expect, test, type APIRequestContext } from "@playwright/test";
import type { PromptLibrary, WorkspacePrompt } from "../../src/features/postgres/promptData";
import type { WorkspaceChapter, WorkspaceStory } from "../../src/features/postgres/types";

async function signIn(request: APIRequestContext, writer = "Writer One") {
    expect((await request.post("/api/session", { data: { writer } })).status()).toBe(200);
}

let previousDefaults: PromptLibrary["defaults"] | undefined;

async function rememberDefaults(request: APIRequestContext) {
    previousDefaults = (await (await request.get("/api/prompts")).json() as PromptLibrary).defaults;
}

test.afterEach(async ({ request }) => {
    if (!previousDefaults) return;
    await signIn(request);
    for (const kind of ["scene_beat", "brainstorm", "universal_system"] as const) {
        const restored = await request.put(`/api/prompts/defaults/${kind}`, { data: { promptId: previousDefaults[kind] ?? null } });
        expect(restored.status()).toBe(200);
    }
    previousDefaults = undefined;
});

function scenePrompt(name: string) {
    return {
        name, promptType: "scene_beat", messages: [{ role: "system", content: "Keep the sentences short." },
            { role: "user", content: "{{scenebeat}}" }], allowedModels: [],
    };
}

test("keeps prompt CRUD, defaults, and imports private to each writer", async ({ request, playwright, baseURL }) => {
    const uri = "/api/prompts";
    const useAsDefault = `${uri}/defaults/scene_beat`;
    expect((await request.get(uri)).status()).toBe(401);
    await signIn(request);
    await rememberDefaults(request);
    const draft = scenePrompt(`Short Scene ${crypto.randomUUID()}`);
    const response = await request.post(uri, { data: { ...draft, owner_id: "Writer Two", isSystem: true, apiKey: "test-only" } });
    expect(response.status(), await response.text()).toBe(201);
    const prompt: WorkspacePrompt = await response.json();
    expect(prompt).toMatchObject(draft);
    expect(prompt).not.toHaveProperty("owner_id");
    expect(prompt).not.toHaveProperty("apiKey");
    expect(prompt).not.toHaveProperty("isSystem");
    const path = `${uri}/${prompt.id}`;
    const selected = await request.put(useAsDefault, { data: { promptId: prompt.id } });
    expect(selected.status(), await selected.text()).toBe(200);
    expect((await selected.json() as PromptLibrary).defaults.scene_beat).toBe(prompt.id);

    const other = await playwright.request.newContext({ baseURL });
    try {
        await signIn(other, "Writer Two");
        const library: PromptLibrary = await (await other.get(uri)).json();
        expect(library.prompts.map(({ id }) => id)).not.toContain(prompt.id);
        expect(library.defaults.scene_beat).not.toBe(prompt.id);
        expect((await other.put(path, { data: draft })).status()).toBe(404);
        expect((await other.delete(path)).status()).toBe(404);
        expect((await other.put(useAsDefault, { data: { promptId: prompt.id } })).status()).toBe(404);
    } finally {
        await other.dispose();
    }

    const importedName = `Portable Brainstorm ${crypto.randomUUID()}`;
    const file = { type: "prompts", version: "1.0", prompts: [draft, {
        ...scenePrompt(importedName), promptType: "brainstorm", top_p: 0.8,
        allowedModels: [{ provider: "local", name: "Local model", id: "local/example", apiKey: "test-only" }],
    }, { ...scenePrompt("Deferred image"), promptType: "image_gen" }] };
    const imported = await request.post(`${uri}/import`, { data: file });
    expect(imported.status(), await imported.text()).toBe(200);
    const result = await imported.json();
    expect(result).toMatchObject({ imported: 1, skipped: 2 });
    const importedPrompt = (result.library as PromptLibrary).prompts.find(({ name }) => name === importedName)!;
    expect(importedPrompt).toMatchObject({ promptType: "brainstorm", top_p: 0.8 });
    expect(importedPrompt.allowedModels).toEqual([{ provider: "local", name: "Local model", id: "local/example" }]);
    expect(await (await request.post(`${uri}/import`, { data: file })).json()).toMatchObject({ imported: 0, skipped: 3 });
    expect((await request.put(useAsDefault, { data: { promptId: importedPrompt.id } })).status()).toBe(404);
    expect((await request.post(uri, { data: { ...draft, name: "Invalid universal", promptType: "universal_system" } })).status()).toBe(400);

    const changed = await request.put(path, { data: { ...draft, promptType: "brainstorm" } });
    expect(changed.status(), await changed.text()).toBe(200);
    expect((await (await request.get(uri)).json() as PromptLibrary).defaults.scene_beat).toBeUndefined();
    const selectedBrainstorm = await request.put(`${uri}/defaults/brainstorm`, { data: { promptId: prompt.id } });
    expect(selectedBrainstorm.status()).toBe(200);
    expect((await request.delete(path)).status()).toBe(200);
    expect((await (await request.get(uri)).json() as PromptLibrary).defaults.brainstorm).toBeUndefined();
});

test("edits prompts and uses persisted defaults and overrides in SceneBeat generation", async ({ page }) => {
    await signIn(page.request);
    await rememberDefaults(page.request);
    const library = "/api/prompts";
    const universalName = `Voice ${crypto.randomUUID()}`;
    const universalResponse = await page.request.post(library, { data: {
        name: universalName, promptType: "universal_system", messages: [{ role: "system", content: "Write in {{story_language}}." }],
    } });
    expect(universalResponse.status()).toBe(201);
    const universal: WorkspacePrompt = await universalResponse.json();
    const story: WorkspaceStory = await (await page.request.post("/api/stories", { data: {
        title: `Prompt story ${crypto.randomUUID()}`, author: "Writer", language: "French",
    } })).json();
    const chapter: WorkspaceChapter = await (await page.request.post(`/api/stories/${story.id}/chapters`, { data: { title: "Lantern" } })).json();
    await page.goto(`/?story=${story.id}&chapter=${chapter.id}`);
    await page.getByRole("button", { name: "Prompts", exact: true }).click();
    const panel = page.getByRole("dialog", { name: "Prompts", exact: true });
    const name = `Lantern ${crypto.randomUUID()}`;
    await panel.getByRole("button", { name: "New Prompt" }).click();
    await panel.getByLabel("Prompt name").fill(name);
    await panel.getByLabel("Message 1", { exact: true }).fill("Base instructions.");
    await panel.getByLabel("Message 2", { exact: true }).fill("Chapter {{chapter_title}}. Continue {{previous_words(2)}}. {{scenebeat}}");
    await panel.getByLabel("Temperature").fill("0");
    await panel.getByLabel("Max response tokens").fill("120");
    await panel.getByRole("button", { name: "Save Prompt" }).click();
    await expect(panel.getByRole("status")).toHaveText("Prompt saved.");
    const prompt = await panel.getByLabel("Prompt library").inputValue();
    await panel.getByLabel("Default Scene Beat").selectOption(prompt);
    await expect(panel.getByLabel("Default Scene Beat")).toHaveValue(prompt);
    await panel.getByLabel("Default Universal System").selectOption(universal.id);
    await expect(panel.getByLabel("Default Universal System")).toHaveValue(universal.id);
    await panel.getByRole("button", { name: "Close" }).click();
    await page.reload();

    const editor = page.getByRole("textbox", { name: "Chapter editor" });
    await editor.fill("The lantern went out");
    await editor.press("Alt+s");
    const beat = page.getByRole("region", { name: "SceneBeat", exact: true });
    await beat.getByRole("textbox", { name: "SceneBeat instruction" }).fill("A door opens.");
    await expect(beat.getByLabel("SceneBeat prompt").locator("option:checked")).toHaveText(`Default (${name})`);
    await page.route("**/api/local-ai/scene-beat", (route) => {
        expect(route.request().postDataJSON()).toEqual({
            messages: [{ role: "system", content: "Write in French." }, { role: "user", content: "Chapter Lantern. Continue went out. A door opens." }],
            temperature: 0, maxTokens: 120,
        });
        return route.fulfill({ contentType: "text/event-stream", headers: { "X-Story-Nexus-Model": "fixture-local" },
            body: 'data: {"choices":[{"delta":{"content":"A door opened."}}]}\n\ndata: [DONE]\n\n' });
    }, { times: 1 });
    await beat.getByRole("button", { name: "Generate", exact: true }).click();
    await expect(beat.getByLabel("SceneBeat response")).toHaveText("A door opened.");
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
    const saved: WorkspaceChapter = await (await page.request.get(`/api/chapters/${chapter.id}`)).json();
    const beatNode = JSON.parse(saved.content).root.children.find((node) => node.type === "scene-beat");
    expect(beatNode.generationMetadata).toMatchObject({ promptId: prompt, promptName: name });

    await beat.getByLabel("SceneBeat prompt").selectOption("scene-beat-system");
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
    await page.reload();
    await expect(beat.getByLabel("SceneBeat prompt")).toHaveValue("scene-beat-system");
    await page.getByRole("button", { name: "Prompts", exact: true }).click();
    await panel.getByLabel("Prompt library").selectOption(prompt);
    await panel.getByRole("button", { name: "Edit Prompt" }).click();
    await panel.getByLabel("Prompt name").fill(`${name} edited`);
    await panel.getByRole("button", { name: "Save Prompt" }).click();
    await expect(panel.getByRole("status")).toHaveText("Prompt saved.");
    await expect(panel.getByLabel("Default Scene Beat").locator("option:checked")).toHaveText(`${name} edited`);
    await panel.getByRole("button", { name: "Clone Prompt" }).click();
    await expect(panel.getByLabel("Prompt name")).toHaveValue(`${name} edited (Copy)`);
    await panel.getByRole("button", { name: "Save Prompt" }).click();
    await expect(panel.getByRole("status")).toHaveText("Prompt saved.");
    await panel.getByRole("button", { name: "Delete Prompt" }).click();
    await page.getByRole("alertdialog", { name: "Delete Prompt" }).getByRole("button", { name: "Delete", exact: true }).click();
    await expect(panel.getByRole("status")).toHaveText("Prompt deleted.");

    const filePrompt = scenePrompt(`From prompt file ${crypto.randomUUID()}`);
    await panel.getByLabel("Prompts JSON file").setInputFiles({ name: "prompts.json", mimeType: "application/json", buffer: Buffer.from(
        JSON.stringify({ type: "prompts", version: "1.0", prompts: [filePrompt] }),
    ) });
    await expect(panel.getByRole("status")).toHaveText("Imported 1 prompt. Skipped 0.");
    const downloadEvent = page.waitForEvent("download");
    await panel.getByRole("button", { name: "Export JSON" }).click();
    const download = await downloadEvent;
    const chunks: Buffer[] = [];
    for await (const chunk of await download.createReadStream()) chunks.push(chunk);
    const exported = JSON.parse(Buffer.concat(chunks).toString("utf-8"));
    expect(exported).toMatchObject({ type: "prompts", version: "1.0" });
    expect(exported.prompts.find((item) => item.name === filePrompt.name)).toMatchObject(filePrompt);
    expect(exported.prompts.some((item) => item.id === "scene-beat-system")).toBe(false);
});
