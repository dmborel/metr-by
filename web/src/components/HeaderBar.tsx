import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from "@ui-sdk/react/segmented-control";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@ui-sdk/react/select";
import type { SnapshotRow } from "@metr-by/shared";
import type {
  ActiveFilterTag,
  FilterState,
  MarketFilter,
  RoomsFilter,
  SortKey,
} from "../state/filters.js";
import { SearchBar } from "./SearchBar.js";

export type AppViewMode = "list" | "trends";

interface HeaderBarProps {
  readonly view?: AppViewMode;
  readonly onViewChange?: (next: AppViewMode) => void;
  readonly totalActive: number;
  readonly allRows: readonly SnapshotRow[];
  readonly filters: FilterState;
  readonly activeTags: readonly ActiveFilterTag[];
  readonly onChange: (next: FilterState) => void;
  readonly onOpenFilters: () => void;
  readonly onOpenWatchlist?: () => void;
  readonly watchlistCount?: number;
  readonly onOpenAdId: (adId: string) => void;
  readonly fetcher?: typeof fetch;
}

const SORT_OPTIONS: readonly { value: SortKey; label: string }[] = [
  { value: "score", label: "По выгоде" },
  { value: "discount", label: "Скидка %" },
  { value: "drop", label: "Снижение %" },
  { value: "price", label: "Дешевле" },
  { value: "dom", label: "Дольше CDOM" },
];

export function HeaderBar({
  view = "list",
  onViewChange,
  totalActive,
  allRows,
  filters,
  activeTags,
  onChange,
  onOpenFilters,
  onOpenWatchlist,
  watchlistCount = 0,
  onOpenAdId,
  fetcher,
}: HeaderBarProps) {
  const sortOptions = filters.geo
    ? [{ value: "distance" as const, label: "Ближе" }, ...SORT_OPTIONS]
    : SORT_OPTIONS;
  return (
    <header className="topbar">
      <div className="topbar-row">
        <div className="brand">
          <span className="brand-name">metr.by</span>
          <span className="brand-meta num">
            Минск · {totalActive.toLocaleString("ru-RU")}
          </span>
        </div>

        <div className="topbar-actions">
          {onViewChange && (
            <SegmentedControl
              aria-label="Раздел"
              value={view}
              onValueChange={(val) => {
                if (val === "list" || val === "trends") onViewChange(val);
              }}
            >
              <SegmentedControlIndicator />
              <SegmentedControlItem value="list">Список</SegmentedControlItem>
              <SegmentedControlItem value="trends">Тренды</SegmentedControlItem>
            </SegmentedControl>
          )}

          {view === "list" && (
            <>
              <Select
                value={filters.sort}
                onValueChange={(val) => {
                  if (val) onChange({ ...filters, sort: val as SortKey });
                }}
              >
                <SelectTrigger aria-label="Сортировка">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {sortOptions.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              {onOpenWatchlist && (
                <button
                  type="button"
                  className="filter-btn"
                  aria-label="Отслеживаемые адреса"
                  onClick={onOpenWatchlist}
                >
                  <svg
                    width="13"
                    height="13"
                    viewBox="0 0 16 16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M8 2a4 4 0 0 0-4 4v2.5L2.5 11h11L12 8.5V6a4 4 0 0 0-4-4Z" />
                    <path d="M6.5 13a1.5 1.5 0 0 0 3 0" />
                  </svg>
                  <span className="watchlist-btn-label">Отслеживаемые</span>
                  {watchlistCount > 0 && (
                    <span className="filter-badge">{watchlistCount}</span>
                  )}
                </button>
              )}

              <button
                type="button"
                className="filter-btn"
                aria-label="Открыть фильтры"
                onClick={onOpenFilters}
              >
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <path d="M2 4h12M4 8h8M6 12h4" />
                </svg>
                <span>Фильтры</span>
                {activeTags.length > 0 && (
                  <span className="filter-badge">{activeTags.length}</span>
                )}
              </button>
            </>
          )}
        </div>
      </div>

      {view === "list" && (
        <>
          <SearchBar
            allRows={allRows}
            filters={filters}
            onChange={onChange}
            onOpenAdId={onOpenAdId}
            fetcher={fetcher}
          />

          <div className="quick-strip">
            <SegmentedControl
              aria-label="Количество комнат"
              value={filters.rooms}
              onValueChange={(val) => {
                if (val) onChange({ ...filters, rooms: val as RoomsFilter });
              }}
            >
              <SegmentedControlIndicator />
              <SegmentedControlItem value="all">Все</SegmentedControlItem>
              <SegmentedControlItem value="1">1к</SegmentedControlItem>
              <SegmentedControlItem value="2">2к</SegmentedControlItem>
              <SegmentedControlItem value="3">3к</SegmentedControlItem>
              <SegmentedControlItem value="4">4+</SegmentedControlItem>
            </SegmentedControl>

            <SegmentedControl
              aria-label="Тип рынка"
              value={filters.cond}
              onValueChange={(val) => {
                if (val) onChange({ ...filters, cond: val as MarketFilter });
              }}
            >
              <SegmentedControlIndicator />
              <SegmentedControlItem value="all">Все</SegmentedControlItem>
              <SegmentedControlItem value="sec">Втор.</SegmentedControlItem>
              <SegmentedControlItem value="new">Нов.</SegmentedControlItem>
            </SegmentedControl>
          </div>

          {activeTags.length > 0 && (
            <div className="chips-strip" aria-label="Активные фильтры">
              {activeTags.map((tag) => (
                <button
                  key={tag.id}
                  type="button"
                  className="filter-chip"
                  aria-label={`Убрать фильтр ${tag.label}`}
                  onClick={() => onChange(tag.clear(filters))}
                >
                  <span>{tag.label}</span>
                  <span className="filter-chip-x" aria-hidden="true">
                    ×
                  </span>
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </header>
  );
}
