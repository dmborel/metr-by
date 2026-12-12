import type {
  CreateWatchlistRequest,
  CreateWatchlistResponse,
  DeleteWatchlistResponse,
  WatchlistItem,
  WatchlistListResponse,
} from "@metr-by/shared";

const TOKEN_STORAGE_KEY = "metr_watchlist_token";

export class WatchlistUnauthorizedError extends Error {
  constructor() {
    super("unauthorized");
    this.name = "WatchlistUnauthorizedError";
  }
}

export function getStoredWatchlistToken(): string | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredWatchlistToken(token: string | null): void {
  try {
    if (typeof localStorage === "undefined") return;
    if (token) {
      localStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors in restricted contexts
  }
}

export async function fetchWatchlist(fetcher: typeof fetch = fetch): Promise<WatchlistItem[]> {
  const res = await fetcher("/api/watchlist", { cache: "no-store" });
  if (!res.ok) {
    throw new Error(`Watchlist load failed: HTTP ${res.status}`);
  }
  const data = (await res.json()) as WatchlistListResponse;
  return Array.isArray(data.items) ? data.items : [];
}

export async function createWatchlistItem(
  input: CreateWatchlistRequest,
  token?: string | null,
  fetcher: typeof fetch = fetch,
): Promise<CreateWatchlistResponse> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetcher("/api/watchlist", {
    method: "POST",
    headers,
    body: JSON.stringify(input),
  });
  if (res.status === 401) {
    throw new WatchlistUnauthorizedError();
  }
  if (!res.ok) {
    throw new Error(`Watchlist create failed: HTTP ${res.status}`);
  }
  return (await res.json()) as CreateWatchlistResponse;
}

export async function deleteWatchlistItem(
  id: string,
  token?: string | null,
  fetcher: typeof fetch = fetch,
): Promise<DeleteWatchlistResponse> {
  const headers: Record<string, string> = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetcher(`/api/watchlist/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers,
  });
  if (res.status === 401) {
    throw new WatchlistUnauthorizedError();
  }
  if (!res.ok) {
    throw new Error(`Watchlist delete failed: HTTP ${res.status}`);
  }
  return (await res.json()) as DeleteWatchlistResponse;
}
