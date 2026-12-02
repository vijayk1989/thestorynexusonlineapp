import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { createEditor } from "lexical";
import { ArrowDown, ArrowUp, BookOpen, Download, Ellipsis, FilePlus, Pencil, Plus, Trash2 } from "lucide-react";
import { useSearchParams } from "react-router";
import { useStore } from "zustand";
import { MainLexicalEditor } from "@/components/editor/mainLexicalEditor";
import { postgresEditorNodes } from "@/components/editor/mainLexicalEditor/editorConfig";
import { PostgresSceneBeatContext } from "@/components/editor/mainLexicalEditor/nodes/scene-beat/PostgresSceneBeat";
import { lexicalToPlainText } from "@/components/editor/mainLexicalEditor/serialization/lexicalToPlainText";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
    AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { EditorSaveStatus } from "@/features/editor/stores/useEditorSaveStatusStore";
import { CreateStoryDialog } from "@/features/stories/components/CreateStoryDialog";
import { EditStoryDialog } from "@/features/stories/components/EditStoryDialog";
import { downloadAsFile } from "@/utils/exportUtils";
import { postgresWorkspaceApi, WorkspaceRequestError } from "./api";
import { inspectChapterContent } from "./storyBackup";
import { StoryImportDialog } from "./StoryImportDialog";
import { WorkspacePrompts } from "./WorkspacePrompts";
import { WorkspaceBrainstorm } from "./WorkspaceBrainstorm";
import { WorkspaceResponseRules } from "./WorkspaceResponseRules";
import { WorkspaceStoryContext } from "./WorkspaceStoryContext";
import { WorkspaceProseDrafts } from "./WorkspaceProseDrafts";
import type { WorkspaceStoryContextData } from "./storyContextData";
import type { PromptLibrary } from "./promptData";
import type { ResponseRule } from "@/types/story";
import { localWriters, type ChapterSummary, type WorkspaceChapter, type WorkspaceSession, type WorkspaceStory, type WorkspaceWriter } from "./types";
import { usePostgresAutosave } from "./usePostgresAutosave";
import { createPostgresWorkspaceStore } from "./workspaceStore";

type DeleteTarget = { kind: "story"; story: WorkspaceStory } | { kind: "chapter"; chapter: ChapterSummary };

