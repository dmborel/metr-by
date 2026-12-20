import { jsonResponse, timingSafeEquals, type WorkerEnv } from "./env.js";
import { verifyGoogleIdToken } from "./auth/google-oidc.js";
import {
  getAuthenticatedEmail,
  handleAuthCallback,
  handleAuthLogin,
  handleAuthLogout,
  isOAuthEnabled,
} from "./auth/microsoft.js";
import {
  handleGetAnalytics,
  handleGetListing,
  handleGetSnapshot,
  handleProxyImage,
} from "./routes/api.js";
import { handleGeocode } from "./routes/geocode.js";
import {
  handleGetInternalState,
  handlePostDailyDigest,
  handlePostDedupApply,
  handlePostInternalAnalytics,
  handlePostInternalIngest,
  handlePostRebuildSnapshots,
  handlePostWeeklyDigest,
} from "./routes/internal.js";
import { sendDailyDigest, sendWeeklyDigest } from "./notifications/daily-digest.js";
import {
  handleDeleteWatchlist,
  handleGetWatchlist,
  handlePostWatchlist,
} from "./routes/watchlist.js";

async function isAuthorizedInternal(request: Request, env: WorkerEnv): Promise<boolean> {
  const authHeader = request.headers.get("Authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) return false;
  const token = authHeader.slice("Bearer ".length).trim();
  if (!token) return false;

  if (env.INTERNAL_INGEST_TOKEN && (await timingSafeEquals(token, env.INTERNAL_INGEST_TOKEN))) {
    return true;
  }

  if (env.INTERNAL_OIDC_EMAIL && token.split(".").length === 3) {
    const expectedAudience = env.INTERNAL_OIDC_AUDIENCE ?? new URL(request.url).origin;
    return verifyGoogleIdToken(token, env.INTERNAL_OIDC_EMAIL, expectedAudience);
  }

  return false;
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
    if (pathname === "/internal/daily-digest" && request.method === "POST") {
      return handlePostDailyDigest(env);
    }
    if (pathname === "/internal/weekly-digest" && request.method === "POST") {
      return handlePostWeeklyDigest(env);
    }
    if (pathname === "/internal/analytics" && request.method === "POST") {
      return handlePostInternalAnalytics(request, env);
    }
    if (pathname === "/internal/dedup-apply" && request.method === "POST") {
      return handlePostDedupApply(request, env);
    }
    return jsonResponse({ error: "not_found" }, 404);
  }

  if (pathname === "/auth/login" && request.method === "GET") {
    return handleAuthLogin(request, env);
  }
  if (pathname === "/auth/callback" && request.method === "GET") {
    return handleAuthCallback(request, env);
  }
  if (pathname === "/auth/logout" && (request.method === "GET" || request.method === "POST")) {
    return handleAuthLogout(request);
  }

  // Gate all non-internal routes (API + Web SPA) behind Microsoft OIDC when MS_CLIENT_ID is configured
  if (isOAuthEnabled(env)) {
    const email = await getAuthenticatedEmail(request, env);
    if (!email) {
      if (pathname.startsWith("/api/")) {
        return jsonResponse({ error: "unauthorized" }, 401, { "Cache-Control": "no-store" });
      }
      const next = encodeURIComponent(`${pathname}${url.search}`);
      return new Response(null, {
        status: 302,
        headers: {
          Location: `/auth/login?next=${next}`,
          "Cache-Control": "no-store",
        },
      });
    }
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

  if (pathname === "/api/analytics" && request.method === "GET") {
    return handleGetAnalytics(request, env);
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
  async scheduled(controller: ScheduledController, env: WorkerEnv, ctx: ExecutionContext): Promise<void> {
    const task =
      controller.cron === "0 7 * * SUN" ? sendWeeklyDigest(env) : sendDailyDigest(env);
    ctx.waitUntil(
      task.catch((err) => {
        console.error(`[digest] scheduled run (${controller.cron}) failed:`, err);
      }),
    );
  },
};
