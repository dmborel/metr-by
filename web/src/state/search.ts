import { haversineMeters, type GeocodeKind, type SnapshotRow } from "@metr-by/shared";

export interface GeoFilter {
  readonly label: string;
  readonly lat: number;
  readonly lon: number;
  readonly radiusMeters: number;
  readonly bbox?: readonly [number, number, number, number];
}

export interface ComplexSuggestion {
  readonly name: string;
  readonly count: number;
}

export interface BuildingSuggestion {
  readonly id: string;
  readonly label: string;
  readonly sublabel: string;
  readonly lat: number;
  readonly lon: number;
  readonly count: number;
}

export const RADIUS_OPTIONS = [100, 300, 500, 1000, 2000] as const;

export function defaultRadiusForKind(kind: GeocodeKind): number {
  if (kind === "house") return 100;
  if (kind === "street") return 500;
  return 1000;
}

export function formatRadiusLabel(meters: number): string {
  return meters >= 1000 ? `${meters / 1000} км` : `${meters} м`;
}

export function distanceToGeoFilterMeters(
  point: { readonly lat: number; readonly lon: number },
  target: {
    readonly lat: number;
    readonly lon: number;
    readonly bbox?: readonly [number, number, number, number];
  },
): number {
  if (target.bbox) {
    const [minLat, maxLat, minLon, maxLon] = target.bbox;
    const clampedLat = Math.max(minLat, Math.min(maxLat, point.lat));
    const clampedLon = Math.max(minLon, Math.min(maxLon, point.lon));
    return haversineMeters(point, { lat: clampedLat, lon: clampedLon });
  }
  return haversineMeters(point, { lat: target.lat, lon: target.lon });
}

export function countGeoMatches(
  rows: readonly SnapshotRow[],
  point: {
    readonly lat: number;
    readonly lon: number;
    readonly radiusMeters: number;
    readonly bbox?: readonly [number, number, number, number];
  },
): number {
  let count = 0;
  for (const r of rows) {
    if (r.lat == null || r.lon == null) continue;
    if (distanceToGeoFilterMeters({ lat: r.lat, lon: r.lon }, point) <= point.radiusMeters) {
      count++;
    }
  }
  return count;
}

/**
 * Extracts a Kufar ad_id from a Kufar URL (re.kufar.by/vi/<id>, m.kufar.by/.../<id>),
 * `#<id>`, or bare 8-11 digit ID. Returns null for regular address queries.
 */
export function parseKufarLinkOrId(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const realtIdMatch = /^#?realt:(\d{5,12})$/i.exec(trimmed);
  if (realtIdMatch) return `realt:${realtIdMatch[1]!}`;

  if (/realt\.by/i.test(trimmed)) {
    const objMatch = /\/object\/(\d{5,12})\b/.exec(trimmed);
    if (objMatch) return `realt:${objMatch[1]!}`;
  }

  const bareMatch = /^#?(\d{8,11})$/.exec(trimmed);
  if (bareMatch) return bareMatch[1]!;

  if (/kufar\.by/i.test(trimmed)) {
    const viMatch = /\/vi\/(\d{7,12})\b/.exec(trimmed);
    if (viMatch) return viMatch[1]!;
    const anyIdMatch = /(\d{8,12})/.exec(trimmed);
    if (anyIdMatch) return anyIdMatch[1]!;
  }

  return null;
}

const NOISE_TOKENS = new Set([
  "ул",
  "улица",
  "пр",
  "пр-т",
  "проспект",
  "пер",
  "переулок",
  "б-р",
  "бульвар",
  "г",
  "минск",
  "жк",
]);

