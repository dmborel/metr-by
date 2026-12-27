import test from "node:test";
import assert from "node:assert/strict";
import { asUsdDollars, type NormalizedListing } from "@metr-by/shared";
import {
  findTier1CandidatePairs,
  isTier1Match,
  streetsMatchForDedup,
} from "../src/dedup/tier1.js";
import {
  isHighConfidenceCrossPortalMatch,
  verifyTier2Pairs,
  type ImageHashPair,
} from "../src/dedup/tier2.js";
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

test("Tier-1 + Tier-2 auto-verifies full Kufar street names against surname-only Realt.by names and corps/slash houses", async () => {
  const kufarSkoriny = makeFlat({
    ad_id: "109200001",
    source: "kufar",
    address: "Франциска Скорины ул, 5, Минск",
    yandex_building_key: "~street-frantsiska-skoriny~house-5",
    rooms: 1,
    area_total: 46.3,
    floor: 2,
    total_floors: 24,
    price_usd: asUsdDollars(135006),
    geo: { lat: 53.9301, lon: 27.6521 },
  });
  const realtSkoriny = makeFlat({
    ad_id: "realt:900001",
    source: "realt",
    address: "Минск Скорины ул. 5",
    yandex_building_key: null,
    rooms: 1,
    area_total: 46.3,
    floor: 2,
    total_floors: 24,
    price_usd: asUsdDollars(135006),
    geo: { lat: 53.93012, lon: 27.65214 },
  });

  const pairs = findTier1CandidatePairs([kufarSkoriny, realtSkoriny]);
  assert.equal(pairs.length, 1);
  assert.equal(isHighConfidenceCrossPortalMatch(pairs[0]!), true);
  const verified = await verifyTier2Pairs(pairs);
  assert.equal(verified.length, 1);

  // Corps vs slash house notation (8к1 vs 8/1) matches across portals
  const kufarCorps = makeFlat({
    ad_id: "109200002",
    source: "kufar",
    address: "Алибегова ул, 8к1, Минск",
    yandex_building_key: null,
    rooms: 1,
    area_total: 45.9,
    floor: 5,
    total_floors: 7,
    price_usd: asUsdDollars(119000),
  });
  const realtSlash = makeFlat({
    ad_id: "realt:900002",
    source: "realt",
    address: "Минск Алибегова ул. 8/1",
    yandex_building_key: null,
    rooms: 1,
    area_total: 45.9,
    floor: 5,
    total_floors: 7,
    price_usd: asUsdDollars(119000),
  });
  assert.ok(isTier1Match(kufarCorps, realtSlash) !== null);

  // Space-separated corps on Realt.by ("4 1", "67 1") matches Kufar "4к1", "67к1"
  const kufarOboinaya = makeFlat({
    ad_id: "109200003",
    source: "kufar",
    address: "Обойная ул, 4к1, Минск",
    yandex_building_key: null,
    rooms: 3,
    area_total: 122.2,
    floor: 5,
    total_floors: 10,
    price_usd: asUsdDollars(300000),
  });
  const realtOboinaya = makeFlat({
    ad_id: "realt:900003",
    source: "realt",
    address: "Минск Обойная ул. 4 1",
    yandex_building_key: null,
    rooms: 3,
    area_total: 122.2,
    floor: 5,
    total_floors: 10,
    price_usd: asUsdDollars(300000),
  });
  const oboinayaPairs = findTier1CandidatePairs([kufarOboinaya, realtOboinaya]);
  assert.equal(oboinayaPairs.length, 1);
  assert.equal(isHighConfidenceCrossPortalMatch(oboinayaPairs[0]!), true);

  // Realt.by "просп." matches Kufar "пр" on the same prospect
  const kufarMira = makeFlat({
    ad_id: "109200004",
    source: "kufar",
    address: "Мира пр, 1, Минск",
    yandex_building_key: null,
    rooms: 1,
    area_total: 43.7,
    floor: 6,
    total_floors: 24,
    price_usd: asUsdDollars(119990),
  });
  const realtMira = makeFlat({
    ad_id: "realt:900004",
    source: "realt",
    address: "Минск Мира просп. 1",
    yandex_building_key: null,
    rooms: 1,
    area_total: 43.7,
    floor: 6,
    total_floors: 24,
    price_usd: asUsdDollars(119990),
  });
  const miraPairs = findTier1CandidatePairs([kufarMira, realtMira]);
  assert.equal(miraPairs.length, 1);
  assert.equal(isHighConfidenceCrossPortalMatch(miraPairs[0]!), true);

  // Distinct numbered streets with shared surname must NEVER match
  assert.equal(streetsMatchForDedup("1-й кольцова", "2-й кольцова"), false);
  assert.equal(streetsMatchForDedup("ф скорины", "франциска скорины"), true);
});

test("SNB vs non-SNB area gap (e.g. 50.5m² vs 42.6m²) enters visual-only Tier-2 and merges only on photo match", async () => {
  const kufarLynkova = makeFlat({
    ad_id: "109300001",
    source: "kufar",
    address: "Михася Лынькова ул, 35, Минск",
    yandex_building_key: "~street-mihasya-lynkowa~house-35",
    rooms: 1,
    area_total: 50.5,
    area_snb: null,
    floor: 11,
    total_floors: 15,
    price_usd: asUsdDollars(135000),
    geo: { lat: 53.9271, lon: 27.4932 },
  });
  const realtLynkova = makeFlat({
    ad_id: "realt:930001",
    source: "realt",
    address: "Минск Лынькова ул. 35",
    yandex_building_key: null,
    rooms: 1,
    area_total: 42.6,
    area_snb: null,
    floor: 11,
    total_floors: 15,
    price_usd: asUsdDollars(135000),
    geo: { lat: 53.92712, lon: 27.49322 },
  });

  const pairs = findTier1CandidatePairs([kufarLynkova, realtLynkova]);
  assert.equal(pairs.length, 1);
  assert.equal(pairs[0]?.matchReason, "snb_area_visual");
  // Must NOT auto-verify without visual photo confirmation
  assert.equal(isHighConfidenceCrossPortalMatch(pairs[0]!), false);

  const withoutPhotos = await verifyTier2Pairs(pairs, new Map());
  assert.equal(withoutPhotos.length, 0);

  const sharedHash: ImageHashPair = {
    path: "img1.jpg",
    dhashFull: 0x123456789abcdef0n,
    dhashCrop: 0x123456789abcdef0n,
    phashFull: 0x0fedcba987654321n,
    phashCrop: 0x0fedcba987654321n,
  };
  const withPhotoMatch = await verifyTier2Pairs(
    pairs,
    new Map([
      [kufarLynkova.ad_id, [sharedHash]],
      [realtLynkova.ad_id, [sharedHash]],
    ]),
  );
  assert.equal(withPhotoMatch.length, 1);
});
