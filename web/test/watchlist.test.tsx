import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { asUsdDollars, encodeColumnarSnapshot, type WatchlistItem } from "@metr-by/shared";
import { App } from "../src/App.js";
import { clearSnapshotCache } from "../src/api/client.js";
import { setStoredWatchlistToken } from "../src/api/watchlist.js";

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
  setStoredWatchlistToken(null);
  vi.restoreAllMocks();
});

function createWatchlistMockFetch(options: { requireToken?: string } = {}) {
  const items: WatchlistItem[] = [];
  const r1Sec = encodeColumnarSnapshot(
    "r1_sec",
    [
      {
        ad_id: "2001",
        source: "kufar",
        cluster_id: "c-2001",
        price_usd: asUsdDollars(82000),
        ppsm: 1822,
        rooms: 1,
        area_total: 45,
        floor: 7,
        total_floors: 15,
        year_built: 2022,
        is_new_build: false,
        is_business_apartment: false,
        district: "Октябрьский",
        microdistrict: "Минск-Мир",
        apartment_complex: null,
        address: "Игоря Лученка ул, 22, Минск",
        lat: 53.8685,
        lon: 27.5471,
        house_type: "Каркас-блок",
        flat_repair: "Евроремонт",
        metro_station: "Аэродромная",
        metro_walk_min: 6,
        deal_score: 78,
        peer_discount_pct: 10,
        gross_yield_pct: 6.1,
        cdom_days: 4,
        total_drop_usd: 0,
        cover_image_path: null,
        ai_verdict: null,
      },
    ],
    "2026-12-12T10:00:00Z",
  );

  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? "GET").toUpperCase();

    if (url.startsWith("/api/snapshot/r1_sec")) {
      return new Response(JSON.stringify(r1Sec), { status: 200 });
    }
    if (url.startsWith("/api/snapshot/")) {
      return new Response(JSON.stringify({ error: "not_found" }), { status: 404 });
    }
    if (url.startsWith("/api/listing/2001")) {
      return new Response(
        JSON.stringify({
          listing: {
            ad_id: "2001",
            source: "kufar",
            ad_link: "https://re.kufar.by/vi/2001",
            cluster_id: "c-2001",
            status: "active",
            price_usd: 82000,
            first_price_usd: 82000,
            rooms: 1,
            area_total: 45,
            area_snb: null,
            area_living: 24,
            area_kitchen: 10,
            floor: 7,
            total_floors: 15,
            year_built: 2022,
            is_new_build: 0,
            is_business_apartment: 0,
            house_type: "Каркас-блок",
            flat_repair: "Евроремонт",
            balcony: null,
            district: "Октябрьский",
            microdistrict: "Минск-Мир",
            apartment_complex: null,
            address: "Игоря Лученка ул, 22, Минск",
            yandex_building_key: "минск|игоря лученка|22",
            lat: 53.8685,
            lon: 27.5471,
            metro_station: "Аэродромная",
            metro_walk_min: 6,
            subject: "1-комн. квартира",
            body_short: "Отличная квартира",
            image_paths_json: "[]",
            seller_name: null,
            trademark: null,
            deal_score: 78,
            peer_discount_pct: 10,
            first_seen_at: "2026-12-10T10:00:00Z",
          },
          price_history: [],
          cluster_siblings: [],
          ai_verdict: null,
        }),
        { status: 200 },
      );
    }
    if (url.startsWith("/api/geocode")) {
      return new Response(
        JSON.stringify({
          suggestions: [
            {
              id: "osm-1",
              label: "Брилевская ул, 54",
              sublabel: "Октябрьский район",
              lat: 53.864,
              lon: 27.535,
              kind: "house",
            },
          ],
          degraded: false,
        }),
        { status: 200 },
      );
    }
    if (url === "/api/watchlist" && method === "GET") {
      return new Response(JSON.stringify({ items }), { status: 200 });
    }
    if (url === "/api/watchlist" && method === "POST") {
      if (options.requireToken) {
        const auth = new Headers(init?.headers).get("Authorization");
        if (auth !== `Bearer ${options.requireToken}`) {
          return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 });
        }
      }
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        label: string;
        yandex_building_key?: string | null;
        lat?: number | null;
        lon?: number | null;
      };
      const item: WatchlistItem = {
        id: `w-${items.length + 1}`,
        label: body.label,
        street_norm: body.label.toLowerCase().includes("брилевская")
          ? "брилевская"
          : "игоря лученка",
        house_norm: body.label.toLowerCase().includes("брилевская") ? "54" : "22",
        yandex_building_key: body.yandex_building_key ?? null,
        lat: body.lat ?? null,
        lon: body.lon ?? null,
        radius_m: 75,
        created_at: "2026-12-12T10:00:00Z",
      };
      items.unshift(item);
      return new Response(JSON.stringify({ item, created: true }), { status: 201 });
    }
    if (url.startsWith("/api/watchlist/") && method === "DELETE") {
      if (options.requireToken) {
        const auth = new Headers(init?.headers).get("Authorization");
        if (auth !== `Bearer ${options.requireToken}`) {
          return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 });
        }
      }
      const id = decodeURIComponent(url.slice("/api/watchlist/".length));
      const idx = items.findIndex((i) => i.id === id);
      if (idx >= 0) items.splice(idx, 1);
      return new Response(JSON.stringify({ deleted: idx >= 0, id }), { status: 200 });
    }
    return new Response(JSON.stringify({ error: "not_found" }), { status: 404 });
  }) as typeof fetch;

  return { mockFetch, items };
}

describe("Web UI Watchlist flows (US3 & US4)", () => {
  it("toggles watching a building from ListingDrawer with one click and prompts on 401", async () => {
    const user = userEvent.setup();
    const promptSpy = vi.spyOn(window, "prompt").mockReturnValue("my-secret");
    const { mockFetch } = createWatchlistMockFetch({ requireToken: "my-secret" });

    render(<App fetcher={mockFetch} />);

    // Open listing drawer
    const card = await screen.findByText(/Игоря Лученка ул, 22/);
    await user.click(card);

    const watchBtn = await screen.findByRole("button", { name: "Следить за домом" });
    await user.click(watchBtn);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "В отслеживаемых" })).toBeTruthy();
    });
    expect(promptSpy).toHaveBeenCalledTimes(1);

    // Click again to remove (uses saved token, no second prompt)
    await user.click(screen.getByRole("button", { name: "В отслеживаемых" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Следить за домом" })).toBeTruthy();
    });
    expect(promptSpy).toHaveBeenCalledTimes(1);
  });

  it("opens WatchlistDrawer from HeaderBar, adds an address via autocomplete, and removes it", async () => {
    const user = userEvent.setup();
    const { mockFetch } = createWatchlistMockFetch();

    render(<App fetcher={mockFetch} />);
    await screen.findByText(/Игоря Лученка ул, 22/);

    await user.click(screen.getByRole("button", { name: "Отслеживаемые адреса" }));

    const input = await screen.findByLabelText("Добавить адрес в отслеживаемые");
    await user.type(input, "Брилевская 54");

    const suggestion = await screen.findByRole("button", { name: /Брилевская ул, 54/ });
    await user.click(suggestion);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Удалить Брилевская ул, 54" })).toBeTruthy();
    });

    await user.click(screen.getByRole("button", { name: "Удалить Брилевская ул, 54" }));
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Удалить Брилевская ул, 54" })).toBeNull();
    });
  });
});
