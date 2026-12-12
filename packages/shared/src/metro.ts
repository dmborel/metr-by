import type { GeoPoint } from "./types.js";

export interface MetroStation {
  readonly name: string;
  readonly line: 1 | 2 | 3;
  readonly lat: number;
  readonly lon: number;
}

/**
 * Minsk Metro stations (Lines 1 Moskovskaya, 2 Avtozavodskaya, 3 Zelenoluzhskaya).
 */
export const MINSK_METRO_STATIONS: readonly MetroStation[] = [
  // Line 1 — Moskovskaya
  { name: "Уручье", line: 1, lat: 53.9453, lon: 27.6879 },
  { name: "Борисовский тракт", line: 1, lat: 53.9384, lon: 27.6658 },
  { name: "Восток", line: 1, lat: 53.9344, lon: 27.6514 },
  { name: "Московская", line: 1, lat: 53.9280, lon: 27.6278 },
  { name: "Парк Челюскинцев", line: 1, lat: 53.9242, lon: 27.6137 },
  { name: "Академия наук", line: 1, lat: 53.9218, lon: 27.5991 },
  { name: "Площадь Якуба Коласа", line: 1, lat: 53.9157, lon: 27.5833 },
  { name: "Площадь Победы", line: 1, lat: 53.9089, lon: 27.5750 },
  { name: "Октябрьская", line: 1, lat: 53.9017, lon: 27.5612 },
  { name: "Площадь Ленина", line: 1, lat: 53.8936, lon: 27.5480 },
  { name: "Институт культуры", line: 1, lat: 53.8858, lon: 27.5389 },
  { name: "Грушевка", line: 1, lat: 53.8866, lon: 27.5147 },
  { name: "Михалово", line: 1, lat: 53.8766, lon: 27.4969 },
  { name: "Петровщина", line: 1, lat: 53.8644, lon: 27.4856 },
  { name: "Малиновка", line: 1, lat: 53.8498, lon: 27.4744 },

  // Line 2 — Avtozavodskaya
  { name: "Каменная Горка", line: 2, lat: 53.9068, lon: 27.4372 },
  { name: "Кунцевщина", line: 2, lat: 53.9063, lon: 27.4540 },
  { name: "Спортивная", line: 2, lat: 53.9084, lon: 27.4793 },
  { name: "Пушкинская", line: 2, lat: 53.9095, lon: 27.4963 },
  { name: "Молодёжная", line: 2, lat: 53.9065, lon: 27.5215 },
  { name: "Фрунзенская", line: 2, lat: 53.9052, lon: 27.5392 },
  { name: "Немига", line: 2, lat: 53.9056, lon: 27.5540 },
  { name: "Купаловская", line: 2, lat: 53.9008, lon: 27.5619 },
  { name: "Первомайская", line: 2, lat: 53.8938, lon: 27.5705 },
  { name: "Пролетарская", line: 2, lat: 53.8897, lon: 27.5855 },
  { name: "Тракторный завод", line: 2, lat: 53.8899, lon: 27.6146 },
  { name: "Партизанская", line: 2, lat: 53.8755, lon: 27.6295 },
  { name: "Автозаводская", line: 2, lat: 53.8690, lon: 27.6484 },
  { name: "Могилёвская", line: 2, lat: 53.8618, lon: 27.6744 },

  // Line 3 — Zelenoluzhskaya
  { name: "Юбилейная площадь", line: 3, lat: 53.9045, lon: 27.5407 },
  { name: "Площадь Франтишка Богушевича", line: 3, lat: 53.8965, lon: 27.5382 },
  { name: "Вокзальная", line: 3, lat: 53.8902, lon: 27.5469 },
  { name: "Ковальская Слобода", line: 3, lat: 53.8789, lon: 27.5494 },
  { name: "Аэродромная", line: 3, lat: 53.8673, lon: 27.5496 },
  { name: "Неморшанский сад", line: 3, lat: 53.8543, lon: 27.5441 },
  { name: "Слуцкий гостинец", line: 3, lat: 53.8442, lon: 27.5378 },
];

const EARTH_RADIUS_M = 6_371_000;
const WALKING_DETOUR_FACTOR = 1.25;
const WALKING_SPEED_M_PER_MIN = 80; // ~4.8 km/h

export function haversineMeters(a: GeoPoint, b: GeoPoint): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const sinLat = Math.sin(dLat / 2);
  const sinLon = Math.sin(dLon / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLon * sinLon;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export interface NearestMetroResult {
  readonly station: string;
  readonly line: 1 | 2 | 3;
  readonly distanceMeters: number;
  readonly walkMinutes: number;
}

export function nearestMetro(point: GeoPoint): NearestMetroResult {
  let best = MINSK_METRO_STATIONS[0]!;
  let bestDist = Infinity;

  for (const station of MINSK_METRO_STATIONS) {
    const dist = haversineMeters(point, { lat: station.lat, lon: station.lon });
    if (dist < bestDist) {
      bestDist = dist;
      best = station;
    }
  }

  const walkMinutes = Math.max(
    1,
    Math.round((bestDist * WALKING_DETOUR_FACTOR) / WALKING_SPEED_M_PER_MIN),
  );

  return {
    station: best.name,
    line: best.line,
    distanceMeters: Math.round(bestDist),
    walkMinutes,
  };
}
