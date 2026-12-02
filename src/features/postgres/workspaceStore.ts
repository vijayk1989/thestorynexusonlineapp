import { createStore } from "zustand";
import { postgresWorkspaceApi, WorkspaceRequestError } from "./api";
import type { readStoryBackup } from "./storyBackup";
import type { ChapterOrderChange, ChapterSummary, StoryInput, WorkspaceChapter, WorkspaceStory } from "./types";

type WorkspaceState = {
    stories: WorkspaceStory[] | null;
    chapters: { storyId: string; rows: ChapterSummary[] } | null;
    chapter: WorkspaceChapter | null;
    loadStories: (signal: AbortSignal) => Promise<void>;
    loadChapters: (storyId: string, signal?: AbortSignal) => Promise<void>;
    loadChapter: (chapterId: string, signal: AbortSignal) => Promise<void>;
    createStory: (input: StoryInput) => Promise<string>;
    importStory: (backup: ReturnType<typeof readStoryBackup>, importKey: string) => Promise<string>;
    updateStory: (id: string, input: StoryInput) => Promise<void>;
    deleteStory: (id: string) => Promise<void>;
    createChapter: (storyId: string, title: string) => Promise<WorkspaceChapter>;
    renameChapter: (id: string, title: string) => Promise<void>;
    reorderChapters: (storyId: string, order: ChapterOrderChange) => Promise<void>;
    deleteChapter: (storyId: string, id: string) => Promise<ChapterSummary[]>;
};

export function createPostgresWorkspaceStore() {
    return createStore<WorkspaceState>((set) => {
        const updateChapterList = (storyId: string, rows: ChapterSummary[]) => set(({ chapter }) => {
            if (chapter?.storyId !== storyId) return { chapters: { storyId, rows } };
            const summary = rows.find((row) => row.id === chapter.id);
            return { chapters: { storyId, rows }, chapter: summary ? { ...chapter, ...summary } : null };
        });

        return {
            stories: null,
            chapters: null,
            chapter: null,
            loadStories: async (signal) => {
                const stories = await postgresWorkspaceApi.listStories(signal);
                if (!signal.aborted) set({ stories });
            },
            loadChapters: async (storyId, signal) => {
                const rows = await postgresWorkspaceApi.listChapters(storyId, signal);
                if (!signal?.aborted) updateChapterList(storyId, rows);
            },
            loadChapter: async (chapterId, signal) => {
                const chapter = await postgresWorkspaceApi.loadChapter(chapterId, signal);
                if (!signal.aborted) set({ chapter });
            },
            createStory: async (input) => {
                const story = await postgresWorkspaceApi.createStory(input);
                set(({ stories }) => ({ stories: [...(stories ?? []), story] }));
                return story.id;
            },
            importStory: async (backup, importKey) => {
                const story = await postgresWorkspaceApi.importStory(backup, importKey);
                set(({ stories }) => ({ stories: [...(stories ?? []).filter((item) => item.id !== story.id), story] }));
                return story.id;
            },
            updateStory: async (id, input) => {
                const updated = await postgresWorkspaceApi.updateStory(id, input);
                set(({ stories }) => ({
                    stories: stories?.map((story) => story.id === id ? updated : story) ?? null,
                }));
            },
            deleteStory: async (id) => {
                try {
                    await postgresWorkspaceApi.deleteStory(id);
                } catch (error) {
                    if (!(error instanceof WorkspaceRequestError) || error.status !== 404) throw error;
                }
                set(({ stories, chapters, chapter }) => ({
                    stories: stories?.filter((story) => story.id !== id) ?? null,
                    chapters: chapters?.storyId === id ? null : chapters,
                    chapter: chapter?.storyId === id ? null : chapter,
                }));
            },
            createChapter: async (storyId, title) => {
                const chapter = await postgresWorkspaceApi.createChapter(storyId, title);
                set(({ chapters }) => ({
                    chapters: {
                        storyId,
                        rows: [...(chapters?.storyId === storyId ? chapters.rows : []), chapter],
                    },
                    chapter,
                }));
                return chapter;
            },
            renameChapter: async (id, title) => {
                const saved = await postgresWorkspaceApi.renameChapter(id, title);
                set(({ chapters, chapter }) => ({
                    chapters: chapters && {
                        ...chapters,
                        rows: chapters.rows.map((row) => row.id === id ? { ...row, title: saved.title } : row),
                    },
                    chapter: chapter?.id === id ? { ...chapter, title: saved.title } : chapter,
                }));
            },
            reorderChapters: async (storyId, order) => {
                updateChapterList(storyId, await postgresWorkspaceApi.reorderChapters(storyId, order));
            },
            deleteChapter: async (storyId, id) => {
                const rows = await postgresWorkspaceApi.deleteChapter(storyId, id);
                updateChapterList(storyId, rows);
                return rows;
            },
        };
    });
}
