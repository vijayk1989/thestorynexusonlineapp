import { useCallback, useEffect, useRef, useState } from "react";
import type { EditorSaveStatus } from "@/features/editor/stores/useEditorSaveStatusStore";
import { postgresWorkspaceApi, WorkspaceRequestError } from "./api";
import type { WorkspaceChapter } from "./types";

const saveDelayMs = 1_000;
type SaveBlock = "conflict" | "deleted";

export function usePostgresAutosave(chapter: WorkspaceChapter) {
    const [status, setStatus] = useState<EditorSaveStatus>("saved");
    const [blockedBy, setBlockedBy] = useState<SaveBlock | null>(null);
    const state = useRef({
        revision: chapter.revision,
        pending: null as string | null,
        timer: undefined as ReturnType<typeof setTimeout> | undefined,
        saving: false,
        blockedBy: null as SaveBlock | null,
        mounted: false,
    });

    const save = useCallback(async function persist() {
        const draft = state.current;
        clearTimeout(draft.timer);
        draft.timer = undefined;
        if (draft.saving || draft.blockedBy || draft.pending === null || !draft.mounted) return;

        const content = draft.pending;
        draft.saving = true;
        setStatus("saving");
        try {
            const result = await postgresWorkspaceApi.saveChapter(chapter.id, { content, revision: draft.revision });
            draft.revision = result.revision;
            if (draft.pending === content) draft.pending = null;
        } catch (error) {
            if (error instanceof WorkspaceRequestError) {
                if (error.status === 409) draft.blockedBy = "conflict";
                if (error.status === 404) draft.blockedBy = "deleted";
            }
            if (draft.mounted) {
                setBlockedBy(draft.blockedBy);
                setStatus("error");
            }
            return;
        } finally {
            draft.saving = false;
        }

        if (!draft.mounted) return;
        if (draft.pending !== null) {
            setStatus("pending");
            if (draft.timer === undefined) draft.timer = setTimeout(persist, saveDelayMs);
        } else {
            setStatus("saved");
        }
    }, [chapter.id]);

    const onChange = useCallback((content: string) => {
        const draft = state.current;
        draft.pending = content;
        if (draft.blockedBy) return;
        if (!draft.saving) setStatus("pending");
        clearTimeout(draft.timer);
        draft.timer = setTimeout(save, saveDelayMs);
    }, [save]);

    useEffect(() => {
        const draft = state.current;
        draft.mounted = true;
        const warnIfUnsaved = (event: BeforeUnloadEvent) => {
            if (draft.pending !== null) event.preventDefault();
        };
        window.addEventListener("beforeunload", warnIfUnsaved);
        return () => {
            draft.mounted = false;
            clearTimeout(draft.timer);
            window.removeEventListener("beforeunload", warnIfUnsaved);
        };
    }, []);

    const discardAndReloadWorkspace = () => {
        state.current.pending = null;
        window.location.reload();
    };

    return { onChange, retry: save, status, blockedBy, discardAndReloadWorkspace };
}
