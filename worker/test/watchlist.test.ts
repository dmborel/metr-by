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
  overrides: Partial<{
    source: "kufar" | "realt";
    address: string | null;
    yandex_building_key: string | null;
    lat: number | null;
    lon: number | null;
    first_seen_at: string;
    last_seen_at: string;
  }> = {},
) {
  const now = new Date(Date.now() + 5_000).toISOString();
  const source = overrides.source ?? "kufar";
  return {
    ad_id: adId,
    source,
    ad_link:
      source === "realt"
        ? `https://realt.by/sale-flats/object/${adId.replace(/^realt:/, "")}/`
        : `https://re.kufar.by/vi/${adId}`,
    cluster_id: `c-${adId}`,
    status: "active" as const,
    price_usd: priceUsd,
    price_byn: Math.round(priceUsd * 3.1),
    currency: "USD",
    first_price_usd: priceUsd,
    rooms: 2,
    area_total: 54.2,
    area_snb: null,
    area_living: 30,
    area_kitchen: 10,
    floor: 8,
    total_floors: 15,
    year_built: 2022,
    is_new_build: false,
    is_business_apartment: false,
    house_type: "Каркас-блок",
    flat_repair: "Евроремонт",
    ceiling_height: null,
    balcony: null,
    bathroom: null,
    district: "Октябрьский",
    microdistrict: "Минск-Мир",
    apartment_complex: null,
    distance_to_center_km: 3.5,
    address: overrides.address !== undefined ? overrides.address : "Игоря Лученка ул, 22, Минск",
    yandex_building_key:
      overrides.yandex_building_key !== undefined
        ? overrides.yandex_building_key
        : "минск|игоря лученка|22",
    lat: overrides.lat !== undefined ? overrides.lat : 53.8685,
    lon: overrides.lon !== undefined ? overrides.lon : 27.5471,
    metro_station: "Аэродромная",
    metro_walk_min: 6,
    subject: "2-комн. квартира",
    body_short: "Хороший ремонт",
    cover_image_path: null,
    image_paths_json: "[]",
    company_ad: false,
    account_id: null,
    seller_name: null,
    trademark: null,
    vat_number: null,
    deal_score: 72,
    peer_discount_pct: -8.5,
    gross_yield_pct: 6.2,
    payback_years: 16.1,
    list_time: now,
    first_seen_at: overrides.first_seen_at ?? now,
    last_seen_at: overrides.last_seen_at ?? now,
    payload_hash: `hash-${adId}-${priceUsd}`,
  };
}

function makeEnv(db: D1Database, extra: Partial<WorkerEnv> = {}): WorkerEnv {
  return {
    DB: db,
    INTERNAL_INGEST_TOKEN: "test-ingest-token",
    TELEGRAM_BOT_TOKEN: "123456:TEST_TOKEN",
    TELEGRAM_CHAT_ID: "-100999888",
    ...extra,
  };
}

async function withMockedFetch<T>(
  handler: (url: string, init?: RequestInit) => Promise<Response>,
  fn: () => Promise<T>,
): Promise<T> {
  const original = globalThis.fetch;
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    return handler(url, init);
  }) as typeof fetch;
  try {
    return await fn();
  } finally {
    globalThis.fetch = original;
  }
}

