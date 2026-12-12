import type { GeocodeKind, GeocodeResponse, GeocodeSuggestion } from "@metr-by/shared";

const NOMINATIM_BASE_URL = "https://nominatim.openstreetmap.org/search";
const MINSK_BBOX = {
  minLon: 27.38,
  minLat: 53.81,
  maxLon: 27.77,
  maxLat: 53.99,
} as const;

const GEOCODE_CACHE_CONTROL = "public, max-age=86400";
const MAX_SUGGESTIONS = 6;

const ALLOWED_CATEGORIES = new Set([
  "highway",
  "building",
  "place",
  "landuse",
  "boundary",
  "railway",
  "public_transport",
]);

const EXCLUDED_TYPES = new Set([
  "bus_stop",
  "platform",
  "stop_position",
  "crossing",
  "traffic_signals",
  "street_lamp",
  "turning_circle",
  "milestone",
  "speed_camera",
  "give_way",
  "stop",
  "elevator",
]);

interface NominatimItem {
  readonly place_id?: number;
  readonly osm_type?: string;
  readonly osm_id?: number;
  readonly lat?: string;
  readonly lon?: string;
  readonly boundingbox?: readonly [string, string, string, string];
  readonly category?: string;
  readonly type?: string;
  readonly name?: string;
  readonly display_name?: string;
  readonly address?: {
    readonly house_number?: string;
    readonly road?: string;
    readonly suburb?: string;
    readonly neighbourhood?: string;
    readonly city_district?: string;
    readonly city?: string;
    readonly country_code?: string;
  };
}

function inMinskBbox(lat: number, lon: number): boolean {
  return (
    lat >= MINSK_BBOX.minLat &&
    lat <= MINSK_BBOX.maxLat &&
    lon >= MINSK_BBOX.minLon &&
    lon <= MINSK_BBOX.maxLon
  );
}

function classifyKind(item: NominatimItem): GeocodeKind {
  if (item.address?.house_number) return "house";
  if (item.category === "highway") return "street";
  return "place";
}

function formatSuggestion(item: NominatimItem, index: number): GeocodeSuggestion | null {
  const lat = Number(item.lat);
  const lon = Number(item.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || !inMinskBbox(lat, lon)) {
    return null;
  }

  const addr = item.address;
  if (addr?.country_code && addr.country_code.toLowerCase() !== "by") {
    return null;
  }
  if (item.category && !ALLOWED_CATEGORIES.has(item.category) && !addr?.house_number) {
    return null;
  }
  if (item.type && EXCLUDED_TYPES.has(item.type)) {
    return null;
  }

  let label = "";
  if (addr?.road && addr.house_number) {
    label = `${addr.road}, ${addr.house_number}`;
  } else if (item.name && addr?.house_number) {
    label = `${item.name}, ${addr.house_number}`;
  } else if (item.name) {
    label = item.name;
  } else if (addr?.road) {
    label = addr.road;
  } else if (item.display_name) {
    label = item.display_name.split(",")[0]?.trim() ?? "";
  }
  if (!label) return null;

  const subParts: string[] = [];
  if (addr?.suburb && addr.suburb !== label) subParts.push(addr.suburb);
  else if (addr?.neighbourhood && addr.neighbourhood !== label) subParts.push(addr.neighbourhood);
  if (addr?.city_district && addr.city_district !== label && !subParts.includes(addr.city_district)) {
    subParts.push(addr.city_district);
  }
  if (subParts.length === 0) subParts.push("Минск");

  const id =
    item.osm_type && item.osm_id != null
      ? `${item.osm_type}:${item.osm_id}`
      : `geo:${lat.toFixed(5)}:${lon.toFixed(5)}:${index}`;

  const kind = classifyKind(item);
  let bbox: [number, number, number, number] | undefined;
  if (kind !== "house" && item.boundingbox && item.boundingbox.length === 4) {
    const minLat = Number(item.boundingbox[0]);
    const maxLat = Number(item.boundingbox[1]);
    const minLon = Number(item.boundingbox[2]);
    const maxLon = Number(item.boundingbox[3]);
    if (
      Number.isFinite(minLat) &&
      Number.isFinite(maxLat) &&
      Number.isFinite(minLon) &&
      Number.isFinite(maxLon)
    ) {
      bbox = [
        Number(minLat.toFixed(6)),
        Number(maxLat.toFixed(6)),
        Number(minLon.toFixed(6)),
        Number(maxLon.toFixed(6)),
      ];
    }
  }

  return {
    id,
    label,
    sublabel: subParts.join(", "),
    lat: Number(lat.toFixed(6)),
    lon: Number(lon.toFixed(6)),
    kind,
    ...(bbox ? { bbox } : {}),
  };
}

