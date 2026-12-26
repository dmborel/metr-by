import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fmtCompactUsd, type DisplaySnapshotRow } from "../../state/filters.js";
import type { GeoFilter } from "../../state/search.js";
import {
  buildWorldClusters,
  clampZoom,
  computeViewportBounds,
  DEFAULT_MAP_VIEW,
  fitBoundsView,
  formatBuildingClusterLabel,
  getClusterZoom,
  MAX_ZOOM,
  metersPerPixel,
  MINSK_CENTER,
  MINSK_RINGS,
  project,
  projectWorldClustersToViewport,
  unproject,
  viewForGeoFilter,
  type MapBounds,
  type MapClusterMarker,
  type MapViewState,
} from "./mapMath.js";

export interface SelectedMapBuilding {
  readonly label: string;
  readonly adIds: ReadonlySet<string>;
}

export interface MapViewProps {
  readonly rows: readonly DisplaySnapshotRow[];
  readonly visibleCount: number;
  readonly missingCoordsCount: number;
  readonly geoFilter: GeoFilter | null;
  readonly selectedAdId: string | null;
  readonly selectedBuilding: SelectedMapBuilding | null;
  readonly onBoundsChange: (bounds: MapBounds) => void;
  readonly onSelectBuilding: (building: SelectedMapBuilding | null) => void;
  readonly onSelectAdId: (adId: string) => void;
}

const FALLBACK_WIDTH = 640;
const FALLBACK_HEIGHT = 330;
const DEBOUNCE_MS = 120;

interface TileItem {
  readonly key: string;
  readonly src: string;
  readonly left: number;
  readonly top: number;
  readonly size: number;
}

function computeTiles(view: MapViewState, width: number, height: number): TileItem[] {
  const z = Math.max(10, Math.min(17, Math.round(view.zoom)));
  const scaleDiff = Math.pow(2, view.zoom - z);
  const tileSize = 256 * scaleDiff;
  const centerPx = project(view.lat, view.lon, view.zoom);
  const topLeftX = centerPx.x - width / 2;
  const topLeftY = centerPx.y - height / 2;

  const minTx = Math.floor(topLeftX / tileSize);
  const maxTx = Math.floor((topLeftX + width) / tileSize);
  const minTy = Math.floor(topLeftY / tileSize);
  const maxTy = Math.floor((topLeftY + height) / tileSize);

  const tiles: TileItem[] = [];
  const drawSize = Math.ceil(tileSize) + 1;
  for (let tx = minTx; tx <= maxTx; tx++) {
    for (let ty = minTy; ty <= maxTy; ty++) {
      tiles.push({
        key: `${z}/${tx}/${ty}`,
        src: `https://tile.openstreetmap.org/${z}/${tx}/${ty}.png`,
        left: tx * tileSize - topLeftX,
        top: ty * tileSize - topLeftY,
        size: drawSize,
      });
    }
  }
  return tiles;
}

function clusterDiameter(count: number): number {
  if (count >= 200) return 42;
  if (count >= 50) return 38;
  if (count >= 10) return 32;
  return 27;
}

