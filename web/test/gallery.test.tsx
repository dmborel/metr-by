import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { SnapshotRow } from "@metr-by/shared";
import { ListingDrawer } from "../src/components/ListingDrawer.js";

beforeAll(() => {
  if (typeof globalThis.ResizeObserver === "undefined") {
    globalThis.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
});

const SAMPLE_ROW: SnapshotRow = {
  ad_id: "realt:4286908",
  source: "realt",
  cluster_id: "c-4286908",
  price_usd: 94500 as SnapshotRow["price_usd"],
  ppsm: 1629,
  rooms: 2,
  area_total: 58,
  floor: 7,
  total_floors: 16,
  year_built: 2023,
  is_new_build: false,
  is_business_apartment: false,
  district: "Октябрьский",
  microdistrict: null,
  apartment_complex: null,
  address: "ул. Лученка, 22",
  lat: 53.87,
  lon: 27.55,
  house_type: "Каркасно-блочный",
  flat_repair: "Хороший",
  metro_station: "Аэродромная",
  metro_walk_min: 7,
  cdom_days: 34,
  deal_score: 84,
  peer_discount_pct: -4.5,
  total_drop_usd: -4500,
  gross_yield_pct: 5.8,
  cover_image_path: "https://cdn.realt.by/p1.jpg",
  ai_verdict: null,
};

const DETAIL_RESPONSE = {
  listing: {
    ad_id: "realt:4286908",
    source: "realt",
    ad_link: "https://realt.by/sale-flats/object/4286908/",
    cluster_id: "c-4286908",
    status: "active",
    price_usd: 94500,
    first_price_usd: 99000,
    rooms: 2,
    area_total: 58,
    area_snb: null,
    area_living: 32,
    area_kitchen: 11,
    floor: 7,
    total_floors: 16,
    year_built: 2023,
    is_new_build: 0,
    is_business_apartment: 0,
    house_type: "Каркасно-блочный",
    flat_repair: "Хороший",
    balcony: "Лоджия",
    district: "Октябрьский",
    microdistrict: null,
    apartment_complex: null,
    address: "ул. Лученка, 22",
    metro_station: "Аэродромная",
    metro_walk_min: 7,
    subject: "2-комн. квартира на Лученка",
    body_short: null,
    image_paths_json: JSON.stringify([
      "https://cdn.realt.by/p1.jpg",
      "https://cdn.realt.by/p2.jpg",
      "https://cdn.realt.by/p3.jpg",
    ]),
    seller_name: null,
    trademark: null,
    deal_score: 84,
    peer_discount_pct: -4.5,
    first_seen_at: "2026-11-22T00:00:00.000Z",
  },
  price_history: [],
  cluster_siblings: [],
  ai_verdict: null,
};

afterEach(() => {
  cleanup();
});

describe("ListingDrawer Hero Gallery & Zoomed Lightbox Carousel", () => {
  it("switches thumbnails, opens zoomed lightbox on click, navigates carousel, toggles 2x zoom, and closes cleanly", async () => {
    const user = userEvent.setup();
    let drawerClosed = false;

    const fetcher = (async () =>
      new Response(JSON.stringify(DETAIL_RESPONSE), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })) as typeof fetch;

    render(
      <ListingDrawer
        selectedAdId="realt:4286908"
        selectedRow={SAMPLE_ROW}
        onClose={() => {
          drawerClosed = true;
        }}
        fetcher={fetcher}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("photo-hero-counter").textContent).toBe("1 / 3");
    });

    await user.click(screen.getByRole("button", { name: "Фото 2 из 3" }));
    expect(screen.getByTestId("photo-hero-counter").textContent).toBe("2 / 3");

    await user.click(screen.getByRole("button", { name: "Увеличить фото 2 из 3" }));

    expect(await screen.findByRole("button", { name: "Увеличить 2×" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Увеличить 2×" }));
    expect(screen.getByRole("button", { name: "Сбросить 1×" })).toBeTruthy();

    await user.keyboard("{ArrowRight}");
    expect(screen.getByTestId("photo-hero-counter").textContent).toBe("3 / 3");
    expect(screen.getByRole("button", { name: "Увеличить 2×" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Закрыть просмотр" }));
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Увеличить 2×" })).toBeNull();
    });
    expect(drawerClosed).toBe(false);
  });
});
