import { jsonResponse, timingSafeEquals, type WorkerEnv } from "./env.js";
import { handleGetListing, handleGetSnapshot, handleProxyImage } from "./routes/api.js";
import { handleGeocode } from "./routes/geocode.js";
import {
  handleGetInternalState,
  handlePostInternalIngest,
  handlePostRebuildSnapshots,
} from "./routes/internal.js";
import {
  handleDeleteWatchlist,
  handleGetWatchlist,
  handlePostWatchlist,
} from "./routes/watchlist.js";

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
    if (pathname === "/internal/rebuild-snapshots" && request.method === "POST") {
      return handlePostRebuildSnapshots(env);
    }
    return jsonResponse({ error: "not_found" }, 404);
  }

  if (pathname === "/api/watchlist") {
    if (request.method === "GET") {
      return handleGetWatchlist(env);
    }
    if (request.method === "POST") {
      return handlePostWatchlist(request, env);
    }
    return jsonResponse({ error: "method_not_allowed" }, 405);
  }

  if (pathname.startsWith("/api/watchlist/") && request.method === "DELETE") {
    const id = decodeURIComponent(pathname.slice("/api/watchlist/".length));
    return handleDeleteWatchlist(id, request, env);
  }

  if (pathname.startsWith("/api/snapshot/") && request.method === "GET") {
    const key = decodeURIComponent(pathname.slice("/api/snapshot/".length));
    return handleGetSnapshot(key, env, request);
  }

  if (pathname.startsWith("/api/listing/") && request.method === "GET") {
    const adId = decodeURIComponent(pathname.slice("/api/listing/".length));
    return handleGetListing(adId, env);
  }

  if (pathname === "/api/geocode" && request.method === "GET") {
    const q = url.searchParams.get("q") ?? "";
    return handleGeocode(q);
  }

  if (pathname === "/api/img" && request.method === "GET") {
    const u = url.searchParams.get("u") ?? "";
    return handleProxyImage(u);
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
