import { z } from "zod";
import { isBusinessApartment } from "./business-apartments.js";
import { evaluatePriceChange, isLikelyPricingMistake } from "./fx.js";
import type { IngestPriceEvent } from "./ingest.schema.js";
import { parseKufarCoordinates, parseRooms, type ParseAdResult } from "./kufar.schema.js";
import { nearestMetro } from "./metro.js";
import { asUsdDollars, type UsdDollars } from "./types.js";

export interface RealtBootstrapLookups {
  readonly fetched_at: string;
  /** Multiplier from ISO-4217 numeric currency code ("840", "933", "978", "643") to USD */
  readonly fx_to_usd: Readonly<Record<string, number>>;
  readonly enums: {
    readonly houseType: Readonly<Record<number, string>>;
    readonly wallsMaterial: Readonly<Record<number, string>>;
    readonly repairState: Readonly<Record<number, string>>;
    readonly balconyType: Readonly<Record<number, string>>;
    readonly toilet: Readonly<Record<number, string>>;
    readonly objectType: Readonly<Record<number, string>>;
  };
}

// Safe fallback FX rates to USD if bootstrap priceRates are absent
const FALLBACK_FX_TO_USD: Readonly<Record<string, number>> = {
  "840": 1,
  "933": 1 / 3.25, // BYN -> USD
  "978": 1.08, // EUR -> USD
  "643": 1 / 95, // RUB -> USD
};

const CURRENCY_CODE_TO_ISO: Readonly<Record<string, string>> = {
  "840": "USD",
  "933": "BYN",
  "978": "EUR",
  "643": "RUB",
};

/**
 * Authoritative Realt.by `townDistrictUuid` -> Minsk city district name map
 * (all 9 administrative districts of Minsk, verified against Kufar coordinates).
 */
export const REALT_MINSK_DISTRICT_BY_UUID: Readonly<Record<string, string>> = {
  "4daa455e-7b00-11eb-8943-0cc47adabd66": "Заводской",
  "4daa4a32-7b00-11eb-8943-0cc47adabd66": "Ленинский",
  "4daa4bc6-7b00-11eb-8943-0cc47adabd66": "Московский",
  "4daa4d07-7b00-11eb-8943-0cc47adabd66": "Октябрьский",
  "4daa4e31-7b00-11eb-8943-0cc47adabd66": "Партизанский",
  "4daa4f46-7b00-11eb-8943-0cc47adabd66": "Первомайский",
  "4daa506e-7b00-11eb-8943-0cc47adabd66": "Советский",
  "4daa518e-7b00-11eb-8943-0cc47adabd66": "Фрунзенский",
  "4daa52f9-7b00-11eb-8943-0cc47adabd66": "Центральный",
};

const MINSK_CENTER = { lat: 53.902284, lon: 27.561831 };

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]!
    : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function extractEnumMap(
  shortcuts: Record<string, unknown> | undefined,
  key: string,
): Record<number, string> {
  const out: Record<number, string> = {};
  const list = shortcuts?.[key];
  if (!Array.isArray(list)) return out;
  for (const item of list) {
    if (item && typeof item === "object") {
      const rec = item as { value?: unknown; label?: unknown };
      const val = typeof rec.value === "number" ? rec.value : Number(rec.value);
      if (Number.isFinite(val) && typeof rec.label === "string" && rec.label.trim().length > 0) {
        out[val] = rec.label.trim();
      }
    }
  }
  return out;
}

/**
 * Extracts category 5 enum lookup tables and live FX conversion rates
 * from the Realt.by SSR HTML `<script id="__NEXT_DATA__">` payload.
 */
