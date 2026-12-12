import test from "node:test";
import assert from "node:assert/strict";
import {
  decodeColumnarSnapshot,
  type ColumnarSnapshot,
  type DailyStatsSnapshot,
  type IngestListingDelta,
} from "@metr-by/shared";
import { buildAllSnapshots } from "../src/analytics/snapshots.js";

function makeDelta(overrides: Partial<IngestListingDelta> & { ad_id: string }): IngestListingDelta {
  return {
    source: "kufar",
    ad_link: `https://re.kufar.by/vi/${overrides.ad_id}`,
    cluster_id: `c-${overrides.ad_id}`,
    status: "active",
    price_usd: 100000,
    price_byn: null,
    currency: "USD",
    first_price_usd: 100000,
    rooms: 1,
    area_total: 40,
    area_snb: null,
    area_living: 20,
    area_kitchen: 10,
    floor: 5,
    total_floors: 12,
    year_built: 2021,
    is_new_build: true,
    is_business_apartment: false,
    house_type: "Каркасно-блочный",
    flat_repair: "Евро",
    ceiling_height: null,
    balcony: null,
    bathroom: null,
    district: "Октябрьский",
    microdistrict: "Минск-Мир",
    apartment_complex: "ЖК Minsk World",
    distance_to_center_km: 4.5,
    address: "Аэродромная ул, 10, Минск",
    yandex_building_key: null,
    lat: 53.87,
    lon: 27.54,
    metro_station: "Аэродромная",
    metro_walk_min: 6,
    subject: "1-комнатная квартира",
    body_short: null,
    cover_image_path: null,
    image_paths_json: "[]",
    company_ad: true,
    account_id: "acc-1",
    seller_name: null,
    trademark: null,
    vat_number: null,
    deal_score: 82,
    peer_discount_pct: 8.5,
    gross_yield_pct: null,
    payback_years: null,
    list_time: "2026-12-11T10:00:00Z",
    first_seen_at: "2026-12-06T10:00:00Z",
    last_seen_at: "2026-12-11T10:00:00Z",
    payload_hash: `hash-${overrides.ad_id}`,
    ...overrides,
  };
}

test("buildAllSnapshots encodes is_business_apartment and computes separate daily_stats segments", () => {
  const listings: IngestListingDelta[] = [
    makeDelta({ ad_id: "flat-1", price_usd: 100000, area_total: 40, deal_score: 84, is_business_apartment: false }), // 2500/m2
    makeDelta({ ad_id: "flat-2", price_usd: 92000, area_total: 40, deal_score: 70, is_business_apartment: false }), // 2300/m2
    makeDelta({ ad_id: "biz-1", price_usd: 60000, area_total: 40, deal_score: 88, is_business_apartment: true }), // 1500/m2
    makeDelta({ ad_id: "biz-2", price_usd: 64000, area_total: 40, deal_score: 65, is_business_apartment: true }), // 1600/m2
    makeDelta({ ad_id: "biz-3", price_usd: 56000, area_total: 40, deal_score: 81, is_business_apartment: true }), // 1400/m2
  ];

  const cdom = new Map<string, number>([
    ["c-flat-1", 4],
    ["c-flat-2", 6],
    ["c-biz-1", 2],
    ["c-biz-2", 2],
    ["c-biz-3", 8],
  ]);

  const snaps = buildAllSnapshots(listings, cdom, new Map(), [], "2026-12-11T12:00:00Z");

  // Columnar r1_new snapshot preserves all 5 listings with accurate is_business_apartment flags
  const r1NewRaw = snaps.find((s) => s.key === "r1_new");
  assert.ok(r1NewRaw);
  const decoded = decodeColumnarSnapshot(JSON.parse(r1NewRaw.body) as ColumnarSnapshot);
  assert.equal(decoded.length, 5);
  assert.equal(decoded.filter((r) => r.is_business_apartment).length, 3);
  assert.equal(decoded.filter((r) => !r.is_business_apartment).length, 2);

  // daily_stats separates flats vs business_apartments cleanly
  const dailyRaw = snaps.find((s) => s.key === "daily_stats");
  assert.ok(dailyRaw);
  const daily = JSON.parse(dailyRaw.body) as DailyStatsSnapshot;

  assert.equal(daily.total_active_count, 5);
  assert.equal(daily.active_count, 2); // backward-compatible top-level reflects flats
  assert.equal(daily.median_ppsm, 2400);

  assert.deepEqual(daily.flats, {
    active_count: 2,
    median_ppsm: 2400,
    median_gross_yield_pct: null,
    median_cdom_days: 5,
    hot_deals_score_80plus: 1,
  });

  assert.deepEqual(daily.business_apartments, {
    active_count: 3,
    median_ppsm: 1500,
    median_gross_yield_pct: null,
    median_cdom_days: 2,
    hot_deals_score_80plus: 2,
  });
});
