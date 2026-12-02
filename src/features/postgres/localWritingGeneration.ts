import { createThinkingStreamFilter } from "@/lib/thinking";
import type { PromptMessage } from "@/types/story";

export async function requestLocalWriting(target: "scene-beat" | "brainstorm", prompt: { messages: PromptMessage[]; temperature?: number; maxTokens?: number }, signal: AbortSignal) {
    const response = await fetch(`/api/local-ai/${target}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(prompt),
        signal,
    });
    if (!response.ok || !response.body) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.error ?? "Could not start generation.");
    }
    const modelId = decodeURIComponent(response.headers.get("X-Story-Nexus-Model") ?? "");
    return { stream: response.body, modelId };
}

export async function readLocalWritingStream(stream: ReadableStream<Uint8Array>, onText: (text: string) => void) {
    const filter = createThinkingStreamFilter();
    const reader = stream.pipeThrough(new TextDecoderStream()).getReader();
    let pending = "";
    let finished = false;
    const consume = (line: string) => {
        if (!line.startsWith("data:")) return;
        const data = line.slice(5).trim();
        if (data === "[DONE]") {
            finished = true;
            return;
        }
        if (!data) return;
        const payload = JSON.parse(data);
        if (payload.error) throw new Error("LM Studio reported a generation error.");
        const choice = payload.choices?.[0];
        const text = choice?.delta?.content;
        if (typeof text === "string") onText(filter.push(text));
        if (choice?.finish_reason) finished = true;
    };
    try {
        while (!finished) {
            const { done, value } = await reader.read();
            if (done) {
                consume(pending);
                break;
            }
            const lines = (pending + value).split(/\r?\n/);
            pending = lines.pop() ?? "";
            for (const line of lines) {
                consume(line);
                if (finished) break;
            }
        }
        if (!finished) throw new Error("The response disconnected before it finished.");
    } finally {
        onText(filter.flush());
        await reader.cancel().catch(() => undefined);
        reader.releaseLock();
    }
}
