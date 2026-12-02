import type { Draft, Template } from "../../types/story";
import { countWordsInText } from "../../components/editor/mainLexicalEditor/serialization/lexicalToPlainText";
import { boundedText, maxChatInput } from "./writingData";

export type ProseDraftInput = Pick<Draft, "name" | "content" | "sceneBeatCommand" | "modelName" | "modelProvider" |
    "promptId" | "promptName" | "lorebookContext"> & { formatResponseItalics?: boolean; chapterId?: string | null };
export type WorkspaceProseDraft = ProseDraftInput & Pick<Draft, "id" | "storyId" | "wordCount"> & {
    createdAt: string;
    chapterTitle?: string | null;
};
export type TemplateInput = Pick<Template, "name" | "content"> & { templateType: "chat" | "other" };
export type WorkspaceTemplate = TemplateInput & { id: string; createdAt: string };

export const maxProseDraftLength = 500_000;
export const maxTemplatesImportBytes = 8 * 1024 * 1024;

function requiredText(value: unknown, label: string, limit: number) {
    const text = boundedText(value, label, limit);
    if (!text.trim()) throw new Error(`Enter ${label.toLowerCase()}.`);
    return text;
}

function optionalText(value: unknown, label: string, limit: number) {
    return value == null ? undefined : boundedText(value, label, limit);
}

export function readProseDraft(value: Record<string, unknown>) {
    const content = requiredText(value.content, "Prose draft", maxProseDraftLength);
    const lorebookContext = value.lorebookContext ?? [];
    if (!Array.isArray(lorebookContext) || lorebookContext.length > 2_000) {
        throw new Error("Invalid draft lorebook context.");
    }
    const details = {
        sceneBeatCommand: optionalText(value.sceneBeatCommand, "SceneBeat instruction", 40_000),
        modelName: optionalText(value.modelName, "Model name", 500),
        modelProvider: optionalText(value.modelProvider, "Model provider", 200),
        promptId: optionalText(value.promptId, "Prompt ID", 200),
        promptName: optionalText(value.promptName, "Prompt name", 200),
        lorebookContext: lorebookContext.length ? lorebookContext.map((name: unknown) => boundedText(name, "Lorebook entry name", 200)) : undefined,
        formatResponseItalics: value.formatResponseItalics === true ? true : undefined,
    };
    return {
        name: requiredText(value.name, "Draft name", 200).trim(), content, wordCount: countWordsInText(content),
        chapterId: optionalText(value.chapterId, "Chapter ID", 200), details,
    };
}

export function readTemplate(value: Record<string, unknown>): TemplateInput {
    const type = value.templateType ?? "chat";
    if (type !== "chat" && type !== "other") throw new Error("Invalid template type.");
    return { name: requiredText(value.name, "Template name", 200).trim(),
        content: requiredText(value.content, "Template content", maxChatInput), templateType: type };
}
