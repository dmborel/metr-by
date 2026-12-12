import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  asUsdDollars,
  computeDealScore,
  computeEffectiveDropUsd,
  computeGrossYield,
  decodeColumnarSnapshot,
  encodeColumnarSnapshot,
  evaluatePriceChange,
  extractYandexBuildingKey,
  getSnapshotKey,
  isLikelyPricingMistake,
  nearestMetro,
  parseKufarAd,
  parseKufarCoordinates,
  parseKufarPriceUsd,
} from "../src/index.js";

describe("Kufar per-ad parser (US1)", () => {
  it("parses a realistic Kufar ad with all verified quirks", () => {
    const rawAd = {
      ad_id: 102938475,
      ad_link: "https://re.kufar.by/vi/102938475",
      list_time: "2026-12-04T10:15:00Z",
      price_usd: "6850000",
      price_byn: "22500000",
      currency: "USD",
      subject: "1-комн. квартира, ул. Дзержинского 15",
      body_short: "Светлая квартира возле метро Грушевка",
      company_ad: true,
      account_id: 998877,
      ad_parameters: [
        { p: "rooms", v: "1" },
        { p: "size", v: 42.5 },
        { p: "size_snb", v: 44.2 },
        { p: "size_living_space", v: 24.1 },
        { p: "size_kitchen", v: 9.8 },
        { p: "floor", v: [5] },
        { p: "re_number_floors", v: [12] },
        { p: "year_built", v: 2018 },
        { p: "condition", v: "1" },
        { p: "house_type", v: "10", vl: "Каркасно-блочный" },
        { p: "flat_repair", v: "20", vl: "Евроремонт" },
        { p: "flat_ceiling_height", v: "5", vl: "от 2.7 м" },
        { p: "balcony", v: "3", vl: "Лоджия" },
        { p: "bathroom", v: "2", vl: "Совмещенный" },
        { p: "re_district", v: "170", vl: "Грушевка" },
        { p: "new_buildings_apartment_complex", v: "315", vl: "ЖК Гранд Хаус" },
        { p: "distance_to_center_km", v: "3.4" },
        { p: "trademark", v: "ЭТАЖИ" },
        { p: "coordinates", v: [27.5152, 53.8869] },
        { p: "address_tags_yandex", v: "~city-minsk~street-dzerzhinskogo~house-15" },
        { p: "area", v: "22", vl: "Московский" },
      ],
      account_parameters: [
        { p: "address", v: "пр-т Дзержинского, 15" },
        { p: "name", v: "ООО Риэлт" },
        { p: "vat_number", v: "191234567" },
      ],
      images: [
        { id: "0000", path: "adim1/abc-123.jpg" },
        { id: "0000", path: "adim1/def-456.jpg" },
      ],
    };

    const result = parseKufarAd(rawAd, "hash-1");
    assert.equal(result.ok, true);
    if (!result.ok) return;

    const l = result.listing;
    assert.equal(l.ad_id, "102938475");
    assert.equal(l.price_usd, 68500);
    assert.equal(l.price_byn, 225000);
    assert.equal(l.currency, "USD");
    assert.equal(l.rooms, 1);
    assert.equal(l.area_total, 42.5);
    assert.equal(l.area_snb, 44.2);
    assert.equal(l.house_type, "Каркасно-блочный");
    assert.equal(l.flat_repair, "Евроремонт");
    assert.equal(l.ceiling_height, "от 2.7 м");
    assert.equal(l.balcony, "Лоджия");
    assert.equal(l.bathroom, "Совмещенный");
    assert.equal(l.microdistrict, "Грушевка");
    assert.equal(l.apartment_complex, "ЖК Гранд Хаус");
    assert.equal(l.distance_to_center_km, 3.4);
    assert.equal(l.trademark, "ЭТАЖИ");
    assert.equal(l.seller_name, "ООО Риэлт");
    assert.equal(l.floor, 5);
    assert.equal(l.total_floors, 12);
    assert.equal(l.year_built, 2018);
    assert.equal(l.is_new_build, false);
    assert.deepEqual(l.geo, { lat: 53.8869, lon: 27.5152 });
    assert.equal(l.metro_station, "Грушевка");
    assert.equal(l.yandex_building_key, "~street-dzerzhinskogo~house-15");
    assert.equal(l.address, "пр-т Дзержинского, 15");
    assert.equal(l.district, "Московский");
    assert.equal(l.cover_image_path, "adim1/abc-123.jpg");
    assert.equal(l.vat_number, "191234567");
  });

  it("handles price_usd = 0, missing re_number_floors, and new-build detection", () => {
    assert.equal(parseKufarPriceUsd("0"), null);
    assert.equal(parseKufarPriceUsd(0), null);
    assert.equal(parseKufarPriceUsd(null), null);
    assert.equal(parseKufarCoordinates([53.9, 27.5]), null);
    assert.equal(extractYandexBuildingKey("no-tags"), null);

    const rawAd = {
      ad_id: "555",
      price_usd: "0",
      ad_parameters: [
        { p: "rooms", v: "1" },
        { p: "size", v: 35 },
        { p: "condition", v: "2" },
      ],
    };

    const result = parseKufarAd(rawAd, "hash-2");
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.listing.price_usd, null);
    assert.equal(result.listing.floor, null);
    assert.equal(result.listing.total_floors, null);
    assert.equal(result.listing.is_new_build, true);
    assert.equal(getSnapshotKey(result.listing.rooms, result.listing.is_new_build), "r1_new");
  });

  it("returns ok:false on malformed ad instead of throwing", () => {
    const res = parseKufarAd({ ad_id: "bad", ad_parameters: [{ p: "rooms", v: "1" }] }, "h");
    assert.equal(res.ok, false);
  });
});

