import { createContext, useEffect, useRef, useState } from "react";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext.js";
import { $createParagraphNode, $getNodeByKey, $getRoot, HISTORY_PUSH_TAG, SKIP_DOM_SELECTION_TAG } from "lexical";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { povUsesCharacter } from "@/features/chapters/utils/pov";
import { readLocalWritingStream, requestLocalWriting } from "@/features/postgres/localWritingGeneration";
import { buildSceneBeatMessages, sceneBeatPromptSelection } from "@/features/postgres/sceneBeatPrompts";
import type { PromptLibrary } from "@/features/postgres/promptData";
import type { WritingContext } from "@/features/postgres/storyContextPrompts";
import { ResponseTextPreview } from "@/features/response-rules/ResponseTextPreview";
import { WorkspacePromptDrafts } from "@/features/postgres/WorkspacePromptDrafts";
import { SaveWorkspaceProseDraft } from "@/features/postgres/WorkspaceProseDrafts";
import { applyResponseRules, hasItalicResponseRule } from "@/features/response-rules/responseRules";
import type { ProseGenerationMetadata, ResponseRule } from "@/types/story";
import { $createAcceptedProse, $isGeneratedProseNode } from "../GeneratedProseNode";
import { $isSceneBeatNode, SCENE_BEAT_SNAPSHOT_TAG } from "../SceneBeatNode";
import { SCENE_BEAT_NODE_KEY_ATTR } from "./insertSceneBeat";
import type { SceneBeatNodeSnapshot } from "./types";

type StoryContext = WritingContext & { id: string; title: string; language: string; synopsis?: string; chapterId: string; chapterTitle: string;
    canGenerate: boolean; promptLibrary: PromptLibrary | null; rules: ResponseRule[] | null };
export const PostgresSceneBeatContext = createContext<StoryContext | null>(null);