describe("Watchlist CRUD & Auth", () => {
  it("supports GET, POST (with dedup), and DELETE without admin token in local dev", async () => {
    const env = makeEnv(createInMemoryD1());

    const emptyRes = await handleRequest(new Request("http://localhost/api/watchlist"), env);
    assert.equal(emptyRes.status, 200);
    const emptyBody = (await emptyRes.json()) as { items: unknown[] };
    assert.equal(emptyBody.items.length, 0);

    const createRes = await handleRequest(
      new Request("http://localhost/api/watchlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          label: "Игоря Лученка ул, 22, Минск",
          yandex_building_key: "минск|игоря лученка|22",
          lat: 53.8685,
          lon: 27.5471,
        }),
      }),
      env,
    );
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as { item: { id: string; street_norm: string; house_norm: string }; created: boolean };
    assert.equal(created.created, true);
    assert.equal(created.item.street_norm, "игоря лученка");
    assert.equal(created.item.house_norm, "22");

    // Duplicate formatted differently returns 200 created=false
    const dupRes = await handleRequest(
      new Request("http://localhost/api/watchlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label: "ул. Игоря Лученка, д. 22" }),
      }),
      env,
    );
    assert.equal(dupRes.status, 200);
    const dup = (await dupRes.json()) as { item: { id: string }; created: boolean };
    assert.equal(dup.created, false);
    assert.equal(dup.item.id, created.item.id);

    // Delete
    const delRes = await handleRequest(
      new Request(`http://localhost/api/watchlist/${created.item.id}`, { method: "DELETE" }),
      env,
    );
    assert.equal(delRes.status, 200);

    const afterDel = await handleRequest(new Request("http://localhost/api/watchlist"), env);
    assert.equal(((await afterDel.json()) as { items: unknown[] }).items.length, 0);
  });

  it("enforces WATCHLIST_ADMIN_TOKEN on POST and DELETE while keeping GET readable", async () => {
    const env = makeEnv(createInMemoryD1(), { WATCHLIST_ADMIN_TOKEN: "secret-pin" });

    const getRes = await handleRequest(new Request("http://localhost/api/watchlist"), env);
    assert.equal(getRes.status, 200);

    const unauthPost = await handleRequest(
      new Request("http://localhost/api/watchlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label: "ул. Брилевская, 54" }),
      }),
      env,
    );
    assert.equal(unauthPost.status, 401);

    const authPost = await handleRequest(
      new Request("http://localhost/api/watchlist", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer secret-pin",
        },
        body: JSON.stringify({ label: "ул. Брилевская, 54" }),
      }),
      env,
    );
    assert.equal(authPost.status, 201);
    const { item } = (await authPost.json()) as { item: { id: string } };

    const unauthDel = await handleRequest(
      new Request(`http://localhost/api/watchlist/${item.id}`, { method: "DELETE" }),
      env,
    );
    assert.equal(unauthDel.status, 401);

    const authDel = await handleRequest(
      new Request(`http://localhost/api/watchlist/${item.id}`, {
        method: "DELETE",
        headers: { Authorization: "Bearer secret-pin" },
      }),
      env,
    );
    assert.equal(authDel.status, 200);
  });
});

