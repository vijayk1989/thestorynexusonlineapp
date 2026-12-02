export const localWriters = ["Writer One", "Writer Two"] as const;

export type LocalWriter = typeof localWriters[number];

export type WorkspaceWriter = { id: string; name: string };
export type WorkspaceSession = { mode: "local" | "neon"; writer: WorkspaceWriter | null };

export type StoryInput = {
    title: string;
    author: string;
    language: string;
    synopsis?: string;
};

export type WorkspaceStory = StoryInput & { id: string };

export type ChapterSummary = { id: string; storyId: string; title: string; position: number };

export type WorkspaceChapter = ChapterSummary & { content: string; revision: number };

export type ChapterSave = Pick<WorkspaceChapter, "content" | "revision">;

export type ChapterOrderChange = { previousChapterIds: string[]; chapterIds: string[] };
