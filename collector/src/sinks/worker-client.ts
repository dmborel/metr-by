import { gzipSync } from "node:zlib";
import {
  AnalyticsSyncResponseSchema,
  DedupApplyResponseSchema,
  IngestChunkResponseSchema,
  InternalStateResponseSchema,
  type AnalyticsPayload,
  type AnalyticsSyncResponse,
  type DedupApplyRequest,
  type DedupApplyResponse,
  type IngestChunkRequest,
  type IngestChunkResponse,
  type InternalStateResponse,
} from "@metr-by/shared";

const INGEST_LISTING_CHUNK_SIZE = 150;
const INGEST_CLUSTER_CHUNK_SIZE = 500;
const INGEST_PRICE_EVENT_CHUNK_SIZE = 500;
const SNAPSHOT_GZIP_THRESHOLD_BYTES = 1_000_000;
const MAX_HTTP_RETRIES = 3;
const RETRY_BASE_DELAY_MS = 500;
const HTTP_TIMEOUT_MS = 45_000;
const METADATA_ID_TOKEN_TTL_MS = 45 * 60 * 1000;

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

export class WorkerClient {
  private cachedMetadataToken: { token: string; expiresAt: number } | null = null;

  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
  ) {}

  private async resolveToken(): Promise<string> {
    if (this.token && this.token !== "gcp-oidc") {
      return this.token;
    }
    const now = Date.now();
    if (this.cachedMetadataToken && this.cachedMetadataToken.expiresAt > now) {
      return this.cachedMetadataToken.token;
    }
    const audience = encodeURIComponent(this.baseUrl);
    const url = `http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity?audience=${audience}&format=full`;
    const res = await fetch(url, {
      headers: { "Metadata-Flavor": "Google" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      throw new Error(`Failed to fetch GCP metadata ID token (HTTP ${res.status})`);
    }
    const idToken = (await res.text()).trim();
    this.cachedMetadataToken = { token: idToken, expiresAt: now + METADATA_ID_TOKEN_TTL_MS };
    return idToken;
  }

  private async authHeaders(): Promise<Record<string, string>> {
    const bearer = await this.resolveToken();
    return {
      Authorization: `Bearer ${bearer}`,
      "Content-Type": "application/json",
    };
  }

  private async fetchWithRetry(url: string, init: RequestInit): Promise<Response> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= MAX_HTTP_RETRIES; attempt++) {
      try {
        const res = await fetch(url, {
          ...init,
          signal: init.signal ?? AbortSignal.timeout(HTTP_TIMEOUT_MS),
        });
        if (res.status < 500 || attempt === MAX_HTTP_RETRIES) {
          return res;
        }
        lastError = new Error(`HTTP ${res.status}`);
      } catch (err) {
        lastError = err;
        if (attempt === MAX_HTTP_RETRIES) {
          throw err;
        }
      }
      await sleep(RETRY_BASE_DELAY_MS * 2 ** (attempt - 1));
    }
    throw lastError;
  }

  async fetchState(): Promise<InternalStateResponse> {
    const res = await this.fetchWithRetry(`${this.baseUrl}/internal/state`, {
      method: "GET",
      headers: await this.authHeaders(),
    });
    if (!res.ok) {
      throw new Error(`GET /internal/state failed with HTTP ${res.status}`);
    }
    return InternalStateResponseSchema.parse(await res.json());
  }

  async postChunk(payload: IngestChunkRequest): Promise<IngestChunkResponse> {
    const res = await this.fetchWithRetry(`${this.baseUrl}/internal/ingest`, {
      method: "POST",
      headers: await this.authHeaders(),
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const text = (await res.text()).slice(0, 300);
      throw new Error(`POST /internal/ingest failed with HTTP ${res.status}: ${text}`);
    }
    return IngestChunkResponseSchema.parse(await res.json());
  }

  async pushAll(basePayload: Omit<IngestChunkRequest, "is_final_chunk">): Promise<{
    chunksSent: number;
    listingsUpserted: number;
    priceEventsInserted: number;
    snapshotsUpdated: number;
    listingsInactivated: number;
  }> {
    let chunksSent = 0;
    let listingsUpserted = 0;
    let priceEventsInserted = 0;
    let snapshotsUpdated = 0;
    let listingsInactivated = 0;

    const send = async (overrides: Partial<IngestChunkRequest> & { is_final_chunk: boolean }) => {
      const chunkReq: IngestChunkRequest = {
        run_id: basePayload.run_id,
        run_type: basePayload.run_type,
        status: basePayload.status,
        shards_completed: basePayload.shards_completed,
        shards_expected: basePayload.shards_expected,
        ads_fetched: basePayload.ads_fetched,
        started_at: basePayload.started_at,
        finished_at: overrides.is_final_chunk ? basePayload.finished_at : undefined,
        reconcile_source: basePayload.reconcile_source,
        listings: [],
        clusters: [],
        price_events: [],
        ai_verdicts: [],
        ...overrides,
      };
      const resp = await this.postChunk(chunkReq);
      chunksSent++;
      listingsUpserted += resp.listings_upserted;
      priceEventsInserted += resp.price_events_inserted;
      snapshotsUpdated += resp.snapshots_updated;
      listingsInactivated += resp.listings_inactivated;
    };

    // 1. Chunk listing upserts (150/request -> 2 D1 statements/request)
    for (let i = 0; i < basePayload.listings.length; i += INGEST_LISTING_CHUNK_SIZE) {
      await send({
        is_final_chunk: false,
        listings: basePayload.listings.slice(i, i + INGEST_LISTING_CHUNK_SIZE),
      });
    }

    // 2. Chunk cluster upserts (500/request -> <=7 D1 statements/request)
    for (let i = 0; i < basePayload.clusters.length; i += INGEST_CLUSTER_CHUNK_SIZE) {
      await send({
        is_final_chunk: false,
        clusters: basePayload.clusters.slice(i, i + INGEST_CLUSTER_CHUNK_SIZE),
      });
    }

    // 3. Chunk price events (500/request)
    for (let i = 0; i < basePayload.price_events.length; i += INGEST_PRICE_EVENT_CHUNK_SIZE) {
      await send({
        is_final_chunk: false,
        price_events: basePayload.price_events.slice(i, i + INGEST_PRICE_EVENT_CHUNK_SIZE),
      });
    }

    // 4. Send each snapshot in its own lightweight request (gzip-wrap if > 1 MB to stay well under D1's 2 MB row limit)
    if (basePayload.snapshots && basePayload.snapshots.length > 0) {
      for (const snap of basePayload.snapshots) {
        const body =
          Buffer.byteLength(snap.body, "utf8") > SNAPSHOT_GZIP_THRESHOLD_BYTES
            ? `gz:${gzipSync(Buffer.from(snap.body, "utf8")).toString("base64")}`
            : snap.body;
        await send({
          is_final_chunk: false,
          snapshots: [{ ...snap, body }],
        });
      }
    }

    // 5. Final lightweight commit chunk: AI verdicts, rent benchmarks, seen_ad_ids reconciliation & finished_at
    await send({
      is_final_chunk: true,
      ai_verdicts: basePayload.ai_verdicts,
      rent_benchmarks: basePayload.rent_benchmarks,
      seen_ad_ids: basePayload.seen_ad_ids,
      rebuild_snapshots: basePayload.rebuild_snapshots,
    });

    return {
      chunksSent,
      listingsUpserted,
      priceEventsInserted,
      snapshotsUpdated,
      listingsInactivated,
    };
  }

  async postAnalytics(payload: AnalyticsPayload): Promise<AnalyticsSyncResponse> {
    const res = await this.fetchWithRetry(`${this.baseUrl}/internal/analytics`, {
      method: "POST",
      headers: await this.authHeaders(),
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const text = (await res.text()).slice(0, 300);
      throw new Error(`POST /internal/analytics failed with HTTP ${res.status}: ${text}`);
    }
    return AnalyticsSyncResponseSchema.parse(await res.json());
  }

  async postDedupApply(payload: DedupApplyRequest): Promise<DedupApplyResponse> {
    const res = await this.fetchWithRetry(`${this.baseUrl}/internal/dedup-apply`, {
      method: "POST",
      headers: await this.authHeaders(),
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const text = (await res.text()).slice(0, 300);
      throw new Error(`POST /internal/dedup-apply failed with HTTP ${res.status}: ${text}`);
    }
    return DedupApplyResponseSchema.parse(await res.json());
  }
}
