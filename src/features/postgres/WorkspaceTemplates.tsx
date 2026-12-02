import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { DEFAULT_TEMPLATES } from "@/features/templates/defaultTemplates";
import { downloadAsFile } from "@/utils/exportUtils";
import { postgresWorkspaceApi } from "./api";
import { maxTemplatesImportBytes, type TemplateInput, type WorkspaceTemplate } from "./savedWritingData";
import { maxChatInput } from "./writingData";

const blankTemplate: TemplateInput = { name: "", content: "", templateType: "chat" };
const selectClass = "h-9 min-w-0 max-w-full rounded-md border border-input bg-background px-2 text-sm";

export function WorkspaceTemplates({ draft, disabled, onInsert }: {
    draft: string; disabled: boolean; onInsert: (text: string) => void;
}) {
    const [templates, setTemplates] = useState<WorkspaceTemplate[] | null>(null);
    const [loadError, setLoadError] = useState("");
    const [insertError, setInsertError] = useState("");
    const [open, setOpen] = useState(false);
    const [working, setWorking] = useState(false);
    const [refresh, setRefresh] = useState(0);

    useEffect(() => {
        const controller = new AbortController();
        setLoadError("");
        postgresWorkspaceApi.listTemplates(controller.signal).then((items) => {
            if (!controller.signal.aborted) setTemplates(items);
        }).catch((error: Error) => {
            if (!controller.signal.aborted) setLoadError(error.message);
        });
        return () => controller.abort();
    }, [refresh]);

    return <>
        <div className="flex flex-wrap items-center gap-2">
            <select className={selectClass} aria-label="Insert template" value=""
                disabled={disabled || !templates?.length} onChange={(event) => {
                    const template = templates?.find(({ id }) => id === event.target.value);
                    if (!template) return;
                    const text = draft.trim() ? `${draft}\n\n${template.content}` : template.content;
                    if (text.length > maxChatInput) {
                        setInsertError("This template would exceed the Brainstorm input limit.");
                        return;
                    }
                    setInsertError("");
                    onInsert(text);
                }}>
                <option value="" disabled>Insert template</option>
                {templates?.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>
            <Dialog open={open} onOpenChange={(next) => { if (!working) setOpen(next); }}>
                <DialogTrigger asChild><Button type="button" variant="outline" disabled={disabled}>Manage Templates</Button></DialogTrigger>
                <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
                    <DialogHeader>
                        <DialogTitle>Manage Templates</DialogTitle>
                        <DialogDescription>Save reusable text to insert in Brainstorm.</DialogDescription>
                    </DialogHeader>
                    {open && (templates ? <TemplateManager templates={templates} update={setTemplates} working={working} setWorking={setWorking} />
                        : loadError ? <div className="space-y-2"><p role="alert" className="text-sm text-destructive">{loadError}</p>
                            <Button onClick={() => setRefresh((value) => value + 1)}>Retry loading templates</Button></div>
                            : <p role="status">Loading templates…</p>)}
                </DialogContent>
            </Dialog>
        </div>
        {insertError && <p role="alert" className="text-sm text-destructive">{insertError}</p>}
    </>;
}

function TemplateManager({ templates, update, working, setWorking }: {
    templates: WorkspaceTemplate[]; update: (templates: WorkspaceTemplate[]) => void;
    working: boolean; setWorking: (working: boolean) => void;
}) {
    const [id, setId] = useState("");
    const [form, setForm] = useState<TemplateInput>(blankTemplate);
    const [error, setError] = useState("");
    const [status, setStatus] = useState("");
    const importInput = useRef<HTMLInputElement>(null);
    const pickerId = useId();
    const nameId = useId();
    const contentId = useId();

    const choose = (template?: WorkspaceTemplate) => {
        setId(template?.id ?? "");
        setForm(template ? { name: template.name, content: template.content, templateType: template.templateType } : blankTemplate);
        setError("");
        setStatus("");
    };

    const run = async (action: () => Promise<void>) => {
        if (working) return;
        setWorking(true);
        setError("");
        setStatus("");
        try {
            await action();
        } catch (error) {
            setError(error instanceof Error ? error.message : "The template request failed.");
        } finally {
            setWorking(false);
        }
    };

    const save = (event: FormEvent) => {
        event.preventDefault();
        void run(async () => {
            const saved = await postgresWorkspaceApi.saveTemplate(form, id || undefined);
            update([...templates.filter((item) => item.id !== saved.id), saved].sort((a, b) => a.name.localeCompare(b.name)));
            choose(saved);
            setStatus("Template saved.");
        });
    };

    const importTemplates = async (values: unknown) => {
        if (!Array.isArray(values)) throw new Error("Choose a template JSON file containing an array.");
        const result = await postgresWorkspaceApi.importTemplates(values);
        update(result.templates);
        setStatus(`Imported ${result.imported} ${result.imported === 1 ? "template" : "templates"}. Skipped ${result.skipped}.`);
    };

    return <div className="space-y-4">
        <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={working} onClick={() => importInput.current?.click()}>Import JSON</Button>
            <Input ref={importInput} type="file" aria-label="Templates JSON file" accept=".json,application/json" className="hidden"
                onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (!file) return;
                    void run(async () => {
                        if (file.size > maxTemplatesImportBytes) throw new Error("Choose a template file under 8 MiB.");
                        const raw = await file.text();
                        let values: unknown;
                        try { values = JSON.parse(raw); } catch { throw new Error("The selected file is invalid JSON."); }
                        await importTemplates(values);
                    });
                }} />
            <Button size="sm" variant="outline" disabled={working || !templates.length} onClick={() => downloadAsFile(
                JSON.stringify(templates.map(({ name, content, templateType }) => ({ name, content, templateType })), null, 2),
                "story-nexus-templates.json", "application/json",
            )}>Export JSON</Button>
            <Button size="sm" variant="outline" disabled={working} onClick={() => run(() => importTemplates(DEFAULT_TEMPLATES))}>Restore Default Templates</Button>
        </div>
        <form className="space-y-3" onSubmit={save}>
            <fieldset disabled={working} className="space-y-3">
                <div className="space-y-1"><Label htmlFor={pickerId}>Template</Label>
                    <select id={pickerId} className={`${selectClass} w-full`} value={id}
                        onChange={(event) => choose(templates.find((item) => item.id === event.target.value))}>
                        <option value="">New template</option>
                        {templates.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                    </select>
                </div>
                <div className="space-y-1"><Label htmlFor={nameId}>Template name</Label>
                    <Input id={nameId} value={form.name} maxLength={200} required onChange={(event) => setForm({ ...form, name: event.target.value })} /></div>
                <div className="space-y-1"><Label htmlFor={contentId}>Template content</Label>
                    <Textarea id={contentId} value={form.content} rows={7} maxLength={maxChatInput} required
                        onChange={(event) => setForm({ ...form, content: event.target.value })} /></div>
                <div className="flex gap-2">
                    <Button type="submit" disabled={!form.name.trim() || !form.content.trim()}>{id ? "Save Changes" : "Create Template"}</Button>
                    {id && <Button type="button" variant="outline" onClick={() => {
                        const template = templates.find((item) => item.id === id);
                        if (!template || !window.confirm(`Delete the template “${template.name}”?`)) return;
                        void run(async () => {
                            await postgresWorkspaceApi.deleteTemplate(id);
                            update(templates.filter((item) => item.id !== id));
                            choose();
                            setStatus("Template deleted.");
                        });
                    }}>Delete Template</Button>}
                </div>
            </fieldset>
        </form>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {status && <p role="status" className="text-sm text-muted-foreground">{status}</p>}
    </div>;
}
