import { describe, expect, it } from "vitest";
import { asUsdDollars, type SnapshotRow } from "@metr-by/shared";
import {
  applyFiltersAndSort,
  collapseDuplicateNewBuilds,
  computeSummaryMetrics,
  DEFAULT_FILTERS,
  getActiveFilterTags,
} from "../src/state/filters.js";

const SAMPLE: SnapshotRow[] = [
  {
    ad_id: "1",
    cluster_id: "c-1",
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
    address: "пр-т Дзержинского, 15",
    house_type: "Каркасно-блочный",
    flat_repair: "Хороший",
    metro_station: "Грушевка",
    metro_walk_min: 4,
    cdom_days: 58,
    deal_score: 91,
    peer_discount_pct: 14.2,
    total_drop_usd: -4100,
    gross_yield_pct: 7.9,
    cover_image_path: null,
    ai_verdict: "strong_buy",
  },
  {
    ad_id: "2",
    cluster_id: "c-2",
    price_usd: asUsdDollars(152000),
    ppsm: 1583,
    rooms: 4,
    area_total: 96,
    floor: 1,
    total_floors: 9,
    year_built: 2004,
    is_new_build: false,
    district: "Советский",
    microdistrict: "Комаровка",
    address: "ул. Сурганова, 42",
    house_type: "Кирпичный",
    flat_repair: "Хороший",
    metro_station: "Академия наук",
    metro_walk_min: 8,
    cdom_days: 89,
    deal_score: 78,
    peer_discount_pct: 9.4,
    total_drop_usd: -8000,
    gross_yield_pct: 5.9,
    cover_image_path: null,
    ai_verdict: null,
  },
  {
    ad_id: "3",
    cluster_id: "c-3",
    price_usd: null,
    ppsm: null,
    rooms: 1,
    area_total: 38,
    floor: null,
    total_floors: null,
    year_built: 2026,
    is_new_build: true,
    district: "Октябрьский",
    microdistrict: "Минск-Мир",
    address: "ул. Лученка, 22",
    house_type: "Каркасно-блочный",
    flat_repair: "Без отделки",
    metro_station: "Аэродромная",
    metro_walk_min: 5,
    cdom_days: 12,
    deal_score: 0,
    peer_discount_pct: null,
    total_drop_usd: 0,
    gross_yield_pct: null,
    cover_image_path: null,
    ai_verdict: null,
  },
];

