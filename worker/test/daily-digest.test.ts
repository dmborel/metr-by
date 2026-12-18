import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  computeDailyDigestMetrics,
  formatDailyDigestHtml,
  sendDailyDigest,
} from "../src/notifications/daily-digest.js";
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
          const info = sqlite.prepare(query).run(...(params as never[]));
          return { success: true, meta: { changes: Number(info.changes ?? 0) } };
        },
        async all<T = Record<string, unknown>>() {
          const results = sqlite.prepare(query).all(...(params as never[])) as T[];
          return { success: true, results, meta: {} };
        },
        async first<T = Record<string, unknown>>() {
          const row = sqlite.prepare(query).get(...(params as never[])) as T | undefined;
          return row ?? null;
        },
      };
      return stmtObj;
    },
  } as unknown as D1Database;
}

describe("Telegram Daily Digest", () => {
  it("aggregates 24h new ads, price drops/raises, closed ads by platform & room and formats native HTML", async () => {
    const db = createInMemoryD1();
    const now = "2026-12-15T06:00:00.000Z";
    const recent = "2026-12-15T02:00:00.000Z";
    const old = "2026-12-10T02:00:00.000Z";

    const insertListing = async (
      id: string,
      source: "kufar" | "realt",
      status: "active" | "inactive",
      rooms: number,
      price: number,
      area: number,
      isBiz: number,
      firstSeen: string,
      lastSeen: string,
      inactiveAt: string | null = null,
    ) => {
      await db
        .prepare(
          `INSERT INTO listings (
             ad_id, source, ad_link, cluster_id, status, price_usd, rooms, area_total,
             is_new_build, is_business_apartment, address, subject, deal_score,
             list_time, first_seen_at, last_seen_at, inactive_at, payload_hash
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 'Квартира', 75, ?, ?, ?, ?, 'h')`,
        )
        .bind(
          id,
          source,
          `https://example.com/${id}`,
          `c-${id}`,
          status,
          price,
          rooms,
          area,
          isBiz,
          `ул. Тестовая, ${id}`,
          firstSeen,
          firstSeen,
          lastSeen,
          inactiveAt,
        )
        .run();
    };

    // Active new Kufar 2k flat
    await insertListing("k1", "kufar", "active", 2, 100000, 50, 0, recent, recent);
    // Active existing Realt 1k flat (had a price drop)
    await insertListing("r1", "realt", "active", 1, 75000, 35, 0, old, recent);
    // Closed Kufar 3k flat (legacy row without inactive_at falls back to last_seen_at)
    await insertListing("k2", "kufar", "inactive", 3, 130000, 70, 0, old, recent);
    // Closed Realt 2k flat: last_seen_at is 30h ago (3 missed 6h runs), inactive_at is recent
    await insertListing("r2", "realt", "inactive", 2, 110000, 55, 0, old, "2026-12-14T00:00:00.000Z", recent);
    // Active new business apartment
    await insertListing("b1", "realt", "active", 1, 60000, 40, 1, recent, recent);

    await db
      .prepare(
        `INSERT INTO listing_price_history (
           ad_id, cluster_id, observed_at, prev_price_usd, new_price_usd,
           delta_usd, delta_pct, is_alert_worthy
         ) VALUES ('r1', 'c-r1', ?, 80000, 75000, -5000, -6.25, 1)`,
      )
      .bind(recent)
      .run();

    const metrics = await computeDailyDigestMetrics(db, now);
    assert.equal(metrics.flatsActive, 2);
    assert.equal(metrics.platforms[0]!.added, 1); // kufar
    assert.equal(metrics.platforms[0]!.closed, 1); // kufar
    assert.equal(metrics.platforms[1]!.drops, 1); // realt
    assert.equal(metrics.platforms[1]!.closed, 1); // realt (counted via inactive_at despite 30h-old last_seen_at)
    assert.equal(metrics.biz.active, 1);
    assert.equal(metrics.biz.added, 1);
    assert.equal(metrics.topDrops.length, 1);

    const { html, replyMarkup } = formatDailyDigestHtml(metrics);
    assert.match(html, /<blockquote><b>По площадкам \(24ч\)<\/b>/);
    assert.match(html, /<pre>Комн/);
    assert.match(html, /<blockquote expandable>/);
    assert.match(html, /Бизнес-апарты/);
    assert.equal(replyMarkup.inline_keyboard[0]![0]!.text, "📊 Открыть metr.by");

    let capturedBody: Record<string, unknown> | null = null;
    const env: WorkerEnv = {
      DB: db,
      INTERNAL_INGEST_TOKEN: "t",
      TELEGRAM_BOT_TOKEN: "123:abc",
      TELEGRAM_CHAT_ID: "-5564690170",
    };

    const res = await sendDailyDigest(
      env,
      (async (_url, init) => {
        capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }) as typeof fetch,
      now,
    );
    assert.equal(res.sent, true);
    assert.ok(capturedBody);
    assert.equal((capturedBody as Record<string, unknown>).parse_mode, "HTML");
    assert.ok((capturedBody as Record<string, unknown>).reply_markup);

    // Weekly (7-day) digest includes the 5-day-old listing r1 as new and formats weekly heading
    const weeklyMetrics = await computeDailyDigestMetrics(db, now, 7);
    assert.equal(weeklyMetrics.periodDays, 7);
    assert.equal(weeklyMetrics.platforms[1]!.added, 1); // r1 was 5 days ago
    const weeklyFormatted = formatDailyDigestHtml(weeklyMetrics);
    assert.match(weeklyFormatted.html, /Недельный дайджест/);
    assert.match(weeklyFormatted.html, /По площадкам \(7д\)/);
    assert.match(weeklyFormatted.html, /нетто \+0/);
  });
});
