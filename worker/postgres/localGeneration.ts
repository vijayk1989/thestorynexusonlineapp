import { ApiError, readBody } from "./http";
import { validatePromptMessages } from "../../src/features/prompts/utils/promptValidation";

const lmStudio = "http://127.0.0.1:1234";

export async function generateLocalWriting(request: Request) {
    if (request.method !== "POST") throw new ApiError(405, "Method not allowed.");
    if (request.headers.get("Origin") !== new URL(request.url).origin) throw new ApiError(403, "Origin not allowed.");
    const { messages: promptMessages, system, prompt, temperature = 0.7, maxTokens = 550 } = await readBody(request, 512 * 1024);
    const messages = promptMessages ?? [{ role: "system", content: system }, { role: "user", content: prompt }];
    if (!Array.isArray(messages) || !messages.length || messages.length > 34 || !validatePromptMessages(messages) ||
        !messages.some((message) => message.role === "user" && message.content.trim()) ||
        messages.reduce((size, message) => size + message.content.length, 0) > 160_000 ||
        typeof temperature !== "number" || !Number.isFinite(temperature) || temperature < 0 || temperature > 2 ||
        typeof maxTokens !== "number" || !Number.isInteger(maxTokens) || maxTokens < 1 || maxTokens > 32_768) {
        throw new ApiError(400, "The writing prompt is invalid or too long.");
    }

    let model: { id?: string } | undefined;
    try {
        const response = await fetch(`${lmStudio}/api/v1/models`, { redirect: "manual", signal: AbortSignal.timeout(5_000) });
        if (!response.ok) throw new Error("LM Studio health check failed.");
        const data = await response.json() as { models?: { type?: string; loaded_instances?: { id?: string }[] }[] };
        model = data.models?.filter((entry) => entry.type === "llm")
            .flatMap((entry) => entry.loaded_instances ?? []).find((entry) => entry.id);
    } catch {
        throw new ApiError(503, "Start the LM Studio server on port 1234 and try again.");
    }
    if (!model?.id) throw new ApiError(503, "Load a model in LM Studio and try again.");

    let response: Response;
    try {
        response = await fetch(`${lmStudio}/v1/chat/completions`, {
            method: "POST",
            redirect: "manual",
            signal: request.signal,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                model: model.id,
                messages: messages.map(({ role, content }) => ({ role, content })),
                stream: true,
                temperature,
                max_tokens: maxTokens,
            }),
        });
    } catch {
        throw new ApiError(503, "Could not reach LM Studio. Try again.");
    }
    if (!response.ok || !response.body) throw new ApiError(502, "LM Studio could not generate this response. Check the local server and try again.");
    return new Response(response.body, {
        headers: {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-store",
            "X-Story-Nexus-Model": encodeURIComponent(model.id),
        },
    });
}
