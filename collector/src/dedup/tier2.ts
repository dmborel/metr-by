import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import sharp from "sharp";
import { kufarThumbUrl, normalizeMinskAddress, type NormalizedListing } from "@metr-by/shared";
import { KUFAR_HEADERS } from "../kufar/client.js";
import type { CandidatePair } from "./tier1.js";

export interface ImageHashPair {
  readonly path: string;
  readonly dhashFull: bigint;
  readonly dhashCrop: bigint;
  readonly phashFull: bigint;
  readonly phashCrop: bigint;
}

export const TEMPLATE_DF_THRESHOLD = 4;
export const MAX_HAMMING_DISTANCE = 8;
export const STRICT_EXACT_BUILDING_HAMMING = 10;
export const MIN_MATCHING_PHOTOS = 2;
const MAX_PHOTOS_PER_AD = 4;
const THUMB_CONCURRENCY = 6;
const THUMB_TIMEOUT_MS = 4_000;

// Precomputed 8x32 DCT cosine lookup table (~50x faster than nested Math.cos per photo)
const DCT_COS: Float64Array[] = Array.from({ length: 8 }, (_, u) => {
  const row = new Float64Array(32);
  for (let x = 0; x < 32; x++) {
    row[x] = Math.cos(((2 * x + 1) * u * Math.PI) / 64);
  }
  return row;
});

export function hammingDistance64(a: bigint, b: bigint): number {
  let x = a ^ b;
  let count = 0;
  while (x !== 0n) {
    x &= x - 1n;
    count++;
  }
  return count;
}

function computeDHashFromGray9x8(pixels: Uint8Array): bigint {
  let hash = 0n;
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const left = pixels[row * 9 + col] ?? 0;
      const right = pixels[row * 9 + col + 1] ?? 0;
      hash = (hash << 1n) | (left > right ? 1n : 0n);
    }
  }
  return hash;
}

function computePHashFromGray32x32(pixels: Uint8Array): bigint {
  // Separable 2D DCT (rows then cols) using precomputed cosine table
  const tmp = new Float64Array(32 * 8);
  for (let y = 0; y < 32; y++) {
    const rowOff = y * 32;
    const tmpOff = y * 8;
    for (let u = 0; u < 8; u++) {
      const cosU = DCT_COS[u]!;
      let sum = 0;
      for (let x = 0; x < 32; x++) {
        sum += (pixels[rowOff + x] ?? 0) * cosU[x]!;
      }
      tmp[tmpOff + u] = sum;
    }
  }

  const dct: number[] = [];
  for (let u = 0; u < 8; u++) {
    for (let v = 0; v < 8; v++) {
      const cosV = DCT_COS[v]!;
      let sum = 0;
      for (let y = 0; y < 32; y++) {
        sum += tmp[y * 8 + u]! * cosV[y]!;
      }
      dct.push(sum);
    }
  }

  // Exclude DC term (index 0) when computing median
  const ac = dct.slice(1);
  const sorted = [...ac].sort((a, b) => a - b);
  const med = sorted[Math.floor(sorted.length / 2)] ?? 0;

  let hash = 0n;
  for (let i = 0; i < 64; i++) {
    hash = (hash << 1n) | ((dct[i] ?? 0) > med ? 1n : 0n);
  }
  return hash;
}

