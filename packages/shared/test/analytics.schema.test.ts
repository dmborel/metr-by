import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ANALYTICS_SNAPSHOT_KEY,
  AnalyticsPayloadSchema,
  type AnalyticsPayload,
} from "../src/analytics.schema.js";

function makeValidPayload(): AnalyticsPayload {
  return {
    version: 1,
    generated_at: "2026-12-15T08:00:00.000Z",
    as_of_date: "2026-12-15",
    price_index_monthly: [
      {
        month: "2026-12",
        segment: "flats",
        build_type: "all",
        source: "all",
        median_ppsm: 1680,
        p25_ppsm: 1490,
        p75_ppsm: 1920,
        mom_pct: 1.2,
        yoy_pct: null,
        listing_count: 5420,
      },
    ],
    daily_supply_pulse: [
      {
        snapshot_date: "2026-12-15",
        segment: "flats",
        build_type: "all",
        source: "all",
        active_count: 5420,
        new_count: 112,
        closed_count: 98,
        net_change: 14,
        median_ppsm: 1680,
      },
    ],
    daily_price_cut_velocity: [
      {
        snapshot_date: "2026-12-15",
        segment: "flats",
        build_type: "all",
        source: "all",
        cuts_count: 42,
        rolling_7d_avg_cuts: 38.4,
        median_cut_usd: -2500,
        median_cut_pct: -2.8,
        drops_count: 42,
        raises_count: 11,
      },
    ],
    biggest_daily_drops: [
      {
        ad_id: "kufar:1001",
        source: "kufar",
        segment: "flats",
        is_new_build: false,
        rooms: 2,
        area_total: 54.2,
        address: "пр-т Дзержинского, 19",
        district: "Московский",
        prev_price_usd: 95000,
        new_price_usd: 86000,
        cut_usd: -9000,
        cut_pct: -9.47,
        ppsm: 1587,
      },
    ],
    weekly_absorption: [
      {
        segment: "flats",
        build_type: "all",
        source: "all",
        dimension_type: "rooms",
        dimension_key: "1к",
        active_start_7d: 1400,
        closed_7d: 168,
        absorption_rate_pct: 12.0,
      },
    ],
    cdom_discount_curve: [
      {
        segment: "flats",
        build_type: "all",
        source: "all",
        cohort: "0-14d",
        bucket: "closed_7d",
        listing_count: 120,
        median_cdom_days: 9,
        median_discount_usd: -1500,
        median_discount_pct: -1.8,
      },
    ],
  };
}

describe("AnalyticsPayloadSchema", () => {
  it("parses a valid precomputed analytics payload with nullable deltas", () => {
    assert.equal(ANALYTICS_SNAPSHOT_KEY, "analytics_v1");
    const parsed = AnalyticsPayloadSchema.parse(makeValidPayload());
    assert.equal(parsed.version, 1);
    assert.equal(parsed.price_index_monthly[0]?.yoy_pct, null);
  });

  it("rejects invalid version, non-negative drop amounts, and invalid cohorts", () => {
    const badVersion = { ...makeValidPayload(), version: 2 };
    assert.equal(AnalyticsPayloadSchema.safeParse(badVersion).success, false);

    const positiveDrop = makeValidPayload();
    positiveDrop.biggest_daily_drops[0] = {
      ...positiveDrop.biggest_daily_drops[0]!,
      cut_usd: 500,
    };
    assert.equal(AnalyticsPayloadSchema.safeParse(positiveDrop).success, false);

    const badCohort = makeValidPayload();
    badCohort.cdom_discount_curve[0] = {
      ...badCohort.cdom_discount_curve[0]!,
      cohort: "90+d" as "60+d",
    };
    assert.equal(AnalyticsPayloadSchema.safeParse(badCohort).success, false);
  });
});