describe("Watchlist Telegram Push Alerts on Ingest", () => {
  it("sends alerts for new cross-portal listings, price drops & increases, suppresses backfill and retries", async () => {
    const db = createInMemoryD1();
    const env = makeEnv(db);

    // Add watch for Игоря Лученка 22
    await handleRequest(
      new Request("http://localhost/api/watchlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          label: "Игоря Лученка ул, 22, Минск",
          yandex_building_key: "минск|игоря лученка|22",
          lat: 53.8685,
          lon: 27.5471,
        }),
      }),
      env,
    );

    const sentMessages: { url: string; text: string }[] = [];

    await withMockedFetch(
      async (url, init) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as { text: string };
        sentMessages.push({ url, text: body.text });
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
      async () => {
        // 1. Ingest: one new Realt.by listing (null yandex_building_key) + one pre-existing backfill listing
        const oldTime = new Date(Date.now() - 86_400_000).toISOString();
        const chunk1 = {
          run_id: "run-1",
          run_type: "incremental",
          status: "ok",
          shards_completed: 1,
          shards_expected: 1,
          ads_fetched: 2,
          is_final_chunk: true,
          listings: [
            makeListing("realt:4245708", 92500, {
              source: "realt",
              address: "г. Минск, ул. Игоря Лученка, д. 22",
              yandex_building_key: null,
            }),
            makeListing("old-1", 80000, {
              first_seen_at: oldTime,
            }),
          ],
          price_events: [],
        };

        const res1 = await handleRequest(
          new Request("http://localhost/internal/ingest", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: "Bearer test-ingest-token",
            },
            body: JSON.stringify(chunk1),
          }),
          env,
        );
        assert.equal(res1.status, 200);
        assert.equal(sentMessages.length, 1);
        assert.match(sentMessages[0]!.text, /Новое объявление.*Realt\.by/);
        assert.match(sentMessages[0]!.text, /\$92,500/);

        // 2. Price drop + price increase on existing listings
        const chunk2 = {
          run_id: "run-2",
          run_type: "incremental",
          status: "ok",
          shards_completed: 1,
          shards_expected: 1,
          ads_fetched: 2,
          is_final_chunk: true,
          listings: [
            makeListing("realt:4245708", 89000, {
              source: "realt",
              address: "г. Минск, ул. Игоря Лученка, д. 22",
              yandex_building_key: null,
            }),
            makeListing("old-1", 83000),
          ],
          price_events: [
            {
              ad_id: "realt:4245708",
              cluster_id: "c-realt:4245708",
              observed_at: new Date().toISOString(),
              prev_price_usd: 92500,
              new_price_usd: 89000,
              delta_usd: -3500,
              delta_pct: -3.78,
              is_alert_worthy: true,
            },
            {
              ad_id: "old-1",
              cluster_id: "c-old-1",
              observed_at: new Date().toISOString(),
              prev_price_usd: 80000,
              new_price_usd: 83000,
              delta_usd: 3000,
              delta_pct: 3.75,
              is_alert_worthy: false,
            },
          ],
        };

        const res2 = await handleRequest(
          new Request("http://localhost/internal/ingest", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: "Bearer test-ingest-token",
            },
            body: JSON.stringify(chunk2),
          }),
          env,
        );
        assert.equal(res2.status, 200);
        assert.equal(sentMessages.length, 3);
        assert.match(sentMessages[1]!.text, /Снижение цены/);
        assert.match(sentMessages[1]!.text, /-\$3,500/);
        assert.match(sentMessages[2]!.text, /Повышение цены/);
        assert.match(sentMessages[2]!.text, /\+\$3,000/);

        // 3. Re-posting the exact same chunk2 must send 0 duplicate messages
        const resRetry = await handleRequest(
          new Request("http://localhost/internal/ingest", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: "Bearer test-ingest-token",
            },
            body: JSON.stringify(chunk2),
          }),
          env,
        );
        assert.equal(resRetry.status, 200);
        assert.equal(sentMessages.length, 3);
      },
    );
  });

  it("collapses > 5 events in one ingest batch into a single digest message", async () => {
    const db = createInMemoryD1();
    const env = makeEnv(db);

    await handleRequest(
      new Request("http://localhost/api/watchlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label: "Игоря Лученка ул, 22" }),
      }),
      env,
    );

    const sentMessages: string[] = [];
    await withMockedFetch(
      async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as { text: string };
        sentMessages.push(body.text);
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
      async () => {
        const listings = Array.from({ length: 7 }, (_, i) => makeListing(`burst-${i}`, 70000 + i * 1000));
        const res = await handleRequest(
          new Request("http://localhost/internal/ingest", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: "Bearer test-ingest-token",
            },
            body: JSON.stringify({
              run_id: "run-burst",
              run_type: "incremental",
              status: "ok",
              shards_completed: 1,
              shards_expected: 1,
              ads_fetched: 7,
              is_final_chunk: true,
              listings,
              price_events: [],
            }),
          }),
          env,
        );
        assert.equal(res.status, 200);
        assert.equal(sentMessages.length, 1);
        assert.match(sentMessages[0]!, /7 событий/);
      },
    );
  });

  it("does not fail ingest when Telegram returns 500 or when Telegram is unconfigured", async () => {
    const db = createInMemoryD1();

    // Unconfigured Telegram
    const envNoTg = makeEnv(db, { TELEGRAM_BOT_TOKEN: undefined, TELEGRAM_CHAT_ID: undefined });
    await handleRequest(
      new Request("http://localhost/api/watchlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label: "Игоря Лученка ул, 22" }),
      }),
      envNoTg,
    );

    const resNoTg = await handleRequest(
      new Request("http://localhost/internal/ingest", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer test-ingest-token",
        },
        body: JSON.stringify({
          run_id: "run-notg",
          run_type: "incremental",
          status: "ok",
          shards_completed: 1,
          shards_expected: 1,
          ads_fetched: 1,
          is_final_chunk: true,
          listings: [makeListing("notg-1", 85000)],
          price_events: [],
        }),
      }),
      envNoTg,
    );
    assert.equal(resNoTg.status, 200);

    // Telegram HTTP 500
    const envWithTg = makeEnv(db);
    await withMockedFetch(
      async () => new Response("telegram error", { status: 500 }),
      async () => {
        const resErr = await handleRequest(
          new Request("http://localhost/internal/ingest", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: "Bearer test-ingest-token",
            },
            body: JSON.stringify({
              run_id: "run-tgerr",
              run_type: "incremental",
              status: "ok",
              shards_completed: 1,
              shards_expected: 1,
              ads_fetched: 1,
              is_final_chunk: true,
              listings: [makeListing("tgerr-1", 86000)],
              price_events: [],
            }),
          }),
          envWithTg,
        );
        assert.equal(resErr.status, 200);
      },
    );
  });
});
