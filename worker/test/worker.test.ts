import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { handleRequest } from "../src/index.js";
import { handleGeocode } from "../src/routes/geocode.js";
import type { WorkerEnv } from "../src/env.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATION_SQL = [
  readFileSync(resolve(__dirname, "../../migrations/0001_init.sql"), "utf8"),
  readFileSync(resolve(__dirname, "../../migrations/0002_business_apartments.sql"), "utf8"),
  readFileSync(resolve(__dirname, "../../migrations/0003_listing_source.sql"), "utf8"),
  readFileSync(resolve(__dirname, "../../migrations/0004_watchlist.sql"), "utf8"),
  readFileSync(resolve(__dirname, "../../migrations/0005_inactive_at.sql"), "utf8"),
].join("\n");

/**
 * Minimal D1Database shim backed by Node 22 built-in SQLite (DatabaseSync)
 * so Worker SQL (including json_each and ON CONFLICT) is tested against real SQLite.
 */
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
          return {
            success: true,
            meta: { changes: Number(info.changes ?? 0) },
          };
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
  } as unknown as D1Database;
}

function makeListing(
  adId: string,
  priceUsd: number,
  clusterId = `c-${adId}`,
  isBusinessApartment = false,
) {
  return {
    ad_id: adId,
    ad_link: `https://re.kufar.by/vi/${adId}`,
    cluster_id: clusterId,
    status: "active" as const,
    price_usd: priceUsd,
    first_price_usd: priceUsd,
    rooms: 1,
    area_total: 40,
    area_living: 20,
    area_kitchen: 9,
    is_business_apartment: isBusinessApartment,
    floor: 5,
    total_floors: 9,
    year_built: 2016,
    is_new_build: false,
    district: "Московский",
    address: "ул. Дзержинского 15",
    yandex_building_key: "~street-dzerzhinskogo~house-15",
    lat: 53.8869,
    lon: 27.5152,
    metro_station: "Грушевка",
    metro_walk_min: 4,
    subject: "1-комн. квартира",
    body_short: "Отличное состояние",
    cover_image_path: "adim1/sample.jpg",
    image_paths_json: JSON.stringify(["adim1/sample.jpg"]),
    company_ad: true,
    account_id: "acc-1",
    vat_number: "191234567",
    deal_score: 81,
    peer_discount_pct: 8.5,
    gross_yield_pct: 6.9,
    payback_years: 14.5,
    list_time: "2026-12-06T07:00:00Z",
    first_seen_at: "2026-12-06T07:00:00Z",
    last_seen_at: "2026-12-06T07:00:00Z",
    payload_hash: `hash-${adId}-${priceUsd}`,
  };
}

