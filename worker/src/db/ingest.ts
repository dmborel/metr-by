import type { IngestChunkRequest, IngestChunkResponse, IngestListingDelta, WatchlistItem } from "@metr-by/shared";
import type { WorkerEnv } from "../env.js";
import { listWatchlist } from "./watchlist.js";
import { rebuildSnapshotsFromD1 } from "./snapshots.js";
import { evaluateAndSendWatchlistAlerts } from "../notifications/watchlist-alerts.js";

const BATCH_SIZE = 75;

function chunkArray<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

export async function ingestChunk(
  db: D1Database,
  payload: IngestChunkRequest,
  env?: WorkerEnv,
): Promise<IngestChunkResponse> {
  const now = new Date().toISOString();
  let listingsUpserted = 0;
  let priceEventsInserted = 0;
  let snapshotsUpdated = 0;
  let listingsInactivated = 0;

  // 0. Load watchlist (if table exists) and capture truly new ad_ids before upsert
  let watches: WatchlistItem[] = [];
  const newListings: IngestListingDelta[] = [];
  if (env && (payload.listings.length > 0 || payload.price_events.length > 0)) {
    try {
      watches = await listWatchlist(db);
    } catch {
      watches = [];
    }
  }

  if (watches.length > 0 && payload.listings.length > 0) {
    const existingIds = new Set<string>();
    for (const batch of chunkArray(payload.listings, BATCH_SIZE)) {
      const adIds = batch.map((l) => l.ad_id);
      const res = await db
        .prepare(`SELECT ad_id FROM listings WHERE ad_id IN (SELECT value FROM json_each(?))`)
        .bind(JSON.stringify(adIds))
        .all<{ ad_id: string }>();
      for (const row of res.results) {
        existingIds.add(row.ad_id);
      }
    }
    for (const listing of payload.listings) {
      if (!existingIds.has(listing.ad_id)) {
        newListings.push(listing);
      }
    }
  }

  // 1. Batch upsert listings via json_each(?) (50-100 rows per SQL statement)
  for (const batch of chunkArray(payload.listings, BATCH_SIZE)) {
    const sql = `
      INSERT INTO listings (
        ad_id, source, ad_link, cluster_id, status, price_usd, price_byn, currency, first_price_usd,
        rooms, area_total, area_snb, area_living, area_kitchen, floor, total_floors,
        year_built, is_new_build, is_business_apartment, house_type, flat_repair, ceiling_height, balcony, bathroom,
        district, microdistrict, apartment_complex, distance_to_center_km,
        address, yandex_building_key,
        lat, lon, metro_station, metro_walk_min, subject, body_short,
        cover_image_path, image_paths_json, company_ad, account_id, seller_name, trademark, vat_number,
        deal_score, peer_discount_pct, gross_yield_pct, payback_years,
        list_time, first_seen_at, last_seen_at, consecutive_misses, payload_hash
      )
      SELECT
        json_extract(value, '$.ad_id'),
        COALESCE(json_extract(value, '$.source'), 'kufar'),
        json_extract(value, '$.ad_link'),
        json_extract(value, '$.cluster_id'),
        COALESCE(json_extract(value, '$.status'), 'active'),
        json_extract(value, '$.price_usd'),
        json_extract(value, '$.price_byn'),
        json_extract(value, '$.currency'),
        COALESCE(json_extract(value, '$.first_price_usd'), json_extract(value, '$.price_usd')),
        json_extract(value, '$.rooms'),
        json_extract(value, '$.area_total'),
        json_extract(value, '$.area_snb'),
        json_extract(value, '$.area_living'),
        json_extract(value, '$.area_kitchen'),
        json_extract(value, '$.floor'),
        json_extract(value, '$.total_floors'),
        json_extract(value, '$.year_built'),
        CASE WHEN json_extract(value, '$.is_new_build') THEN 1 ELSE 0 END,
        CASE WHEN json_extract(value, '$.is_business_apartment') THEN 1 ELSE 0 END,
        json_extract(value, '$.house_type'),
        json_extract(value, '$.flat_repair'),
        json_extract(value, '$.ceiling_height'),
        json_extract(value, '$.balcony'),
        json_extract(value, '$.bathroom'),
        json_extract(value, '$.district'),
        json_extract(value, '$.microdistrict'),
        json_extract(value, '$.apartment_complex'),
        json_extract(value, '$.distance_to_center_km'),
        json_extract(value, '$.address'),
        json_extract(value, '$.yandex_building_key'),
        json_extract(value, '$.lat'),
        json_extract(value, '$.lon'),
        json_extract(value, '$.metro_station'),
        json_extract(value, '$.metro_walk_min'),
        json_extract(value, '$.subject'),
        json_extract(value, '$.body_short'),
        json_extract(value, '$.cover_image_path'),
        json_extract(value, '$.image_paths_json'),
        CASE WHEN json_extract(value, '$.company_ad') THEN 1 ELSE 0 END,
        json_extract(value, '$.account_id'),
        json_extract(value, '$.seller_name'),
        json_extract(value, '$.trademark'),
        json_extract(value, '$.vat_number'),
        json_extract(value, '$.deal_score'),
        json_extract(value, '$.peer_discount_pct'),
        json_extract(value, '$.gross_yield_pct'),
        json_extract(value, '$.payback_years'),
        json_extract(value, '$.list_time'),
        json_extract(value, '$.first_seen_at'),
        json_extract(value, '$.last_seen_at'),
        0,
        json_extract(value, '$.payload_hash')
      FROM json_each(?)
      WHERE true
      ON CONFLICT(ad_id) DO UPDATE SET
        source = excluded.source,
        ad_link = excluded.ad_link,
        cluster_id = excluded.cluster_id,
        status = excluded.status,
        price_usd = excluded.price_usd,
        price_byn = excluded.price_byn,
        currency = excluded.currency,
        first_price_usd = COALESCE(excluded.first_price_usd, listings.first_price_usd),
        rooms = excluded.rooms,
        area_total = excluded.area_total,
        area_snb = excluded.area_snb,
        area_living = excluded.area_living,
        area_kitchen = excluded.area_kitchen,
        floor = excluded.floor,
        total_floors = excluded.total_floors,
        year_built = excluded.year_built,
        is_new_build = excluded.is_new_build,
        is_business_apartment = excluded.is_business_apartment,
        house_type = excluded.house_type,
        flat_repair = excluded.flat_repair,
        ceiling_height = excluded.ceiling_height,
        balcony = excluded.balcony,
        bathroom = excluded.bathroom,
        district = excluded.district,
        microdistrict = excluded.microdistrict,
        apartment_complex = excluded.apartment_complex,
        distance_to_center_km = excluded.distance_to_center_km,
        address = excluded.address,
        yandex_building_key = excluded.yandex_building_key,
        lat = excluded.lat,
        lon = excluded.lon,
        metro_station = excluded.metro_station,
        metro_walk_min = excluded.metro_walk_min,
        subject = excluded.subject,
        body_short = excluded.body_short,
        cover_image_path = excluded.cover_image_path,
        image_paths_json = excluded.image_paths_json,
        company_ad = excluded.company_ad,
        account_id = excluded.account_id,
        seller_name = excluded.seller_name,
        trademark = excluded.trademark,
        vat_number = excluded.vat_number,
        deal_score = excluded.deal_score,
        peer_discount_pct = excluded.peer_discount_pct,
        gross_yield_pct = excluded.gross_yield_pct,
        payback_years = excluded.payback_years,
        list_time = excluded.list_time,
        first_seen_at = MIN(listings.first_seen_at, excluded.first_seen_at),
        last_seen_at = excluded.last_seen_at,
        consecutive_misses = 0,
        inactive_at = NULL,
        payload_hash = excluded.payload_hash
    `;
    await db.prepare(sql).bind(JSON.stringify(batch)).run();
    listingsUpserted += batch.length;
  }

  // 2. Batch upsert clusters
  for (const batch of chunkArray(payload.clusters, BATCH_SIZE)) {
    const sql = `
      INSERT INTO clusters (
        cluster_id, canonical_ad_id, first_seen_at, member_count,
        min_price_usd, max_price_usd, updated_at
      )
      SELECT
        json_extract(value, '$.cluster_id'),
        json_extract(value, '$.canonical_ad_id'),
        json_extract(value, '$.first_seen_at'),
        json_extract(value, '$.member_count'),
        json_extract(value, '$.min_price_usd'),
        json_extract(value, '$.max_price_usd'),
        json_extract(value, '$.updated_at')
      FROM json_each(?)
      WHERE true
      ON CONFLICT(cluster_id) DO UPDATE SET
        canonical_ad_id = excluded.canonical_ad_id,
        first_seen_at = MIN(clusters.first_seen_at, excluded.first_seen_at),
        member_count = excluded.member_count,
        min_price_usd = excluded.min_price_usd,
        max_price_usd = excluded.max_price_usd,
        updated_at = excluded.updated_at
    `;
    await db.prepare(sql).bind(JSON.stringify(batch)).run();
  }

  // 3. Insert price history events (idempotent: skip duplicates by observed_at or same-day new_price_usd)
  for (const batch of chunkArray(payload.price_events, BATCH_SIZE)) {
    const sql = `
      INSERT INTO listing_price_history (
        ad_id, cluster_id, observed_at, prev_price_usd, new_price_usd,
        delta_usd, delta_pct, is_alert_worthy
      )
      SELECT
        json_extract(value, '$.ad_id'),
        json_extract(value, '$.cluster_id'),
        json_extract(value, '$.observed_at'),
        json_extract(value, '$.prev_price_usd'),
        json_extract(value, '$.new_price_usd'),
        json_extract(value, '$.delta_usd'),
        json_extract(value, '$.delta_pct'),
        CASE WHEN json_extract(value, '$.is_alert_worthy') THEN 1 ELSE 0 END
      FROM json_each(?)
      WHERE NOT EXISTS (
        SELECT 1 FROM listing_price_history h
        WHERE h.ad_id = json_extract(value, '$.ad_id')
          AND (
            h.observed_at = json_extract(value, '$.observed_at')
            OR (
              h.new_price_usd = json_extract(value, '$.new_price_usd')
              AND ABS(julianday(h.observed_at) - julianday(json_extract(value, '$.observed_at'))) < 1.0
            )
          )
      )
    `;
    const res = await db.prepare(sql).bind(JSON.stringify(batch)).run();
    priceEventsInserted += Number(res.meta?.changes ?? batch.length);
  }

  // 4. Upsert AI verdicts
  for (const batch of chunkArray(payload.ai_verdicts, BATCH_SIZE)) {
    const sql = `
      INSERT INTO ai_verdicts (
        ad_id, payload_hash, model, verdict, summary,
        pros_json, cons_json, red_flags_json, renovation_tier, analyzed_at
      )
      SELECT
        json_extract(value, '$.ad_id'),
        json_extract(value, '$.payload_hash'),
        json_extract(value, '$.model'),
        json_extract(value, '$.verdict'),
        json_extract(value, '$.summary'),
        json_extract(value, '$.pros'),
        json_extract(value, '$.cons'),
        json_extract(value, '$.red_flags'),
        json_extract(value, '$.renovation_tier'),
        json_extract(value, '$.analyzed_at')
      FROM json_each(?)
      WHERE true
      ON CONFLICT(ad_id) DO UPDATE SET
        payload_hash = excluded.payload_hash,
        model = excluded.model,
        verdict = excluded.verdict,
        summary = excluded.summary,
        pros_json = excluded.pros_json,
        cons_json = excluded.cons_json,
        red_flags_json = excluded.red_flags_json,
        renovation_tier = excluded.renovation_tier,
        analyzed_at = excluded.analyzed_at
    `;
    await db.prepare(sql).bind(JSON.stringify(batch)).run();
  }

  // 5. Upsert rent benchmarks if provided
  if (payload.rent_benchmarks && payload.rent_benchmarks.length > 0) {
    const sql = `
      INSERT INTO rent_benchmarks (
        district, rooms, median_rent_usd, median_rent_per_m2, sample_size, updated_at
      )
      SELECT
        json_extract(value, '$.district'),
        json_extract(value, '$.rooms'),
        json_extract(value, '$.median_rent_usd'),
        json_extract(value, '$.median_rent_per_m2'),
        json_extract(value, '$.sample_size'),
        json_extract(value, '$.updated_at')
      FROM json_each(?)
      WHERE true
      ON CONFLICT(district, rooms) DO UPDATE SET
        median_rent_usd = excluded.median_rent_usd,
        median_rent_per_m2 = excluded.median_rent_per_m2,
        sample_size = excluded.sample_size,
        updated_at = excluded.updated_at
    `;
    await db.prepare(sql).bind(JSON.stringify(payload.rent_benchmarks)).run();
  }

  // 6. Upsert snapshots if provided
  if (payload.snapshots && payload.snapshots.length > 0) {
    for (const snap of payload.snapshots) {
      await db
        .prepare(
          `INSERT INTO snapshots (key, body, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at`,
        )
        .bind(snap.key, snap.body, snap.updated_at)
        .run();
      snapshotsUpdated++;
    }
  }

  // 7. Reconcile consecutive_misses STRICTLY on complete, healthy full_sharded final chunk
  const canIncrementMisses =
    payload.is_final_chunk &&
    payload.run_type === "full_sharded" &&
    payload.status === "ok" &&
    payload.shards_expected > 0 &&
    payload.shards_completed === payload.shards_expected &&
    Array.isArray(payload.seen_ad_ids);

  if (canIncrementMisses && payload.seen_ad_ids) {
    const seenJson = JSON.stringify(payload.seen_ad_ids);
    const reconcileSource = payload.reconcile_source ?? "kufar";
    const sourceFilterSql = reconcileSource === "all" ? "" : " AND source = ?";
    const bindArgs = reconcileSource === "all" ? [seenJson] : [reconcileSource, seenJson];

    await db
      .prepare(
        `UPDATE listings
         SET consecutive_misses = 0
         WHERE status = 'active'
           AND consecutive_misses > 0${sourceFilterSql}
           AND ad_id IN (SELECT value FROM json_each(?))`,
      )
      .bind(...bindArgs)
      .run();

    await db
      .prepare(
        `UPDATE listings
         SET consecutive_misses = consecutive_misses + 1
         WHERE status = 'active'${sourceFilterSql}
           AND ad_id NOT IN (SELECT value FROM json_each(?))`,
      )
      .bind(...bindArgs)
      .run();

    const inactivatedAt = payload.finished_at ?? new Date().toISOString();
    const inactivatedStmt =
      reconcileSource === "all"
        ? db
            .prepare(
              `UPDATE listings
               SET status = 'inactive',
                   inactive_at = ?
               WHERE status = 'active'
                 AND consecutive_misses >= 3`,
            )
            .bind(inactivatedAt)
        : db
            .prepare(
              `UPDATE listings
               SET status = 'inactive',
                   inactive_at = ?
               WHERE status = 'active'
                 AND source = ?
                 AND consecutive_misses >= 3`,
            )
            .bind(inactivatedAt, reconcileSource);

    const inactivated = await inactivatedStmt.run();
    listingsInactivated = Number(inactivated.meta?.changes ?? 0);
  }

  // 8. Record/update sweep_runs audit entry
  await db
    .prepare(
      `INSERT INTO sweep_runs (
        run_id, run_type, status, shards_completed, shards_expected,
        ads_fetched, ads_upserted, started_at, finished_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(run_id) DO UPDATE SET
        status = excluded.status,
        shards_completed = excluded.shards_completed,
        shards_expected = excluded.shards_expected,
        ads_fetched = MAX(sweep_runs.ads_fetched, excluded.ads_fetched),
        ads_upserted = sweep_runs.ads_upserted + excluded.ads_upserted,
        finished_at = COALESCE(excluded.finished_at, sweep_runs.finished_at)`,
    )
    .bind(
      payload.run_id,
      payload.run_type,
      payload.status,
      payload.shards_completed,
      payload.shards_expected,
      payload.ads_fetched,
      listingsUpserted,
      payload.started_at ?? now,
      payload.is_final_chunk ? (payload.finished_at ?? now) : null,
    )
    .run();

  // 8b. Rebuild combined snapshots from D1 on hybrid single-source final chunk
  if (payload.is_final_chunk && payload.rebuild_snapshots) {
    snapshotsUpdated += await rebuildSnapshotsFromD1(db, payload.finished_at ?? now);
  }

  // 9. Dispatch watchlist Telegram notifications (never fail ingest on Telegram error; skip historical backfills)
  const livePriceEvents = payload.price_events.filter((e) => !e.is_backfill);
  if (env && watches.length > 0 && (newListings.length > 0 || livePriceEvents.length > 0)) {
    try {
      await evaluateAndSendWatchlistAlerts(env, {
        watches,
        newListings,
        allChunkListings: payload.listings,
        priceEvents: livePriceEvents,
      });
    } catch (err) {
      console.error("[watchlist] alert dispatch failed:", err);
    }
  }

  return {
    ok: true,
    run_id: payload.run_id,
    listings_upserted: listingsUpserted,
    price_events_inserted: priceEventsInserted,
    snapshots_updated: snapshotsUpdated,
    listings_inactivated: listingsInactivated,
  };
}
