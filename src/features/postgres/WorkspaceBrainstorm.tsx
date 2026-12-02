import { useCallback, useEffect, useRef, useState } from "react";
import { MessagesSquare, Plus, Trash2 } from "lucide-react";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
    AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { ResponseTextPreview } from "@/features/response-rules/ResponseTextPreview";
import { applyResponseRules, hasItalicResponseRule } from "@/features/response-rules/responseRules";
import type { ResponseRule } from "@/types/story";
import { postgresWorkspaceApi, WorkspaceRequestError } from "./api";
import { readLocalWritingStream, requestLocalWriting } from "./localWritingGeneration";
import type { PromptLibrary } from "./promptData";
import { brainstormPromptSelection, buildBrainstormMessages } from "./sceneBeatPrompts";
import type { WritingContext } from "./storyContextPrompts";
import type { WorkspaceStory } from "./types";
import { maxChatInput, type WorkspaceChat, type WorkspaceChatMessage, type WorkspaceChatUpdate } from "./writingData";
import { WorkspacePromptDrafts } from "./WorkspacePromptDrafts";
import { WorkspaceTemplates } from "./WorkspaceTemplates";

type BrainstormOptions = { story: WorkspaceStory; library: PromptLibrary | null; rules: ResponseRule[] | null;
    canGenerate: boolean; writingContext: WritingContext };
type ChatStatus = { working: boolean; unsaved: boolean };
const ready = { working: false, unsaved: false };
const selectClass = "h-9 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm";

export function WorkspaceBrainstorm(options: BrainstormOptions) {
    const [open, setOpen] = useState(false);
    const [status, setStatus] = useState<ChatStatus>(ready);
    return <Sheet open={open} onOpenChange={(next) => {
        if (!next && (status.working || (status.unsaved && !window.confirm("Close Brainstorm and discard unsaved changes?")))) return;
        setStatus(ready);
        setOpen(next);
    }}>
        <SheetTrigger asChild><Button variant="outline" size="sm" className="w-full"><MessagesSquare />Brainstorm</Button></SheetTrigger>
        <SheetContent className="w-full overflow-y-auto sm:max-w-2xl">
            <SheetHeader className="pr-8"><SheetTitle>Brainstorm</SheetTitle><SheetDescription>{options.story.title}</SheetDescription></SheetHeader>
            {open && <BrainstormChats {...options} status={status} setStatus={setStatus} />}
        </SheetContent>
    </Sheet>;
}

