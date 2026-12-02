// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { Client } from "pg";
import worker from "../../worker/postgres";

vi.mock("pg", () => ({
    Client: vi.fn(class {
        connect = vi.fn();
        query = vi.fn().mockResolvedValue({ rows: [] });
        end = vi.fn();
    }),
}));

const origin = "https://preview.example.com";
const base = "https://auth.example.com/neondb/auth";
const env = {
    ASSETS: { fetch: vi.fn() },
    HYPERDRIVE: { connectionString: "postgresql://example.invalid/story_nexus" },
    NEON_AUTH_BASE_URL: base,
    LOCAL_TEST_AUTH: "enabled",
};
const appCookie = "__Host-sn_session=opaque.signature%3D";
const neonCookie = "__Secure-neon-auth.session_token=opaque.signature%3D";
const challenge = "browser.challenge%3D";
const appChallenge = `__Host-sn_oauth_challenge=${challenge}`;
const neonChallenge = `__Secure-neon-auth.session_challenge=${challenge}`;
const legacyNeonChallenge = `__Secure-neon-auth.session_challange=${challenge}`;
const googleRoute = "/api/session/google";
const callback = googleRoute + "/callback";
const sessionRoute = base + "/get-session?disableCookieCache=true&disableRefresh=true";
const writer = { id: "neon-writer-id", name: "Alice" };

const call = (path: string, init?: RequestInit) => worker.fetch(new Request(origin + path, init), env);
const session = async () => Response.json({
    user: { ...writer, email: "alice@example.com" },
    session: { userId: writer.id, token: "private" },
});

afterEach(() => vi.unstubAllGlobals());

