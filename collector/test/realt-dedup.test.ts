import test from "node:test";
import assert from "node:assert/strict";
import { asUsdDollars, type NormalizedListing } from "@metr-by/shared";
import { findTier1CandidatePairs } from "../src/dedup/tier1.js";
import { isHighConfidenceCrossPortalMatch } from "../src/dedup/tier2.js";
import { buildClusters } from "../src/dedup/cluster.js";

function makeFlat(overrides: Partial<NormalizedListing> & { ad_id: string }): NormalizedListing {
  return {
    source: "kufar",
    ad_link: `https://re.kufar.by/vi/${overrides.ad_id}`,
    list_time: "2026-12-10T07:00:00Z",
    price_usd: asUsdDollars(95000),
    price_byn: null,
    currency: "USD",
    rooms: 2,
    area_total: 54.5,
    area_snb: null,
    area_living: 32.0,
    area_kitchen: 10.0,
    floor: 9,
    total_floors: 16,
    year_built: 2016,
    is_new_build: false,
    is_business_apartment: false,
    house_type: "Каркасно-блочный",
    flat_repair: "Евроремонт",
    ceiling_height: null,
    balcony: "Лоджия",
    bathroom: null,
    district: "Первомайский",
    microdistrict: "Маяк Минска",
    apartment_complex: "ЖК Маяк Минска",
    distance_to_center_km: 6.1,
    address: "Туровского ул, 16, Минск",
    yandex_building_key: "~street-turovskogo~house-16",
    geo: { lat: 53.931, lon: 27.6552 },
    metro_station: "Восток",
    metro_walk_min: 7,
    subject: "2-комн. квартира",
    body_short: null,
    image_paths: [],
    cover_image_path: null,
    company_ad: true,
    account_id: "acc-1",
    seller_name: null,
    trademark: null,
    vat_number: null,
    payload_hash: `hash-${overrides.ad_id}`,
    ...overrides,
  };
}

test("cross-portal Tier-1 dedup matches Kufar and Realt.by listings for the same flat and computes unified Cluster CDOM", () => {
  const kufarAd = makeFlat({
    ad_id: "109000111",
    source: "kufar",
    price_usd: asUsdDollars(98000),
    geo: { lat: 53.93102, lon: 27.65525 },
  });

  const realtAd = makeFlat({
    ad_id: "realt:4245708",
    source: "realt",
    ad_link: "https://realt.by/sale-flats/object/4245708/",
    price_usd: asUsdDollars(95000),
    yandex_building_key: null, // Realt.by relies on geo_150m
    geo: { lat: 53.931, lon: 27.6552 },
    area_total: 54.8, // within 1.0 m2
  });

  const pairs = findTier1CandidatePairs([kufarAd, realtAd]);
  assert.equal(pairs.length, 1);
  assert.equal(pairs[0]?.matchReason, "geo_150m");

  const priorFirstSeen = new Map<string, string>([
    ["109000111", "2026-12-01T07:00:00Z"],
    ["realt:4245708", "2026-12-11T07:00:00Z"],
  ]);

  const clustering = buildClusters([kufarAd, realtAd], pairs, priorFirstSeen, "2026-12-12T07:00:00Z");
  assert.equal(clustering.clusters.length, 1);
  const cluster = clustering.clusters[0]!;
  assert.equal(cluster.member_count, 2);
  assert.equal(cluster.min_price_usd, 95000);
  assert.equal(cluster.max_price_usd, 98000);
  assert.equal(clustering.cdomDaysByCluster.get(cluster.cluster_id), 11);
});

test("isHighConfidenceCrossPortalMatch auto-verifies exact cross-portal secondary pairs and rejects ambiguous ones", () => {
  const kufarVeliko = makeFlat({
    ad_id: "109123456",
    source: "kufar",
    address: "Великоморская ул, 12, Минск",
    rooms: 1,
    area_total: 43.5,
    floor: 8,
    total_floors: 9,
    price_usd: asUsdDollars(99167),
  });
  const realtVeliko = makeFlat({
    ad_id: "realt:555111",
    source: "realt",
    address: "Минск Великоморская ул. 12",
    rooms: 1,
    area_total: 43.5,
    floor: 8,
    total_floors: 9,
    price_usd: asUsdDollars(98997),
  });
  assert.equal(
    isHighConfidenceCrossPortalMatch({ a: kufarVeliko, b: realtVeliko, matchReason: "geo_150m" }),
    true,
  );

  // Same portal must not auto-verify (needs visual confirmation)
  assert.equal(
    isHighConfidenceCrossPortalMatch({
      a: kufarVeliko,
      b: { ...realtVeliko, ad_id: "109123457", source: "kufar" },
      matchReason: "geo_150m",
    }),
    false,
  );

  // > 3% price difference must not auto-verify
  assert.equal(
    isHighConfidenceCrossPortalMatch({
      a: kufarVeliko,
      b: { ...realtVeliko, price_usd: asUsdDollars(94000) },
      matchReason: "geo_150m",
    }),
    false,
  );
});
