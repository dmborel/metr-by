import {
  isValidMarketPpsm,
  normalizeMinskAddress,
  type ListingSource,
  type SnapshotRow,
} from "@metr-by/shared";
import {
  distanceToGeoFilterMeters,
  formatRadiusLabel,
  matchesTextQuery,
  type GeoFilter,
} from "./search.js";

export type RoomsFilter = "all" | "1" | "2" | "3" | "4";
export type MarketFilter = "all" | "sec" | "new";
export type PropertyTypeFilter = "flats" | "business_apartments" | "all";
export type SourceFilter = "all" | "kufar" | "realt";
export type SortKey = "score" | "discount" | "drop" | "price" | "dom" | "distance";

export interface FilterState {
  readonly rooms: RoomsFilter;
  readonly cond: MarketFilter;
  readonly propertyType: PropertyTypeFilter;
  readonly source: SourceFilter;
  readonly district: string;
  readonly apartmentComplex: string | null;
  readonly geo: GeoFilter | null;
  readonly adIdQuery: string | null;
  readonly textQuery: string;
  readonly minPrice: number | null;
  readonly maxPrice: number | null;
  readonly minArea: number | null;
  readonly maxArea: number | null;
  readonly minYear: number | null;
  readonly maxMetro: number;
  readonly minDiscount: number;
  readonly houseTypes: readonly string[];
  readonly repairs: readonly string[];
  readonly onlyDrops: boolean;
  readonly notFirst: boolean;
  readonly notLast: boolean;
  readonly sort: SortKey;
}

export const DEFAULT_FILTERS: FilterState = {
  rooms: "all",
  cond: "all",
  propertyType: "flats",
  source: "all",
  district: "all",
  apartmentComplex: null,
  geo: null,
  adIdQuery: null,
  textQuery: "",
  minPrice: null,
  maxPrice: null,
  minArea: null,
  maxArea: null,
  minYear: null,
  maxMetro: 99,
  minDiscount: 0,
  houseTypes: [],
  repairs: [],
  onlyDrops: false,
  notFirst: false,
  notLast: false,
  sort: "score",
};

export interface SummaryMetrics {
  readonly totalCount: number;
  readonly medianPpsm: number | null;
  readonly avgPpsm: number | null;
  readonly avgPriceUsd: number | null;
  readonly dropCount: number;
  readonly medianDropUsd: number | null;
  readonly medianCdomDays: number | null;
  readonly discount10PlusCount: number;
}

export interface ActiveFilterTag {
  readonly id: string;
  readonly label: string;
  readonly clear: (prev: FilterState) => FilterState;
}

export const WALL_OPTIONS = [
  { value: "Каркасно-блочный", label: "Каркас-блок" },
  { value: "Панельный", label: "Панель" },
  { value: "Монолитный", label: "Монолит" },
  { value: "Кирпичный", label: "Кирпич" },
  { value: "Блочный", label: "Блок" },
  { value: "Каркасный", label: "Каркас" },
] as const;

export const REPAIR_OPTIONS = [
  { value: "Без отделки", label: "Без отделки" },
  { value: "Строительная отделка", label: "Стройотделка" },
  { value: "Требуется ремонт", label: "Под ремонт" },
  { value: "Косметический", label: "Косметический" },
  { value: "Евро", label: "Евроремонт" },
  { value: "Дизайнерский", label: "Дизайнерский" },
] as const;

export function fmtUsd(n: number): string {
  return "$" + Math.abs(Math.round(n)).toLocaleString("ru-RU");
}

export function fmtCompactUsd(n: number): string {
  return n >= 1000 ? `$${Math.round(n / 1000)}k` : fmtUsd(n);
}

export function fmtSignedUsd(n: number): string {
  return (n < 0 ? "−" : "+") + fmtUsd(n);
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]!
    : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function dropRatio(row: SnapshotRow): number {
  if (row.total_drop_usd >= 0 || row.price_usd === null || row.price_usd <= 0) {
    return 0;
  }
  const initialPrice = row.price_usd - row.total_drop_usd;
  return initialPrice > 0 ? row.total_drop_usd / initialPrice : 0;
}

export function canonicalizeWallType(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  if (s.includes("каркасно-блоч") || s.includes("каркас-блок")) return "Каркасно-блочный";
  if (s.includes("панел")) return "Панельный";
  if (s.includes("монолит")) return "Монолитный";
  if (s.includes("кирпич")) return "Кирпичный";
  if (s.includes("блок") || s.includes("силикат")) return "Блочный";
  if (s.includes("каркас")) return "Каркасный";
  return raw.trim();
}

