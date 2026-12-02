import { useState, type FormEvent, type ReactNode } from "react";
import { NotebookPen, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { LOREBOOK_CATEGORIES } from "@/types/story";
import { postgresWorkspaceApi, WorkspaceRequestError } from "./api";
import { readChapterNoteText, writeChapterNoteText } from "./chapterNoteText";
import { maxContextText, type ContextEvent, type ContextLore, type WorkspaceStoryContextData } from "./storyContextData";
import type { ChapterSummary, WorkspaceStory } from "./types";

const selectClass = "w-full rounded-md border border-input bg-background px-2 py-1.5 text-sm";
const splitList = (text: string) => text.split(",").map((value) => value.trim()).filter(Boolean);

type ContextProps = {
    story: WorkspaceStory;
    chapters: ChapterSummary[];
    chapterId?: string;
    data: WorkspaceStoryContextData | null;
    loadError: string;
    retry: () => void;
    onSaved: (data: WorkspaceStoryContextData) => void;
};

export function WorkspaceStoryContext({ story, chapters, chapterId, data, loadError, retry, onSaved }: ContextProps) {
    const [open, setOpen] = useState(false);
    const [working, setWorking] = useState(false);
    const [draft, setDraft] = useState<WorkspaceStoryContextData | null>(null);
    const [error, setError] = useState("");
    const [conflict, setConflict] = useState(false);
    const current = draft ?? data;
    const reset = () => { setDraft(null); setError(""); setConflict(false); };

    const save = async (event: FormEvent) => {
        event.preventDefault();
        if (!draft || working || conflict) return;
        setWorking(true);
        setError("");
        try {
            onSaved(await postgresWorkspaceApi.saveStoryContext(story.id, draft));
            reset();
        } catch (error) {
            setConflict(error instanceof WorkspaceRequestError && error.status === 409);
            setError(error instanceof Error ? error.message : "Could not save story context.");
        } finally {
            setWorking(false);
        }
    };

    return <Sheet open={open} onOpenChange={(next) => {
        if (!next && (working || (draft && !window.confirm("Discard unsaved story context changes?")))) return;
        reset();
        setOpen(next);
        if (next) retry();
    }}>
        <SheetTrigger asChild><Button variant="outline" size="sm" className="w-full"><NotebookPen />Story Context</Button></SheetTrigger>
        <SheetContent className="w-full overflow-y-auto sm:max-w-2xl">
            <SheetHeader className="pr-8"><SheetTitle>Story Context</SheetTitle><SheetDescription>{story.title}</SheetDescription></SheetHeader>
            {open && <div className="mt-4 space-y-4">
                {loadError && <p role="alert" className="text-sm text-destructive">{loadError}</p>}
                {!current ? (loadError ? <Button onClick={retry}>Retry loading story context</Button>
                    : <p role="status">Loading story context…</p>) : <form onSubmit={save} className="space-y-4">
                    <fieldset disabled={working} className="min-w-0">
                        <Tabs defaultValue="chapter">
                            <TabsList aria-label="Story context sections">
                                <TabsTrigger value="chapter">Outline &amp; Notes</TabsTrigger>
                                <TabsTrigger value="lorebook">Lorebook</TabsTrigger>
                                <TabsTrigger value="timeline">Timeline</TabsTrigger>
                            </TabsList>
                            <TabsContent value="chapter">
                                <ChapterContextEditor key={chapterId} chapters={chapters} chapterId={chapterId}
                                    data={current} change={setDraft} />
                            </TabsContent>
                            <TabsContent value="lorebook">
                                <LorebookEditor entries={current.lorebookEntries}
                                    change={(lorebookEntries) => setDraft({ ...current, lorebookEntries })} />
                            </TabsContent>
                            <TabsContent value="timeline">
                                <TimelineEditor events={current.timelineEvents} chapters={chapters} lore={current.lorebookEntries}
                                    change={(timelineEvents) => setDraft({ ...current, timelineEvents })} />
                            </TabsContent>
                        </Tabs>
                    </fieldset>
                    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                    <div className="flex items-center gap-3">
                        <Button type="submit" disabled={!draft || working || conflict}>{working ? "Saving…" : "Save Story Context"}</Button>
                        {conflict && <Button type="button" variant="outline" onClick={() => {
                            if (!window.confirm("Discard unsaved changes and reload story context?")) return;
                            reset();
                            retry();
                        }}>Reload Story Context</Button>}
                        {!draft && !loadError && <span role="status" className="text-sm text-muted-foreground">Saved</span>}
                    </div>
                </form>}
            </div>}
        </SheetContent>
    </Sheet>;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
    return <Label className="grid gap-2">{label}{children}</Label>;
}

function ChapterContextEditor({ chapters, chapterId, data, change }: {
    chapters: ChapterSummary[]; chapterId?: string; data: WorkspaceStoryContextData; change: (next: WorkspaceStoryContextData) => void;
}) {
    const [selection, setSelection] = useState(chapterId);
    const id = chapters.find((chapter) => chapter.id === selection)?.id ?? chapters[0]?.id;
    if (!id) return <p className="text-sm text-muted-foreground">Create a chapter to add an outline and notes.</p>;
    const chapter = data.chapters[id];
    const setText = (field: "outline" | "notes", content: string) => change({
        ...data, chapters: { ...data.chapters, [id]: { ...chapter, [field]: { content, lastUpdated: new Date().toISOString() } } },
    });
    return <div className="grid gap-4">
        <Field label="Context chapter"><select className={selectClass} value={id} onChange={(event) => setSelection(event.target.value)}>
            {chapters.map((chapter) => <option key={chapter.id} value={chapter.id}>{chapter.position}. {chapter.title}</option>)}
        </select></Field>
        <Field label="Chapter outline"><Textarea rows={6} maxLength={maxContextText} value={chapter?.outline?.content ?? ""}
            onChange={(event) => setText("outline", event.target.value)} /></Field>
        <Field label="Chapter notes"><Textarea rows={6} maxLength={maxContextText} value={readChapterNoteText(chapter?.notes?.content)}
            onChange={(event) => setText("notes", writeChapterNoteText(event.target.value))} /></Field>
    </div>;
}

function RecordPicker<T extends { id: string }>({ label, selected, items, getName, choose, add, remove }: {
    label: string; selected?: T; items: T[]; getName: (item: T) => string; choose: (id: string) => void;
    add: () => void; remove: () => void;
}) {
    return <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-40 flex-1"><Field label={label}><select className={selectClass} value={selected?.id ?? ""} disabled={!selected}
            onChange={(event) => choose(event.target.value)}>
            {!selected && <option value="">No {label.toLowerCase()}s</option>}
            {items.map((item) => <option key={item.id} value={item.id}>{getName(item) || "Untitled"}</option>)}
        </select></Field></div>
        <Button type="button" size="sm" variant="outline" onClick={add}><Plus />New {label}</Button>
        {selected && <Button type="button" size="sm" variant="outline" onClick={() => {
            if (window.confirm(`Remove ${getName(selected) || "this record"} from story context?`)) remove();
        }}><Trash2 />Remove {label}</Button>}
    </div>;
}

function LorebookEditor({ entries, change }: { entries: ContextLore[]; change: (items: ContextLore[]) => void }) {
    const [id, setId] = useState("");
    const entry = entries.find((item) => item.id === id) ?? entries[0];
    const update = (patch: Partial<ContextLore>) => change(entries.map((item) => item.id === entry.id ? { ...item, ...patch } : item));
    return <div className="grid gap-4">
        <RecordPicker label="Entry" selected={entry} items={entries} getName={(item) => item.name} choose={setId}
            add={() => {
                const id = crypto.randomUUID();
                change([...entries, { id, name: "", description: "", category: "character", aliases: [], tags: [],
                    createdAt: new Date().toISOString() }]);
                setId(id);
            }} remove={() => change(entries.filter((item) => item.id !== entry.id))} />
        {entry && <>
            <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Entry name"><Input required maxLength={200} value={entry.name} onChange={(e) => update({ name: e.target.value })} /></Field>
                <Field label="Category"><select className={selectClass} value={entry.category}
                    onChange={(e) => update({ category: LOREBOOK_CATEGORIES.find((item) => item === e.target.value) })}>
                    {LOREBOOK_CATEGORIES.map((category) => <option key={category}>{category}</option>)}
                </select></Field>
            </div>
            <Field label="Description"><Textarea rows={5} maxLength={maxContextText} value={entry.description}
                onChange={(e) => update({ description: e.target.value })} /></Field>
            <ListInput key={`${entry.id}:aliases`} label="Aliases (comma separated)" values={entry.aliases}
                change={(aliases) => update({ aliases })} />
            <ListInput key={`${entry.id}:tags`} label="Tags (comma separated)" values={entry.tags}
                change={(tags) => update({ tags })} />
            <Label className="flex items-center gap-2"><input type="checkbox" checked={!entry.isDisabled}
                onChange={(e) => update({ isDisabled: !e.target.checked })} />Include entry in prompts</Label>
        </>}
    </div>;
}

function ListInput({ label, values, change }: { label: string; values: string[]; change: (values: string[]) => void }) {
    const [input, setInput] = useState(values.join(", "));
    return <Field label={label}><Input value={input} onChange={(event) => {
        setInput(event.target.value);
        change(splitList(event.target.value));
    }} /></Field>;
}

function TimelineEditor({ events, chapters, lore, change }: {
    events: ContextEvent[]; chapters: ChapterSummary[]; lore: ContextLore[]; change: (items: ContextEvent[]) => void;
}) {
    const [id, setId] = useState("");
    const event = events.find((item) => item.id === id) ?? events[0];
    const update = (patch: Partial<ContextEvent>) => change(events.map((item) => item.id === event.id
        ? { ...item, ...patch, updatedAt: new Date().toISOString() } : item));
    return <div className="grid gap-4">
        <RecordPicker label="Event" selected={event} items={events} getName={(item) => item.title} choose={setId}
            add={() => {
                const id = crypto.randomUUID();
                change([...events, { id, title: "", summary: "", source: "manual", participantIds: [],
                    eventOrder: Math.max(0, ...events.map(({ eventOrder }) => eventOrder)) + 1, createdAt: new Date().toISOString() }]);
                setId(id);
            }} remove={() => change(events.filter((item) => item.id !== event.id))} />
        {event && <>
            <Field label="Event title"><Input required maxLength={200} value={event.title} onChange={(e) => update({ title: e.target.value })} /></Field>
            <Field label="Summary"><Textarea rows={4} maxLength={maxContextText} value={event.summary}
                onChange={(e) => update({ summary: e.target.value })} /></Field>
            <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Linked chapter"><select className={selectClass} value={event.chapterId ?? ""}
                    onChange={(e) => update({ chapterId: e.target.value || undefined, chapterOrder: undefined })}>
                    <option value="">None</option>
                    {chapters.map((chapter) => <option key={chapter.id} value={chapter.id}>{chapter.position}. {chapter.title}</option>)}
                </select></Field>
                <Field label="Event order"><Input type="number" min={0} value={event.eventOrder}
                    onChange={(e) => update({ eventOrder: Number(e.target.value) })} /></Field>
                <Field label="Time label"><Input maxLength={200} value={event.timeLabel ?? ""}
                    onChange={(e) => update({ timeLabel: e.target.value || undefined })} /></Field>
                <Field label="Location"><select className={selectClass} value={event.locationId ?? ""}
                    onChange={(e) => update({ locationId: e.target.value || undefined })}>
                    <option value="">None</option>
                    {lore.filter((item) => item.category === "location" || item.id === event.locationId)
                        .map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select></Field>
            </div>
            <LoreLinks label="Participants" lore={lore.filter((item) => item.category === "character" || event.participantIds.includes(item.id))}
                ids={event.participantIds} change={(participantIds) => update({ participantIds })} />
            <ListInput key={event.id} label="Unlinked participants (comma separated)" values={event.unresolvedParticipants ?? []}
                change={(unresolvedParticipants) => update({ unresolvedParticipants })} />
            <LoreLinks label="Related entries" lore={lore} ids={event.relatedLorebookEntryIds ?? []}
                change={(relatedLorebookEntryIds) => update({ relatedLorebookEntryIds })} />
            <Label className="flex items-center gap-2"><input type="checkbox" checked={!event.isDisabled}
                onChange={(e) => update({ isDisabled: !e.target.checked })} />Include event in prompts</Label>
        </>}
    </div>;
}

function LoreLinks({ label, lore, ids, change }: { label: string; lore: ContextLore[]; ids: string[]; change: (ids: string[]) => void }) {
    if (!lore.length) return null;
    return <Field label={label}><select multiple className={selectClass} value={ids}
        onChange={(e) => change(Array.from(e.target.selectedOptions, (option) => option.value))}>
        {lore.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select></Field>;
}
