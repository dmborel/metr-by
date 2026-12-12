import { useEffect, useState } from "react";
import type {
  CreateWatchlistRequest,
  GeocodeSuggestion,
  WatchlistItem,
} from "@metr-by/shared";
import {
  Drawer,
  DrawerBackdrop,
  DrawerClose,
  DrawerContent,
  DrawerTitle,
} from "@ui-sdk/react/drawer";
import { fetchGeocodeSuggestions } from "../api/client.js";

interface WatchlistDrawerProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly items: readonly WatchlistItem[];
  readonly busy: boolean;
  readonly error: string | null;
  readonly onAdd: (input: CreateWatchlistRequest) => Promise<boolean>;
  readonly onRemove: (id: string) => Promise<void>;
  readonly fetcher?: typeof fetch;
}

export function WatchlistDrawer({
  open,
  onOpenChange,
  items,
  busy,
  error,
  onAdd,
  onRemove,
  fetcher,
}: WatchlistDrawerProps) {
  const [query, setQuery] = useState("");
  const [suggestions, setSuggestions] = useState<readonly GeocodeSuggestion[]>([]);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (trimmed.length < 3) {
      setSuggestions([]);
      setSearching(false);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => {
      setSearching(true);
      fetchGeocodeSuggestions(trimmed, controller.signal, fetcher)
        .then((res) => {
          if (!controller.signal.aborted) {
            setSuggestions(res.suggestions);
            setSearching(false);
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setSuggestions([]);
            setSearching(false);
          }
        });
    }, 250);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, query, fetcher]);

  const handleSelectSuggestion = async (s: GeocodeSuggestion) => {
    const ok = await onAdd({
      label: s.label,
      lat: s.lat,
      lon: s.lon,
    });
    if (ok) {
      setQuery("");
      setSuggestions([]);
    }
  };

  const handleAddRaw = async () => {
    const trimmed = query.trim();
    if (!trimmed) return;
    const ok = await onAdd({ label: trimmed });
    if (ok) {
      setQuery("");
      setSuggestions([]);
    }
  };

  return (
    <Drawer driver="pointer" open={open} onOpenChange={onOpenChange}>
      <DrawerBackdrop />
      <DrawerContent>
        <div className="sheet-grip" aria-hidden="true" />
        <div className="sheet-header">
          <DrawerTitle className="sheet-title">
            Отслеживаемые адреса{items.length > 0 ? ` (${items.length})` : ""}
          </DrawerTitle>
          <DrawerClose className="icon-close-btn" aria-label="Закрыть отслеживаемые">
            <svg
              width="16"
              height="16"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M4 4l8 8M12 4l-8 8" />
            </svg>
          </DrawerClose>
        </div>

        <div className="sheet-body">
          <p className="text-muted" style={{ margin: 0, fontSize: 12 }}>
            Уведомления в Telegram приходят при появлении новых объявлений и любых изменениях цены
            по этим адресам (Kufar и Realt.by).
          </p>

          <div className="watchlist-search">
            <div className="watchlist-input-row">
              <input
                type="text"
                className="watchlist-input"
                placeholder="Например: ул. Игоря Лученка, 22"
                aria-label="Добавить адрес в отслеживаемые"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void handleAddRaw();
                  }
                }}
              />
              <button
                type="button"
                className="watchlist-add-btn"
                disabled={busy || query.trim().length < 2}
                onClick={() => void handleAddRaw()}
              >
                Добавить
              </button>
            </div>

            {searching && (
              <div className="text-muted" style={{ fontSize: 12, marginTop: 6 }}>
                Поиск адреса в Минске…
              </div>
            )}

            {suggestions.length > 0 && (
              <ul className="watchlist-suggestions" role="listbox" aria-label="Подсказки адресов">
                {suggestions.map((s) => (
                  <li key={`${s.label}-${s.lat}-${s.lon}`}>
                    <button
                      type="button"
                      className="watchlist-suggestion-btn"
                      disabled={busy}
                      onClick={() => void handleSelectSuggestion(s)}
                    >
                      <span>{s.label}</span>
                      {s.sublabel && <span className="text-muted">{s.sublabel}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {error && <div className="watchlist-error">{error}</div>}

          {items.length === 0 ? (
            <div className="empty-state" style={{ padding: "20px 8px" }}>
              Пока нет отслеживаемых адресов. Добавьте адрес выше или нажмите «Следить за домом» в
              карточке квартиры.
            </div>
          ) : (
            <ul className="watchlist-list" aria-label="Список отслеживаемых адресов">
              {items.map((item) => (
                <li key={item.id} className="watchlist-item">
                  <div className="watchlist-item-info">
                    <div className="watchlist-item-label">{item.label}</div>
                    <div className="watchlist-item-meta text-muted">
                      {item.house_norm ? `дом ${item.house_norm}` : "вся улица"}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="watchlist-remove-btn"
                    aria-label={`Удалить ${item.label}`}
                    disabled={busy}
                    onClick={() => void onRemove(item.id)}
                  >
                    Удалить
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </DrawerContent>
    </Drawer>
  );
}
