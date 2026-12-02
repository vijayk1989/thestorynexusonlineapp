import { useState, type FormEvent } from "react";
import { Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { readStoryBackup } from "./storyBackup";

export function StoryImportDialog({ disabled, onImport }: {
    disabled: boolean;
    onImport: (backup: ReturnType<typeof readStoryBackup>, importKey: string) => Promise<void>;
}) {
    const [open, setOpen] = useState(false);
    const [selection, setSelection] = useState<{ file: File; importKey: string } | null>(null);
    const [importing, setImporting] = useState(false);
    const [error, setError] = useState("");

    const submit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (!selection || importing || disabled) return;
        setImporting(true);
        setError("");
        try {
            const text = await selection.file.text();
            let data: unknown;
            try {
                data = JSON.parse(text);
            } catch {
                throw new Error("The selected file does not contain valid JSON.");
            }
            await onImport(readStoryBackup(data), selection.importKey);
            setSelection(null);
            setOpen(false);
        } catch (error) {
            setError(error instanceof Error ? error.message : "Could not import the story.");
        } finally {
            setImporting(false);
        }
    };

    return (
        <Dialog open={open} onOpenChange={(next) => {
            if (importing) return;
            setSelection(null);
            setError("");
            setOpen(next);
        }}>
            <DialogTrigger asChild>
                <Button variant="outline" size="sm" disabled={disabled}><Upload />Import Story</Button>
            </DialogTrigger>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>Import Story</DialogTitle>
                    <DialogDescription>Import a Story Nexus JSON backup as a new copy of the story.</DialogDescription>
                </DialogHeader>
                <form className="grid gap-4" onSubmit={submit}>
                    <div className="grid gap-2">
                        <Label htmlFor="postgres-story-file">Story JSON file</Label>
                        <Input id="postgres-story-file" type="file" accept=".json,application/json" disabled={importing}
                            onChange={(event) => {
                                const file = event.target.files?.[0];
                                setSelection(file ? { file, importKey: crypto.randomUUID() } : null);
                                setError("");
                            }} />
                    </div>
                    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                    <DialogFooter>
                        <Button type="submit" disabled={!selection || importing || disabled}>
                            {importing ? "Importing…" : "Import Story"}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
