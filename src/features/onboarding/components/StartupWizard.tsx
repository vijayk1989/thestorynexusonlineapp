import { useState, type FormEvent } from "react";
import { FilePlus, Loader2 } from "lucide-react";
import { toast } from "react-toastify";
import { Button } from "@/components/ui/button";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

type StarterStoryInput = {
    title: string;
    author: string;
    language: string;
    synopsis: string;
    chapterTitle: string;
};

type StartupWizardProps = {
    open: boolean;
    hasStories: boolean;
    onOpenChange: (open: boolean) => void;
    onComplete: () => void;
    onCreateStarterStory: (input: StarterStoryInput) => Promise<void>;
};

const languages = ["English", "Spanish", "French", "German", "Chinese", "Japanese"];

export function StartupWizard({
    open,
    hasStories,
    onOpenChange,
    onComplete,
    onCreateStarterStory,
}: StartupWizardProps) {
    const [title, setTitle] = useState("Untitled Nexus");
    const [author, setAuthor] = useState("Author");
    const [language, setLanguage] = useState("English");
    const [synopsis, setSynopsis] = useState("");
    const [chapterTitle, setChapterTitle] = useState("Chapter One");
    const [isCreatingStory, setIsCreatingStory] = useState(false);

    const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (isCreatingStory || !title.trim() || !author.trim() || !chapterTitle.trim()) return;

        setIsCreatingStory(true);
        try {
            await onCreateStarterStory({
                title: title.trim(),
                author: author.trim(),
                language,
                synopsis: synopsis.trim(),
                chapterTitle: chapterTitle.trim(),
            });
            onComplete();
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "Failed to create starter story");
        } finally {
            setIsCreatingStory(false);
        }
    };

    return (
        <Dialog open={open} onOpenChange={(nextOpen) => !isCreatingStory && onOpenChange(nextOpen)}>
            <DialogContent className="max-h-[92vh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>{hasStories ? "The Story Nexus Web" : "Start writing"}</DialogTitle>
                    <DialogDescription>
                        Drafts are saved in this browser. Export a backup to keep a copy or move your work to another browser.
                    </DialogDescription>
                </DialogHeader>
                {hasStories ? (
                    <DialogFooter><Button onClick={onComplete}>Open Editor</Button></DialogFooter>
                ) : (
                    <form className="space-y-4" onSubmit={handleSubmit}>
                        <div className="grid gap-3 sm:grid-cols-2">
                            <div className="grid gap-2">
                                <Label htmlFor="onboarding-story-title">Story Title</Label>
                                <Input id="onboarding-story-title" value={title} onChange={(event) => setTitle(event.target.value)} required />
                            </div>
                            <div className="grid gap-2">
                                <Label htmlFor="onboarding-author">Author</Label>
                                <Input id="onboarding-author" value={author} onChange={(event) => setAuthor(event.target.value)} required />
                            </div>
                            <div className="grid gap-2">
                                <Label htmlFor="onboarding-language">Language</Label>
                                <Select value={language} onValueChange={setLanguage}>
                                    <SelectTrigger id="onboarding-language"><SelectValue /></SelectTrigger>
                                    <SelectContent>
                                        {languages.map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}
                                    </SelectContent>
                                </Select>
                            </div>
                            <div className="grid gap-2">
                                <Label htmlFor="onboarding-chapter-title">First Chapter</Label>
                                <Input id="onboarding-chapter-title" value={chapterTitle} onChange={(event) => setChapterTitle(event.target.value)} required />
                            </div>
                        </div>
                        <div className="grid gap-2">
                            <Label htmlFor="onboarding-synopsis">Synopsis</Label>
                            <Textarea id="onboarding-synopsis" value={synopsis} onChange={(event) => setSynopsis(event.target.value)} placeholder="Optional" />
                        </div>
                        <DialogFooter>
                            <Button type="button" variant="outline" onClick={onComplete} disabled={isCreatingStory}>Skip Setup</Button>
                            <Button type="submit" disabled={isCreatingStory}>
                                {isCreatingStory ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FilePlus className="mr-2 h-4 w-4" />}
                                Create Starter Story
                            </Button>
                        </DialogFooter>
                    </form>
                )}
            </DialogContent>
        </Dialog>
    );
}
