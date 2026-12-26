import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { asUsdDollars, encodeColumnarSnapshot } from "@metr-by/shared";
import { App } from "../src/App.js";
import { clearSnapshotCache } from "../src/api/client.js";
import type { DisplaySnapshotRow } from "../src/state/filters.js";
import {
  clusterViewportRows,
  computeViewportBounds,
  DEFAULT_MAP_VIEW,
  filterRowsInBounds,
  project,
  unproject,
  viewForGeoFilter,
} from "../src/components/map/mapMath.js";

beforeAll(() => {
  if (typeof globalThis.ResizeObserver === "undefined") {
    globalThis.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
});

afterEach(() => {
  cleanup();
  clearSnapshotCache();
});

function makeRow(overrides: Partial<DisplaySnapshotRow> & { ad_id: string }): DisplaySnapshotRow {
  return {
    cluster_id: `c-${overrides.ad_id}`,
    price_usd: asUsdDollars(90000),
    ppsm: 1800,
    rooms: 2,
    area_total: 50,
    floor: 5,
    total_floors: 12,
    year_built: 2018,
    is_new_build: false,
    district: "Центральный",
    microdistrict: "Центр",
    address: "Минск Танка ул. 10",
    lat: 53.9078,
    lon: 27.5418,
    house_type: "Каркасно-блочный",
    flat_repair: "Косметический",
    metro_station: "Фрунзенская",
    metro_walk_min: 4,
    cdom_days: 10,
    deal_score: 82,
    peer_discount_pct: 8,
    total_drop_usd: -2000,
    gross_yield_pct: 6.5,
    cover_image_path: null,
    ai_verdict: null,
    ...overrides,
  };
}

describe("mapMath", () => {
  it("round-trips Minsk coordinates through Web Mercator project/unproject", () => {
    const pt = project(53.9023, 27.5619, 12);
    const back = unproject(pt.x, pt.y, 12);
    expect(back.lat).toBeCloseTo(53.9023, 5);
    expect(back.lon).toBeCloseTo(27.5619, 5);
  });

  it("filters rows by viewport bounds and counts rows without coordinates", () => {
    const bounds = computeViewportBounds(DEFAULT_MAP_VIEW, 640, 330);
    const rows: DisplaySnapshotRow[] = [
      makeRow({ ad_id: "in-1", lat: 53.9023, lon: 27.5619 }),
      makeRow({ ad_id: "out-1", lat: 52.0, lon: 23.7 }),
      makeRow({ ad_id: "no-coords", lat: null, lon: null }),
    ];

    const res = filterRowsInBounds(rows, bounds);
    expect(res.inBounds.map((r) => r.ad_id)).toEqual(["in-1"]);
    expect(res.missingCoordsCount).toBe(1);
  });

  it("groups same-building rows into a building cluster and keeps isolated rows as pins", () => {
    const rows: DisplaySnapshotRow[] = [
      makeRow({ ad_id: "b-1", lat: 53.9078, lon: 27.5418, deal_score: 88 }),
      makeRow({ ad_id: "b-2", lat: 53.9078, lon: 27.5418, deal_score: 79 }),
      makeRow({ ad_id: "solo-1", lat: 53.86, lon: 27.64, deal_score: 74 }),
    ];

    const markers = clusterViewportRows(rows, DEFAULT_MAP_VIEW, 640, 330);
    const clusters = markers.filter((m) => m.kind === "cluster");
    const pins = markers.filter((m) => m.kind === "pin");

    expect(clusters).toHaveLength(1);
    expect(clusters[0]!.count).toBe(2);
    expect(clusters[0]!.isSameBuilding).toBe(true);
    expect(clusters[0]!.bestDealScore).toBe(88);

    expect(pins).toHaveLength(1);
    expect(pins[0]!.row.ad_id).toBe("solo-1");
  });

  it("keeps cluster IDs, counts, and geographic centroids stable while panning and fractional zooming", () => {
    const rows: DisplaySnapshotRow[] = [
      makeRow({ ad_id: "a-1", lat: 53.9078, lon: 27.5418 }),
      makeRow({ ad_id: "a-2", lat: 53.9082, lon: 27.5425 }),
      makeRow({ ad_id: "a-3", lat: 53.9074, lon: 27.5412 }),
    ];

    const m1 = clusterViewportRows(rows, { lat: 53.9023, lon: 27.5619, zoom: 11.2 }, 640, 330);
    const m2 = clusterViewportRows(rows, { lat: 53.9055, lon: 27.555, zoom: 11.75 }, 640, 330);

    expect(m1).toHaveLength(1);
    expect(m2).toHaveLength(1);
    expect(m1[0]!.id).toBe(m2[0]!.id);
    expect(m1[0]!.lat).toBeCloseTo(m2[0]!.lat, 6);
    expect(m1[0]!.lon).toBeCloseTo(m2[0]!.lon, 6);
  });

  it("expands street bbox by radiusMeters in viewForGeoFilter so nearby listings stay in frame", () => {
    const view = viewForGeoFilter(
      {
        label: "Мястровская улица",
        lat: 53.938,
        lon: 27.479,
        radiusMeters: 500,
        bbox: [53.935, 53.941, 27.475, 27.483],
      },
      640,
      330,
    );
    const bounds = computeViewportBounds(view, 640, 330);
    // Point ~450m north of the bbox edge should still be inside viewport bounds
    expect(bounds.maxLat).toBeGreaterThan(53.945);
    expect(bounds.minLat).toBeLessThan(53.931);
  });
});

function createMapMockFetch(): typeof fetch {
  const r2 = encodeColumnarSnapshot(
    "r2",
    [
      makeRow({
        ad_id: "bldg-1",
        address: "Минск Танка ул. 10",
        lat: 53.9078,
        lon: 27.5418,
        price_usd: asUsdDollars(120000),
        deal_score: 89,
      }),
      makeRow({
        ad_id: "bldg-2",
        address: "Минск Танка ул. 10",
        lat: 53.9078,
        lon: 27.5418,
        price_usd: asUsdDollars(128000),
        deal_score: 84,
      }),
      makeRow({
        ad_id: "solo-uruchye",
        address: "Уручская ул. 11",
        district: "Первомайский",
        microdistrict: "Уручье",
        lat: 53.9448,
        lon: 27.6885,
        price_usd: asUsdDollars(85000),
        deal_score: 86,
      }),
      makeRow({
        ad_id: "far-out",
        address: "Брестская ул. 1",
        lat: 52.0976,
        lon: 23.7341,
        price_usd: asUsdDollars(50000),
        deal_score: 90,
      }),
    ],
    "2026-12-26T10:00:00Z",
  );

  const empty = (key: "r1_sec" | "r1_new" | "r3" | "r4plus") =>
    encodeColumnarSnapshot(key, [], "2026-12-26T10:00:00Z");

  const mapByKey: Record<string, unknown> = {
    r1_sec: empty("r1_sec"),
    r1_new: empty("r1_new"),
    r2,
    r3: empty("r3"),
    r4plus: empty("r4plus"),
  };

  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/api/watchlist")) {
      return new Response(JSON.stringify({ items: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    const snapMatch = /\/api\/snapshot\/([a-z0-9_]+)/i.exec(url);
    if (snapMatch) {
      const payload = mapByKey[snapMatch[1]!];
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    const detailMatch = /\/api\/listing\/([^?]+)/.exec(url);
    if (detailMatch) {
      return new Response(
        JSON.stringify({
          listing: {
            ad_id: decodeURIComponent(detailMatch[1]!),
            source: "kufar",
            address: "Уручская ул. 11",
            price_usd: 85000,
            ppsm: 1700,
            rooms: 2,
            area_total: 50,
            floor: 5,
            total_floors: 12,
            cdom_days: 10,
            deal_score: 86,
            images_json: "[]",
          },
          price_history: [],
          cluster_peers: [],
          comparable_listings: [],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response("Not Found", { status: 404 });
  }) as typeof fetch;
}

describe("Карта tab integration", () => {
  it("switches to Карта, filters DealList to visible bounds, selects a building cluster, and opens a pin drawer", async () => {
    const user = userEvent.setup();
    render(<App fetcher={createMapMockFetch()} />);

    // Wait for list to load (all 4 listings visible on Список)
    await waitFor(() => {
      expect(screen.getByText("Брестская ул. 1")).toBeTruthy();
    });

    // Switch to Карта tab
    await user.click(screen.getByRole("radio", { name: "Карта" }));

    // Map card appears and out-of-Minsk listing is filtered out of DealList
    await waitFor(() => {
      expect(screen.getByLabelText("Карта объявлений Минска")).toBeTruthy();
      expect(screen.queryByText("Брестская ул. 1")).toBeNull();
    });

    // Minsk listings are still in DealList
    expect(screen.getAllByText("Минск Танка ул. 10")).toHaveLength(2);
    expect(screen.getByText("Уручская ул. 11")).toBeTruthy();

    // Click same-building cluster -> filters list to just those 2 listings
    const buildingClusterBtn = screen.getByRole("button", {
      name: /Дом: Минск Танка ул\. 10 · 2 объявл\./,
    });
    await user.click(buildingClusterBtn);

    await waitFor(() => {
      expect(screen.queryByText("Уручская ул. 11")).toBeNull();
      expect(screen.getByText("Показать всю область")).toBeTruthy();
    });

    // Reset building selection -> restores Uruchye listing
    await user.click(screen.getByText("Показать всю область"));
    await waitFor(() => {
      expect(screen.getByText("Уручская ул. 11")).toBeTruthy();
    });

    // Click single pin inside the map -> opens ListingDrawer
    const mapRegion = screen.getByLabelText("Карта объявлений Минска");
    const pinBtn = within(mapRegion).getByRole("button", { name: /Уручская ул\. 11/ });
    await user.click(pinBtn);

    await waitFor(() => {
      expect(screen.getByRole("dialog")).toBeTruthy();
    });
  });
});