export async function hashImageBuffer(buffer: Buffer, path: string): Promise<ImageHashPair> {
  const img = sharp(buffer).rotate();
  const meta = await img.metadata();
  const w = meta.width ?? 0;
  const h = meta.height ?? 0;

  const full9x8 = await img
    .clone()
    .grayscale()
    .resize(9, 8, { fit: "fill" })
    .raw()
    .toBuffer();

  const full32x32 = await img
    .clone()
    .grayscale()
    .resize(32, 32, { fit: "fill" })
    .raw()
    .toBuffer();

  let cropImg = img.clone();
  if (w >= 20 && h >= 20) {
    const left = Math.floor(w * 0.1);
    const top = Math.floor(h * 0.1);
    const width = Math.max(10, Math.floor(w * 0.8));
    const height = Math.max(10, Math.floor(h * 0.8));
    cropImg = cropImg.extract({ left, top, width, height });
  }

  const crop9x8 = await cropImg
    .clone()
    .grayscale()
    .resize(9, 8, { fit: "fill" })
    .raw()
    .toBuffer();

  const crop32x32 = await cropImg
    .clone()
    .grayscale()
    .resize(32, 32, { fit: "fill" })
    .raw()
    .toBuffer();

  return {
    path,
    dhashFull: computeDHashFromGray9x8(full9x8),
    dhashCrop: computeDHashFromGray9x8(crop9x8),
    phashFull: computePHashFromGray32x32(full32x32),
    phashCrop: computePHashFromGray32x32(crop32x32),
  };
}

/**
 * Computes document frequency (distinct ad_ids per hash) and flags hashes
 * shared by >= TEMPLATE_DF_THRESHOLD (4) distinct listings as template images.
 */
export function findTemplateHashes(
  hashesByAd: ReadonlyMap<string, readonly ImageHashPair[]>,
): Set<string> {
  const adIdsPerHash = new Map<string, Set<string>>();

  for (const [adId, imgs] of hashesByAd.entries()) {
    for (const img of imgs) {
      for (const key of [
        `df:${img.dhashFull.toString(16)}`,
        `pf:${img.phashFull.toString(16)}`,
      ]) {
        let set = adIdsPerHash.get(key);
        if (!set) {
          set = new Set<string>();
          adIdsPerHash.set(key, set);
        }
        set.add(adId);
      }
    }
  }

  const templates = new Set<string>();
  for (const [key, adIds] of adIdsPerHash.entries()) {
    if (adIds.size >= TEMPLATE_DF_THRESHOLD) {
      templates.add(key);
    }
  }
  return templates;
}

export function countVisualMatches(
  imgsA: readonly ImageHashPair[],
  imgsB: readonly ImageHashPair[],
  templateHashes: ReadonlySet<string>,
  maxHamming: number = MAX_HAMMING_DISTANCE,
): number {
  const isTemplate = (img: ImageHashPair) =>
    templateHashes.has(`df:${img.dhashFull.toString(16)}`) ||
    templateHashes.has(`pf:${img.phashFull.toString(16)}`);

  const validA = imgsA.filter((img) => !isTemplate(img));
  const validB = imgsB.filter((img) => !isTemplate(img));

  const usedB = new Set<number>();
  let matches = 0;

  for (const a of validA) {
    for (let j = 0; j < validB.length; j++) {
      if (usedB.has(j)) continue;
      const b = validB[j]!;
      const minDist = Math.min(
        hammingDistance64(a.dhashFull, b.dhashFull),
        hammingDistance64(a.dhashCrop, b.dhashCrop),
        hammingDistance64(a.phashFull, b.phashFull),
        hammingDistance64(a.phashCrop, b.phashCrop),
      );
      if (minDist <= maxHamming) {
        usedB.add(j);
        matches++;
        break;
      }
    }
  }

  return matches;
}

async function fetchThumbBuffer(path: string): Promise<Buffer | null> {
  try {
    const url = kufarThumbUrl(path);
    const headers = /^https?:\/\/[^/]*realt\.by\//i.test(url)
      ? {
          "User-Agent": KUFAR_HEADERS["User-Agent"]!,
          Referer: "https://realt.by/",
          Origin: "https://realt.by",
        }
      : KUFAR_HEADERS;
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(THUMB_TIMEOUT_MS) });
    if (!res.ok) return null;
    const arr = await res.arrayBuffer();
    return Buffer.from(arr);
  } catch {
    return null;
  }
}

export interface Tier2CacheStats {
  hits: number;
  misses: number;
}

