import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import type { SnapshotRow } from "@metr-by/shared";
import { loadAllSnapshots } from "./api/client.js";
import {
  applyFiltersAndSort,
  collapseDuplicateNewBuilds,
  computeSummaryMetrics,
  DEFAULT_FILTERS,
  extractDistricts,
  getActiveFilterTags,
  type FilterState,
} from "./state/filters.js";
import { HeaderBar } from "./components/HeaderBar.js";
import { MetricStrip } from "./components/MetricStrip.js";
import { DealList } from "./components/DealList.js";

const FiltersSheet = lazy(() =>
  import("./components/FiltersSheet.js").then((m) => ({ default: m.FiltersSheet })),
);
const ListingDrawer = lazy(() =>
  import("./components/ListingDrawer.js").then((m) => ({ default: m.ListingDrawer })),
);

const PAGE_SIZE = 50;

export interface AppProps {
  readonly fetcher?: typeof fetch;
}

export function App({ fetcher }: AppProps) {
  const [allRows, setAllRows] = useState<readonly SnapshotRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filters, setFilters] = useState<FilterState>(DEFAULT_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [selectedAdId, setSelectedAdId] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);

    loadAllSnapshots(fetcher)
      .then((res) => {
        if (!cancelled) {
          setAllRows(res.rows);
          setLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLoadError("Не удалось загрузить снимки рынка.");
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [fetcher, reloadNonce]);

  const handleFilterChange = (next: FilterState) => {
    setFilters(next);
    setVisibleCount(PAGE_SIZE);
  };

  const handleReset = () => {
    setFilters(DEFAULT_FILTERS);
    setVisibleCount(PAGE_SIZE);
  };

  const districts = useMemo(() => extractDistricts(allRows), [allRows]);
  const filteredRows = useMemo(() => applyFiltersAndSort(allRows, filters), [allRows, filters]);
  const displayRows = useMemo(() => collapseDuplicateNewBuilds(filteredRows), [filteredRows]);
  const metrics = useMemo(() => computeSummaryMetrics(displayRows), [displayRows]);
  const activeTags = useMemo(() => getActiveFilterTags(filters), [filters]);

  const selectedRow = useMemo(
    () => (selectedAdId ? allRows.find((r) => r.ad_id === selectedAdId) ?? null : null),
    [allRows, selectedAdId],
  );

  return (
    <div className="shell">
      <HeaderBar
        totalActive={displayRows.length}
        allRows={allRows}
        filters={filters}
        activeTags={activeTags}
        onChange={handleFilterChange}
        onOpenFilters={() => setFiltersOpen(true)}
        onOpenAdId={(id) => setSelectedAdId(id)}
        fetcher={fetcher}
      />

      <MetricStrip metrics={metrics} />

      {loading ? (
        <div className="empty-state">Загрузка объявлений Минска…</div>
      ) : loadError ? (
        <div className="empty-state">
          <div>{loadError}</div>
          <button
            type="button"
            className="link-btn"
            onClick={() => setReloadNonce((n) => n + 1)}
          >
            Повторить
          </button>
        </div>
      ) : (
        <DealList
          rows={displayRows}
          visibleCount={visibleCount}
          onLoadMore={() => setVisibleCount((c) => c + PAGE_SIZE)}
          onSelect={(row) => setSelectedAdId(row.ad_id)}
          onReset={handleReset}
        />
      )}

      <Suspense fallback={null}>
        {filtersOpen && (
          <FiltersSheet
            open={filtersOpen}
            onOpenChange={setFiltersOpen}
            filters={filters}
            districts={districts}
            matchCount={displayRows.length}
            onChange={handleFilterChange}
            onReset={handleReset}
          />
        )}

        {selectedAdId !== null && (
          <ListingDrawer
            selectedAdId={selectedAdId}
            selectedRow={selectedRow}
            onClose={() => setSelectedAdId(null)}
            fetcher={fetcher}
          />
        )}
      </Suspense>
    </div>
  );
}