describe("Worker internal & public API contracts (US3)", () => {
  it("enforces Bearer auth on /internal/* routes", async () => {
    const env: WorkerEnv = { DB: createInMemoryD1(), INTERNAL_INGEST_TOKEN: "secret-123" };

    const res1 = await handleRequest(new Request("http://local/internal/state"), env);
    assert.equal(res1.status, 401);

    const res2 = await handleRequest(
      new Request("http://local/internal/state", {
        headers: { Authorization: "Bearer secret-123" },
      }),
      env,
    );
    assert.equal(res2.status, 200);
    const data = (await res2.json()) as { active_count: number };
    assert.equal(data.active_count, 0);
  });

  it("ingests batch listings, serves cached snapshots, and retires misses strictly on complete full_sharded ok runs", async () => {
    const env: WorkerEnv = { DB: createInMemoryD1(), INTERNAL_INGEST_TOKEN: "tok" };
    const authHeaders = {
      Authorization: "Bearer tok",
      "Content-Type": "application/json",
    };

    // Seed 2 listings + snapshot
    const ingestRes = await handleRequest(
      new Request("http://local/internal/ingest", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          run_id: "run-1",
          run_type: "full_sharded",
          status: "ok",
          shards_completed: 10,
          shards_expected: 10,
          ads_fetched: 2,
          is_final_chunk: true,
          listings: [makeListing("101", 65000), makeListing("102", 72000, "c-102", true)],
          seen_ad_ids: ["101", "102"],
          snapshots: [
            {
              key: "r1_sec",
              body: JSON.stringify({ key: "r1_sec", count: 2 }),
              updated_at: "2026-12-06T07:00:00Z",
            },
          ],
        }),
      }),
      env,
    );
    assert.equal(ingestRes.status, 200);
    const body = (await ingestRes.json()) as {
      listings_upserted: number;
      snapshots_updated: number;
      listings_inactivated: number;
    };
    assert.equal(body.listings_upserted, 2);
    assert.equal(body.snapshots_updated, 1);
    assert.equal(body.listings_inactivated, 0);

    // Snapshot serves with ETag + private, no-cache revalidation
    const snapRes = await handleRequest(new Request("http://local/api/snapshot/r1_sec"), env);
    assert.equal(snapRes.status, 200);
    assert.equal(snapRes.headers.get("Cache-Control"), "private, no-cache");
    const snapEtag = snapRes.headers.get("ETag");
    assert.ok(snapEtag);
    const notModRes = await handleRequest(
      new Request("http://local/api/snapshot/r1_sec", {
        headers: { "If-None-Match": snapEtag },
      }),
      env,
    );
    assert.equal(notModRes.status, 304);

    // Gzip-wrapped large snapshot ("gz:<base64>") round-trips transparently as plain JSON
    const gzPayload = JSON.stringify({ key: "r1_new", count: 9999 });
    const gzBody = `gz:${gzipSync(Buffer.from(gzPayload, "utf8")).toString("base64")}`;
    const gzIngest = await handleRequest(
      new Request("http://local/internal/ingest", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          run_id: "run-gz",
          run_type: "incremental",
          status: "ok",
          shards_completed: 1,
          shards_expected: 1,
          is_final_chunk: false,
          snapshots: [{ key: "r1_new", body: gzBody, updated_at: "2026-12-12T05:00:00Z" }],
        }),
      }),
      env,
    );
    assert.equal(gzIngest.status, 200);
    const gzGet = await handleRequest(new Request("http://local/api/snapshot/r1_new"), env);
    assert.equal(gzGet.status, 200);
    assert.deepEqual(await gzGet.json(), { key: "r1_new", count: 9999 });

    // Partial run MUST NOT increment consecutive_misses for missing ad 102
    await handleRequest(
      new Request("http://local/internal/ingest", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          run_id: "run-partial",
          run_type: "full_sharded",
          status: "partial",
          shards_completed: 9,
          shards_expected: 10,
          is_final_chunk: true,
          seen_ad_ids: ["101"],
        }),
      }),
      env,
    );

    const stateAfterPartial = (await (
      await handleRequest(
        new Request("http://local/internal/state", { headers: { Authorization: "Bearer tok" } }),
        env,
      )
    ).json()) as { listings: Array<{ ad_id: string; consecutive_misses: number }> };
    const ad102Partial = stateAfterPartial.listings.find((l) => l.ad_id === "102");
    assert.equal(ad102Partial?.consecutive_misses, 0);

    // 3 complete full_sharded ok runs missing ad 102 -> inactive on 3rd miss
    for (let miss = 1; miss <= 3; miss++) {
      const r = await handleRequest(
        new Request("http://local/internal/ingest", {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({
            run_id: `run-miss-${miss}`,
            run_type: "full_sharded",
            status: "ok",
            shards_completed: 10,
            shards_expected: 10,
            is_final_chunk: true,
            seen_ad_ids: ["101"],
          }),
        }),
        env,
      );
      const resJson = (await r.json()) as { listings_inactivated: number };
      assert.equal(resJson.listings_inactivated, miss === 3 ? 1 : 0);
    }

    const finalState = (await (
      await handleRequest(
        new Request("http://local/internal/state", { headers: { Authorization: "Bearer tok" } }),
        env,
      )
    ).json()) as { active_count: number };
    assert.equal(finalState.active_count, 1);

    // Listing detail endpoint still returns retired listing with is_business_apartment preserved
    const detailRes = await handleRequest(new Request("http://local/api/listing/102"), env);
    assert.equal(detailRes.status, 200);
    const detail = (await detailRes.json()) as {
      listing: { status: string; is_business_apartment: number; source: string };
    };
    assert.equal(detail.listing.status, "inactive");
    assert.equal(detail.listing.is_business_apartment, 1);
    assert.equal(detail.listing.source, "kufar");

    // Source-isolated retirement: Realt.by full sweep never retires Kufar listing "101"
    const realtListing = {
      ...makeListing("realt:4245708", 95000, "c-realt:4245708"),
      source: "realt" as const,
      ad_link: "https://realt.by/sale-flats/object/4245708/",
    };
    const realtIngest = await handleRequest(
      new Request("http://local/internal/ingest", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          run_id: "run-realt-1",
          run_type: "full_sharded",
          status: "ok",
          shards_completed: 1,
          shards_expected: 1,
          reconcile_source: "realt",
          is_final_chunk: true,
          listings: [realtListing],
          seen_ad_ids: ["realt:4245708"],
        }),
      }),
      env,
    );
    assert.equal(realtIngest.status, 200);

    // Kufar ad "101" must still have 0 consecutive_misses after Realt.by full sweeps
    for (let i = 2; i <= 4; i++) {
      await handleRequest(
        new Request("http://local/internal/ingest", {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({
            run_id: `run-realt-${i}`,
            run_type: "full_sharded",
            status: "ok",
            shards_completed: 1,
            shards_expected: 1,
            reconcile_source: "realt",
            is_final_chunk: true,
            seen_ad_ids: ["realt:4245708"],
          }),
        }),
        env,
      );
    }

    const afterRealtState = (await (
      await handleRequest(
        new Request("http://local/internal/state", { headers: { Authorization: "Bearer tok" } }),
        env,
      )
    ).json()) as { listings: Array<{ ad_id: string; source: string; consecutive_misses: number }> };
    const kufar101 = afterRealtState.listings.find((l) => l.ad_id === "101");
    assert.equal(kufar101?.source, "kufar");
    assert.equal(kufar101?.consecutive_misses, 0);

    const realtDetailRes = await handleRequest(
      new Request("http://local/api/listing/realt%3A4245708"),
      env,
    );
    assert.equal(realtDetailRes.status, 200);
    const realtDetail = (await realtDetailRes.json()) as { listing: { source: string } };
    assert.equal(realtDetail.listing.source, "realt");
  });

  it("proxies /api/geocode to OSM Nominatim (ru) with Minsk bbox filtering, dedup, and degraded fallback", async () => {
    // Short query skips upstream call
    let called = false;
    const shortRes = await handleGeocode("са", (async () => {
      called = true;
      return new Response("[]");
    }) as typeof fetch);
    assert.equal(called, false);
    assert.deepEqual(await shortRes.json(), { suggestions: [] });

    // Valid Minsk Russian query filters out shops & non-Minsk results and deduplicates street segments
    const mockNominatim = (async () =>
      new Response(
        JSON.stringify([
          {
            osm_type: "way",
            osm_id: 1,
            lat: "53.8665232",
            lon: "27.5340189",
            category: "highway",
            name: "улица Михаила Савицкого",
            address: {
              road: "улица Михаила Савицкого",
              suburb: "Минск-Мир",
              city_district: "Октябрьский район",
              city: "Минск",
              country_code: "by",
            },
          },
          {
            osm_type: "way",
            osm_id: 2,
            lat: "53.8684195",
            lon: "27.5302563",
            category: "highway",
            name: "улица Михаила Савицкого",
            address: {
              road: "улица Михаила Савицкого",
              suburb: "Минск-Мир",
              city_district: "Октябрьский район",
              city: "Минск",
              country_code: "by",
            },
          },
          {
            osm_type: "node",
            osm_id: 3,
            lat: "53.89",
            lon: "27.55",
            category: "shop",
            name: "Минск Кристалл",
            address: {
              city: "Минск",
              country_code: "by",
            },
          },
          {
            osm_type: "node",
            osm_id: 4,
            lat: "55.7558",
            lon: "37.6173",
            category: "highway",
            name: "улица Савицкого",
            address: {
              city: "Москва",
              country_code: "ru",
            },
          },
        ]),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )) as typeof fetch;

    const okRes = await handleGeocode("савицкого", mockNominatim);
    assert.equal(okRes.status, 200);
    assert.equal(okRes.headers.get("Cache-Control"), "public, max-age=86400");
    const okJson = (await okRes.json()) as {
      suggestions: Array<{
        label: string;
        sublabel: string;
        kind: string;
        bbox?: [number, number, number, number];
      }>;
    };
    assert.equal(okJson.suggestions.length, 1);
    assert.equal(okJson.suggestions[0]?.label, "улица Михаила Савицкого");
    assert.equal(okJson.suggestions[0]?.sublabel, "Минск-Мир, Октябрьский район");
    assert.equal(okJson.suggestions[0]?.kind, "street");
    assert.deepEqual(okJson.suggestions[0]?.bbox, [53.866523, 53.86842, 27.530256, 27.534019]);

    // Upstream failure degrades cleanly
    const errRes = await handleGeocode("савицкого", (async () => {
      throw new Error("network down");
    }) as typeof fetch);
    assert.equal(errRes.status, 200);
    assert.deepEqual(await errRes.json(), { suggestions: [], degraded: true });
  });

  it("applies delta cluster assignments and upserts clusters via POST /internal/dedup-apply", async () => {
    const db = createInMemoryD1();
    const env = { DB: db, INTERNAL_INGEST_TOKEN: "secret-token" };
    const authHeaders = {
      Authorization: "Bearer secret-token",
      "Content-Type": "application/json",
    };

    const res = await handleRequest(
      new Request("http://localhost/internal/dedup-apply", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          assignments: [{ ad_id: "1001", cluster_id: "c-1001" }],
          clusters: [
            {
              cluster_id: "c-1001",
              canonical_ad_id: "1001",
              first_seen_at: "2026-12-20T00:00:00.000Z",
              member_count: 2,
              min_price_usd: 90000,
              max_price_usd: 95000,
              updated_at: "2026-12-21T00:00:00.000Z",
            },
          ],
          rebuild_snapshots: false,
        }),
      }),
      env,
    );
    assert.equal(res.status, 200);
    const body = (await res.json()) as { ok: boolean; clusters_upserted: number };
    assert.equal(body.ok, true);
    assert.equal(body.clusters_upserted, 1);
  });
});
