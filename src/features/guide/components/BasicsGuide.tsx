import { BookOpen, PanelRightOpen, PenLine, Save } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function BasicsGuide({ onOpenStartupWizard }: { onOpenStartupWizard?: () => void }) {
    return (
        <div className="space-y-6">
            <div>
                <h2 className="mb-2 text-2xl font-bold">The Basics</h2>
                <p className="text-muted-foreground">
                    Choose a story and chapter from the left rail. Drafts are saved in this browser, and you can export a backup to move them to another browser.
                </p>
                {onOpenStartupWizard && (
                    <Button type="button" variant="outline" className="mt-4" onClick={onOpenStartupWizard}>
                        Open Startup Wizard
                    </Button>
                )}
            </div>

            <section className="space-y-2">
                <h3 className="flex items-center gap-2 text-lg font-semibold">
                    <BookOpen className="h-5 w-5 text-primary" /> Stories and chapters
                </h3>
                <p className="text-sm text-muted-foreground">
                    The menu beside the story selector can create, import, export, or delete a story. Choose <strong>New</strong> under Chapters to add a chapter, or drag chapters to reorder them.
                </p>
            </section>

            <section className="space-y-2">
                <h3 className="flex items-center gap-2 text-lg font-semibold">
                    <PenLine className="h-5 w-5 text-primary" /> Write and plan
                </h3>
                <p className="text-sm text-muted-foreground">
                    Write in the chapter editor. To plan what happens next, open <strong>Insert</strong> and choose <strong>Scene Beat</strong>, or press <kbd>Alt+S</kbd> in the editor.
                </p>
                <p className="text-sm text-muted-foreground">AI generation and provider setup are unavailable in the web preview.</p>
            </section>

            <section className="space-y-2">
                <h3 className="flex items-center gap-2 text-lg font-semibold">
                    <PanelRightOpen className="h-5 w-5 text-primary" /> Writing tools
                </h3>
                <p className="text-sm text-muted-foreground">
                    Use the tools menu to edit your chapter outline, notes, lorebook, and timeline, or to review saved drafts and Brainstorm conversations.
                </p>
            </section>

            <section className="space-y-2">
                <h3 className="flex items-center gap-2 text-lg font-semibold">
                    <Save className="h-5 w-5 text-primary" /> Autosave and backups
                </h3>
                <p className="text-sm text-muted-foreground">
                    The editor saves as you write. Wait for <strong>Saved</strong> before closing the tab. To keep a separate copy of your workspace, open <strong>Backup &amp; Delete</strong> and choose <strong>Create Site Backup</strong>.
                </p>
            </section>
        </div>
    );
}
