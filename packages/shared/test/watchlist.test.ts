import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeMinskAddress,
  matchesWatchedAddress,
  CreateWatchlistRequestSchema,
} from "../src/watchlist.js";

describe("normalizeMinskAddress", () => {
  it("normalizes Kufar and Realt.by formats for the same building identically", () => {
    const kufar = normalizeMinskAddress("Игоря Лученка ул, 22, Минск");
    const realt1 = normalizeMinskAddress("ул. Игоря Лученка, 22");
    const realt2 = normalizeMinskAddress("г. Минск, ул. Игоря Лученка, д. 22");
    const plain = normalizeMinskAddress("Игоря Лученка 22");

    assert.deepEqual(kufar, { street_norm: "игоря лученка", house_norm: "22" });
    assert.deepEqual(realt1, kufar);
    assert.deepEqual(realt2, kufar);
    assert.deepEqual(plain, kufar);

    // Realt.by omits the comma after "Минск"
    const realtNoComma = normalizeMinskAddress("Минск Асаналиева ул. 30");
    const kufarWithComma = normalizeMinskAddress("Асаналиева ул, 30, Минск");
    assert.deepEqual(realtNoComma, { street_norm: "асаналиева", house_norm: "30" });
    assert.deepEqual(realtNoComma, kufarWithComma);
  });

  it("folds ё to е and strips street-type abbreviations and districts", () => {
    const a = normalizeMinskAddress("Леонида Щемелёва ул, 8С, Минск");
    const b = normalizeMinskAddress("220000, Беларусь, г. Минск, Октябрьский район, ул. Леонида Щемелева, 8с");
    assert.deepEqual(a, { street_norm: "леонида щемелева", house_norm: "8с" });
    assert.deepEqual(b, a);
  });

  it("normalizes corps and slash house variants while distinguishing different corps", () => {
    const a = normalizeMinskAddress("проспект Независимости, д. 116 к. 1");
    const b = normalizeMinskAddress("Независимости пр-т, 116к1, Минск");
    const c = normalizeMinskAddress("Независимости пр-т, 116, к. 2");
    const d = normalizeMinskAddress("Независимости пр-т, 116/1");

    assert.deepEqual(a, { street_norm: "независимости", house_norm: "116к1" });
    assert.deepEqual(b, a);
    assert.deepEqual(c, { street_norm: "независимости", house_norm: "116к2" });
    assert.deepEqual(d, { street_norm: "независимости", house_norm: "116/1" });

    // Realt.by space-separated corps ("4 1", "67 1") matches Kufar "4к1", "67к1"
    assert.deepEqual(normalizeMinskAddress("Минск Обойная ул. 4 1"), {
      street_norm: "обойная",
      house_norm: "4к1",
    });
    assert.deepEqual(
      normalizeMinskAddress("Минск Обойная ул. 4 1"),
      normalizeMinskAddress("Обойная ул, 4к1, Минск"),
    );
    assert.deepEqual(
      normalizeMinskAddress("Минск Захарова ул. 67 1"),
      normalizeMinskAddress("Захарова ул, 67к1, Минск"),
    );
    assert.deepEqual(normalizeMinskAddress("Обойная ул, 4 1, Минск"), {
      street_norm: "обойная",
      house_norm: "4к1",
    });
    assert.deepEqual(normalizeMinskAddress("ул. 50 лет Победы 12 1"), {
      street_norm: "50 лет победы",
      house_norm: "12к1",
    });
  });

  it("supports street-only addresses without house number", () => {
    assert.deepEqual(normalizeMinskAddress("ул. Брилевская, Минск"), {
      street_norm: "брилевская",
      house_norm: null,
    });
  });

  it("handles empty or null addresses safely", () => {
    assert.deepEqual(normalizeMinskAddress(null), { street_norm: "", house_norm: null });
    assert.deepEqual(normalizeMinskAddress("   "), { street_norm: "", house_norm: null });
  });
});

