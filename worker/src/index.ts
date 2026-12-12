import { jsonResponse, type WorkerEnv } from "./env.js";
import { handleGetListing, handleGetSnapshot } from "./routes/api.js";
import { handleGeocode } from "./routes/geocode.js";
import { handleGetInternalState, handlePostInternalIngest } from "./routes/internal.js";

async function timingSafeEquals(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(a)),
    crypto.subtle.digest("SHA-256", enc.encode(b)),
  ]);
  const bytesA = new Uint8Array(hashA);
  const bytesB = new Uint8Array(hashB);
  let diff = 0;
  for (let i = 0; i < bytesA.length; i++) {
    diff |= bytesA[i]! ^ bytesB[i]!;
  }
  return diff === 0;
}

async function isAuthorizedInternal(request: Request, env: WorkerEnv): Promise<boolean> {
  const expected = env.INTERNAL_INGEST_TOKEN;
  if (!expected) return false;
  const authHeader = request.headers.get("Authorization") ?? "";
  return timingSafeEquals(authHeader, `Bearer ${expected}`);
}

export async function handleRequest(request: Request, env: WorkerEnv): Promise<Response> {
  const url = new URL(request.url);
  const { pathname } = url;

  if (pathname === "/health" && request.method === "GET") {
    return jsonResponse({ ok: true, service: "metr-by-worker" });
  }

  if (pathname.startsWith("/internal/")) {
    if (!(await isAuthorizedInternal(request, env))) {
      return jsonResponse({ error: "unauthorized" }, 401);
    }
    if (pathname === "/internal/state" && request.method === "GET") {
      return handleGetInternalState(env);
    }
    if (pathname === "/internal/ingest" && request.method === "POST") {
      return handlePostInternalIngest(request, env);
    }
    return jsonResponse({ error: "not_found" }, 404);
  }

  if (pathname.startsWith("/api/snapshot/") && request.method === "GET") {
    const key = decodeURIComponent(pathname.slice("/api/snapshot/".length));
    return handleGetSnapshot(key, env);
  }

  if (pathname.startsWith("/api/listing/") && request.method === "GET") {
    const adId = decodeURIComponent(pathname.slice("/api/listing/".length));
    return handleGetListing(adId, env);
  }

  if (pathname === "/api/geocode" && request.method === "GET") {
    const q = url.searchParams.get("q") ?? "";
    return handleGeocode(q);
  }

  if (env.ASSETS && (request.method === "GET" || request.method === "HEAD")) {
    return env.ASSETS.fetch(request);
  }

  return jsonResponse({ error: "not_found" }, 404);
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    return handleRequest(request, env);
  },
};
