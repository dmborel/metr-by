import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ANALYTICS_SNAPSHOT_KEY, AnalyticsPayloadSchema } from "@metr-by/shared";
import { parseCollectorConfig } from "../src/config.js";
import { buildLocalAnalyticsFixture } from "../src/analytics/fixture.js";
import {
  queryAnalyticsPayloadFromBigQuery,
  runAnalyticsSync,
} from "../src/analytics/sync.js";

describe("Collector Analytics Sync (US4)", () => {
  it("builds a valid, compact (< 150 KB) local fixture payload", () => {
    const payload = buildLocalAnalyticsFixture("2026-12-15");
    const parsed = AnalyticsPayloadSchema.parse(payload);
    const bytes = Buffer.byteLength(JSON.stringify(parsed), "utf8");
    assert.equal(parsed.as_of_date, "2026-12-15");
    assert.ok(bytes < 150_000, `Expected fixture payload < 150KB, got ${bytes} bytes`);
  });

  it("maps BigQuery view rows into a validated AnalyticsPayload", async () => {
    const payload = await queryAnalyticsPayloadFromBigQuery("metr_by", async (sql) => {
      if (sql.includes("v_daily_latest")) return [{ as_of_date: "2026-12-15" }];
      if (sql.includes("v_rpt_price_index_monthly")) {
        return [
          {
            month: "2026-12",
            segment: "flats",
            build_type: "all",
            source: "all",
            median_ppsm: "1700",
            p25_ppsm: "1500",
            p75_ppsm: "1950",
            mom_pct: "1.5",
            yoy_pct: null,
            listing_count: "5000",
          },
        ];
      }
      if (sql.includes("v_rpt_daily_supply_pulse")) {
        return [
          {
            snapshot_date: "2026-12-15",
            segment: "flats",
            build_type: "all",
            source: "all",
            active_count: "5000",
            new_count: "120",
            closed_count: "100",
            net_change: "20",
            median_ppsm: "1700",
          },
        ];
      }
      if (sql.includes("v_rpt_daily_price_cut_velocity")) {
        return [
          {
            snapshot_date: "2026-12-15",
            segment: "flats",
            build_type: "all",
            source: "all",
            cuts_count: "45",
            rolling_7d_avg_cuts: "41.2",
            median_cut_usd: "-3000",
            median_cut_pct: "-3.1",
            drops_count: "45",
            raises_count: "9",
          },
        ];
      }
      if (sql.includes("v_rpt_biggest_daily_drops")) return [];
      if (sql.includes("v_rpt_weekly_absorption")) return [];
      if (sql.includes("v_rpt_cdom_discount_curve")) return [];
      return [];
    });

    assert.equal(payload.as_of_date, "2026-12-15");
    assert.equal(payload.price_index_monthly[0]?.median_ppsm, 1700);
    assert.equal(payload.daily_price_cut_velocity[0]?.median_cut_usd, -3000);
  });

  it("supports --mode=analytics --local-fixture with --dry-run and live push", async () => {
    const dryCfg = parseCollectorConfig(["--mode=analytics", "--local-fixture", "--dry-run"], {});
    const dryRes = await runAnalyticsSync(dryCfg);
    assert.equal(dryRes.pushed, false);
    assert.equal(dryRes.response, null);

    let postedAsOf: string | null = null;
    const liveCfg = parseCollectorConfig(["--mode=analytics", "--local-fixture"], {});
    const liveRes = await runAnalyticsSync(liveCfg, {
      workerClient: {
        async postAnalytics(p) {
          postedAsOf = p.as_of_date;
          return {
            ok: true,
            key: ANALYTICS_SNAPSHOT_KEY,
            as_of_date: p.as_of_date,
            updated_at: "2026-12-15T09:00:00.000Z",
            bytes: 1234,
          };
        },
      },
    });
    assert.equal(liveRes.pushed, true);
    assert.equal(postedAsOf, "2026-12-15");
  });
});
