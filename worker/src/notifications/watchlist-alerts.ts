import {
  matchesWatchedAddress,
  normalizeMinskAddress,
  type IngestListingDelta,
  type IngestPriceEvent,
  type WatchlistItem,
} from "@metr-by/shared";
import {
  findSentNotificationKeys,
  notificationDedupKey,
  recordSentNotifications,
  type WatchlistNotificationInsert,
} from "../db/watchlist.js";
import type { WorkerEnv } from "../env.js";
import {
  formatDigestAlertHtml,
  formatSingleAlertHtml,
  sendTelegramMessage,
  TELEGRAM_MAX_INDIVIDUAL_EVENTS,
  type WatchlistAlertEvent,
} from "./telegram.js";

interface ListingRowFallback {
  readonly ad_id: string;
  readonly source: "kufar" | "realt";
  readonly ad_link: string;
  readonly address: string | null;
  readonly apartment_complex?: string | null;
  readonly yandex_building_key: string | null;
  readonly lat: number | null;
  readonly lon: number | null;
  readonly rooms: number;
  readonly area_total: number;
  readonly floor: number | null;
  readonly total_floors: number | null;
  readonly price_usd: number | null;
}

export interface WatchlistAlertInput {
  readonly watches: readonly WatchlistItem[];
  readonly newListings: readonly IngestListingDelta[];
  readonly allChunkListings: readonly IngestListingDelta[];
  readonly priceEvents: readonly IngestPriceEvent[];
}

export interface WatchlistAlertResult {
  readonly matched: number;
  readonly sent: number;
  readonly skippedUnconfigured: boolean;
}

async function lookupListingsBatch(
  db: D1Database,
  adIds: readonly string[],
): Promise<Map<string, ListingRowFallback>> {
  const out = new Map<string, ListingRowFallback>();
  if (adIds.length === 0) return out;

  const BATCH_SIZE = 75;
  for (let i = 0; i < adIds.length; i += BATCH_SIZE) {
    const batch = adIds.slice(i, i + BATCH_SIZE);
    const res = await db
      .prepare(
        `SELECT ad_id, source, ad_link, address, apartment_complex, yandex_building_key, lat, lon,
                rooms, area_total, floor, total_floors, price_usd
         FROM listings
         WHERE ad_id IN (SELECT value FROM json_each(?))`,
      )
      .bind(JSON.stringify(batch))
      .all<ListingRowFallback>();
    for (const row of res.results) {
      out.set(row.ad_id, row);
    }
  }
  return out;
}

export async function evaluateAndSendWatchlistAlerts(
  env: WorkerEnv,
  input: WatchlistAlertInput,
  fetcher: typeof fetch = fetch,
): Promise<WatchlistAlertResult> {
  if (input.watches.length === 0) {
    return { matched: 0, sent: 0, skippedUnconfigured: false };
  }

  const chunkById = new Map<string, IngestListingDelta>();
  for (const row of input.allChunkListings) {
    chunkById.set(row.ad_id, row);
  }

  const candidates: WatchlistAlertEvent[] = [];

  // 1. Evaluate newly discovered listings (pre-normalize address once per listing)
  for (const listing of input.newListings) {
    const preNorm = normalizeMinskAddress(listing.address);
    for (const watch of input.watches) {
      if (listing.first_seen_at < watch.created_at) {
        continue;
      }
      if (!matchesWatchedAddress(listing, watch, preNorm)) {
        continue;
      }
      candidates.push({
        watch_id: watch.id,
        watch_label: watch.label,
        ad_id: listing.ad_id,
        source: listing.source ?? "kufar",
        event_type: "new_listing",
        address: listing.address || watch.label,
        rooms: listing.rooms,
        area_total: listing.area_total,
        floor: listing.floor,
        total_floors: listing.total_floors,
        price_usd: listing.price_usd,
        delta_usd: null,
        delta_pct: null,
        ad_link: listing.ad_link,
      });
    }
  }

  // 2. Batch-lookup any price_events listings not present in the current chunk
  const qualifyingPriceEvents = input.priceEvents.filter((pe) => pe.delta_usd !== 0);
  if (qualifyingPriceEvents.length > 0) {
    const missingIds = [
      ...new Set(
        qualifyingPriceEvents
          .map((pe) => pe.ad_id)
          .filter((adId) => !chunkById.has(adId)),
      ),
    ];
    const fallbackById = await lookupListingsBatch(env.DB, missingIds);

    for (const pe of qualifyingPriceEvents) {
      const listing: ListingRowFallback | undefined =
        chunkById.get(pe.ad_id) ?? fallbackById.get(pe.ad_id);
      if (!listing) continue;

      const preNorm = normalizeMinskAddress(listing.address);
      for (const watch of input.watches) {
        if (!matchesWatchedAddress(listing, watch, preNorm)) {
          continue;
        }
        candidates.push({
          watch_id: watch.id,
          watch_label: watch.label,
          ad_id: listing.ad_id,
          source: listing.source ?? "kufar",
          event_type: "price_change",
          address: listing.address || watch.label,
          rooms: listing.rooms,
          area_total: listing.area_total,
          floor: listing.floor,
          total_floors: listing.total_floors,
          price_usd: pe.new_price_usd,
          delta_usd: pe.delta_usd,
          delta_pct: pe.delta_pct,
          ad_link: listing.ad_link,
        });
      }
    }
  }

  if (candidates.length === 0) {
    return { matched: 0, sent: 0, skippedUnconfigured: false };
  }

  // Deduplicate within the same batch first
  const uniqueCandidates: WatchlistAlertEvent[] = [];
  const seenKeys = new Set<string>();
  for (const ev of candidates) {
    const key = notificationDedupKey(ev);
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    uniqueCandidates.push(ev);
  }

  // Single batched D1 lookup against watchlist_notifications
  const alreadySentKeys = await findSentNotificationKeys(env.DB, uniqueCandidates);
  const unsent = uniqueCandidates.filter((ev) => !alreadySentKeys.has(notificationDedupKey(ev)));

  if (unsent.length === 0) {
    return { matched: candidates.length, sent: 0, skippedUnconfigured: false };
  }

  const botToken = env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = env.TELEGRAM_CHAT_ID?.trim();
  if (!botToken || !chatId) {
    console.log(`[watchlist] telegram unconfigured; skipping ${unsent.length} alert(s)`);
    return { matched: unsent.length, sent: 0, skippedUnconfigured: true };
  }

  const now = new Date().toISOString();
  const delivered: WatchlistNotificationInsert[] = [];

  if (unsent.length > TELEGRAM_MAX_INDIVIDUAL_EVENTS) {
    const digest = formatDigestAlertHtml(unsent);
    const ok = await sendTelegramMessage(botToken, chatId, digest, fetcher);
    if (ok) {
      for (const ev of unsent) {
        delivered.push({
          watch_id: ev.watch_id,
          ad_id: ev.ad_id,
          event_type: ev.event_type,
          price_usd: ev.price_usd,
          sent_at: now,
        });
      }
    }
  } else {
    for (const ev of unsent) {
      const text = formatSingleAlertHtml(ev);
      const ok = await sendTelegramMessage(botToken, chatId, text, fetcher);
      if (ok) {
        delivered.push({
          watch_id: ev.watch_id,
          ad_id: ev.ad_id,
          event_type: ev.event_type,
          price_usd: ev.price_usd,
          sent_at: now,
        });
      }
    }
  }

  if (delivered.length > 0) {
    await recordSentNotifications(env.DB, delivered);
  }

  return {
    matched: unsent.length,
    sent: delivered.length,
    skippedUnconfigured: false,
  };
}
