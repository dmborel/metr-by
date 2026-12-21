import { z } from "zod";
import { kufarThumbUrl, type IngestAiVerdict, type IngestListingDelta } from "@metr-by/shared";
import { KUFAR_HEADERS } from "../kufar/client.js";

const GEMINI_MODEL = "gemini-2.5-flash";
const MAX_SHORTLIST_DEALS = 35;
const MIN_SHORTLIST_SCORE = 75;

const GeminiOutputSchema = z.object({
  verdict: z.enum(["strong_buy", "good_deal", "fair", "caution", "avoid"]),
  summary: z.string(),
  pros: z.array(z.string()).default([]),
  cons: z.array(z.string()).default([]),
  red_flags: z.array(z.string()).default([]),
  renovation_tier: z.enum(["shell", "needs_work", "livable", "modern", "designer", "unknown"]),
});

async function fetchImageBase64(path: string): Promise<string | null> {
  try {
    const res = await fetch(kufarThumbUrl(path), {
      headers: KUFAR_HEADERS,
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.toString("base64");
  } catch {
    return null;
  }
}

export async function analyzeShortlistedDeals(
  listings: readonly IngestListingDelta[],
  options: { readonly apiKey: string | null; readonly skipAi: boolean },
): Promise<IngestAiVerdict[]> {
  if (options.skipAi || !options.apiKey) {
    console.log("[gemini] skipping AI shortlist analysis (unconfigured or --skip-ai)");
    return [];
  }

  const candidates = listings
    .filter((l) => l.status === "active" && l.deal_score >= MIN_SHORTLIST_SCORE && l.price_usd !== null)
    .sort((a, b) => b.deal_score - a.deal_score)
    .slice(0, MAX_SHORTLIST_DEALS);

  if (candidates.length === 0) {
    return [];
  }

  const verdicts: IngestAiVerdict[] = [];
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${encodeURIComponent(options.apiKey)}`;

  for (const deal of candidates) {
    try {
      const imagePaths: string[] = JSON.parse(deal.image_paths_json);
      const thumbParts: Array<{ inline_data: { mime_type: string; data: string } }> = [];
      for (const path of imagePaths.slice(0, 4)) {
        const b64 = await fetchImageBase64(path);
        if (b64) {
          thumbParts.push({ inline_data: { mime_type: "image/jpeg", data: b64 } });
        }
      }

      const prompt = [
        "Analyze this Minsk apartment listing and return strict JSON with keys:",
        'verdict ("strong_buy"|"good_deal"|"fair"|"caution"|"avoid"), summary, pros[], cons[], red_flags[], renovation_tier ("shell"|"needs_work"|"livable"|"modern"|"designer"|"unknown").',
        `Listing: ${deal.rooms}k, ${deal.area_total}m2, floor ${deal.floor}/${deal.total_floors ?? "?"}, year ${deal.year_built ?? "?"}, $${deal.price_usd}, score ${deal.deal_score}, district ${deal.district ?? "?"}, metro ${deal.metro_station ?? "?"} (${deal.metro_walk_min ?? "?"} min).`,
        `Title: ${deal.subject}`,
        deal.body_short ? `Description: ${deal.body_short}` : "",
      ]
        .filter(Boolean)
        .join("\n");

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }, ...thumbParts] }],
          generationConfig: { responseMimeType: "application/json" },
        }),
        signal: AbortSignal.timeout(30_000),
      });

      if (!res.ok) continue;
      const json = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = json.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!text) continue;

      const parsed = GeminiOutputSchema.safeParse(JSON.parse(text));
      if (!parsed.success) continue;

      verdicts.push({
        ad_id: deal.ad_id,
        payload_hash: deal.payload_hash,
        model: GEMINI_MODEL,
        ...parsed.data,
        analyzed_at: new Date().toISOString(),
      });
    } catch (err) {
      console.warn(
        `[gemini] failed to analyze ad_id=${deal.ad_id}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  return verdicts;
}
