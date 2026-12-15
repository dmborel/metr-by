import { describe, expect, it, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AnalyticsPayload } from "@metr-by/shared";
import { App } from "../src/App.js";
import { clearSnapshotCache } from "../src/api/client.js";

const SAMPLE_ANALYTICS: AnalyticsPayload = {
  version: 1,
  generated_at: "2026-12-15T08:00:00.000Z",
  as_of_date: "2026-12-15",
  price_index_monthly: [
    {
      month: "2026-11",
      segment: "flats",
      build_type: "all",
      source: "all",
      median_ppsm: 1650,
      p25_ppsm: 1470,
      p75_ppsm: 1880,
      mom_pct: 0.8,
      yoy_pct: null,
      listing_count: 5100,
    },
    {
      month: "2026-12",
      segment: "flats",
      build_type: "all",
      source: "all",
      median_ppsm: 1690,
      p25_ppsm: 1500,
      p75_ppsm: 1920,
      mom_pct: 2.42,
      yoy_pct: 6.1,
      listing_count: 5240,
    },
    {
      month: "2026-12",
      segment: "business_apartments",
      build_type: "all",
      source: "all",
      median_ppsm: 1520,
      p25_ppsm: 1380,
      p75_ppsm: 1680,
      mom_pct: -0.5,
      yoy_pct: null,
      listing_count: 610,
    },
  ],
  daily_supply_pulse: [
    {
      snapshot_date: "2026-12-14",
      segment: "flats",
      build_type: "all",
      source: "all",
      active_count: 5200,
      new_count: 95,
      closed_count: 88,
      net_change: 7,
      median_ppsm: 1685,
    },
    {
      snapshot_date: "2026-12-15",
      segment: "flats",
      build_type: "all",
      source: "all",
      active_count: 5240,
      new_count: 118,
      closed_count: 78,
      net_change: 40,
      median_ppsm: 1690,
    },
  ],
  daily_price_cut_velocity: [
    {
      snapshot_date: "2026-12-14",
      segment: "flats",
      build_type: "all",
      source: "all",
      cuts_count: 34,
      rolling_7d_avg_cuts: 31.5,
      median_cut_usd: -2100,
      median_cut_pct: -2.4,
      drops_count: 34,
      raises_count: 9,
    },
    {
      snapshot_date: "2026-12-15",
      segment: "flats",
      build_type: "all",
      source: "all",
      cuts_count: 48,
      rolling_7d_avg_cuts: 36.2,
      median_cut_usd: -2800,
      median_cut_pct: -3.1,
      drops_count: 48,
      raises_count: 11,
    },
  ],
  biggest_daily_drops: [
    {
      ad_id: "kufar:999",
      source: "kufar",
      segment: "flats",
      is_new_build: false,
      rooms: 3,
      area_total: 72.5,
      address: "пр-т Победителей, 75",
      district: "Центральный",
      prev_price_usd: 155000,
      new_price_usd: 143000,
      cut_usd: -12000,
      cut_pct: -7.74,
      ppsm: 1972,
    },
  ],
  weekly_absorption: [
    {
      segment: "flats",
      build_type: "all",
      source: "all",
      dimension_type: "rooms",
      dimension_key: "1к",
      active_start_7d: 1200,
      closed_7d: 156,
      absorption_rate_pct: 13.0,
    },
    {
      segment: "flats",
      build_type: "all",
      source: "all",
      dimension_type: "build_type",
      dimension_key: "secondary",
      active_start_7d: 3000,
      closed_7d: 330,
      absorption_rate_pct: 11.0,
    },
    {
      segment: "flats",
      build_type: "all",
      source: "all",
      dimension_type: "district",
      dimension_key: "Центральный",
      active_start_7d: 0,
      closed_7d: 0,
      absorption_rate_pct: null,
    },
  ],
  cdom_discount_curve: [
    {
      segment: "flats",
      build_type: "all",
      source: "all",
      cohort: "0-14d",
      bucket: "closed_7d",
      listing_count: 85,
      median_cdom_days: 9,
      median_discount_usd: -1100,
      median_discount_pct: -1.3,
    },
    {
      segment: "flats",
      build_type: "all",
      source: "all",
      cohort: "0-14d",
      bucket: "active",
      listing_count: 720,
      median_cdom_days: 7,
      median_discount_usd: -300,
      median_discount_pct: -0.4,
    },
  ],
};

