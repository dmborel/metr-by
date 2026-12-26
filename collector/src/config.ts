import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT_WAREHOUSE_DIR = resolve(__dirname, "../../../data/warehouse");
const REPO_ROOT_DEDUP_CACHE = resolve(__dirname, "../../../.cache/dedup-image-hashes.json");

export type CollectorMode = "inc" | "full" | "rent" | "analytics" | "dedup";

export type CollectorSource = "all" | "kufar" | "realt";

export type WarehouseSinkType = "local" | "gcp";

export interface CollectorConfig {
  readonly mode: CollectorMode;
  readonly source: CollectorSource;
  readonly limitPages: number | null;
  readonly skipAi: boolean;
  readonly skipImages: boolean;
  readonly skipRebuild: boolean;
  readonly dryRun: boolean;
  readonly localFixture: boolean;
  readonly realtHistoryLimit: number;
  readonly workerUrl: string;
  readonly internalIngestToken: string;
  readonly warehouseSink: WarehouseSinkType;
  readonly localWarehouseDir: string;
  readonly gcpProjectId: string | null;
  readonly gcsStagingBucket: string | null;
  readonly bqDataset: string;
  readonly bqLocation: string;
  readonly geminiApiKey: string | null;
  readonly dedupHashCachePath: string;
}

export function parseCollectorConfig(
  argv: readonly string[] = process.argv.slice(2),
  env: Record<string, string | undefined> = process.env,
): CollectorConfig {
  let mode: CollectorMode = "inc";
  let source: CollectorSource | null = null;
  let limitPages: number | null = null;
  let skipAi = false;
  let skipImages = false;
  let skipRebuild = false;
  let dryRun = false;
  let localFixture = false;
  let realtHistoryLimit = 50;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg.startsWith("--mode=")) {
      const val = arg.slice("--mode=".length);
      if (val === "inc" || val === "full" || val === "rent" || val === "analytics" || val === "dedup") {
        mode = val;
      } else {
        throw new Error(`Invalid --mode value: ${val}. Expected inc | full | rent | analytics | dedup.`);
      }
    } else if (arg === "--mode" && argv[i + 1]) {
      const val = argv[++i]!;
      if (val === "inc" || val === "full" || val === "rent" || val === "analytics" || val === "dedup") {
        mode = val;
      } else {
        throw new Error(`Invalid --mode value: ${val}. Expected inc | full | rent | analytics | dedup.`);
      }
    } else if (arg.startsWith("--source=")) {
      const val = arg.slice("--source=".length);
      if (val === "all" || val === "kufar" || val === "realt") {
        source = val;
      } else {
        throw new Error(`Invalid --source value: ${val}. Expected all | kufar | realt.`);
      }
    } else if (arg === "--source" && argv[i + 1]) {
      const val = argv[++i]!;
      if (val === "all" || val === "kufar" || val === "realt") {
        source = val;
      } else {
        throw new Error(`Invalid --source value: ${val}. Expected all | kufar | realt.`);
      }
    } else if (arg.startsWith("--limit-pages=")) {
      const n = Number(arg.slice("--limit-pages=".length));
      if (!Number.isInteger(n) || n <= 0) {
        throw new Error(`Invalid --limit-pages value: ${arg}`);
      }
      limitPages = n;
    } else if (arg === "--limit-pages" && argv[i + 1]) {
      const n = Number(argv[++i]!);
      if (!Number.isInteger(n) || n <= 0) {
        throw new Error(`Invalid --limit-pages value: ${n}`);
      }
      limitPages = n;
    } else if (arg === "--skip-ai") {
      skipAi = true;
    } else if (arg === "--skip-images") {
      skipImages = true;
    } else if (arg === "--skip-rebuild") {
      skipRebuild = true;
    } else if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--local-fixture") {
      localFixture = true;
    } else if (arg === "--skip-realt-history") {
      realtHistoryLimit = 0;
    } else if (arg.startsWith("--realt-history-limit=")) {
      const n = Number(arg.slice("--realt-history-limit=".length));
      if (!Number.isInteger(n) || n < 0) {
        throw new Error(`Invalid --realt-history-limit value: ${arg}`);
      }
      realtHistoryLimit = n;
    } else if (arg === "--realt-history-limit" && argv[i + 1]) {
      const n = Number(argv[++i]!);
      if (!Number.isInteger(n) || n < 0) {
        throw new Error(`Invalid --realt-history-limit value: ${n}`);
      }
      realtHistoryLimit = n;
    }
  }

  const sinkRaw = (env.WAREHOUSE_SINK ?? "local").toLowerCase();
  const warehouseSink: WarehouseSinkType = sinkRaw === "gcp" ? "gcp" : "local";

  const resolvedSource: CollectorSource =
    source ?? (mode === "rent" ? "kufar" : mode === "full" ? "all" : "kufar");

  return {
    mode,
    source: resolvedSource,
    limitPages,
    skipAi,
    skipImages,
    skipRebuild,
    dryRun,
    localFixture,
    realtHistoryLimit,
    workerUrl: (env.WORKER_URL ?? "http://127.0.0.1:8787").replace(/\/+$/, ""),
    internalIngestToken:
      env.INTERNAL_INGEST_TOKEN?.trim() ||
      (env.CLOUD_RUN_JOB || env.K_SERVICE || env.WORKER_AUTH_MODE === "gcp-oidc"
        ? "gcp-oidc"
        : "local-dev-token"),
    warehouseSink,
    localWarehouseDir: env.LOCAL_WAREHOUSE_DIR?.trim() || REPO_ROOT_WAREHOUSE_DIR,
    gcpProjectId: env.GCP_PROJECT_ID?.trim() || null,
    gcsStagingBucket: env.GCS_STAGING_BUCKET?.trim() || null,
    bqDataset: env.BQ_DATASET?.trim() || "metr_by",
    bqLocation: env.BQ_LOCATION?.trim() || "europe-north1",
    geminiApiKey: env.GEMINI_API_KEY?.trim() || null,
    dedupHashCachePath: env.DEDUP_HASH_CACHE_PATH?.trim() || REPO_ROOT_DEDUP_CACHE,
  };
}
