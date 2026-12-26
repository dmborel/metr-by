import type { DisplaySnapshotRow } from "../../state/filters.js";
import type { GeoFilter } from "../../state/search.js";

export interface MapViewState {
  readonly lat: number;
  readonly lon: number;
  readonly zoom: number;
}

export interface MapBounds {
  readonly minLat: number;
  readonly maxLat: number;
  readonly minLon: number;
  readonly maxLon: number;
}

export interface MapRingSpec {
  readonly meters: number;
  readonly label: string;
  readonly dashed: boolean;
}

export interface WorldPinCluster {
  readonly kind: "pin";
  readonly id: string;
  readonly lat: number;
  readonly lon: number;
  readonly row: DisplaySnapshotRow;
}

export interface WorldGroupCluster {
  readonly kind: "cluster";
  readonly id: string;
  readonly lat: number;
  readonly lon: number;
  readonly count: number;
  readonly rows: readonly DisplaySnapshotRow[];
  readonly bounds: MapBounds;
  readonly bestDealScore: number;
  readonly isSameBuilding: boolean;
}

export type WorldCluster = WorldPinCluster | WorldGroupCluster;

export interface MapPinMarker extends WorldPinCluster {
  readonly sx: number;
  readonly sy: number;
}

export interface MapClusterMarker extends WorldGroupCluster {
  readonly sx: number;
  readonly sy: number;
}

export type MapMarker = MapPinMarker | MapClusterMarker;

export const MINSK_CENTER = { lat: 53.9023, lon: 27.5619 } as const;

export const DEFAULT_MAP_VIEW: MapViewState = {
  lat: MINSK_CENTER.lat,
  lon: MINSK_CENTER.lon,
  zoom: 11.4,
};

export const MIN_ZOOM = 10.5;
export const MAX_ZOOM = 16.5;
export const CLUSTER_CELL_PX = 42;
export const SAME_BUILDING_SPAN_METERS = 35;

export const MINSK_RINGS: readonly MapRingSpec[] = [
  { meters: 3000, label: "3 км", dashed: false },
  { meters: 6000, label: "6 км", dashed: false },
  { meters: 10500, label: "МКАД", dashed: true },
];

export function clampZoom(zoom: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
}

export function project(lat: number, lon: number, zoom: number): { x: number; y: number } {
  const scale = 256 * Math.pow(2, zoom);
  const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const sinLat = Math.sin((clampedLat * Math.PI) / 180);
  const x = ((lon + 180) / 360) * scale;
  const y = (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * scale;
  return { x, y };
}

export function unproject(x: number, y: number, zoom: number): { lat: number; lon: number } {
  const scale = 256 * Math.pow(2, zoom);
  const lon = (x / scale) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * y) / scale;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return { lat, lon };
}

export function metersPerPixel(lat: number, zoom: number): number {
  return (156543.03392 * Math.cos((lat * Math.PI) / 180)) / Math.pow(2, zoom);
}

export function computeViewportBounds(
  view: MapViewState,
  width: number,
  height: number,
): MapBounds {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const center = project(view.lat, view.lon, view.zoom);
  const nw = unproject(center.x - w / 2, center.y - h / 2, view.zoom);
  const se = unproject(center.x + w / 2, center.y + h / 2, view.zoom);
  return {
    minLat: Math.min(nw.lat, se.lat),
    maxLat: Math.max(nw.lat, se.lat),
    minLon: Math.min(nw.lon, se.lon),
    maxLon: Math.max(nw.lon, se.lon),
  };
}

export function fitBoundsView(
  bounds: MapBounds,
  width: number,
  height: number,
  maxZoom = MAX_ZOOM,
): MapViewState {
  const w = Math.max(64, width - 56);
  const h = Math.max(64, height - 56);
  const midLat = (bounds.minLat + bounds.maxLat) / 2;
  const midLon = (bounds.minLon + bounds.maxLon) / 2;

  const p1 = project(bounds.maxLat, bounds.minLon, 0);
  const p2 = project(bounds.minLat, bounds.maxLon, 0);
  const dx = Math.abs(p2.x - p1.x);
  const dy = Math.abs(p2.y - p1.y);

  if (dx < 1e-7 && dy < 1e-7) {
    return { lat: midLat, lon: midLon, zoom: clampZoom(Math.min(maxZoom, 15.5)) };
  }

  const zoomX = dx > 1e-7 ? Math.log2(w / dx) : maxZoom;
  const zoomY = dy > 1e-7 ? Math.log2(h / dy) : maxZoom;
  const targetZoom = clampZoom(Math.min(maxZoom, zoomX, zoomY));
  return { lat: midLat, lon: midLon, zoom: targetZoom };
}

export function viewForGeoFilter(
  geo: GeoFilter,
  width: number,
  height: number,
): MapViewState {
  const latDelta = geo.radiusMeters / 111_000;
  const lonDelta = geo.radiusMeters / (111_000 * Math.cos((geo.lat * Math.PI) / 180));
  if (geo.bbox) {
    const [minLat, maxLat, minLon, maxLon] = geo.bbox;
    return fitBoundsView(
      {
        minLat: minLat - latDelta,
        maxLat: maxLat + latDelta,
        minLon: minLon - lonDelta,
        maxLon: maxLon + lonDelta,
      },
      width,
      height,
      15.5,
    );
  }
  return fitBoundsView(
    {
      minLat: geo.lat - latDelta,
      maxLat: geo.lat + latDelta,
      minLon: geo.lon - lonDelta,
      maxLon: geo.lon + lonDelta,
    },
    width,
    height,
    15.5,
  );
}