function BrainstormChats({ status, setStatus, ...options }: BrainstormOptions & {
    status: ChatStatus; setStatus: (status: ChatStatus) => void;
}) {
    const [chats, setChats] = useState<WorkspaceChat[] | null>(null);
    const [selectedId, setSelectedId] = useState("");
    const [error, setError] = useState("");
    const [working, setWorking] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const [refresh, setRefresh] = useState(0);
    const selected = chats?.find(({ id }) => id === selectedId) ?? chats?.[0];
    const disabled = status.working || status.unsaved || working;

    useEffect(() => {
        const controller = new AbortController();
        setError("");
        postgresWorkspaceApi.listChats(options.story.id, controller.signal).then((chats) => {
            if (!controller.signal.aborted) setChats(chats);
        }).catch((error: Error) => {
            if (!controller.signal.aborted) setError(error.message);
        });
        return () => controller.abort();
    }, [options.story.id, refresh]);

    const update = useCallback((chat: WorkspaceChat) => setChats((items) => items?.map((item) => item.id === chat.id ? chat : item) ?? []), []);
    const change = async (action: () => Promise<void>) => {
        setWorking(true);
        setStatus({ working: true, unsaved: false });
        setError("");
        try {
            await action();
        } catch (error) {
            setError(error instanceof Error ? error.message : "The chat request failed.");
        } finally {
            setWorking(false);
            setStatus(ready);
        }
    };

    return <div className="mt-4 space-y-4">
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {chats === null ? (error ? <Button onClick={() => setRefresh((value) => value + 1)}>Retry loading chats</Button>
            : <p role="status">Loading chats…</p>) : <>
            <div className="flex flex-wrap items-end gap-2">
                <div className="min-w-40 flex-1 space-y-1"><Label htmlFor="postgres-brainstorm-chat">Chat</Label>
                    <select id="postgres-brainstorm-chat" className={selectClass} value={selected?.id ?? ""} disabled={disabled || !selected}
                        onChange={(event) => setSelectedId(event.target.value)}>
                        {!selected && <option value="">No chats</option>}
                        {chats.map((chat) => <option key={chat.id} value={chat.id}>{chat.title}</option>)}
                    </select></div>
                <Button size="sm" variant="outline" disabled={disabled} onClick={() => change(async () => {
                    const chat = await postgresWorkspaceApi.createChat(options.story.id);
                    setChats((items) => [chat, ...(items ?? [])]);
                    setSelectedId(chat.id);
                })}><Plus />New Chat</Button>
                {selected && <AlertDialog open={deleting} onOpenChange={(next) => { if (!working) setDeleting(next); }}>
                    <AlertDialogTrigger asChild><Button size="sm" variant="outline" disabled={disabled}><Trash2 />Delete Chat</Button></AlertDialogTrigger>
                    <AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Delete Brainstorm chat?</AlertDialogTitle>
                        <AlertDialogDescription>Permanently delete “{selected.title}” and its messages?</AlertDialogDescription></AlertDialogHeader>
                        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                        <AlertDialogFooter><AlertDialogCancel disabled={working}>Cancel</AlertDialogCancel><Button variant="destructive" disabled={working}
                            onClick={() => change(async () => {
                                await postgresWorkspaceApi.deleteChat(selected.id);
                                setChats((items) => (items ?? []).filter(({ id }) => id !== selected.id));
                                setDeleting(false);
                            })}>Delete</Button></AlertDialogFooter></AlertDialogContent>
                </AlertDialog>}
            </div>
            {selected && <BrainstormChat key={selected.id} {...options} chat={selected} onSave={update} onStatus={setStatus} />}
        </>}
    </div>;
}

function newMessage(role: WorkspaceChatMessage["role"], content: string): WorkspaceChatMessage {
    return { id: crypto.randomUUID(), role, content, timestamp: new Date().toISOString() };
}

