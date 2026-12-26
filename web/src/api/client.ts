import {
  AnalyticsPayloadSchema,
  decodeColumnarSnapshot,
  kufarThumbUrl,
  type AnalyticsPayload,
  type ColumnarSnapshot,
  type GeocodeResponse,
  type ListingSource,
  type SnapshotKey,
  type SnapshotRow,
} from "@metr-by/shared";

const REALT_IMAGE_HOST_RE = /^https:\/\/(?:cdn\.|static\.)?realt\.by\//i;

export function listingThumbUrl(imagePath: string): string {
  if (REALT_IMAGE_HOST_RE.test(imagePath)) {
    return `/api/img?u=${encodeURIComponent(imagePath)}`;
  }
  return kufarThumbUrl(imagePath);
}

export function listingFullUrl(imagePath: string): string {
  if (REALT_IMAGE_HOST_RE.test(imagePath)) {
    return `/api/img?u=${encodeURIComponent(imagePath)}`;
  }
  if (/^https?:\/\//i.test(imagePath)) {
    return imagePath;
  }
  return `https://rms.kufar.by/v1/gallery/${imagePath}`;
}

export interface ListingDetailRecord {
  readonly listing: {
    readonly ad_id: string;
    readonly source?: ListingSource;
    readonly ad_link: string;
    readonly cluster_id: string;
    readonly status: string;
    readonly price_usd: number | null;
    readonly first_price_usd?: number | null;
    readonly rooms: number;
    readonly area_total: number;
    readonly area_snb: number | null;
    readonly area_living: number | null;
    readonly area_kitchen: number | null;
    readonly floor: number | null;
    readonly total_floors: number | null;
    readonly year_built: number | null;
    readonly is_new_build: number;
    readonly is_business_apartment?: number;
    readonly house_type: string | null;
    readonly flat_repair: string | null;
    readonly balcony: string | null;
    readonly district: string | null;
    readonly microdistrict: string | null;
    readonly apartment_complex: string | null;
    readonly address: string | null;
    readonly yandex_building_key?: string | null;
    readonly lat?: number | null;
    readonly lon?: number | null;
    readonly metro_station: string | null;
    readonly metro_walk_min: number | null;
    readonly subject: string;
    readonly body_short: string | null;
    readonly image_paths_json: string;
    readonly seller_name: string | null;
    readonly trademark: string | null;
    readonly deal_score: number;
    readonly peer_discount_pct: number | null;
    readonly first_seen_at: string;
  };
  readonly price_history: readonly {
    readonly observed_at: string;
    readonly prev_price_usd: number;
    readonly new_price_usd: number;
    readonly delta_usd: number;
    readonly delta_pct: number;
    readonly is_alert_worthy: number;
  }[];
  readonly cluster_siblings: readonly {
    readonly ad_id: string;
    readonly source?: ListingSource;
    readonly ad_link: string;
    readonly price_usd: number | null;
    readonly status: string;
    readonly company_ad: number;
    readonly first_seen_at: string;
    readonly last_seen_at: string;
  }[];
  readonly ai_verdict: {
    readonly verdict: string;
    readonly summary: string;
    readonly pros_json: string;
    readonly cons_json: string;
    readonly red_flags_json: string;
    readonly renovation_tier: string;
    readonly analyzed_at: string;
  } | null;
}

const ALL_SHARDS: readonly SnapshotKey[] = ["r1_sec", "r1_new", "r2", "r3", "r4plus"];
const SNAPSHOT_SCHEMA_VERSION = 8;

const shardCache = new Map<SnapshotKey, { rows: SnapshotRow[]; updatedAt: string }>();

export function clearSnapshotCache(): void {
  shardCache.clear();
}

export async function loadSnapshotShard(
  key: SnapshotKey,
  fetcher: typeof fetch = fetch,
): Promise<{ rows: SnapshotRow[]; updatedAt: string | null }> {
  const cached = shardCache.get(key);
  if (cached) return cached;

  const isLocal =
    typeof location !== "undefined" &&
    (location.hostname === "127.0.0.1" || location.hostname === "localhost");
  const res = await fetcher(
    `/api/snapshot/${key}?v=${SNAPSHOT_SCHEMA_VERSION}`,
    isLocal ? { cache: "no-store" } : undefined,
  );
  if (res.status === 404) {
    return { rows: [], updatedAt: null };
  }
  if (!res.ok) {
    throw new Error(`Snapshot ${key} failed (${res.status})`);
  }
  const snap = (await res.json()) as ColumnarSnapshot;
  const rows = decodeColumnarSnapshot(snap);
  const entry = { rows, updatedAt: snap.generated_at };
  shardCache.set(key, entry);
  return entry;
}

export async function loadAllSnapshots(
  fetcher: typeof fetch = fetch,
): Promise<{ rows: SnapshotRow[]; updatedAt: string | null }> {
  const results = await Promise.all(ALL_SHARDS.map((k) => loadSnapshotShard(k, fetcher)));
  const rows: SnapshotRow[] = [];
  let latestUpdated: string | null = null;
  for (const r of results) {
    rows.push(...r.rows);
    if (r.updatedAt && (!latestUpdated || r.updatedAt > latestUpdated)) {
      latestUpdated = r.updatedAt;
    }
  }
  return { rows, updatedAt: latestUpdated };
}

export async function fetchListingDetail(
  adId: string,
  fetcher: typeof fetch = fetch,
): Promise<ListingDetailRecord> {
  const res = await fetcher(`/api/listing/${encodeURIComponent(adId)}`);
  if (!res.ok) {
    throw new Error(`Listing ${adId} failed (${res.status})`);
  }
  return (await res.json()) as ListingDetailRecord;
}

export async function fetchGeocodeSuggestions(
  query: string,
  signal?: AbortSignal,
  fetcher: typeof fetch = fetch,
): Promise<GeocodeResponse> {
  const trimmed = query.trim();
  if (trimmed.length < 3) {
    return { suggestions: [] };
  }
  const res = await fetcher(`/api/geocode?q=${encodeURIComponent(trimmed)}&v=4`, { signal });
  if (!res.ok) {
    return { suggestions: [], degraded: true };
  }
  return (await res.json()) as GeocodeResponse;
}

export type AnalyticsFetchResult =
  | { readonly status: "ok"; readonly data: AnalyticsPayload }
  | { readonly status: "empty" };

export async function fetchAnalytics(
  fetcher: typeof fetch = fetch,
): Promise<AnalyticsFetchResult> {
  const res = await fetcher("/api/analytics");
  if (res.status === 404) {
    return { status: "empty" };
  }
  if (!res.ok) {
    throw new Error(`Analytics failed (${res.status})`);
  }
  const parsed = AnalyticsPayloadSchema.parse(await res.json());
  return { status: "ok", data: parsed };
}