export function extractRealtBootstrapFromHtml(
  html: string,
  fetchedAt: string = new Date().toISOString(),
): RealtBootstrapLookups {
  const match = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
  if (!match?.[1]) {
    return {
      fetched_at: fetchedAt,
      fx_to_usd: { ...FALLBACK_FX_TO_USD },
      enums: {
        houseType: {},
        wallsMaterial: {},
        repairState: {},
        balconyType: {},
        toilet: {},
        objectType: {},
      },
    };
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(match[1]) as Record<string, unknown>;
  } catch {
    return {
      fetched_at: fetchedAt,
      fx_to_usd: { ...FALLBACK_FX_TO_USD },
      enums: {
        houseType: {},
        wallsMaterial: {},
        repairState: {},
        balconyType: {},
        toilet: {},
        objectType: {},
      },
    };
  }

  const pageProps = ((parsed.props as Record<string, unknown> | undefined)?.pageProps ??
    {}) as Record<string, unknown>;

  // 1. Extract category "5" (flats sale) shortcuts
  let cat5Shortcuts: Record<string, unknown> | undefined;
  const shortcutsArr = pageProps.shortcuts;
  if (Array.isArray(shortcutsArr)) {
    for (const entry of shortcutsArr) {
      if (entry && typeof entry === "object" && String((entry as { category?: unknown }).category) === "5") {
        cat5Shortcuts = (entry as { shortcuts?: Record<string, unknown> }).shortcuts;
        break;
      }
    }
  }

  // 2. Derive live FX rates to USD ("840") from pageProps.objects[].priceRates
  const ratiosByCode: Record<string, number[]> = {
    "933": [],
    "978": [],
    "643": [],
  };
  const objects = pageProps.objects;
  if (Array.isArray(objects)) {
    for (const obj of objects) {
      if (!obj || typeof obj !== "object") continue;
      const rates = (obj as { priceRates?: Record<string, unknown> }).priceRates;
      if (!rates || typeof rates !== "object") continue;
      const usd = Number(rates["840"]);
      if (!Number.isFinite(usd) || usd <= 1000) continue;
      for (const code of ["933", "978", "643"] as const) {
        const local = Number(rates[code]);
        if (Number.isFinite(local) && local > 1000) {
          ratiosByCode[code]!.push(usd / local);
        }
      }
    }
  }

  const fxToUsd: Record<string, number> = { "840": 1 };
  for (const code of ["933", "978", "643"] as const) {
    const med = median(ratiosByCode[code]!);
    fxToUsd[code] = med !== null && med > 0 ? Number(med.toFixed(6)) : FALLBACK_FX_TO_USD[code]!;
  }

  return {
    fetched_at: fetchedAt,
    fx_to_usd: fxToUsd,
    enums: {
      houseType: extractEnumMap(cat5Shortcuts, "houseType"),
      wallsMaterial: extractEnumMap(cat5Shortcuts, "wallsMaterial"),
      repairState: extractEnumMap(cat5Shortcuts, "repairState"),
      balconyType: extractEnumMap(cat5Shortcuts, "balconyType"),
      toilet: extractEnumMap(cat5Shortcuts, "toilet"),
      objectType: extractEnumMap(cat5Shortcuts, "objectType"),
    },
  };
}

export const RealtRawObjectSchema = z
  .object({
    uuid: z.string().optional(),
    code: z.union([z.number(), z.string()]).transform((v) => String(v)),
    price: z.number().nullable().optional(),
    priceCurrency: z.union([z.number(), z.string()]).nullable().optional(),
    pricePerM2: z.number().nullable().optional(),
    rooms: z.union([z.number(), z.string()]).nullable().optional(),
    areaTotal: z.number().nullable().optional(),
    areaLiving: z.number().nullable().optional(),
    areaKitchen: z.number().nullable().optional(),
    storey: z.number().nullable().optional(),
    storeys: z.number().nullable().optional(),
    buildingYear: z.number().nullable().optional(),
    availableYear: z.number().nullable().optional(),
    address: z.string().nullable().optional(),
    streetName: z.string().nullable().optional(),
    houseNumber: z.union([z.string(), z.number()]).nullable().optional(),
    stateDistrictName: z.string().nullable().optional(),
    townDistrictUuid: z.string().nullable().optional(),
    location: z.array(z.number()).nullable().optional(),
    metroStationName: z.string().nullable().optional(),
    metroTime: z.number().nullable().optional(),
    houseType: z.number().nullable().optional(),
    wallMaterial: z.number().nullable().optional(),
    repairState: z.number().nullable().optional(),
    balconyType: z.number().nullable().optional(),
    objectType: z.number().nullable().optional(),
    agencyName: z.string().nullable().optional(),
    agencyUuid: z.string().nullable().optional(),
    companyName: z.string().nullable().optional(),
    contactName: z.string().nullable().optional(),
    userUuid: z.string().nullable().optional(),
    headline: z.string().nullable().optional(),
    title: z.string().nullable().optional(),
    description: z.string().nullable().optional(),
    images: z.array(z.string()).nullable().optional(),
    createdAt: z.string().nullable().optional(),
    updatedAt: z.string().nullable().optional(),
  })
  .passthrough();

