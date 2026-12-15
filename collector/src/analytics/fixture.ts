import {
  AnalyticsPayloadSchema,
  type AnalyticsBuildType,
  type AnalyticsCohort,
  type AnalyticsPayload,
  type AnalyticsSegment,
  type AnalyticsSource,
  type BiggestDailyDropRow,
  type CdomDiscountCohortRow,
  type DailyPriceCutVelocityRow,
  type DailySupplyPulseRow,
  type PriceIndexMonthlyRow,
  type WeeklyAbsorptionRow,
} from "@metr-by/shared";

const SEGMENTS: readonly AnalyticsSegment[] = ["flats", "business_apartments"];
const BUILD_TYPES: readonly AnalyticsBuildType[] = ["all", "secondary", "new_build"];
const SOURCES: readonly AnalyticsSource[] = ["all", "kufar", "realt"];
const COHORTS: readonly AnalyticsCohort[] = ["0-14d", "15-30d", "31-60d", "60+d"];
const DISTRICTS = [
  "Центральный",
  "Советский",
  "Первомайский",
  "Фрунзенский",
  "Московский",
  "Октябрьский",
  "Ленинский",
  "Партизанский",
  "Заводской",
] as const;

function addDays(baseIso: string, deltaDays: number): string {
  const dt = new Date(`${baseIso}T00:00:00.000Z`);
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

function addMonths(year: number, monthIndex0: number, deltaMonths: number): string {
  const dt = new Date(Date.UTC(year, monthIndex0 + deltaMonths, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function buildLocalAnalyticsFixture(asOfDate = "2026-12-15"): AnalyticsPayload {
  const [yStr, mStr] = asOfDate.split("-");
  const year = Number(yStr);
  const month0 = Number(mStr) - 1;

  const priceIndexMonthly: PriceIndexMonthlyRow[] = [];
  for (const segment of SEGMENTS) {
    const segOffset = segment === "business_apartments" ? -140 : 0;
    for (const buildType of BUILD_TYPES) {
      const btOffset = buildType === "new_build" ? 95 : buildType === "secondary" ? -35 : 0;
      const baseCount = segment === "flats" ? 4200 : 520;
      const countScale = buildType === "all" ? 1 : buildType === "secondary" ? 0.68 : 0.32;

      const medians: number[] = [];
      for (let i = 13; i >= 0; i--) {
        const idx = 13 - i;
        const month = addMonths(year, month0, -i);
        const median = Math.round(1560 + idx * 9 + segOffset + btOffset);
        medians.push(median);
        const prevM = idx > 0 ? medians[idx - 1]! : null;
        const prevY = idx >= 12 ? medians[idx - 12]! : null;
        priceIndexMonthly.push({
          month,
          segment,
          build_type: buildType,
          source: "all",
          median_ppsm: median,
          p25_ppsm: median - 180,
          p75_ppsm: median + 230,
          mom_pct: prevM ? Number((((median - prevM) / prevM) * 100).toFixed(2)) : null,
          yoy_pct: prevY ? Number((((median - prevY) / prevY) * 100).toFixed(2)) : null,
          listing_count: Math.max(15, Math.round(baseCount * countScale)),
        });
      }
    }
  }

  const dailySupplyPulse: DailySupplyPulseRow[] = [];
  const dailyPriceCutVelocity: DailyPriceCutVelocityRow[] = [];
  for (const segment of SEGMENTS) {
    for (const source of SOURCES) {
      const baseActive =
        (segment === "flats" ? 5100 : 620) * (source === "all" ? 1 : 0.53);
      const basePpsm =
        1680 +
        (segment === "business_apartments" ? -140 : 0) +
        (source === "realt" ? 20 : source === "kufar" ? -15 : 0);

      const cutsHistory: number[] = [];
      for (let d = 29; d >= 0; d--) {
        const dayIdx = 29 - d;
        const snapshotDate = addDays(asOfDate, -d);
        const newCount = Math.max(2, Math.round(baseActive * 0.022 + (dayIdx % 5) * 2));
        const closedCount = Math.max(1, Math.round(baseActive * 0.02 + ((dayIdx + 2) % 4) * 2));
        dailySupplyPulse.push({
          snapshot_date: snapshotDate,
          segment,
          build_type: "all",
          source,
          active_count: Math.round(baseActive + (dayIdx - 15) * 4),
          new_count: newCount,
          closed_count: closedCount,
          net_change: newCount - closedCount,
          median_ppsm: Math.round(basePpsm + (dayIdx % 3) * 4),
        });

        const cuts = Math.max(1, Math.round(baseActive * 0.008 + (dayIdx % 6)));
        cutsHistory.push(cuts);
        const trailing = cutsHistory.slice(Math.max(0, cutsHistory.length - 7));
        const avg7d = trailing.reduce((sum, v) => sum + v, 0) / Math.max(1, trailing.length);
        const raises = Math.max(0, Math.round(cuts * 0.25));
        dailyPriceCutVelocity.push({
          snapshot_date: snapshotDate,
          segment,
          build_type: "all",
          source,
          cuts_count: cuts,
          rolling_7d_avg_cuts: Number(avg7d.toFixed(2)),
          median_cut_usd: segment === "flats" ? -2500 : -1900,
          median_cut_pct: segment === "flats" ? -2.75 : -2.4,
          drops_count: cuts,
          raises_count: raises,
        });
      }
    }
  }

  const biggestDailyDrops: BiggestDailyDropRow[] = [
    {
      ad_id: "kufar:1009001",
      source: "kufar",
      segment: "flats",
      is_new_build: false,
      rooms: 3,
      area_total: 74.5,
      address: "пр-т Победителей, 75к1",
      district: "Центральный",
      prev_price_usd: 158000,
      new_price_usd: 145000,
      cut_usd: -13000,
      cut_pct: -8.23,
      ppsm: 1946,
    },
    {
      ad_id: "realt:2008102",
      source: "realt",
      segment: "flats",
      is_new_build: true,
      rooms: 2,
      area_total: 58.0,
      address: "ул. Лученка, 22",
      district: "Октябрьский",
      prev_price_usd: 112000,
      new_price_usd: 103000,
      cut_usd: -9000,
      cut_pct: -8.04,
      ppsm: 1776,
    },
    {
      ad_id: "kufar:1009015",
      source: "kufar",
      segment: "business_apartments",
      is_new_build: true,
      rooms: 1,
      area_total: 39.2,
      address: "ул. Белградская, 5",
      district: "Октябрьский",
      prev_price_usd: 68500,
      new_price_usd: 62500,
      cut_usd: -6000,
      cut_pct: -8.76,
      ppsm: 1594,
    },
    {
      ad_id: "realt:2008144",
      source: "realt",
      segment: "flats",
      is_new_build: false,
      rooms: 2,
      area_total: 51.6,
      address: "ул. Притыцкого, 84",
      district: "Фрунзенский",
      prev_price_usd: 89000,
      new_price_usd: 83500,
      cut_usd: -5500,
      cut_pct: -6.18,
      ppsm: 1618,
    },
  ];

  const weeklyAbsorption: WeeklyAbsorptionRow[] = [];
  for (const segment of SEGMENTS) {
    for (const source of SOURCES) {
      const roomBuckets = [
        { key: "1к", start: 1200, rate: 13.4 },
        { key: "2к", start: 1650, rate: 11.2 },
        { key: "3к", start: 1120, rate: 8.9 },
        { key: "4+", start: 340, rate: 6.1 },
      ];
      for (const r of roomBuckets) {
        const active = Math.max(
          10,
          Math.round(r.start * (segment === "flats" ? 1 : 0.16) * (source === "all" ? 1 : 0.52)),
        );
        const closed = Math.round((active * r.rate) / 100);
        weeklyAbsorption.push({
          segment,
          build_type: "all",
          source,
          dimension_type: "rooms",
          dimension_key: r.key,
          active_start_7d: active,
          closed_7d: closed,
          absorption_rate_pct: Number(((closed / active) * 100).toFixed(2)),
        });
      }

      for (let i = 0; i < DISTRICTS.length; i++) {
        const district = DISTRICTS[i]!;
        const active = Math.max(
          8,
          Math.round((620 - i * 35) * (segment === "flats" ? 1 : 0.15) * (source === "all" ? 1 : 0.52)),
        );
        const rate = 13.2 - i * 0.7;
        const closed = Math.round((active * rate) / 100);
        weeklyAbsorption.push({
          segment,
          build_type: "all",
          source,
          dimension_type: "district",
          dimension_key: district,
          active_start_7d: active,
          closed_7d: closed,
          absorption_rate_pct: Number(((closed / active) * 100).toFixed(2)),
        });
      }

      for (const bt of ["secondary", "new_build"] as const) {
        const active = Math.round(
          (bt === "secondary" ? 3100 : 1400) *
            (segment === "flats" ? 1 : 0.15) *
            (source === "all" ? 1 : 0.52),
        );
        const rate = bt === "secondary" ? 11.6 : 8.4;
        const closed = Math.round((active * rate) / 100);
        weeklyAbsorption.push({
          segment,
          build_type: "all",
          source,
          dimension_type: "build_type",
          dimension_key: bt,
          active_start_7d: active,
          closed_7d: closed,
          absorption_rate_pct: Number(((closed / active) * 100).toFixed(2)),
        });
      }
    }
  }

  const cdomDiscountCurve: CdomDiscountCohortRow[] = [];
  const cohortDefaults: Record<
    AnalyticsCohort,
    { cdomClosed: number; cdomActive: number; discClosed: number; discActive: number; pctClosed: number; pctActive: number }
  > = {
    "0-14d": { cdomClosed: 8, cdomActive: 7, discClosed: -900, discActive: -300, pctClosed: -1.1, pctActive: -0.4 },
    "15-30d": { cdomClosed: 22, cdomActive: 21, discClosed: -2600, discActive: -1200, pctClosed: -3.1, pctActive: -1.4 },
    "31-60d": { cdomClosed: 44, cdomActive: 43, discClosed: -4800, discActive: -2900, pctClosed: -5.4, pctActive: -3.2 },
    "60+d": { cdomClosed: 86, cdomActive: 94, discClosed: -7900, discActive: -4600, pctClosed: -8.3, pctActive: -4.9 },
  };

  for (const segment of SEGMENTS) {
    for (const buildType of BUILD_TYPES) {
      for (const cohort of COHORTS) {
        const d = cohortDefaults[cohort];
        const scale =
          (segment === "flats" ? 1 : 0.16) *
          (buildType === "all" ? 1 : buildType === "secondary" ? 0.68 : 0.32);
        cdomDiscountCurve.push(
          {
            segment,
            build_type: buildType,
            source: "all",
            cohort,
            bucket: "closed_7d",
            listing_count: Math.max(4, Math.round(95 * scale)),
            median_cdom_days: d.cdomClosed,
            median_discount_usd: d.discClosed,
            median_discount_pct: d.pctClosed,
          },
          {
            segment,
            build_type: buildType,
            source: "all",
            cohort,
            bucket: "active",
            listing_count: Math.max(12, Math.round(980 * scale)),
            median_cdom_days: d.cdomActive,
            median_discount_usd: d.discActive,
            median_discount_pct: d.pctActive,
          },
        );
      }
    }
  }

  return AnalyticsPayloadSchema.parse({
    version: 1,
    generated_at: new Date().toISOString(),
    as_of_date: asOfDate,
    price_index_monthly: priceIndexMonthly,
    daily_supply_pulse: dailySupplyPulse,
    daily_price_cut_velocity: dailyPriceCutVelocity,
    biggest_daily_drops: biggestDailyDrops,
    weekly_absorption: weeklyAbsorption,
    cdom_discount_curve: cdomDiscountCurve,
  });
}
