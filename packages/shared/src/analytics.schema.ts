import { z } from "zod";

export const ANALYTICS_SNAPSHOT_KEY = "analytics_v1" as const;

export const AnalyticsSegmentSchema = z.enum(["flats", "business_apartments"]);
export type AnalyticsSegment = z.infer<typeof AnalyticsSegmentSchema>;

export const AnalyticsBuildTypeSchema = z.enum(["all", "secondary", "new_build"]);
export type AnalyticsBuildType = z.infer<typeof AnalyticsBuildTypeSchema>;

export const AnalyticsSourceSchema = z.enum(["all", "kufar", "realt"]);
export type AnalyticsSource = z.infer<typeof AnalyticsSourceSchema>;

export const AnalyticsCohortSchema = z.enum(["0-14d", "15-30d", "31-60d", "60+d"]);
export type AnalyticsCohort = z.infer<typeof AnalyticsCohortSchema>;

export const AnalyticsBucketSchema = z.enum(["closed_7d", "active"]);
export type AnalyticsBucket = z.infer<typeof AnalyticsBucketSchema>;

export const AnalyticsAbsorptionDimensionSchema = z.enum(["rooms", "build_type", "district"]);
export type AnalyticsAbsorptionDimension = z.infer<typeof AnalyticsAbsorptionDimensionSchema>;

const IsoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD");
const YearMonthSchema = z.string().regex(/^\d{4}-\d{2}$/, "Expected YYYY-MM");
const NonNegativeIntSchema = z.number().int().nonnegative();
const PositivePpsmSchema = z.number().finite().positive();

export const PriceIndexMonthlyRowSchema = z.object({
  month: YearMonthSchema,
  segment: AnalyticsSegmentSchema,
  build_type: AnalyticsBuildTypeSchema,
  source: AnalyticsSourceSchema,
  median_ppsm: PositivePpsmSchema,
  p25_ppsm: PositivePpsmSchema,
  p75_ppsm: PositivePpsmSchema,
  mom_pct: z.number().finite().nullable(),
  yoy_pct: z.number().finite().nullable(),
  listing_count: NonNegativeIntSchema,
});
export type PriceIndexMonthlyRow = z.infer<typeof PriceIndexMonthlyRowSchema>;

export const DailySupplyPulseRowSchema = z.object({
  snapshot_date: IsoDateSchema,
  segment: AnalyticsSegmentSchema,
  build_type: AnalyticsBuildTypeSchema,
  source: AnalyticsSourceSchema,
  active_count: NonNegativeIntSchema,
  new_count: NonNegativeIntSchema,
  closed_count: NonNegativeIntSchema,
  net_change: z.number().int(),
  median_ppsm: PositivePpsmSchema.nullable(),
});
export type DailySupplyPulseRow = z.infer<typeof DailySupplyPulseRowSchema>;

export const DailyPriceCutVelocityRowSchema = z.object({
  snapshot_date: IsoDateSchema,
  segment: AnalyticsSegmentSchema,
  build_type: AnalyticsBuildTypeSchema,
  source: AnalyticsSourceSchema,
  cuts_count: NonNegativeIntSchema,
  rolling_7d_avg_cuts: z.number().finite().nonnegative().nullable(),
  median_cut_usd: z.number().finite().nullable(),
  median_cut_pct: z.number().finite().nullable(),
  drops_count: NonNegativeIntSchema,
  raises_count: NonNegativeIntSchema,
});
export type DailyPriceCutVelocityRow = z.infer<typeof DailyPriceCutVelocityRowSchema>;

export const BiggestDailyDropRowSchema = z.object({
  snapshot_date: IsoDateSchema.optional(),
  ad_id: z.string().min(1),
  source: z.enum(["kufar", "realt"]),
  segment: AnalyticsSegmentSchema,
  is_new_build: z.boolean(),
  rooms: z.number().int().min(1).max(10),
  area_total: z.number().finite().positive(),
  address: z.string().nullable(),
  district: z.string().nullable(),
  prev_price_usd: z.number().finite().positive(),
  new_price_usd: z.number().finite().positive(),
  cut_usd: z.number().finite().negative(),
  cut_pct: z.number().finite().negative(),
  ppsm: PositivePpsmSchema.nullable(),
});
export type BiggestDailyDropRow = z.infer<typeof BiggestDailyDropRowSchema>;

export const WeeklyAbsorptionRowSchema = z.object({
  segment: AnalyticsSegmentSchema,
  build_type: AnalyticsBuildTypeSchema,
  source: AnalyticsSourceSchema,
  dimension_type: AnalyticsAbsorptionDimensionSchema,
  dimension_key: z.string().min(1),
  active_start_7d: NonNegativeIntSchema,
  closed_7d: NonNegativeIntSchema,
  absorption_rate_pct: z.number().finite().nonnegative().nullable(),
});
export type WeeklyAbsorptionRow = z.infer<typeof WeeklyAbsorptionRowSchema>;

export const CdomDiscountCohortRowSchema = z.object({
  segment: AnalyticsSegmentSchema,
  build_type: AnalyticsBuildTypeSchema,
  source: AnalyticsSourceSchema,
  cohort: AnalyticsCohortSchema,
  bucket: AnalyticsBucketSchema,
  listing_count: NonNegativeIntSchema,
  median_cdom_days: z.number().finite().nonnegative().nullable(),
  median_discount_usd: z.number().finite().nullable(),
  median_discount_pct: z.number().finite().nullable(),
});
export type CdomDiscountCohortRow = z.infer<typeof CdomDiscountCohortRowSchema>;

export const AnalyticsPayloadSchema = z.object({
  version: z.literal(1),
  generated_at: z.string().min(1),
  as_of_date: IsoDateSchema,
  price_index_monthly: z.array(PriceIndexMonthlyRowSchema),
  daily_supply_pulse: z.array(DailySupplyPulseRowSchema),
  daily_price_cut_velocity: z.array(DailyPriceCutVelocityRowSchema),
  biggest_daily_drops: z.array(BiggestDailyDropRowSchema).max(1000),
  weekly_absorption: z.array(WeeklyAbsorptionRowSchema),
  cdom_discount_curve: z.array(CdomDiscountCohortRowSchema),
});
export type AnalyticsPayload = z.infer<typeof AnalyticsPayloadSchema>;

export const AnalyticsSyncResponseSchema = z.object({
  ok: z.literal(true),
  key: z.literal(ANALYTICS_SNAPSHOT_KEY),
  as_of_date: IsoDateSchema,
  updated_at: z.string().min(1),
  bytes: NonNegativeIntSchema,
});
export type AnalyticsSyncResponse = z.infer<typeof AnalyticsSyncResponseSchema>;
