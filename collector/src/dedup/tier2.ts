import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import sharp from "sharp";
import { kufarThumbUrl, type NormalizedListing } from "@metr-by/shared";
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
export const MIN_MATCHING_PHOTOS = 2;
const MAX_PHOTOS_PER_AD = 5;
const THUMB_CONCURRENCY = 4;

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
  // 2D DCT top-left 8x8 low-frequency coefficients
  const size = 32;
  const dct: number[] = [];

  for (let u = 0; u < 8; u++) {
    for (let v = 0; v < 8; v++) {
      let sum = 0;
      for (let x = 0; x < size; x++) {
        const cosX = Math.cos(((2 * x + 1) * u * Math.PI) / (2 * size));
        for (let y = 0; y < size; y++) {
          const val = pixels[x * size + y] ?? 0;
          sum += val * cosX * Math.cos(((2 * y + 1) * v * Math.PI) / (2 * size));
        }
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
      if (minDist <= MAX_HAMMING_DISTANCE) {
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
      ? { "User-Agent": KUFAR_HEADERS["User-Agent"]! }
      : KUFAR_HEADERS;
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(10_000) });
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

/**
 * Lazy Tier-2 visual verification for secondary-market Tier-1 candidate pairs.
 * Downloads up to 5 thumbs per candidate ad on demand (reusing `pathHashCache` when available),
 * filters template images (DF >= 4), and returns pairs with >= 2 non-template visual matches (Hamming <= 8).
 */
export async function verifyTier2Pairs(
  pairs: readonly CandidatePair[],
  precomputedHashes?: ReadonlyMap<string, readonly ImageHashPair[]>,
  pathHashCache?: Map<string, ImageHashPair>,
  cacheStats?: Tier2CacheStats,
): Promise<CandidatePair[]> {
  if (pairs.length === 0) return [];

  const hashesByAd = new Map<string, readonly ImageHashPair[]>(precomputedHashes ?? []);
  const candidateAds = new Map<string, NormalizedListing>();
  for (const p of pairs) {
    candidateAds.set(p.a.ad_id, p.a);
    candidateAds.set(p.b.ad_id, p.b);
  }

  const pending = [...candidateAds.entries()].filter(([adId]) => !hashesByAd.has(adId));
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
    }
  }

  const workerCount = Math.min(THUMB_CONCURRENCY, pending.length);
  await Promise.all(Array.from({ length: workerCount }, () => workerLoop()));

  const templateHashes = findTemplateHashes(hashesByAd);
  const verified: CandidatePair[] = [];

  for (const pair of pairs) {
    const imgsA = hashesByAd.get(pair.a.ad_id) ?? [];
    const imgsB = hashesByAd.get(pair.b.ad_id) ?? [];
    const matchCount = countVisualMatches(imgsA, imgsB, templateHashes);
    if (matchCount >= MIN_MATCHING_PHOTOS) {
      verified.push(pair);
    }
  }

  return verified;
}
