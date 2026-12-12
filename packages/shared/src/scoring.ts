import type { DealScoreResult, UsdDollars } from "./types.js";

export interface YieldResult {
  readonly grossYieldPct: number;
  readonly paybackYears: number;
  readonly estimatedMonthlyRentUsd: number;
}

export function computeGrossYield(
  priceUsd: UsdDollars | null,
  areaTotalM2: number,
  benchmarkRentPerM2: number | null,
): YieldResult | null {
  if (
    priceUsd === null ||
    priceUsd <= 0 ||
    areaTotalM2 <= 0 ||
    benchmarkRentPerM2 === null ||
    benchmarkRentPerM2 <= 0
  ) {
    return null;
  }

  const estimatedMonthlyRentUsd = Math.round(areaTotalM2 * benchmarkRentPerM2);
  const annualRent = estimatedMonthlyRentUsd * 12;
  const grossYieldPct = Number(((annualRent / priceUsd) * 100).toFixed(2));
  const paybackYears = Number((priceUsd / annualRent).toFixed(1));

  return {
    grossYieldPct,
    paybackYears,
    estimatedMonthlyRentUsd,
  };
}

export interface DealScoreInput {
  readonly priceUsd: UsdDollars | null;
  readonly areaTotalM2: number;
  readonly areaLivingM2: number | null;
  readonly floor: number | null;
  readonly totalFloors: number | null;
  readonly peerMedianPpsm: number | null;
  readonly benchmarkRentPerM2: number | null;
  readonly metroWalkMin: number | null;
  readonly clusterCdomDays: number | null;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function computeDealScore(input: DealScoreInput): DealScoreResult {
  const { priceUsd, areaTotalM2 } = input;
  if (priceUsd === null || priceUsd <= 0 || areaTotalM2 <= 0) {
    return {
      score: 0,
      peer_discount_pct: null,
      gross_yield_pct: null,
      payback_years: null,
      breakdown: {
        discount_points: 0,
        yield_points: 0,
        metro_points: 0,
        dom_points: 0,
        layout_points: 0,
      },
    };
  }

  const ppsm = priceUsd / areaTotalM2;
  let peerDiscountPct: number | null = null;
  let discountPoints = 20;

  if (input.peerMedianPpsm && input.peerMedianPpsm > 0) {
    peerDiscountPct = Number(
      (((input.peerMedianPpsm - ppsm) / input.peerMedianPpsm) * 100).toFixed(1),
    );
    discountPoints = Math.round(clamp(20 + peerDiscountPct * 1.25, 0, 45));
  }

  const yieldRes = computeGrossYield(priceUsd, areaTotalM2, input.benchmarkRentPerM2);
  let yieldPoints = 8;
  if (yieldRes) {
    yieldPoints = Math.round(clamp(((yieldRes.grossYieldPct - 3.5) / 5.0) * 20, 0, 20));
  }

  let metroPoints = 5;
  if (input.metroWalkMin !== null) {
    metroPoints = Math.round(clamp(((30 - input.metroWalkMin) / 25) * 15, 0, 15));
  }

  let domPoints = 5;
  if (input.clusterCdomDays !== null) {
    const d = input.clusterCdomDays;
    if (d <= 7) domPoints = 8;
    else if (d <= 44) domPoints = 6;
    else if (d <= 120) domPoints = 10;
    else if (d <= 180) domPoints = 5;
    else domPoints = 3;
  }

  let layoutPoints = 5;
  if (input.floor !== null) {
    const isFirstFloor = input.floor <= 1;
    const isTopFloor = input.totalFloors !== null && input.floor >= input.totalFloors;
    if (!isFirstFloor && !isTopFloor) {
      layoutPoints += 3;
    } else if (isFirstFloor) {
      layoutPoints -= 2;
    }
  }
  if (input.areaLivingM2 !== null && input.areaLivingM2 > 0) {
    const ratio = input.areaLivingM2 / areaTotalM2;
    if (ratio >= 0.5 && ratio <= 0.72) layoutPoints += 2;
  }
  layoutPoints = clamp(layoutPoints, 0, 10);

  const score = clamp(
    discountPoints + yieldPoints + metroPoints + domPoints + layoutPoints,
    0,
    100,
  );

  return {
    score,
    peer_discount_pct: peerDiscountPct,
    gross_yield_pct: yieldRes?.grossYieldPct ?? null,
    payback_years: yieldRes?.paybackYears ?? null,
    breakdown: {
      discount_points: discountPoints,
      yield_points: yieldPoints,
      metro_points: metroPoints,
      dom_points: domPoints,
      layout_points: layoutPoints,
    },
  };
}
