import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { ListingStateEntry, NormalizedListing } from "@metr-by/shared";
import { backfillRealtPriceHistories } from "../src/realt/client.js";
import { parseCollectorConfig } from "../src/config.js";

function makeListing(adId: string, source: "realt" | "kufar"): NormalizedListing {
  return {
    ad_id: adId,
    source,
    ad_link: `https://realt.by/sale-flats/object/${adId.replace(/^realt:/, "")}/`,
    list_time: "2026-12-15T00:00:00.000Z",
    price_usd: 91195 as NormalizedListing["price_usd"],
    price_byn: 275000,
    currency: "BYN",
    rooms: 2,
    area_total: 58,
    area_snb: null,
    area_living: 32,
    area_kitchen: 10,
    floor: 5,
    total_floors: 9,
    year_built: 2015,
    is_new_build: false,
    is_business_apartment: false,
    house_type: null,
    flat_repair: null,
    ceiling_height: null,
    balcony: null,
    bathroom: null,
    district: "Первомайский",
    microdistrict: null,
    apartment_complex: null,
    distance_to_center_km: 4,
    address: "ул. Седых, 56",
    yandex_building_key: null,
    geo: null,
    metro_station: null,
    metro_walk_min: null,
    subject: "2-комн.",
    body_short: null,
    image_paths: [],
    cover_image_path: null,
    company_ad: true,
    account_id: null,
    seller_name: null,
    trademark: null,
    vat_number: null,
    payload_hash: "h",
  };
}

describe("Selective Realt.by Price History Backfill", () => {
  it("fetches only eligible Realt.by listings with priceChangeDirection and no prior history, respecting cap", async () => {
    const fetchedUrls: string[] = [];
    const mockFetcher = (async (input: Parameters<typeof fetch>[0]) => {
      fetchedUrls.push(String(input));
      const html = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
        props: {
          pageProps: {
            object: {
              accessConfig: { forbidPriceHistory: false },
              normalizedPriceHistory: [
                { priceRates: { "840": 91195 }, updatedAt: "2026-12-14T10:00:00+03:00", status: -1 },
                { priceRates: { "840": 95000 }, updatedAt: "2026-11-20T10:00:00+03:00", status: 0 },
              ],
            },
          },
        },
      })}</script>`;
      return new Response(html, { status: 200 });
    }) as typeof fetch;

    const priorState = new Map<string, ListingStateEntry>([
      [
        "realt:100",
        {
          ad_id: "realt:100",
          source: "realt",
          price_usd: 91195,
          first_price_usd: 95000,
          payload_hash: "h",
          cluster_id: "c-100",
          first_seen_at: "2026-12-01T00:00:00Z",
          consecutive_misses: 0,
          has_price_history: true,
        },
      ],
    ]);

    const items = [
      { listing: makeListing("kufar:1", "kufar"), rawPayload: { priceChangeDirection: -1 } },
      { listing: makeListing("realt:100", "realt"), rawPayload: { code: 100, priceChangeDirection: -1 } },
      { listing: makeListing("realt:200", "realt"), rawPayload: { code: 200, priceChangeDirection: null } },
      { listing: makeListing("realt:300", "realt"), rawPayload: { code: 300, priceChangeDirection: -1 } },
      { listing: makeListing("realt:400", "realt"), rawPayload: { code: 400, priceChangeDirection: 1 } },
    ];

    const res = await backfillRealtPriceHistories(items, priorState, {
      limit: 1,
      fetcher: mockFetcher,
      delayMs: () => 0,
    });

    assert.equal(fetchedUrls.length, 1);
    assert.equal(fetchedUrls[0], "https://realt.by/sale-flats/object/300/");
    assert.equal(res.size, 1);
    assert.equal(res.get("realt:300")?.points.length, 2);
  });

  it("parses --realt-history-limit and --skip-realt-history CLI flags", () => {
    assert.equal(parseCollectorConfig([], {}).realtHistoryLimit, 50);
    assert.equal(parseCollectorConfig(["--realt-history-limit=120"], {}).realtHistoryLimit, 120);
    assert.equal(parseCollectorConfig(["--skip-realt-history"], {}).realtHistoryLimit, 0);
  });
});
