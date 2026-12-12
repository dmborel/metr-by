import { z } from "zod";
import { isBusinessApartment } from "./business-apartments.js";
import { nearestMetro } from "./metro.js";
import { asUsdDollars, type GeoPoint, type NormalizedListing, type RoomCount } from "./types.js";

const KufarParamSchema = z
  .object({
    p: z.string(),
    v: z.unknown(),
    vl: z.unknown().optional(),
  })
  .passthrough();

const KufarImageSchema = z
  .object({
    id: z.string().optional(),
    path: z.string().min(1),
  })
  .passthrough();

export const KufarRawAdSchema = z
  .object({
    ad_id: z.union([z.number(), z.string()]).transform((v) => String(v)),
    ad_link: z.string().optional().default(""),
    list_time: z.string().optional().default(""),
    price_usd: z.union([z.string(), z.number(), z.null()]).optional(),
    price_byn: z.union([z.string(), z.number(), z.null()]).optional(),
    currency: z.string().nullable().optional(),
    subject: z.string().optional().default(""),
    body_short: z.string().nullable().optional(),
    company_ad: z.boolean().optional().default(false),
    account_id: z.union([z.string(), z.number(), z.null()]).optional(),
    ad_parameters: z.array(KufarParamSchema).optional().default([]),
    account_parameters: z.array(KufarParamSchema).optional().default([]),
    images: z.array(KufarImageSchema).optional().default([]),
  })
  .passthrough();

export type KufarRawAd = z.infer<typeof KufarRawAdSchema>;