export function canonicalizeRepairType(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  if (s.includes("без отделк")) return "Без отделки";
  if (s.includes("строительн") || s.includes("стройотделк")) return "Строительная отделка";
  if (
    s.includes("требуется ремонт") ||
    s.includes("под ремонт") ||
    s.includes("плох") ||
    s.includes("аварийн") ||
    s.includes("удовлетвор")
  ) {
    return "Требуется ремонт";
  }
  if (s.includes("косметич") || s.includes("нормальн")) return "Косметический";
  if (s.includes("евро") || s.includes("хорош")) return "Евро";
  if (s.includes("дизайнер") || s.includes("отличн")) return "Дизайнерский";
  return raw.trim();
}

export function filterRows(
  rows: readonly SnapshotRow[],
  state: FilterState,
): SnapshotRow[] {
  const wallSet = state.houseTypes.length > 0 ? new Set(state.houseTypes) : null;
  const repairSet = state.repairs.length > 0 ? new Set(state.repairs) : null;

  return rows.filter((l) => {
    if (state.adIdQuery && l.ad_id !== state.adIdQuery) return false;
    if (state.apartmentComplex && l.apartment_complex !== state.apartmentComplex) return false;
    if (state.geo) {
      if (l.lat == null || l.lon == null) return false;
      if (distanceToGeoFilterMeters({ lat: l.lat, lon: l.lon }, state.geo) > state.geo.radiusMeters) {
        return false;
      }
    }
    if (state.textQuery && !matchesTextQuery(l, state.textQuery)) return false;
    if (state.rooms !== "all") {
      const r = Number(state.rooms);
      if (r === 4 ? l.rooms < 4 : l.rooms !== r) return false;
    }
    if (state.cond === "sec" && l.is_new_build) return false;
    if (state.cond === "new" && !l.is_new_build) return false;
    if (state.propertyType === "flats" && l.is_business_apartment) return false;
    if (state.propertyType === "business_apartments" && !l.is_business_apartment) return false;
    if (state.source !== "all" && (l.source ?? "kufar") !== state.source) return false;
    if (state.district !== "all" && l.district !== state.district) return false;
    if (state.minPrice !== null && (l.price_usd === null || l.price_usd < state.minPrice)) return false;
    if (state.maxPrice !== null && (l.price_usd === null || l.price_usd > state.maxPrice)) return false;
    if (state.minArea !== null && l.area_total < state.minArea) return false;
    if (state.maxArea !== null && l.area_total > state.maxArea) return false;
    if (state.minYear !== null && (l.year_built === null || l.year_built < state.minYear)) return false;
    if (state.maxMetro < 99 && (l.metro_walk_min === null || l.metro_walk_min > state.maxMetro)) return false;
    if (state.minDiscount > 0 && (l.peer_discount_pct === null || l.peer_discount_pct < state.minDiscount)) return false;
    if (wallSet) {
      const canonicalWall = canonicalizeWallType(l.house_type);
      if (!canonicalWall || !wallSet.has(canonicalWall)) return false;
    }
    if (repairSet) {
      const canonicalRepair = canonicalizeRepairType(l.flat_repair);
      if (!canonicalRepair || !repairSet.has(canonicalRepair)) return false;
    }
    if (state.onlyDrops && l.total_drop_usd >= 0) return false;
    if (state.notFirst && l.floor !== null && l.floor <= 1) return false;
    if (state.notLast && l.floor !== null && l.total_floors !== null && l.floor >= l.total_floors) return false;
    return true;
  });
}

export function applyFiltersAndSort(
  rows: readonly SnapshotRow[],
  state: FilterState,
): SnapshotRow[] {
  const filtered = filterRows(rows, state);

  return filtered.sort((a, b) => {
    let diff = 0;
    if (state.sort === "discount") {
      diff = (b.peer_discount_pct ?? -999) - (a.peer_discount_pct ?? -999);
    } else if (state.sort === "drop") {
      diff = dropRatio(a) - dropRatio(b);
      if (diff === 0) diff = a.total_drop_usd - b.total_drop_usd;
    } else if (state.sort === "price") {
      diff = (a.price_usd ?? Number.MAX_SAFE_INTEGER) - (b.price_usd ?? Number.MAX_SAFE_INTEGER);
    } else if (state.sort === "dom") {
      diff = b.cdom_days - a.cdom_days;
    } else if (state.sort === "distance" && state.geo) {
      const distA =
        a.lat != null && a.lon != null
          ? distanceToGeoFilterMeters({ lat: a.lat, lon: a.lon }, state.geo)
          : Number.MAX_SAFE_INTEGER;
      const distB =
        b.lat != null && b.lon != null
          ? distanceToGeoFilterMeters({ lat: b.lat, lon: b.lon }, state.geo)
          : Number.MAX_SAFE_INTEGER;
      diff = distA - distB;
    } else {
      diff = b.deal_score - a.deal_score;
    }
    return diff !== 0 ? diff : a.ad_id.localeCompare(b.ad_id);
  });
}

