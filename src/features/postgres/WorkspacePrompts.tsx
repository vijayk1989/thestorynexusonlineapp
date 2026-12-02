import { useId, useRef, useState, type FormEvent } from "react";
import { ArrowDown, ArrowUp, ScrollText, Trash2 } from "lucide-react";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
    AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { downloadAsFile } from "@/utils/exportUtils";
import type { PromptMessage } from "@/types/story";
import { postgresWorkspaceApi } from "./api";
import { defaultTypes, promptTypeLabels, readPromptInput, type PromptLibrary, type WorkspacePrompt, type WorkspacePromptInput } from "./promptData";
import { builtInPrompts } from "./sceneBeatPrompts";

const selectClass = "h-9 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm";
const newPrompt: WorkspacePromptInput = {
    name: "", promptType: "scene_beat", allowedModels: [],
    messages: [{ role: "system", content: "" }, { role: "user", content: "{{scenebeat}}" }],
};

export function WorkspacePrompts({ library, loadError, reload, updateLibrary }: {
    library: PromptLibrary | null;
    loadError: string;
    reload: () => void;
    updateLibrary: (library: PromptLibrary) => void;
}) {
    const [open, setOpen] = useState(false);
    const [selectedId, setSelectedId] = useState(builtInPrompts[0]?.id ?? "");
    const [form, setForm] = useState<{ initial: WorkspacePromptInput; id?: string } | null>(null);
    const [confirmingDelete, setConfirmingDelete] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [status, setStatus] = useState("");
    const importInput = useRef<HTMLInputElement>(null);
    const prompts = [...builtInPrompts, ...(library?.prompts ?? [])];
    const selected = prompts.find((prompt) => prompt.id === selectedId);

    const run = async (action: () => Promise<void>) => {
        if (busy) return;
        setBusy(true);
        setError("");
        setStatus("");
        try {
            await action();
        } catch (error) {
            setError(error instanceof Error ? error.message : "The prompt request failed.");
        } finally {
            setBusy(false);
        }
    };

    const save = (input: WorkspacePromptInput) => run(async () => {
        if (!library || !form) return;
        const saved = await postgresWorkspaceApi.savePrompt(readPromptInput(input), form.id);
        const defaults = { ...library.defaults };
        for (const type of defaultTypes) {
            if (type !== saved.promptType && defaults[type] === saved.id) delete defaults[type];
        }
        updateLibrary({ prompts: [...library.prompts.filter(({ id }) => id !== saved.id), saved], defaults });
        setSelectedId(saved.id);
        setForm(null);
        setStatus("Prompt saved.");
    });

    const remove = (prompt: WorkspacePrompt) => run(async () => {
        if (!library) return;
        await postgresWorkspaceApi.deletePrompt(prompt.id);
        const defaults = { ...library.defaults };
        for (const type of defaultTypes) if (defaults[type] === prompt.id) delete defaults[type];
        updateLibrary({ prompts: library.prompts.filter(({ id }) => id !== prompt.id), defaults });
        setSelectedId(builtInPrompts[0]?.id ?? "");
        setForm(null);
        setConfirmingDelete(false);
        setStatus("Prompt deleted.");
    });

    const importFile = (file: File) => run(async () => {
        if (file.size > 8 * 1024 * 1024) throw new Error("Choose a prompts file under 8 MiB.");
        const text = await file.text();
        let data: unknown;
        try {
            data = JSON.parse(text);
        } catch {
            throw new Error("The selected file is invalid JSON.");
        }
        const result = await postgresWorkspaceApi.importPrompts(data);
        updateLibrary(result.library);
        setStatus(`Imported ${result.imported} ${result.imported === 1 ? "prompt" : "prompts"}. Skipped ${result.skipped}.`);
    });

    return (
        <Sheet open={open} onOpenChange={(next) => {
            if (busy) return;
            setOpen(next);
            setError("");
            setStatus("");
            if (next && !library && !loadError) reload();
            if (!next) setForm(null);
        }}>
            <SheetTrigger asChild><Button variant="outline" size="sm" className="w-full"><ScrollText />Prompts</Button></SheetTrigger>
            <SheetContent className="w-full overflow-y-auto sm:max-w-2xl">
                <SheetHeader className="pr-8">
                    <SheetTitle>Prompts</SheetTitle>
                    <SheetDescription>Manage your prompt library and choose the prompts used by default.</SheetDescription>
                </SheetHeader>
                {!library ? (
                    loadError ? <div className="mt-4 space-y-2"><p role="alert">{loadError}</p>
                        <Button onClick={reload}>Retry loading prompts</Button></div> : <p role="status" className="mt-4">Loading prompts…</p>
                ) : (
                    <div className="mt-4 space-y-5">
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                            {defaultTypes.map((type) => (
                                <label key={type} className="grid gap-1 text-sm">
                                    Default {promptTypeLabels[type]}
                                    <select className={selectClass} disabled={busy} value={library.defaults[type] ?? ""} onChange={(event) => {
                                        const value = event.target.value;
                                        void run(async () => updateLibrary(await postgresWorkspaceApi.setPromptDefault(type, value || null)));
                                    }}>
                                        <option value="">{type === "universal_system" ? "None" : "Built-in"}</option>
                                        {library.prompts.filter((prompt) => prompt.promptType === type).map((prompt) =>
                                            <option key={prompt.id} value={prompt.id}>{prompt.name}</option>)}
                                    </select>
                                </label>
                            ))}
                        </div>
                        <div className="flex flex-wrap gap-2">
                            <Button size="sm" disabled={busy} onClick={() => { setError(""); setForm({ initial: newPrompt }); }}>New Prompt</Button>
                            <Button size="sm" variant="outline" disabled={busy} onClick={() => importInput.current?.click()}>Import JSON</Button>
                            <Input className="hidden" ref={importInput} aria-label="Prompts JSON file" type="file" accept=".json,application/json"
                                onChange={(event) => {
                                    const file = event.target.files?.[0];
                                    event.target.value = "";
                                    if (file) void importFile(file);
                                }} />
                            <Button size="sm" variant="outline" disabled={busy} onClick={() => downloadAsFile(
                                JSON.stringify({ version: "1.0", type: "prompts", prompts: library.prompts }, null, 2),
                                "story-nexus-prompts.json", "application/json",
                            )}>Export JSON</Button>
                        </div>
                        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                        {status && <p role="status" className="text-sm text-muted-foreground">{status}</p>}
                        {form ? <PromptEditor key={form.id ?? "new"} initial={form.initial} busy={busy} onSave={save}
                            onCancel={() => { setForm(null); setError(""); }} /> : (
                            <div className="space-y-3">
                                <label className="grid gap-1 text-sm">
                                    Prompt library
                                    <select className={selectClass} disabled={busy} value={selectedId} onChange={(event) => setSelectedId(event.target.value)}>
                                        {prompts.map((prompt) => <option key={prompt.id} value={prompt.id}>
                                            {prompt.name}{prompt.isSystem ? " (Built-in)" : ""}
                                        </option>)}
                                    </select>
                                </label>
                                {selected && (
                                    <>
                                        {selected.description && <p className="text-sm text-muted-foreground">{selected.description}</p>}
                                        <div className="flex flex-wrap gap-2">
                                            {!selected.isSystem && <Button size="sm" variant="outline" disabled={busy} onClick={() => {
                                                setError(""); setForm({ initial: selected, id: selected.id });
                                            }}>Edit Prompt</Button>}
                                            <Button size="sm" variant="outline" disabled={busy} onClick={() => {
                                                setError(""); setForm({ initial: { ...selected, name: `${selected.name.slice(0, 193)} (Copy)` } });
                                            }}>Clone Prompt</Button>
                                            {!selected.isSystem && (
                                                <AlertDialog open={confirmingDelete} onOpenChange={(next) => { if (!busy) setConfirmingDelete(next); }}>
                                                    <AlertDialogTrigger asChild><Button size="sm" variant="outline" disabled={busy}>Delete Prompt</Button></AlertDialogTrigger>
                                                    <AlertDialogContent>
                                                        <AlertDialogHeader>
                                                            <AlertDialogTitle>Delete Prompt</AlertDialogTitle>
                                                            <AlertDialogDescription>Permanently delete “{selected.name}”?</AlertDialogDescription>
                                                        </AlertDialogHeader>
                                                        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                                                        <AlertDialogFooter><AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
                                                            <Button variant="destructive" disabled={busy} onClick={() => remove(selected)}>Delete</Button></AlertDialogFooter>
                                                    </AlertDialogContent>
                                                </AlertDialog>
                                            )}
                                        </div>
                                        {selected.messages.map((message, index) => (
                                            <details key={index} className="rounded-md border border-border p-3">
                                                <summary className="cursor-pointer text-sm capitalize">{message.role} message {index + 1}</summary>
                                                <pre className="mt-2 whitespace-pre-wrap break-words text-xs">{message.content}</pre>
                                            </details>
                                        ))}
                                    </>
                                )}
                            </div>
                        )}
                    </div>
                )}
            </SheetContent>
        </Sheet>
    );
}

