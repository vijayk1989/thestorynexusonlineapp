import { readChapterNoteText } from "./chapterNoteText";
import { emptyStoryContext, type ContextLore, type StoryContextDetails } from "./storyContextData";
import type { ChapterSummary } from "./types";

export type WritingContext = {
    storyContext?: StoryContextDetails;
    chapterId?: string;
    chapters?: Pick<ChapterSummary, "id" | "position">[];
};

const loreCategories = new Map<string, ContextLore["category"]>([
    ["all_characters", "character"], ["all_locations", "location"], ["all_items", "item"], ["all_events", "event"],
    ["all_notes", "note"], ["all_synopsis", "synopsis"], ["all_starting_scenarios", "starting scenario"],
    ["all_magic_systems", "magic system"], ["all_world_rules", "world rule"],
]);

function entryNames({ name, aliases }: ContextLore) {
    return [name, ...aliases].filter(Boolean);
}

function matchingEntries(entries: ContextLore[], text: string) {
    if (!text.trim()) return [];
    return entries.filter((entry) => entryNames(entry).some((name) => {
        const phrase = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        return new RegExp(`(?:^|[^\\p{L}\\p{N}_])${phrase}(?=$|[^\\p{L}\\p{N}_])`, "iu").test(text);
    }));
}

export function writingContextVariables({ storyContext = emptyStoryContext, chapterId, chapters = [] }: WritingContext,
    instruction: string, chapterContent = "") {
    const entries = storyContext.lorebookEntries.filter((entry) => !entry.isDisabled);
    const entryById = new Map(entries.map((entry) => [entry.id, entry]));
    const chapterContext = chapterId ? storyContext.chapters[chapterId] : undefined;
    const chapterPositions = new Map(chapters.map(({ id, position }) => [id, position]));
    const chapterPosition = chapterId ? chapterPositions.get(chapterId) : undefined;
    const outline = chapterContext?.outline?.content.trim().slice(0, 4_000) ?? "";
    const notes = readChapterNoteText(chapterContext?.notes?.content).trim().slice(0, 4_000);
    let chapterMatches: ContextLore[] | undefined;
    let instructionMatches: ContextLore[] | undefined;
    const chapterLore = () => chapterMatches ??= matchingEntries(entries, chapterContent);
    const instructionLore = () => instructionMatches ??= matchingEntries(entries, instruction);

    const formatLore = (records: ContextLore[]) => records.map((entry) => {
        const relationships = entry.metadata?.relationships?.flatMap(({ targetId, type, description }) => {
            const target = entryById.get(targetId);
            return target ? [`- ${type}: ${target.name}${description ? ` — ${description}` : ""}`] : [];
        });
        return [
            `${entry.category.toUpperCase()}: ${entry.name}`,
            entry.metadata?.type && `Type: ${entry.metadata.type}`,
            `Description: ${entry.description.slice(0, 4_000)}`,
            relationships?.length && `Relationships:\n${relationships.join("\n")}`,
        ].filter(Boolean).join("\n");
    }).join("\n\n").slice(0, 12_000);

    const timeline = (currentOnly = false) => storyContext.timelineEvents
        .filter((event) => !event.isDisabled && (!event.chapterId || chapterPositions.has(event.chapterId)))
        .map((event) => ({ ...event, position: event.chapterId ? chapterPositions.get(event.chapterId) : event.chapterOrder }))
        .filter((event) => currentOnly ? !!chapterId && event.chapterId === chapterId :
            chapterPosition === undefined || event.position === undefined || event.position <= chapterPosition)
        .sort((a, b) => (a.position ?? Number.MAX_SAFE_INTEGER) - (b.position ?? Number.MAX_SAFE_INTEGER) || a.eventOrder - b.eventOrder)
        .map((event) => {
            const names = (ids: string[]) => ids.flatMap((id) => entryById.get(id)?.name ?? []);
            const participants = [...names(event.participantIds), ...(event.unresolvedParticipants ?? [])];
            const related = names(event.relatedLorebookEntryIds ?? []);
            const location = event.locationId && entryById.get(event.locationId)?.name;
            return [
                `${event.position != null ? `Chapter ${event.position}, ` : ""}Event ${event.eventOrder}: ${event.title}`,
                event.timeLabel && `Time: ${event.timeLabel}`, location && `Location: ${location}`,
                participants.length && `Participants: ${participants.join(", ")}`, related.length && `Related entries: ${related.join(", ")}`,
                `Summary: ${event.summary.slice(0, 4_000)}`,
            ].filter(Boolean).join("\n");
        }).join("\n\n").slice(0, 8_000);

    return {
        overview() {
            const matched = new Set([...chapterLore(), ...instructionLore()]);
            const lore = formatLore([...matched]);
            const chronology = timeline();
            return [outline && `Chapter outline:\n${outline}`, notes && `Chapter notes:\n${notes}`,
                lore && `Lorebook:\n${lore}`, chronology && `Timeline:\n${chronology}`].filter(Boolean).join("\n\n");
        },
        resolve(expression: string) {
            if (expression === "chapter_outline") return outline;
            if (expression === "chapter_notes") return notes;
            if (expression === "timeline_current_chapter") return timeline(true);
            if (["timeline", "timeline_up_to_current_chapter", "all_timelines"].includes(expression)) return timeline();
            if (expression === "all_entries") return formatLore(entries);
            const category = loreCategories.get(expression);
            if (category) return formatLore(entries.filter((entry) => entry.category === category));
            if (["matched_entries_chapter", "lorebook_chapter_matched_entries", "lorebook_data"].includes(expression)) return formatLore(chapterLore());
            if (expression === "lorebook_scenebeat_matched_entries") return formatLore(instructionLore());
            const [, lookup, name] = /^(lorebook|character)\s+(.+)$/.exec(expression) ?? [];
            const matched = name && entries.find((entry) => (lookup === "lorebook" || entry.category === "character") &&
                entryNames(entry).some((alias) => alias.toLowerCase() === name.toLowerCase()));
            return matched ? formatLore([matched]) : "";
        },
    };
}