export function computeSummaryMetrics(rows: readonly SnapshotRow[]): SummaryMetrics {
  const ppsmVals: number[] = [];
  const priceVals: number[] = [];
  const dropVals: number[] = [];
  const cdomVals: number[] = [];
  let discount10PlusCount = 0;

  for (const r of rows) {
    const validMarket = isValidMarketPpsm(r.price_usd, r.area_total);
    if (validMarket && r.ppsm !== null && r.ppsm > 0) ppsmVals.push(r.ppsm);
    if (validMarket && r.price_usd !== null && r.price_usd > 0) priceVals.push(r.price_usd);
    if (r.total_drop_usd < 0) dropVals.push(r.total_drop_usd);
    cdomVals.push(r.cdom_days);
    if (r.peer_discount_pct !== null && r.peer_discount_pct >= 10) discount10PlusCount++;
  }

  const medPpsm = median(ppsmVals);
  const avgPpsm =
    ppsmVals.length > 0
      ? Math.round(ppsmVals.reduce((s, v) => s + v, 0) / ppsmVals.length)
      : null;
  const avgPriceUsd =
    priceVals.length > 0
      ? Math.round(priceVals.reduce((s, v) => s + v, 0) / priceVals.length)
      : null;
  const medDrop = median(dropVals);
  const medCdom = median(cdomVals);

  return {
    totalCount: rows.length,
    medianPpsm: medPpsm !== null ? Math.round(medPpsm) : null,
    avgPpsm,
    avgPriceUsd,
    dropCount: dropVals.length,
    medianDropUsd: medDrop !== null ? Math.round(medDrop) : null,
    medianCdomDays: medCdom !== null ? Math.round(medCdom) : null,
    discount10PlusCount,
  };
}

