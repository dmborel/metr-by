import {
  DEFAULT_AREA_WATCHLIST_RADIUS_M,
  DEFAULT_WATCHLIST_RADIUS_M,
  normalizeMinskAddress,
  type CreateWatchlistRequest,
  type WatchlistItem,
} from "@metr-by/shared";

export type WatchlistEventType = "new_listing" | "price_change";

export interface WatchlistNotificationInsert {
  readonly watch_id: string;
  readonly ad_id: string;
  readonly event_type: WatchlistEventType;
  readonly price_usd: number | null;
  readonly sent_at: string;
}

export async function listWatchlist(db: D1Database): Promise<WatchlistItem[]> {
  const res = await db
    .prepare(
      `SELECT id, label, street_norm, house_norm, yandex_building_key, lat, lon, radius_m, created_at
       FROM address_watchlist
       ORDER BY created_at DESC`,
    )
    .all<WatchlistItem>();
  return res.results;
}

export async function findWatchlistByStreetHouse(
  db: D1Database,
  streetNorm: string,
  houseNorm: string | null,
): Promise<WatchlistItem | null> {
  return db
    .prepare(
      `SELECT id, label, street_norm, house_norm, yandex_building_key, lat, lon, radius_m, created_at
       FROM address_watchlist
       WHERE street_norm = ? AND COALESCE(house_norm, '') = ?
       LIMIT 1`,
    )
    .bind(streetNorm, houseNorm ?? "")
    .first<WatchlistItem>();
}

export async function createWatchlistItem(
  db: D1Database,
  input: CreateWatchlistRequest,
): Promise<{ item: WatchlistItem; created: boolean } | { error: "invalid_address" }> {
  const norm = normalizeMinskAddress(input.label);
  const hasGeo = input.lat != null && input.lon != null;
  const hasBuildingKey = Boolean(input.yandex_building_key);

  if (!norm.street_norm && !hasGeo && !hasBuildingKey) {
    return { error: "invalid_address" };
  }

  const streetNorm = norm.street_norm || input.label.trim().toLowerCase();
  const houseNorm = norm.house_norm;

  const existing = await findWatchlistByStreetHouse(db, streetNorm, houseNorm);
  if (existing) {
    return { item: existing, created: false };
  }

  const item: WatchlistItem = {
    id: crypto.randomUUID(),
    label: input.label.trim(),
    street_norm: streetNorm,
    house_norm: houseNorm,
    yandex_building_key: input.yandex_building_key ?? null,
    lat: input.lat ?? null,
    lon: input.lon ?? null,
    radius_m:
      input.radius_m ??
      (houseNorm === null ? DEFAULT_AREA_WATCHLIST_RADIUS_M : DEFAULT_WATCHLIST_RADIUS_M),
    created_at: new Date().toISOString(),
  };

  await db
    .prepare(
      `INSERT INTO address_watchlist (
         id, label, street_norm, house_norm, yandex_building_key, lat, lon, radius_m, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      item.id,
      item.label,
      item.street_norm,
      item.house_norm,
      item.yandex_building_key,
      item.lat,
      item.lon,
      item.radius_m,
      item.created_at,
    )
    .run();

  return { item, created: true };
}

export async function deleteWatchlistItem(db: D1Database, id: string): Promise<boolean> {
  const res = await db
    .prepare(`DELETE FROM address_watchlist WHERE id = ?`)
    .bind(id)
    .run();

  const deleted = Number(res.meta?.changes ?? 0) > 0;
  if (deleted) {
    await db
      .prepare(`DELETE FROM watchlist_notifications WHERE watch_id = ?`)
      .bind(id)
      .run();
  }
  return deleted;
}

export interface WatchlistNotificationKey {
  readonly watch_id: string;
  readonly ad_id: string;
  readonly event_type: WatchlistEventType;
  readonly price_usd: number | null;
}

export function notificationDedupKey(k: WatchlistNotificationKey): string {
  return `${k.watch_id}|${k.ad_id}|${k.event_type}|${k.price_usd ?? -1}`;
}

export async function findSentNotificationKeys(
  db: D1Database,
  keys: readonly WatchlistNotificationKey[],
): Promise<Set<string>> {
  const sent = new Set<string>();
  if (keys.length === 0) return sent;

  const BATCH_SIZE = 75;
  for (let i = 0; i < keys.length; i += BATCH_SIZE) {
    const batch = keys.slice(i, i + BATCH_SIZE).map((k) => ({
      watch_id: k.watch_id,
      ad_id: k.ad_id,
      event_type: k.event_type,
      price_key: k.price_usd ?? -1,
    }));

    const res = await db
      .prepare(
        `SELECT n.watch_id, n.ad_id, n.event_type, n.price_usd
         FROM watchlist_notifications n
         INNER JOIN json_each(?) j
           ON n.watch_id = json_extract(j.value, '$.watch_id')
          AND n.ad_id = json_extract(j.value, '$.ad_id')
          AND n.event_type = json_extract(j.value, '$.event_type')
          AND COALESCE(n.price_usd, -1) = json_extract(j.value, '$.price_key')`,
      )
      .bind(JSON.stringify(batch))
      .all<WatchlistNotificationKey>();

    for (const row of res.results) {
      sent.add(notificationDedupKey(row));
    }
  }
  return sent;
}

export async function hasSentNotification(
  db: D1Database,
  watchId: string,
  adId: string,
  eventType: WatchlistEventType,
  priceUsd: number | null,
): Promise<boolean> {
  const keys = await findSentNotificationKeys(db, [
    { watch_id: watchId, ad_id: adId, event_type: eventType, price_usd: priceUsd },
  ]);
  return keys.has(
    notificationDedupKey({
      watch_id: watchId,
      ad_id: adId,
      event_type: eventType,
      price_usd: priceUsd,
    }),
  );
}

export async function recordSentNotifications(
  db: D1Database,
  records: readonly WatchlistNotificationInsert[],
): Promise<void> {
  if (records.length === 0) return;

  const BATCH_SIZE = 75;
  for (let i = 0; i < records.length; i += BATCH_SIZE) {
    const batch = records.slice(i, i + BATCH_SIZE);
    await db
      .prepare(
        `INSERT OR IGNORE INTO watchlist_notifications (
           watch_id, ad_id, event_type, price_usd, sent_at
         )
         SELECT
           json_extract(value, '$.watch_id'),
           json_extract(value, '$.ad_id'),
           json_extract(value, '$.event_type'),
           json_extract(value, '$.price_usd'),
           json_extract(value, '$.sent_at')
         FROM json_each(?)`,
      )
      .bind(JSON.stringify(batch))
      .run();
  }
}
