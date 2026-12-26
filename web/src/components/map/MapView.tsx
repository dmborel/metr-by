import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Map as MapLibreMap, setWorkerUrl } from "maplibre-gl";
import maplibreWorkerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import "maplibre-gl/dist/maplibre-gl.css";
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
  MIN_ZOOM,
  MINSK_CENTER,
  MINSK_RINGS,
  project,
  projectWorldClustersToViewport,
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

const STYLE_LIGHT = "https://tiles.openfreemap.org/styles/positron";
const STYLE_DARK = "https://tiles.openfreemap.org/styles/dark";

function detectDarkTheme(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

function supportsWebGL(): boolean {
  if (typeof document === "undefined") return false;
  try {
    const canvas = document.createElement("canvas");
    return Boolean(canvas.getContext("webgl2") || canvas.getContext("webgl"));
  } catch {
    return false;
  }
}

function applyRussianLabels(map: MapLibreMap): void {
  const style = map.getStyle();
  if (!style?.layers) return;

  for (const layer of style.layers) {
    if (layer.type !== "symbol") continue;
    const textField = map.getLayoutProperty(layer.id, "text-field");
    if (!textField) continue;
    if (!JSON.stringify(textField).includes("name")) continue;
    try {
      map.setLayoutProperty(layer.id, "text-field", [
        "coalesce",
        ["get", "name:ru"],
        ["get", "name"],
      ]);
    } catch {
      // Ignore layers with incompatible expressions
    }
  }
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
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);

  const [size, setSize] = useState<{ width: number; height: number }>({
    width: FALLBACK_WIDTH,
    height: FALLBACK_HEIGHT,
  });
  const [view, setView] = useState<MapViewState>(DEFAULT_MAP_VIEW);

  const viewRef = useRef(view);
  viewRef.current = view;
  const sizeRef = useRef(size);
  sizeRef.current = size;

  const emitBoundsNow = useCallback(
    (nextView: MapViewState, dims = sizeRef.current) => {
      onBoundsChange(computeViewportBounds(nextView, dims.width, dims.height));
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
      mapRef.current?.resize();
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

  // Initialize MapLibre GL JS with OpenFreeMap vector tiles + Russian labels
  useEffect(() => {
    const container = canvasHostRef.current;
    if (!container || !supportsWebGL()) return;

    let map: MapLibreMap;
    try {
      setWorkerUrl(maplibreWorkerUrl);
      map = new MapLibreMap({
        container,
        style: detectDarkTheme() ? STYLE_DARK : STYLE_LIGHT,
        center: [DEFAULT_MAP_VIEW.lon, DEFAULT_MAP_VIEW.lat],
        // MapLibre uses 512px tile zoom (= 256px Web Mercator zoom - 1)
        zoom: DEFAULT_MAP_VIEW.zoom - 1,
        minZoom: MIN_ZOOM - 1,
        maxZoom: MAX_ZOOM - 1,
        dragRotate: false,
        pitchWithRotate: false,
        touchPitch: false,
        attributionControl: false,
      });
    } catch {
      return;
    }

    mapRef.current = map;

    const handleStyleLoad = () => {
      applyRussianLabels(map);
    };

    const handleMove = () => {
      const c = map.getCenter();
      setView({ lat: c.lat, lon: c.lng, zoom: map.getZoom() + 1 });
    };

    const handleMoveEnd = () => {
      const c = map.getCenter();
      const next: MapViewState = { lat: c.lat, lon: c.lng, zoom: map.getZoom() + 1 };
      setView(next);
      emitBoundsNow(next);
    };

    map.on("style.load", handleStyleLoad);
    map.on("move", handleMove);
    map.on("moveend", handleMoveEnd);

    // Follow OS light/dark theme switches dynamically
    const mq =
      typeof window !== "undefined" && typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-color-scheme: dark)")
        : null;

    const handleThemeChange = (e: MediaQueryListEvent) => {
      map.setStyle(e.matches ? STYLE_DARK : STYLE_LIGHT);
    };
    mq?.addEventListener?.("change", handleThemeChange);

    return () => {
      mq?.removeEventListener?.("change", handleThemeChange);
      map.off("style.load", handleStyleLoad);
      map.off("move", handleMove);
      map.off("moveend", handleMoveEnd);
      map.remove();
      mapRef.current = null;
    };
  }, [emitBoundsNow]);

  const animateToView = useCallback(
    (target: MapViewState, duration = 240) => {
      const map = mapRef.current;
      if (map) {
        map.easeTo({
          center: [target.lon, target.lat],
          zoom: target.zoom - 1,
          duration,
        });
        return;
      }
      setView(target);
      emitBoundsNow(target);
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
    animateToView(target, 280);
  }, [geoFilter, animateToView, onSelectBuilding]);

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
    animateToView(DEFAULT_MAP_VIEW, 260);
  };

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
      <div ref={cardRef} className="map-card">
        <div ref={canvasHostRef} className="map-gl-canvas" />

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
        <div className="map-attrib">© OpenStreetMap · OpenFreeMap</div>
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
