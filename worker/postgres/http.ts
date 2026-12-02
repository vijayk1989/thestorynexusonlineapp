export class ApiError extends Error {
    constructor(readonly status: number, message: string) {
        super(message);
    }
}

export function json(payload: unknown, status = 200, headers?: HeadersInit) {
    const responseHeaders = new Headers(headers);
    responseHeaders.set("Cache-Control", "no-store");
    return Response.json(payload, { status, headers: responseHeaders });
}

async function readLimitedJson(request: Request, maxBytes: number, tooLargeMessage: string) {
    if (!request.body) return null;
    const reader = request.body.getReader();
    const decoder = new TextDecoder();
    const chunks: string[] = [];
    let bytes = 0;
    try {
        while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            bytes += value.byteLength;
            if (bytes > maxBytes) {
                await reader.cancel().catch(() => undefined);
                throw new ApiError(413, tooLargeMessage);
            }
            chunks.push(decoder.decode(value, { stream: true }));
        }
    } finally {
        reader.releaseLock();
    }
    chunks.push(decoder.decode());
    try {
        return JSON.parse(chunks.join(""));
    } catch {
        return null;
    }
}

export async function readBody(request: Request, maxBytes?: number, tooLargeMessage = "The JSON request is too large."): Promise<Record<string, unknown>> {
    if (request.headers.get("Content-Type")?.split(";")[0] !== "application/json") {
        throw new ApiError(415, "Send a JSON request.");
    }
    const body = maxBytes === undefined ? await request.json().catch(() => null) : await readLimitedJson(request, maxBytes, tooLargeMessage);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
        throw new ApiError(400, "Expected a JSON object.");
    }
    return body as Record<string, unknown>;
}