export type RealtRawObject = z.infer<typeof RealtRawObjectSchema>;

function stripHtml(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  return cleaned.length > 0 ? cleaned.slice(0, 600) : null;
}

function resolveMinskDistrict(
  townDistrictUuid: string | null | undefined,
  stateDistrictName: string | null | undefined,
): string | null {
  if (townDistrictUuid) {
    const mapped = REALT_MINSK_DISTRICT_BY_UUID[townDistrictUuid.toLowerCase()];
    if (mapped) return mapped;
  }
  if (!stateDistrictName) return null;
  const trimmed = stateDistrictName.replace(/\s*район$/i, "").trim();
  // Exclude oblast-level "Минский" (not one of the 9 Minsk city districts)
  if (!trimmed || /^минский$/i.test(trimmed)) return null;
  return trimmed;
}

function lookupEnum(map: Readonly<Record<number, string>>, id: number | null | undefined): string | null {
  if (id === null || id === undefined) return null;
  return map[id] ?? null;
}

export function convertRealtPriceToUsd(
  price: number | null | undefined,
  currencyCode: string | number | null | undefined,
  fxToUsd: Readonly<Record<string, number>>,
): { priceUsd: UsdDollars | null; priceByn: number | null; currency: string | null } {
  if (price === null || price === undefined || !Number.isFinite(price) || price <= 0) {
    return { priceUsd: null, priceByn: null, currency: null };
  }
  const code = currencyCode !== null && currencyCode !== undefined ? String(currencyCode) : "840";
  const iso = CURRENCY_CODE_TO_ISO[code] ?? null;
  const rate = fxToUsd[code] ?? FALLBACK_FX_TO_USD[code];
  const priceByn = code === "933" ? Math.round(price) : null;

  if (!rate || !Number.isFinite(rate) || rate <= 0) {
    return { priceUsd: null, priceByn, currency: iso };
  }

  const usd = Math.round(price * rate);
  return {
    priceUsd: usd > 0 ? asUsdDollars(usd) : null,
    priceByn,
    currency: iso,
  };
}

/**
 * Per-ad lenient parser for Realt.by GraphQL `searchObjects` results.
 */
