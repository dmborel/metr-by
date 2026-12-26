import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { handleRequest } from "../src/index.js";
import type { WorkerEnv } from "../src/env.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATION_SQL = [
  readFileSync(resolve(__dirname, "../../migrations/0001_init.sql"), "utf8"),
  readFileSync(resolve(__dirname, "../../migrations/0002_business_apartments.sql"), "utf8"),
  readFileSync(resolve(__dirname, "../../migrations/0003_listing_source.sql"), "utf8"),
  readFileSync(resolve(__dirname, "../../migrations/0004_watchlist.sql"), "utf8"),
  readFileSync(resolve(__dirname, "../../migrations/0005_inactive_at.sql"), "utf8"),
].join("\n");

function createInMemoryD1(): D1Database {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(MIGRATION_SQL);
  return {
    prepare(query: string) {
      let params: unknown[] = [];
      const stmtObj = {
        bind(...values: unknown[]) {
          params = values;
          return stmtObj;
        },
        async run() {
          const stmt = sqlite.prepare(query);
          const info = stmt.run(...(params as never[]));
          return { success: true, meta: { changes: Number(info.changes ?? 0) } };
        },
        async all<T = Record<string, unknown>>() {
          const stmt = sqlite.prepare(query);
          const results = stmt.all(...(params as never[])) as T[];
          return { success: true, results, meta: {} };
        },
        async first<T = Record<string, unknown>>() {
          const stmt = sqlite.prepare(query);
          const row = stmt.get(...(params as never[])) as T | undefined;
          return row ?? null;
        },
      };
      return stmtObj;
    },
    async batch(stmts: D1PreparedStatement[]) {
      const results = [];
      for (const s of stmts) results.push(await s.run());
      return results;
    },
    async exec(sql: string) {
      sqlite.exec(sql);
      return { count: 1, duration: 0 };
    },
  } as unknown as D1Database;
}

describe("Realt.by Price History Backfill Merge in D1", () => {
  it("deduplicates overlapping price history events, updates first_seen_at monotonically, and reports has_price_history", async () => {
    const db = createInMemoryD1();
    const env: WorkerEnv = {
      DB: db,
      INTERNAL_INGEST_TOKEN: "tok",
    };

    const baseListing = {
      ad_id: "realt:4286908",
      source: "realt",
      ad_link: "https://realt.by/sale-flats/object/4286908/",
      cluster_id: "c-realt:4286908",
      status: "active",
      price_usd: 91195,
      price_byn: 275000,
      currency: "BYN",
      first_price_usd: 91195,
      rooms: 2,
      area_total: 58.2,
      area_snb: null,
      area_living: 32,
      area_kitchen: 10,
      floor: 5,
      total_floors: 9,
      year_built: 2015,
      is_new_build: false,
      is_business_apartment: false,
      house_type: "Кирпичный",
      flat_repair: "Хороший",
      ceiling_height: null,
      balcony: "Лоджия",
      bathroom: null,
      district: "Первомайский",
      microdistrict: null,
      apartment_complex: null,
      distance_to_center_km: 4.5,
      address: "ул. Седых, 56",
      yandex_building_key: null,
      lat: 53.94,
      lon: 27.61,
      metro_station: "Восток",
      metro_walk_min: 14,
      subject: "2-комн. квартира",
      body_short: null,
      cover_image_path: null,
      image_paths_json: "[]",
      company_ad: true,
      account_id: null,
      seller_name: null,
      trademark: null,
      vat_number: null,
      deal_score: 70,
      peer_discount_pct: -2.1,
      gross_yield_pct: 5.5,
      payback_years: 18,
      list_time: "2026-12-12T10:00:00.000Z",
      first_seen_at: "2026-12-12T10:00:00.000Z",
      last_seen_at: "2026-12-14T11:00:00.000Z",
      payload_hash: "h1",
    };

    // 1. Live ingest observes a price drop on 2026-12-14
    const liveRes = await handleRequest(
      new Request("http://localhost/internal/ingest", {
        method: "POST",
        headers: { Authorization: "Bearer tok", "Content-Type": "application/json" },
        body: JSON.stringify({
          run_id: "r1",
          run_type: "full_sharded",
          status: "ok",
          shards_completed: 1,
          shards_expected: 1,
          listings: [baseListing],
          price_events: [
            {
              ad_id: "realt:4286908",
              cluster_id: "c-realt:4286908",
              observed_at: "2026-12-14T12:00:00.000Z",
              prev_price_usd: 93517,
              new_price_usd: 91195,
              delta_usd: -2322,
              delta_pct: -2.48,
              is_alert_worthy: true,
            },
          ],
        }),
      }),
      env,
    );
    assert.equal(liveRes.status, 200);

    // 2. Backfill ingest sends an earlier event (2026-11-30) + overlapping 2026-12-14 event + earlier first_seen_at
    const backfillRes = await handleRequest(
      new Request("http://localhost/internal/ingest", {
        method: "POST",
        headers: { Authorization: "Bearer tok", "Content-Type": "application/json" },
        body: JSON.stringify({
          run_id: "r2",
          run_type: "full_sharded",
          status: "ok",
          shards_completed: 1,
          shards_expected: 1,
          listings: [
            {
              ...baseListing,
              first_price_usd: 96000,
              first_seen_at: "2026-11-26T14:37:31.000Z",
            },
          ],
          price_events: [
            {
              ad_id: "realt:4286908",
              cluster_id: "c-realt:4286908",
              observed_at: "2026-11-30T09:00:00.000Z",
              prev_price_usd: 96000,
              new_price_usd: 93517,
              delta_usd: -2483,
              delta_pct: -2.59,
              is_alert_worthy: false,
              is_backfill: true,
            },
            {
              ad_id: "realt:4286908",
              cluster_id: "c-realt:4286908",
              observed_at: "2026-12-14T07:46:02.000Z",
              prev_price_usd: 93517,
              new_price_usd: 91195,
              delta_usd: -2322,
              delta_pct: -2.48,
              is_alert_worthy: false,
              is_backfill: true,
            },
          ],
        }),
      }),
      env,
    );
    assert.equal(backfillRes.status, 200);
    const backfillBody = (await backfillRes.json()) as { price_events_inserted: number };
    assert.equal(backfillBody.price_events_inserted, 1);

    // 3. Check GET /api/listing/:id returns merged 2-row history + updated first_seen_at & first_price_usd
    const detailRes = await handleRequest(
      new Request("http://localhost/api/listing/realt%3A4286908"),
      env,
    );
    assert.equal(detailRes.status, 200);
    const detail = (await detailRes.json()) as {
      listing: { first_seen_at: string; first_price_usd: number };
      price_history: unknown[];
    };
    assert.equal(detail.listing.first_seen_at, "2026-11-26T14:37:31.000Z");
    assert.equal(detail.listing.first_price_usd, 96000);
    assert.equal(detail.price_history.length, 2);

    // 4. Check GET /internal/state reports has_price_history: true
    const stateRes = await handleRequest(
      new Request("http://localhost/internal/state", {
        headers: { Authorization: "Bearer tok" },
      }),
      env,
    );
    const state = (await stateRes.json()) as {
      listings: { ad_id: string; has_price_history: boolean }[];
    };
    assert.equal(state.listings[0]?.has_price_history, true);
  });
});
