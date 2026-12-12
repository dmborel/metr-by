export interface WorkerEnv {
  readonly DB: D1Database;
  readonly INTERNAL_INGEST_TOKEN: string;
  readonly ASSETS?: Fetcher;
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