export function MapView({
  rows,
  visibleCount,
  missingCoordsCount,
  geoFilter,
  selectedAdId,
  selectedBuilding,
  onBoundsChange,
  onSelectBuilding,
  onSelectAdId,
}: MapViewProps) {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState<{ width: number; height: number }>({
    width: FALLBACK_WIDTH,
    height: FALLBACK_HEIGHT,
  });
  const [view, setView] = useState<MapViewState>(DEFAULT_MAP_VIEW);
  const [dragging, setDragging] = useState(false);

  const viewRef = useRef(view);
  viewRef.current = view;
  const sizeRef = useRef(size);
  sizeRef.current = size;

  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const dragStartRef = useRef<{ x: number; y: number; center: { x: number; y: number } } | null>(
    null,
  );
  const pinchStartRef = useRef<{
    dist: number;
    zoom: number;
    anchorWorld: { lat: number; lon: number };
  } | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const emitBoundsNow = useCallback(
    (nextView: MapViewState, dims = sizeRef.current) => {
      if (debounceTimerRef.current !== null) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      onBoundsChange(computeViewportBounds(nextView, dims.width, dims.height));
    },
    [onBoundsChange],
  );

  const emitBoundsDebounced = useCallback(
    (nextView: MapViewState) => {
      if (debounceTimerRef.current !== null) {
        clearTimeout(debounceTimerRef.current);
      }
      debounceTimerRef.current = setTimeout(() => {
        debounceTimerRef.current = null;
        onBoundsChange(
          computeViewportBounds(nextView, sizeRef.current.width, sizeRef.current.height),
        );
      }, DEBOUNCE_MS);
    },
    [onBoundsChange],
  );

  // Measure map card & emit initial bounds
  useEffect(() => {
    const el = cardRef.current;
    if (!el) return;

    const measure = () => {
      const w = el.clientWidth || FALLBACK_WIDTH;
      const h = el.clientHeight || FALLBACK_HEIGHT;
      setSize((prev) => {
        if (prev.width === w && prev.height === h) return prev;
        return { width: w, height: h };
      });
      emitBoundsNow(viewRef.current, { width: w, height: h });
    };

    measure();

    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }
    return undefined;
  }, [emitBoundsNow]);

  // Cleanup animation/debounce timers on unmount
  useEffect(() => {
    return () => {
      if (animFrameRef.current !== null) cancelAnimationFrame(animFrameRef.current);
      if (debounceTimerRef.current !== null) clearTimeout(debounceTimerRef.current);
    };
  }, []);

  const animateToView = useCallback(
    (target: MapViewState, duration = 240) => {
      if (animFrameRef.current !== null) {
        cancelAnimationFrame(animFrameRef.current);
        animFrameRef.current = null;
      }
      if (typeof requestAnimationFrame === "undefined" || duration <= 0) {
        setView(target);
        emitBoundsNow(target);
        return;
      }
      const start = viewRef.current;
      const t0 = performance.now();
      const step = (now: number) => {
        const p = Math.min(1, (now - t0) / duration);
        const ease = 1 - Math.pow(1 - p, 3);
        const curr: MapViewState = {
          lat: start.lat + (target.lat - start.lat) * ease,
          lon: start.lon + (target.lon - start.lon) * ease,
          zoom: start.zoom + (target.zoom - start.zoom) * ease,
        };
        setView(curr);
        if (p < 1) {
          animFrameRef.current = requestAnimationFrame(step);
        } else {
          animFrameRef.current = null;
          emitBoundsNow(target);
        }
      };
      emitBoundsNow(target);
      animFrameRef.current = requestAnimationFrame(step);
    },
    [emitBoundsNow],
  );

  // Auto-center when user selects an address/radius via SearchBar
  const lastGeoKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!geoFilter) {
      lastGeoKeyRef.current = null;
      return;
    }
    const key = `${geoFilter.lat}:${geoFilter.lon}:${geoFilter.radiusMeters}`;
    if (lastGeoKeyRef.current === key) return;
    lastGeoKeyRef.current = key;
    const target = viewForGeoFilter(geoFilter, sizeRef.current.width, sizeRef.current.height);
    onSelectBuilding(null);
    animateToView(target, 260);
  }, [geoFilter, animateToView, onSelectBuilding]);

  // Native wheel listener with passive: false so page does not scroll while zooming map
  useEffect(() => {
    const el = cardRef.current;
    if (!el) return;

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (animFrameRef.current !== null) {
        cancelAnimationFrame(animFrameRef.current);
        animFrameRef.current = null;
      }
      const rect = el.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const curr = viewRef.current;
      const nextZoom = clampZoom(curr.zoom + (e.deltaY < 0 ? 0.55 : -0.55));
      if (nextZoom === curr.zoom) return;

      const before = project(curr.lat, curr.lon, curr.zoom);
      const worldPt = unproject(
        before.x - rect.width / 2 + mx,
        before.y - rect.height / 2 + my,
        curr.zoom,
      );
      const afterPt = project(worldPt.lat, worldPt.lon, nextZoom);
      const nextCenter = unproject(
        afterPt.x - mx + rect.width / 2,
        afterPt.y - my + rect.height / 2,
        nextZoom,
      );
      const nextView: MapViewState = {
        lat: nextCenter.lat,
        lon: nextCenter.lon,
        zoom: nextZoom,
      };
      setView(nextView);
      emitBoundsDebounced(nextView);
    };

    el.addEventListener("wheel", handleWheel, { passive: false });
    return () => el.removeEventListener("wheel", handleWheel);
  }, [emitBoundsDebounced]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button")) return;
    if (animFrameRef.current !== null) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }
    e.currentTarget.setPointerCapture?.(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 1) {
      setDragging(true);
      dragStartRef.current = {
        x: e.clientX,
        y: e.clientY,
        center: project(viewRef.current.lat, viewRef.current.lon, viewRef.current.zoom),
      };
      pinchStartRef.current = null;
    } else if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values());
      const p0 = pts[0]!;
      const p1 = pts[1]!;
      const rect = e.currentTarget.getBoundingClientRect();
      const midX = (p0.x + p1.x) / 2 - rect.left;
      const midY = (p0.y + p1.y) / 2 - rect.top;
      const center = project(viewRef.current.lat, viewRef.current.lon, viewRef.current.zoom);
      pinchStartRef.current = {
        dist: Math.max(1, Math.hypot(p1.x - p0.x, p1.y - p0.y)),
        zoom: viewRef.current.zoom,
        anchorWorld: unproject(
          center.x - rect.width / 2 + midX,
          center.y - rect.height / 2 + midY,
          viewRef.current.zoom,
        ),
      };
      dragStartRef.current = null;
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 2 && pinchStartRef.current) {
      const pts = Array.from(pointersRef.current.values());
      const p0 = pts[0]!;
      const p1 = pts[1]!;
      const rect = e.currentTarget.getBoundingClientRect();
      const midX = (p0.x + p1.x) / 2 - rect.left;
      const midY = (p0.y + p1.y) / 2 - rect.top;
      const dist = Math.max(1, Math.hypot(p1.x - p0.x, p1.y - p0.y));
      const nextZoom = clampZoom(
        pinchStartRef.current.zoom + Math.log2(dist / pinchStartRef.current.dist),
      );
      const afterPt = project(
        pinchStartRef.current.anchorWorld.lat,
        pinchStartRef.current.anchorWorld.lon,
        nextZoom,
      );
      const nextCenter = unproject(
        afterPt.x - midX + rect.width / 2,
        afterPt.y - midY + rect.height / 2,
        nextZoom,
      );
      const nextView: MapViewState = {
        lat: nextCenter.lat,
        lon: nextCenter.lon,
        zoom: nextZoom,
      };
      setView(nextView);
      emitBoundsDebounced(nextView);
    } else if (pointersRef.current.size === 1 && dragStartRef.current) {
      const dx = e.clientX - dragStartRef.current.x;
      const dy = e.clientY - dragStartRef.current.y;
      const nextCenter = unproject(
        dragStartRef.current.center.x - dx,
        dragStartRef.current.center.y - dy,
        viewRef.current.zoom,
      );
      const nextView: MapViewState = {
        lat: nextCenter.lat,
        lon: nextCenter.lon,
        zoom: viewRef.current.zoom,
      };
      setView(nextView);
      emitBoundsDebounced(nextView);
    }
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) {
      pinchStartRef.current = null;
    }
    if (pointersRef.current.size === 0) {
      dragStartRef.current = null;
      setDragging(false);
    }
  };

  const handleClusterClick = (cluster: MapClusterMarker) => {
    if (cluster.isSameBuilding || view.zoom >= 15.8) {
      onSelectBuilding({
        label: formatBuildingClusterLabel(cluster.rows),
        adIds: new Set(cluster.rows.map((r) => r.ad_id)),
      });
      return;
    }
    onSelectBuilding(null);
    const fitted = fitBoundsView(cluster.bounds, size.width, size.height, MAX_ZOOM);
    const nextZoom = clampZoom(Math.max(fitted.zoom, view.zoom + 1.6));
    animateToView({ lat: fitted.lat, lon: fitted.lon, zoom: nextZoom });
  };

  const handleZoomStep = (delta: number) => {
    const nextZoom = clampZoom(view.zoom + delta);
    if (nextZoom === view.zoom) return;
    animateToView({ ...view, zoom: nextZoom }, 180);
  };

  const handleResetView = () => {
    onSelectBuilding(null);
    animateToView(DEFAULT_MAP_VIEW, 240);
  };

  const tiles = useMemo(
    () => computeTiles(view, size.width, size.height),
    [view, size.width, size.height],
  );

  const clusterZoom = getClusterZoom(view.zoom);
  const worldClusters = useMemo(
    () => buildWorldClusters(rows, clusterZoom),
    [rows, clusterZoom],
  );

  const markers = useMemo(
    () => projectWorldClustersToViewport(worldClusters, view, size.width, size.height),
    [worldClusters, view, size.width, size.height],
  );

  const ringGeometry = useMemo(() => {
    const centerPx = project(view.lat, view.lon, view.zoom);
    const minskPx = project(MINSK_CENTER.lat, MINSK_CENTER.lon, view.zoom);
    const cx = minskPx.x - (centerPx.x - size.width / 2);
    const cy = minskPx.y - (centerPx.y - size.height / 2);
    const mpp = metersPerPixel(MINSK_CENTER.lat, view.zoom);
    return MINSK_RINGS.map((ring) => ({
      ...ring,
      cx,
      cy,
      rPx: ring.meters / mpp,
    }));
  }, [view, size.width, size.height]);

  const isDefaultView =
    Math.abs(view.lat - DEFAULT_MAP_VIEW.lat) < 0.002 &&
    Math.abs(view.lon - DEFAULT_MAP_VIEW.lon) < 0.002 &&
    Math.abs(view.zoom - DEFAULT_MAP_VIEW.zoom) < 0.08;

  const showPricePills = view.zoom >= 13.5 || rows.length <= 25;

  return (
    <section className="map-section" aria-label="Карта объявлений Минска">
      <div
        ref={cardRef}
        className={`map-card${dragging ? " dragging" : ""}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
      >
        <div className="map-tile-layer" aria-hidden="true">
          {tiles.map((t) => (
            <img
              key={t.key}
              src={t.src}
              alt=""
              className="map-tile-img"
              draggable={false}
              decoding="async"
              referrerPolicy="origin"
              style={{
                left: `${t.left}px`,
                top: `${t.top}px`,
                width: `${t.size}px`,
                height: `${t.size}px`,
              }}
            />
          ))}
        </div>

        <svg className="map-overlay-svg" aria-hidden="true">
          {ringGeometry.map((ring) => (
            <g key={ring.label}>
              <circle
                cx={ring.cx}
                cy={ring.cy}
                r={ring.rPx}
                fill="none"
                className="map-ring-circle"
                strokeDasharray={ring.dashed ? "4 4" : undefined}
              />
              <g transform={`translate(${ring.cx + ring.rPx}, ${ring.cy})`}>
                <rect x={-18} y={-9} width={36} height={17} rx={5} className="map-ring-label-bg" />
                <text
                  x={0}
                  y={3}
                  textAnchor="middle"
                  fontSize={10}
                  fontWeight={600}
                  className="map-ring-label-text"
                >
                  {ring.label}
                </text>
              </g>
            </g>
          ))}
        </svg>

        <div className="map-markers-layer">
          {markers.map((marker) => {
            if (marker.kind === "pin") {
              const { row } = marker;
              const isHot = row.deal_score >= 85;
              const isSelected = selectedAdId === row.ad_id;
              const label = row.address || row.microdistrict || row.district || `ID ${row.ad_id}`;
              const priceLabel =
                row.price_usd !== null ? fmtCompactUsd(row.price_usd) : "Догов.";

              return (
                <button
                  key={marker.id}
                  type="button"
                  className={showPricePills ? "map-pin-pill num" : "map-pin-dot"}
                  style={{
                    transform: `translate3d(${marker.sx}px, ${marker.sy}px, 0) translate(-50%, -50%)`,
                  }}
                  data-hot={isHot ? "true" : undefined}
                  data-selected={isSelected ? "true" : undefined}
                  aria-label={`${row.rooms}к ${label}, ${priceLabel}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectAdId(row.ad_id);
                  }}
                >
                  {showPricePills ? priceLabel : null}
                </button>
              );
            }

            const diameter = clusterDiameter(marker.count);
            const isHot = marker.bestDealScore >= 85;
            const isSelected =
              selectedBuilding !== null &&
              marker.rows.every((r) => selectedBuilding.adIds.has(r.ad_id));

            return (
              <button
                key={marker.id}
                type="button"
                className="map-cluster-btn num"
                style={{
                  transform: `translate3d(${marker.sx}px, ${marker.sy}px, 0) translate(-50%, -50%)`,
                  width: `${diameter}px`,
                  height: `${diameter}px`,
                }}
                data-hot={isHot ? "true" : undefined}
                data-selected={isSelected ? "true" : undefined}
                aria-label={
                  marker.isSameBuilding
                    ? `Дом: ${formatBuildingClusterLabel(marker.rows)}`
                    : `Кластер: ${marker.count} объявлений`
                }
                onClick={(e) => {
                  e.stopPropagation();
                  handleClusterClick(marker);
                }}
              >
                {marker.count}
              </button>
            );
          })}
        </div>

        {(!isDefaultView || selectedBuilding !== null) && (
          <button
            type="button"
            className="map-reset-btn"
            onClick={handleResetView}
          >
            Сбросить вид
          </button>
        )}

        <div className="map-controls">
          <button
            type="button"
            className="map-ctrl-btn"
            aria-label="Приблизить"
            disabled={view.zoom >= MAX_ZOOM}
            onClick={() => handleZoomStep(1)}
          >
            +
          </button>
          <button
            type="button"
            className="map-ctrl-btn"
            aria-label="Отдалить"
            onClick={() => handleZoomStep(-1)}
          >
            −
          </button>
        </div>

        <div className="map-hint num">
          В кадре: {visibleCount.toLocaleString("ru-RU")}
          {missingCoordsCount > 0 ? ` · ${missingCoordsCount} без координат` : ""}
        </div>
        <div className="map-attrib">© OpenStreetMap</div>
      </div>

      {selectedBuilding && (
        <div className="map-building-bar">
          <span className="map-building-label">{selectedBuilding.label}</span>
          <button
            type="button"
            className="map-building-clear"
            onClick={() => onSelectBuilding(null)}
          >
            Показать всю область
          </button>
        </div>
      )}
    </section>
  );
}
