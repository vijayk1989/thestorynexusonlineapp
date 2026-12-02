import { useCallback, useEffect, useState, type ReactNode } from "react";

import { AutoFocusPlugin } from "@lexical/react/LexicalAutoFocusPlugin.js";
import { LexicalComposer } from "@lexical/react/LexicalComposer.js";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext.js";
import { ContentEditable } from "@lexical/react/LexicalContentEditable.js";
import { LexicalErrorBoundary } from "@lexical/react/LexicalErrorBoundary.js";
import { HistoryPlugin } from "@lexical/react/LexicalHistoryPlugin.js";
import { ListPlugin } from "@lexical/react/LexicalListPlugin.js";
import { RichTextPlugin } from "@lexical/react/LexicalRichTextPlugin.js";
import { AlertCircle, CheckCircle2, Loader2 } from "lucide-react";

import { useChapterStore } from "@/features/chapters/stores/useChapterStore";
import { isEditorE2E } from "@/features/ai/previewAi";
import { useEditorSaveStatusStore, type EditorSaveStatus } from "@/features/editor/stores/useEditorSaveStatusStore";
import { useStoryContext } from "@/features/stories/context/StoryContext";
import { cn } from "@/lib/utils";

import { mainLexicalEditorConfig, postgresEditorNodes } from "./editorConfig";
import { FloatingToolbarPlugin } from "./floatingToolbar/FloatingToolbarPlugin";
import { AssetImageInsertPlugin } from "./plugins/AssetImageInsertPlugin";
import { ChapterContentPlugin } from "./plugins/ChapterContentPlugin";
import { LorebookHighlightPlugin } from "./plugins/LorebookHighlightPlugin";
import { SceneBeatShortcutPlugin } from "./plugins/SceneBeatShortcutPlugin";
import { SlashCommandPlugin } from "./plugins/SlashCommandPlugin";
import { EditorE2EBridge } from "./testing/EditorE2EBridge";
import { WordCountPlugin } from "./plugins/WordCountPlugin";
import { StoryToolbarPlugin } from "./toolbar/StoryToolbarPlugin";
import { SimpleWriteButton } from "./SimpleWriteButton";
import { GeneratedProsePlugin } from "./plugins/GeneratedProsePlugin";

type MainLexicalEditorProps = {
    maximizeButton?: ReactNode;
    remote?: {
        chapter: { title: string; content: string };
        status: EditorSaveStatus;
        onChange: (content: string) => void;
    };
};

