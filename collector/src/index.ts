import {
  asUsdDollars,
  buildRealtBackfillHistory,
  computeDealScore,
  evaluatePriceChange,
  isLikelyPricingMistake,
  isValidMarketPpsm,
  type IngestListingDelta,
  type IngestPriceEvent,
  type ListingStateEntry,
  type RealtBootstrapLookups,
  type RentBenchmark,
  type RoomCount,
  type SweepRunType,
} from "@metr-by/shared";
import { parseCollectorConfig } from "./config.js";
import {
  FULL_SALE_SHARDS,
  INCREMENTAL_SALE_SHARDS,
  WEEKLY_RENT_SHARDS,
} from "./kufar/shards.js";
import { sweepShard, type RawFetchedAd } from "./kufar/client.js";
import { backfillRealtPriceHistories, sweepRealtMinsk } from "./realt/client.js";
import { computeRentBenchmarks, lookupRentPerM2 } from "./analytics/rent.js";
import { findTier1CandidatePairs } from "./dedup/tier1.js";
import { verifyTier2Pairs } from "./dedup/tier2.js";
import { buildClusters } from "./dedup/cluster.js";
import { runDedupSync } from "./dedup/sync.js";
import { buildAllSnapshots } from "./analytics/snapshots.js";
import { analyzeShortlistedDeals } from "./analytics/gemini.js";
import { runAnalyticsSync } from "./analytics/sync.js";
import { WorkerClient } from "./sinks/worker-client.js";
import {
  createWarehouseSink,
  type DailySnapshotArchiveRow,
  type RawChangelogArchiveRow,
} from "./sinks/warehouse.js";

function computePeerMedianPpsm(items: readonly RawFetchedAd[]): Map<string, number> {
  const groups = new Map<string, number[]>();
  for (const { listing } of items) {
    if (!isValidMarketPpsm(listing.price_usd, listing.area_total)) continue;
    const ppsm = listing.price_usd! / listing.area_total;
    const key = `${listing.district ?? "__all__"}:${listing.rooms}:${listing.is_new_build ? 1 : 0}:${listing.is_business_apartment ? 1 : 0}`;
    let arr = groups.get(key);
    if (!arr) {
      arr = [];
      groups.set(key, arr);
    }
    arr.push(ppsm);
  }

  const medians = new Map<string, number>();
  for (const [k, vals] of groups.entries()) {
    vals.sort((a, b) => a - b);
    const mid = Math.floor(vals.length / 2);
    medians.set(k, vals.length % 2 === 0 ? (vals[mid - 1]! + vals[mid]!) / 2 : vals[mid]!);
  }
  return medians;
}

