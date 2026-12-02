// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { readLocalWritingStream } from "../../src/features/postgres/localWritingGeneration";
import { generateLocalWriting } from "../../worker/postgres/localGeneration";

const modelsUrl = "http://127.0.0.1:1234/api/v1/models";
const chatUrl = "http://127.0.0.1:1234/v1/chat/completions";
const origin = "http://127.0.0.1:8787";

function generateRequest() {
    return new Request(`${origin}/api/local-ai/scene-beat`, {
        method: "POST",
        headers: { Origin: origin, "Content-Type": "application/json" },
        body: JSON.stringify({ system: "Write fiction.", prompt: "A bell rings." }),
    });
}

function stream(parts: string[]) {
    return new ReadableStream<Uint8Array>({
        start(controller) {
            const encoder = new TextEncoder();
            parts.forEach((part) => controller.enqueue(encoder.encode(part)));
            controller.close();
        },
    });
}

describe("Postgres SceneBeat generation", () => {
    afterEach(() => vi.unstubAllGlobals());

    it("uses a loaded model on the loopback server and forwards its stream", async () => {
        const fetch = vi.fn().mockResolvedValueOnce(Response.json({ models: [
            { type: "llm", loaded_instances: [] },
            { type: "llm", loaded_instances: [{ id: "local/model" }] },
        ] })).mockResolvedValueOnce(new Response("data: [DONE]\n\n"));
        vi.stubGlobal("fetch", fetch);

        const response = await generateLocalWriting(generateRequest());
        expect(fetch.mock.calls.map(([url]) => url)).toEqual([modelsUrl, chatUrl]);
        expect(fetch.mock.calls.every(([, options]) => options.redirect === "manual")).toBe(true);
        expect(JSON.parse(fetch.mock.calls[1][1].body)).toMatchObject({ model: "local/model", stream: true });
        expect(response.headers.get("X-Story-Nexus-Model")).toBe("local%2Fmodel");
        expect(await response.text()).toBe("data: [DONE]\n\n");
    });

    it("stops before generation when LM Studio has no loaded model", async () => {
        const fetch = vi.fn().mockResolvedValueOnce(Response.json({ models: [{ type: "llm", loaded_instances: [] }] }));
        vi.stubGlobal("fetch", fetch);
        await expect(generateLocalWriting(generateRequest())).rejects.toMatchObject({ status: 503, message: expect.stringContaining("Load a model") });
        expect(fetch).toHaveBeenCalledTimes(1);
    });

    it("rejects an upstream redirect without making a second request", async () => {
        const fetch = vi.fn().mockResolvedValueOnce(Response.redirect("https://example.invalid", 307));
        vi.stubGlobal("fetch", fetch);
        await expect(generateLocalWriting(generateRequest())).rejects.toMatchObject({ status: 503 });
        expect(fetch).toHaveBeenCalledTimes(1);
    });

    it("parses split events, filters thinking, and reports an interrupted stream", async () => {
        const sse = 'data: {"choices":[{"delta":{"content":"<think>thinking</think>The bell rang."}}]}\r\n\r\n';
        const parts = [sse.slice(0, 9), sse.slice(9, -1), sse.slice(-1)];
        let received = "";
        const collect = (text: string) => { received += text; };
        await expect(readLocalWritingStream(stream(parts), collect)).rejects.toThrow("disconnected");
        expect(received).toBe("The bell rang.");
        received = "";
        await readLocalWritingStream(stream([...parts, "data: [DO", "NE]\n\n"]), collect);
        expect(received).toBe("The bell rang.");
    });
});