describe("FX-jitter deadband & price drop alerts (US2)", () => {
  it("suppresses small FX noise ($80 / 0.12% and $400 / 0.59% on $68k)", () => {
    const small = evaluatePriceChange(asUsdDollars(68000), asUsdDollars(67920));
    assert.equal(small.shouldRecord, false);
    assert.equal(small.shouldAlert, false);

    // $400 on $68k is only 0.59% (< 1.0% threshold) -> suppressed as FX drift
    const fxDrift = evaluatePriceChange(asUsdDollars(68000), asUsdDollars(67600));
    assert.equal(fxDrift.shouldRecord, false);
    assert.equal(fxDrift.shouldAlert, false);
  });

  it("records >= $250 AND >= 1.0% change without alerting below $1000 / 3%", () => {
    const ev = evaluatePriceChange(asUsdDollars(68000), asUsdDollars(67200));
    assert.equal(ev.shouldRecord, true);
    assert.equal(ev.shouldAlert, false);
    assert.equal(ev.deltaUsd, -800);
  });

  it("alerts on >= $1000 drop or >= 5% cumulative drop", () => {
    const step = evaluatePriceChange(asUsdDollars(70000), asUsdDollars(68900));
    assert.equal(step.shouldRecord, true);
    assert.equal(step.shouldAlert, true);

    const cumulative = evaluatePriceChange(
      asUsdDollars(67000),
      asUsdDollars(66200),
      asUsdDollars(70000),
    );
    assert.equal(cumulative.shouldRecord, true);
    assert.equal(cumulative.shouldAlert, true);
  });
});

