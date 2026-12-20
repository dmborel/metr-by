const GOOGLE_JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const JWKS_CACHE_TTL_MS = 60 * 60 * 1000;
const CLOCK_SKEW_SEC = 60;

interface GoogleJwk extends JsonWebKey {
  readonly kid?: string;
}

interface GoogleJwksResponse {
  readonly keys?: readonly GoogleJwk[];
}

interface JwtHeader {
  readonly alg?: string;
  readonly kid?: string;
}

interface GoogleIdTokenClaims {
  readonly iss?: string;
  readonly aud?: string;
  readonly email?: string;
  readonly email_verified?: boolean | string;
  readonly exp?: number;
  readonly iat?: number;
}

let cachedJwks: { keys: readonly GoogleJwk[]; expiresAt: number } | null = null;

export function clearGoogleJwksCache(): void {
  cachedJwks = null;
}

function base64UrlToBytes(segment: string): Uint8Array {
  const normalized = segment.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function parseJsonSegment<T>(segment: string): T | null {
  try {
    const text = new TextDecoder().decode(base64UrlToBytes(segment));
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

async function fetchGoogleJwks(
  fetcher: typeof fetch,
  forceRefresh: boolean,
): Promise<readonly GoogleJwk[]> {
  const now = Date.now();
  if (!forceRefresh && cachedJwks && cachedJwks.expiresAt > now) {
    return cachedJwks.keys;
  }
  const res = await fetcher(GOOGLE_JWKS_URL, {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    return cachedJwks?.keys ?? [];
  }
  const body = (await res.json()) as GoogleJwksResponse;
  const keys = Array.isArray(body.keys) ? body.keys : [];
  if (keys.length > 0) {
    cachedJwks = { keys, expiresAt: now + JWKS_CACHE_TTL_MS };
  }
  return keys;
}

/**
 * Verifies a Google-signed OIDC ID Token (RS256) minted by GCP Cloud Run
 * Metadata Server or GitHub Actions Workload Identity Federation.
 */
export async function verifyGoogleIdToken(
  token: string,
  expectedEmail: string,
  expectedAudience: string,
  fetcher: typeof fetch = fetch,
  nowMs: number = Date.now(),
): Promise<boolean> {
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const [headerSeg, payloadSeg, sigSeg] = parts as [string, string, string];

  const header = parseJsonSegment<JwtHeader>(headerSeg);
  if (!header || header.alg !== "RS256" || !header.kid) return false;

  const claims = parseJsonSegment<GoogleIdTokenClaims>(payloadSeg);
  if (!claims) return false;

  const validIssuer =
    claims.iss === "https://accounts.google.com" || claims.iss === "accounts.google.com";
  if (!validIssuer) return false;

  const normalizedAud = expectedAudience.replace(/\/+$/, "");
  const claimAud = (claims.aud ?? "").replace(/\/+$/, "");
  if (claimAud !== normalizedAud) return false;

  const emailVerified = claims.email_verified === true || claims.email_verified === "true";
  if (!emailVerified) return false;
  if ((claims.email ?? "").toLowerCase() !== expectedEmail.trim().toLowerCase()) return false;

  const nowSec = Math.floor(nowMs / 1000);
  if (typeof claims.exp !== "number" || claims.exp <= nowSec - CLOCK_SKEW_SEC) return false;
  if (typeof claims.iat === "number" && claims.iat > nowSec + CLOCK_SKEW_SEC) return false;

  let keys = await fetchGoogleJwks(fetcher, false);
  let jwk = keys.find((k) => k.kid === header.kid && k.kty === "RSA");
  if (!jwk) {
    keys = await fetchGoogleJwks(fetcher, true);
    jwk = keys.find((k) => k.kid === header.kid && k.kty === "RSA");
  }
  if (!jwk) return false;

  try {
    const key = await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
    const signedData = new TextEncoder().encode(`${headerSeg}.${payloadSeg}`);
    const signature = base64UrlToBytes(sigSeg);
    return await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, signature, signedData);
  } catch {
    return false;
  }
}