function makeFetcher(analyticsStatus: 200 | 404): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.startsWith("/api/analytics")) {
      if (analyticsStatus === 404) {
        return new Response(JSON.stringify({ error: "analytics_not_found" }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify(SAMPLE_ANALYTICS), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.startsWith("/api/watchlist")) {
      return new Response(JSON.stringify({ items: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(JSON.stringify({ error: "not_found" }), { status: 404 });
  }) as typeof fetch;
}

afterEach(() => {
  cleanup();
  clearSnapshotCache();
});

describe('Minsk Market Analytics ("Тренды") UI', () => {
  it("switches to Тренды, renders all 5 Russian reports, updates filters, and supports tap-to-inspect chart readouts", async () => {
    const user = userEvent.setup();
    render(<App fetcher={makeFetcher(200)} />);

    await user.click(screen.getByRole("radio", { name: "Тренды" }));

    await waitFor(() => {
      expect(screen.getByText(/Обновлено: 15\.12\.2026/)).toBeTruthy();
    });

    // US1: Индекс $/м² default tab + tap-to-inspect readout
    const readout = screen.getByTestId("price-index-readout");
    expect(readout.textContent).toContain("дек 2026");
    expect(readout.textContent).toContain("690");

    fireEvent.click(screen.getByTestId("price-index-point-2026-11"));
    expect(screen.getByTestId("price-index-readout").textContent).toContain("ноя 2026");
    expect(screen.getByTestId("price-index-readout").textContent).toContain("650");

    // Global filter switch: Бизнес-апарты -> back to Квартиры
    await user.click(screen.getByRole("radio", { name: "Бизнес-апарты" }));
    expect(screen.getByTestId("price-index-readout").textContent).toContain("520");
    await user.click(screen.getByRole("radio", { name: "Квартиры" }));

    // US2: Пульс дня + tap-to-inspect
    await user.click(screen.getByRole("tab", { name: "Пульс дня" }));
    expect(screen.getByTestId("supply-pulse-readout").textContent).toContain("15.12");
    fireEvent.click(screen.getByTestId("supply-pulse-point-2026-12-14"));
    expect(screen.getByTestId("supply-pulse-readout").textContent).toContain("14.12");

    // US2: Снижения цен + tap-to-inspect + biggest drops row
    await user.click(screen.getByRole("tab", { name: "Снижения цен" }));
    expect(screen.getByTestId("price-cuts-readout").textContent).toContain("48 сниж.");
    expect(screen.getByText(/пр-т Победителей, 75/)).toBeTruthy();
    fireEvent.click(screen.getByTestId("price-cuts-bar-2026-12-14"));
    expect(screen.getByTestId("price-cuts-readout").textContent).toContain("34 сниж.");

    // US3: Ликвидность 7д + @ui-sdk/react/progress bars + zero-denominator handling
    await user.click(screen.getByRole("tab", { name: "Ликвидность 7д" }));
    expect(screen.getAllByText("13.0%").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("Вторичка")).toBeTruthy();
    expect(screen.getByText("Центральный")).toBeTruthy();
    expect(screen.getAllByRole("progressbar").length).toBeGreaterThanOrEqual(3);

    // US3: CDOM и скидки + age cohorts
    await user.click(screen.getByRole("tab", { name: "CDOM и скидки" }));
    expect(screen.getByText("0–14 дней")).toBeTruthy();
    expect(screen.getByText("60+ дней")).toBeTruthy();
    expect(screen.getAllByRole("progressbar").length).toBeGreaterThanOrEqual(2);
  });

  it("shows a clean Russian empty state when analytics_v1 has not been synced yet (404)", async () => {
    const user = userEvent.setup();
    render(<App fetcher={makeFetcher(404)} />);

    await user.click(screen.getByRole("radio", { name: "Тренды" }));

    await waitFor(() => {
      expect(screen.getByText("Аналитика ещё не сформирована")).toBeTruthy();
    });
  });
});