async function main(): Promise<void> {
  const config = parseCollectorConfig();

  if (config.mode === "analytics") {
    const res = await runAnalyticsSync(config);
    console.log(
      `[analytics-sync] as_of=${res.payload.as_of_date} bytes=${res.bytes} pushed=${res.pushed}`,
    );
    return;
  }

  if (config.mode === "dedup") {
    await runDedupSync(config);
    return;
  }
  const startedAt = new Date().toISOString();
  const snapshotDate = startedAt.slice(0, 10);
  const runId = `${startedAt.replace(/[:.]/g, "-")}-${config.mode}`;

  const includeKufar = config.mode === "rent" || config.source === "kufar" || config.source === "all";
  const includeRealt = config.mode !== "rent" && (config.source === "realt" || config.source === "all");

  const shards =
    config.mode === "full"
      ? FULL_SALE_SHARDS
      : config.mode === "rent"
        ? WEEKLY_RENT_SHARDS
        : INCREMENTAL_SALE_SHARDS;

  const expectedUnits = (includeKufar ? shards.length : 0) + (includeRealt ? 1 : 0);

  const runType: SweepRunType =
    config.mode === "full"
      ? "full_sharded"
      : config.mode === "rent"
        ? "rent_weekly"
        : "incremental";

  console.log(
    `[collector] starting run_id=${runId} mode=${config.mode} source=${config.source} units=${expectedUnits} dryRun=${config.dryRun}`,
  );

  const workerClient = new WorkerClient(config.workerUrl, config.internalIngestToken);
  const priorStateByAd = new Map<string, ListingStateEntry>();
  let rentBenchmarks: RentBenchmark[] = [];

  if (!config.dryRun) {
    const state = await workerClient.fetchState();
    for (const entry of state.listings) {
      priorStateByAd.set(entry.ad_id, entry);
    }
    rentBenchmarks = state.rent_benchmarks as RentBenchmark[];
    console.log(
      `[collector] fetched worker state: active=${state.active_count} rent_benchmarks=${rentBenchmarks.length}`,
    );
  }

  // 1. Sweep configured sources politely
  const dedupedByAdId = new Map<string, RawFetchedAd>();
  let shardsCompleted = 0;
  let totalRawAds = 0;
  let totalSkipped = 0;
  let realtMetadata: RealtBootstrapLookups | null = null;

  if (includeKufar) {
    for (const shard of shards) {
      const res = await sweepShard(shard, { limitPages: config.limitPages });
      totalRawAds += res.adsRawCount;
      totalSkipped += res.adsSkipped;
      if (res.ok) {
        shardsCompleted++;
      } else {
        console.error(`[collector] shard=${shard.id} failed: ${res.error}`);
      }
      for (const item of res.items) {
        dedupedByAdId.set(item.listing.ad_id, item);
      }
      console.log(
        `[collector] shard=${shard.id} ok=${res.ok} pages=${res.pagesFetched} parsed=${res.items.length} skipped=${res.adsSkipped}`,
      );
    }
  }

  if (includeRealt) {
    const realtRes = await sweepRealtMinsk({
      limitPages: config.limitPages,
      sortByUpdated: config.mode === "inc",
    });
    realtMetadata = realtRes.lookups;
    totalRawAds += realtRes.adsRawCount;
    totalSkipped += realtRes.adsSkipped;
    if (realtRes.ok) {
      shardsCompleted++;
    } else {
      console.error(`[collector] realt failed: ${realtRes.error}`);
    }
    for (const item of realtRes.items) {
      dedupedByAdId.set(item.listing.ad_id, item);
    }
    console.log(
      `[collector] source=realt ok=${realtRes.ok} pages=${realtRes.pagesFetched} total_reported=${realtRes.totalReported} parsed=${realtRes.items.length} skipped=${realtRes.adsSkipped} fx_byn=${realtRes.lookups.fx_to_usd["933"]} enums_house=${Object.keys(realtRes.lookups.enums.houseType).length} enums_repair=${Object.keys(realtRes.lookups.enums.repairState).length}`,
    );
  }

  const status =
    shardsCompleted === expectedUnits ? "ok" : shardsCompleted > 0 ? "partial" : "failed";

  if (status === "failed") {
    console.error("[collector] all shards failed; aborting run");
    process.exit(1);
  }

  const fetchedItems = [...dedupedByAdId.values()];
  const finishedAt = new Date().toISOString();

  // 2. Rent sweep branch
  if (config.mode === "rent") {
    const computedRent = computeRentBenchmarks(
      fetchedItems.map((i) => i.listing),
      finishedAt,
    );
    console.log(`[collector] computed ${computedRent.length} rent benchmarks`);
    if (!config.dryRun) {
      await workerClient.pushAll({
        run_id: runId,
        run_type: runType,
        status,
        shards_completed: shardsCompleted,
        shards_expected: expectedUnits,
        reconcile_source: "kufar",
        ads_fetched: totalRawAds,
        started_at: startedAt,
        finished_at: finishedAt,
        listings: [],
        clusters: [],
        price_events: [],
        ai_verdicts: [],
        rent_benchmarks: computedRent,
      });
    }
    process.exit(status === "ok" ? 0 : 2);
  }

  // 3. Deduplication (Tier-1 + optional lazy Tier-2)
  // When --skip-images is set (e.g. separate Kufar/Realt sweeps before --mode=dedup),
  // preserve existing merged cluster_ids from Worker state instead of resetting them to singletons.
  const listings = fetchedItems.map((i) => i.listing);
  const priorFirstSeen = new Map<string, string>();
  for (const [adId, st] of priorStateByAd.entries()) {
    priorFirstSeen.set(adId, st.first_seen_at);
  }

  let clustering: ReturnType<typeof buildClusters>;
  if (config.skipImages) {
    const nowMs = Date.parse(finishedAt);
    const clusterIdByAd = new Map<string, string>();
    const cdomDaysByCluster = new Map<string, number>();
    const newSingletons: ReturnType<typeof buildClusters>["clusters"] = [];
    for (const l of listings) {
      const prior = priorStateByAd.get(l.ad_id);
      const cid = prior?.cluster_id || `c-${l.ad_id}`;
      const firstSeen = prior?.first_seen_at ?? finishedAt;
      const firstMs = Date.parse(firstSeen);
      const cdom = Number.isFinite(firstMs)
        ? Math.max(0, Math.floor((nowMs - firstMs) / 86_400_000))
        : 0;
      clusterIdByAd.set(l.ad_id, cid);
      cdomDaysByCluster.set(cid, Math.max(cdomDaysByCluster.get(cid) ?? 0, cdom));
      if (!prior) {
        newSingletons.push({
          cluster_id: cid,
          canonical_ad_id: l.ad_id,
          first_seen_at: firstSeen,
          member_count: 1,
          min_price_usd: l.price_usd,
          max_price_usd: l.price_usd,
          updated_at: finishedAt,
        });
      }
    }
    clustering = { clusterIdByAd, clusters: newSingletons, cdomDaysByCluster };
    console.log(
      `[collector] dedup: skipped (--skip-images), preserved prior cluster_ids (new_singletons=${newSingletons.length})`,
    );
  } else {
    const tier1Pairs = findTier1CandidatePairs(listings);
    const verifiedPairs = await verifyTier2Pairs(tier1Pairs);
    clustering = buildClusters(listings, verifiedPairs, priorFirstSeen, finishedAt);
    console.log(
      `[collector] dedup: tier1_pairs=${tier1Pairs.length} verified_pairs=${verifiedPairs.length} clusters=${clustering.clusters.length}`,
    );
  }

  // 3b. Selective Realt.by historical price-change backfill (polite ~1 req/sec, capped per run)
  const realtHistories =
    config.realtHistoryLimit > 0
      ? await backfillRealtPriceHistories(fetchedItems, priorStateByAd, {
          limit: config.realtHistoryLimit,
        })
      : new Map();
  if (realtHistories.size > 0) {
    console.log(
      `[collector] realt history backfill: enriched ${realtHistories.size} listings (cap=${config.realtHistoryLimit})`,
    );
  }

  // 4. FX-aware price history + Deal scoring + Delta computation
  const peerMedians = computePeerMedianPpsm(fetchedItems);
  const allScoredListings: IngestListingDelta[] = [];
  const deltaListings: IngestListingDelta[] = [];
  const priceEvents: IngestPriceEvent[] = [];
  const dailySnapshots: DailySnapshotArchiveRow[] = [];
  const rawChangelog: RawChangelogArchiveRow[] = [];

  for (const { listing, rawPayload } of fetchedItems) {
    const prior = priorStateByAd.get(listing.ad_id);
    const clusterId = clustering.clusterIdByAd.get(listing.ad_id) ?? `c-${listing.ad_id}`;
    const realtHistory = realtHistories.get(listing.ad_id);
    const backfill = realtHistory
      ? buildRealtBackfillHistory({
          adId: listing.ad_id,
          clusterId,
          currentPriceUsd: listing.price_usd,
          areaTotalM2: listing.area_total,
          history: realtHistory,
        })
      : null;

    let firstSeenAt = prior?.first_seen_at ?? finishedAt;
    let backfilledOrigin = false;
    if (backfill?.firstSeenAt && Date.parse(backfill.firstSeenAt) < Date.parse(firstSeenAt)) {
      firstSeenAt = backfill.firstSeenAt;
      backfilledOrigin = true;
    }

    const firstMs = Date.parse(firstSeenAt);
    const derivedCdom = Number.isFinite(firstMs)
      ? Math.max(0, Math.floor((Date.parse(finishedAt) - firstMs) / 86_400_000))
      : 0;
    const cdomDays = Math.max(clustering.cdomDaysByCluster.get(clusterId) ?? 0, derivedCdom);

    const peerKey = `${listing.district ?? "__all__"}:${listing.rooms}:${listing.is_new_build ? 1 : 0}:${listing.is_business_apartment ? 1 : 0}`;
    const peerMedianPpsm = peerMedians.get(peerKey) ?? null;
    const rentPerM2 = lookupRentPerM2(rentBenchmarks, listing.district, listing.rooms as RoomCount);

    const scoreRes = computeDealScore({
      priceUsd: listing.price_usd,
      areaTotalM2: listing.area_total,
      areaLivingM2: listing.area_living,
      floor: listing.floor,
      totalFloors: listing.total_floors,
      peerMedianPpsm,
      benchmarkRentPerM2: rentPerM2,
      metroWalkMin: listing.metro_walk_min,
      clusterCdomDays: cdomDays,
    });

    let priceChangedAboveDeadband = false;
    let resolvedFirstPriceUsd: number | null = prior?.first_price_usd ?? listing.price_usd;
    let rebasedFirstPrice = false;

    if (backfill?.firstPriceUsd !== null && backfill?.firstPriceUsd !== undefined) {
      if (resolvedFirstPriceUsd !== backfill.firstPriceUsd) {
        resolvedFirstPriceUsd = backfill.firstPriceUsd;
        rebasedFirstPrice = true;
      }
    }
    if (backfill && backfill.events.length > 0) {
      priceEvents.push(...backfill.events);
    }

    if (prior) {
      const stepMistake = isLikelyPricingMistake(
        prior.price_usd,
        listing.price_usd,
        listing.area_total,
      );
      const cumulativeMistake = isLikelyPricingMistake(
        prior.first_price_usd,
        listing.price_usd,
        listing.area_total,
      );

      if ((stepMistake || cumulativeMistake) && listing.price_usd !== null) {
        resolvedFirstPriceUsd = listing.price_usd;
        rebasedFirstPrice = prior.first_price_usd !== listing.price_usd;
      } else {
        const priceNullFlip = (prior.price_usd === null) !== (listing.price_usd === null);
        const priceEval = evaluatePriceChange(
          prior.price_usd !== null ? asUsdDollars(prior.price_usd) : null,
          listing.price_usd,
          prior.first_price_usd !== null ? asUsdDollars(prior.first_price_usd) : null,
        );
        priceChangedAboveDeadband = priceNullFlip || priceEval.shouldRecord;
        if (priceEval.shouldRecord && prior.price_usd !== null && listing.price_usd !== null) {
          priceEvents.push({
            ad_id: listing.ad_id,
            cluster_id: clusterId,
            observed_at: finishedAt,
            prev_price_usd: prior.price_usd,
            new_price_usd: listing.price_usd,
            delta_usd: priceEval.deltaUsd,
            delta_pct: priceEval.deltaPct,
            is_alert_worthy: priceEval.shouldAlert,
          });
        }
      }
    }

    const row: IngestListingDelta = {
      ad_id: listing.ad_id,
      source: listing.source,
      ad_link: listing.ad_link,
      cluster_id: clusterId,
      status: "active",
      price_usd: listing.price_usd,
      price_byn: listing.price_byn,
      currency: listing.currency,
      first_price_usd: resolvedFirstPriceUsd,
      rooms: listing.rooms,
      area_total: listing.area_total,
      area_snb: listing.area_snb,
      area_living: listing.area_living,
      area_kitchen: listing.area_kitchen,
      floor: listing.floor,
      total_floors: listing.total_floors,
      year_built: listing.year_built,
      is_new_build: listing.is_new_build,
      is_business_apartment: listing.is_business_apartment,
      house_type: listing.house_type,
      flat_repair: listing.flat_repair,
      ceiling_height: listing.ceiling_height,
      balcony: listing.balcony,
      bathroom: listing.bathroom,
      district: listing.district,
      microdistrict: listing.microdistrict,
      apartment_complex: listing.apartment_complex,
      distance_to_center_km: listing.distance_to_center_km,
      address: listing.address,
      yandex_building_key: listing.yandex_building_key,
      lat: listing.geo?.lat ?? null,
      lon: listing.geo?.lon ?? null,
      metro_station: listing.metro_station,
      metro_walk_min: listing.metro_walk_min,
      subject: listing.subject,
      body_short: listing.body_short,
      cover_image_path: listing.cover_image_path,
      image_paths_json: JSON.stringify(listing.image_paths),
      company_ad: listing.company_ad,
      account_id: listing.account_id,
      seller_name: listing.seller_name,
      trademark: listing.trademark,
      vat_number: listing.vat_number,
      deal_score: scoreRes.score,
      peer_discount_pct: scoreRes.peer_discount_pct,
      gross_yield_pct: scoreRes.gross_yield_pct,
      payback_years: scoreRes.payback_years,
      list_time: listing.list_time,
      first_seen_at: firstSeenAt,
      last_seen_at: finishedAt,
      payload_hash: listing.payload_hash,
    };

    allScoredListings.push(row);

    const needsUpsert =
      !prior ||
      prior.payload_hash !== listing.payload_hash ||
      prior.cluster_id !== clusterId ||
      priceChangedAboveDeadband ||
      rebasedFirstPrice ||
      backfilledOrigin;

    if (needsUpsert) {
      deltaListings.push(row);
      rawChangelog.push({
        observed_at: finishedAt,
        snapshot_date: snapshotDate,
        ad_id: listing.ad_id,
        source: listing.source,
        payload_hash: listing.payload_hash,
        raw_payload: rawPayload,
      });
    }

    dailySnapshots.push({
      snapshot_date: snapshotDate,
      ad_id: listing.ad_id,
      source: listing.source,
      cluster_id: clusterId,
      status: "active",
      price_usd: listing.price_usd,
      price_byn: listing.price_byn,
      currency: listing.currency,
      ppsm: listing.price_usd !== null ? Math.round(listing.price_usd / listing.area_total) : null,
      rooms: listing.rooms,
      area_total: listing.area_total,
      area_snb: listing.area_snb,
      area_living: listing.area_living,
      area_kitchen: listing.area_kitchen,
      floor: listing.floor,
      total_floors: listing.total_floors,
      year_built: listing.year_built,
      is_new_build: listing.is_new_build,
      is_business_apartment: listing.is_business_apartment,
      house_type: listing.house_type,
      flat_repair: listing.flat_repair,
      ceiling_height: listing.ceiling_height,
      balcony: listing.balcony,
      bathroom: listing.bathroom,
      district: listing.district,
      microdistrict: listing.microdistrict,
      apartment_complex: listing.apartment_complex,
      distance_to_center_km: listing.distance_to_center_km,
      address: listing.address,
      yandex_building_key: listing.yandex_building_key,
      lat: listing.geo?.lat ?? null,
      lon: listing.geo?.lon ?? null,
      metro_station: listing.metro_station,
      metro_walk_min: listing.metro_walk_min,
      company_ad: listing.company_ad,
      account_id: listing.account_id,
      seller_name: listing.seller_name,
      trademark: listing.trademark,
      vat_number: listing.vat_number,
      deal_score: scoreRes.score,
      peer_discount_pct: scoreRes.peer_discount_pct,
      gross_yield_pct: scoreRes.gross_yield_pct,
      payback_years: scoreRes.payback_years,
      cdom_days: cdomDays,
      first_seen_at: firstSeenAt,
      last_seen_at: finishedAt,
      payload_hash: listing.payload_hash,
    });
  }

  // 5. Optional Gemini 2.5 Flash shortlist analysis
  const aiVerdicts = await analyzeShortlistedDeals(allScoredListings, {
    apiKey: config.geminiApiKey,
    skipAi: config.skipAi,
  });
  const aiVerdictMap = new Map<string, string>(aiVerdicts.map((v) => [v.ad_id, v.verdict]));

  // 6. Build compact columnar snapshots
  const snapshots = buildAllSnapshots(
    allScoredListings,
    clustering.cdomDaysByCluster,
    aiVerdictMap,
    priceEvents,
    finishedAt,
  );

  if (config.dryRun) {
    console.log(
      `[collector] DRY-RUN summary: fetched=${totalRawAds} parsed=${fetchedItems.length} skipped=${totalSkipped} deltas=${deltaListings.length} price_events=${priceEvents.length} snapshots=${snapshots.length}`,
    );
    process.exit(status === "ok" ? 0 : 2);
  }

  // 7. Archive to pluggable WarehouseSink (local .ndjson.gz or GCP GCS -> BigQuery Batch Load)
  const sink = createWarehouseSink(config);
  const archiveRes = await sink.writeArchive(snapshotDate, runId, dailySnapshots, rawChangelog, {
    sourceScope: config.source,
    realtMetadata,
  });
  console.log(
    `[collector] warehouse(${archiveRes.sink}): snapshots=${archiveRes.snapshotRowsWritten} changelog=${archiveRes.changelogRowsWritten}`,
  );

  // 8. Push chunked deltas + snapshots to Worker
  // Only overwrite global dashboard snapshots when running a combined ("all") sweep
  // or when the other source has no active listings in prior state.
  const hasOtherSourceActive = [...priorStateByAd.values()].some(
    (entry) => config.source !== "all" && entry.source !== config.source,
  );
  const shouldPushSnapshots = !config.skipRebuild && !hasOtherSourceActive;
  const shouldRebuildSnapshots = !config.skipRebuild && hasOtherSourceActive;

  // Delta-filter clusters so D1 Free Tier writes only touch clusters affected by deltaListings
  // (or newly created cluster_ids not present in priorStateByAd).
  const priorClusterIds = new Set<string>();
  for (const st of priorStateByAd.values()) {
    priorClusterIds.add(st.cluster_id);
  }
  const touchedClusterIds = new Set<string>(deltaListings.map((d) => d.cluster_id));
  const deltaClusters = clustering.clusters.filter(
    (c) => touchedClusterIds.has(c.cluster_id) || !priorClusterIds.has(c.cluster_id),
  );

  const pushRes = await workerClient.pushAll({
    run_id: runId,
    run_type: runType,
    status,
    shards_completed: shardsCompleted,
    shards_expected: expectedUnits,
    reconcile_source: config.source,
    ads_fetched: totalRawAds,
    started_at: startedAt,
    finished_at: finishedAt,
    listings: deltaListings,
    clusters: deltaClusters,
    price_events: priceEvents,
    ai_verdicts: aiVerdicts,
    seen_ad_ids: runType === "full_sharded" && status === "ok" ? fetchedItems.map((i) => i.listing.ad_id) : undefined,
    snapshots: shouldPushSnapshots ? snapshots : undefined,
    rebuild_snapshots: shouldRebuildSnapshots,
  });

  console.log(
    `[collector] ingest complete: chunks=${pushRes.chunksSent} upserted=${pushRes.listingsUpserted} price_events=${pushRes.priceEventsInserted} snapshots=${pushRes.snapshotsUpdated} inactivated=${pushRes.listingsInactivated}`,
  );

  process.exit(status === "ok" ? 0 : 2);
}

main().catch((err) => {
  console.error("[collector] fatal error:", err);
  process.exit(1);
});
