import { ANALYTICS_SNAPSHOT_KEY, AllSnapshotKeySchema } from "@metr-by/shared";
import { jsonResponse, type WorkerEnv } from "../env.js";

const SNAPSHOT_CACHE_CONTROL = "private, no-cache";
const IMAGE_PROXY_CACHE_CONTROL = "public, max-age=604800";
const ALLOWED_IMAGE_HOSTS = new Set(["cdn.realt.by", "static.realt.by", "realt.by"]);

function isAllowedImageUrl(url: URL): boolean {
  return url.protocol === "https:" && ALLOWED_IMAGE_HOSTS.has(url.hostname.toLowerCase());
}

export async function handleProxyImage(rawUrl: string): Promise<Response> {
  let target: URL;
  try {
    target = new URL(rawUrl);
  } catch {
    return jsonResponse({ error: "invalid_url" }, 400);
  }

  if (!isAllowedImageUrl(target)) {
    return jsonResponse({ error: "forbidden_host" }, 403);
  }

  const fetchOpts = {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
      Referer: "https://realt.by/",
      Accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
    },
    redirect: "manual" as const,
  };

  let upstream = await fetch(target.toString(), fetchOpts);
  if (upstream.status >= 300 && upstream.status < 400) {
    const location = upstream.headers.get("Location");
    if (!location) {
      return new Response(null, { status: 502 });
    }
    let redirectUrl: URL;
    try {
      redirectUrl = new URL(location, target);
    } catch {
      return new Response(null, { status: 502 });
    }
    if (!isAllowedImageUrl(redirectUrl)) {
      return jsonResponse({ error: "forbidden_host" }, 403);
    }
    upstream = await fetch(redirectUrl.toString(), fetchOpts);
  }

  if (!upstream.ok || !upstream.body) {
    return new Response(null, { status: upstream.status === 404 ? 404 : 502 });
  }

  const contentType = upstream.headers.get("Content-Type") ?? "image/jpeg";
  if (!contentType.toLowerCase().startsWith("image/")) {
    return new Response(null, { status: 502 });
  }

  return new Response(upstream.body, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": IMAGE_PROXY_CACHE_CONTROL,
    },
  });
}

function decodeBase64Bytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function gunzipBytesToText(bytes: Uint8Array): Promise<string> {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return await new Response(stream).text();
}

export async function handleGetSnapshot(
  key: string,
  env: WorkerEnv,
  request?: Request,
): Promise<Response> {
  const parsedKey = AllSnapshotKeySchema.safeParse(key);
  if (!parsedKey.success) {
    return jsonResponse({ error: "invalid_snapshot_key" }, 400);
  }

  const row = await env.DB.prepare(`SELECT body, updated_at FROM snapshots WHERE key = ?`)
    .bind(parsedKey.data)
    .first<{ body: string; updated_at: string }>();

  if (!row) {
    return jsonResponse({ error: "snapshot_not_found" }, 404);
  }

  const etag = `"snap-${parsedKey.data}-${row.updated_at}"`;
  const headers: Record<string, string> = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": SNAPSHOT_CACHE_CONTROL,
    ETag: etag,
    "X-Snapshot-Updated-At": row.updated_at,
  };

  if (request?.headers.get("If-None-Match") === etag) {
    return new Response(null, { status: 304, headers });
  }

  if (row.body.startsWith("gz:")) {
    const gzipBytes = decodeBase64Bytes(row.body.slice(3));
    const jsonBody = await gunzipBytesToText(gzipBytes);
    return new Response(jsonBody, { status: 200, headers });
  }

  return new Response(row.body, { status: 200, headers });
}

export async function handleGetAnalytics(request: Request, env: WorkerEnv): Promise<Response> {
  const row = await env.DB.prepare(`SELECT body, updated_at FROM snapshots WHERE key = ?`)
    .bind(ANALYTICS_SNAPSHOT_KEY)
    .first<{ body: string; updated_at: string }>();

  if (!row) {
    return jsonResponse({ error: "analytics_not_found" }, 404, {
      "Cache-Control": "no-store",
    });
  }

  const etag = `"analytics-${row.updated_at}"`;
  const headers: Record<string, string> = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "private, no-cache",
    ETag: etag,
    "X-Snapshot-Updated-At": row.updated_at,
  };

  if (request.headers.get("If-None-Match") === etag) {
    return new Response(null, { status: 304, headers });
  }

  if (row.body.startsWith("gz:")) {
    const gzipBytes = decodeBase64Bytes(row.body.slice(3));
    const jsonBody = await gunzipBytesToText(gzipBytes);
    return new Response(jsonBody, { status: 200, headers });
  }

  return new Response(row.body, { status: 200, headers });
}

export async function handleGetListing(adId: string, env: WorkerEnv): Promise<Response> {
  const listing = await env.DB.prepare(`SELECT * FROM listings WHERE ad_id = ?`)
    .bind(adId)
    .first<Record<string, unknown>>();

  if (!listing) {
    return jsonResponse({ error: "listing_not_found" }, 404);
  }

  const clusterId = String(listing.cluster_id ?? "");

  const [historyRes, siblingsRes, verdict] = await Promise.all([
    env.DB.prepare(
      `SELECT observed_at, prev_price_usd, new_price_usd, delta_usd, delta_pct, is_alert_worthy
       FROM listing_price_history
       WHERE ad_id = ?
       ORDER BY observed_at DESC
       LIMIT 50`,
    )
      .bind(adId)
      .all(),
    env.DB.prepare(
      `SELECT ad_id, source, ad_link, price_usd, status, company_ad, first_seen_at, last_seen_at
       FROM listings
       WHERE cluster_id = ? AND ad_id != ?
       ORDER BY price_usd ASC`,
    )
      .bind(clusterId, adId)
      .all(),
    env.DB.prepare(`SELECT * FROM ai_verdicts WHERE ad_id = ?`).bind(adId).first(),
  ]);

  return jsonResponse({
    listing,
    price_history: historyRes.results,
    cluster_siblings: siblingsRes.results,
    ai_verdict: verdict ?? null,
  });
}
