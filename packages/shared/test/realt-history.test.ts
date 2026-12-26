import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildRealtBackfillHistory,
  extractRealtPriceHistoryFromHtml,
} from "../src/realt.schema.js";

function wrapNextData(obj: unknown): string {
  return `<html><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
    props: { pageProps: { object: obj } },
  })}</script></body></html>`;
}

describe("Realt.by Price History Backfill Parser", () => {
  it("extracts normalizedPriceHistory oldest-first and maps transitions with fx.ts deadband", () => {
    const html = wrapNextData({
      accessConfig: { forbidPriceHistory: false },
      normalizedPriceHistory: [
        {
          priceRates: { "840": 91195, "933": 275000 },
          priceCurrency: 933,
          updatedAt: "2026-12-14T10:46:02+03:00",
          status: -1,
        },
        {
          priceRates: { "840": 93300, "933": 281300 },
          priceCurrency: 933,
          updatedAt: "2026-12-01T10:00:00+03:00",
          status: -1,
        },
        {
          priceRates: { "840": 93517, "933": 282000 },
          priceCurrency: 933,
          updatedAt: "2026-11-26T17:37:31+03:00",
          status: 0,
        },
      ],
    });

    const extracted = extractRealtPriceHistoryFromHtml(html);
    assert.equal(extracted.forbidPriceHistory, false);
    assert.equal(extracted.points.length, 3);
    assert.equal(extracted.points[0]?.priceUsd, 93517);
    assert.equal(extracted.points[2]?.priceUsd, 91195);

    const plan = buildRealtBackfillHistory({
      adId: "realt:4286908",
      clusterId: "c-realt:4286908",
      currentPriceUsd: 91195,
      areaTotalM2: 60,
      history: extracted,
    });

    assert.equal(plan.firstPriceUsd, 93517);
    assert.equal(plan.firstSeenAt, "2026-11-26T14:37:31.000Z");
    // 93517 -> 93300 (-$217 / -0.23%) is below FX deadband and skipped;
    // 93300 -> 91195 (-$2105 / -2.26%) is recorded with is_backfill: true.
    assert.equal(plan.events.length, 1);
    assert.equal(plan.events[0]?.prev_price_usd, 93300);
    assert.equal(plan.events[0]?.new_price_usd, 91195);
    assert.equal(plan.events[0]?.is_backfill, true);
    assert.equal(plan.events[0]?.is_alert_worthy, false);
  });

  it("respects forbidPriceHistory and filters out >35% pricing typos", () => {
    const forbidden = extractRealtPriceHistoryFromHtml(
      wrapNextData({
        accessConfig: { forbidPriceHistory: true },
        normalizedPriceHistory: [
          { priceRates: { "840": 90000 }, updatedAt: "2026-12-10T10:00:00Z", status: -1 },
          { priceRates: { "840": 95000 }, updatedAt: "2026-11-10T10:00:00Z", status: 0 },
        ],
      }),
    );
    assert.equal(forbidden.forbidPriceHistory, true);
    assert.equal(forbidden.points.length, 0);

    const typoPlan = buildRealtBackfillHistory({
      adId: "realt:1",
      clusterId: "c-realt:1",
      currentPriceUsd: 100000,
      areaTotalM2: 50,
      history: {
        forbidPriceHistory: false,
        points: [
          { updatedAt: "2026-11-01T00:00:00.000Z", priceUsd: 200000, status: 0 },
          { updatedAt: "2026-11-02T00:00:00.000Z", priceUsd: 100000, status: -1 },
        ],
      },
    });
    assert.equal(typoPlan.firstPriceUsd, null);
    assert.equal(typoPlan.events.length, 0);
  });
});