export const KufarPageSchema = z
  .object({
    ads: z.array(z.unknown()).default([]),
    total: z.number().optional(),
    pagination: z
      .object({
        pages: z
          .array(
            z
              .object({
                label: z.string(),
                num: z.number().nullable().optional(),
                token: z.string().nullable().optional(),
              })
              .passthrough(),
          )
          .optional()
          .default([]),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

function paramMap(
  params: readonly z.infer<typeof KufarParamSchema>[],
): Map<string, z.infer<typeof KufarParamSchema>> {
  const map = new Map<string, z.infer<typeof KufarParamSchema>>();
  for (const item of params) {
    map.set(item.p, item);
  }
  return map;
}

function firstInt(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    return Number.isFinite(n) ? Math.trunc(n) : null;
  }
  if (Array.isArray(value) && value.length > 0) {
    return firstInt(value[0]);
  }
  return null;
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value.replace(",", "."));
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function toNonEmptyString(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (Array.isArray(value)) {
    const joined = value
      .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
      .join(", ");
    return joined.length > 0 ? joined : null;
  }
  return null;
}

/**
 * Kufar price_usd is integer cents (x100) as a string or number.
 * 0 ("Договорная") -> null.
 */
export function parseKufarPriceUsd(raw: string | number | null | undefined) {
  if (raw === null || raw === undefined) return null;
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  const dollars = Math.round(n / 100);
  return dollars > 0 ? asUsdDollars(dollars) : null;
}

export function parseKufarPriceByn(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  const byn = Math.round(n / 100);
  return byn > 0 ? byn : null;
}

/**
 * Kufar ad_parameters.coordinates is GeoJSON [lon, lat].
 * Returns null if outside reasonable Minsk bounds.
 */
export function parseKufarCoordinates(raw: unknown): GeoPoint | null {
  if (!Array.isArray(raw) || raw.length < 2) return null;
  const lon = toFiniteNumber(raw[0]);
  const lat = toFiniteNumber(raw[1]);
  if (lon === null || lat === null) return null;
  if (lat < 53.5 || lat > 54.3 || lon < 27.0 || lon > 28.2) return null;
  return { lat, lon };
}

/**
 * Extracts normalized building key from Kufar address_tags_yandex (e.g. "~street-...~house-...").
 */
export function extractYandexBuildingKey(raw: unknown): string | null {
  const str = toNonEmptyString(raw);
  if (!str) return null;
  const streetMatch = str.match(/~street-[^~,\s]+/);
  const houseMatch = str.match(/~house-[^~,\s]+/);
  if (streetMatch && houseMatch) {
    return `${streetMatch[0]}${houseMatch[0]}`.toLowerCase();
  }
  return null;
}

export function parseRooms(raw: unknown): RoomCount | null {
  const n = firstInt(raw);
  if (n === null || n < 1) return null;
  if (n >= 5) return 5;
  return n as RoomCount;
}

export type ParseAdResult =
  | { readonly ok: true; readonly listing: NormalizedListing }
  | { readonly ok: false; readonly reason: string; readonly ad_id?: string };

/**
 * Per-ad lenient parser: validates one raw Kufar ad without ever crashing a 200-ad page.
 */
export function parseKufarAd(rawAd: unknown, payloadHash: string): ParseAdResult {
  const parsed = KufarRawAdSchema.safeParse(rawAd);
  if (!parsed.success) {
    return { ok: false, reason: `schema: ${parsed.error.issues[0]?.message ?? "invalid"}` };
  }

  const ad = parsed.data;
  const adParams = paramMap(ad.ad_parameters);
  const accParams = paramMap(ad.account_parameters);

  const rooms = parseRooms(adParams.get("rooms")?.v);
  if (rooms === null) {
    return { ok: false, ad_id: ad.ad_id, reason: "missing or invalid rooms" };
  }

  const areaTotal = toFiniteNumber(adParams.get("size")?.v);
  if (areaTotal === null || areaTotal <= 0 || areaTotal > 1000) {
    return { ok: false, ad_id: ad.ad_id, reason: "missing or invalid size" };
  }

  const floor = firstInt(adParams.get("floor")?.v);
  const totalFloors = firstInt(adParams.get("re_number_floors")?.v);
  const yearBuilt = firstInt(adParams.get("year_built")?.v);
  const areaSnb = toFiniteNumber(adParams.get("size_snb")?.v);
  const areaLiving = toFiniteNumber(adParams.get("size_living_space")?.v);
  const areaKitchen = toFiniteNumber(adParams.get("size_kitchen")?.v);
  const distanceToCenterKm = toFiniteNumber(adParams.get("distance_to_center_km")?.v);

  const conditionVal = String(adParams.get("condition")?.v ?? "");
  const flatNewBuilding = adParams.get("flat_new_building")?.v === true;
  const isNewBuild = conditionVal === "2" || flatNewBuilding;

  const houseType = toNonEmptyString(adParams.get("house_type")?.vl);
  const flatRepair = toNonEmptyString(adParams.get("flat_repair")?.vl);
  const ceilingHeight = toNonEmptyString(adParams.get("flat_ceiling_height")?.vl);
  const balcony = toNonEmptyString(adParams.get("balcony")?.vl);
  const bathroom = toNonEmptyString(adParams.get("bathroom")?.vl);
  const microdistrict = toNonEmptyString(adParams.get("re_district")?.vl);
  const apartmentComplex = toNonEmptyString(adParams.get("new_buildings_apartment_complex")?.vl);
  const trademark = toNonEmptyString(adParams.get("trademark")?.v);

  const geo = parseKufarCoordinates(adParams.get("coordinates")?.v);
  const metro = geo ? nearestMetro(geo) : null;

  const yandexKey = extractYandexBuildingKey(adParams.get("address_tags_yandex")?.v);
  const address =
    toNonEmptyString(accParams.get("address")?.v) ??
    toNonEmptyString(adParams.get("address")?.v);

  const district =
    toNonEmptyString(adParams.get("area")?.vl) ??
    toNonEmptyString(adParams.get("district")?.vl) ??
    null;

  const imagePaths = ad.images
    .map((img) => img.path.trim())
    .filter((p) => p.length > 0)
    .slice(0, 10);

  const vatNumber = toNonEmptyString(accParams.get("vat_number")?.v);
  const sellerName = toNonEmptyString(accParams.get("name")?.v);
  const currency = toNonEmptyString(ad.currency);

  const subject = ad.subject.trim();
  const bodyShort = ad.body_short ? ad.body_short.trim() : null;
  const businessApartment = isBusinessApartment({
    address,
    apartment_complex: apartmentComplex,
    subject,
    body_short: bodyShort,
  });

  return {
    ok: true,
    listing: {
      ad_id: ad.ad_id,
      source: "kufar",
      ad_link: ad.ad_link || `https://re.kufar.by/vi/${ad.ad_id}`,
      list_time: ad.list_time,
      price_usd: parseKufarPriceUsd(ad.price_usd),
      price_byn: parseKufarPriceByn(ad.price_byn),
      currency,
      rooms,
      area_total: Number(areaTotal.toFixed(2)),
      area_snb: areaSnb !== null && areaSnb > 0 ? Number(areaSnb.toFixed(2)) : null,
      area_living: areaLiving !== null && areaLiving > 0 ? Number(areaLiving.toFixed(2)) : null,
      area_kitchen: areaKitchen !== null && areaKitchen > 0 ? Number(areaKitchen.toFixed(2)) : null,
      floor,
      total_floors: totalFloors,
      year_built: yearBuilt !== null && yearBuilt >= 1850 && yearBuilt <= 2035 ? yearBuilt : null,
      is_new_build: isNewBuild,
      is_business_apartment: businessApartment,
      house_type: houseType,
      flat_repair: flatRepair,
      ceiling_height: ceilingHeight,
      balcony,
      bathroom,
      district,
      microdistrict,
      apartment_complex: apartmentComplex,
      distance_to_center_km:
        distanceToCenterKm !== null && distanceToCenterKm >= 0
          ? Number(distanceToCenterKm.toFixed(2))
          : null,
      address,
      yandex_building_key: yandexKey,
      geo,
      metro_station: metro?.station ?? null,
      metro_walk_min: metro?.walkMinutes ?? null,
      subject,
      body_short: bodyShort,
      image_paths: imagePaths,
      cover_image_path: imagePaths[0] ?? null,
      company_ad: ad.company_ad,
      account_id:
        ad.account_id !== null && ad.account_id !== undefined ? String(ad.account_id) : null,
      seller_name: sellerName,
      trademark,
      vat_number: vatNumber,
      payload_hash: payloadHash,
    },
  };
}
