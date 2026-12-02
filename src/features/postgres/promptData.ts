import type { AllowedModel, Prompt, PromptMessage } from "../../types/story";
import { validatePromptMessages } from "../prompts/utils/promptValidation";

export const promptTypeLabels = {
    scene_beat: "Scene Beat", brainstorm: "Brainstorm", universal_system: "Universal System",
    gen_summary: "Generate Summary", continue_writing: "Continue Writing", selection_specific: "Selection-Specific", other: "Other",
} satisfies Record<Exclude<Prompt["promptType"], "image_gen">, string>;

const defaultTypes = ["scene_beat", "brainstorm", "universal_system"] as const;
export { defaultTypes };
export type PromptDefaultType = typeof defaultTypes[number];
export type WorkspacePromptInput = Omit<Prompt, "id" | "createdAt" | "storyId" | "isSystem" | "isDemo" | "promptType"> & {
    promptType: keyof typeof promptTypeLabels;
};
export type WorkspacePrompt = WorkspacePromptInput & { id: string; createdAt?: string; isSystem?: boolean };
export type PromptLibrary = { prompts: WorkspacePrompt[]; defaults: Partial<Record<PromptDefaultType, string>> };

const providers = ["openai", "openrouter", "local", "openai_compatible", "nanogpt", "google"];

function record(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected a prompt object.");
    return value as Record<string, unknown>;
}

export function readAllowedModels(value: unknown): AllowedModel[] {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.length > 100) throw new Error("Invalid prompt model list.");
    return value.map((item) => {
        const { id, name, provider } = record(item);
        if (typeof id !== "string" || !id.trim() || id.length > 300 || id.includes("\0") ||
            typeof name !== "string" || name.length > 300 || name.includes("\0") ||
            typeof provider !== "string" || !providers.includes(provider)) throw new Error("Invalid prompt model.");
        return { id, name, provider: provider as AllowedModel["provider"] };
    });
}

export function readPromptInput(value: unknown): WorkspacePromptInput {
    const raw = record(value);
    const { name, description, promptType, messages } = raw;
    if (typeof name !== "string" || !name.trim() || name.trim().length > 200 || name.includes("\0")) {
        throw new Error("Prompt name must be between 1 and 200 characters.");
    }
    if (description !== undefined && (typeof description !== "string" || description.length > 2_000 || description.includes("\0"))) {
        throw new Error("Prompt description must be at most 2,000 characters.");
    }
    if (typeof promptType !== "string" || !Object.prototype.hasOwnProperty.call(promptTypeLabels, promptType)) {
        throw new Error("Choose a supported prompt type.");
    }
    const type = promptType as WorkspacePromptInput["promptType"];
    if (!Array.isArray(messages) || !messages.length || messages.length > 32 || !validatePromptMessages(messages, type) ||
        messages.some((message) => !message.content.trim() || message.content.includes("\0")) ||
        messages.reduce((length, message) => length + message.content.length, 0) > 100_000) {
        throw new Error(type === "universal_system" ? "A Universal System prompt needs one non-empty System message."
            : "A prompt needs 1 to 32 non-empty messages with at most 100,000 characters in total.");
    }
    const output: WorkspacePromptInput = {
        name: name.trim(), description: description as string | undefined, promptType: type,
        messages: messages.map(({ role, content }): PromptMessage => ({ role, content })),
        allowedModels: readAllowedModels(raw.allowedModels),
    };
    const limits = { temperature: 2, maxTokens: 32_768, top_p: 1, top_k: 100, repetition_penalty: 2, min_p: 1 } as const;
    for (const key of Object.keys(limits) as (keyof typeof limits)[]) {
        const setting = raw[key];
        if (setting === undefined) continue;
        if (typeof setting !== "number" || !Number.isFinite(setting) || setting < 0 || setting > limits[key] ||
            ((key === "maxTokens" || key === "top_k") && !Number.isInteger(setting))) throw new Error(`Invalid prompt setting ${key}.`);
        output[key] = setting;
    }
    if (raw.reasoning !== undefined) {
        const { enabled, useReasoning } = record(raw.reasoning);
        if (typeof enabled !== "boolean" || typeof useReasoning !== "boolean") throw new Error("Invalid prompt reasoning settings.");
        output.reasoning = { enabled, useReasoning };
    }
    if (typeof raw.multiModelEnabled === "boolean") output.multiModelEnabled = raw.multiModelEnabled;
    if (raw.parallelModels !== undefined) output.parallelModels = readAllowedModels(raw.parallelModels);
    return output;
}
