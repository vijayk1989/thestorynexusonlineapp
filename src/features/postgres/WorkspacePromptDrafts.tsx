import { useEffect, useState } from "react";
import { PromptDraftRecords } from "@/features/drafts/components/PromptDraftList";
import { PromptDraftPicker } from "@/features/drafts/components/PromptDraftMenu";
import { postgresWorkspaceApi } from "./api";
import type { WorkspaceDraft, WorkspaceDraftInput } from "./writingData";

export function WorkspacePromptDrafts({ storyId, snapshot, disabled, onLoad }: {
    storyId: string; snapshot: WorkspaceDraftInput; disabled?: boolean; onLoad: (text: string) => void;
}) {
    return <PromptDraftPicker<WorkspaceDraft> content={snapshot.content} disabled={disabled}
        saveDraft={() => postgresWorkspaceApi.createDraft(storyId, snapshot)}
        onLoad={(draft, mode) => onLoad(mode === "append" ? `${snapshot.content}\n\n${draft.content}` : draft.content)}
        renderDrafts={(load) => <StoryDraftList storyId={storyId} onLoad={load} />} />;
}

function StoryDraftList({ storyId, onLoad }: { storyId: string; onLoad: (draft: WorkspaceDraft) => void }) {
    const [drafts, setDrafts] = useState<WorkspaceDraft[] | null>(null);
    const [error, setError] = useState("");
    useEffect(() => {
        const controller = new AbortController();
        postgresWorkspaceApi.listDrafts(storyId, controller.signal).then(setDrafts).catch((error: Error) => {
            if (!controller.signal.aborted) setError(error.message);
        });
        return () => controller.abort();
    }, [storyId]);
    return <PromptDraftRecords drafts={drafts ?? []} loading={!drafts && !error} error={error} onLoad={onLoad}
        renameDraft={async (id, name) => {
            const renamed = await postgresWorkspaceApi.renameDraft(id, name);
            setDrafts((current) => (current ?? []).map((draft) => draft.id === id ? renamed : draft));
        }} deleteDraft={async (id) => {
            await postgresWorkspaceApi.deleteDraft(id);
            setDrafts((current) => (current ?? []).filter((draft) => draft.id !== id));
        }} />;
}