export function getActiveFilterTags(state: FilterState): ActiveFilterTag[] {
  const tags: ActiveFilterTag[] = [];
  if (state.adIdQuery) {
    tags.push({
      id: "adId",
      label: `#${state.adIdQuery}`,
      clear: (s) => ({ ...s, adIdQuery: null }),
    });
  }
  if (state.apartmentComplex) {
    tags.push({
      id: "complex",
      label: state.apartmentComplex,
      clear: (s) => ({ ...s, apartmentComplex: null }),
    });
  }
  if (state.geo) {
    tags.push({
      id: "geo",
      label: `${state.geo.label} · ≤${formatRadiusLabel(state.geo.radiusMeters)}`,
      clear: (s) => ({
        ...s,
        geo: null,
        sort: s.sort === "distance" ? "score" : s.sort,
      }),
    });
  }
  if (state.textQuery) {
    tags.push({
      id: "textQuery",
      label: `«${state.textQuery}»`,
      clear: (s) => ({ ...s, textQuery: "" }),
    });
  }
  if (state.propertyType === "business_apartments") {
    tags.push({
      id: "propertyType",
      label: "Бизнес-апартаменты",
      clear: (s) => ({ ...s, propertyType: "flats" }),
    });
  } else if (state.propertyType === "all") {
    tags.push({
      id: "propertyType",
      label: "Квартиры + апартаменты",
      clear: (s) => ({ ...s, propertyType: "flats" }),
    });
  }
  if (state.source !== "all") {
    tags.push({
      id: "source",
      label: state.source === "realt" ? "Realt.by" : "Kufar",
      clear: (s) => ({ ...s, source: "all" }),
    });
  }
  if (state.district !== "all") {
    tags.push({
      id: "district",
      label: state.district,
      clear: (s) => ({ ...s, district: "all" }),
    });
  }
  if (state.minPrice !== null || state.maxPrice !== null) {
    const label =
      state.minPrice !== null && state.maxPrice !== null
        ? `${fmtCompactUsd(state.minPrice)}–${fmtCompactUsd(state.maxPrice)}`
        : state.minPrice !== null
          ? `от ${fmtCompactUsd(state.minPrice)}`
          : `до ${fmtCompactUsd(state.maxPrice!)}`;
    tags.push({
      id: "price",
      label,
      clear: (s) => ({ ...s, minPrice: null, maxPrice: null }),
    });
  }
  if (state.minArea !== null || state.maxArea !== null) {
    tags.push({
      id: "area",
      label: `${state.minArea ?? "…"}–${state.maxArea ?? "…"} м²`,
      clear: (s) => ({ ...s, minArea: null, maxArea: null }),
    });
  }
  if (state.minYear !== null) {
    tags.push({
      id: "year",
      label: `от ${state.minYear} г.`,
      clear: (s) => ({ ...s, minYear: null }),
    });
  }
  if (state.maxMetro < 99) {
    tags.push({
      id: "metro",
      label: `метро ≤${state.maxMetro}м`,
      clear: (s) => ({ ...s, maxMetro: 99 }),
    });
  }
  if (state.minDiscount > 0) {
    tags.push({
      id: "discount",
      label: `скидка ≥${state.minDiscount}%`,
      clear: (s) => ({ ...s, minDiscount: 0 }),
    });
  }
  for (const h of state.houseTypes) {
    tags.push({
      id: `wall:${h}`,
      label: WALL_OPTIONS.find((w) => w.value === h)?.label ?? h,
      clear: (s) => ({ ...s, houseTypes: s.houseTypes.filter((x) => x !== h) }),
    });
  }
  for (const r of state.repairs) {
    tags.push({
      id: `repair:${r}`,
      label: REPAIR_OPTIONS.find((o) => o.value === r)?.label ?? r,
      clear: (s) => ({ ...s, repairs: s.repairs.filter((x) => x !== r) }),
    });
  }
  if (state.onlyDrops) {
    tags.push({
      id: "onlyDrops",
      label: "со снижением",
      clear: (s) => ({ ...s, onlyDrops: false }),
    });
  }
  if (state.notFirst) {
    tags.push({
      id: "notFirst",
      label: "не 1-й",
      clear: (s) => ({ ...s, notFirst: false }),
    });
  }
  if (state.notLast) {
    tags.push({
      id: "notLast",
      label: "не посл.",
      clear: (s) => ({ ...s, notLast: false }),
    });
  }
  return tags;
}

export type DisplaySnapshotRow = SnapshotRow & {
  readonly duplicateCount?: number;
  readonly clusterSources?: readonly ListingSource[];
  readonly collapsedSiblings?: readonly SnapshotRow[];
};

type MutableDisplayRow = SnapshotRow & {
  duplicateCount?: number;
  clusterSources?: ListingSource[];
  collapsedSiblings?: SnapshotRow[];
};