export function loadImageHashCache(filePath: string): Map<string, ImageHashPair> {
  const map = new Map<string, ImageHashPair>();
  try {
    const raw = JSON.parse(readFileSync(filePath, "utf8")) as Record<
      string,
      [string, string, string, string]
    >;
    for (const [path, tuple] of Object.entries(raw)) {
      if (!Array.isArray(tuple) || tuple.length !== 4) continue;
      map.set(path, {
        path,
        dhashFull: BigInt(`0x${tuple[0]}`),
        dhashCrop: BigInt(`0x${tuple[1]}`),
        phashFull: BigInt(`0x${tuple[2]}`),
        phashCrop: BigInt(`0x${tuple[3]}`),
      });
    }
  } catch {
    // Missing or corrupt cache file starts fresh safely
  }
  return map;
}

export function saveImageHashCache(
  filePath: string,
  cache: ReadonlyMap<string, ImageHashPair>,
  maxEntries = 50_000,
): void {
  const entries = [...cache.entries()];
  const trimmed = entries.length > maxEntries ? entries.slice(entries.length - maxEntries) : entries;
  const serialized: Record<string, [string, string, string, string]> = {};
  for (const [path, pair] of trimmed) {
    serialized[path] = [
      pair.dhashFull.toString(16),
      pair.dhashCrop.toString(16),
      pair.phashFull.toString(16),
      pair.phashCrop.toString(16),
    ];
  }
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, JSON.stringify(serialized), "utf8");
}

export interface Tier2Options {
  readonly maxNewDownloads?: number;
  readonly maxDurationMs?: number;
  readonly logProgress?: boolean;
}

export function isHighConfidenceCrossPortalMatch(pair: CandidatePair): boolean {
  const { a, b } = pair;
  if (a.source === b.source) return false;
  if (a.total_floors === null || b.total_floors === null || a.total_floors !== b.total_floors) {
    return false;
  }
  if (Math.abs(a.area_total - b.area_total) > 0.5) return false;
  if (a.price_usd === null || b.price_usd === null || a.price_usd <= 0 || b.price_usd <= 0) {
    return false;
  }
  const priceDiffRatio = Math.abs(a.price_usd - b.price_usd) / Math.max(a.price_usd, b.price_usd);
  if (priceDiffRatio > 0.03) return false;

  if (!a.address || !b.address) return false;
  const na = normalizeMinskAddress(a.address);
  const nb = normalizeMinskAddress(b.address);
  if (!na.street_norm || !nb.street_norm || !na.house_norm || !nb.house_norm) return false;
  if (na.house_norm !== nb.house_norm) return false;

  if (na.street_norm === nb.street_norm) return true;
  // Match surname-only Realt street names against full Kufar names (e.g. "туровского" vs "кирилла туровского")
  const lastA = na.street_norm.split(" ").pop();
  const lastB = nb.street_norm.split(" ").pop();
  return Boolean(lastA && lastB && lastA.length >= 4 && lastA === lastB);
}

/**
 * Lazy Tier-2 visual verification for secondary-market Tier-1 candidate pairs.
 * Auto-verifies high-confidence cross-portal exact matches (same building, floor, total_floors,
 * area <= 0.5m², price <= 3%) without downloading photos, then downloads up to 4 thumbs per
 * remaining ambiguous candidate ad (reusing `pathHashCache`), respecting polite budgets.
 */
