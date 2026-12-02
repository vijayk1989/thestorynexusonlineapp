import { expect, test } from "vitest";
import { readPromptInput } from "../../src/features/postgres/promptData";
import { buildSceneBeatMessages, builtInSceneBeat, sceneBeatPromptSelection } from "../../src/features/postgres/sceneBeatPrompts";
import { readLorebookEntries, readTimelineEvents } from "../../src/features/postgres/storyContextData";
import { writingContextVariables } from "../../src/features/postgres/storyContextPrompts";

const context = {
    title: "The Lantern", chapterTitle: "The door", language: "French", synopsis: "A quiet night",
    command: "The bell rings. $& {{story_title}}", preceding: "one two three", following: "four five six",
};

test("resolves ordered prompt messages once and replaces the first System message", () => {
    const custom = { id: "scene", ...readPromptInput({
        name: "A SceneBeat", promptType: "scene_beat", messages: [
            { role: "system", content: "Replace this" },
            { role: "assistant", content: "/* comment */{{previous_words(2)}}" },
            { role: "user", content: "{{scenebeat}} / {{after_words(2)}} / {{character:Unknown}}" },
        ],
    }) };
    const universal = { id: "universal", ...readPromptInput({
        name: "Style", promptType: "universal_system", messages: [{ role: "system", content: "Write in {{story_language}}." }],
    }) };
    const selection = sceneBeatPromptSelection({ prompts: [custom, universal], defaults: { scene_beat: custom.id, universal_system: universal.id } });
    expect(buildSceneBeatMessages(selection.defaultPrompt, selection.universal, context)).toEqual([
        { role: "system", content: "Write in French." },
        { role: "assistant", content: "two three" },
        { role: "user", content: "The bell rings. $& {{story_title}} / four five /" },
    ]);
    expect(buildSceneBeatMessages(custom, undefined, context)[0].content).toBe("Replace this");
});

test("uses the bundled SceneBeat when a selected default no longer exists and includes the instruction when needed", () => {
    const selection = sceneBeatPromptSelection({ prompts: [], defaults: { scene_beat: "deleted" } }, "unknown");
    expect(selection.defaultPrompt).toEqual(builtInSceneBeat);
    expect(selection.selected).toBeUndefined();
    const standalone = { id: "standalone", ...readPromptInput({
        name: "A SceneBeat", promptType: "scene_beat", messages: [{ role: "user", content: "Describe the setting." }],
    }) };
    expect(buildSceneBeatMessages(standalone, undefined, context)).toEqual([
        { role: "user", content: "Describe the setting." }, { role: "user", content: context.command },
    ]);
});

test("matches lorebook aliases as phrases and limits timeline context to the current chapter", () => {
    const variables = writingContextVariables({
        chapterId: "middle",
        chapters: [{ id: "opening", position: 1 }, { id: "middle", position: 2 }, { id: "later", position: 3 }],
        storyContext: {
            chapters: { middle: { outline: { content: "Open the sluice." } } },
            lorebookEntries: readLorebookEntries([
                { id: "keeper", name: "The Keeper", aliases: ["Ann"], category: "character" },
                { id: "archivist", name: "The Archivist", aliases: ["A. Finch"], category: "character" },
                { id: "hidden", name: "Secret Witness", isDisabled: true },
            ]),
            timelineEvents: readTimelineEvents([
                { title: "Walk to the bridge", chapterId: "opening" },
                { title: "Cross the bridge", chapterId: "middle", participantIds: ["keeper", "hidden"] },
                { title: "Beyond the bridge", chapterId: "later" },
                { title: "Scrapped event", chapterId: "middle", isDisabled: true },
            ]),
        },
    }, "Ann greets A. Finch.", "Anna entered the room.");
    expect(variables.resolve("matched_entries_chapter")).toBe("");
    expect(variables.resolve("lorebook_scenebeat_matched_entries")).toContain("CHARACTER: The Archivist");
    expect(variables.resolve("timeline_current_chapter")).toContain("Participants: The Keeper");
    expect(variables.resolve("timeline_current_chapter")).not.toMatch(/Walk to|Beyond|Scrapped|Secret Witness/);
    expect(variables.resolve("timeline")).toContain("Walk to the bridge");
    expect(variables.resolve("timeline")).not.toContain("Beyond the bridge");
    expect(variables.overview()).toContain("Open the sluice.");
});
