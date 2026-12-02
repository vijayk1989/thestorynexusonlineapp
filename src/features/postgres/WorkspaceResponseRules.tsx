import { useRef, useState } from "react";
import { Regex } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { ResponseRulesEditor } from "@/features/response-rules/ResponseRulesPanel";
import type { ResponseRule } from "@/types/story";
import { downloadAsFile } from "@/utils/exportUtils";
import { postgresWorkspaceApi } from "./api";
import { asRecord, readResponseRules } from "./writingData";

export function WorkspaceResponseRules({ rules, loadError, reload, update }: {
    rules: ResponseRule[] | null; loadError: string; reload: () => void; update: (rules: ResponseRule[]) => void;
}) {
    const [imported, setImported] = useState<ResponseRule[] | undefined>();
    const [error, setError] = useState("");
    const fileInput = useRef<HTMLInputElement>(null);
    const importRules = async (file: File) => {
        setError("");
        try {
            const data = JSON.parse(await file.text());
            setImported(readResponseRules(asRecord(data)?.responseRules ?? asRecord(asRecord(data)?.data)?.responseRules ?? data));
        } catch (error) {
            setError(error instanceof Error ? error.message : "Could not import response rules.");
        }
    };
    return <Sheet onOpenChange={(open) => { if (!open) { setImported(undefined); setError(""); } }}>
        <SheetTrigger asChild><Button variant="outline" size="sm" className="w-full"><Regex />Response Rules</Button></SheetTrigger>
        <SheetContent className="w-full overflow-y-auto sm:max-w-xl">
            <SheetHeader className="pr-8"><SheetTitle>Response Rules</SheetTitle>
                <SheetDescription>Format SceneBeat and Brainstorm responses for this writer.</SheetDescription></SheetHeader>
            {!rules ? (loadError ? <div className="mt-4 space-y-2"><p role="alert">{loadError}</p><Button onClick={reload}>Retry</Button></div>
                : <p className="mt-4" role="status">Loading response rules…</p>) : <>
                <div className="mt-4 flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" onClick={() => fileInput.current?.click()}>Import rules</Button>
                    <Input ref={fileInput} className="hidden" aria-label="Response rules JSON file" type="file" accept=".json,application/json" onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = "";
                        if (file) void importRules(file);
                    }} />
                    <Button size="sm" variant="outline" onClick={() => downloadAsFile(JSON.stringify({ responseRules: rules }, null, 2),
                        "story-nexus-response-rules.json", "application/json")}>Export rules</Button>
                </div>
                {imported && <p role="status" className="mt-2 text-sm text-muted-foreground">Imported into the editor. Save rules to apply them.</p>}
                {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                <ResponseRulesEditor savedRules={imported ?? rules} ready onSave={async (value) => {
                    update(await postgresWorkspaceApi.saveResponseRules(value));
                    setImported(undefined);
                }} />
            </>}
        </SheetContent>
    </Sheet>;
}