export function normalizeSearchText(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[.,/#!$%^&*;:{}=_`~()«»"']/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function expandAliases(normalized: string): string {
  let out = normalized;
  if (out.includes("минск мир") || out.includes("минск-мир")) {
    out += " minsk world";
  }
  if (out.includes("minsk world")) {
    out += " минск мир минск-мир";
  }
  return out;
}

export function matchesTextQuery(row: SnapshotRow, rawQuery: string): boolean {
  const normalizedQuery = normalizeSearchText(rawQuery);
  if (!normalizedQuery) return true;

  const rawTokens = normalizedQuery.split(" ").filter(Boolean);
  const meaningful = rawTokens.filter((t) => !NOISE_TOKENS.has(t));
  const tokens = meaningful.length > 0 ? meaningful : rawTokens;

  const haystack = expandAliases(
    normalizeSearchText(
      [row.address, row.microdistrict, row.metro_station, row.apartment_complex, row.district]
        .filter(Boolean)
        .join(" "),
    ),
  );

  return tokens.every((t) => haystack.includes(t));
}

export function matchApartmentComplexes(
  rows: readonly SnapshotRow[],
  rawQuery: string,
  limit = 4,
): ComplexSuggestion[] {
  const normalizedQuery = normalizeSearchText(rawQuery);
  if (normalizedQuery.length < 2) return [];

  const rawTokens = normalizedQuery.split(" ").filter(Boolean);
  const meaningful = rawTokens.filter((t) => t !== "жк");
  const tokens = meaningful.length > 0 ? meaningful : rawTokens;

  const counts = new Map<string, number>();
  for (const r of rows) {
    if (r.apartment_complex) {
      counts.set(r.apartment_complex, (counts.get(r.apartment_complex) ?? 0) + 1);
    }
  }

  const matched: ComplexSuggestion[] = [];
  for (const [name, count] of counts.entries()) {
    const haystack = expandAliases(normalizeSearchText(name));
    if (tokens.every((t) => haystack.includes(t))) {
      matched.push({ name, count });
    }
  }

  return matched.sort((a, b) => b.count - a.count).slice(0, limit);
}

/**
 * Exact building fallback triggered ONLY when the query contains both a street word
 * and a house number (e.g. "савицкого 27", "некрасова 35к2") so newly built Minsk
 * houses not yet numbered in OSM still resolve accurately with exact coordinates.
 */
export function matchBuildingsWithHouseNumber(
  rows: readonly SnapshotRow[],
  rawQuery: string,
  limit = 3,
): BuildingSuggestion[] {
  const normalizedQuery = normalizeSearchText(rawQuery);
  if (!normalizedQuery) return [];

  const tokens = normalizedQuery
    .split(" ")
    .filter((t) => t.length > 0 && !NOISE_TOKENS.has(t));

  const streetTokens = tokens.filter((t) => !/\d/.test(t) && t.length >= 2);
  const houseTokens = tokens.filter((t) => /\d/.test(t));
  if (streetTokens.length === 0 || houseTokens.length === 0) {
    return [];
  }

  const groups = new Map<
    string,
    {
      label: string;
      sublabel: string;
      latSum: number;
      lonSum: number;
      coordCount: number;
      count: number;
    }
  >();

  for (const r of rows) {
    if (!r.address || r.lat == null || r.lon == null) continue;
    const normAddr = normalizeSearchText(r.address);
    const addrTokens = normAddr.split(" ");

    const streetOk = streetTokens.every((st) => normAddr.includes(st));
    if (!streetOk) continue;

    // House number token must match the start of a numeric address token (27 matches 27, 27к1, 27а, not 127)
    const houseOk = houseTokens.every((ht) =>
      addrTokens.some((at) => at === ht || at.startsWith(ht)),
    );
    if (!houseOk) continue;

    const cleanLabel = r.address.replace(/,\s*Минск$/i, "").trim();
    const key = cleanLabel.toLowerCase();
    const existing = groups.get(key);
    if (existing) {
      existing.count += 1;
      existing.latSum += r.lat;
      existing.lonSum += r.lon;
      existing.coordCount += 1;
    } else {
      const sub = [r.microdistrict, r.district].filter(Boolean).join(", ") || "Минск";
      groups.set(key, {
        label: cleanLabel,
        sublabel: sub,
        latSum: r.lat,
        lonSum: r.lon,
        coordCount: 1,
        count: 1,
      });
    }
  }

  return [...groups.entries()]
    .sort((a, b) => b[1].count - a[1].count)
    .slice(0, limit)
    .map(([key, g]) => ({
      id: `bldg:${key}`,
      label: g.label,
      sublabel: g.sublabel,
      lat: Number((g.latSum / g.coordCount).toFixed(6)),
      lon: Number((g.lonSum / g.coordCount).toFixed(6)),
      count: g.count,
    }));
}
