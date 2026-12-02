import type { ChapterOrderChange, ChapterSave, ChapterSummary, LocalWriter, StoryInput, WorkspaceChapter,
    WorkspaceSession, WorkspaceStory, WorkspaceWriter } from "./types";
import { maxStoryImportBytes, type readStoryBackup, type StoryJsonBackup } from "./storyBackup";
import type { PromptDefaultType, PromptLibrary, WorkspacePrompt, WorkspacePromptInput } from "./promptData";
import type { ResponseRule } from "@/types/story";
import type { WorkspaceChat, WorkspaceChatUpdate, WorkspaceDraft, WorkspaceDraftInput } from "./writingData";
import type { WorkspaceStoryContextData } from "./storyContextData";
import { maxTemplatesImportBytes, type ProseDraftInput, type TemplateInput, type WorkspaceProseDraft, type WorkspaceTemplate } from "./savedWritingData";

export class WorkspaceRequestError extends Error {
    constructor(readonly status: number, message: string) {
        super(message);
    }
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
    const response = await fetch(`/api${path}`, options);
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
        throw new WorkspaceRequestError(response.status, payload?.error ?? "The workspace request failed.");
    }
    if (payload === null) throw new Error("The workspace returned an invalid response.");
    return payload as T;
}

function write(method: "POST" | "PUT" | "PATCH", value: unknown) {
    return {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(value),
    };
}

export const postgresWorkspaceApi = {
    session: (signal?: AbortSignal) => request<WorkspaceSession>("/session", { signal }),
    signIn: (writer: LocalWriter) => request<{ writer: WorkspaceWriter }>("/session", write("POST", { writer })),
    startGoogleSignIn: () => request<{ url: string }>("/session/google", { method: "POST" }),
    signOut: () => request<object>("/session", { method: "DELETE" }),
    responseRules: (signal?: AbortSignal) => request<ResponseRule[]>("/response-rules", { signal }),
    saveResponseRules: (rules: ResponseRule[]) => request<ResponseRule[]>("/response-rules", write("PUT", { rules })),
    listChats: (storyId: string, signal?: AbortSignal) => request<WorkspaceChat[]>(`/stories/${storyId}/brainstorm`, { signal }),
    createChat: (storyId: string) => request<WorkspaceChat>(`/stories/${storyId}/brainstorm`, write("POST", {})),
    loadChat: (id: string) => request<WorkspaceChat>(`/brainstorm/${id}`),
    saveChat: (id: string, state: WorkspaceChatUpdate) => request<WorkspaceChat>(`/brainstorm/${id}`, write("PUT", state)),
    deleteChat: (id: string) => request<object>(`/brainstorm/${id}`, { method: "DELETE" }),
    listDrafts: (storyId: string, signal?: AbortSignal) => request<WorkspaceDraft[]>(`/stories/${storyId}/prompt-drafts`, { signal }),
    createDraft: (storyId: string, draft: WorkspaceDraftInput) => request<WorkspaceDraft>(`/stories/${storyId}/prompt-drafts`, write("POST", draft)),
    renameDraft: (id: string, name: string) => request<WorkspaceDraft>(`/prompt-drafts/${id}`, write("PATCH", { name })),
    deleteDraft: (id: string) => request<object>(`/prompt-drafts/${id}`, { method: "DELETE" }),
    listProseDrafts: (id: string, signal?: AbortSignal) => request<WorkspaceProseDraft[]>(`/stories/${id}/prose-drafts`, { signal }),
    saveProseDraft: (id: string, draft: ProseDraftInput) => request<WorkspaceProseDraft>(`/stories/${id}/prose-drafts`, write("POST", draft)),
    deleteProseDraft: (id: string) => request<object>(`/prose-drafts/${id}`, { method: "DELETE" }),
    listTemplates: (signal?: AbortSignal) => request<WorkspaceTemplate[]>("/templates", { signal }),
    saveTemplate: (template: TemplateInput, id?: string) =>
        request<WorkspaceTemplate>(id ? `/templates/${id}` : "/templates", write(id ? "PUT" : "POST", template)),
    deleteTemplate: (id: string) => request<object>(`/templates/${id}`, { method: "DELETE" }),
    importTemplates: (templates: unknown) => {
        const options = write("POST", { templates });
        if (new Blob([options.body]).size > maxTemplatesImportBytes) throw new Error("Choose a template file under 8 MiB.");
        return request<{ imported: number; skipped: number; templates: WorkspaceTemplate[] }>("/templates/import", options);
    },
    listPrompts: (signal?: AbortSignal) => request<PromptLibrary>("/prompts", { signal }),
    savePrompt: (prompt: WorkspacePromptInput, id?: string) =>
        request<WorkspacePrompt>(id ? `/prompts/${id}` : "/prompts", write(id ? "PUT" : "POST", prompt)),
    deletePrompt: (id: string) => request<object>(`/prompts/${id}`, { method: "DELETE" }),
    setPromptDefault: (type: PromptDefaultType, promptId: string | null) =>
        request<PromptLibrary>(`/prompts/defaults/${type}`, write("PUT", { promptId })),
    importPrompts: (file: unknown) => request<{ imported: number; skipped: number; library: PromptLibrary }>("/prompts/import", write("POST", file)),
    listStories: (signal?: AbortSignal) => request<WorkspaceStory[]>("/stories", { signal }),
    createStory: (story: StoryInput) => request<WorkspaceStory>("/stories", write("POST", story)),
    importStory: (backup: ReturnType<typeof readStoryBackup>, importKey: string) => {
        const options = write("POST", { ...backup, importKey });
        if (new Blob([options.body]).size > maxStoryImportBytes) {
            throw new Error("Story details and chapters exceed the 16 MB import limit.");
        }
        return request<WorkspaceStory>("/stories/import", options);
    },
    exportStory: (id: string) => request<StoryJsonBackup>(`/stories/${id}/export`),
    storyContext: (id: string, signal?: AbortSignal) => request<WorkspaceStoryContextData>(`/stories/${id}/context`, { signal }),
    saveStoryContext: (id: string, context: WorkspaceStoryContextData) =>
        request<WorkspaceStoryContextData>(`/stories/${id}/context`, write("PUT", context)),
    updateStory: (id: string, story: StoryInput) => request<WorkspaceStory>(`/stories/${id}`, write("PUT", story)),
    deleteStory: (id: string) => request<object>(`/stories/${id}`, { method: "DELETE" }),
    listChapters: (storyId: string, signal?: AbortSignal) =>
        request<ChapterSummary[]>(`/stories/${storyId}/chapters`, { signal }),
    createChapter: (storyId: string, title: string) =>
        request<WorkspaceChapter>(`/stories/${storyId}/chapters`, write("POST", { title })),
    reorderChapters: (storyId: string, order: ChapterOrderChange) =>
        request<ChapterSummary[]>(`/stories/${storyId}/chapters/order`, write("PUT", order)),
    deleteChapter: (storyId: string, id: string) =>
        request<ChapterSummary[]>(`/stories/${storyId}/chapters/${id}`, { method: "DELETE" }),
    loadChapter: (id: string, signal?: AbortSignal) => request<WorkspaceChapter>(`/chapters/${id}`, { signal }),
    renameChapter: (id: string, title: string) =>
        request<{ title: string }>(`/chapters/${id}`, write("PATCH", { title })),
    saveChapter: (id: string, save: ChapterSave) =>
        request<{ revision: number }>(`/chapters/${id}`, write("PUT", save)),
};
