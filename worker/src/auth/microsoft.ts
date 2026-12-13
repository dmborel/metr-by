import { jsonResponse, timingSafeEquals, type WorkerEnv } from "../env.js";

const SESSION_COOKIE = "metr_session";
const STATE_COOKIE = "metr_oauth_state";
const STATE_TTL_SECONDS = 600; // 10 minutes
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 14; // 14 days

interface PendingStatePayload {
  readonly state: string;
  readonly nonce: string;
  readonly returnTo: string;
  readonly exp: number;
}

interface SessionPayload {
  readonly email: string;
  readonly exp: number;
}

function randomHex(byteLength = 24): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function base64UrlEncodeBytes(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlEncodeText(text: string): string {
  return base64UrlEncodeBytes(new TextEncoder().encode(text));
}

function base64UrlDecodeText(b64url: string): string | null {
  try {
    const normalized = b64url.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

async function hmacSha256Base64Url(data: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data));
  return base64UrlEncodeBytes(new Uint8Array(sig));
}

export async function signCookiePayload(payload: object, secret: string): Promise<string> {
  const encoded = base64UrlEncodeText(JSON.stringify(payload));
  const sig = await hmacSha256Base64Url(encoded, secret);
  return `${encoded}.${sig}`;
}

export async function verifyCookiePayload<T extends { exp: number }>(
  token: string,
  secret: string,
): Promise<T | null> {
  const dot = token.indexOf(".");
  if (dot <= 0 || dot === token.length - 1) return null;
  const encoded = token.slice(0, dot);
  const providedSig = token.slice(dot + 1);
  const expectedSig = await hmacSha256Base64Url(encoded, secret);
  if (!(await timingSafeEquals(providedSig, expectedSig))) {
    return null;
  }
  const raw = base64UrlDecodeText(encoded);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as T;
    if (typeof parsed.exp !== "number" || parsed.exp <= Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function parseCookies(request: Request): Record<string, string> {
  const header = request.headers.get("Cookie") ?? "";
  const out: Record<string, string> = {};
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const name = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (name) out[name] = val;
  }
  return out;
}

function serializeCookie(
  name: string,
  value: string,
  maxAge: number,
  isHttps: boolean,
): string {
  const parts = [
    `${name}=${value}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAge}`,
  ];
  if (isHttps) parts.push("Secure");
  return parts.join("; ");
}

function safeReturnTo(raw: string | null): string {
  if (!raw) return "/";
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/auth/")) {
    return "/";
  }
  return raw;
}

function msTenant(env: WorkerEnv): string {
  return (env.MS_TENANT || "consumers").trim();
}

function allowedEmails(env: WorkerEnv): string[] {
  return (env.ALLOWED_EMAIL || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

function decodeJwtPayload(jwt: string): Record<string, unknown> | null {
  const parts = jwt.split(".");
  if (parts.length < 2) return null;
  const raw = base64UrlDecodeText(parts[1]!);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function isOAuthEnabled(env: WorkerEnv): boolean {
  return Boolean(env.MS_CLIENT_ID?.trim());
}

function hasCompleteOAuthConfig(env: WorkerEnv): boolean {
  return Boolean(
    env.MS_CLIENT_ID?.trim() &&
      env.MS_CLIENT_SECRET?.trim() &&
      env.AUTH_SESSION_SECRET?.trim() &&
      allowedEmails(env).length > 0,
  );
}

export async function getAuthenticatedEmail(
  request: Request,
  env: WorkerEnv,
): Promise<string | null> {
  if (!hasCompleteOAuthConfig(env)) return null;
  const cookies = parseCookies(request);
  const rawSession = cookies[SESSION_COOKIE];
  if (!rawSession) return null;
  const session = await verifyCookiePayload<SessionPayload>(rawSession, env.AUTH_SESSION_SECRET!);
  if (!session || typeof session.email !== "string") return null;
  const email = session.email.trim().toLowerCase();
  return allowedEmails(env).includes(email) ? email : null;
}

export async function handleAuthLogin(request: Request, env: WorkerEnv): Promise<Response> {
  if (!hasCompleteOAuthConfig(env)) {
    return jsonResponse({ error: "oauth_not_configured" }, 500, { "Cache-Control": "no-store" });
  }

  const url = new URL(request.url);
  const isHttps = url.protocol === "https:";
  const returnTo = safeReturnTo(url.searchParams.get("next"));
  const state = randomHex(24);
  const nonce = randomHex(16);

  const pending: PendingStatePayload = {
    state,
    nonce,
    returnTo,
    exp: Math.floor(Date.now() / 1000) + STATE_TTL_SECONDS,
  };
  const signedState = await signCookiePayload(pending, env.AUTH_SESSION_SECRET!);

  const callbackUrl = `${url.origin}/auth/callback`;
  const msAuthUrl = new URL(
    `https://login.microsoftonline.com/${encodeURIComponent(msTenant(env))}/oauth2/v2.0/authorize`,
  );
  msAuthUrl.searchParams.set("client_id", env.MS_CLIENT_ID!.trim());
  msAuthUrl.searchParams.set("response_type", "code");
  msAuthUrl.searchParams.set("redirect_uri", callbackUrl);
  msAuthUrl.searchParams.set("response_mode", "query");
  msAuthUrl.searchParams.set("scope", "openid email profile");
  msAuthUrl.searchParams.set("state", state);
  msAuthUrl.searchParams.set("nonce", nonce);
  msAuthUrl.searchParams.set("prompt", "select_account");

  return new Response(null, {
    status: 302,
    headers: {
      Location: msAuthUrl.toString(),
      "Cache-Control": "no-store",
      "Set-Cookie": serializeCookie(STATE_COOKIE, signedState, STATE_TTL_SECONDS, isHttps),
    },
  });
}

export async function handleAuthCallback(request: Request, env: WorkerEnv): Promise<Response> {
  if (!hasCompleteOAuthConfig(env)) {
    return jsonResponse({ error: "oauth_not_configured" }, 500, { "Cache-Control": "no-store" });
  }

  const url = new URL(request.url);
  const isHttps = url.protocol === "https:";
  const error = url.searchParams.get("error");
  if (error) {
    console.error("[auth] Microsoft OAuth error:", error, url.searchParams.get("error_description"));
    return new Response("Microsoft sign-in was cancelled or failed.", {
      status: 401,
      headers: { "Cache-Control": "no-store" },
    });
  }

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (!code || !state) {
    return new Response("Missing code or state.", {
      status: 400,
      headers: { "Cache-Control": "no-store" },
    });
  }

  const cookies = parseCookies(request);
  const rawStateCookie = cookies[STATE_COOKIE];
  if (!rawStateCookie) {
    return new Response("Missing OAuth state cookie.", {
      status: 400,
      headers: { "Cache-Control": "no-store" },
    });
  }

  const pending = await verifyCookiePayload<PendingStatePayload>(
    rawStateCookie,
    env.AUTH_SESSION_SECRET!,
  );
  if (!pending || !(await timingSafeEquals(state, pending.state))) {
    return new Response("Invalid or expired OAuth state.", {
      status: 400,
      headers: { "Cache-Control": "no-store" },
    });
  }

  const callbackUrl = `${url.origin}/auth/callback`;
  const tokenUrl = `https://login.microsoftonline.com/${encodeURIComponent(msTenant(env))}/oauth2/v2.0/token`;
  const tokenResp = await fetch(tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.MS_CLIENT_ID!.trim(),
      client_secret: env.MS_CLIENT_SECRET!.trim(),
      grant_type: "authorization_code",
      code,
      redirect_uri: callbackUrl,
      scope: "openid email profile",
    }),
  });

  if (!tokenResp.ok) {
    const errText = await tokenResp.text().catch(() => "");
    console.error("[auth] Microsoft token exchange failed:", tokenResp.status, errText.slice(0, 300));
    return new Response("Upstream authentication failed.", {
      status: 502,
      headers: { "Cache-Control": "no-store" },
    });
  }

  const tokenData = (await tokenResp.json()) as {
    access_token?: string;
    id_token?: string;
  };

  let signedInEmail = "";
  if (tokenData.id_token) {
    const claims = decodeJwtPayload(tokenData.id_token);
    if (!claims) {
      return new Response("Invalid identity token from Microsoft.", {
        status: 502,
        headers: { "Cache-Control": "no-store" },
      });
    }
    if (claims.aud !== env.MS_CLIENT_ID!.trim()) {
      return new Response("Identity token audience mismatch.", {
        status: 403,
        headers: { "Cache-Control": "no-store" },
      });
    }
    if (claims.nonce !== pending.nonce) {
      return new Response("Identity token nonce mismatch.", {
        status: 403,
        headers: { "Cache-Control": "no-store" },
      });
    }
    const rawEmail =
      (typeof claims.email === "string" && claims.email) ||
      (typeof claims.preferred_username === "string" && claims.preferred_username) ||
      (typeof claims.upn === "string" && claims.upn) ||
      "";
    signedInEmail = rawEmail.trim().toLowerCase();
  }

  if (!signedInEmail && tokenData.access_token) {
    const userInfoResp = await fetch("https://graph.microsoft.com/oidc/userinfo", {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    if (userInfoResp.ok) {
      const profile = (await userInfoResp.json()) as {
        email?: string;
        preferred_username?: string;
      };
      signedInEmail = (profile.email || profile.preferred_username || "").trim().toLowerCase();
    }
  }

  if (!signedInEmail || !allowedEmails(env).includes(signedInEmail)) {
    return new Response("Access denied: this Microsoft account is not authorized.", {
      status: 403,
      headers: { "Cache-Control": "no-store" },
    });
  }

  const session: SessionPayload = {
    email: signedInEmail,
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
  };
  const signedSession = await signCookiePayload(session, env.AUTH_SESSION_SECRET!);

  const headers = new Headers({
    Location: safeReturnTo(pending.returnTo),
    "Cache-Control": "no-store",
  });
  headers.append("Set-Cookie", serializeCookie(SESSION_COOKIE, signedSession, SESSION_TTL_SECONDS, isHttps));
  headers.append("Set-Cookie", serializeCookie(STATE_COOKIE, "", 0, isHttps));

  return new Response(null, { status: 302, headers });
}

export function handleAuthLogout(request: Request): Response {
  const url = new URL(request.url);
  const isHttps = url.protocol === "https:";
  const headers = new Headers({
    Location: "/auth/login",
    "Cache-Control": "no-store",
  });
  headers.append("Set-Cookie", serializeCookie(SESSION_COOKIE, "", 0, isHttps));
  headers.append("Set-Cookie", serializeCookie(STATE_COOKIE, "", 0, isHttps));
  return new Response(null, { status: 302, headers });
}