export function parseRealtAd(
  rawObject: unknown,
  lookups: RealtBootstrapLookups,
  payloadHash: string,
): ParseAdResult {
  const parsed = RealtRawObjectSchema.safeParse(rawObject);
  if (!parsed.success) {
    return { ok: false, reason: `schema: ${parsed.error.issues[0]?.message ?? "invalid"}` };
  }

  const obj = parsed.data;
  const adId = `realt:${obj.code}`;

  const rooms = parseRooms(obj.rooms);
  if (rooms === null) {
    return { ok: false, ad_id: adId, reason: "missing or invalid rooms" };
  }

  const areaTotal = obj.areaTotal ?? null;
  if (areaTotal === null || !Number.isFinite(areaTotal) || areaTotal <= 0 || areaTotal > 1000) {
    return { ok: false, ad_id: adId, reason: "missing or invalid areaTotal" };
  }

  const { priceUsd, priceByn, currency } = convertRealtPriceToUsd(
    obj.price,
    obj.priceCurrency,
    lookups.fx_to_usd,
  );

  const geo = parseKufarCoordinates(obj.location);
  const metro = geo ? nearestMetro(geo) : null;
  const distanceToCenterKm = geo
    ? Number(haversineKm(geo.lat, geo.lon, MINSK_CENTER.lat, MINSK_CENTER.lon).toFixed(2))
    : null;

  const currentYear = new Date().getUTCFullYear();
  const yearBuilt =
    obj.buildingYear !== null &&
    obj.buildingYear !== undefined &&
    obj.buildingYear >= 1850 &&
    obj.buildingYear <= 2035
      ? obj.buildingYear
      : null;

  const houseTypeLabel =
    lookupEnum(lookups.enums.wallsMaterial, obj.wallMaterial) ??
    lookupEnum(lookups.enums.houseType, obj.houseType);
  const flatRepair = lookupEnum(lookups.enums.repairState, obj.repairState);
  const balcony = lookupEnum(lookups.enums.balconyType, obj.balconyType);
  const objectTypeLabel = lookupEnum(lookups.enums.objectType, obj.objectType);

  const isNewBuild =
    (yearBuilt !== null && yearBuilt >= currentYear) ||
    (obj.availableYear !== null && obj.availableYear !== undefined && obj.availableYear >= currentYear) ||
    (objectTypeLabel !== null && /новострой/i.test(objectTypeLabel));

  const address = obj.address?.trim() || null;
  const subject =
    obj.headline?.trim() ||
    obj.title?.trim() ||
    (address ? `${address}, ${rooms}-комн.` : `Квартира ${rooms}-комн. #${obj.code}`);
  const bodyShort = stripHtml(obj.description);

  const imagePaths = (obj.images ?? [])
    .map((u) => u.trim())
    .filter((u) => u.length > 0)
    .slice(0, 10);

  const sellerName = obj.agencyName?.trim() || obj.companyName?.trim() || obj.contactName?.trim() || null;
  const companyAd = Boolean(obj.agencyUuid || obj.agencyName || obj.companyName);

  const businessApartment = isBusinessApartment({
    address,
    apartment_complex: null,
    subject,
    body_short: bodyShort,
  });

  return {
    ok: true,
    listing: {
      ad_id: adId,
      source: "realt",
      ad_link: `https://realt.by/sale-flats/object/${obj.code}/`,
      list_time: obj.createdAt ?? obj.updatedAt ?? lookups.fetched_at,
      price_usd: priceUsd,
      price_byn: priceByn,
      currency,
      rooms,
      area_total: Number(areaTotal.toFixed(2)),
      area_snb: null,
      area_living:
        obj.areaLiving !== null && obj.areaLiving !== undefined && obj.areaLiving > 0
          ? Number(obj.areaLiving.toFixed(2))
          : null,
      area_kitchen:
        obj.areaKitchen !== null && obj.areaKitchen !== undefined && obj.areaKitchen > 0
          ? Number(obj.areaKitchen.toFixed(2))
          : null,
      floor: obj.storey !== null && obj.storey !== undefined ? Math.trunc(obj.storey) : null,
      total_floors: obj.storeys !== null && obj.storeys !== undefined ? Math.trunc(obj.storeys) : null,
      year_built: yearBuilt !== null ? Math.trunc(yearBuilt) : null,
      is_new_build: isNewBuild,
      is_business_apartment: businessApartment,
      house_type: houseTypeLabel,
      flat_repair: flatRepair,
      ceiling_height: null,
      balcony,
      bathroom: null,
      district: resolveMinskDistrict(obj.townDistrictUuid, obj.stateDistrictName),
      microdistrict: null,
      apartment_complex: null,
      distance_to_center_km: distanceToCenterKm,
      address,
      yandex_building_key: null,
      geo,
      metro_station: metro?.station ?? obj.metroStationName?.trim() ?? null,
      metro_walk_min:
        metro?.walkMinutes ??
        (obj.metroTime !== null && obj.metroTime !== undefined ? Math.round(obj.metroTime) : null),
      subject,
      body_short: bodyShort,
      image_paths: imagePaths,
      cover_image_path: imagePaths[0] ?? null,
      company_ad: companyAd,
      account_id: obj.agencyUuid ?? obj.userUuid ?? null,
      seller_name: sellerName,
      trademark: obj.agencyName?.trim() ?? null,
      vat_number: null,
      payload_hash: payloadHash,
    },
  };
}

const RawRealtHistoryEntrySchema = z
  .object({
    priceRates: z.record(z.union([z.number(), z.string(), z.null()])).nullable().optional(),
    priceCurrency: z.number().nullable().optional(),
    updatedAt: z.string().min(1),
    status: z.number().int().optional(),
  })
  .passthrough();

export interface RealtPriceHistoryPoint {
  readonly updatedAt: string;
  readonly priceUsd: number;
  readonly status: number;
}