describe("Neon workspace sessions", () => {
    it("ignores local cookies and blocks cross-origin or originless mutations", async () => {
        const upstream = vi.fn();
        vi.stubGlobal("fetch", upstream);
        const headers = { Cookie: "sn_local_writer=Writer%20One" };
        const response = await call("/api/session", { headers });
        expect(await response.json()).toEqual({ mode: "neon", writer: null });
        expect((await call("/api/stories", { headers })).status).toBe(401);
        expect((await call(googleRoute, { method: "POST" })).status).toBe(403);
        expect((await call(googleRoute, { method: "POST", headers: { Origin: base } })).status).toBe(403);
        expect((await call("/api/session", { method: "POST", headers: { Origin: origin } })).status).toBe(405);
        expect((await worker.fetch(new Request("http://127.0.0.1/api/session"), env)).status).toBe(503);
        expect(upstream).not.toHaveBeenCalled();
        expect(Client).not.toHaveBeenCalled();
    });

    it("uses the verified Neon identity in queries and returns only the writer profile", async () => {
        const upstream = vi.fn().mockImplementation(session);
        vi.stubGlobal("fetch", upstream);
        const headers = { Cookie: `${appCookie}; sn_local_writer=Writer%20One; other=private` };
        const response = await call("/api/session", { headers });
        expect(response.headers.get("Cache-Control")).toBe("no-store");
        expect(await response.json()).toEqual({ mode: "neon", writer });
        expect((await call("/api/stories", { headers })).status).toBe(200);
        expect(upstream).toHaveBeenCalledTimes(2);
        expect(upstream.mock.calls[0][0]).toBe(sessionRoute);
        expect(upstream.mock.calls[0][1].headers.get("Cookie")).toBe(neonCookie);
        const client = vi.mocked(Client).mock.instances[0];
        expect(client.query).toHaveBeenCalledWith(expect.stringContaining("owner_id = $1"), [writer.id]);
    });

    it("rejects expired or malformed sessions and does not query Postgres", async () => {
        const upstream = vi.fn()
            .mockResolvedValueOnce(Response.json(null))
            .mockResolvedValueOnce(Response.json({ user: writer, session: { userId: "other" } }));
        vi.stubGlobal("fetch", upstream);
        const headers = { Cookie: appCookie };
        expect((await call("/api/stories", { headers })).status).toBe(401);
        expect((await call("/api/stories", { headers })).status).toBe(503);
        expect(Client).not.toHaveBeenCalled();
    });

    it.each([base + "/sign-in/social/init?token=mock", "https://accounts.google.com/o/oauth2/v2/auth?state=mock"])(
        "uses a first-party challenge for a Google handoff to %s",
        async (url) => {
            const upstream = vi.fn().mockResolvedValue(Response.json({ url }, {
                headers: { "Set-Cookie": `${neonChallenge}; Max-Age=600; Secure; HttpOnly; SameSite=None; Partitioned` },
            }));
            vi.stubGlobal("fetch", upstream);
            const response = await call(googleRoute, { method: "POST", headers: { Origin: origin } });
            expect(await response.json()).toEqual({ url });
            expect(response.headers.get("Set-Cookie")).toBe(
                `${appChallenge}; Max-Age=600; Path=/; Secure; HttpOnly; SameSite=Lax`,
            );
            expect(upstream.mock.calls[0][0]).toBe(base + "/sign-in/social");
            expect(upstream.mock.calls[0][1].redirect).toBe("manual");
            expect(upstream.mock.calls[0][1].headers.get("x-neon-auth-middleware")).toBe("true");
            expect(upstream.mock.calls[0][1].headers.get("Origin")).toBe(origin);
            expect(JSON.parse(upstream.mock.calls[0][1].body)).toEqual({
                provider: "google", callbackURL: origin + callback,
                errorCallbackURL: origin + "/?auth=google-failed", disableRedirect: true,
            });
        },
    );

    it("rejects an unexpected OAuth redirect", async () => {
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ url: "https://other.example.com/" }, {
            headers: { "Set-Cookie": neonChallenge },
        })));
        const response = await call(googleRoute, { method: "POST", headers: { Origin: origin } });
        expect(response.status).toBe(503);
        expect(response.headers.has("Set-Cookie")).toBe(false);
    });

    it("exchanges a callback verifier, cleans the redirect, and revokes the session on sign-out", async () => {
        const cookies = new Headers();
        cookies.append("Set-Cookie", "other=private; Path=/");
        cookies.append("Set-Cookie", `${neonCookie}; Domain=auth.example.com; HttpOnly; SameSite=None`);
        const upstream = vi.fn()
            .mockResolvedValueOnce(Response.json({ token: "private" }, { headers: cookies }))
            .mockResolvedValueOnce(Response.json({ success: true }));
        vi.stubGlobal("fetch", upstream);
        const login = await call(callback + "?neon_auth_session_verifier=verifier&redirect=https://unexpected.test", {
            headers: { Cookie: `${appChallenge}; other=private` },
        });
        expect(upstream.mock.calls[0][0]).toBe(base + "/get-session?neon_auth_session_verifier=verifier");
        expect(upstream.mock.calls[0][1].headers.get("Origin")).toBe(origin);
        expect(upstream.mock.calls[0][1].headers.get("Cookie")).toBe(`${neonChallenge}; ${legacyNeonChallenge}`);
        expect(login.status).toBe(303);
        expect(login.headers.get("Location")).toBe("/");
        expect(login.headers.get("Referrer-Policy")).toBe("no-referrer");
        expect(login.headers.getSetCookie()).toEqual([
            "__Host-sn_oauth_challenge=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Lax",
            `${appCookie}; Path=/; Secure; HttpOnly; SameSite=Strict`,
        ]);
        const logout = await call("/api/session", { method: "DELETE", headers: { Origin: origin, Cookie: appCookie } });
        expect(logout.status).toBe(200);
        expect(logout.headers.get("Set-Cookie")).toContain("__Host-sn_session=; Max-Age=0");
        expect(upstream.mock.calls[1][0]).toBe(base + "/sign-out");
        expect(upstream.mock.calls[1][1].headers.get("Cookie")).toBe(neonCookie);
    });

    it("leaves the browser signed out when the challenge or provider session is missing", async () => {
        const upstream = vi.fn().mockResolvedValue(Response.json(null));
        vi.stubGlobal("fetch", upstream);
        const path = callback + "?neon_auth_session_verifier=verifier";
        const missingChallenge = await call(path);
        expect(missingChallenge.headers.get("Location")).toBe("/?auth=google-failed");
        expect(upstream).not.toHaveBeenCalled();
        const missingSession = await call(path, {
            headers: { Cookie: appChallenge },
        });
        expect(missingSession.status).toBe(303);
        expect(missingSession.headers.get("Location")).toBe("/?auth=google-failed");
        expect(missingSession.headers.getSetCookie()).toHaveLength(1);
        expect(missingSession.headers.get("Set-Cookie")).toContain("__Host-sn_oauth_challenge=; Max-Age=0");
    });
});
