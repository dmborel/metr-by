import { z } from "zod";

export const SnapshotKeySchema = z.enum(["r1_sec", "r1_new", "r2", "r3", "r4plus"]);

export const AllSnapshotKeySchema = z.enum([
  "r1_sec",
  "r1_new",
  "r2",
  "r3",
  "r4plus",
  "daily_stats",
  "price_events_90d",
]);

export const ListingSourceSchema = z.enum(["kufar", "realt"]);

export const ListingStateEntrySchema = z.object({
  ad_id: z.string(),
  source: ListingSourceSchema.default("kufar"),
  price_usd: z.number().int().nullable(),
  first_price_usd: z.number().int().nullable(),
  payload_hash: z.string(),
  cluster_id: z.string(),
  first_seen_at: z.string(),
  consecutive_misses: z.number().int().nonnegative(),
  has_price_history: z.boolean().optional(),
});

export type ListingStateEntry = z.infer<typeof ListingStateEntrySchema>;

export const RentBenchmarkSchema = z.object({
  district: z.string(),
  rooms: z.number().int().min(1).max(5),
  median_rent_usd: z.number().int().positive(),
  median_rent_per_m2: z.number().positive(),
  sample_size: z.number().int().positive(),
  updated_at: z.string(),
});

export const InternalStateResponseSchema = z.object({
  generated_at: z.string(),
  active_count: z.number().int().nonnegative(),
  listings: z.array(ListingStateEntrySchema),
  rent_benchmarks: z.array(RentBenchmarkSchema),
});

export type InternalStateResponse = z.infer<typeof InternalStateResponseSchema>;

export const IngestListingDeltaSchema = z.object({
  ad_id: z.string(),
  source: ListingSourceSchema.default("kufar"),
  ad_link: z.string(),
  cluster_id: z.string(),
  status: z.enum(["active", "inactive"]).default("active"),
  price_usd: z.number().int().nullable(),
  price_byn: z.number().int().nullable().default(null),
  currency: z.string().nullable().default(null),
  first_price_usd: z.number().int().nullable().optional(),
  rooms: z.number().int().min(1).max(5),
  area_total: z.number().positive(),
  area_snb: z.number().positive().nullable().default(null),
  area_living: z.number().positive().nullable(),
  area_kitchen: z.number().positive().nullable(),
  floor: z.number().int().nullable(),
  total_floors: z.number().int().nullable(),
  year_built: z.number().int().nullable(),
  is_new_build: z.boolean(),
  is_business_apartment: z.boolean().default(false),
  house_type: z.string().nullable().default(null),
  flat_repair: z.string().nullable().default(null),
  ceiling_height: z.string().nullable().default(null),
  balcony: z.string().nullable().default(null),
  bathroom: z.string().nullable().default(null),
  district: z.string().nullable(),
  microdistrict: z.string().nullable().default(null),
  apartment_complex: z.string().nullable().default(null),
  distance_to_center_km: z.number().nonnegative().nullable().default(null),
  address: z.string().nullable(),
  yandex_building_key: z.string().nullable(),
  lat: z.number().nullable(),
  lon: z.number().nullable(),
  metro_station: z.string().nullable(),
  metro_walk_min: z.number().int().nullable(),
  subject: z.string(),
  body_short: z.string().nullable(),
  cover_image_path: z.string().nullable(),
  image_paths_json: z.string(),
  company_ad: z.boolean(),
  account_id: z.string().nullable(),
  seller_name: z.string().nullable().default(null),
  trademark: z.string().nullable().default(null),
  vat_number: z.string().nullable(),
  deal_score: z.number().int().min(0).max(100),
  peer_discount_pct: z.number().nullable(),
  gross_yield_pct: z.number().nullable(),
  payback_years: z.number().nullable(),
  list_time: z.string(),
  first_seen_at: z.string(),
  last_seen_at: z.string(),
  payload_hash: z.string(),
});

export type IngestListingDelta = z.infer<typeof IngestListingDeltaSchema>;