function BrainstormChat({ chat, onSave, onStatus, story, library, rules, canGenerate, writingContext }: BrainstormOptions & {
    chat: WorkspaceChat; onSave: (chat: WorkspaceChat) => void; onStatus: (status: ChatStatus) => void;
}) {
    const [title, setTitle] = useState(chat.title);
    const [draft, setDraft] = useState(chat.draftInput);
    const draftInput = useRef<HTMLTextAreaElement>(null);
    const [working, setWorking] = useState(false);
    const [stream, setStream] = useState<string | null>(null);
    const [error, setError] = useState("");
    const [failedSave, setFailedSave] = useState<{ state: WorkspaceChatUpdate; message: string; conflict: boolean; response?: WorkspaceChatMessage } | null>(null);
    const current = useRef(chat);
    const request = useRef<AbortController | null>(null);
    const lock = useRef(false);
    const mounted = useRef(false);
    const dirty = draft !== chat.draftInput || title.trim() !== chat.title;
    const prompt = brainstormPromptSelection(library, chat);
    const generationEnabled = canGenerate && !!rules && !!library && !!writingContext.storyContext;
    const last = chat.messages[chat.messages.length - 1];

    useEffect(() => {
        mounted.current = true;
        return () => { mounted.current = false; request.current?.abort(); };
    }, []);
    useEffect(() => {
        const unsaved = dirty || !!failedSave || stream !== null;
        onStatus({ working, unsaved });
        if (!unsaved) return;
        const warn = (event: BeforeUnloadEvent) => event.preventDefault();
        window.addEventListener("beforeunload", warn);
        return () => window.removeEventListener("beforeunload", warn);
    }, [dirty, failedSave, working, stream !== null, onStatus]);

    const persist = useCallback(async (state: WorkspaceChatUpdate, response?: WorkspaceChatMessage) => {
        try {
            const latest = await postgresWorkspaceApi.saveChat(current.current.id, state);
            current.current = latest;
            if (mounted.current) {
                onSave(latest);
                setDraft(latest.draftInput);
                setTitle(latest.title);
                setFailedSave(null);
            }
            return latest;
        } catch (error) {
            if (mounted.current) setFailedSave({ state, response,
                conflict: error instanceof WorkspaceRequestError && [404, 409].includes(error.status),
                message: error instanceof Error ? error.message : "Could not save the chat.",
            });
        }
    }, [onSave]);

    const run = useCallback(async (action: () => Promise<unknown>) => {
        if (lock.current) return;
        lock.current = true;
        setWorking(true);
        try {
            await action();
        } finally {
            lock.current = false;
            if (mounted.current) setWorking(false);
        }
    }, []);

    useEffect(() => {
        if (!dirty || working || failedSave || !title.trim()) return;
        const timer = setTimeout(() => void run(() => persist({ ...current.current, title, draftInput: draft })), 500);
        return () => clearTimeout(timer);
    }, [dirty, working, failedSave, title, draft, run, persist]);

    const generate = (send: boolean) => run(async () => {
        if (!generationEnabled || failedSave || !title.trim()) return;
        const next = send ? newMessage("user", draft.trim()) : current.current.messages[current.current.messages.length - 1];
        if (next?.role !== "user" || !next.content) return;
        const latest = send ? await persist({ ...current.current, title, draftInput: "", messages: [...current.current.messages, next] }) : current.current;
        if (!latest || !mounted.current) return;

        const selection = prompt.selected ?? prompt.fallback;
        const messages = buildBrainstormMessages(selection, prompt.universal, {
            ...story, ...writingContext, chapterId: chat.chapterId ?? writingContext.chapterId,
        }, latest.messages.slice(0, -1), next.content);
        const controller = new AbortController();
        request.current = controller;
        setError("");
        setStream("");
        let raw = "";
        try {
            const result = await requestLocalWriting("brainstorm", { messages, temperature: selection.temperature, maxTokens: selection.maxTokens || undefined }, controller.signal);
            await readLocalWritingStream(result.stream, (text) => { raw += text; if (mounted.current) setStream(raw); });
            if (!raw.trim() && !controller.signal.aborted && mounted.current) setError("LM Studio returned no text. Try again.");
        } catch (error) {
            if (mounted.current && !controller.signal.aborted) setError(error instanceof Error ? error.message : "Generation failed.");
        } finally {
            request.current = null;
            if (mounted.current) {
                const content = applyResponseRules(raw, rules, "brainstorm").trim();
                if (content) {
                    const response = { ...newMessage("assistant", content), responseItalics: hasItalicResponseRule(rules, "brainstorm") };
                    await persist({ ...latest, messages: [...latest.messages, response] }, response);
                }
                setStream(null);
            }
        }
    });

    const choosePrompt = (change: Pick<WorkspaceChatUpdate, "promptId"> | Pick<WorkspaceChatUpdate, "universalSystemPromptId">) =>
        run(() => persist({ ...current.current, ...change, title, draftInput: draft }));
    const reload = () => run(async () => {
        if (!window.confirm("Reload the saved chat and discard unsaved changes?")) return;
        try {
            const latest = await postgresWorkspaceApi.loadChat(chat.id);
            current.current = latest;
            onSave(latest);
            setDraft(latest.draftInput);
            setTitle(latest.title);
            setFailedSave(null);
            setError("");
        } catch (error) {
            if (error instanceof WorkspaceRequestError && error.status === 404) {
                setError("This chat was deleted. Copy any text you want to keep, then reopen Brainstorm.");
                return;
            }
            setError(error instanceof Error ? error.message : "Could not reload the chat.");
        }
    });

    return <section aria-label="Brainstorm conversation" className="space-y-4">
        <fieldset disabled={working || !!failedSave} className="space-y-3">
            <Label htmlFor="postgres-brainstorm-title">Chat title</Label>
            <Input id="postgres-brainstorm-title" value={title} maxLength={200} onChange={(event) => setTitle(event.target.value)} />
            <div className="grid gap-2 sm:grid-cols-2">
                <label className="grid gap-1 text-sm">Brainstorm prompt
                    <select className={selectClass} value={prompt.selected?.id ?? ""} disabled={!library || !title.trim()}
                        onChange={(event) => void choosePrompt({ promptId: event.target.value || undefined })}>
                        <option value="">Default ({prompt.fallback.name})</option>
                        {prompt.choices.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                    </select></label>
                <label className="grid gap-1 text-sm">Universal System prompt
                    <select className={selectClass} value={chat.universalSystemPromptId === "" ? "none" : prompt.universalSelected?.id ?? ""}
                        disabled={!library || !title.trim()} onChange={(event) => {
                            const value = event.target.value;
                            void choosePrompt({ universalSystemPromptId: value === "none" ? "" : value || undefined });
                        }}>
                        <option value="">Writer default</option><option value="none">None</option>
                        {prompt.universalChoices.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                    </select></label>
            </div>
        </fieldset>
        <div aria-label="Chat messages" className="max-h-[45vh] space-y-3 overflow-y-auto rounded-md border border-border p-3">
            {!chat.messages.length && stream === null && <p className="text-sm text-muted-foreground">No messages yet.</p>}
            {chat.messages.map((message) => <ChatMessageBlock key={message.id} message={message} />)}
            {stream !== null && <div aria-label="Streaming Brainstorm response" className="whitespace-pre-wrap break-words text-sm">{stream || "Generating…"}</div>}
            {failedSave?.response && stream === null && <ChatMessageBlock message={failedSave.response} />}
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {failedSave && <div className="space-y-2">
            <p role="alert" className="text-sm text-destructive">{failedSave.message}</p>
            <Button size="sm" variant="outline" disabled={working} onClick={failedSave.conflict ? reload :
                () => run(() => persist(failedSave.state, failedSave.response))}>{failedSave.conflict ? "Reload chat" : "Retry save"}</Button>
        </div>}
        <Label htmlFor="postgres-brainstorm-input">Brainstorm input</Label>
        <Textarea ref={draftInput} id="postgres-brainstorm-input" value={draft} readOnly={working || !!failedSave} rows={4} maxLength={maxChatInput}
            onChange={(event) => setDraft(event.target.value)} />
        <WorkspaceTemplates draft={draft} disabled={working || !!failedSave} onInsert={(text) => {
            setDraft(text);
            draftInput.current?.focus();
        }} />
        <div className="flex flex-wrap items-center gap-2">
            {stream !== null ? <Button variant="outline" onClick={() => request.current?.abort()}>Stop</Button> : <>
                {canGenerate && <Button disabled={working || !!failedSave || !generationEnabled || !title.trim() || !draft.trim()}
                    onClick={() => generate(true)}>Send</Button>}
                {generationEnabled && last?.role === "user" && <Button variant="outline" disabled={working || !!failedSave}
                    onClick={() => generate(false)}>Retry response</Button>}
                <WorkspacePromptDrafts storyId={story.id} snapshot={{ source: "brainstorm", content: draft, promptId: (prompt.selected ?? prompt.fallback).id }}
                    disabled={working || !!failedSave} onLoad={setDraft} />
            </>}
            <span role="status" className="text-xs text-muted-foreground">
                {working ? (stream !== null ? "Generating" : "Saving") : failedSave ? "Chat save failed" : !title.trim() ? "Enter a chat title" : dirty ? "Unsaved chat" : "Chat saved"}
            </span>
        </div>
    </section>;
}

function ChatMessageBlock({ message }: { message: WorkspaceChatMessage }) {
    return <article aria-label={message.role === "user" ? "Writer message" : "Brainstorm response"} className="space-y-1">
        <h3 className="text-xs font-medium text-muted-foreground">{message.role === "user" ? "You" : "Brainstorm"}</h3>
        <p className="whitespace-pre-wrap break-words text-sm"><ResponseTextPreview text={message.content} italics={message.responseItalics} /></p>
    </article>;
}
