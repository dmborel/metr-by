import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { ANALYTICS_SNAPSHOT_KEY, type AnalyticsPayload } from "@metr-by/shared";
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
    async batch(stmts: D1PreparedStatement[]) {
      const results = [];
      for (const s of stmts) {
        results.push(await s.run());
      }
      return results;
    },
    async exec(sql: string) {
      sqlite.exec(sql);
      return { count: 1, duration: 0 };
    },
  } as unknown as D1Database;
}

const SAMPLE_PAYLOAD: AnalyticsPayload = {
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
      mom_pct: 1.1,
      yoy_pct: 6.4,
      listing_count: 4200,
    },
  ],
  daily_supply_pulse: [
    {
      snapshot_date: "2026-12-15",
      segment: "flats",
      build_type: "all",
      source: "all",
      active_count: 5100,
      new_count: 110,
      closed_count: 95,
      net_change: 15,
      median_ppsm: 1680,
    },
  ],
  daily_price_cut_velocity: [
    {
      snapshot_date: "2026-12-15",
      segment: "flats",
      build_type: "all",
      source: "all",
      cuts_count: 40,
      rolling_7d_avg_cuts: 36.5,
      median_cut_usd: -2500,
      median_cut_pct: -2.7,
      drops_count: 40,
      raises_count: 12,
    },
  ],
  biggest_daily_drops: [],
  weekly_absorption: [],
  cdom_discount_curve: [],
};

describe("Worker Analytics Endpoints (US4)", () => {
  it("returns 404 with no-store before first sync, enforces auth and Zod validation, and serves cached 200 after sync", async () => {
    const env: WorkerEnv = {
      DB: createInMemoryD1(),
      INTERNAL_INGEST_TOKEN: "secret-token",
    };

    const emptyRes = await handleRequest(new Request("http://localhost/api/analytics"), env);
    assert.equal(emptyRes.status, 404);
    assert.equal(emptyRes.headers.get("Cache-Control"), "no-store");

    const unauthRes = await handleRequest(
      new Request("http://localhost/internal/analytics", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(SAMPLE_PAYLOAD),
      }),
      env,
    );
    assert.equal(unauthRes.status, 401);

    const postRes = await handleRequest(
      new Request("http://localhost/internal/analytics", {
        method: "POST",
        headers: {
          Authorization: "Bearer secret-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify(SAMPLE_PAYLOAD),
      }),
      env,
    );
    assert.equal(postRes.status, 200);
    const postBody = (await postRes.json()) as { ok: boolean; key: string; as_of_date: string };
    assert.equal(postBody.ok, true);
    assert.equal(postBody.key, ANALYTICS_SNAPSHOT_KEY);
    assert.equal(postBody.as_of_date, "2026-12-15");

    const badRes = await handleRequest(
      new Request("http://localhost/internal/analytics", {
        method: "POST",
        headers: {
          Authorization: "Bearer secret-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ version: 999 }),
      }),
      env,
    );
    assert.equal(badRes.status, 400);

    const getRes = await handleRequest(new Request("http://localhost/api/analytics"), env);
    assert.equal(getRes.status, 200);
    assert.equal(getRes.headers.get("Cache-Control"), "private, no-cache");
    const etag = getRes.headers.get("ETag");
    assert.ok(etag);
    assert.ok(getRes.headers.get("X-Snapshot-Updated-At"));
    const body = (await getRes.json()) as AnalyticsPayload;
    assert.equal(body.as_of_date, "2026-12-15");
    assert.equal(body.price_index_monthly[0]?.median_ppsm, 1680);

    const notModifiedRes = await handleRequest(
      new Request("http://localhost/api/analytics", {
        headers: { "If-None-Match": etag },
      }),
      env,
    );
    assert.equal(notModifiedRes.status, 304);
    assert.equal(notModifiedRes.headers.get("ETag"), etag);
  });
});
