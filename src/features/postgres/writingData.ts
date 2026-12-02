import type { AIChat, AllowedModel, ChatMessage, PromptDraft, ResponseRule } from "../../types/story";
import { isResponseRule } from "../response-rules/responseRules";
import { readAllowedModels } from "./promptData";

export const uuidSource = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
export const uuidPattern = new RegExp(`^${uuidSource}$`, "i");
export const maxChatInput = 40_000;

export type WorkspaceChatMessage = Omit<ChatMessage, "timestamp" | "imageAssetIds"> & { timestamp: string; responseItalics?: boolean };
export type WorkspaceChat = Omit<AIChat, "createdAt" | "updatedAt" | "messages" | "draftImageAssetIds"> & {
    createdAt: string; updatedAt: string; messages: WorkspaceChatMessage[]; revision: number; promptId?: string; draftInput: string;
};
export type WorkspaceChatUpdate = Pick<WorkspaceChat, "title" | "messages" | "draftInput" | "promptId" | "universalSystemPromptId" | "revision">;
export type WorkspaceDraft = Omit<PromptDraft, "createdAt" | "updatedAt"> & { createdAt: string; updatedAt: string };
export type WorkspaceDraftInput = Pick<WorkspaceDraft, "source" | "chapterId" | "content" | "promptId" | "model">;

export function asRecord(value: unknown): Record<string, unknown> | undefined {
    if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
}

export function boundedText(value: unknown, label: string, limit: number) {
    if (typeof value !== "string" || value.length > limit || value.includes("\0")) {
        throw new Error(`${label} must be text with at most ${limit.toLocaleString("en-US")} characters.`);
    }
    return value;
}

function optionalText(value: unknown, label: string, limit: number) {
    return value == null ? undefined : boundedText(value, label, limit);
}

export function recordDate(value: unknown) {
    return typeof value === "string" && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : undefined;
}

export function readResponseRules(value: unknown): ResponseRule[] {
    if (!Array.isArray(value) || value.length > 100) throw new Error("Save up to 100 response rules.");
    const ids = new Set<string>();
    return value.map((rule, index) => {
        if (!isResponseRule(rule)) throw new Error(`Response rule ${index + 1} is invalid.`);
        const { id, name, action, enabled, sceneBeat, brainstorm, pattern, flags, replacement } = rule;
        for (const entry of [id, name, pattern, flags, replacement]) boundedText(entry, "Response rule field", 4_000);
        if (!id || ids.has(id)) throw new Error("Each response rule needs a unique ID.");
        ids.add(id);
        return { id, name, action, enabled, sceneBeat, brainstorm, pattern, flags, replacement };
    });
}

export function readChatMessages(value: unknown): WorkspaceChatMessage[] {
    if (!Array.isArray(value) || value.length > 2_000) throw new Error("A chat can contain up to 2,000 messages.");
    const ids = new Set<string>();
    return value.map((entry): WorkspaceChatMessage => {
        const message = asRecord(entry);
        if (message?.role !== "user" && message?.role !== "assistant") throw new Error("Invalid Brainstorm message role.");
        const id = typeof message.id === "string" && message.id ? boundedText(message.id, "Message ID", 200) : crypto.randomUUID();
        if (ids.has(id)) throw new Error("Chat message IDs must be unique.");
        ids.add(id);
        return {
            id, role: message.role, content: boundedText(message.content, "Message", 200_000),
            timestamp: recordDate(message.timestamp) ?? new Date().toISOString(),
            originalContent: optionalText(message.originalContent, "Original message", 200_000),
            editedAt: recordDate(message.editedAt), editedBy: optionalText(message.editedBy, "Message editor", 200),
            edited: message.edited === true ? true : undefined,
            responseItalics: typeof message.responseItalics === "boolean" ? message.responseItalics : undefined,
        };
    });
}

export function readChatText(value: Record<string, unknown>) {
    const title = boundedText(value.title ?? "Brainstorm", "Chat title", 200).trim();
    if (!title) throw new Error("Enter a chat title.");
    return {
        title, messages: readChatMessages(value.messages ?? []),
        draftInput: boundedText(value.draftInput ?? "", "Unsent input", maxChatInput),
        promptId: optionalText(value.promptId, "Prompt ID", 200),
        universalSystemPromptId: optionalText(value.universalSystemPromptId, "Universal System prompt ID", 200),
    };
}

export function readDraftInput(value: Record<string, unknown>): WorkspaceDraftInput {
    const { source, chapterId, model } = value;
    if (source !== "scene_beat" && source !== "brainstorm") throw new Error("Choose a prompt draft source.");
    const content = boundedText(value.content, "Prompt draft", maxChatInput);
    if (!content.trim()) throw new Error("Write a prompt before saving a draft.");
    return {
        source, content, chapterId: optionalText(chapterId, "Chapter ID", 200),
        promptId: optionalText(value.promptId, "Prompt ID", 200),
        model: model == null ? undefined : readAllowedModels([model])[0] as AllowedModel,
    };
}
