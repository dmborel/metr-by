import test from "node:test";
import assert from "node:assert/strict";
import {
  asUsdDollars,
  decodeColumnarSnapshot,
  encodeColumnarSnapshot,
  extractRealtBootstrapFromHtml,
  kufarThumbUrl,
  parseRealtAd,
  type ColumnarSnapshot,
  type SnapshotRow,
} from "../src/index.js";

const SAMPLE_NEXT_HTML = `<!doctype html><html><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
  props: {
    pageProps: {
      shortcuts: [
        {
          category: "5",
          shortcuts: {
            wallsMaterial: [
              { value: 1, label: "Панельный" },
              { value: 2, label: "Кирпичный" },
              { value: 3, label: "Каркасно-блочный" },
            ],
            houseType: [{ value: 11, label: "Каркасно-блочный" }],
            repairState: [{ value: 8, label: "Евроремонт" }],
            balconyType: [{ value: 2, label: "Лоджия" }],
            objectType: [{ value: 1, label: "Вторичка" }],
          },
        },
      ],
      objects: [
        {
          priceRates: { "840": 100000, "933": 300000, "978": 92000, "643": 9000000 },
        },
        {
          priceRates: { "840": 50000, "933": 150000, "978": 46000, "643": 4500000 },
        },
      ],
    },
  },
})}</script></body></html>`;

test("extractRealtBootstrapFromHtml extracts category 5 enums and live FX rates", () => {
  const lookups = extractRealtBootstrapFromHtml(SAMPLE_NEXT_HTML, "2026-12-12T04:00:00Z");
  assert.equal(lookups.enums.wallsMaterial[3], "Каркасно-блочный");
  assert.equal(lookups.enums.repairState[8], "Евроремонт");
  assert.equal(lookups.enums.balconyType[2], "Лоджия");
  assert.equal(lookups.fx_to_usd["840"], 1);
  assert.ok(Math.abs((lookups.fx_to_usd["933"] ?? 0) - 1 / 3) < 0.0001);
  assert.ok(Math.abs((lookups.fx_to_usd["978"] ?? 0) - 100000 / 92000) < 0.001);
});

test("parseRealtAd normalizes BYN/EUR prices, enums, geo metro, and Minsk World business apartments", () => {
  const lookups = extractRealtBootstrapFromHtml(SAMPLE_NEXT_HTML, "2026-12-12T04:00:00Z");

  // Secondary BYN flat
  const res1 = parseRealtAd(
    {
      code: 4245708,
      price: 300000,
      priceCurrency: 933,
      rooms: 2,
      areaTotal: 54.5,
      areaLiving: 32.1,
      areaKitchen: 10.2,
      storey: 9,
      storeys: 16,
      buildingYear: 2016,
      address: "Минск Туровского ул. 16",
      stateDistrictName: "Минский",
      townDistrictUuid: "4daa4f46-7b00-11eb-8943-0cc47adabd66",
      location: [27.6552, 53.931],
      houseType: 11,
      wallMaterial: 3,
      repairState: 8,
      balconyType: 2,
      agencyName: "Квадратный метр",
      headline: "Светлая 2-комнатная у метро Восток",
      description: "<p>Отличный ремонт</p>",
      images: ["https://cdn.realt.by/img/55/abc"],
      createdAt: "2026-09-30T12:04:53+03:00",
    },
    lookups,
    "hash-1",
  );
  assert.equal(res1.ok, true);
  if (!res1.ok) throw new Error("expected ok");
  assert.equal(res1.listing.ad_id, "realt:4245708");
  assert.equal(res1.listing.source, "realt");
  assert.equal(res1.listing.ad_link, "https://realt.by/sale-flats/object/4245708/");
  assert.equal(res1.listing.price_usd, 100000);
  assert.equal(res1.listing.price_byn, 300000);
  assert.equal(res1.listing.currency, "BYN");
  assert.equal(res1.listing.house_type, "Каркасно-блочный");
  assert.equal(res1.listing.flat_repair, "Евроремонт");
  assert.equal(res1.listing.balcony, "Лоджия");
  assert.equal(res1.listing.district, "Первомайский");
  assert.equal(res1.listing.is_business_apartment, false);
  assert.equal(res1.listing.metro_station, "Восток");
  assert.equal(kufarThumbUrl(res1.listing.cover_image_path!), "https://cdn.realt.by/img/55/abc");
  assert.equal(
    kufarThumbUrl("adim1/sample.jpg"),
    "https://rms.kufar.by/v1/list_thumbs_2x/adim1/sample.jpg",
  );

  // Business apartment in Minsk World with Realt.by address format
  const res2 = parseRealtAd(
    {
      code: 4075821,
      price: 75284,
      priceCurrency: 978,
      rooms: 1,
      areaTotal: 56,
      storey: 7,
      buildingYear: 2027,
      address: "Минск Игоря Лученка ул. 22",
      location: [27.546676, 53.864586],
      repairState: 999, // unknown enum -> null gracefully
      agencyName: "Бир Бай",
    },
    lookups,
    "hash-2",
  );
  assert.equal(res2.ok, true);
  if (!res2.ok) throw new Error("expected ok");
  assert.equal(res2.listing.is_business_apartment, true);
  assert.equal(res2.listing.is_new_build, true);
  assert.equal(res2.listing.flat_repair, null);
  assert.ok((res2.listing.price_usd ?? 0) > 80000);

  // Malformed ad returns ok: false without throwing
  const bad = parseRealtAd({ code: 1, rooms: null, areaTotal: 0 }, lookups, "hash-bad");
  assert.equal(bad.ok, false);
});

test("columnar snapshot v6 round-trips source and decodes legacy v5 as kufar", () => {
  const rows: SnapshotRow[] = [
    {
      ad_id: "realt:4245708",
      source: "realt",
      cluster_id: "c-realt:4245708",
      price_usd: asUsdDollars(100000),
      ppsm: 1835,
      rooms: 2,
      area_total: 54.5,
      floor: 9,
      total_floors: 16,
      year_built: 2016,
      is_new_build: false,
      is_business_apartment: false,
      district: "Первомайский",
      microdistrict: null,
      apartment_complex: null,
      address: "Минск Туровского ул. 16",
      lat: 53.931,
      lon: 27.6552,
      house_type: "Каркасно-блочный",
      flat_repair: "Евроремонт",
      metro_station: "Восток",
      metro_walk_min: 7,
      cdom_days: 5,
      deal_score: 76,
      peer_discount_pct: 8.2,
      total_drop_usd: 0,
      gross_yield_pct: null,
      cover_image_path: "https://cdn.realt.by/img/55/abc",
      ai_verdict: null,
    },
  ];

  const encoded = encodeColumnarSnapshot("r2", rows, "2026-12-12T04:00:00Z");
  assert.deepEqual(encoded.columns.source, ["realt"]);
  assert.equal(decodeColumnarSnapshot(encoded)[0]?.source, "realt");

  const legacyCols = { ...encoded.columns };
  delete legacyCols.source;
  const legacy: ColumnarSnapshot = { ...encoded, columns: legacyCols };
  assert.equal(decodeColumnarSnapshot(legacy)[0]?.source, "kufar");
});
