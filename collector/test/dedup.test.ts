import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { asUsdDollars, type NormalizedListing } from "@metr-by/shared";
import { findTier1CandidatePairs, isTier1Match } from "../src/dedup/tier1.js";
import {
  countVisualMatches,
  findTemplateHashes,
  verifyTier2Pairs,
  type ImageHashPair,
} from "../src/dedup/tier2.js";
import { buildClusters } from "../src/dedup/cluster.js";

function makeFlat(overrides: Partial<NormalizedListing> & { ad_id: string }): NormalizedListing {
  return {
    source: "kufar",
    ad_link: `https://re.kufar.by/vi/${overrides.ad_id}`,
    list_time: "2026-12-06T07:00:00Z",
    price_usd: asUsdDollars(68000),
    price_byn: 220000,
    currency: "USD",
    rooms: 1,
    area_total: 42.0,
    area_snb: null,
    area_living: 20.0,
    area_kitchen: 9.0,
    floor: 5,
    total_floors: 9,
    year_built: 2015,
    is_new_build: false,
    is_business_apartment: false,
    house_type: "Панельный",
    flat_repair: "Хороший",
    ceiling_height: null,
    balcony: "Лоджия",
    bathroom: "Раздельный",
    district: "Московский",
    microdistrict: "Грушевка",
    apartment_complex: null,
    distance_to_center_km: 3.5,
    address: "пр-т Дзержинского, 15",
    yandex_building_key: "~street-dzerzhinskogo~house-15",
    geo: { lat: 53.8869, lon: 27.5152 },
    metro_station: "Грушевка",
    metro_walk_min: 4,
    subject: "1-комн. квартира",
    body_short: null,
    image_paths: ["adim1/p1.jpg", "adim1/p2.jpg"],
    cover_image_path: "adim1/p1.jpg",
    company_ad: true,
    account_id: "1",
    seller_name: "ООО Риэлт",
    trademark: "ЭТАЖИ",
    vat_number: "191234567",
    payload_hash: "h",
    ...overrides,
  };
}

function makeHash(path: string, value: bigint): ImageHashPair {
  return { path, dhashFull: value, dhashCrop: value, phashFull: value, phashCrop: value };
}

describe("Deduplication Tier-1, Tier-2 & Union-Find clustering (US2)", () => {
  it("enforces floor veto and new-build veto in Tier-1", () => {
    const a = makeFlat({ ad_id: "1", floor: 5 });
    const diffFloor = makeFlat({ ad_id: "2", floor: 6 });
    const newBuild = makeFlat({ ad_id: "3", floor: 5, is_new_build: true });
    const matching = makeFlat({ ad_id: "4", floor: 5, area_total: 42.6 });

    assert.equal(isTier1Match(a, diffFloor), null);
    assert.equal(isTier1Match(a, newBuild), null);
    assert.equal(isTier1Match(a, matching), "yandex_key");

    const pairs = findTier1CandidatePairs([a, diffFloor, newBuild, matching]);
    assert.equal(pairs.length, 1);
    assert.equal(pairs[0]?.a.ad_id, "1");
    assert.equal(pairs[0]?.b.ad_id, "4");
  });

  it("filters template images shared by >= 4 distinct ads in Tier-2", () => {
    const templateHash = 0x1111222233334444n;
    const unique1 = 0xaaaa0000bbbb1111n;
    const unique2 = 0xcccc0000dddd2222n;

    const hashes = new Map<string, ImageHashPair[]>([
      ["1", [makeHash("t.jpg", templateHash), makeHash("u1.jpg", unique1)]],
      ["2", [makeHash("t.jpg", templateHash), makeHash("u1b.jpg", unique1)]],
      ["3", [makeHash("t.jpg", templateHash)]],
      ["4", [makeHash("t.jpg", templateHash)]],
    ]);

    const templates = findTemplateHashes(hashes);
    assert.ok(templates.size >= 1);
    // Only 1 non-template match (unique1) -> below MIN_MATCHING_PHOTOS (2)
    assert.equal(countVisualMatches(hashes.get("1")!, hashes.get("2")!, templates), 1);

    // Adding a 2nd non-template photo match triggers merge
    hashes.get("1")!.push(makeHash("u2.jpg", unique2));
    hashes.get("2")!.push(makeHash("u2b.jpg", unique2));
    assert.equal(countVisualMatches(hashes.get("1")!, hashes.get("2")!, templates), 2);
  });

  it("enforces Union-Find cluster diameter guard and computes Cluster CDOM", async () => {
    const a = makeFlat({ ad_id: "10", area_total: 40.0, price_usd: asUsdDollars(65000) });
    const b = makeFlat({ ad_id: "11", area_total: 40.8, price_usd: asUsdDollars(66000) });
    const c = makeFlat({ ad_id: "12", area_total: 41.6, price_usd: asUsdDollars(67000) }); // |41.6 - 40.0| = 1.6 > 1.0 -> diameter guard veto!

    const pairs = findTier1CandidatePairs([a, b, c]);
    const h1 = makeHash("p1.jpg", 0x123456789abcdef0n);
    const h2 = makeHash("p2.jpg", 0x0fedcba987654321n);
    const precomputed = new Map<string, ImageHashPair[]>([
      ["10", [h1, h2]],
      ["11", [h1, h2]],
      ["12", [h1, h2]],
    ]);

    const verified = await verifyTier2Pairs(pairs, precomputed);
    const prior = new Map<string, string>([
      ["10", "2026-11-20T08:00:00Z"],
      ["11", "2026-12-01T08:00:00Z"],
    ]);

    const result = buildClusters([a, b, c], verified, prior, "2026-12-06T08:00:00Z");

    // 10 & 11 merged; 12 kept separate by diameter guard
    assert.equal(result.clusterIdByAd.get("10"), result.clusterIdByAd.get("11"));
    assert.notEqual(result.clusterIdByAd.get("10"), result.clusterIdByAd.get("12"));

    const mergedClusterId = result.clusterIdByAd.get("10")!;
    assert.equal(result.cdomDaysByCluster.get(mergedClusterId), 16);
  });
});