export async function verifyTier2Pairs(
  pairs: readonly CandidatePair[],
  precomputedHashes?: ReadonlyMap<string, readonly ImageHashPair[]>,
  pathHashCache?: Map<string, ImageHashPair>,
  cacheStats?: Tier2CacheStats,
  options?: Tier2Options,
): Promise<CandidatePair[]> {
  if (pairs.length === 0) return [];

  const autoVerified: CandidatePair[] = [];
  const visualPairs: CandidatePair[] = [];
  for (const p of pairs) {
    if (isHighConfidenceCrossPortalMatch(p)) {
      autoVerified.push(p);
    } else {
      visualPairs.push(p);
    }
  }

  if (options?.logProgress && autoVerified.length > 0) {
    console.log(
      `[dedup-tier2] auto_verified_cross_portal=${autoVerified.length} visual_pairs=${visualPairs.length}`,
    );
  }

  if (visualPairs.length === 0) {
    return autoVerified;
  }

  const hashesByAd = new Map<string, readonly ImageHashPair[]>(precomputedHashes ?? []);
  const candidateAds = new Map<string, NormalizedListing>();
  for (const p of visualPairs) {
    candidateAds.set(p.a.ad_id, p.a);
    candidateAds.set(p.b.ad_id, p.b);
  }

  const pending = [...candidateAds.entries()].filter(([adId]) => !hashesByAd.has(adId));
  const maxNewDownloads = options?.maxNewDownloads ?? Infinity;
  const deadlineMs =
    options?.maxDurationMs !== undefined ? Date.now() + options.maxDurationMs : Infinity;
  let newDownloads = 0;
  let processed = 0;
  let budgetHit = false;
  let cursor = 0;

  async function workerLoop(): Promise<void> {
    while (cursor < pending.length) {
      const idx = cursor++;
      const entry = pending[idx];
      if (!entry) break;
      const [adId, listing] = entry;
      const paths = listing.image_paths.slice(0, MAX_PHOTOS_PER_AD);
      const hashed: ImageHashPair[] = [];
      for (const p of paths) {
        const cached = pathHashCache?.get(p);
        if (cached) {
          if (cacheStats) cacheStats.hits++;
          hashed.push(cached);
          continue;
        }
        if (newDownloads >= maxNewDownloads || Date.now() >= deadlineMs) {
          budgetHit = true;
          continue;
        }
        newDownloads++;
        if (cacheStats) cacheStats.misses++;
        const buf = await fetchThumbBuffer(p);
        if (!buf) continue;
        try {
          const pair = await hashImageBuffer(buf, p);
          pathHashCache?.set(p, pair);
          hashed.push(pair);
        } catch {
          // Ignore corrupt thumbnail
        }
      }
      hashesByAd.set(adId, hashed);
      processed++;
      if (options?.logProgress && processed % 250 === 0) {
        console.log(
          `[dedup-tier2] progress=${processed}/${pending.length} hits=${cacheStats?.hits ?? 0} downloads=${newDownloads}`,
        );
      }
    }
  }

  const workerCount = Math.min(THUMB_CONCURRENCY, pending.length);
  await Promise.all(Array.from({ length: workerCount }, () => workerLoop()));
  if (budgetHit && options?.logProgress) {
    console.log(
      `[dedup-tier2] reached per-run budget (downloads=${newDownloads}); remaining photos will warm on next run`,
    );
  }

  const templateHashes = findTemplateHashes(hashesByAd);
  const verified: CandidatePair[] = [...autoVerified];

  for (const pair of visualPairs) {
    const imgsA = hashesByAd.get(pair.a.ad_id) ?? [];
    const imgsB = hashesByAd.get(pair.b.ad_id) ?? [];
    let sameExactAddress = pair.matchReason === "yandex_key" || pair.matchReason === "exact_address";
    if (!sameExactAddress && pair.a.address && pair.b.address) {
      const na = normalizeMinskAddress(pair.a.address);
      const nb = normalizeMinskAddress(pair.b.address);
      if (
        na.street_norm &&
        nb.street_norm &&
        na.house_norm &&
        nb.house_norm &&
        na.street_norm === nb.street_norm &&
        na.house_norm === nb.house_norm
      ) {
        sameExactAddress = true;
      }
    }
    const isExactBuildingAndArea =
      sameExactAddress && Math.abs(pair.a.area_total - pair.b.area_total) <= 0.5;
    const minMatches = isExactBuildingAndArea ? 1 : MIN_MATCHING_PHOTOS;
    const maxHamming = isExactBuildingAndArea ? STRICT_EXACT_BUILDING_HAMMING : MAX_HAMMING_DISTANCE;
    const matchCount = countVisualMatches(imgsA, imgsB, templateHashes, maxHamming);
    if (matchCount >= minMatches) {
      verified.push(pair);
    }
  }

  return verified;
}