export interface RealtPriceHistoryExtraction {
  readonly forbidPriceHistory: boolean;
  readonly points: readonly RealtPriceHistoryPoint[];
}

function normalizeIsoTimestamp(raw: string): string | null {
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}

export function extractRealtPriceHistoryFromHtml(html: string): RealtPriceHistoryExtraction {
  const match = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!match?.[1]) {
    return { forbidPriceHistory: false, points: [] };
  }

  let nextData: unknown;
  try {
    nextData = JSON.parse(match[1]);
  } catch {
    return { forbidPriceHistory: false, points: [] };
  }

  const obj = (nextData as {
    props?: {
      pageProps?: {
        object?: {
          accessConfig?: { forbidPriceHistory?: unknown };
          normalizedPriceHistory?: unknown;
        };
      };
    };
  })?.props?.pageProps?.object;

  if (!obj) {
    return { forbidPriceHistory: false, points: [] };
  }

  const forbidPriceHistory = obj.accessConfig?.forbidPriceHistory === true;
  if (forbidPriceHistory || !Array.isArray(obj.normalizedPriceHistory)) {
    return { forbidPriceHistory, points: [] };
  }

  const points: RealtPriceHistoryPoint[] = [];
  for (const raw of obj.normalizedPriceHistory) {
    const parsed = RawRealtHistoryEntrySchema.safeParse(raw);
    if (!parsed.success) continue;
    const usdRaw = parsed.data.priceRates?.["840"];
    const usdNum = typeof usdRaw === "number" ? usdRaw : typeof usdRaw === "string" ? Number(usdRaw) : NaN;
    if (!Number.isFinite(usdNum) || usdNum <= 0) continue;
    const iso = normalizeIsoTimestamp(parsed.data.updatedAt);
    if (!iso) continue;
    points.push({
      updatedAt: iso,
      priceUsd: Math.round(usdNum),
      status: parsed.data.status ?? 0,
    });
  }

  points.sort((a, b) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt));
  return { forbidPriceHistory, points };
}

export interface RealtBackfillPlan {
  readonly firstPriceUsd: number | null;
  readonly firstSeenAt: string | null;
  readonly events: readonly IngestPriceEvent[];
}

export function buildRealtBackfillHistory(input: {
  readonly adId: string;
  readonly clusterId: string;
  readonly currentPriceUsd: number | null;
  readonly areaTotalM2: number | null;
  readonly history: RealtPriceHistoryExtraction;
}): RealtBackfillPlan {
  const { adId, clusterId, currentPriceUsd, areaTotalM2, history } = input;
  if (history.forbidPriceHistory || history.points.length === 0) {
    return { firstPriceUsd: null, firstSeenAt: null, events: [] };
  }

  const oldest = history.points[0]!;
  const firstSeenAt = oldest.updatedAt;
  const firstPriceMistake =
    currentPriceUsd !== null &&
    isLikelyPricingMistake(oldest.priceUsd, currentPriceUsd, areaTotalM2);
  const firstPriceUsd = firstPriceMistake ? null : oldest.priceUsd;

  if (history.points.length < 2) {
    return { firstPriceUsd, firstSeenAt, events: [] };
  }

  const events: IngestPriceEvent[] = [];
  let anchorFirstUsd = firstPriceUsd ?? oldest.priceUsd;

  for (let i = 1; i < history.points.length; i++) {
    const prev = history.points[i - 1]!;
    const curr = history.points[i]!;
    if (isLikelyPricingMistake(prev.priceUsd, curr.priceUsd, areaTotalM2)) {
      anchorFirstUsd = curr.priceUsd;
      continue;
    }
    const evalRes = evaluatePriceChange(
      asUsdDollars(prev.priceUsd),
      asUsdDollars(curr.priceUsd),
      asUsdDollars(anchorFirstUsd),
    );
    if (!evalRes.shouldRecord) continue;

    events.push({
      ad_id: adId,
      cluster_id: clusterId,
      observed_at: curr.updatedAt,
      prev_price_usd: prev.priceUsd,
      new_price_usd: curr.priceUsd,
      delta_usd: evalRes.deltaUsd,
      delta_pct: evalRes.deltaPct,
      is_alert_worthy: false,
      is_backfill: true,
    });
  }

  return { firstPriceUsd, firstSeenAt, events };
}
