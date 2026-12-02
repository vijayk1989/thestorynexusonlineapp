import { LOREBOOK_CATEGORIES, type LorebookEntry, type TimelineEvent } from "../../types/story";
import { asRecord, boundedText, recordDate } from "./writingData";

export type ContextText = { content: string; lastUpdated?: string };
export type ChapterContext = { outline?: ContextText; notes?: ContextText };
export type ContextLore = Omit<LorebookEntry, "storyId" | "createdAt"> & { createdAt: string };
export type ContextEvent = Omit<TimelineEvent, "storyId" | "createdAt" | "updatedAt"> & { createdAt: string; updatedAt?: string };
export type StoryContextDetails = {
    chapters: Record<string, ChapterContext>;
    lorebookEntries: ContextLore[];
    timelineEvents: ContextEvent[];
};
export type WorkspaceStoryContextData = StoryContextDetails & { revision: number };

export const emptyStoryContext: StoryContextDetails = { chapters: {}, lorebookEntries: [], timelineEvents: [] };
export const maxContextText = 200_000;

function text(value: unknown, label: string, max = 200) {
    return boundedText(value ?? "", label, max);
}

function name(value: unknown, label: string) {
    const result = text(value, label).trim();
    if (!result) throw new Error(`Enter a ${label.toLowerCase()}.`);
    return result;
}

function list<T>(value: unknown, label: string, read: (item: unknown) => T) {
    if (value == null) return [];
    if (!Array.isArray(value) || value.length > 2_000) throw new Error(`Invalid ${label}. Use at most 2,000 items.`);
    return value.map(read);
}

function strings(value: unknown, label: string) {
    return [...new Set(list(value, label, (item) => name(item, label)))];
}

function order(value: unknown) {
    return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function chapterText(value: unknown, label: string, limit = maxContextText) {
    if (value == null) return undefined;
    const record = asRecord(value);
    if (!record) throw new Error(`Invalid ${label.toLowerCase()}.`);
    return { content: text(record.content, label, limit), lastUpdated: recordDate(record.lastUpdated) };
}

export function readChapterContext(chapter: Record<string, unknown>): ChapterContext {
    return { outline: chapterText(chapter.outline, "Chapter outline"), notes: chapterText(chapter.notes, "Chapter notes", maxContextText * 5) };
}

export function readLorebookEntries(value: unknown): ContextLore[] {
    return list(value, "lorebook entries", (item) => {
        const entry = asRecord(item);
        if (!entry) throw new Error("Invalid lorebook entry.");
        const category = LOREBOOK_CATEGORIES.find((category) => entry.category === category) ?? "note";
        const metadata = asRecord(entry.metadata);
        return {
            id: text(entry.id, "Lorebook entry ID") || crypto.randomUUID(),
            name: name(entry.name, "Lorebook entry name"), category,
            description: text(entry.description, "Lorebook description", maxContextText),
            aliases: strings(entry.aliases, "Alias"), tags: strings(entry.tags, "Tag"),
            isDisabled: entry.isDisabled === true,
            createdAt: recordDate(entry.createdAt) ?? new Date().toISOString(),
            metadata: metadata && {
                type: text(metadata.type, "Lorebook type") || undefined,
                importance: (["major", "minor", "background"] as const).find((item) => metadata.importance === item),
                status: (["active", "inactive", "historical"] as const).find((item) => metadata.status === item),
                customFields: asRecord(metadata.customFields),
                relationships: list(metadata.relationships, "lorebook relationships", (item) => {
                    const relationship = asRecord(item);
                    return { targetId: name(relationship?.targetId, "Relationship target"),
                        type: text(relationship?.type, "Relationship type"), description: text(relationship?.description, "Relationship description", maxContextText) || undefined };
                }),
            },
        };
    });
}

export function readTimelineEvents(value: unknown): ContextEvent[] {
    return list(value, "timeline events", (item) => {
        const event = asRecord(item);
        if (!event) throw new Error("Invalid timeline event.");
        return {
            id: text(event.id, "Timeline event ID") || crypto.randomUUID(),
            chapterId: text(event.chapterId, "Timeline chapter ID") || undefined,
            chapterOrder: order(event.chapterOrder), eventOrder: order(event.eventOrder) ?? 1,
            title: name(event.title, "Timeline event title"), summary: text(event.summary, "Timeline summary", maxContextText),
            participantIds: strings(event.participantIds, "Participant ID"),
            unresolvedParticipants: strings(event.unresolvedParticipants, "Participant name"),
            relatedLorebookEntryIds: strings(event.relatedLorebookEntryIds, "Related entry ID"),
            locationId: text(event.locationId, "Location ID") || undefined,
            timeLabel: text(event.timeLabel, "Time label") || undefined, source: event.source === "extracted" ? "extracted" : "manual",
            isDisabled: event.isDisabled === true,
            createdAt: recordDate(event.createdAt) ?? new Date().toISOString(), updatedAt: recordDate(event.updatedAt),
        };
    });
}

export function readStoryContext(value: Record<string, unknown>): WorkspaceStoryContextData {
    const revision = order(value.revision);
    const chapters = asRecord(value.chapters);
    if (revision === undefined || revision >= 2_147_483_647 || !chapters) throw new Error("Invalid story context.");
    return {
        revision,
        chapters: Object.fromEntries(Object.entries(chapters).map(([id, item]) => {
            const chapter = asRecord(item);
            if (!chapter) throw new Error("Invalid chapter context.");
            return [id, readChapterContext(chapter)];
        })),
        lorebookEntries: readLorebookEntries(value.lorebookEntries),
        timelineEvents: readTimelineEvents(value.timelineEvents),
    };
}

export function remapStoryContext(details: StoryContextDetails, chapterIds: Map<string, string>, loreIds: Map<string, string>): StoryContextDetails {
    const remapIds = (ids: string[] = []) => ids.flatMap((id) => loreIds.get(id) ?? []);
    return {
        chapters: Object.fromEntries(Object.entries(details.chapters).flatMap(([id, data]) => {
            const chapterId = chapterIds.get(id);
            return chapterId ? [[chapterId, data]] : [];
        })),
        lorebookEntries: details.lorebookEntries.map((entry) => ({
            ...entry, id: loreIds.get(entry.id)!,
            metadata: entry.metadata && { ...entry.metadata, relationships: entry.metadata.relationships?.flatMap((relationship) => {
                const targetId = loreIds.get(relationship.targetId);
                return targetId ? [{ ...relationship, targetId }] : [];
            }) },
        })),
        timelineEvents: details.timelineEvents.map((event) => ({
            ...event, chapterId: event.chapterId ? chapterIds.get(event.chapterId) : undefined,
            chapterOrder: event.chapterId ? undefined : event.chapterOrder,
            participantIds: remapIds(event.participantIds),
            relatedLorebookEntryIds: remapIds(event.relatedLorebookEntryIds),
            locationId: event.locationId ? loreIds.get(event.locationId) : undefined,
        })),
    };
}