describe("Filter, sort & KPI summary engine", () => {
  it("filters by rooms, market, floor exclusions, wall material, and drops", () => {
    const res = applyFiltersAndSort(SAMPLE, {
      ...DEFAULT_FILTERS,
      cond: "sec",
      notFirst: true,
      houseTypes: ["Каркасно-блочный"],
      onlyDrops: true,
    });
    expect(res.map((r) => r.ad_id)).toEqual(["1"]);
  });

  it("handles null price and null floor gracefully in metrics", () => {
    const metrics = computeSummaryMetrics(SAMPLE);
    expect(metrics.totalCount).toBe(3);
    expect(metrics.medianPpsm).toBe(1553);
    expect(metrics.dropCount).toBe(2);
    expect(metrics.medianDropUsd).toBe(-6050);
    expect(metrics.discount10PlusCount).toBe(1);
  });

  it("sorts by percentage drop rather than raw USD drop", () => {
    // ad "1": -4100 / 69000 = -5.94%; ad "2": -8000 / 160000 = -5.00%
    const res = applyFiltersAndSort(SAMPLE, {
      ...DEFAULT_FILTERS,
      sort: "drop",
    });
    expect(res.map((r) => r.ad_id)).toEqual(["1", "2", "3"]);
  });

  it("builds removable active filter tags", () => {
    const state = {
      ...DEFAULT_FILTERS,
      district: "Московский",
      maxPrice: 80000,
      onlyDrops: true,
    };
    const tags = getActiveFilterTags(state);
    expect(tags.length).toBe(3);
    const cleared = tags[0]!.clear(state);
    expect(cleared.district).toBe("all");
  });

  it("filters by propertyType (defaults to flats, supports business_apartments and all)", () => {
    const mixed = [
      ...SAMPLE,
      {
        ...SAMPLE[0]!,
        ad_id: "biz-1",
        cluster_id: "c-biz-1",
        price_usd: asUsdDollars(60000),
        ppsm: 1500,
        is_new_build: true,
        is_business_apartment: true,
      },
    ];

    // Default ("flats") excludes business apartments
    const defaultRes = applyFiltersAndSort(mixed, DEFAULT_FILTERS);
    expect(defaultRes.map((r) => r.ad_id)).not.toContain("biz-1");
    expect(defaultRes.length).toBe(3);
    expect(getActiveFilterTags(DEFAULT_FILTERS).some((t) => t.id === "propertyType")).toBe(false);

    // "business_apartments" shows only business apartments and emits a removable tag
    const bizState = { ...DEFAULT_FILTERS, propertyType: "business_apartments" as const };
    const bizRes = applyFiltersAndSort(mixed, bizState);
    expect(bizRes.map((r) => r.ad_id)).toEqual(["biz-1"]);
    expect(computeSummaryMetrics(bizRes).medianPpsm).toBe(1500);
    const bizTag = getActiveFilterTags(bizState).find((t) => t.id === "propertyType");
    expect(bizTag?.label).toBe("Бизнес-апартаменты");
    expect(bizTag?.clear(bizState).propertyType).toBe("flats");

    // "all" returns both flats and business apartments
    const allState = { ...DEFAULT_FILTERS, propertyType: "all" as const };
    const allRes = applyFiltersAndSort(mixed, allState);
    expect(allRes.length).toBe(4);
    expect(getActiveFilterTags(allState).find((t) => t.id === "propertyType")?.label).toBe(
      "Квартиры + апартаменты",
    );
  });

  it("collapses identical new-build clones while preserving distinct units and secondary flats", () => {
    const cloneBase = {
      ...SAMPLE[0]!,
      ad_id: "nb-1",
      is_new_build: true,
      address: "Николы Теслы ул, Минск",
      rooms: 1,
      floor: 10,
      total_floors: 15,
      area_total: 48.5,
      price_usd: asUsdDollars(61177),
    };
    const collapsed = collapseDuplicateNewBuilds([
      cloneBase,
      { ...cloneBase, ad_id: "nb-2" },
      { ...cloneBase, ad_id: "nb-3" },
      { ...cloneBase, ad_id: "nb-diff-floor", floor: 3 },
      SAMPLE[0]!,
      { ...SAMPLE[0]!, ad_id: "sec-same-attrs", cluster_id: "c-sec-same-attrs" },
      {
        ...SAMPLE[0]!,
        ad_id: "realt:999",
        source: "realt" as const,
        cluster_id: SAMPLE[0]!.cluster_id,
        price_usd: asUsdDollars(62000),
      },
    ]);

    expect(collapsed.length).toBe(4);
    expect(collapsed[0]?.ad_id).toBe("nb-1");
    expect(collapsed[0]?.duplicateCount).toBe(3);
    expect(collapsed[0]?.collapsedSiblings?.map((s) => s.ad_id)).toEqual(["nb-2", "nb-3"]);
    expect(collapsed[1]?.ad_id).toBe("nb-diff-floor");
    expect(collapsed[1]?.duplicateCount).toBe(1);
    expect(collapsed[1]?.collapsedSiblings).toBeUndefined();
    // Secondary flats with the same cluster_id merge into 1 row keeping the cheapest price & both sources
    expect(collapsed[2]?.ad_id).toBe("realt:999");
    expect(collapsed[2]?.duplicateCount).toBe(2);
    expect(collapsed[2]?.clusterSources).toEqual(["kufar", "realt"]);
    expect(collapsed[2]?.collapsedSiblings?.map((s) => s.ad_id)).toEqual(["1"]);
    // Distinct cluster_id secondary flat stays separate
    expect(collapsed[3]?.ad_id).toBe("sec-same-attrs");
  });

  it("merges new-build clones with normalized street names, rounded area, and <=2% FX price jitter", () => {
    const turovskogoKufar: SnapshotRow = {
      ...SAMPLE[0]!,
      ad_id: "kufar-tur-1",
      source: "kufar",
      cluster_id: "c-kufar-tur-1",
      is_new_build: true,
      address: "Кирилла Туровского ул, 18, Минск",
      rooms: 1,
      floor: 2,
      total_floors: null,
      area_total: 165.9,
      price_usd: asUsdDollars(265188),
    };
    const turovskogoRealt: SnapshotRow = {
      ...turovskogoKufar,
      ad_id: "realt:tur-1",
      source: "realt",
      cluster_id: "c-realt-tur-1",
      address: "Минск Туровского ул. 18",
      area_total: 165.0,
      price_usd: asUsdDollars(264318),
    };
    const savickogoA: SnapshotRow = {
      ...SAMPLE[0]!,
      ad_id: "realt:sav-1",
      source: "realt",
      cluster_id: "c-realt-sav-1",
      is_new_build: true,
      address: "Минск Савицкого ул. 27",
      rooms: 1,
      floor: 8,
      total_floors: 15,
      area_total: 78,
      price_usd: asUsdDollars(93622),
    };
    const savickogoB: SnapshotRow = {
      ...savickogoA,
      ad_id: "realt:sav-2",
      cluster_id: "c-realt-sav-2",
      price_usd: asUsdDollars(93314),
    };
    const savickogoExpensive: SnapshotRow = {
      ...savickogoA,
      ad_id: "realt:sav-3",
      cluster_id: "c-realt-sav-3",
      price_usd: asUsdDollars(105000), // > 2% diff -> stays separate
    };

    const collapsed = collapseDuplicateNewBuilds([
      turovskogoKufar,
      turovskogoRealt,
      savickogoA,
      savickogoB,
      savickogoExpensive,
    ]);

    expect(collapsed.length).toBe(3);
    expect(collapsed[0]?.ad_id).toBe("realt:tur-1");
    expect(collapsed[0]?.duplicateCount).toBe(2);
    expect(collapsed[0]?.clusterSources).toEqual(["kufar", "realt"]);
    expect(collapsed[1]?.ad_id).toBe("realt:sav-2");
    expect(collapsed[1]?.duplicateCount).toBe(2);
    expect(collapsed[2]?.ad_id).toBe("realt:sav-3");
    expect(collapsed[2]?.duplicateCount).toBe(1);
  });

  it("merges cross-portal duplicates when one portal marks a recent flat as new-build and the other as secondary", () => {
    const kufarSec: SnapshotRow = {
      ...SAMPLE[0]!,
      ad_id: "kufar-mixed-1",
      source: "kufar",
      cluster_id: "c-kufar-mixed-1",
      is_new_build: false,
      address: "Франциска Скорины ул, 5, Минск",
      rooms: 1,
      floor: 2,
      total_floors: 24,
      area_total: 46.3,
      price_usd: asUsdDollars(135006),
    };
    const realtNew: SnapshotRow = {
      ...kufarSec,
      ad_id: "realt:mixed-1",
      source: "realt",
      cluster_id: "c-realt-mixed-1",
      is_new_build: true,
      address: "Минск Скорины ул. 5",
      price_usd: asUsdDollars(135000),
    };

    const collapsed = collapseDuplicateNewBuilds([kufarSec, realtNew]);
    expect(collapsed.length).toBe(1);
    expect(collapsed[0]?.ad_id).toBe("realt:mixed-1");
    expect(collapsed[0]?.duplicateCount).toBe(2);
    expect(collapsed[0]?.clusterSources).toEqual(["kufar", "realt"]);
  });

  it("merges unclustered secondary cross-portal duplicates across 'пр' and 'просп.' and prefers cover photo on tie", () => {
    const kufarMira: SnapshotRow = {
      ...SAMPLE[0]!,
      ad_id: "kufar-mira-1",
      source: "kufar",
      cluster_id: "c-kufar-mira-1",
      is_new_build: false,
      address: "Мира пр, 1, Минск",
      rooms: 1,
      floor: 6,
      total_floors: 24,
      area_total: 43.7,
      price_usd: asUsdDollars(119990),
      cover_image_path: null,
    };
    const realtMira: SnapshotRow = {
      ...kufarMira,
      ad_id: "realt:mira-1",
      source: "realt",
      cluster_id: "c-realt-mira-1",
      address: "Минск Мира просп. 1",
      cover_image_path: "https://static.realt.by/thumb/mira.jpg",
    };

    const collapsed = collapseDuplicateNewBuilds([kufarMira, realtMira]);
    expect(collapsed.length).toBe(1);
    expect(collapsed[0]?.ad_id).toBe("realt:mira-1");
    expect(collapsed[0]?.cover_image_path).toBe("https://static.realt.by/thumb/mira.jpg");
    expect(collapsed[0]?.duplicateCount).toBe(2);
    expect(collapsed[0]?.clusterSources).toEqual(["kufar", "realt"]);
  });

  it("filters by source portal (all, kufar, realt) and builds removable tag", () => {
    const mixed = [
      { ...SAMPLE[0]!, ad_id: "k1", source: "kufar" as const },
      { ...SAMPLE[1]!, ad_id: "realt:4245708", source: "realt" as const },
    ];
    expect(applyFiltersAndSort(mixed, DEFAULT_FILTERS).length).toBe(2);

    const realtState = { ...DEFAULT_FILTERS, source: "realt" as const };
    expect(applyFiltersAndSort(mixed, realtState).map((r) => r.ad_id)).toEqual(["realt:4245708"]);
    const tag = getActiveFilterTags(realtState).find((t) => t.id === "source");
    expect(tag?.label).toBe("Realt.by");
    expect(tag?.clear(realtState).source).toBe("all");
  });
});
