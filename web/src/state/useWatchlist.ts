import { useCallback, useEffect, useState } from "react";
import type { CreateWatchlistRequest, WatchlistItem } from "@metr-by/shared";
import {
  createWatchlistItem,
  deleteWatchlistItem,
  fetchWatchlist,
  getStoredWatchlistToken,
  setStoredWatchlistToken,
  WatchlistUnauthorizedError,
} from "../api/watchlist.js";

export interface UseWatchlistResult {
  readonly items: readonly WatchlistItem[];
  readonly busy: boolean;
  readonly error: string | null;
  readonly clearError: () => void;
  readonly addWatch: (input: CreateWatchlistRequest) => Promise<boolean>;
  readonly removeWatch: (id: string) => Promise<void>;
}

export function useWatchlist(fetcher?: typeof fetch): UseWatchlistResult {
  const [items, setItems] = useState<readonly WatchlistItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchWatchlist(fetcher)
      .then((loaded) => {
        if (!cancelled) setItems(loaded);
      })
      .catch(() => {
        // Watchlist is optional; ignore initial load errors silently.
      });
    return () => {
      cancelled = true;
    };
  }, [fetcher]);

  const runMutation = useCallback(
    async <T,>(action: (token: string | null) => Promise<T>): Promise<T | null> => {
      setBusy(true);
      setError(null);
      try {
        const stored = getStoredWatchlistToken();
        try {
          return await action(stored);
        } catch (err) {
          if (err instanceof WatchlistUnauthorizedError && typeof window !== "undefined") {
            const entered = window.prompt(
              "Введите токен доступа для изменения отслеживаемых адресов:",
            );
            if (!entered?.trim()) {
              setError("Требуется токен доступа.");
              return null;
            }
            const cleanToken = entered.trim();
            setStoredWatchlistToken(cleanToken);
            try {
              return await action(cleanToken);
            } catch (retryErr) {
              if (retryErr instanceof WatchlistUnauthorizedError) {
                setStoredWatchlistToken(null);
                setError("Неверный токен доступа.");
                return null;
              }
              throw retryErr;
            }
          }
          throw err;
        }
      } catch {
        setError("Не удалось обновить отслеживаемые адреса.");
        return null;
      } finally {
        setBusy(false);
      }
    },
    [],
  );

  const addWatch = useCallback(
    async (input: CreateWatchlistRequest): Promise<boolean> => {
      const res = await runMutation((token) => createWatchlistItem(input, token, fetcher));
      if (!res) return false;
      setItems((prev) =>
        prev.some((item) => item.id === res.item.id) ? prev : [res.item, ...prev],
      );
      return true;
    },
    [fetcher, runMutation],
  );

  const removeWatch = useCallback(
    async (id: string): Promise<void> => {
      const res = await runMutation((token) => deleteWatchlistItem(id, token, fetcher));
      if (!res) return;
      setItems((prev) => prev.filter((item) => item.id !== id));
    },
    [fetcher, runMutation],
  );

  const clearError = useCallback(() => setError(null), []);

  return { items, busy, error, clearError, addWatch, removeWatch };
}
