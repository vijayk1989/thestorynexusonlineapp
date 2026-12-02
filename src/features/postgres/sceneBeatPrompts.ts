import systemPrompts from "@/data/systemPrompts";
import type { PromptMessage } from "@/types/story";
import { promptTypeLabels, type PromptLibrary, type WorkspacePrompt } from "./promptData";
import type { WorkspaceChat, WorkspaceChatMessage } from "./writingData";
import { writingContextVariables, type WritingContext } from "./storyContextPrompts";

export const builtInPrompts = systemPrompts.flatMap(({ id, name, promptType, messages, createdAt, ...settings }): WorkspacePrompt[] => {
    if (!id || !name || !promptType || promptType === "image_gen" || !(promptType in promptTypeLabels) || !messages) return [];
    return [{ ...settings, id, name, promptType, messages, allowedModels: settings.allowedModels ?? [], isSystem: true }];
});

export const builtInSceneBeat = builtInPrompts.find((prompt) => prompt.id === "scene-beat-system")!;
const builtInBrainstorm = builtInPrompts.find((prompt) => prompt.id === "brainstorm-system")!;

type SceneBeatContext = WritingContext & {
    title: string;
    language: string;
    synopsis?: string;
    chapterTitle: string;
    command: string;
    preceding: string;
    following: string;
    pov?: string;
};

function wordWindow(text: string, count: string | undefined, fromEnd: boolean) {
    if (count === undefined) return text;
    const limit = Math.max(0, Number(count));
    if (!limit) return "";
    const words = [...text.matchAll(/\S+/g)];
    if (words.length <= limit) return text;
    return fromEnd ? text.slice(words[words.length - limit].index) : text.slice(0, words[limit].index).trimEnd();
}

export function sceneBeatPromptSelection(library: PromptLibrary | null, override?: unknown) {
    const prompts = [...builtInPrompts, ...(library?.prompts ?? [])];
    const sceneBeats = prompts.filter((prompt) => prompt.promptType === "scene_beat");
    const defaultPrompt = sceneBeats.find((prompt) => prompt.id === library?.defaults.scene_beat) ?? builtInSceneBeat;
    const selected = sceneBeats.find((prompt) => prompt.id === override);
    const universal = prompts.find((prompt) => prompt.id === library?.defaults.universal_system && prompt.promptType === "universal_system");
    return { sceneBeats, defaultPrompt, selected, universal };
}

export function brainstormPromptSelection(library: PromptLibrary | null, chat: Pick<WorkspaceChat, "promptId" | "universalSystemPromptId">) {
    const prompts = [...builtInPrompts, ...(library?.prompts ?? [])];
    const choices = prompts.filter((prompt) => prompt.promptType === "brainstorm");
    const universalChoices = prompts.filter((prompt) => prompt.promptType === "universal_system");
    const selected = choices.find((prompt) => prompt.id === chat.promptId);
    const fallback = choices.find((prompt) => prompt.id === library?.defaults.brainstorm) ?? builtInBrainstorm;
    const universalSelected = universalChoices.find((prompt) => prompt.id === chat.universalSystemPromptId);
    const universal = chat.universalSystemPromptId === "" ? undefined : universalSelected ??
        universalChoices.find((prompt) => prompt.id === library?.defaults.universal_system);
    return { choices, universalChoices, selected, fallback, universalSelected, universal };
}

function withUniversal(prompt: WorkspacePrompt, universal?: WorkspacePrompt) {
    if (!universal) return prompt.messages;
    const index = prompt.messages.findIndex((message) => message.role === "system");
    const system = universal.messages[0];
    return index < 0 ? [system, ...prompt.messages] : prompt.messages.map((message, i) => i === index ? system : message);
}

function expandMessages(messages: PromptMessage[], resolve: (expression: string, role: PromptMessage["role"]) => string) {
    return messages.map(({ role, content }): PromptMessage => ({ role,
        content: content.replace(/\/\*[\s\S]*?\*\//g, "")
            .replace(/\{\{([^{}\n]+)\}\}/g, (_match, expression: string) => resolve(expression.trim(), role)).trim(),
    })).filter(({ content }) => content);
}

export function buildBrainstormMessages(prompt: WorkspacePrompt, universal: WorkspacePrompt | undefined,
    story: WritingContext & Pick<SceneBeatContext, "title" | "language" | "synopsis">, history: WorkspaceChatMessage[], input: string) {
    const chatHistory = history.map(({ role, content }) => `${role === "user" ? "Writer" : "Assistant"}: ${content}`).join("\n\n").slice(-20_000);
    const context = writingContextVariables(story, input);
    const text = {
        story_title: story.title, story_language: story.language, story_synopsis: story.synopsis?.slice(0, 4_000) ?? "",
        brainstorm_context: [`Story: ${story.title}`, `Language: ${story.language}`, story.synopsis?.slice(0, 4_000)].filter(Boolean).join("\n"),
        chat_history: chatHistory, user_input: input,
    };
    let usesHistory = false;
    let includesInput = false;
    const expanded = expandMessages(withUniversal(prompt, universal), (variable, role) => {
        if (variable === "brainstorm_context") return [text.brainstorm_context, context.overview()].filter(Boolean).join("\n\n");
        if (variable === "chat_history") usesHistory = true;
        if (role === "user" && variable === "user_input") includesInput = true;
        return Object.prototype.hasOwnProperty.call(text, variable) ? text[variable] : context.resolve(variable);
    });
    if (!includesInput) expanded.push({ role: "user", content: input });
    if (!usesHistory && chatHistory) {
        const lastUser = expanded.map(({ role }) => role).lastIndexOf("user");
        expanded[lastUser].content = `Conversation so far:\n${chatHistory}\n\n${expanded[lastUser].content}`;
    }
    return expanded;
}

export function buildSceneBeatMessages(prompt: WorkspacePrompt, universal: WorkspacePrompt | undefined, context: SceneBeatContext) {
    const storyContext = [`Story: ${context.title}`, `Language: ${context.language}`,
        context.synopsis && `Synopsis: ${context.synopsis.slice(0, 4_000)}`].filter(Boolean).join("\n");
    const text = {
        story_title: context.title, story_language: context.language, story_synopsis: context.synopsis?.slice(0, 4_000) ?? "",
        chapter_title: context.chapterTitle, chapter_content: [context.preceding, context.following].filter(Boolean).join("\n\n"),
        scenebeat: context.command, user_input: context.command, scenebeat_context: storyContext,
        pov: context.pov || "Third Person Omniscient",
    };
    const contextVariables = writingContextVariables(context, context.command, text.chapter_content);
    let includesInstruction = false;
    const expanded = expandMessages(withUniversal(prompt, universal), (expression, role) => {
        const [, variable, count] = /^(\w+)(?:\(\s*(\d+)\s*\))?$/.exec(expression) ?? [];
        if (role === "user" && (variable === "scenebeat" || variable === "user_input")) includesInstruction = true;
        if (variable === "previous_words") return wordWindow(context.preceding, count, true);
        if (variable === "after_words") return wordWindow(context.following, count, false);
        if (variable === "scenebeat_context") return [storyContext, contextVariables.overview()].filter(Boolean).join("\n\n");
        return Object.prototype.hasOwnProperty.call(text, variable) ? text[variable] : contextVariables.resolve(expression);
    });
    if (!includesInstruction) expanded.push({ role: "user", content: context.command });
    return expanded;
}
