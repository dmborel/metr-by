import { z } from "zod";
import { haversineMeters } from "./metro.js";

export const DEFAULT_WATCHLIST_RADIUS_M = 75;
export const DEFAULT_AREA_WATCHLIST_RADIUS_M = 350;
export const MIN_WATCHLIST_RADIUS_M = 10;
export const MAX_WATCHLIST_RADIUS_M = 500;

export interface NormalizedMinskAddress {
  readonly street_norm: string;
  readonly house_norm: string | null;
}

export const WatchlistItemSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1).max(200),
  street_norm: z.string(),
  house_norm: z.string().nullable(),
  yandex_building_key: z.string().nullable(),
  lat: z.number().finite().nullable(),
  lon: z.number().finite().nullable(),
  radius_m: z.number().int().min(MIN_WATCHLIST_RADIUS_M).max(MAX_WATCHLIST_RADIUS_M),
  created_at: z.string().min(1),
});

export type WatchlistItem = z.infer<typeof WatchlistItemSchema>;

export const CreateWatchlistRequestSchema = z.object({
  label: z.string().trim().min(1).max(200),
  yandex_building_key: z.string().trim().min(1).nullable().optional(),
  lat: z.number().finite().min(53.7).max(54.1).nullable().optional(),
  lon: z.number().finite().min(27.2).max(27.9).nullable().optional(),
  radius_m: z
    .number()
    .int()
    .min(MIN_WATCHLIST_RADIUS_M)
    .max(MAX_WATCHLIST_RADIUS_M)
    .optional(),
});

export type CreateWatchlistRequest = z.infer<typeof CreateWatchlistRequestSchema>;

export const WatchlistListResponseSchema = z.object({
  items: z.array(WatchlistItemSchema),
});

export type WatchlistListResponse = z.infer<typeof WatchlistListResponseSchema>;

export const CreateWatchlistResponseSchema = z.object({
  item: WatchlistItemSchema,
  created: z.boolean(),
});

export type CreateWatchlistResponse = z.infer<typeof CreateWatchlistResponseSchema>;

export const DeleteWatchlistResponseSchema = z.object({
  deleted: z.boolean(),
  id: z.string(),
});

export type DeleteWatchlistResponse = z.infer<typeof DeleteWatchlistResponseSchema>;

export interface WatchlistMatchCandidate {
  readonly address: string | null;
  readonly apartment_complex?: string | null;
  readonly yandex_building_key: string | null;
  readonly lat: number | null;
  readonly lon: number | null;
}

const NOISE_SEGMENT_RE =
  /^(?:\d{6}|беларусь|республика\s+беларусь|минская\s+обл(?:асть)?|г\.?\s*минск|город\s+минск|минск|.+?\s+(?:район|р-н))$/i;

const STREET_TYPE_TOKENS = new Set([
  "ул",
  "улица",
  "пр",
  "пр-т",
  "прт",
  "просп",
  "проспект",
  "пер",
  "переул",
  "переулок",
  "б-р",
  "бр",
  "бул",
  "бульвар",
  "пл",
  "площ",
  "площадь",
  "наб",
  "набережная",
  "тракт",
  "тр-т",
  "шос",
  "шоссе",
  "ш",
  "проезд",
  "пр-д",
  "туп",
  "тупик",
  "аллея",
  "ал",
  "д",
  "дом",
  "г",
  "город",
  "минск",
]);

const STANDALONE_HOUSE_RE =
  /^(?:(?:д\.?|дом)\s*)?(\d+(?:\s*[а-яa-z])?(?:(?:\s*\/\s*\d+[а-яa-z]?)(?:\s*(?:к\.?|корп\.?|корпус|стр\.?|строение)\s*\d+[а-яa-z]?)?|\s*(?:к\.?|корп\.?|корпус|стр\.?|строение)\s*\d+[а-яa-z]?|\s+\d+[а-яa-z]?)?)$/i;

const TRAILING_HOUSE_RE =
  /^(.*?)\s+(?:(?:д\.?|дом)\s+)?(\d+(?:\s*[а-яa-z](?![а-яa-z]))?(?:(?:\s*\/\s*\d+[а-яa-z]?)(?:\s*(?:к\.?|корп\.?|корпус|стр\.?|строение)\s*\d+[а-яa-z]?)?|\s*(?:к\.?|корп\.?|корпус|стр\.?|строение)\s*\d+[а-яa-z]?|\s+\d+[а-яa-z]?)?)$/i;

function normalizeHouseToken(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/^(?:д\.?|дом)\s*/i, "")
    .replace(/\s*(?:корпус|корп\.?|к\.?)\s*/g, "к")
    .replace(/\s*(?:строение|стр\.?)\s*/g, "с")
    .replace(/\s*\/\s*/g, "/")
    .replace(/^(\d+[а-яa-z]?)\s+(\d+[а-яa-z]?)$/, "$1к$2")
    .replace(/\s+/g, "")
    .trim();
}

