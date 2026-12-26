import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { asUsdDollars, encodeColumnarSnapshot } from "@metr-by/shared";
import { App } from "../src/App.js";
import { clearSnapshotCache } from "../src/api/client.js";

beforeAll(() => {
  if (typeof globalThis.ResizeObserver === "undefined") {
    globalThis.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
});

function createMockFetch(): typeof fetch {
  const r1Sec = encodeColumnarSnapshot(
    "r1_sec",
    [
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
        cover_image_path: "adim1/sample.jpg",
        ai_verdict: "strong_buy",
      },
    ],
    "2026-12-11T07:00:00Z",
  );

  const r1New = encodeColumnarSnapshot(
    "r1_new",
    [
      {
        ad_id: "2000000001",
        cluster_id: "c-2000000001",
        price_usd: asUsdDollars(55000),
        ppsm: 1486,
        rooms: 1,
        area_total: 37,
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
        cdom_days: 3,
        deal_score: 79,
        peer_discount_pct: 5.5,
        total_drop_usd: 0,
        gross_yield_pct: null,
        cover_image_path: null,
        ai_verdict: null,
      },
      ...Array.from({ length: 7 }, (_, i) => ({
        ad_id: i % 2 === 0 ? `realt:90000${i + 1}` : `200000001${i + 1}`,
        source: (i % 2 === 0 ? "realt" : "kufar") as "realt" | "kufar",
        cluster_id: `c-dup-${i + 1}`,
        price_usd: asUsdDollars(55100 + i * 50),
        ppsm: 1489,
        rooms: 1,
        area_total: 37,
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
        cdom_days: 3,
        deal_score: 78,
        peer_discount_pct: 5.5,
        total_drop_usd: 0,
        gross_yield_pct: null,
        cover_image_path: null,
        ai_verdict: null,
      })),
    ],
    "2026-12-11T07:00:00Z",
  );

  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.startsWith("/api/snapshot/r1_sec")) {
      return new Response(JSON.stringify(r1Sec), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.startsWith("/api/snapshot/r1_new")) {
      return new Response(JSON.stringify(r1New), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.startsWith("/api/snapshot/")) {
      return new Response(JSON.stringify({ error: "snapshot_not_found" }), { status: 404 });
    }
    if (url.startsWith("/api/geocode")) {
      return new Response(
        JSON.stringify({
          suggestions: [
            {
              id: "W:1",
              label: "проспект Дзержинского, 15",
              sublabel: "Московский район, Минск",
              lat: 53.8866,
              lon: 27.5147,
              kind: "house",
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (url.endsWith("/api/listing/realt%3A4245708")) {
      return new Response(
        JSON.stringify({
          listing: {
            ad_id: "realt:4245708",
            source: "realt",
            ad_link: "https://realt.by/sale-flats/object/4245708/",
            cluster_id: "c-realt:4245708",
            status: "active",
            price_usd: 95000,
            rooms: 2,
            area_total: 54.5,
            area_snb: null,
            area_living: 32.1,
            area_kitchen: 10.2,
            floor: 9,
            total_floors: 16,
            year_built: 2016,
            is_new_build: 0,
            is_business_apartment: 0,
            house_type: "Каркасно-блочный",
            flat_repair: "Евроремонт",
            balcony: "Лоджия",
            district: "Первомайский",
            microdistrict: "Маяк Минска",
            apartment_complex: null,
            address: "Минск Туровского ул. 16",
            metro_station: "Восток",
            metro_walk_min: 7,
            subject: "2-комнатная у метро Восток",
            body_short: "Светлая квартира",
            image_paths_json: JSON.stringify(["https://cdn.realt.by/img/55/abc"]),
            seller_name: "Квадратный метр",
            trademark: "Квадратный метр",
            deal_score: 76,
            peer_discount_pct: 8.2,
            first_seen_at: "2026-12-01T07:00:00Z",
          },
          price_history: [],
          cluster_siblings: [
            {
              ad_id: "1094812011",
              source: "kufar",
              ad_link: "https://re.kufar.by/vi/1094812011",
              price_usd: 98000,
              status: "active",
              company_ad: 1,
              first_seen_at: "2026-12-01T07:00:00Z",
              last_seen_at: "2026-12-11T07:00:00Z",
            },
          ],
          ai_verdict: null,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (url.endsWith("/api/listing/2000000001")) {
      return new Response(
        JSON.stringify({
          listing: {
            ad_id: "2000000001",
            source: "kufar",
            ad_link: "https://re.kufar.by/vi/2000000001",
            cluster_id: "c-2000000001",
            status: "active",
            price_usd: 55000,
            rooms: 1,
            area_total: 37,
            area_snb: null,
            area_living: null,
            area_kitchen: null,
            floor: 8,
            total_floors: 25,
            year_built: 2026,
            is_new_build: 1,
            is_business_apartment: 1,
            house_type: "Каркасно-блочный",
            flat_repair: "Без отделки",
            balcony: null,
            district: "Октябрьский",
            microdistrict: "Минск-Мир",
            apartment_complex: "ЖК Minsk World",
            address: "Брилевская ул, 54, Минск",
            metro_station: "Аэродромная",
            metro_walk_min: 7,
            subject: "1-комн. бизнес-апартаменты",
            body_short: null,
            image_paths_json: "[]",
            seller_name: null,
            trademark: null,
            deal_score: 79,
            peer_discount_pct: 5.5,
            first_seen_at: "2026-12-08T07:00:00Z",
          },
          price_history: [],
          cluster_siblings: [],
          ai_verdict: null,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (url.endsWith("/api/listing/1094812011")) {
      return new Response(
        JSON.stringify({
          listing: {
            ad_id: "1094812011",
            ad_link: "https://re.kufar.by/vi/1094812011",
            cluster_id: "c-1094812011",
            status: "active",
            price_usd: 64900,
            rooms: 1,
            area_total: 42.6,
            area_snb: 44.8,
            area_living: 22.4,
            area_kitchen: 9.5,
            floor: 6,
            total_floors: 18,
            year_built: 2019,
            is_new_build: 0,
            house_type: "Каркасно-блочный",
            flat_repair: "Косметический",
            balcony: "Лоджия",
            district: "Московский",
            microdistrict: "Грушевка",
            apartment_complex: "ЖК Гранд Хаус",
            address: "пр-т Дзержинского, 15",
            metro_station: "Грушевка",
            metro_walk_min: 4,
            subject: "1-комн. квартира",
            body_short: "Отличное состояние",
            image_paths_json: JSON.stringify(["adim1/sample.jpg", "adim1/sample2.jpg"]),
            seller_name: "ООО Риэлт",
            trademark: "ЭТАЖИ",
            deal_score: 91,
            peer_discount_pct: 14.2,
            first_seen_at: "2026-10-12T08:00:00Z",
          },
          price_history: [
            {
              observed_at: "2026-12-03T08:00:00Z",
              prev_price_usd: 66900,
              new_price_usd: 64900,
              delta_usd: -2000,
              delta_pct: -2.99,
              is_alert_worthy: 1,
            },
          ],
          cluster_siblings: [],
          ai_verdict: {
            verdict: "strong_buy",
            summary: "Выгодная цена в Грушевке.",
            pros_json: "[]",
            cons_json: "[]",
            red_flags_json: "[]",
            renovation_tier: "modern",
            analyzed_at: "2026-12-11T07:00:00Z",
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response(null, { status: 404 });
  }) as typeof fetch;
}

afterEach(() => {
  cleanup();
  clearSnapshotCache();
});

describe("Mobile-First Russian Best Deals Dashboard (ui-sdk)", () => {
  it("loads snapshots, opens FiltersSheet & ListingDrawer, and closes via Escape", async () => {
    const user = userEvent.setup();
    render(<App fetcher={createMockFetch()} />);

    const row = await screen.findByRole("button", { name: /пр-т Дзержинского, 15/i });
    expect(row).toBeTruthy();
    const thumb = row.querySelector("img");
    expect(thumb?.getAttribute("src")).toBe("https://rms.kufar.by/v1/list_thumbs_2x/adim1/sample.jpg");
    expect(thumb?.getAttribute("loading")).toBe("eager");
    expect(thumb?.getAttribute("referrerpolicy")).toBe("no-referrer");

    // Open Filters sheet and verify numeric price filter updates live count
    await user.click(screen.getByRole("button", { name: "Открыть фильтры" }));
    const maxPriceInput = await screen.findByLabelText("Цена до, USD");
    await user.type(maxPriceInput, "50000");
    expect(screen.getByRole("button", { name: "Показать (0)" })).toBeTruthy();

    // Reset and close via Escape
    await user.click(screen.getByRole("button", { name: "Сбросить" }));
    await user.keyboard("{Escape}");

    // Open Listing detail drawer on demand
    await user.click(screen.getByRole("button", { name: /пр-т Дзержинского, 15/i }));
    await waitFor(() => {
      expect(screen.getByText("Выгодная цена в Грушевке.")).toBeTruthy();
    });
    expect(screen.getByText("старт")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Открыть на Kufar" })).toBeTruthy();

    // Dismiss detail drawer with Escape
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByText("Открыть на Kufar")).toBeNull();
    });
  });

  it("supports quick select-all and reset for wall material and repair groups", async () => {
    const user = userEvent.setup();
    render(<App fetcher={createMockFetch()} />);

    await screen.findByRole("button", { name: /пр-т Дзержинского, 15/i });
    await user.click(screen.getByRole("button", { name: "Открыть фильтры" }));

    const selectAllRepairs = await screen.findByRole("button", {
      name: "Выбрать все варианты ремонта",
    });
    await user.click(selectAllRepairs);

    // All 6 repair toggles are now pressed and button flips to reset
    expect(screen.getByRole("button", { name: "Косметический" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(screen.getByRole("button", { name: "Без отделки" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(screen.getByRole("button", { name: "Сбросить выбор ремонта" })).toBeTruthy();

    // Unchecking "Косметический" excludes the mock listing (which has flat_repair: "Косметический")
    await user.click(screen.getByRole("button", { name: "Косметический" }));
    expect(screen.getByRole("button", { name: "Показать (0)" })).toBeTruthy();

    // Select all walls then reset walls
    await user.click(screen.getByRole("button", { name: "Выбрать все материалы стен" }));
    expect(screen.getByRole("button", { name: "Каркас-блок" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    await user.click(screen.getByRole("button", { name: "Сбросить выбор стен" }));
    expect(screen.getByRole("button", { name: "Каркас-блок" }).getAttribute("aria-pressed")).toBe(
      "false",
    );
  });

  it("searches addresses via /api/geocode with radius pills and opens Kufar links directly", async () => {
    const user = userEvent.setup();
    render(<App fetcher={createMockFetch()} />);

    await screen.findByRole("button", { name: /пр-т Дзержинского, 15/i });

    const searchInput = screen.getByRole("searchbox", { name: "Адрес, ЖК или ссылка Kufar" });
    await user.type(searchInput, "Дзержинского 15");

    const suggestion = await screen.findByRole("option", {
      name: /проспект Дзержинского, 15/i,
    });
    await user.click(suggestion);

    // Radius selector appears (100m default for houses) and listing remains matched
    expect(screen.getByRole("button", { name: "100 м" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: /пр-т Дзержинского, 15/i })).toBeTruthy();

    // Typing a ЖК name shows the matching apartment_complex option and filters by it
    await user.click(screen.getByRole("button", { name: "Очистить поиск" }));
    await user.type(searchInput, "Гранд Хаус");
    const complexOption = await screen.findByRole("option", { name: /ЖК Гранд Хаус/i });
    await user.click(complexOption);
    expect(screen.getByRole("button", { name: /пр-т Дзержинского, 15/i })).toBeTruthy();

    // Clear and paste a Kufar URL -> opens ListingDrawer directly on Enter
    await user.click(screen.getByRole("button", { name: "Очистить поиск" }));
    await user.type(searchInput, "https://re.kufar.by/vi/1094812011{Enter}");

    await waitFor(() => {
      expect(screen.getByText("Выгодная цена в Грушевке.")).toBeTruthy();
    });
  });

  it("hides business apartments by default and reveals them with badge when switched in FiltersSheet", async () => {
    const user = userEvent.setup();
    render(<App fetcher={createMockFetch()} />);

    // Default view shows only regular flat, hiding business apartment at Брилевская ул, 54
    await screen.findByRole("button", { name: /пр-т Дзержинского, 15/i });
    expect(screen.queryByRole("button", { name: /Брилевская ул, 54/i })).toBeNull();

    // Open filters and switch to "Бизнес-апартаменты"
    await user.click(screen.getByRole("button", { name: "Открыть фильтры" }));
    const bizToggle = await screen.findByRole("button", { name: "Бизнес-апартаменты" });
    await user.click(bizToggle);
    expect(screen.getByRole("button", { name: "Показать (1)" })).toBeTruthy();

    // Close drawer -> business apartment appears with badge, regular flat hidden
    await user.keyboard("{Escape}");
    const bizCard = await screen.findByRole("button", { name: /Брилевская ул, 54/i });
    expect(bizCard.textContent).toContain("Бизнес-апартаменты");
    expect(bizCard.textContent).toContain("+7");
    expect(screen.queryByRole("button", { name: /пр-т Дзержинского, 15/i })).toBeNull();

    // Open collapsed new-build drawer -> shows all 8 ads even when API cluster_siblings is empty
    await user.click(bizCard);
    expect(await screen.findByText("Объявления (8)")).toBeTruthy();

    const initialLinks = screen.getAllByRole("link", { name: /Открыть на (Kufar|Realt\.by)/ });
    expect(initialLinks.length).toBe(5);
    expect(initialLinks[0]?.getAttribute("href")).toBe("https://re.kufar.by/vi/2000000001");
    expect(initialLinks[1]?.getAttribute("href")).toBe(
      "https://realt.by/sale-flats/object/900001/",
    );

    await user.click(screen.getByRole("button", { name: "Показать ещё 3" }));
    expect(screen.getAllByRole("link", { name: /Открыть на (Kufar|Realt\.by)/ }).length).toBe(8);

    await user.click(screen.getByRole("button", { name: "Свернуть" }));
    expect(screen.getAllByRole("link", { name: /Открыть на (Kufar|Realt\.by)/ }).length).toBe(5);
  });

  it("opens Realt.by URLs directly with Realt.by attribution and cross-portal siblings", async () => {
    const user = userEvent.setup();
    render(<App fetcher={createMockFetch()} />);

    await screen.findByRole("button", { name: /пр-т Дзержинского, 15/i });
    const searchInput = screen.getByRole("searchbox", { name: "Адрес, ЖК или ссылка Kufar" });
    await user.type(searchInput, "https://realt.by/sale-flats/object/4245708/{Enter}");

    await waitFor(() => {
      expect(screen.getByRole("link", { name: /Открыть на Realt\.by/ })).toBeTruthy();
    });
    expect(screen.getByText(/Realt\.by #4245708/)).toBeTruthy();
    expect(screen.getByRole("link", { name: /Открыть на Kufar/ })).toBeTruthy();
  });

  it("navigates hero photo gallery via prev/next buttons and opens zoomed lightbox", async () => {
    const user = userEvent.setup();
    render(<App fetcher={createMockFetch()} />);

    const row = await screen.findByRole("button", { name: /пр-т Дзержинского, 15/i });
    await user.click(row);

    await waitFor(() => {
      expect(screen.getByTestId("photo-hero-counter").textContent).toBe("1 / 2");
    });

    await user.click(screen.getByRole("button", { name: "Следующее фото" }));
    expect(screen.getByTestId("photo-hero-counter").textContent).toBe("2 / 2");

    await user.click(screen.getByRole("button", { name: "Предыдущее фото" }));
    expect(screen.getByTestId("photo-hero-counter").textContent).toBe("1 / 2");

    await user.click(screen.getByRole("button", { name: "Открыть во весь экран" }));
    expect(await screen.findByRole("button", { name: "Увеличить 2×" })).toBeTruthy();
  });
});