export default function PostgresWorkspace() {
    const [session, setSession] = useState<WorkspaceSession | null>(null);
    const [loading, setLoading] = useState(true);
    const [pending, setPending] = useState(false);
    const [error, setError] = useState(() =>
        new URLSearchParams(window.location.search).get("auth") === "google-failed"
            ? "Google sign-in didn’t finish. Try again." : "");

    useEffect(() => {
        const controller = new AbortController();
        postgresWorkspaceApi.session(controller.signal)
            .then(setSession)
            .catch((error: unknown) => {
                if (controller.signal.aborted) return;
                setError(error instanceof Error ? error.message : "Could not load the session.");
            })
            .finally(() => {
                if (!controller.signal.aborted) setLoading(false);
            });
        return () => controller.abort();
    }, []);

    const changeWriter = async (update: () => Promise<WorkspaceWriter | null>) => {
        setPending(true);
        setError("");
        try {
            const writer = await update();
            setSession((current) => current && { ...current, writer });
        } catch (error) {
            setError(error instanceof Error ? error.message : "Could not update the session.");
        } finally {
            setPending(false);
        }
    };

    const signInWithGoogle = async () => {
        setPending(true);
        setError("");
        try {
            const { url } = await postgresWorkspaceApi.startGoogleSignIn();
            window.location.assign(url);
        } catch (error) {
            setError(error instanceof Error ? error.message : "Could not open Google sign-in.");
            setPending(false);
        }
    };

    const writer = session?.writer;
    if (writer) {
        return (
            <WriterWorkspace
                key={writer.id}
                writer={writer.name}
                canGenerate={session.mode === "local"}
                signingOut={pending}
                onSignOut={() => changeWriter(async () => {
                    await postgresWorkspaceApi.signOut();
                    return null;
                })}
                sessionError={error}
            />
        );
    }

    return (
        <main className="grid min-h-screen place-items-center bg-background p-6">
            <div className="w-full max-w-sm space-y-4">
                <h1 className="font-heading text-2xl font-semibold">The Story Nexus</h1>
                {loading && <p role="status">Opening workspace…</p>}
                {session?.mode === "local" && (
                    <>
                        <p className="text-sm text-muted-foreground">Sign in with a local test identity.</p>
                        <div className="flex flex-wrap gap-2">
                            {localWriters.map((item) => (
                                <Button key={item} variant="outline" disabled={pending}
                                    onClick={() => changeWriter(async () => (await postgresWorkspaceApi.signIn(item)).writer)}>
                                    Continue as {item}
                                </Button>
                            ))}
                        </div>
                    </>
                )}
                {session?.mode === "neon" && (
                    <Button disabled={pending} onClick={signInWithGoogle}>
                        {pending ? "Opening Google…" : "Continue with Google"}
                    </Button>
                )}
                {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            </div>
        </main>
    );
}

function WriterWorkspace({
    writer,
    canGenerate,
    signingOut,
    onSignOut,
    sessionError,
}: {
    writer: string;
    canGenerate: boolean;
    signingOut: boolean;
    onSignOut: () => void;
    sessionError: string;
}) {
    const [workspace] = useState(createPostgresWorkspaceStore);
    const {
        stories, chapters, chapter, loadStories, loadChapters, loadChapter,
        createStory, importStory, updateStory, deleteStory, createChapter, renameChapter, reorderChapters, deleteChapter,
    } = useStore(workspace);
    const [params, setParams] = useSearchParams();
    const [chapterSave, setChapterSave] = useState<{ id: string; status: EditorSaveStatus } | null>(null);
    const [error, setError] = useState("");
    const [reload, setReload] = useState(0);
    const [loadingChapter, setLoadingChapter] = useState(true);
    const [editingStory, setEditingStory] = useState<WorkspaceStory | null>(null);
    const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
    const [deleteError, setDeleteError] = useState("");
    const [changingStructure, setChangingStructure] = useState(false);
    const [orderError, setOrderError] = useState<{ message: string; stale: boolean } | null>(null);
    const [exportError, setExportError] = useState("");
    const [promptLibrary, setPromptLibrary] = useState<PromptLibrary | null>(null);
    const [promptLoadError, setPromptLoadError] = useState("");
    const [promptRefresh, setPromptRefresh] = useState(0);
    const [responseRules, setResponseRules] = useState<ResponseRule[] | null>(null);
    const [rulesError, setRulesError] = useState("");
    const [rulesRefresh, setRulesRefresh] = useState(0);
    const [contextState, setContextState] = useState<{ storyId: string; data: WorkspaceStoryContextData | null; error: string }>();
    const [contextRefresh, setContextRefresh] = useState(0);

    const selectedStory = stories?.find((story) => story.id === params.get("story")) ?? stories?.[0];
    const storyId = selectedStory?.id;
    const chapterRows = chapters?.storyId === storyId ? chapters?.rows : undefined;
    const chapterId = chapterRows?.find((row) => row.id === params.get("chapter"))?.id ?? chapterRows?.[0]?.id;
    const context = contextState?.storyId === storyId ? contextState : undefined;
    const writingContext = { storyContext: context?.data ?? undefined, chapterId, chapters: chapterRows };
    const managementDisabled = changingStructure || signingOut;
    const navigationDisabled = (chapterSave?.id === chapterId && chapterSave?.status !== "saved" && !!chapterId) || managementDisabled;
    const onStatus = useCallback((id: string, status: EditorSaveStatus) => setChapterSave({ id, status }), []);

    useEffect(() => {
        const controller = new AbortController();
        setPromptLoadError("");
        postgresWorkspaceApi.listPrompts(controller.signal).then((library) => {
            if (!controller.signal.aborted) setPromptLibrary(library);
        }).catch((error: Error) => {
            if (!controller.signal.aborted) setPromptLoadError(error.message);
        });
        return () => controller.abort();
    }, [promptRefresh]);

    useEffect(() => {
        const controller = new AbortController();
        setRulesError("");
        postgresWorkspaceApi.responseRules(controller.signal).then((rules) => {
            if (!controller.signal.aborted) setResponseRules(rules);
        }).catch((error: Error) => {
            if (!controller.signal.aborted) setRulesError(error.message);
        });
        return () => controller.abort();
    }, [rulesRefresh]);

    useEffect(() => {
        if (!storyId) return;
        const controller = new AbortController();
        setContextState({ storyId, data: null, error: "" });
        postgresWorkspaceApi.storyContext(storyId, controller.signal).then((data) => {
            if (!controller.signal.aborted) setContextState({ storyId, data, error: "" });
        }).catch((error: Error) => {
            if (!controller.signal.aborted) setContextState({ storyId, data: null, error: error.message });
        });
        return () => controller.abort();
    }, [storyId, contextRefresh]);

    useEffect(() => {
        const controller = new AbortController();
        loadStories(controller.signal).catch((error: Error) => {
            if (!controller.signal.aborted) setError(error.message);
        });
        return () => controller.abort();
    }, [loadStories]);

    useEffect(() => {
        if (!storyId) return;
        const controller = new AbortController();
        setError("");
        setOrderError(null);
        setExportError("");
        loadChapters(storyId, controller.signal).catch((error: Error) => {
            if (!controller.signal.aborted) setError(error.message);
        });
        return () => controller.abort();
    }, [storyId, loadChapters]);

    useEffect(() => {
        if (!chapterId) return;
        const controller = new AbortController();
        setError("");
        setLoadingChapter(true);
        loadChapter(chapterId, controller.signal)
            .catch((error: Error) => {
                if (!controller.signal.aborted) setError(error.message);
            })
            .finally(() => {
                if (!controller.signal.aborted) setLoadingChapter(false);
            });
        return () => controller.abort();
    }, [chapterId, loadChapter, reload]);

    const selectChapter = (story: string, chapter?: string) => {
        setParams(chapter ? { story, chapter } : { story }, { replace: true });
    };

    const addChapter = async (title: string) => {
        if (!storyId) throw new Error("Choose a story.");
        const created = await createChapter(storyId, title);
        selectChapter(storyId, created.id);
    };

    const downloadStory = async () => {
        if (!storyId || navigationDisabled) return;
        setChangingStructure(true);
        setExportError("");
        try {
            const backup = await postgresWorkspaceApi.exportStory(storyId);
            const title = backup.story.title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-").slice(0, 100);
            downloadAsFile(JSON.stringify(backup, null, 2), `story-${title}-${backup.exportDate.slice(0, 10)}.json`, "application/json");
        } catch (error) {
            setExportError(error instanceof Error ? error.message : "Could not export the story.");
        } finally {
            setChangingStructure(false);
        }
    };

    const changeChapterOrder = async (from: number, to: number) => {
        if (!storyId || !chapterRows) return;
        const previousChapterIds = chapterRows.map((row) => row.id);
        const chapterIds = [...previousChapterIds];
        const [moved] = chapterIds.splice(from, 1);
        chapterIds.splice(to, 0, moved);
        selectChapter(storyId, chapterId);
        setChangingStructure(true);
        setOrderError(null);
        try {
            await reorderChapters(storyId, { previousChapterIds, chapterIds });
        } catch (error) {
            setOrderError({
                message: error instanceof Error ? error.message : "Could not reorder chapters.",
                stale: error instanceof WorkspaceRequestError && error.status === 409,
            });
        } finally {
            setChangingStructure(false);
        }
    };

    const refreshChapters = async () => {
        if (!storyId) return;
        selectChapter(storyId, chapterId);
        setChangingStructure(true);
        try {
            await loadChapters(storyId);
            setOrderError(null);
        } catch (error) {
            setOrderError({ message: error instanceof Error ? error.message : "Could not refresh chapters.", stale: true });
        } finally {
            setChangingStructure(false);
        }
    };

    const confirmDelete = async () => {
        if (!deleteTarget || navigationDisabled) return;
        setDeleteError("");
        setChangingStructure(true);
        try {
            if (deleteTarget.kind === "story") {
                await deleteStory(deleteTarget.story.id);
                setParams({}, { replace: true });
            } else {
                const target = deleteTarget.chapter;
                selectChapter(target.storyId, chapterId);
                const rows = await deleteChapter(target.storyId, target.id);
                setContextRefresh((count) => count + 1);
                if (!rows.some((row) => row.id === chapterId)) {
                    const next = rows[Math.min(target.position - 1, rows.length - 1)];
                    selectChapter(target.storyId, next?.id);
                }
            }
            setOrderError(null);
            setDeleteTarget(null);
        } catch (error) {
            setDeleteError(error instanceof Error ? error.message : "Could not delete this item.");
        } finally {
            setChangingStructure(false);
        }
    };

    return (
        <div className="min-h-screen bg-background text-foreground md:grid md:grid-cols-[280px_minmax(0,1fr)]">
            <aside aria-label="Writing workspace" className="space-y-4 border-b border-border bg-surface p-4 md:border-b-0 md:border-r">
                <div className="flex items-center gap-2 text-primary">
                    <BookOpen className="h-5 w-5" />
                    <h1 className="font-heading text-lg font-semibold">The Story Nexus</h1>
                </div>
                <div className="flex items-center justify-between gap-2 text-sm">
                    <span>{writer}</span>
                    <Button variant="ghost" size="sm" onClick={onSignOut} disabled={navigationDisabled}>Sign out</Button>
                </div>
                {sessionError && <p role="alert" className="text-sm text-destructive">{sessionError}</p>}
                <div className="grid grid-cols-1 gap-2">
                    <Label htmlFor="postgres-story">Story</Label>
                    <div className="flex items-center gap-1">
                        <select
                            id="postgres-story"
                            className="h-9 min-w-0 flex-1 truncate rounded-md border border-input bg-background px-2 text-sm"
                            value={storyId ?? ""}
                            disabled={navigationDisabled || !stories?.length}
                            onChange={(event) => selectChapter(event.target.value)}
                        >
                            {!stories?.length && <option value="">No stories</option>}
                            {stories?.map((story) => <option key={story.id} value={story.id}>{story.title}</option>)}
                        </select>
                        {selectedStory && (
                            <Button variant="ghost" size="icon" className="shrink-0" aria-label="Delete Story"
                                disabled={navigationDisabled} onClick={() => {
                                    setDeleteError("");
                                    setDeleteTarget({ kind: "story", story: selectedStory });
                                }}>
                                <Trash2 />
                            </Button>
                        )}
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                        <CreateStoryDialog
                            create={createStory}
                            onCreated={selectChapter}
                            trigger={<Button variant="outline" size="sm" disabled={navigationDisabled || !stories}><Plus />New Story</Button>}
                        />
                        <Button variant="outline" size="sm" disabled={managementDisabled || !selectedStory}
                            onClick={() => setEditingStory(selectedStory ?? null)}>
                            <Pencil />Edit Story
                        </Button>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                        <StoryImportDialog disabled={navigationDisabled || !stories} onImport={async (backup, importKey) => {
                            selectChapter(await importStory(backup, importKey));
                        }} />
                        <Button variant="outline" size="sm" disabled={navigationDisabled || !selectedStory} onClick={downloadStory}>
                            <Download />Export JSON
                        </Button>
                    </div>
                    {exportError && <p role="alert" className="text-sm text-destructive">{exportError}</p>}
                    <EditStoryDialog
                        story={editingStory}
                        open={!!editingStory}
                        onOpenChange={(open) => { if (!open) setEditingStory(null); }}
                        onSave={updateStory}
                    />
                </div>
                <WorkspacePrompts library={promptLibrary} loadError={promptLoadError} updateLibrary={setPromptLibrary}
                    reload={() => setPromptRefresh((count) => count + 1)} />
                <WorkspaceResponseRules rules={responseRules} loadError={rulesError} update={setResponseRules}
                    reload={() => setRulesRefresh((count) => count + 1)} />
                {selectedStory && <WorkspaceStoryContext key={`context:${selectedStory.id}`} story={selectedStory} chapters={chapterRows ?? []}
                    chapterId={chapterId} data={context?.data ?? null} loadError={context?.error ?? ""}
                    retry={() => setContextRefresh((count) => count + 1)}
                    onSaved={(data) => setContextState({ storyId: selectedStory.id, data, error: "" })} />}
                {selectedStory && <WorkspaceBrainstorm key={`brainstorm:${selectedStory.id}`} story={selectedStory} canGenerate={canGenerate}
                    library={promptLibrary} rules={responseRules} writingContext={writingContext} />}
                {selectedStory && <WorkspaceProseDrafts key={`drafts:${selectedStory.id}`} story={selectedStory} chapters={chapterRows ?? []} />}
                {storyId && (
                    <section aria-label="Chapters" className="grid grid-cols-1 gap-2">
                        <div className="flex items-center justify-between gap-2">
                            <h2 className="text-sm font-medium">Chapters</h2>
                            <ChapterTitleDialog
                                key={storyId}
                                disabled={navigationDisabled || !chapterRows}
                                onSave={addChapter}
                            />
                        </div>
                        {chapterRows?.map((row, index) => (
                            <div key={row.id} className="flex min-w-0 gap-1">
                                <Button
                                    variant={row.id === chapterId ? "secondary" : "ghost"}
                                    size="sm"
                                    className="min-w-0 flex-1 justify-start"
                                    aria-current={row.id === chapterId ? "true" : undefined}
                                    disabled={navigationDisabled}
                                    onClick={() => selectChapter(storyId, row.id)}
                                >
                                    <span className="truncate">{row.position}. {row.title}</span>
                                </Button>
                                <ChapterTitleDialog
                                    chapter={row}
                                    disabled={managementDisabled || (row.id === chapterId && loadingChapter)}
                                    onSave={(title) => renameChapter(row.id, title)}
                                />
                                <DropdownMenu modal={false}>
                                    <DropdownMenuTrigger asChild>
                                        <Button variant="ghost" size="sm" className="h-8 w-8 shrink-0 p-0"
                                            aria-label={`Manage chapter ${row.position}. ${row.title}`} disabled={managementDisabled}>
                                            <Ellipsis />
                                        </Button>
                                    </DropdownMenuTrigger>
                                    <DropdownMenuContent align="end">
                                        <DropdownMenuItem disabled={index === 0 || orderError?.stale}
                                            onSelect={() => changeChapterOrder(index, index - 1)}>
                                            <ArrowUp />Move up
                                        </DropdownMenuItem>
                                        <DropdownMenuItem disabled={index === chapterRows.length - 1 || orderError?.stale}
                                            onSelect={() => changeChapterOrder(index, index + 1)}>
                                            <ArrowDown />Move down
                                        </DropdownMenuItem>
                                        <DropdownMenuItem disabled={navigationDisabled} className="text-destructive" onSelect={() => {
                                            setDeleteError("");
                                            setDeleteTarget({ kind: "chapter", chapter: row });
                                        }}>
                                            <Trash2 />Delete chapter
                                        </DropdownMenuItem>
                                    </DropdownMenuContent>
                                </DropdownMenu>
                            </div>
                        ))}
                        {orderError && (
                            <div className="space-y-2">
                                <p role="alert" className="text-sm text-destructive">{orderError.message}</p>
                                {orderError.stale && (
                                    <Button variant="outline" size="sm" disabled={navigationDisabled} onClick={refreshChapters}>
                                        Refresh chapters
                                    </Button>
                                )}
                            </div>
                        )}
                    </section>
                )}
            </aside>
            <main className="min-w-0">
                {error ? <p role="alert" className="p-4 text-sm text-destructive">{error}</p> : (
                    chapter && chapter.id === chapterId && !loadingChapter ? (
                        <PostgresSceneBeatContext.Provider value={{ ...selectedStory, ...writingContext, chapterId: chapter.id,
                            chapterTitle: chapter.title, canGenerate, promptLibrary, rules: responseRules }}>
                            <PostgresChapterEditor
                                key={`${chapter.id}:${reload}`}
                                chapter={chapter}
                                onStatus={onStatus}
                                onReload={() => {
                                    setChapterSave(null);
                                    setLoadingChapter(true);
                                    setReload((value) => value + 1);
                                }}
                            />
                        </PostgresSceneBeatContext.Provider>
                    ) : (
                        <p role="status" className="p-6 text-sm text-muted-foreground">
                            {!stories ? "Loading stories…" : !storyId ? "Create a story to begin." : (
                                !chapterRows || chapterId ? "Loading chapters…" : "Create a chapter to start writing."
                            )}
                        </p>
                    )
                )}
            </main>
            <AlertDialog open={!!deleteTarget} onOpenChange={(open) => {
                if (!open && !changingStructure) setDeleteTarget(null);
            }}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>{deleteTarget?.kind === "story" ? "Delete Story" : "Delete Chapter"}</AlertDialogTitle>
                        <AlertDialogDescription className="break-words">
                            {deleteTarget?.kind === "story"
                                ? `Permanently delete “${deleteTarget.story.title}” and all of its chapters?`
                                : `Permanently delete “${deleteTarget?.chapter.title ?? ""}”?`}
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    {deleteError && <p role="alert" className="text-sm text-destructive">{deleteError}</p>}
                    <AlertDialogFooter>
                        <AlertDialogCancel disabled={changingStructure}>Cancel</AlertDialogCancel>
                        <Button variant="destructive" disabled={navigationDisabled} onClick={confirmDelete}>
                            {changingStructure ? "Deleting…" : "Delete"}
                        </Button>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </div>
    );
}

const editableNodeTypes = new Set(["root", "paragraph", "text", "linebreak", "tab", ...postgresEditorNodes.map((node) => node.getType())]);

function isGenerationRecord(value: unknown): boolean {
    if (!value || typeof value !== "object") return false;
    const { promptMessages, sceneBeatCommand, promptName, generatedAt, model } = value as Record<string, unknown>;
    if (typeof sceneBeatCommand !== "string" || typeof promptName !== "string" || typeof generatedAt !== "string" || !Array.isArray(promptMessages)) return false;
    if (model && !["name", "id", "provider"].every((key) => typeof model[key] === "string")) return false;
    return promptMessages.every((message) => message && typeof message.role === "string" &&
        (message.content === null || typeof message.content === "string"));
}

function canEditChapter(content: string) {
    try {
        const { editable, empty } = inspectChapterContent(content, (node) => {
            if (!editableNodeTypes.has(String(node.type))) return false;
            if (node.type === "heading") return typeof node.tag === "string" && /^h[1-6]$/.test(node.tag);
            if (node.type === "text" || node.type === "tab") return typeof node.text === "string";
            if (node.type === "scene-beat") return ["command", "generatedContent", "sceneBeatId"].every((key) =>
                node[key] === undefined || typeof node[key] === "string") &&
                (node.generationMetadata == null || isGenerationRecord(node.generationMetadata));
            if (node.type === "generated-prose") return isGenerationRecord(node.generation);
            return true;
        });
        if (!editable || empty) return false;
        const validator = createEditor({ nodes: postgresEditorNodes, onError(error) { throw error; } });
        return !validator.parseEditorState(content).isEmpty();
    } catch {
        return false;
    }
}

function PostgresChapterEditor({
    chapter,
    onStatus,
    onReload,
}: {
    chapter: WorkspaceChapter;
    onStatus: (chapterId: string, status: EditorSaveStatus) => void;
    onReload: () => void;
}) {
    const { status, onChange, retry, blockedBy, discardAndReloadWorkspace } = usePostgresAutosave(chapter);
    const editable = useMemo(() => canEditChapter(chapter.content), [chapter.content]);
    useEffect(() => onStatus(chapter.id, status), [chapter.id, onStatus, status]);

    if (!editable) {
        return (
            <section className="space-y-4 p-6">
                <h2 className="font-heading text-xl font-semibold">{chapter.title}</h2>
                <p role="status" className="text-sm text-muted-foreground">
                    This chapter is read-only here until its editor blocks are supported. Export JSON to keep the full chapter.
                </p>
                <p className="whitespace-pre-wrap break-words">{lexicalToPlainText(chapter.content)}</p>
            </section>
        );
    }

    const saveError = blockedBy === "conflict" ? "This chapter changed in another tab. Your edits are still here."
        : blockedBy === "deleted" ? "This chapter was deleted. You can still copy your edits."
        : "Your changes haven’t reached Postgres.";
    const recoverSave = () => {
        if (blockedBy === "deleted") {
            if (window.confirm("Discard your unsaved edits and reopen the workspace?")) discardAndReloadWorkspace();
        } else if (blockedBy === "conflict") {
            if (window.confirm("Discard your unsaved edits and load the saved chapter?")) onReload();
        } else {
            void retry();
        }
    };

    return (
        <>
            {status === "error" && (
                <div role="alert" className="flex flex-wrap items-center gap-3 border-b border-border bg-surface p-3 text-sm">
                    <span>{saveError}</span>
                    <Button variant="outline" size="sm" onClick={recoverSave}>
                        {blockedBy === "deleted" ? "Reload workspace" : blockedBy === "conflict" ? "Reload saved chapter" : "Retry save"}
                    </Button>
                </div>
            )}
            <MainLexicalEditor remote={{ chapter, status, onChange }} />
        </>
    );
}

function ChapterTitleDialog({ chapter, disabled, onSave }: {
    chapter?: ChapterSummary;
    disabled: boolean;
    onSave: (title: string) => Promise<void>;
}) {
    const [open, setOpen] = useState(false);
    const [title, setTitle] = useState("");
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState("");

    const submit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (!title.trim() || saving) return;
        setSaving(true);
        setError("");
        try {
            await onSave(title.trim());
            setOpen(false);
        } catch (error) {
            setError(error instanceof Error ? error.message : "Could not save the chapter title.");
        } finally {
            setSaving(false);
        }
    };

    return (
        <Dialog open={open} onOpenChange={(value) => {
            if (saving) return;
            if (value) {
                setTitle(chapter?.title ?? "");
                setError("");
            }
            setOpen(value);
        }}>
            <DialogTrigger asChild>
                {chapter ? (
                    <Button variant="ghost" size="sm" className="h-8 w-8 shrink-0 p-0" disabled={disabled}
                        aria-label={`Rename chapter ${chapter.position}. ${chapter.title}`}>
                        <Pencil />
                    </Button>
                ) : (
                    <Button variant="ghost" size="sm" disabled={disabled}><FilePlus />New Chapter</Button>
                )}
            </DialogTrigger>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>{chapter ? "Rename Chapter" : "Create Chapter"}</DialogTitle>
                    <DialogDescription>{chapter ? "Change the chapter title." : "Add a chapter to this story."}</DialogDescription>
                </DialogHeader>
                <form className="grid gap-4" onSubmit={submit}>
                    <div className="grid gap-2">
                        <Label htmlFor="postgres-chapter-title">Title</Label>
                        <Input id="postgres-chapter-title" value={title} onChange={(event) => setTitle(event.target.value)} required maxLength={200} />
                    </div>
                    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                    <DialogFooter><Button type="submit" disabled={saving}>
                        {chapter ? "Save Changes" : "Create Chapter"}
                    </Button></DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