function normalizeStreetTokens(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[«»"'()]/g, " ")
    .replace(/[.,;]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return "";

  const tokens = cleaned
    .split(" ")
    .map((t) => t.replace(/^\.+|\.+$/g, ""))
    .filter((t) => t.length > 0 && !STREET_TYPE_TOKENS.has(t));

  return tokens.join(" ").trim();
}

/**
 * Normalizes Minsk addresses across Kufar and Realt.by formats into a canonical
 * `(street_norm, house_norm)` pair.
 */
export function normalizeMinskAddress(address: string | null | undefined): NormalizedMinskAddress {
  if (!address) {
    return { street_norm: "", house_norm: null };
  }

  const base = address
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[«»"']/g, " ")
    .trim();

  if (!base) {
    return { street_norm: "", house_norm: null };
  }

  const rawSegments = base
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const segments = rawSegments.filter((seg) => {
    const plain = seg.replace(/\.+$/g, "").replace(/\s+/g, " ").trim();
    return !NOISE_SEGMENT_RE.test(plain);
  });

  if (segments.length === 0) {
    return { street_norm: "", house_norm: null };
  }

  let houseNorm: string | null = null;
  const streetParts: string[] = [];

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]!.replace(/\s+/g, " ").trim();
    const houseOnly = STANDALONE_HOUSE_RE.exec(seg);
    if (houseOnly && houseNorm === null) {
      houseNorm = normalizeHouseToken(houseOnly[1]!);
      continue;
    }

    // Handle trailing corps segment like "к. 1" or "корп 2" after a house segment
    const corpsOnly = /^(?:к\.?|корп\.?|корпус)\s*(\d+[а-яa-z]?)$/i.exec(seg);
    if (corpsOnly && houseNorm !== null && !houseNorm.includes("к")) {
      houseNorm = `${houseNorm}к${corpsOnly[1]!.toLowerCase()}`;
      continue;
    }

    streetParts.push(seg);
  }

  // If no separate house segment was found, check for a trailing house number on the street text
  if (houseNorm === null && streetParts.length > 0) {
    const lastIdx = streetParts.length - 1;
    const lastSeg = streetParts[lastIdx]!;
    const trailing = TRAILING_HOUSE_RE.exec(lastSeg);
    if (trailing && trailing[1]!.trim().length > 0) {
      const candidateStreet = normalizeStreetTokens(trailing[1]!);
      if (candidateStreet.length > 0) {
        streetParts[lastIdx] = trailing[1]!;
        houseNorm = normalizeHouseToken(trailing[2]!);
      }
    }
  }

  const streetNorm = normalizeStreetTokens(streetParts.join(" "));
  return {
    street_norm: streetNorm,
    house_norm: houseNorm || null,
  };
}

const COMPLEX_NOISE_TOKENS = new Set([
  "жк",
  "жилой",
  "комплекс",
  "квартал",
  "микрорайон",
  "мкр",
  "м-н",
]);

function normalizeComplexName(raw: string | null | undefined): string {
  if (!raw) return "";
  const cleaned = raw
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[«»"'()]/g, " ")
    .replace(/[.,;]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  return cleaned
    .split(" ")
    .filter((t) => t.length > 0 && !COMPLEX_NOISE_TOKENS.has(t))
    .join(" ")
    .trim();
}

/**
 * Matches a listing against a watched address using 3 ordered tiers:
 * 1. Exact `yandex_building_key` match (when both present)
 * 2. Normalized Minsk street + house/corps match (or street / apartment_complex match when `watch.house_norm === null`)
 * 3. Geo proximity fallback within `watch.radius_m` meters (default 75 m for buildings, 350 m for areas/complexes)
 */
export function matchesWatchedAddress(
  listing: WatchlistMatchCandidate,
  watch: Pick<
    WatchlistItem,
    "street_norm" | "house_norm" | "yandex_building_key" | "lat" | "lon" | "radius_m"
  >,
  preNormalized?: NormalizedMinskAddress,
): boolean {
  // Tier 1: exact yandex_building_key
  if (
    watch.yandex_building_key &&
    listing.yandex_building_key &&
    watch.yandex_building_key.trim().toLowerCase() ===
      listing.yandex_building_key.trim().toLowerCase()
  ) {
    return true;
  }

  // Tier 2a: residential complex (ЖК) match when watching a complex/area (house_norm === null)
  if (watch.house_norm === null && watch.street_norm) {
    const watchComplex = normalizeComplexName(watch.street_norm);
    if (watchComplex) {
      if (listing.apartment_complex && normalizeComplexName(listing.apartment_complex) === watchComplex) {
        return true;
      }
      if (listing.address) {
        const firstSeg = listing.address.split(",")[0];
        if (firstSeg && normalizeComplexName(firstSeg) === watchComplex) {
          return true;
        }
      }
    }
  }

  // Tier 2b: normalized street + house/corps (or street-only if watch.house_norm is null)
  if (watch.street_norm && (preNormalized || listing.address)) {
    const norm = preNormalized ?? normalizeMinskAddress(listing.address);
    if (norm.street_norm && norm.street_norm === watch.street_norm) {
      if (watch.house_norm === null) {
        return true;
      }
      if (norm.house_norm !== null && norm.house_norm === watch.house_norm) {
        return true;
      }
      // Same street, explicit different house numbers -> do NOT fall back to geo proximity
      if (norm.house_norm !== null && norm.house_norm !== watch.house_norm) {
        return false;
      }
    }
  }

  // Tier 3: geo proximity fallback
  if (
    watch.lat !== null &&
    watch.lon !== null &&
    listing.lat !== null &&
    listing.lon !== null
  ) {
    const radius = watch.radius_m > 0 ? watch.radius_m : DEFAULT_WATCHLIST_RADIUS_M;
    const dist = haversineMeters(
      { lat: watch.lat, lon: watch.lon },
      { lat: listing.lat, lon: listing.lon },
    );
    if (dist <= radius) {
      return true;
    }
  }

  return false;
}
