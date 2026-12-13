import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { handleRequest } from "../src/index.js";
import type { WorkerEnv } from "../src/env.js";

function makeOAuthEnv(extra: Partial<WorkerEnv> = {}): WorkerEnv {
  return {
    DB: {
      prepare() {
        return {
          bind() {
            return this;
          },
          async all() {
            return { success: true, results: [], meta: {} };
          },
          async first() {
            return null;
          },
          async run() {
            return { success: true, meta: { changes: 0 } };
          },
        };
      },
    } as unknown as D1Database,
    INTERNAL_INGEST_TOKEN: "ingest-secret",
    MS_CLIENT_ID: "ms-client-123",
    MS_CLIENT_SECRET: "ms-secret-456",
    MS_TENANT: "consumers",
    ALLOWED_EMAIL: "owner@example.com,second@example.com",
    AUTH_SESSION_SECRET: "super-secret-signing-key-32-bytes",
    ...extra,
  };
}

function makeFakeJwt(payload: Record<string, unknown>): string {
  const b64url = (obj: object) =>
    Buffer.from(JSON.stringify(obj), "utf8")
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/g, "");
  return `${b64url({ alg: "RS256", typ: "JWT" })}.${b64url(payload)}.fakesig`;
}

function extractCookieValue(setCookies: readonly string[], name: string): string | null {
  for (const header of setCookies) {
    const first = header.split(";")[0] ?? "";
    if (first.startsWith(`${name}=`)) {
      return first.slice(name.length + 1);
    }
  }
  return null;
}

describe("Microsoft OIDC Auth Gate", () => {
  it("redirects unauthenticated browser requests to /auth/login, returns 401 for /api/*, keeps /health & /internal/* working", async () => {
    const env = makeOAuthEnv();

    const health = await handleRequest(new Request("https://metr.example/health"), env);
    assert.equal(health.status, 200);

    const root = await handleRequest(new Request("https://metr.example/?rooms=2"), env);
    assert.equal(root.status, 302);
    assert.equal(root.headers.get("Location"), "/auth/login?next=%2F%3Frooms%3D2");

    const api = await handleRequest(new Request("https://metr.example/api/watchlist"), env);
    assert.equal(api.status, 401);

    const internal = await handleRequest(
      new Request("https://metr.example/internal/state", {
        headers: { Authorization: "Bearer ingest-secret" },
      }),
      env,
    );
    assert.equal(internal.status, 200);
  });

  it("completes full Microsoft OIDC login flow, sets signed session cookie, and rejects unauthorized email", async () => {
    const env = makeOAuthEnv();

    // 1. Start login
    const loginRes = await handleRequest(
      new Request("https://metr.example/auth/login?next=%2F%3Frooms%3D1"),
      env,
    );
    assert.equal(loginRes.status, 302);
    const msUrl = new URL(loginRes.headers.get("Location")!);
    assert.equal(msUrl.hostname, "login.microsoftonline.com");
    const state = msUrl.searchParams.get("state")!;
    const nonce = msUrl.searchParams.get("nonce")!;
    const stateCookie = extractCookieValue([loginRes.headers.get("Set-Cookie") ?? ""], "metr_oauth_state");
    assert.ok(stateCookie);

    const originalFetch = globalThis.fetch;
    try {
      // 2. Unauthorized email -> 403
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            id_token: makeFakeJwt({
              aud: "ms-client-123",
              nonce,
              email: "stranger@evil.com",
            }),
          }),
          { status: 200 },
        )) as typeof fetch;

      const deniedRes = await handleRequest(
        new Request(`https://metr.example/auth/callback?code=abc&state=${state}`, {
          headers: { Cookie: `metr_oauth_state=${stateCookie}` },
        }),
        env,
      );
      assert.equal(deniedRes.status, 403);

      // 3. Allowed email -> 302 + signed metr_session cookie
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            id_token: makeFakeJwt({
              aud: "ms-client-123",
              nonce,
              preferred_username: "Owner@Example.com",
            }),
          }),
          { status: 200 },
        )) as typeof fetch;

      const okRes = await handleRequest(
        new Request(`https://metr.example/auth/callback?code=abc&state=${state}`, {
          headers: { Cookie: `metr_oauth_state=${stateCookie}` },
        }),
        env,
      );
      assert.equal(okRes.status, 302);
      assert.equal(okRes.headers.get("Location"), "/?rooms=1");

      const setCookies = (okRes.headers as unknown as { getSetCookie(): string[] }).getSetCookie();
      const sessionVal = extractCookieValue(setCookies, "metr_session");
      assert.ok(sessionVal);

      // 4. Subsequent /api/watchlist with valid session cookie succeeds
      const authedApi = await handleRequest(
        new Request("https://metr.example/api/watchlist", {
          headers: { Cookie: `metr_session=${sessionVal}` },
        }),
        env,
      );
      assert.equal(authedApi.status, 200);

      // 5. Tampered cookie is rejected
      const tamperedApi = await handleRequest(
        new Request("https://metr.example/api/watchlist", {
          headers: { Cookie: `metr_session=${sessionVal}x` },
        }),
        env,
      );
      assert.equal(tamperedApi.status, 401);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
