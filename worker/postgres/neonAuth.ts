import type { WorkspaceWriter } from "../../src/features/postgres/types";
import { ApiError, json } from "./http";

const appCookie = "__Host-sn_session";
const neonCookie = "__Secure-neon-auth.session_token";
const cookieAttributes = "Path=/; Secure; HttpOnly; SameSite=Strict";
const challengeCookie = "__Host-sn_oauth_challenge";
const neonChallenge = "__Secure-neon-auth.session_challenge";
const legacyNeonChallenge = "__Secure-neon-auth.session_challange";
const challengeAttributes = "Path=/; Secure; HttpOnly; SameSite=Lax";
const verifierParameter = "neon_auth_session_verifier";
export const googleCallbackPath = "/api/session/google/callback";
const cookieValue = /^[\x21\x23-\x2B\x2D-\x3A\x3C-\x5B\x5D-\x7E]+$/;

function sessionToken(cookie: string | null, name: string) {
    const prefix = `${name}=`;
    const token = cookie?.split(";").map((part) => part.trim())
        .find((part) => part.startsWith(prefix))?.slice(prefix.length);
    return token && cookieValue.test(token) ? token : undefined;
}

function unavailable() {
    return new ApiError(503, "Sign-in is temporarily unavailable. Try again.");
}

function responseToken(response: Response, name: string) {
    const headers = response.headers as Headers & { getAll?(name: string): string[] };
    const cookies = headers.getAll?.("Set-Cookie") ?? headers.getSetCookie();
    return cookies.map((cookie) => {
        const pair = cookie.split(";", 1)[0];
        return sessionToken(pair, name);
    }).find(Boolean);
}

type AuthRoute = "/get-session" | "/sign-in/social" | "/sign-out";

async function askNeon(baseUrl: string, route: AuthRoute, origin: string, options?: {
    cookie?: string;
    body?: object;
    verifier?: string;
}) {
    const url = new URL(`${baseUrl.replace(/\/$/, "")}${route}`);
    const headers = new Headers({
        Accept: "application/json", Origin: origin, "x-neon-auth-middleware": "true",
    });
    if (options?.cookie) headers.set("Cookie", options.cookie);
    if (route === "/get-session") {
        if (options?.verifier) {
            url.searchParams.set(verifierParameter, options.verifier);
        } else {
            url.searchParams.set("disableCookieCache", "true");
            url.searchParams.set("disableRefresh", "true");
        }
    } else {
        headers.set("Content-Type", "application/json");
    }
    return fetch(url.toString(), {
        method: route === "/get-session" ? "GET" : "POST",
        headers,
        body: route === "/get-session" ? undefined : JSON.stringify(options?.body ?? {}),
        redirect: "manual",
        signal: AbortSignal.timeout(10_000),
    }).catch(() => { throw unavailable(); });
}

async function getWriter(baseUrl: string, origin: string, token: string): Promise<WorkspaceWriter | null> {
    const response = await askNeon(baseUrl, "/get-session", origin, { cookie: `${neonCookie}=${token}` });
    if (response.status === 401) return null;
    if (!response.ok) throw unavailable();
    const data = await response.json().catch(() => { throw unavailable(); });
    if (data === null) return null;
    const { user, session } = data;
    if (typeof user?.id !== "string" || !user.id || session?.userId !== user.id) throw unavailable();
    const name = typeof user.name === "string" && user.name.trim() ? user.name : user.email;
    if (typeof name !== "string" || !name.trim()) throw unavailable();
    return { id: user.id, name };
}

export function getNeonWriter(request: Request, baseUrl: string, origin: string) {
    const token = sessionToken(request.headers.get("Cookie"), appCookie);
    return token ? getWriter(baseUrl, origin, token) : Promise.resolve(null);
}

export async function handleNeonSession(request: Request, baseUrl: string, origin: string) {
    if (request.method === "GET") {
        return json({ mode: "neon", writer: await getNeonWriter(request, baseUrl, origin) });
    }

    if (request.method === "DELETE") {
        const token = sessionToken(request.headers.get("Cookie"), appCookie);
        if (token) {
            const response = await askNeon(baseUrl, "/sign-out", origin, { cookie: `${neonCookie}=${token}` });
            if (!response.ok && response.status !== 401) throw unavailable();
            await response.body?.cancel();
        }
        return json({}, 200, { "Set-Cookie": `${appCookie}=; Max-Age=0; ${cookieAttributes}` });
    }
    throw new ApiError(405, "Method not allowed.");
}

function isGoogleRedirect(target: URL, authBaseUrl: string) {
    const auth = new URL(authBaseUrl);
    return !target.username && !target.password &&
        ((target.origin === "https://accounts.google.com" && target.pathname.startsWith("/o/oauth2/")) ||
        (target.origin === auth.origin &&
            target.pathname === `${auth.pathname.replace(/\/$/, "")}/sign-in/social/init`));
}

export async function startGoogleSignIn(baseUrl: string, origin: string) {
    const response = await askNeon(baseUrl, "/sign-in/social", origin, {
        body: {
            provider: "google",
            callbackURL: `${origin}${googleCallbackPath}`,
            errorCallbackURL: `${origin}/?auth=google-failed`,
            disableRedirect: true,
        },
    });
    if (response.status === 429) throw new ApiError(429, "Too many attempts. Try again in a few minutes.");
    if (!response.ok) throw unavailable();
    const data = await response.json().catch(() => null);
    const redirect = typeof data?.url === "string" ? URL.parse(data.url) : null;
    const challenge = responseToken(response, neonChallenge) ?? responseToken(response, legacyNeonChallenge);
    if (!redirect || !isGoogleRedirect(redirect, baseUrl) || !challenge) throw unavailable();

    return json({ url: redirect.href }, 200, {
        "Set-Cookie": `${challengeCookie}=${challenge}; Max-Age=600; ${challengeAttributes}`,
    });
}

export async function finishGoogleSignIn(request: Request, baseUrl: string, url: URL) {
    const cookies = request.headers.get("Cookie");
    const challenge = sessionToken(cookies, challengeCookie);
    const [verifier, repeatedVerifier] = url.searchParams.getAll(verifierParameter);
    let token: string | undefined;
    if (challenge && verifier && !repeatedVerifier && verifier.length <= 2048) {
        // Neon accepts the verifier only with the challenge cookie from OAuth initiation.
        const cookie = `${neonChallenge}=${challenge}; ${legacyNeonChallenge}=${challenge}`;
        const response = await askNeon(baseUrl, "/get-session", url.origin, { cookie, verifier }).catch(() => null);
        if (response?.ok) token = responseToken(response, neonCookie);
        await response?.body?.cancel();
    }

    const headers = new Headers({
        Location: token ? "/" : "/?auth=google-failed",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "Set-Cookie": `${challengeCookie}=; Max-Age=0; ${challengeAttributes}`,
    });
    if (token) headers.append("Set-Cookie", `${appCookie}=${token}; ${cookieAttributes}`);
    return new Response(null, { status: 303, headers });
}