describe("matchesWatchedAddress", () => {
  const watch = {
    street_norm: "игоря лученка",
    house_norm: "22",
    yandex_building_key: "минск|игоря лученка|22",
    lat: 53.8685,
    lon: 27.5471,
    radius_m: 75,
  };

  it("Tier 1: matches by exact yandex_building_key", () => {
    assert.equal(
      matchesWatchedAddress(
        {
          address: null,
          yandex_building_key: "МИНСК|Игоря Лученка|22",
          lat: null,
          lon: null,
        },
        watch,
      ),
      true,
    );
  });

  it("Tier 2: matches Realt.by listing with null yandex_building_key via normalized address", () => {
    assert.equal(
      matchesWatchedAddress(
        {
          address: "г. Минск, ул. Игоря Лученка, д. 22",
          yandex_building_key: null,
          lat: null,
          lon: null,
        },
        watch,
      ),
      true,
    );
  });

  it("does NOT match a neighboring house number on the same street even if within 75m", () => {
    assert.equal(
      matchesWatchedAddress(
        {
          address: "ул. Игоря Лученка, 20",
          yandex_building_key: null,
          lat: 53.8686,
          lon: 27.5472,
        },
        watch,
      ),
      false,
    );
  });

  it("Tier 2 street-only: matches any house on the same street when house_norm is null", () => {
    const streetWatch = { ...watch, house_norm: null, yandex_building_key: null };
    assert.equal(
      matchesWatchedAddress(
        { address: "Игоря Лученка ул, 4, Минск", yandex_building_key: null, lat: null, lon: null },
        streetWatch,
      ),
      true,
    );
  });

  it("Tier 3: matches by geo proximity within radius_m when address text is missing or unparseable", () => {
    assert.equal(
      matchesWatchedAddress(
        {
          address: "Минск-Мир, квартал Австралия",
          yandex_building_key: null,
          lat: 53.8687, // ~22m away
          lon: 27.5472,
        },
        watch,
      ),
      true,
    );

    assert.equal(
      matchesWatchedAddress(
        {
          address: "Минск-Мир, квартал Австралия",
          yandex_building_key: null,
          lat: 53.8705, // ~220m away
          lon: 27.5472,
        },
        watch,
      ),
      false,
    );
  });

  it("returns false safely when listing has neither address nor coordinates", () => {
    assert.equal(
      matchesWatchedAddress(
        { address: null, yandex_building_key: null, lat: null, lon: null },
        watch,
      ),
      false,
    );
  });

  it("matches residential complex (ЖК) watches via apartment_complex and address prefix", () => {
    const complexWatch = {
      street_norm: "променад",
      house_norm: null,
      yandex_building_key: null,
      lat: 53.935441,
      lon: 27.469747,
      radius_m: 350,
    };

    assert.equal(
      matchesWatchedAddress(
        {
          address: "Ильянская ул, 16, Минск",
          apartment_complex: "ЖК Променад",
          yandex_building_key: null,
          lat: 53.936,
          lon: 27.4671,
        },
        complexWatch,
      ),
      true,
    );

    assert.equal(
      matchesWatchedAddress(
        {
          address: "ЖК Променад, микрорайон Ржавец, Минск",
          apartment_complex: null,
          yandex_building_key: null,
          lat: null,
          lon: null,
        },
        complexWatch,
      ),
      true,
    );

    assert.equal(
      matchesWatchedAddress(
        {
          address: "Минск Княгининская ул. 10",
          apartment_complex: null,
          yandex_building_key: null,
          lat: 53.9376, // ~320m away from complex pin -> inside 350m radius
          lon: 27.4665,
        },
        complexWatch,
      ),
      true,
    );
  });

  it("validates CreateWatchlistRequestSchema bounds", () => {
    const ok = CreateWatchlistRequestSchema.safeParse({
      label: "Игоря Лученка ул, 22",
      lat: 53.8685,
      lon: 27.5471,
      radius_m: 75,
    });
    assert.equal(ok.success, true);

    const badRadius = CreateWatchlistRequestSchema.safeParse({
      label: "Игоря Лученка ул, 22",
      radius_m: 5000,
    });
    assert.equal(badRadius.success, false);
  });

  it("normalizes Realt.by 'просп.' and 'бул.' identically to Kufar 'пр' and 'б-р'", () => {
    assert.deepEqual(normalizeMinskAddress("Мира пр, 1, Минск"), {
      street_norm: "мира",
      house_norm: "1",
    });
    assert.deepEqual(normalizeMinskAddress("Минск Мира просп. 1"), {
      street_norm: "мира",
      house_norm: "1",
    });
    assert.deepEqual(normalizeMinskAddress("Минск Шевченко бул. 12"), {
      street_norm: "шевченко",
      house_norm: "12",
    });
  });
});
