import { BigQuery } from "@google-cloud/bigquery";
import {
  AnalyticsPayloadSchema,
  type AnalyticsPayload,
  type AnalyticsSyncResponse,
} from "@metr-by/shared";
import type { CollectorConfig } from "../config.js";
import { WorkerClient } from "../sinks/worker-client.js";
import { buildLocalAnalyticsFixture } from "./fixture.js";

type QueryRunner = (sql: string) => Promise<readonly Record<string, unknown>[]>;

function toNumber(v: unknown): number {
  if (typeof v === "number") return v;
  if (typeof v === "string" && v.trim() !== "") return Number(v);
  return 0;
}

function toNullableNumber(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

function toStringVal(v: unknown): string {
  if (typeof v === "string") return v;
  if (v && typeof v === "object" && "value" in v && typeof (v as { value: unknown }).value === "string") {
    return (v as { value: string }).value;
  }
  return String(v ?? "");
}

function toNullableString(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = toStringVal(v).trim();
  return s.length > 0 ? s : null;
}

export async function queryAnalyticsPayloadFromBigQuery(
  dataset: string,
  runQuery: QueryRunner,
  nowIso = new Date().toISOString(),
): Promise<AnalyticsPayload> {
  const [
    asOfRows,
    priceIndexRows,
    supplyPulseRows,
    priceCutRows,
    biggestDropRows,
    absorptionRows,
    cdomRows,
  ] = await Promise.all([
    runQuery(
      `SELECT FORMAT_DATE('%Y-%m-%d', MAX(snapshot_date)) AS as_of_date FROM \`${dataset}.v_daily_latest\``,
    ),
    runQuery(`SELECT * FROM \`${dataset}.v_rpt_price_index_monthly\``),
    runQuery(`SELECT * FROM \`${dataset}.v_rpt_daily_supply_pulse\``),
    runQuery(`SELECT * FROM \`${dataset}.v_rpt_daily_price_cut_velocity\``),
    runQuery(`SELECT * FROM \`${dataset}.v_rpt_biggest_daily_drops\``),
    runQuery(`SELECT * FROM \`${dataset}.v_rpt_weekly_absorption\``),
    runQuery(`SELECT * FROM \`${dataset}.v_rpt_cdom_discount_curve\``),
  ]);

  const asOfDate = toNullableString(asOfRows[0]?.as_of_date) ?? nowIso.slice(0, 10);

  const rawPayload = {
    version: 1 as const,
    generated_at: nowIso,
    as_of_date: asOfDate,
    price_index_monthly: priceIndexRows.map((r) => ({
      month: toStringVal(r.month),
      segment: toStringVal(r.segment),
      build_type: toStringVal(r.build_type),
      source: toStringVal(r.source),
      median_ppsm: toNumber(r.median_ppsm),
      p25_ppsm: toNumber(r.p25_ppsm),
      p75_ppsm: toNumber(r.p75_ppsm),
      mom_pct: toNullableNumber(r.mom_pct),
      yoy_pct: toNullableNumber(r.yoy_pct),
      listing_count: Math.round(toNumber(r.listing_count)),
    })),
    daily_supply_pulse: supplyPulseRows.map((r) => ({
      snapshot_date: toStringVal(r.snapshot_date),
      segment: toStringVal(r.segment),
      build_type: toStringVal(r.build_type),
      source: toStringVal(r.source),
      active_count: Math.round(toNumber(r.active_count)),
      new_count: Math.round(toNumber(r.new_count)),
      closed_count: Math.round(toNumber(r.closed_count)),
      net_change: Math.round(toNumber(r.net_change)),
      median_ppsm: toNullableNumber(r.median_ppsm),
    })),
    daily_price_cut_velocity: priceCutRows.map((r) => ({
      snapshot_date: toStringVal(r.snapshot_date),
      segment: toStringVal(r.segment),
      build_type: toStringVal(r.build_type),
      source: toStringVal(r.source),
      cuts_count: Math.round(toNumber(r.cuts_count)),
      rolling_7d_avg_cuts: toNullableNumber(r.rolling_7d_avg_cuts),
      median_cut_usd: toNullableNumber(r.median_cut_usd),
      median_cut_pct: toNullableNumber(r.median_cut_pct),
      drops_count: Math.round(toNumber(r.drops_count)),
      raises_count: Math.round(toNumber(r.raises_count)),
    })),
    biggest_daily_drops: biggestDropRows.slice(0, 1000).map((r) => ({
      snapshot_date: toNullableString(r.snapshot_date) ?? undefined,
      ad_id: toStringVal(r.ad_id),
      source: toStringVal(r.source),
      segment: toStringVal(r.segment),
      is_new_build: Boolean(r.is_new_build),
      rooms: Math.max(1, Math.min(10, Math.round(toNumber(r.rooms)))),
      area_total: toNumber(r.area_total),
      address: toNullableString(r.address),
      district: toNullableString(r.district),
      prev_price_usd: toNumber(r.prev_price_usd),
      new_price_usd: toNumber(r.new_price_usd),
      cut_usd: toNumber(r.cut_usd),
      cut_pct: toNumber(r.cut_pct),
      ppsm: toNullableNumber(r.ppsm),
    })),
    weekly_absorption: absorptionRows.map((r) => ({
      segment: toStringVal(r.segment),
      build_type: toStringVal(r.build_type),
      source: toStringVal(r.source),
      dimension_type: toStringVal(r.dimension_type),
      dimension_key: toStringVal(r.dimension_key),
      active_start_7d: Math.round(toNumber(r.active_start_7d)),
      closed_7d: Math.round(toNumber(r.closed_7d)),
      absorption_rate_pct: toNullableNumber(r.absorption_rate_pct),
    })),
    cdom_discount_curve: cdomRows.map((r) => ({
      segment: toStringVal(r.segment),
      build_type: toStringVal(r.build_type),
      source: toStringVal(r.source),
      cohort: toStringVal(r.cohort),
      bucket: toStringVal(r.bucket),
      listing_count: Math.round(toNumber(r.listing_count)),
      median_cdom_days: toNullableNumber(r.median_cdom_days),
      median_discount_usd: toNullableNumber(r.median_discount_usd),
      median_discount_pct: toNullableNumber(r.median_discount_pct),
    })),
  };

  return AnalyticsPayloadSchema.parse(rawPayload);
}

export interface AnalyticsSyncResult {
  readonly payload: AnalyticsPayload;
  readonly bytes: number;
  readonly pushed: boolean;
  readonly response: AnalyticsSyncResponse | null;
}

export async function runAnalyticsSync(
  config: CollectorConfig,
  deps?: {
    readonly runQuery?: QueryRunner;
    readonly workerClient?: Pick<WorkerClient, "postAnalytics">;
  },
): Promise<AnalyticsSyncResult> {
  let payload: AnalyticsPayload;

  if (config.localFixture) {
    payload = buildLocalAnalyticsFixture();
  } else {
    let runQuery = deps?.runQuery;
    if (!runQuery) {
      if (!config.gcpProjectId) {
        throw new Error(
          "GCP_PROJECT_ID is required for BigQuery analytics sync (or pass --local-fixture for local development).",
        );
      }
      const bq = new BigQuery({
        projectId: config.gcpProjectId,
        location: config.bqLocation,
      });
      runQuery = async (sql: string) => {
        const [rows] = await bq.query({ query: sql, location: config.bqLocation });
        return rows as Record<string, unknown>[];
      };
    }
    payload = await queryAnalyticsPayloadFromBigQuery(config.bqDataset, runQuery);
  }

  const bytes = Buffer.byteLength(JSON.stringify(payload), "utf8");

  if (config.dryRun) {
    return { payload, bytes, pushed: false, response: null };
  }

  const client =
    deps?.workerClient ?? new WorkerClient(config.workerUrl, config.internalIngestToken);
  const response = await client.postAnalytics(payload);
  return { payload, bytes, pushed: true, response };
}
