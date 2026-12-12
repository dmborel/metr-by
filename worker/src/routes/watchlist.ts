import { CreateWatchlistRequestSchema } from "@metr-by/shared";
import { createWatchlistItem, deleteWatchlistItem, listWatchlist } from "../db/watchlist.js";
import { jsonResponse, timingSafeEquals, type WorkerEnv } from "../env.js";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

async function isAuthorizedWatchlistWrite(request: Request, env: WorkerEnv): Promise<boolean> {
  const expected = env.WATCHLIST_ADMIN_TOKEN?.trim();
  if (!expected) {
    // Local dev / unconfigured admin token: allow writes openly.
    return true;
  }
  const authHeader = request.headers.get("Authorization") ?? "";
  return timingSafeEquals(authHeader, `Bearer ${expected}`);
}

export async function handleGetWatchlist(env: WorkerEnv): Promise<Response> {
  const items = await listWatchlist(env.DB);
  return jsonResponse({ items }, 200, NO_STORE_HEADERS);
}

export async function handlePostWatchlist(
  request: Request,
  env: WorkerEnv,
): Promise<Response> {
  if (!(await isAuthorizedWatchlistWrite(request, env))) {
    return jsonResponse({ error: "unauthorized" }, 401, NO_STORE_HEADERS);
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return jsonResponse({ error: "invalid_json" }, 400, NO_STORE_HEADERS);
  }

  const parsed = CreateWatchlistRequestSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonResponse(
      {
        error: "validation_failed",
        issues: parsed.error.issues.slice(0, 10),
      },
      400,
      NO_STORE_HEADERS,
    );
  }

  const res = await createWatchlistItem(env.DB, parsed.data);
  if ("error" in res) {
    return jsonResponse({ error: res.error }, 400, NO_STORE_HEADERS);
  }

  return jsonResponse(res, res.created ? 201 : 200, NO_STORE_HEADERS);
}

export async function handleDeleteWatchlist(
  id: string,
  request: Request,
  env: WorkerEnv,
): Promise<Response> {
  if (!(await isAuthorizedWatchlistWrite(request, env))) {
    return jsonResponse({ error: "unauthorized" }, 401, NO_STORE_HEADERS);
  }

  const trimmedId = id.trim();
  if (!trimmedId) {
    return jsonResponse({ error: "not_found" }, 404, NO_STORE_HEADERS);
  }

  const deleted = await deleteWatchlistItem(env.DB, trimmedId);
  if (!deleted) {
    return jsonResponse({ error: "not_found" }, 404, NO_STORE_HEADERS);
  }

  return jsonResponse({ deleted: true, id: trimmedId }, 200, NO_STORE_HEADERS);
}