export function PostgresSceneBeat({ nodeKey, snapshot, story }: { nodeKey: string; snapshot: SceneBeatNodeSnapshot; story: StoryContext }) {
    const [editor] = useLexicalComposerContext();
    const [command, setCommand] = useState(snapshot.command ?? "");
    const [streamed, setStreamed] = useState<string | null>(null);
    const [error, setError] = useState("");
    const active = useRef<AbortController | null>(null);
    const { sceneBeats, defaultPrompt, selected, universal } = sceneBeatPromptSelection(story.promptLibrary, snapshot.metadata?.promptId);

    useEffect(() => setCommand(snapshot.command ?? ""), [snapshot.command]);
    useEffect(() => () => {
        const request = active.current;
        active.current = null;
        request?.abort();
    }, []);

    const updateSnapshot = (changes: Partial<SceneBeatNodeSnapshot>) => editor.update(() => {
        const node = $getNodeByKey(nodeKey);
        if ($isSceneBeatNode(node)) node.setSceneBeatSnapshot(changes);
    }, { tag: [SCENE_BEAT_SNAPSHOT_TAG, SKIP_DOM_SELECTION_TAG] });

    const updateCommand = (value: string) => {
        setCommand(value);
        updateSnapshot({ command: value, sceneBeatId: snapshot.sceneBeatId || crypto.randomUUID() });
    };

    const generate = async () => {
        if (active.current || !command.trim() || !story.canGenerate || !story.promptLibrary || !story.rules || !story.storyContext) return;
        const rules = story.rules;
        const request = new AbortController();
        const sceneBeatId = snapshot.sceneBeatId || crypto.randomUUID();
        active.current = request;
        setError("");
        setStreamed("");

        const { preceding, following } = editor.getEditorState().read(() => {
            const before: string[] = [];
            const after: string[] = [];
            let prose = before;
            for (const node of $getRoot().getChildren()) {
                if (node.getKey() === nodeKey) prose = after;
                if ($isSceneBeatNode(node) || ($isGeneratedProseNode(node) && node.isDisabled())) continue;
                prose.push(node.getTextContent());
            }
            return { preceding: before.join("\n\n").slice(-12_000), following: after.join("\n\n").slice(0, 12_000) };
        });
        const prompt = selected ?? defaultPrompt;
        const pov = snapshot.povType && povUsesCharacter(snapshot.povType) && typeof snapshot.povCharacter === "string" && snapshot.povCharacter
            ? `${snapshot.povType} (${snapshot.povCharacter})` : snapshot.povType;
        const promptMessages = buildSceneBeatMessages(prompt, universal, {
            ...story, command: command.trim().slice(0, 10_000), preceding, following,
            pov,
        });
        let raw = "";
        let modelId = "";
        try {
            const response = await requestLocalWriting("scene-beat", { messages: promptMessages, temperature: prompt.temperature, maxTokens: prompt.maxTokens || undefined }, request.signal);
            modelId = response.modelId;
            await readLocalWritingStream(response.stream, (text) => {
                raw += text;
                if (active.current === request) setStreamed(raw);
            });
            if (!raw.trim() && !request.signal.aborted && active.current === request) setError("LM Studio returned no prose. Try again.");
        } catch (error) {
            if (!request.signal.aborted && active.current === request) {
                setError(error instanceof Error ? error.message : "Generation failed. Try again.");
            }
        } finally {
            if (active.current === request) {
                active.current = null;
                const generatedContent = applyResponseRules(raw, rules, "sceneBeat").trim();
                if (generatedContent) {
                    const generationMetadata: ProseGenerationMetadata = {
                        id: crypto.randomUUID(), sceneBeatId, sceneBeatCommand: command,
                        model: modelId ? { id: modelId, name: modelId, provider: "local" } : undefined,
                        generatedAt: new Date().toISOString(), promptId: prompt.id, promptName: prompt.name,
                        promptMessages, mode: "standard", formatResponseItalics: hasItalicResponseRule(rules, "sceneBeat"),
                    };
                    updateSnapshot({ sceneBeatId, generatedContent, generationMetadata, accepted: false });
                }
                setStreamed(null);
            }
        }
    };

    const accept = () => editor.update(() => {
        const beat = $getNodeByKey(nodeKey);
        if (!$isSceneBeatNode(beat)) return;
        const { accepted, generatedContent, generationMetadata } = beat.getSnapshot();
        if (accepted || !generatedContent?.trim()) return;

        const prose = $createAcceptedProse(generatedContent, generationMetadata);
        const next = beat.getNextSibling();
        beat.insertAfter(prose);
        if (!next || next.getType() === "scene-beat") prose.insertAfter($createParagraphNode());
        beat.setSceneBeatSnapshot({ accepted: true });
    }, { tag: [HISTORY_PUSH_TAG, SKIP_DOM_SELECTION_TAG] });

    const remove = () => editor.update(() => {
        const beat = $getNodeByKey(nodeKey);
        if (!$isSceneBeatNode(beat)) return;
        if ($getRoot().getChildrenSize() === 1) $getRoot().append($createParagraphNode());
        beat.remove();
    }, { tag: HISTORY_PUSH_TAG });

    const running = streamed !== null;
    const preview = streamed ?? (snapshot.accepted ? "" : snapshot.generatedContent);
    return (
        <section aria-label="SceneBeat" {...{ [SCENE_BEAT_NODE_KEY_ATTR]: nodeKey }} className="my-3 space-y-3 rounded-md border border-border bg-surface p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-medium">SceneBeat</h3>
                <Button size="sm" variant="ghost" onClick={remove}>Remove SceneBeat</Button>
            </div>
            <Label className="flex flex-wrap items-center gap-2">
                SceneBeat prompt
                <select className="h-8 min-w-0 max-w-full rounded-md border border-input bg-background px-2 text-sm"
                    value={selected?.id ?? ""} disabled={running || !story.promptLibrary} onChange={(event) => {
                        updateSnapshot({ metadata: { ...snapshot.metadata, promptId: event.target.value || undefined } });
                    }}>
                    <option value="">Default ({defaultPrompt.name})</option>
                    {sceneBeats.map((item) => <option key={item.id} value={item.id}>
                        {item.name}{item.isSystem ? " (Built-in)" : ""}
                    </option>)}
                </select>
            </Label>
            <Textarea aria-label="SceneBeat instruction" maxLength={10_000} value={command} disabled={running}
                onChange={(event) => updateCommand(event.target.value)} />
            {preview && (
                <div aria-label="SceneBeat response" className="whitespace-pre-wrap break-words rounded-md bg-background p-3 text-sm">
                    <ResponseTextPreview text={preview} italics={!running && snapshot.generationMetadata?.formatResponseItalics} />
                </div>
            )}
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <div className="flex flex-wrap gap-2">
                {running ? (
                    <Button size="sm" variant="outline" onClick={() => active.current?.abort()}>Stop</Button>
                ) : (
                    <>
                        {story.canGenerate && <Button size="sm" variant="outline" disabled={!command.trim() || !story.promptLibrary || !story.rules || !story.storyContext} onClick={generate}>
                            {snapshot.generatedContent ? "Generate again" : "Generate"}
                        </Button>}
                        {preview && <Button size="sm" onClick={accept}>Accept response</Button>}
                        {preview && <SaveWorkspaceProseDraft storyId={story.id} draft={{
                            chapterId: story.chapterId, content: preview,
                            sceneBeatCommand: snapshot.generationMetadata?.sceneBeatCommand ?? snapshot.command,
                            modelName: snapshot.generationMetadata?.model?.name, modelProvider: snapshot.generationMetadata?.model?.provider,
                            promptId: snapshot.generationMetadata?.promptId, promptName: snapshot.generationMetadata?.promptName,
                            formatResponseItalics: snapshot.generationMetadata?.formatResponseItalics,
                        }} />}
                        <WorkspacePromptDrafts storyId={story.id} snapshot={{ source: "scene_beat", chapterId: story.chapterId,
                            content: command, promptId: (selected ?? defaultPrompt).id }} onLoad={updateCommand} />
                    </>
                )}
            </div>
        </section>
    );
}
