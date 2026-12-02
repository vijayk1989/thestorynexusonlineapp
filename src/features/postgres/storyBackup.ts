import { EMPTY_CHAPTER_CONTENT } from "../chapters/utils/emptyChapterContent";
import type { StoryInput, WorkspaceStory } from "./types";
import { asRecord, boundedText, readChatText, readDraftInput, recordDate, type WorkspaceChat, type WorkspaceDraft } from "./writingData";
import { readChapterContext, readLorebookEntries, readTimelineEvents, type ChapterContext, type ContextEvent, type ContextLore } from "./storyContextData";
import { readProseDraft, type WorkspaceProseDraft } from "./savedWritingData";

export const maxStoryImportBytes = 16 * 1024 * 1024;
export const maxChapterContentLength = 2_000_000;

type BackupChapter = ChapterContext & { id?: string; title: string; order: number; content: string };

export type StoryJsonBackup = {
    type: "story";
    version: "1.0";
    exportDate: string;
    story: WorkspaceStory & { createdAt: string };
    chapters: (BackupChapter & { id: string; storyId: string; createdAt: string; wordCount: number })[];
    lorebookEntries: (ContextLore & { storyId: string })[];
    timelineEvents: (ContextEvent & { storyId: string })[];
    sceneBeats: [];
    aiChats: Omit<WorkspaceChat, "revision">[];
    promptDrafts?: WorkspaceDraft[];
    drafts?: WorkspaceProseDraft[];
};

function readRelatedRecords<T>(value: unknown, label: string, read: (record: Record<string, unknown>) => T) {
    if (value == null) return [];
    if (!Array.isArray(value) || value.length > 2_000) throw new Error(`Invalid ${label} in story backup.`);
    return value.map((item) => {
        const record = asRecord(item);
        if (!record) throw new Error(`Invalid ${label} in story backup.`);
        return read(record);
    });
}

export function readWorkspaceText(value: unknown, label: string) {
    if (typeof value !== "string" || !value.trim() || value.trim().length > 200) {
        throw new Error(`${label} must be between 1 and 200 characters.`);
    }
    if (value.includes("\0")) throw new Error(`${label} contains an invalid character.`);
    return value.trim();
}

// Check the serialized tree without loading a browser editor or changing the stored JSON.
export function inspectChapterContent(content: string, canEditNode?: (node: Record<string, unknown>) => boolean) {
    const root = asRecord(asRecord(JSON.parse(content))?.root);
    if (root?.type !== "root" || !Array.isArray(root.children)) throw new Error("Invalid Lexical chapter content.");

    const pending: unknown[] = [root];
    let editable = true;
    while (pending.length) {
        const node = asRecord(pending.pop());
        if (!node || typeof node.type !== "string" || !node.type ||
            (node.children !== undefined && !Array.isArray(node.children))) {
            throw new Error("Invalid Lexical chapter content.");
        }
        if (canEditNode && !canEditNode(node)) editable = false;
        for (const child of (node.children as unknown[] ?? [])) pending.push(child);
    }
    return { empty: root.children.length === 0, editable };
}

export function readStoryBackup(value: unknown) {
    const data = asRecord(value);
    const details = asRecord(data?.story);
    if (data?.type !== "story" || data.version !== "1.0" || !details || !Array.isArray(data.chapters)) {
        throw new Error("Choose a Story Nexus story JSON backup (version 1.0).");
    }

    const synopsis = details.synopsis ?? "";
    if (typeof synopsis !== "string" || synopsis.includes("\0")) throw new Error("Invalid story synopsis.");

    const story: StoryInput = {
        title: readWorkspaceText(details.title, "Story title"),
        author: readWorkspaceText(details.author, "Author"),
        language: readWorkspaceText(details.language, "Language"),
        synopsis,
    };
    const chapters = data.chapters.map((value, index): BackupChapter => {
        const label = `Chapter ${index + 1}`;
        const chapter = asRecord(value);
        const order = chapter?.order;
        if (typeof order !== "number" || !Number.isSafeInteger(order) || order < 0) {
            throw new Error(`${label} has an invalid order.`);
        }
        const title = readWorkspaceText(chapter.title, `${label} title`);
        const content = chapter.content ?? "";
        if (typeof content !== "string" || content.length > maxChapterContentLength) {
            throw new Error(`${label} must contain serialized Lexical content of at most 2 million characters.`);
        }
        let empty: boolean;
        try {
            empty = !content.trim() || inspectChapterContent(content).empty;
        } catch {
            throw new Error(`${label} contains invalid Lexical content.`);
        }
        return { ...readChapterContext(chapter), id: typeof chapter.id === "string" ? chapter.id : undefined,
            title, order, content: empty ? EMPTY_CHAPTER_CONTENT : content };
    });
    chapters.sort((a, b) => a.order - b.order);
    const aiChats = readRelatedRecords(data.aiChats, "Brainstorm chats", (chat) => ({
        ...readChatText(chat), chapterId: typeof chat.chapterId === "string" ? chat.chapterId : undefined,
        createdAt: recordDate(chat.createdAt), updatedAt: recordDate(chat.updatedAt),
    }));
    const promptDrafts = readRelatedRecords(data.promptDrafts, "prompt drafts", (draft) => ({
        ...readDraftInput(draft), name: readWorkspaceText(draft.name, "Prompt draft name"),
        chapterTitle: draft.chapterTitle == null ? undefined : boundedText(draft.chapterTitle, "Chapter title", 200),
        createdAt: recordDate(draft.createdAt), updatedAt: recordDate(draft.updatedAt),
    }));
    const drafts = readRelatedRecords(data.drafts, "prose drafts", (draft) => {
        const { details, ...record } = readProseDraft(draft);
        return { ...record, ...details,
            chapterTitle: draft.chapterTitle == null ? undefined : boundedText(draft.chapterTitle, "Chapter title", 200),
            createdAt: recordDate(draft.createdAt) };
    });
    return { type: "story" as const, version: "1.0" as const, story, chapters, aiChats, promptDrafts, drafts,
        lorebookEntries: readLorebookEntries(data.lorebookEntries), timelineEvents: readTimelineEvents(data.timelineEvents) };
}