export function computeRowsBounds(rows: readonly DisplaySnapshotRow[]): MapBounds | null {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;
  let found = false;

  for (const row of rows) {
    if (row.lat == null || row.lon == null) continue;
    found = true;
    if (row.lat < minLat) minLat = row.lat;
    if (row.lat > maxLat) maxLat = row.lat;
    if (row.lon < minLon) minLon = row.lon;
    if (row.lon > maxLon) maxLon = row.lon;
  }

  return found ? { minLat, maxLat, minLon, maxLon } : null;
}

export function filterRowsInBounds(
  rows: readonly DisplaySnapshotRow[],
  bounds: MapBounds,
): { readonly inBounds: DisplaySnapshotRow[]; readonly missingCoordsCount: number } {
  const inBounds: DisplaySnapshotRow[] = [];
  let missingCoordsCount = 0;

  for (const row of rows) {
    if (row.lat == null || row.lon == null) {
      missingCoordsCount++;
      continue;
    }
    if (
      row.lat >= bounds.minLat &&
      row.lat <= bounds.maxLat &&
      row.lon >= bounds.minLon &&
      row.lon <= bounds.maxLon
    ) {
      inBounds.push(row);
    }
  }

  return { inBounds, missingCoordsCount };
}

interface MutableWorldCell {
  rows: DisplaySnapshotRow[];
  sumLat: number;
  sumLon: number;
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
  bestDealScore: number;
}

/**
 * Quantizes continuous zoom to an integer cluster zoom level so clusters stay
 * rock-solid during panning and fractional pinch/wheel zooming.
 */
export function getClusterZoom(zoom: number): number {
  return Math.floor(zoom);
}

/**
 * Builds world-space clusters for a quantized integer zoom level.
 * Independent of viewport pan position so panning never shifts cell boundaries.
 */
export function buildWorldClusters(
  rows: readonly DisplaySnapshotRow[],
  clusterZoom: number,
  cellPx = CLUSTER_CELL_PX,
): readonly WorldCluster[] {
  const cells = new Map<string, MutableWorldCell>();

  for (const row of rows) {
    if (row.lat == null || row.lon == null) continue;
    const wp = project(row.lat, row.lon, clusterZoom);
    const gx = Math.floor(wp.x / cellPx);
    const gy = Math.floor(wp.y / cellPx);
    const key = `${gx}:${gy}`;

    let cell = cells.get(key);
    if (!cell) {
      cell = {
        rows: [],
        sumLat: 0,
        sumLon: 0,
        minLat: row.lat,
        maxLat: row.lat,
        minLon: row.lon,
        maxLon: row.lon,
        bestDealScore: row.deal_score,
      };
      cells.set(key, cell);
    }
    cell.rows.push(row);
    cell.sumLat += row.lat;
    cell.sumLon += row.lon;
    if (row.lat < cell.minLat) cell.minLat = row.lat;
    if (row.lat > cell.maxLat) cell.maxLat = row.lat;
    if (row.lon < cell.minLon) cell.minLon = row.lon;
    if (row.lon > cell.maxLon) cell.maxLon = row.lon;
    if (row.deal_score > cell.bestDealScore) cell.bestDealScore = row.deal_score;
  }

  const clusters: WorldCluster[] = [];
  for (const [key, cell] of cells.entries()) {
    const count = cell.rows.length;
    if (count === 1) {
      const row = cell.rows[0]!;
      clusters.push({
        kind: "pin",
        id: `p:${row.ad_id}`,
        lat: row.lat!,
        lon: row.lon!,
        row,
      });
    } else {
      const latSpanMeters = (cell.maxLat - cell.minLat) * 111_000;
      const lonSpanMeters =
        (cell.maxLon - cell.minLon) * 111_000 * Math.cos((MINSK_CENTER.lat * Math.PI) / 180);
      const isSameBuilding = Math.max(latSpanMeters, lonSpanMeters) < SAME_BUILDING_SPAN_METERS;
      clusters.push({
        kind: "cluster",
        id: `c:${clusterZoom}:${key}`,
        lat: cell.sumLat / count,
        lon: cell.sumLon / count,
        count,
        rows: cell.rows,
        bounds: {
          minLat: cell.minLat,
          maxLat: cell.maxLat,
          minLon: cell.minLon,
          maxLon: cell.maxLon,
        },
        bestDealScore: cell.bestDealScore,
        isSameBuilding,
      });
    }
  }

  return clusters;
}

/**
 * Projects pre-computed world clusters to screen coordinates for the current viewport.
 */
export function projectWorldClustersToViewport(
  worldClusters: readonly WorldCluster[],
  view: MapViewState,
  width: number,
  height: number,
): readonly MapMarker[] {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const center = project(view.lat, view.lon, view.zoom);
  const left = center.x - w / 2;
  const top = center.y - h / 2;
  const pad = 44;

  const markers: MapMarker[] = [];
  for (const c of worldClusters) {
    const p = project(c.lat, c.lon, view.zoom);
    const sx = p.x - left;
    const sy = p.y - top;
    if (sx < -pad || sx > w + pad || sy < -pad || sy > h + pad) continue;
    markers.push({ ...c, sx, sy });
  }
  return markers;
}

export function clusterViewportRows(
  rows: readonly DisplaySnapshotRow[],
  view: MapViewState,
  width: number,
  height: number,
  cellPx = CLUSTER_CELL_PX,
): readonly MapMarker[] {
  const world = buildWorldClusters(rows, getClusterZoom(view.zoom), cellPx);
  return projectWorldClustersToViewport(world, view, width, height);
}

export function formatBuildingClusterLabel(rows: readonly DisplaySnapshotRow[]): string {
  const first = rows[0];
  const base =
    first?.address || first?.apartment_complex || first?.microdistrict || first?.district || "Выбранный дом";
  return `${base} · ${rows.length} объявл.`;
}