export const IngestClusterSchema = z.object({
  cluster_id: z.string(),
  canonical_ad_id: z.string(),
  first_seen_at: z.string(),
  member_count: z.number().int().positive(),
  min_price_usd: z.number().int().nullable(),
  max_price_usd: z.number().int().nullable(),
  updated_at: z.string(),
});

export type IngestCluster = z.infer<typeof IngestClusterSchema>;

export const IngestPriceEventSchema = z.object({
  ad_id: z.string(),
  cluster_id: z.string(),
  observed_at: z.string(),
  prev_price_usd: z.number().int().positive(),
  new_price_usd: z.number().int().positive(),
  delta_usd: z.number().int(),
  delta_pct: z.number(),
  is_alert_worthy: z.boolean(),
  is_backfill: z.boolean().optional(),
});

export type IngestPriceEvent = z.infer<typeof IngestPriceEventSchema>;

export const IngestAiVerdictSchema = z.object({
  ad_id: z.string(),
  payload_hash: z.string(),
  model: z.string(),
  verdict: z.enum(["strong_buy", "good_deal", "fair", "caution", "avoid"]),
  summary: z.string(),
  pros: z.array(z.string()),
  cons: z.array(z.string()),
  red_flags: z.array(z.string()),
  renovation_tier: z.enum(["shell", "needs_work", "livable", "modern", "designer", "unknown"]),
  analyzed_at: z.string(),
});

export type IngestAiVerdict = z.infer<typeof IngestAiVerdictSchema>;

export const IngestChunkRequestSchema = z.object({
  run_id: z.string(),
  run_type: z.enum(["incremental", "full_sharded", "rent_weekly"]),
  status: z.enum(["ok", "partial", "failed"]),
  shards_completed: z.number().int().nonnegative(),
  shards_expected: z.number().int().nonnegative(),
  ads_fetched: z.number().int().nonnegative().default(0),
  started_at: z.string().optional(),
  finished_at: z.string().optional(),
  is_final_chunk: z.boolean().default(false),
  reconcile_source: z.enum(["kufar", "realt", "all"]).default("kufar"),
  listings: z.array(IngestListingDeltaSchema).max(250).default([]),
  clusters: z.array(IngestClusterSchema).default([]),
  price_events: z.array(IngestPriceEventSchema).default([]),
  ai_verdicts: z.array(IngestAiVerdictSchema).default([]),
  seen_ad_ids: z.array(z.string()).optional(),
  rent_benchmarks: z.array(RentBenchmarkSchema).optional(),
  rebuild_snapshots: z.boolean().optional(),
  snapshots: z
    .array(
      z.object({
        key: AllSnapshotKeySchema,
        body: z.string(),
        updated_at: z.string(),
      }),
    )
    .optional(),
});

export type IngestChunkRequest = z.infer<typeof IngestChunkRequestSchema>;

export const IngestChunkResponseSchema = z.object({
  ok: z.literal(true),
  run_id: z.string(),
  listings_upserted: z.number().int().nonnegative(),
  price_events_inserted: z.number().int().nonnegative(),
  snapshots_updated: z.number().int().nonnegative(),
  listings_inactivated: z.number().int().nonnegative(),
});

export type IngestChunkResponse = z.infer<typeof IngestChunkResponseSchema>;

export const DedupClusterAssignmentSchema = z.object({
  ad_id: z.string().min(1),
  cluster_id: z.string().min(1),
});

export type DedupClusterAssignment = z.infer<typeof DedupClusterAssignmentSchema>;

export const DedupApplyRequestSchema = z.object({
  assignments: z.array(DedupClusterAssignmentSchema).max(500).default([]),
  clusters: z.array(IngestClusterSchema).max(500).default([]),
  rebuild_snapshots: z.boolean().default(false),
});

export type DedupApplyRequest = z.infer<typeof DedupApplyRequestSchema>;

export const DedupApplyResponseSchema = z.object({
  ok: z.literal(true),
  listings_updated: z.number().int().nonnegative(),
  clusters_upserted: z.number().int().nonnegative(),
  snapshots_updated: z.number().int().nonnegative(),
});

export type DedupApplyResponse = z.infer<typeof DedupApplyResponseSchema>;
