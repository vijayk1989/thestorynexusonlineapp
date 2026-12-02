import { expect, test } from "@playwright/test";
import type { WorkspacePrompt } from "../../src/features/postgres/promptData";
import type { WorkspaceTemplate } from "../../src/features/postgres/savedWritingData";
import type { WorkspaceStory } from "../../src/features/postgres/types";
import type { WorkspaceChat } from "../../src/features/postgres/writingData";

test("uses LM Studio for a Brainstorm conversation and restores the replies after reload", async ({ page, baseURL }) => {
    expect(process.env.E2E_LOCAL_LLM, "Run npm.cmd run test:postgres:llm to check the local model first.").toBe("true");
    await page.context().route("**/*", (route) => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
    const signIn = await page.request.post("/api/session", { data: { writer: "Writer One" } });
    expect(signIn.status()).toBe(200);
    const storyResponse = await page.request.post("/api/stories", { data: {
        title: `Live Brainstorm smoke ${crypto.randomUUID()}`, author: "Local test", language: "English",
    } });
    expect(storyResponse.status(), await storyResponse.text()).toBe(201);
    const story: WorkspaceStory = await storyResponse.json();
    const storyPath = `/api/stories/${story.id}`;
    let prompt: WorkspacePrompt | undefined;
    let template: WorkspaceTemplate | undefined;
    try {
        const promptResponse = await page.request.post("/api/prompts", { data: {
            name: `Live Brainstorm prompt ${crypto.randomUUID()}`, promptType: "brainstorm", maxTokens: 1024, temperature: 0.2,
            messages: [{ role: "system", content: "Brainstorm fiction in {{story_language}}. Keep each reply under 60 words." },
                { role: "user", content: "{{chat_history}}\n\n{{user_input}}" }],
        } });
        expect(promptResponse.status(), await promptResponse.text()).toBe(201);
        prompt = await promptResponse.json();
        const opening = "Suggest two reasons why the lighthouse might suddenly go dark.";
        const templateResponse = await page.request.post("/api/templates", { data: {
            name: `Live Brainstorm template ${crypto.randomUUID()}`, content: opening,
        } });
        expect(templateResponse.status(), await templateResponse.text()).toBe(201);
        template = await templateResponse.json();

        await page.goto(`/?story=${story.id}`);
        const openBrainstorm = () => page.getByRole("button", { name: "Brainstorm", exact: true }).click();
        await openBrainstorm();
        const panel = page.getByRole("dialog", { name: "Brainstorm", exact: true });
        await panel.getByRole("button", { name: "New Chat" }).click();
        await panel.getByLabel("Brainstorm prompt").selectOption(prompt.id);
        await expect(panel.getByLabel("Brainstorm prompt")).toHaveValue(prompt.id);
        await panel.getByLabel("Universal System prompt").selectOption("none");
        await expect(panel.getByLabel("Universal System prompt")).toHaveValue("none");

        const input = panel.getByLabel("Brainstorm input");
        const replies = panel.getByRole("article", { name: "Brainstorm response" }).locator("p");
        const send = async (count: number) => {
            const started = page.waitForResponse((response) => response.url() === `${baseURL}/api/local-ai/brainstorm`, { timeout: 90_000 });
            await panel.getByRole("button", { name: "Send", exact: true }).click();
            const response = await started;
            expect(response.status(), response.ok() ? undefined : await response.text()).toBe(200);
            expect(response.headers()["content-type"]).toContain("text/event-stream");
            expect(response.headers()["x-story-nexus-model"]).toBeTruthy();
            await expect(replies).toHaveCount(count, { timeout: 90_000 });
            await expect(replies.last()).toHaveText(/\S/);
            await expect(panel.getByText("Chat saved", { exact: true })).toBeVisible();
            return response.request().postDataJSON().messages.map(({ content }) => content).join("\n");
        };

        await panel.getByRole("combobox", { name: "Insert template" }).selectOption(template.id);
        await expect(input).toHaveValue(opening);
        expect(await send(1)).toContain(opening);

        const followUp = "Turn one of those reasons into a single scene beat.";
        await input.fill(followUp);
        const followUpPrompt = await send(2);
        expect(followUpPrompt).toContain(`Writer: ${opening}`);
        expect(followUpPrompt).toContain("Assistant: ");
        expect(followUpPrompt).toContain(followUp);
        const savedReplies = await replies.allTextContents();

        const chatsResponse = await page.request.get(`${storyPath}/brainstorm`);
        expect(chatsResponse.ok(), await chatsResponse.text()).toBe(true);
        const [chat]: WorkspaceChat[] = await chatsResponse.json();
        expect(chat.messages.map(({ role }) => role)).toEqual(["user", "assistant", "user", "assistant"]);
        expect(chat.messages[0].content).toBe(opening);
        expect(chat.messages[2].content).toBe(followUp);
        expect(followUpPrompt).toContain(chat.messages[1].content);
        expect(chat.draftInput).toBe("");

        await page.reload();
        await openBrainstorm();
        await expect(replies).toHaveText(savedReplies);
        await expect(input).toHaveValue("");
    } finally {
        if (template) await page.request.delete(`/api/templates/${template.id}`);
        if (prompt) await page.request.delete(`/api/prompts/${prompt.id}`);
        await page.request.delete(storyPath);
    }
});