function PromptEditor({ initial, busy, onSave, onCancel }: {
    initial: WorkspacePromptInput; busy: boolean; onSave: (prompt: WorkspacePromptInput) => Promise<void>; onCancel: () => void;
}) {
    const [draft, setDraft] = useState(initial);
    const id = useId();
    const single = draft.promptType === "universal_system";
    const setMessages = (messages: PromptMessage[]) => setDraft((current) => ({ ...current, messages }));
    const move = (index: number, direction: number) => {
        const messages = [...draft.messages];
        [messages[index], messages[index + direction]] = [messages[index + direction], messages[index]];
        setMessages(messages);
    };
    const submit = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        void onSave(draft);
    };

    return (
        <form onSubmit={submit}>
            <fieldset disabled={busy} className="space-y-4">
                <div className="grid gap-1"><Label htmlFor={`${id}-name`}>Prompt name</Label>
                    <Input id={`${id}-name`} value={draft.name} required maxLength={200} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></div>
                <div className="grid gap-1"><Label htmlFor={`${id}-description`}>Description</Label>
                    <Input id={`${id}-description`} value={draft.description ?? ""} maxLength={2_000}
                        onChange={(event) => setDraft({ ...draft, description: event.target.value })} /></div>
                <label className="grid gap-1 text-sm">Prompt type
                    <select className={selectClass} value={draft.promptType} onChange={(event) => {
                        const promptType = event.target.value as WorkspacePromptInput["promptType"];
                        const messages = promptType === "universal_system"
                            ? [{ role: "system" as const, content: draft.messages.find((item) => item.role === "system")?.content ?? "" }]
                            : draft.messages;
                        setDraft({ ...draft, promptType, messages });
                    }}>
                        {Object.entries(promptTypeLabels).map(([type, label]) => <option key={type} value={type}>{label}</option>)}
                    </select>
                </label>
                {!single && <div className="grid grid-cols-2 gap-2">
                    <label className="grid gap-1 text-sm">Temperature
                        <Input type="number" min={0} max={2} step="any" placeholder="0.7" value={draft.temperature ?? ""} onChange={(event) =>
                            setDraft({ ...draft, temperature: event.target.value ? event.target.valueAsNumber : undefined })} /></label>
                    <label className="grid gap-1 text-sm">Max response tokens
                        <Input type="number" min={1} max={32_768} placeholder="550" value={draft.maxTokens || ""} onChange={(event) =>
                            setDraft({ ...draft, maxTokens: event.target.value ? event.target.valueAsNumber : undefined })} /></label>
                </div>}
                {draft.promptType === "scene_beat" && <p className="text-sm text-muted-foreground">
                    Use <code>{"{{scenebeat}}"}</code> for the instruction, <code>{"{{previous_words}}"}</code> for earlier prose, and <code>{"{{story_language}}"}</code> for the story language.
                </p>}
                {draft.messages.map((message, index) => (
                    <div className="grid gap-2 rounded-md border border-border p-3" key={index}>
                        {!single && <div className="flex items-center gap-1">
                            <select className={selectClass} aria-label={`Role for message ${index + 1}`} value={message.role}
                                onChange={(event) => setMessages(draft.messages.map((item, i) => i === index ? { ...item, role: event.target.value as PromptMessage["role"] } : item))}>
                                <option value="system">System</option><option value="user">User</option><option value="assistant">Assistant</option>
                            </select>
                            <Button size="icon" variant="ghost" type="button" aria-label={`Move message ${index + 1} up`} disabled={index === 0} onClick={() => move(index, -1)}><ArrowUp /></Button>
                            <Button size="icon" variant="ghost" type="button" aria-label={`Move message ${index + 1} down`} disabled={index === draft.messages.length - 1} onClick={() => move(index, 1)}><ArrowDown /></Button>
                            <Button size="icon" variant="ghost" type="button" aria-label={`Remove message ${index + 1}`} disabled={draft.messages.length === 1}
                                onClick={() => setMessages(draft.messages.filter((_, i) => i !== index))}><Trash2 /></Button>
                        </div>}
                        <Label htmlFor={`${id}-${index}`}>{single ? "System message" : `Message ${index + 1}`}</Label>
                        <Textarea id={`${id}-${index}`} required rows={4} className="font-mono" value={message.content ?? ""} onChange={(event) =>
                            setMessages(draft.messages.map((item, i) => i === index ? { ...item, content: event.target.value } : item))} />
                    </div>
                ))}
                {!single && <Button size="sm" variant="outline" type="button" disabled={draft.messages.length === 32}
                    onClick={() => setMessages([...draft.messages, { role: "user", content: "" }])}>Add Message</Button>}
                <div className="flex gap-2"><Button type="submit">Save Prompt</Button>
                    <Button type="button" variant="outline" onClick={onCancel}>Cancel</Button></div>
            </fieldset>
        </form>
    );
}
