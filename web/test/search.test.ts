import { describe, expect, it } from "vitest";
import { asUsdDollars, type SnapshotRow } from "@metr-by/shared";
import { applyFiltersAndSort, DEFAULT_FILTERS } from "../src/state/filters.js";
import {
  countGeoMatches,
  matchApartmentComplexes,
  matchBuildingsWithHouseNumber,
  matchesTextQuery,
  parseKufarLinkOrId,
} from "../src/state/search.js";

const SAMPLE_ROWS: SnapshotRow[] = [
  {
    ad_id: "1094812011",
    cluster_id: "c-1094812011",
    price_usd: asUsdDollars(64900),
    ppsm: 1523,
    rooms: 1,
    area_total: 42.6,
    floor: 6,
    total_floors: 18,
    year_built: 2019,
    is_new_build: false,
    district: "Московский",
    microdistrict: "Грушевка",
    apartment_complex: "ЖК Гранд Хаус",
    address: "пр-т Дзержинского, 15",
    lat: 53.8866,
    lon: 27.5147,
    house_type: "Каркасно-блочный",
    flat_repair: "Косметический",
    metro_station: "Грушевка",
    metro_walk_min: 4,
    cdom_days: 58,
    deal_score: 91,
    peer_discount_pct: 14.2,
    total_drop_usd: -4100,
    gross_yield_pct: 7.9,
    cover_image_path: null,
    ai_verdict: null,
  },
  {
    ad_id: "1079077858",
    cluster_id: "c-1079077858",
    price_usd: asUsdDollars(71000),
    ppsm: 1868,
    rooms: 1,
    area_total: 38,
    floor: 12,
    total_floors: 25,
    year_built: 2024,
    is_new_build: true,
    district: "Октябрьский",
    microdistrict: "Минск-Мир",
    apartment_complex: "ЖК Minsk World",
    address: "Леонида Левина ул, 9, Минск",
    lat: 53.8685,
    lon: 27.5492,
    house_type: "Каркасно-блочный",
    flat_repair: "Без отделки",
    metro_station: "Аэродромная",
    metro_walk_min: 5,
    cdom_days: 14,
    deal_score: 72,
    peer_discount_pct: 5.5,
    total_drop_usd: 0,
    gross_yield_pct: null,
    cover_image_path: null,
    ai_verdict: null,
  },
];

describe("Search parsing, ЖК matching & geo radius filtering", () => {
  it("extracts Kufar ad_id from URLs, #id, and bare numeric IDs without matching addresses", () => {
    expect(parseKufarLinkOrId("https://re.kufar.by/vi/1094921582?r_block=all")).toBe("1094921582");
    expect(parseKufarLinkOrId("https://m.kufar.by/vi/1094812011")).toBe("1094812011");
    expect(parseKufarLinkOrId("#1094812011")).toBe("1094812011");
    expect(parseKufarLinkOrId("1094812011")).toBe("1094812011");
    expect(parseKufarLinkOrId("https://realt.by/sale-flats/object/4245708/")).toBe("realt:4245708");
    expect(parseKufarLinkOrId("realt:4245708")).toBe("realt:4245708");
    expect(parseKufarLinkOrId("Дзержинского 15")).toBeNull();
    expect(parseKufarLinkOrId("Минск Мир")).toBeNull();
  });

  it("matches apartment_complex including Минск Мир <-> Minsk World alias", () => {
    expect(matchesTextQuery(SAMPLE_ROWS[1]!, "Минск Мир")).toBe(true);
    expect(matchesTextQuery(SAMPLE_ROWS[1]!, "Minsk World")).toBe(true);
    expect(matchesTextQuery(SAMPLE_ROWS[0]!, "Гранд Хаус")).toBe(true);
    expect(matchesTextQuery(SAMPLE_ROWS[0]!, "Минск Мир")).toBe(false);

    const complexes = matchApartmentComplexes(SAMPLE_ROWS, "минск мир");
    expect(complexes).toEqual([{ name: "ЖК Minsk World", count: 1 }]);

    // House-number exact building match only triggers when both street + number are provided
    expect(matchBuildingsWithHouseNumber(SAMPLE_ROWS, "дзержинского")).toEqual([]);
    const houses = matchBuildingsWithHouseNumber(SAMPLE_ROWS, "дзержинского 15");
    expect(houses.length).toBe(1);
    expect(houses[0]?.label).toBe("пр-т Дзержинского, 15");
    expect(houses[0]?.count).toBe(1);

    expect(
      countGeoMatches(SAMPLE_ROWS, { lat: 53.8866, lon: 27.5147, radiusMeters: 100 }),
    ).toBe(1);

    // Street bbox matches buildings anywhere along the merged street extent
    expect(
      countGeoMatches(SAMPLE_ROWS, {
        lat: 53.8775,
        lon: 27.532,
        radiusMeters: 200,
        bbox: [53.868, 53.887, 27.514, 27.55],
      }),
    ).toBe(2);
  });

  it("filters by Haversine radius and sorts by distance when geo filter is active", () => {
    const nearGrushevka = applyFiltersAndSort(SAMPLE_ROWS, {
      ...DEFAULT_FILTERS,
      geo: {
        label: "проспект Дзержинского, 15",
        lat: 53.8866,
        lon: 27.5147,
        radiusMeters: 500,
      },
      sort: "distance",
    });
    expect(nearGrushevka.map((r) => r.ad_id)).toEqual(["1094812011"]);

    const wider = applyFiltersAndSort(SAMPLE_ROWS, {
      ...DEFAULT_FILTERS,
      geo: {
        label: "проспект Дзержинского, 15",
        lat: 53.8866,
        lon: 27.5147,
        radiusMeters: 5000,
      },
      sort: "distance",
    });
    expect(wider.map((r) => r.ad_id)).toEqual(["1094812011", "1079077858"]);
  });
});
