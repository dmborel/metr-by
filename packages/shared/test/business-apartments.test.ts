import test from "node:test";
import assert from "node:assert/strict";
import {
  asUsdDollars,
  classifyBusinessApartment,
  decodeColumnarSnapshot,
  encodeColumnarSnapshot,
  isBusinessApartment,
  type ColumnarSnapshot,
  type SnapshotRow,
} from "../src/index.js";

test("classifyBusinessApartment matches all 5 verified Minsk World quarters by address", () => {
  const verifiedAddresses = [
    // Австралия и Океания
    "Игоря Лученка ул, 18, Минск",
    "Игоря Лученка ул, 20, Минск",
    "Игоря Лученка ул, 22, Минск",
    "Братская ул, 24, Минск",
    "Михаила Савицкого ул, 25, Минск",
    "Михаила Савицкого ул, 27, Минск",
    // Родная страна
    "Жореса Алфёрова ул, 22, Минск",
    "Михаила Савицкого ул, 24, Минск",
    // Квартал 4
    "Николы Теслы ул, 33, Минск",
    "Леонида Щемелёва ул, 8С, Минск",
    // Звёздный
    "площадь Старый Аэропорт, Минск",
    "площадь Старый Аэропорт, 2, Минск",
    "площадь Старый Аэропорт, 2С, Минск",
    "Игоря Лученка ул, 4, Минск",
    // Западный
    "Брилевская ул, 54, Минск",
  ];

  for (const address of verifiedAddresses) {
    const res = classifyBusinessApartment({
      address,
      subject: "1-комнатная студия",
      body_short: "Рассрочка 0% от застройщика",
    });
    assert.equal(res.is_business_apartment, true, `Expected ${address} to match`);
    assert.equal(res.reason, "verified_address");
  }
});

test("classifyBusinessApartment matches quarter/building address pins, house names, and lot numbers", () => {
  assert.equal(
    classifyBusinessApartment({
      address: "квартал Австралия и Океания, Минск-Мир, Минск",
      subject: "Студия",
      body_short: null,
    }).reason,
    "verified_quarter_address",
  );

  assert.equal(
    classifyBusinessApartment({
      address: "здание Лира, квартал Звёздный, Минск-Мир, Минск",
      subject: "Студия",
      body_short: null,
    }).reason,
    "verified_quarter_address",
  );

  assert.equal(
    classifyBusinessApartment({
      address: "Минск",
      subject: "Дом Эверест. Рассрочка 0%",
      body_short: "Продажа напрямую от застройщика",
    }).reason,
    "verified_house_or_lot",
  );

  assert.equal(
    classifyBusinessApartment({
      address: "Минск",
      subject: "Дом 24.2.2 в Минск Мире",
      body_short: null,
    }).reason,
    "verified_house_or_lot",
  );

  assert.equal(
    classifyBusinessApartment({
      address: "Минск",
      subject: "Студия в доме «Орион»",
      body_short: null,
    }).reason,
    "verified_house_or_lot",
  );
});

test("classifyBusinessApartment matches explicit text markers", () => {
  const cases = [
    "Продаются бизнес-апартаменты в современном ЖК",
    "Многофункциональные апартаменты на 11 этаже",
    "Апартаменты для жизни и бизнеса с регистрацией",
    "Нежилое помещение со свободной планировкой",
    "Квартира со статусом апартаментов",
  ];

  for (const body_short of cases) {
    const res = classifyBusinessApartment({
      address: "Белградская ул, 1, Минск",
      subject: "Студия",
      body_short,
    });
    assert.equal(res.is_business_apartment, true);
    assert.equal(res.reason, "explicit_text_marker");
  }
});

test("classifyBusinessApartment guards against promotional false positives and mixed-use buildings", () => {
  const residentialCases = [
    {
      address: "Дзержинского пр, 115, Минск",
      subject: "Дизайнерские апартаменты, м. Петровщина",
      body_short: "Продается красивая 1-комнатная квартира с дизайнерским ремонтом",
    },
    {
      address: "Тимирязева ул, 46, Минск",
      subject: "Стильные апартаменты с ремонтом и мебелью в ЖК «Чайковский»",
      body_short: "Продается квартира с качественным ремонтом",
    },
    {
      address: "Белградская ул, 1, Минск",
      subject: "Просторная трехкомнатная квартира евроформата",
      body_short: "Комфортная квартира в сданном доме",
    },
  ];

  for (const item of residentialCases) {
    assert.equal(isBusinessApartment(item), false, `False positive on: ${item.subject}`);
  }
});

test("columnar snapshot v5 round-trips is_business_apartment and decodes legacy v4 as false", () => {
  const rows: SnapshotRow[] = [
    {
      ad_id: "1",
      cluster_id: "c-1",
      price_usd: asUsdDollars(95000),
      ppsm: 2375,
      rooms: 1,
      area_total: 40,
      floor: 5,
      total_floors: 12,
      year_built: 2020,
      is_new_build: false,
      is_business_apartment: false,
      district: "Московский",
      microdistrict: "Грушевка",
      apartment_complex: null,
      address: "Дзержинского пр, 11",
      lat: 53.88,
      lon: 27.51,
      house_type: "Каркасно-блочный",
      flat_repair: "Евро",
      metro_station: "Грушевка",
      metro_walk_min: 5,
      cdom_days: 3,
      deal_score: 72,
      peer_discount_pct: 6.5,
      total_drop_usd: 0,
      gross_yield_pct: null,
      cover_image_path: null,
      ai_verdict: null,
    },
    {
      ad_id: "2",
      cluster_id: "c-2",
      price_usd: asUsdDollars(62000),
      ppsm: 1550,
      rooms: 1,
      area_total: 40,
      floor: 8,
      total_floors: 25,
      year_built: 2026,
      is_new_build: true,
      is_business_apartment: true,
      district: "Октябрьский",
      microdistrict: "Минск-Мир",
      apartment_complex: "ЖК Minsk World",
      address: "Брилевская ул, 54, Минск",
      lat: 53.86,
      lon: 27.54,
      house_type: "Каркасно-блочный",
      flat_repair: "Без отделки",
      metro_station: "Аэродромная",
      metro_walk_min: 7,
      cdom_days: 2,
      deal_score: 68,
      peer_discount_pct: 4.1,
      total_drop_usd: 0,
      gross_yield_pct: null,
      cover_image_path: null,
      ai_verdict: null,
    },
  ];

  const encoded = encodeColumnarSnapshot("r1_new", rows, "2026-12-11T12:00:00Z");
  assert.deepEqual(encoded.columns.is_business_apartment, [0, 1]);

  const decoded = decodeColumnarSnapshot(encoded);
  assert.equal(decoded[0]?.is_business_apartment, false);
  assert.equal(decoded[1]?.is_business_apartment, true);

  // Legacy v4 snapshot without is_business_apartment column
  const legacyColumns = { ...encoded.columns };
  delete legacyColumns.is_business_apartment;
  const legacySnap: ColumnarSnapshot = { ...encoded, columns: legacyColumns };
  const legacyDecoded = decodeColumnarSnapshot(legacySnap);
  assert.equal(legacyDecoded[0]?.is_business_apartment, false);
  assert.equal(legacyDecoded[1]?.is_business_apartment, false);
});
