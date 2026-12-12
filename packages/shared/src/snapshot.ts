import type { ListingSource, SnapshotKey, UsdDollars } from "./types.js";

export interface SnapshotRow {
  readonly ad_id: string;
  readonly source?: ListingSource;
  readonly cluster_id: string;
  readonly price_usd: UsdDollars | null;
  readonly ppsm: number | null;
  readonly rooms: number;
  readonly area_total: number;
  readonly floor: number | null;
  readonly total_floors: number | null;
  readonly year_built: number | null;
  readonly is_new_build: boolean;
  readonly is_business_apartment?: boolean;
  readonly district: string | null;
  readonly microdistrict: string | null;
  readonly apartment_complex?: string | null;
  readonly address: string | null;
  readonly lat?: number | null;
  readonly lon?: number | null;
  readonly house_type: string | null;
  readonly flat_repair: string | null;
  readonly metro_station: string | null;
  readonly metro_walk_min: number | null;
  readonly cdom_days: number;
  readonly deal_score: number;
  readonly peer_discount_pct: number | null;
  readonly total_drop_usd: number;
  readonly gross_yield_pct: number | null;
  readonly cover_image_path: string | null;
  readonly ai_verdict: string | null;
}

export interface ColumnarSnapshot {
  readonly key: SnapshotKey;
  readonly generated_at: string;
  readonly count: number;
  readonly columns: {
    readonly ad_id: string[];
    readonly source?: ListingSource[];
    readonly cluster_id: string[];
    readonly price_usd: (number | null)[];
    readonly ppsm: (number | null)[];
    readonly rooms: number[];
    readonly area_total: number[];
    readonly floor: (number | null)[];
    readonly total_floors: (number | null)[];
    readonly year_built: (number | null)[];
    readonly is_new_build: (0 | 1)[];
    readonly is_business_apartment?: (0 | 1)[];
    readonly district: (string | null)[];
    readonly microdistrict?: (string | null)[];
    readonly apartment_complex?: (string | null)[];
    readonly address?: (string | null)[];
    readonly lat?: (number | null)[];
    readonly lon?: (number | null)[];
    readonly house_type?: (string | null)[];
    readonly flat_repair?: (string | null)[];
    readonly metro_station: (string | null)[];
    readonly metro_walk_min: (number | null)[];
    readonly cdom_days: number[];
    readonly deal_score: number[];
    readonly peer_discount_pct: (number | null)[];
    readonly total_drop_usd?: number[];
    readonly gross_yield_pct: (number | null)[];
    readonly cover_image_path: (string | null)[];
    readonly ai_verdict: (string | null)[];
  };
}

export function encodeColumnarSnapshot(
  key: SnapshotKey,
  rows: readonly SnapshotRow[],
  generatedAt: string,
): ColumnarSnapshot {
  const columns: Required<ColumnarSnapshot["columns"]> = {
    ad_id: [],
    source: [],
    cluster_id: [],
    price_usd: [],
    ppsm: [],
    rooms: [],
    area_total: [],
    floor: [],
    total_floors: [],
    year_built: [],
    is_new_build: [],
    is_business_apartment: [],
    district: [],
    microdistrict: [],
    apartment_complex: [],
    address: [],
    lat: [],
    lon: [],
    house_type: [],
    flat_repair: [],
    metro_station: [],
    metro_walk_min: [],
    cdom_days: [],
    deal_score: [],
    peer_discount_pct: [],
    total_drop_usd: [],
    gross_yield_pct: [],
    cover_image_path: [],
    ai_verdict: [],
  };

  for (const r of rows) {
    columns.ad_id.push(r.ad_id);
    columns.source.push(r.source ?? "kufar");
    columns.cluster_id.push(r.cluster_id);
    columns.price_usd.push(r.price_usd);
    columns.ppsm.push(r.ppsm);
    columns.rooms.push(r.rooms);
    columns.area_total.push(r.area_total);
    columns.floor.push(r.floor);
    columns.total_floors.push(r.total_floors);
    columns.year_built.push(r.year_built);
    columns.is_new_build.push(r.is_new_build ? 1 : 0);
    columns.is_business_apartment.push(r.is_business_apartment ? 1 : 0);
    columns.district.push(r.district);
    columns.microdistrict.push(r.microdistrict);
    columns.apartment_complex.push(r.apartment_complex ?? null);
    columns.address.push(r.address);
    columns.lat.push(r.lat ?? null);
    columns.lon.push(r.lon ?? null);
    columns.house_type.push(r.house_type);
    columns.flat_repair.push(r.flat_repair);
    columns.metro_station.push(r.metro_station);
    columns.metro_walk_min.push(r.metro_walk_min);
    columns.cdom_days.push(r.cdom_days);
    columns.deal_score.push(r.deal_score);
    columns.peer_discount_pct.push(r.peer_discount_pct);
    columns.total_drop_usd.push(r.total_drop_usd);
    columns.gross_yield_pct.push(r.gross_yield_pct);
    columns.cover_image_path.push(r.cover_image_path);
    columns.ai_verdict.push(r.ai_verdict);
  }

  return {
    key,
    generated_at: generatedAt,
    count: rows.length,
    columns,
  };
}

export function decodeColumnarSnapshot(snap: ColumnarSnapshot): SnapshotRow[] {
  const { columns: c, count } = snap;
  const rows: SnapshotRow[] = new Array(count);

  for (let i = 0; i < count; i++) {
    rows[i] = {
      ad_id: c.ad_id[i]!,
      source: c.source?.[i] ?? "kufar",
      cluster_id: c.cluster_id[i]!,
      price_usd: (c.price_usd[i] ?? null) as UsdDollars | null,
      ppsm: c.ppsm[i] ?? null,
      rooms: c.rooms[i]!,
      area_total: c.area_total[i]!,
      floor: c.floor[i] ?? null,
      total_floors: c.total_floors[i] ?? null,
      year_built: c.year_built[i] ?? null,
      is_new_build: c.is_new_build[i] === 1,
      is_business_apartment: c.is_business_apartment?.[i] === 1,
      district: c.district[i] ?? null,
      microdistrict: c.microdistrict?.[i] ?? null,
      apartment_complex: c.apartment_complex?.[i] ?? null,
      address: c.address?.[i] ?? null,
      lat: c.lat?.[i] ?? null,
      lon: c.lon?.[i] ?? null,
      house_type: c.house_type?.[i] ?? null,
      flat_repair: c.flat_repair?.[i] ?? null,
      metro_station: c.metro_station[i] ?? null,
      metro_walk_min: c.metro_walk_min[i] ?? null,
      cdom_days: c.cdom_days[i]!,
      deal_score: c.deal_score[i]!,
      peer_discount_pct: c.peer_discount_pct[i] ?? null,
      total_drop_usd: c.total_drop_usd?.[i] ?? 0,
      gross_yield_pct: c.gross_yield_pct[i] ?? null,
      cover_image_path: c.cover_image_path[i] ?? null,
      ai_verdict: c.ai_verdict[i] ?? null,
    };
  }

  return rows;
}
