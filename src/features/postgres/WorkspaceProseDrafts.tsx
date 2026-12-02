import { useEffect, useId, useState, type FormEvent } from "react";
import { Copy, FileText, Trash2 } from "lucide-react";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
    AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { ResponseTextPreview } from "@/features/response-rules/ResponseTextPreview";
import { postgresWorkspaceApi } from "./api";
import type { ProseDraftInput, WorkspaceProseDraft } from "./savedWritingData";
import type { ChapterSummary, WorkspaceStory } from "./types";

export function SaveWorkspaceProseDraft({ storyId, draft }: { storyId: string; draft: Omit<ProseDraftInput, "name"> }) {
    const [open, setOpen] = useState(false);
    const [name, setName] = useState("");
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState("");
    const [saved, setSaved] = useState(false);
    const nameId = useId();

    const save = async (event: FormEvent) => {
        event.preventDefault();
        if (saving || !name.trim()) return;
        setSaving(true);
        setError("");
        try {
            await postgresWorkspaceApi.saveProseDraft(storyId, { ...draft, name });
            setOpen(false);
            setSaved(true);
        } catch (error) {
            setError(error instanceof Error ? error.message : "Could not save the prose draft.");
        } finally {
            setSaving(false);
        }
    };

    return <>
        <Dialog open={open} onOpenChange={(next) => {
            if (saving) return;
            if (next) {
                setName(`Draft – ${new Date().toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`);
                setSaved(false);
                setError("");
            }
            setOpen(next);
        }}>
            <DialogTrigger asChild><Button size="sm" variant="outline">Save Prose Draft</Button></DialogTrigger>
            <DialogContent>
                <DialogHeader><DialogTitle>Save Prose Draft</DialogTitle>
                    <DialogDescription>Keep this response in the story’s prose drafts.</DialogDescription></DialogHeader>
                <form className="space-y-4" onSubmit={save}>
                    <div className="space-y-2"><Label htmlFor={nameId}>Draft name</Label>
                        <Input id={nameId} value={name} onChange={(event) => setName(event.target.value)} required maxLength={200} disabled={saving} /></div>
                    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                    <DialogFooter><Button variant="outline" type="button" disabled={saving} onClick={() => setOpen(false)}>Cancel</Button>
                        <Button type="submit" disabled={saving || !name.trim()}>{saving ? "Saving…" : "Save Draft"}</Button></DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
        {saved && <span role="status" className="self-center text-xs text-muted-foreground">Prose draft saved</span>}
    </>;
}

export function WorkspaceProseDrafts({ story, chapters }: { story: WorkspaceStory; chapters: ChapterSummary[] }) {
    const [open, setOpen] = useState(false);
    return <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger asChild><Button variant="outline" size="sm" className="w-full"><FileText />Prose Drafts</Button></SheetTrigger>
        <SheetContent className="w-full overflow-y-auto sm:max-w-2xl">
            <SheetHeader className="pr-8"><SheetTitle>Prose Drafts</SheetTitle><SheetDescription>{story.title}</SheetDescription></SheetHeader>
            {open && <ProseDraftList storyId={story.id} chapters={chapters} />}
        </SheetContent>
    </Sheet>;
}

function ProseDraftList({ storyId, chapters }: { storyId: string; chapters: ChapterSummary[] }) {
    const [drafts, setDrafts] = useState<WorkspaceProseDraft[] | null>(null);
    const [target, setTarget] = useState<WorkspaceProseDraft | null>(null);
    const [deleting, setDeleting] = useState(false);
    const [error, setError] = useState("");
    const [copied, setCopied] = useState("");
    const [refresh, setRefresh] = useState(0);

    useEffect(() => {
        const controller = new AbortController();
        setError("");
        postgresWorkspaceApi.listProseDrafts(storyId, controller.signal).then((items) => {
            if (!controller.signal.aborted) setDrafts(items);
        }).catch((error: Error) => {
            if (!controller.signal.aborted) setError(error.message);
        });
        return () => controller.abort();
    }, [storyId, refresh]);

    const copy = async ({ id, content }: WorkspaceProseDraft) => {
        setError("");
        try {
            await navigator.clipboard.writeText(content);
            setCopied(id);
        } catch {
            setError("Could not copy the draft. Select the prose to copy it manually.");
        }
    };

    const remove = async () => {
        if (!target || deleting) return;
        setDeleting(true);
        setError("");
        try {
            await postgresWorkspaceApi.deleteProseDraft(target.id);
            setDrafts((items) => items?.filter(({ id }) => id !== target.id) ?? []);
            setTarget(null);
        } catch (error) {
            setError(error instanceof Error ? error.message : "Could not delete the prose draft.");
        } finally {
            setDeleting(false);
        }
    };

    return <div className="mt-4 space-y-3">
        {error && !target && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {!drafts && (error ? <Button onClick={() => setRefresh((value) => value + 1)}>Retry loading drafts</Button>
            : <p role="status" className="text-sm text-muted-foreground">Loading drafts…</p>)}
        {drafts?.length === 0 && <p className="text-sm text-muted-foreground">No prose drafts saved for this story.</p>}
        {drafts?.map((draft) => {
            const chapter = chapters.find(({ id }) => id === draft.chapterId)?.title ?? draft.chapterTitle;
            return <details key={draft.id} className="rounded-md border border-border p-3">
                <summary className="cursor-pointer text-sm font-medium break-words">
                    <span>{draft.name}</span>{" "}
                    <span className="ml-1 font-normal text-muted-foreground">{chapter && `${chapter} · `}{draft.wordCount} words</span>{" "}
                    <time className="ml-1 text-xs font-normal text-muted-foreground" dateTime={draft.createdAt}>
                        {new Date(draft.createdAt).toLocaleDateString()}
                    </time>
                </summary>
                <div className="mt-3 space-y-3 border-t pt-3">
                    {(draft.promptName || draft.modelName) && <p className="text-xs text-muted-foreground">{[draft.promptName, draft.modelName].filter(Boolean).join(" · ")}</p>}
                    {draft.sceneBeatCommand && <p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">{draft.sceneBeatCommand}</p>}
                    {!!draft.lorebookContext?.length && <p className="text-xs text-muted-foreground">Lorebook: {draft.lorebookContext.join(", ")}</p>}
                    <div className="max-h-[45vh] overflow-y-auto whitespace-pre-wrap break-words rounded-md bg-muted p-3 text-sm">
                        <ResponseTextPreview text={draft.content} italics={draft.formatResponseItalics} />
                    </div>
                    <div className="flex flex-wrap gap-2">
                        <Button size="sm" variant="outline" onClick={() => void copy(draft)}><Copy />Copy</Button>
                        <Button size="sm" variant="ghost" onClick={() => { setError(""); setTarget(draft); }}><Trash2 />Delete Draft</Button>
                        {copied === draft.id && <span role="status" className="self-center text-xs text-muted-foreground">Copied</span>}
                    </div>
                </div>
            </details>;
        })}
        <AlertDialog open={!!target} onOpenChange={(next) => { if (!next && !deleting) setTarget(null); }}>
            <AlertDialogContent>
                <AlertDialogHeader><AlertDialogTitle>Delete Prose Draft?</AlertDialogTitle>
                    <AlertDialogDescription>Delete “{target?.name}” from this story’s drafts?</AlertDialogDescription></AlertDialogHeader>
                {error && target && <p role="alert" className="text-sm text-destructive">{error}</p>}
                <AlertDialogFooter><AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
                    <Button variant="destructive" disabled={deleting} onClick={remove}>{deleting ? "Deleting…" : "Delete Draft"}</Button></AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    </div>;
}