describe("Minsk Metro & Deal Scoring (US3)", () => {
  it("finds nearest metro station with reasonable walk minutes", () => {
    const nearNemiga = nearestMetro({ lat: 53.9058, lon: 27.5545 });
    assert.equal(nearNemiga.station, "Немига");
    assert.equal(nearNemiga.line, 2);
    assert.ok(nearNemiga.walkMinutes <= 2);
  });

  it("computes Gross Yield, Payback Years, and 0-100 Deal Score", () => {
    const y = computeGrossYield(asUsdDollars(60000), 40, 10.5);
    assert.ok(y !== null);
    if (y === null) throw new Error("expected yield");
    assert.equal(y.estimatedMonthlyRentUsd, 420);
    assert.equal(y.grossYieldPct, 8.4);
    assert.equal(y.paybackYears, 11.9);

    const score = computeDealScore({
      priceUsd: asUsdDollars(60000),
      areaTotalM2: 40,
      areaLivingM2: 24,
      floor: 5,
      totalFloors: 9,
      peerMedianPpsm: 1750,
      benchmarkRentPerM2: 10.5,
      metroWalkMin: 6,
      clusterCdomDays: 60,
    });
    assert.ok(score.score >= 80 && score.score <= 100);
    assert.ok((score.peer_discount_pct ?? 0) > 10);
  });
});

describe("Columnar snapshot codec (US3)", () => {
  it("round-trips snapshot rows losslessly", () => {
    const rows = [
      {
        ad_id: "101",
        source: "kufar" as const,
        cluster_id: "c-101",
        price_usd: asUsdDollars(72000),
        ppsm: 1600,
        rooms: 2,
        area_total: 45,
        floor: 4,
        total_floors: 9,
        year_built: 2015,
        is_new_build: false,
        is_business_apartment: false,
        district: "Фрунзенский",
        microdistrict: "Кунцевщина",
        apartment_complex: "ЖК Кунцевщина",
        address: "ул. Притыцкого, 84",
        lat: 53.9065,
        lon: 27.4542,
        house_type: "Панельный",
        flat_repair: "Евроремонт",
        metro_station: "Пушкинская",
        metro_walk_min: 7,
        cdom_days: 14,
        deal_score: 82,
        peer_discount_pct: 9.5,
        total_drop_usd: -3500,
        gross_yield_pct: 6.8,
        cover_image_path: "adim1/test.jpg",
        ai_verdict: "good_deal",
      },
    ];

    const encoded = encodeColumnarSnapshot("r2", rows, "2026-12-05T09:00:00Z");
    const decoded = decodeColumnarSnapshot(encoded);
    assert.deepEqual(decoded, rows);

    // Backward compatibility with legacy snapshots missing the 5 new columns
    const legacy = {
      ...encoded,
      columns: {
        ...encoded.columns,
        address: undefined,
        microdistrict: undefined,
        apartment_complex: undefined,
        lat: undefined,
        lon: undefined,
        house_type: undefined,
        flat_repair: undefined,
        total_drop_usd: undefined,
      },
    };
    const decodedLegacy = decodeColumnarSnapshot(legacy);
    assert.equal(decodedLegacy[0]?.address, null);
    assert.equal(decodedLegacy[0]?.apartment_complex, null);
    assert.equal(decodedLegacy[0]?.lat, null);
    assert.equal(decodedLegacy[0]?.lon, null);
    assert.equal(decodedLegacy[0]?.total_drop_usd, 0);
  });

  it("filters out pricing mistakes and FX-jitter noise from effective drops", () => {
    // Extra-zero typo (-90%) and BYN-as-USD error (-63%)
    assert.equal(isLikelyPricingMistake(2_472_881, 248_114, 63.6), true);
    assert.equal(isLikelyPricingMistake(149_349, 55_219, 44.1), true);
    assert.equal(computeEffectiveDropUsd(2_472_881, 248_114, 63.6), 0);
    assert.equal(computeEffectiveDropUsd(149_349, 55_219, 44.1), 0);

    // FX jitter below $250 and < 1%
    assert.equal(computeEffectiveDropUsd(75_000, 74_880, 42), 0);

    // Real seller drop (-$4,000, -5.3%)
    assert.equal(isLikelyPricingMistake(75_000, 71_000, 42), false);
    assert.equal(computeEffectiveDropUsd(75_000, 71_000, 42), -4_000);
  });
});