function newBuildBuildingKey(address: string | null): string {
  if (!address) return "";
  const norm = normalizeMinskAddress(address);
  if (norm.street_norm) {
    const surname = norm.street_norm.split(" ").pop() ?? norm.street_norm;
    const house = norm.house_norm ? norm.house_norm.replace(/\//g, "к") : "";
    return `${surname}|${house}`;
  }
  return address.trim().toLowerCase();
}

function pricesWithinTwoPercent(a: number | null, b: number | null): boolean {
  if (a === null && b === null) return true;
  if (a === null || b === null) return false;
  if (a <= 0 || b <= 0) return a === b;
  return Math.abs(a - b) / Math.max(a, b) <= 0.02;
}

function mergeIntoExistingRow(
  out: MutableDisplayRow[],
  existing: { index: number; row: MutableDisplayRow },
  incoming: SnapshotRow,
  src: ListingSource,
): void {
  const nextCount = (existing.row.duplicateCount ?? 1) + 1;
  const sources = existing.row.clusterSources ?? [existing.row.source ?? "kufar"];
  if (!sources.includes(src)) {
    sources.push(src);
  }
  const prevPrice = existing.row.price_usd ?? Number.MAX_SAFE_INTEGER;
  const nextPrice = incoming.price_usd ?? Number.MAX_SAFE_INTEGER;
  const prevSiblings = existing.row.collapsedSiblings ?? [];
  const preferIncoming =
    nextPrice < prevPrice ||
    (nextPrice === prevPrice && !existing.row.cover_image_path && Boolean(incoming.cover_image_path));
  if (preferIncoming) {
    const {
      duplicateCount: _dc,
      clusterSources: _cs,
      collapsedSiblings: _sibs,
      ...prevBase
    } = existing.row;
    const replacement: MutableDisplayRow = {
      ...incoming,
      duplicateCount: nextCount,
      clusterSources: sources,
      collapsedSiblings: [...prevSiblings, prevBase],
    };
    out[existing.index] = replacement;
    existing.row = replacement;
  } else {
    existing.row.duplicateCount = nextCount;
    existing.row.clusterSources = sources;
    existing.row.collapsedSiblings = [...prevSiblings, incoming];
  }
}

/**
 * Collapses duplicate rows into a single representative row while preserving sort order:
 * - Secondary listings sharing the same verified `cluster_id` merge into 1 row showing
 *   the lowest price and all participating portals (`clusterSources`, `duplicateCount`).
 * - New-build clones collapse by normalized building (surname + house), rooms, floor,
 *   total_floors, rounded area (±1m²), business-apartment flag, and price within 2% FX jitter.
 * - Cross-portal pairs where one portal marks a recent building as new-build and the other
 *   marks it as secondary also collapse on the same exact structural signature.
 */
export function collapseDuplicateNewBuilds(
  rows: readonly SnapshotRow[],
): DisplaySnapshotRow[] {
  const out: MutableDisplayRow[] = [];
  const seenByAttrKey = new Map<string, Array<{ index: number; row: MutableDisplayRow }>>();
  const seenCluster = new Map<string, { index: number; row: MutableDisplayRow }>();

  for (const row of rows) {
    const src: ListingSource = row.source ?? "kufar";
    const buildingKey = newBuildBuildingKey(row.address);
    const attrKey =
      buildingKey && row.floor !== null
        ? [
            buildingKey,
            row.rooms,
            row.floor,
            row.total_floors ?? "",
            row.is_business_apartment ? 1 : 0,
          ].join("|")
        : null;

    if (!row.is_new_build) {
      const clusterKey = row.cluster_id?.trim();
      if (clusterKey) {
        const existingCluster = seenCluster.get(clusterKey);
        if (existingCluster) {
          mergeIntoExistingRow(out, existingCluster, row, src);
          continue;
        }
      }

      // Cross-portal fallback for exact same flat across Kufar & Realt.by
      // (covers both new-build/secondary splits and unclustered secondary cross-portal pairs)
      if (attrKey) {
        const bucket = seenByAttrKey.get(attrKey);
        const crossPortalMatch = bucket?.find((b) => {
          if ((b.row.source ?? "kufar") === src) return false;
          const maxAreaDiff = b.row.is_new_build ? 1.0 : 0.5;
          return (
            Math.abs(b.row.area_total - row.area_total) <= maxAreaDiff &&
            pricesWithinTwoPercent(b.row.price_usd, row.price_usd)
          );
        });
        if (crossPortalMatch) {
          mergeIntoExistingRow(out, crossPortalMatch, row, src);
          if (clusterKey) {
            seenCluster.set(clusterKey, crossPortalMatch);
          }
          continue;
        }
      }

      const entry: MutableDisplayRow = {
        ...row,
        duplicateCount: 1,
        clusterSources: [src],
      };
      const slot = { index: out.length, row: entry };
      if (clusterKey) {
        seenCluster.set(clusterKey, slot);
      }
      if (attrKey) {
        const bucket = seenByAttrKey.get(attrKey) ?? [];
        bucket.push(slot);
        seenByAttrKey.set(attrKey, bucket);
      }
      out.push(entry);
      continue;
    }

    const nbKey =
      attrKey ??
      [
        buildingKey,
        row.rooms,
        row.floor ?? "",
        row.total_floors ?? "",
        row.is_business_apartment ? 1 : 0,
      ].join("|");

    const bucket = seenByAttrKey.get(nbKey) ?? [];
    const existing = bucket.find(
      (b) =>
        (b.row.is_new_build || (b.row.source ?? "kufar") !== src) &&
        Math.abs(b.row.area_total - row.area_total) <= 1.0 &&
        pricesWithinTwoPercent(b.row.price_usd, row.price_usd),
    );
    if (existing) {
      mergeIntoExistingRow(out, existing, row, src);
    } else {
      const entry: MutableDisplayRow = {
        ...row,
        duplicateCount: 1,
        clusterSources: [src],
      };
      bucket.push({ index: out.length, row: entry });
      seenByAttrKey.set(nbKey, bucket);
      out.push(entry);
    }
  }

  return out;
}

export function extractDistricts(rows: readonly SnapshotRow[]): string[] {
  const set = new Set<string>();
  for (const r of rows) {
    if (r.district) set.add(r.district);
  }
  return [...set].sort((a, b) => a.localeCompare(b, "ru"));
}
