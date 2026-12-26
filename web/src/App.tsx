import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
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
import { useWatchlist } from "./state/useWatchlist.js";
import { HeaderBar, type AppViewMode } from "./components/HeaderBar.js";
import { MetricStrip } from "./components/MetricStrip.js";
import { DealList } from "./components/DealList.js";
import { filterRowsInBounds, type MapBounds } from "./components/map/mapMath.js";
import type { SelectedMapBuilding } from "./components/map/MapView.js";

const AnalyticsView = lazy(() =>
  import("./components/analytics/AnalyticsView.js").then((m) => ({
    default: m.AnalyticsView,
  })),
);

const MapView = lazy(() =>
  import("./components/map/MapView.js").then((m) => ({
    default: m.MapView,
  })),
);

const FiltersSheet = lazy(() =>
  import("./components/FiltersSheet.js").then((m) => ({ default: m.FiltersSheet })),
);
const ListingDrawer = lazy(() =>
  import("./components/ListingDrawer.js").then((m) => ({ default: m.ListingDrawer })),
);
const WatchlistDrawer = lazy(() =>
  import("./components/WatchlistDrawer.js").then((m) => ({ default: m.WatchlistDrawer })),
);

const PAGE_SIZE = 50;

export interface AppProps {
  readonly fetcher?: typeof fetch;
}

export function App({ fetcher }: AppProps) {
  const [view, setView] = useState<AppViewMode>("list");
  const [allRows, setAllRows] = useState<readonly SnapshotRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filters, setFilters] = useState<FilterState>(DEFAULT_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [watchlistOpen, setWatchlistOpen] = useState(false);
  const [selectedAdId, setSelectedAdId] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [mapBounds, setMapBounds] = useState<MapBounds | null>(null);
  const [selectedBuilding, setSelectedBuilding] = useState<SelectedMapBuilding | null>(null);

  const watchlist = useWatchlist(fetcher);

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
    setSelectedBuilding(null);
    setVisibleCount(PAGE_SIZE);
  };

  const handleReset = () => {
    setFilters(DEFAULT_FILTERS);
    setSelectedBuilding(null);
    setVisibleCount(PAGE_SIZE);
  };

  const handleMapBoundsChange = useCallback((bounds: MapBounds) => {
    setMapBounds(bounds);
    setVisibleCount(PAGE_SIZE);
  }, []);

  const handleSelectBuilding = useCallback((building: SelectedMapBuilding | null) => {
    setSelectedBuilding(building);
    setVisibleCount(PAGE_SIZE);
  }, []);

  const districts = useMemo(() => extractDistricts(allRows), [allRows]);
  const filteredRows = useMemo(() => applyFiltersAndSort(allRows, filters), [allRows, filters]);
  const displayRows = useMemo(() => collapseDuplicateNewBuilds(filteredRows), [filteredRows]);

  const mapAreaResult = useMemo(() => {
    if (view !== "map" || !mapBounds) {
      return { inBounds: displayRows, missingCoordsCount: 0 };
    }
    return filterRowsInBounds(displayRows, mapBounds);
  }, [view, mapBounds, displayRows]);

  const activeRows = useMemo(() => {
    if (view !== "map") return displayRows;
    if (!selectedBuilding) return mapAreaResult.inBounds;
    return mapAreaResult.inBounds.filter((r) => selectedBuilding.adIds.has(r.ad_id));
  }, [view, displayRows, mapAreaResult.inBounds, selectedBuilding]);

  const metrics = useMemo(() => computeSummaryMetrics(activeRows), [activeRows]);
  const activeTags = useMemo(() => getActiveFilterTags(filters), [filters]);

  const selectedRow = useMemo(
    () =>
      selectedAdId
        ? displayRows.find((r) => r.ad_id === selectedAdId) ??
          allRows.find((r) => r.ad_id === selectedAdId) ??
          null
        : null,
    [displayRows, allRows, selectedAdId],
  );

  return (
    <div className="shell">
      <HeaderBar
        view={view}
        onViewChange={setView}
        totalActive={activeRows.length}
        allRows={allRows}
        filters={filters}
        activeTags={activeTags}
        onChange={handleFilterChange}
        onOpenFilters={() => setFiltersOpen(true)}
        onOpenWatchlist={() => {
          watchlist.clearError();
          setWatchlistOpen(true);
        }}
        watchlistCount={watchlist.items.length}
        onOpenAdId={(id) => setSelectedAdId(id)}
        fetcher={fetcher}
      />

      {view === "trends" ? (
        <Suspense fallback={<div className="empty-state">Загрузка аналитики рынка Минска…</div>}>
          <AnalyticsView fetcher={fetcher} onOpenAdId={(adId) => setSelectedAdId(adId)} />
        </Suspense>
      ) : (
        <>
          {view === "map" && !loading && !loadError && (
            <Suspense fallback={<div className="empty-state">Загрузка карты Минска…</div>}>
              <MapView
                rows={displayRows}
                visibleCount={mapAreaResult.inBounds.length}
                missingCoordsCount={mapAreaResult.missingCoordsCount}
                geoFilter={filters.geo}
                apartmentComplex={filters.apartmentComplex}
                selectedAdId={selectedAdId}
                selectedBuilding={selectedBuilding}
                onBoundsChange={handleMapBoundsChange}
                onSelectBuilding={handleSelectBuilding}
                onSelectAdId={(id) => setSelectedAdId(id)}
              />
            </Suspense>
          )}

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
              rows={activeRows}
              visibleCount={visibleCount}
              onLoadMore={() => setVisibleCount((c) => c + PAGE_SIZE)}
              onSelect={(row) => setSelectedAdId(row.ad_id)}
              onReset={handleReset}
              emptyMessage={
                view === "map"
                  ? "В этой области карты нет объявлений. Отдалите карту или сбросьте фильтры."
                  : undefined
              }
            />
          )}
        </>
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

        {watchlistOpen && (
          <WatchlistDrawer
            open={watchlistOpen}
            onOpenChange={setWatchlistOpen}
            items={watchlist.items}
            busy={watchlist.busy}
            error={watchlist.error}
            onAdd={watchlist.addWatch}
            onRemove={watchlist.removeWatch}
            fetcher={fetcher}
          />
        )}

        {selectedAdId !== null && (
          <ListingDrawer
            selectedAdId={selectedAdId}
            selectedRow={selectedRow}
            onClose={() => setSelectedAdId(null)}
            watchlist={watchlist.items}
            watchBusy={watchlist.busy}
            onAddWatch={watchlist.addWatch}
            onRemoveWatch={watchlist.removeWatch}
            fetcher={fetcher}
          />
        )}
      </Suspense>
    </div>
  );
}