function geocodeJson(body: GeocodeResponse, cacheControl?: string): Response {
  const headers: Record<string, string> = {
    "Content-Type": "application/json; charset=utf-8",
  };
  if (cacheControl) {
    headers["Cache-Control"] = cacheControl;
  }
  return new Response(JSON.stringify(body), { status: 200, headers });
}

export async function handleGeocode(
  rawQuery: string,
  fetcher: typeof fetch = fetch,
): Promise<Response> {
  const query = rawQuery.trim();
  if (query.length < 3 || query.length > 120) {
    return geocodeJson({ suggestions: [] }, GEOCODE_CACHE_CONTROL);
  }

  const scopedQuery = /минск|minsk/i.test(query) ? query : `${query}, Минск`;
  const params = new URLSearchParams({
    q: scopedQuery,
    format: "jsonv2",
    addressdetails: "1",
    "accept-language": "ru",
    countrycodes: "by",
    viewbox: `${MINSK_BBOX.minLon},${MINSK_BBOX.maxLat},${MINSK_BBOX.maxLon},${MINSK_BBOX.minLat}`,
    bounded: "1",
    limit: "10",
  });

  const edgeCache =
    fetcher === fetch && typeof caches !== "undefined" && "default" in caches
      ? (caches as unknown as { default: Cache }).default
      : null;
  const cacheKey = new Request(
    `https://metr-by.internal/api/geocode?v=4&q=${encodeURIComponent(scopedQuery.toLowerCase())}`,
  );

  if (edgeCache) {
    try {
      const hit = await edgeCache.match(cacheKey);
      if (hit) return hit;
    } catch {
      // Ignore cache read failures
    }
  }

  try {
    const res = await fetcher(`${NOMINATIM_BASE_URL}?${params.toString()}`, {
      signal: typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(15000) : undefined,
      headers: {
        Accept: "application/json",
        "User-Agent": "metr-by/0.1",
      },
    });
    if (!res.ok) {
      return geocodeJson({ suggestions: [], degraded: true });
    }

    const payload = (await res.json()) as NominatimItem[];
    const byKey = new Map<string, GeocodeSuggestion>();
    const order: string[] = [];

    for (const [idx, item] of (Array.isArray(payload) ? payload : []).entries()) {
      const suggestion = formatSuggestion(item, idx);
      if (!suggestion) continue;
      // Merge multi-segment streets by street label alone so one street isn't split across suburbs
      const dedupKey =
        suggestion.kind === "street"
          ? `street|${suggestion.label.toLowerCase()}`
          : `${suggestion.label.toLowerCase()}|${suggestion.sublabel.toLowerCase()}`;
      const existing = byKey.get(dedupKey);
      if (existing) {
        if (existing.kind !== "house") {
          const [eMinLat, eMaxLat, eMinLon, eMaxLon] = existing.bbox ?? [
            existing.lat,
            existing.lat,
            existing.lon,
            existing.lon,
          ];
          const [sMinLat, sMaxLat, sMinLon, sMaxLon] = suggestion.bbox ?? [
            suggestion.lat,
            suggestion.lat,
            suggestion.lon,
            suggestion.lon,
          ];
          const mergedBbox: [number, number, number, number] = [
            Number(Math.min(eMinLat, sMinLat).toFixed(6)),
            Number(Math.max(eMaxLat, sMaxLat).toFixed(6)),
            Number(Math.min(eMinLon, sMinLon).toFixed(6)),
            Number(Math.max(eMaxLon, sMaxLon).toFixed(6)),
          ];
          byKey.set(dedupKey, {
            ...existing,
            lat: Number(((mergedBbox[0] + mergedBbox[1]) / 2).toFixed(6)),
            lon: Number(((mergedBbox[2] + mergedBbox[3]) / 2).toFixed(6)),
            bbox: mergedBbox,
          });
        }
        continue;
      }
      if (order.length >= MAX_SUGGESTIONS) continue;
      byKey.set(dedupKey, suggestion);
      order.push(dedupKey);
    }

    const suggestions = order.map((k) => byKey.get(k)!);

    const response = geocodeJson(
      { suggestions },
      suggestions.length > 0 ? GEOCODE_CACHE_CONTROL : "no-store",
    );
    if (edgeCache && suggestions.length > 0) {
      try {
        await edgeCache.put(cacheKey, response.clone());
      } catch {
        // Ignore cache write failures
      }
    }
    return response;
  } catch {
    return geocodeJson({ suggestions: [], degraded: true });
  }
}