export function MainLexicalEditor({ maximizeButton, remote }: MainLexicalEditorProps) {
    const { currentChapterId } = useStoryContext();
    const { currentChapter, getChapter } = useChapterStore();
    const { status } = useEditorSaveStatusStore();
    const [wordCount, setWordCount] = useState(0);
    const [isSimpleWriting, setIsSimpleWriting] = useState(false);
    const [floatingAnchorElem, setFloatingAnchorElem] = useState<HTMLElement | null>(null);
    const localWorkspace = !remote;
    const activeChapter = remote?.chapter ?? currentChapter;

    const onScrollerRef = useCallback((elem: HTMLDivElement | null) => {
        if (elem !== null) {
            setFloatingAnchorElem(elem);
        }
    }, []);

    useEffect(() => {
        if (localWorkspace && currentChapterId) {
            getChapter(currentChapterId);
        }
    }, [currentChapterId, getChapter, localWorkspace]);

    if (!activeChapter || (localWorkspace && !currentChapterId)) {
        return (
            <div className="flex h-full items-center justify-center">
                <p className="text-muted-foreground">Select a chapter to start editing</p>
            </div>
        );
    }

    const editorConfig = remote
        ? { ...mainLexicalEditorConfig, nodes: postgresEditorNodes, editorState: remote.chapter.content }
        : mainLexicalEditorConfig;

    return (
        <LexicalComposer initialConfig={editorConfig}>
            <div className="sn-main-editor-shell">
                <div className="sn-main-editor-header">
                    <div className="min-w-0 flex-1">
                        <div className="truncate font-heading text-lg font-semibold text-primary">
                            {activeChapter.title}
                        </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                        <div className="sn-main-editor-header-word-count">
                            {wordCount} {wordCount === 1 ? "word" : "words"}
                        </div>
                        {localWorkspace && isEditorE2E && <SimpleWriteButton onStreamingChange={setIsSimpleWriting} />}
                        <SaveStatusIndicator status={remote?.status ?? status} />
                        {maximizeButton}
                    </div>
                </div>

                <div className={cn("sn-main-editor", isSimpleWriting && "sn-main-editor-streaming")}>
                    <EditorInteractivityGuard disabled={isSimpleWriting} />
                    <StoryToolbarPlugin postgres={!!remote} />
                    {remote ? <WatchEditorContent onChange={remote.onChange} /> : <ChapterContentPlugin />}
                    <RichTextPlugin
                        contentEditable={
                            <div className="sn-main-editor-scroller" ref={onScrollerRef}>
                                <ContentEditable
                                    className="sn-main-editor-content-editable"
                                    aria-label="Chapter editor"
                                />
                            </div>
                        }
                        placeholder={
                            <div className="sn-main-editor-placeholder">
                                Begin writing this chapter...
                            </div>
                        }
                        ErrorBoundary={LexicalErrorBoundary}
                    />
                    <HistoryPlugin />
                    <GeneratedProsePlugin />
                    <ListPlugin />
                    <SceneBeatShortcutPlugin postgres={!!remote} />
                    {localWorkspace && (
                        <>
                            <AssetImageInsertPlugin />
                            <LorebookHighlightPlugin />
                            <SlashCommandPlugin />
                            <FloatingToolbarPlugin anchorElem={floatingAnchorElem} />
                            {isEditorE2E && <EditorE2EBridge />}
                        </>
                    )}
                    <AutoFocusPlugin />
                    <WordCountPlugin onChange={setWordCount} />
                </div>
            </div>
        </LexicalComposer>
    );
}

function WatchEditorContent({ onChange }: { onChange: (content: string) => void }) {
    const [editor] = useLexicalComposerContext();

    useEffect(() => {
        let previousContent = JSON.stringify(editor.getEditorState().toJSON());
        return editor.registerUpdateListener(({ editorState, dirtyElements, dirtyLeaves }) => {
            if (!dirtyElements.size && !dirtyLeaves.size) return;
            const content = JSON.stringify(editorState.toJSON());
            if (content === previousContent) return;
            previousContent = content;
            onChange(content);
        });
    }, [editor, onChange]);

    return null;
}

function EditorInteractivityGuard({ disabled }: { disabled: boolean }) {
    const [editor] = useLexicalComposerContext();

    useEffect(() => {
        if (!disabled) return;

        const wasEditable = editor.isEditable();
        editor.setEditable(false);

        return () => {
            editor.setEditable(wasEditable);
        };
    }, [disabled, editor]);

    return null;
}

function SaveStatusIndicator({ status }: { status: EditorSaveStatus }) {
    const isSaved = status === "saved";
    const isSaving = status === "saving";
    const isError = status === "error";
    const label = isSaved ? "Saved" : isSaving ? "Saving..." : isError ? "Save failed" : "Unsaved changes";

    return (
        <div className="flex items-center gap-1.5 text-xs">
            <div
                className={cn(
                    "flex items-center gap-1.5 whitespace-nowrap",
                    isSaved && "text-emerald-400",
                    isSaving && "text-muted-foreground",
                    status === "pending" && "text-amber-400",
                    isError && "text-destructive"
                )}
            >
                {isSaving ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : isError ? (
                    <AlertCircle className="h-3.5 w-3.5" />
                ) : (
                    <CheckCircle2 className="h-3.5 w-3.5" />
                )}
                <span>{label}</span>
            </div>
        </div>
    );
}
