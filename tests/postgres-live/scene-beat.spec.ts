import { expect, test } from "@playwright/test";
import type { WorkspacePrompt } from "../../src/features/postgres/promptData";
import type { WorkspaceChapter, WorkspaceStory } from "../../src/features/postgres/types";

test("streams a live LM Studio SceneBeat through the Postgres editor and saves accepted prose", async ({ page, baseURL }) => {
    expect(process.env.E2E_LOCAL_LLM, "Run npm.cmd run test:postgres:llm to check the local model first.").toBe("true");
    await page.context().route("**/*", (route) => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
    const signIn = await page.request.post("/api/session", { data: { writer: "Writer One" } });
    expect(signIn.status()).toBe(200);
    const storyResponse = await page.request.post("/api/stories", { data: {
        title: `Live SceneBeat smoke ${crypto.randomUUID()}`, author: "Local test", language: "English",
    } });
    expect(storyResponse.status(), await storyResponse.text()).toBe(201);
    const story: WorkspaceStory = await storyResponse.json();
    const chapterResponse = await page.request.post(`/api/stories/${story.id}/chapters`, { data: { title: "Chapter 1" } });
    expect(chapterResponse.status(), await chapterResponse.text()).toBe(201);
    const chapter: WorkspaceChapter = await chapterResponse.json();
    const promptResponse = await page.request.post("/api/prompts", { data: {
        name: `Live smoke prompt ${crypto.randomUUID()}`, promptType: "scene_beat", maxTokens: 1024, temperature: 0.2,
        messages: [{ role: "system", content: "Write only a short passage of fiction." }, { role: "user", content: "{{scenebeat}}" }],
    } });
    expect(promptResponse.status(), await promptResponse.text()).toBe(201);
    const prompt: WorkspacePrompt = await promptResponse.json();
    try {
        await page.goto(`/?story=${story.id}&chapter=${chapter.id}`);
        await page.getByRole("textbox", { name: "Chapter editor" }).press("Alt+s");
        const beat = page.getByRole("region", { name: "SceneBeat", exact: true });
        await beat.getByLabel("SceneBeat prompt").selectOption(prompt.id);
        await beat.getByRole("textbox", { name: "SceneBeat instruction" }).fill("Write two short sentences of fiction in which a traveler hears a bell.");
        const started = page.waitForResponse((response) => response.url() === `${baseURL}/api/local-ai/scene-beat`, { timeout: 120_000 });
        await beat.getByRole("button", { name: "Generate", exact: true }).click();
        const response = await started;
        expect(response.status(), response.ok() ? undefined : await response.text()).toBe(200);
        expect(response.headers()["x-story-nexus-model"]).toBeTruthy();
        await expect(beat.getByRole("button", { name: "Accept response" })).toBeVisible({ timeout: 120_000 });
        const text = await beat.getByLabel("SceneBeat response").innerText();
        expect(text.trim().length).toBeGreaterThan(10);
        await beat.getByRole("button", { name: "Accept response" }).click();
        await expect.poll(async () => {
            const saved: WorkspaceChapter = await (await page.request.get(`/api/chapters/${chapter.id}`)).json();
            return JSON.parse(saved.content).root.children.find((node) => node.type === "generated-prose")?.generation?.promptId;
        }).toBe(prompt.id);
        await expect(page.getByText("Saved", { exact: true })).toBeVisible();
        await page.reload();
        await expect(page.getByRole("button", { name: /Select generated prose/ })).toBeVisible();
    } finally {
        await page.request.delete(`/api/prompts/${prompt.id}`);
    }
});
