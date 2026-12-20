export interface WorkerEnv {
  readonly DB: D1Database;
  readonly INTERNAL_INGEST_TOKEN?: string;
  readonly INTERNAL_OIDC_EMAIL?: string;
  readonly INTERNAL_OIDC_AUDIENCE?: string;
  readonly ASSETS?: Fetcher;
  readonly TELEGRAM_BOT_TOKEN?: string;
  readonly TELEGRAM_CHAT_ID?: string;
  readonly WATCHLIST_ADMIN_TOKEN?: string;
  readonly MS_CLIENT_ID?: string;
  readonly MS_CLIENT_SECRET?: string;
  readonly MS_TENANT?: string;
  readonly ALLOWED_EMAIL?: string;
  readonly AUTH_SESSION_SECRET?: string;
}

export async function timingSafeEquals(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(a)),
    crypto.subtle.digest("SHA-256", enc.encode(b)),
  ]);
  const bytesA = new Uint8Array(hashA);
  const bytesB = new Uint8Array(hashB);
  let diff = 0;
  for (let i = 0; i < bytesA.length; i++) {
    diff |= bytesA[i]! ^ bytesB[i]!;
  }
  return diff === 0;
}

export function jsonResponse(body: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...extraHeaders,
    },
  });
}
