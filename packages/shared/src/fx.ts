import type { UsdDollars } from "./types.js";

/**
 * Kufar's ~91% EUR/BYN-entered listings drift $20-$100 daily with FX rates.
 * These thresholds suppress FX noise while capturing real seller repricing.
 */
export const FX_RECORD_MIN_ABS_USD = 250;
export const FX_RECORD_MIN_PCT = 1.0;

export const DROP_ALERT_MIN_ABS_USD = 1000;
export const DROP_ALERT_MIN_STEP_PCT = 3.0;
export const DROP_ALERT_MIN_CUMULATIVE_PCT = 5.0;

/**
 * Guardrails against seller input typos (extra zero, BYN entered as USD):
 * swings > 35% or absurd initial $/m² (> $10,000/m²) are treated as pricing
 * mistakes rather than real price drops.
 */
export const PRICING_MISTAKE_MAX_PCT = 35.0;
export const PRICING_MISTAKE_MAX_PPSM = 10_000;

export const MIN_VALID_AREA_M2 = 12;
export const MIN_VALID_PPSM_USD = 500;
export const MAX_VALID_PPSM_USD = 8_000;

/**
 * Sanity bounds excluding input typos ($75M 1-room flats, 8 m² typos) and
 * fractional-share ads ($450/m²) from market medians, averages, and peer benchmarks.
 */
export function isValidMarketPpsm(
  priceUsd: number | null | undefined,
  areaTotalM2: number | null | undefined,
): boolean {
  if (priceUsd == null || areaTotalM2 == null || priceUsd <= 0 || areaTotalM2 < MIN_VALID_AREA_M2) {
    return false;
  }
  const ppsm = priceUsd / areaTotalM2;
  return ppsm >= MIN_VALID_PPSM_USD && ppsm <= MAX_VALID_PPSM_USD;
}

export function isLikelyPricingMistake(
  prevPrice: number | null | undefined,
  newPrice: number | null | undefined,
  areaTotalM2?: number | null,
): boolean {
  if (prevPrice == null || newPrice == null || prevPrice <= 0 || newPrice <= 0) {
    return false;
  }
  const absPct = (Math.abs(newPrice - prevPrice) / prevPrice) * 100;
  if (absPct > PRICING_MISTAKE_MAX_PCT) {
    return true;
  }
  if (areaTotalM2 != null && areaTotalM2 > 0 && prevPrice / areaTotalM2 > PRICING_MISTAKE_MAX_PPSM) {
    return true;
  }
  return false;
}

export function computeEffectiveDropUsd(
  firstPriceUsd: number | null | undefined,
  currentPriceUsd: number | null | undefined,
  areaTotalM2?: number | null,
): number {
  if (
    firstPriceUsd == null ||
    currentPriceUsd == null ||
    firstPriceUsd <= 0 ||
    currentPriceUsd <= 0 ||
    currentPriceUsd >= firstPriceUsd
  ) {
    return 0;
  }
  if (isLikelyPricingMistake(firstPriceUsd, currentPriceUsd, areaTotalM2)) {
    return 0;
  }
  const deltaUsd = currentPriceUsd - firstPriceUsd;
  const absUsd = Math.abs(deltaUsd);
  const absPct = (absUsd / firstPriceUsd) * 100;
  if (absUsd < FX_RECORD_MIN_ABS_USD || absPct < FX_RECORD_MIN_PCT) {
    return 0;
  }
  return deltaUsd;
}

export interface PriceChangeEvaluation {
  readonly shouldRecord: boolean;
  readonly shouldAlert: boolean;
  readonly deltaUsd: number;
  readonly deltaPct: number;
  readonly cumulativeDropPct: number | null;
}

export function evaluatePriceChange(
  prevPrice: UsdDollars | null,
  newPrice: UsdDollars | null,
  firstSeenPrice?: UsdDollars | null,
): PriceChangeEvaluation {
  if (prevPrice === null || newPrice === null || prevPrice <= 0 || newPrice <= 0) {
    return {
      shouldRecord: false,
      shouldAlert: false,
      deltaUsd: 0,
      deltaPct: 0,
      cumulativeDropPct: null,
    };
  }

  const deltaUsd = newPrice - prevPrice;
  const deltaPct = Number(((deltaUsd / prevPrice) * 100).toFixed(2));
  const absUsd = Math.abs(deltaUsd);
  const absPct = Math.abs(deltaPct);

  const shouldRecord = absUsd >= FX_RECORD_MIN_ABS_USD && absPct >= FX_RECORD_MIN_PCT;

  const cumulativeDropPct =
    firstSeenPrice && firstSeenPrice > 0
      ? Number((((newPrice - firstSeenPrice) / firstSeenPrice) * 100).toFixed(2))
      : null;

  const stepDropTriggered =
    deltaUsd <= -DROP_ALERT_MIN_ABS_USD || deltaPct <= -DROP_ALERT_MIN_STEP_PCT;
  const cumulativeDropTriggered =
    shouldRecord &&
    deltaUsd < 0 &&
    cumulativeDropPct !== null &&
    cumulativeDropPct <= -DROP_ALERT_MIN_CUMULATIVE_PCT;

  return {
    shouldRecord,
    shouldAlert: stepDropTriggered || cumulativeDropTriggered,
    deltaUsd,
    deltaPct,
    cumulativeDropPct,
  };
}
