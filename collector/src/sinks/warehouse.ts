import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { Storage } from "@google-cloud/storage";
import { BigQuery } from "@google-cloud/bigquery";
import type { ListingSource, RealtBootstrapLookups } from "@metr-by/shared";
import type { CollectorConfig, CollectorSource } from "../config.js";

export interface DailySnapshotArchiveRow {
  readonly snapshot_date: string;
  readonly ad_id: string;
  readonly source: ListingSource;
  readonly cluster_id: string;
  readonly status: string;
  readonly price_usd: number | null;
  readonly price_byn: number | null;
  readonly currency: string | null;
  readonly ppsm: number | null;
  readonly rooms: number;
  readonly area_total: number;
  readonly area_snb: number | null;
  readonly area_living: number | null;
  readonly area_kitchen: number | null;
  readonly floor: number | null;
  readonly total_floors: number | null;
  readonly year_built: number | null;
  readonly is_new_build: boolean;
  readonly is_business_apartment: boolean;
  readonly house_type: string | null;
  readonly flat_repair: string | null;
  readonly ceiling_height: string | null;
  readonly balcony: string | null;
  readonly bathroom: string | null;
  readonly district: string | null;
  readonly microdistrict: string | null;
  readonly apartment_complex: string | null;
  readonly distance_to_center_km: number | null;
  readonly address: string | null;
  readonly yandex_building_key: string | null;
  readonly lat: number | null;
  readonly lon: number | null;
  readonly metro_station: string | null;
  readonly metro_walk_min: number | null;
  readonly company_ad: boolean;
  readonly account_id: string | null;
  readonly seller_name: string | null;
  readonly trademark: string | null;
  readonly vat_number: string | null;
  readonly deal_score: number;
  readonly peer_discount_pct: number | null;
  readonly gross_yield_pct: number | null;
  readonly payback_years: number | null;
  readonly cdom_days: number;
  readonly first_seen_at: string;
  readonly last_seen_at: string;
  readonly payload_hash: string;
}

export interface RawChangelogArchiveRow {
  readonly observed_at: string;
  readonly snapshot_date: string;
  readonly ad_id: string;
  readonly source: ListingSource;
  readonly payload_hash: string;
  readonly raw_payload: unknown;
}

export interface WarehouseArchiveOptions {
  readonly sourceScope?: CollectorSource;
  readonly realtMetadata?: RealtBootstrapLookups | null;
}

export interface WarehouseArchiveResult {
  readonly sink: "local" | "gcp";
  readonly snapshotRowsWritten: number;
  readonly changelogRowsWritten: number;
  readonly snapshotLocation: string | null;
  readonly changelogLocation: string | null;
  readonly metadataLocation?: string | null;
}

export interface WarehouseSink {
  writeArchive(
    snapshotDate: string,
    runId: string,
    dailySnapshots: readonly DailySnapshotArchiveRow[],
    rawChangelog: readonly RawChangelogArchiveRow[],
    options?: WarehouseArchiveOptions,
  ): Promise<WarehouseArchiveResult>;
}

function toNdjsonGz(rows: readonly unknown[]): Buffer {
  const ndjson = rows.map((r) => JSON.stringify(r)).join("\n") + "\n";
  return gzipSync(Buffer.from(ndjson, "utf8"));
}

export class LocalFsSink implements WarehouseSink {
  constructor(private readonly baseDir: string) {}

  async writeArchive(
    snapshotDate: string,
    _runId: string,
    dailySnapshots: readonly DailySnapshotArchiveRow[],
    rawChangelog: readonly RawChangelogArchiveRow[],
    options?: WarehouseArchiveOptions,
  ): Promise<WarehouseArchiveResult> {
    const dir = join(this.baseDir, snapshotDate);
    await mkdir(dir, { recursive: true });

    const prefix = options?.sourceScope === "realt" ? "realt" : "flats";
    let snapshotLocation: string | null = null;
    let changelogLocation: string | null = null;
    let metadataLocation: string | null = null;

    if (dailySnapshots.length > 0) {
      snapshotLocation = join(dir, `${prefix}_daily_snapshots.ndjson.gz`);
      await writeFile(snapshotLocation, toNdjsonGz(dailySnapshots));
    }

    if (rawChangelog.length > 0) {
      changelogLocation = join(dir, `${prefix}_raw_changelog.ndjson.gz`);
      await writeFile(changelogLocation, toNdjsonGz(rawChangelog));
    }

    if (options?.realtMetadata) {
      metadataLocation = join(dir, "realt_metadata.json.gz");
      await writeFile(
        metadataLocation,
        gzipSync(Buffer.from(JSON.stringify(options.realtMetadata, null, 2), "utf8")),
      );
    }

    return {
      sink: "local",
      snapshotRowsWritten: dailySnapshots.length,
      changelogRowsWritten: rawChangelog.length,
      snapshotLocation,
      changelogLocation,
      metadataLocation,
    };
  }
}

/**
 * Production GCP sink: stages .ndjson.gz into GCS (14-day lifecycle bucket)
 * and loads into BigQuery using FREE Batch Load jobs only (never Streaming Inserts).
 */
export class GcpBigQuerySink implements WarehouseSink {
  private readonly storage: Storage;
  private readonly bigquery: BigQuery;

  constructor(
    private readonly projectId: string,
    private readonly bucketName: string,
    private readonly datasetId: string,
  ) {
    this.storage = new Storage({ projectId });
    this.bigquery = new BigQuery({ projectId });
  }

  private async stageAndBatchLoad(
    objectPath: string,
    tableName: string,
    rows: readonly unknown[],
  ): Promise<string> {
    const bucket = this.storage.bucket(this.bucketName);
    const file = bucket.file(objectPath);
    // Do not set contentEncoding: "gzip" so GCS does not transparently decompress .ndjson.gz
    // before BigQuery's native gzip Batch Load job reads it.
    await file.save(toNdjsonGz(rows), {
      contentType: "application/gzip",
    });

    const [job] = await this.bigquery
      .dataset(this.datasetId)
      .table(tableName)
      .load(file, {
        sourceFormat: "NEWLINE_DELIMITED_JSON",
        writeDisposition: "WRITE_APPEND",
        autodetect: false,
      });

    if (job.status?.errorResult) {
      throw new Error(`BigQuery batch load failed for ${tableName}: ${job.status.errorResult.message}`);
    }

    return `gs://${this.bucketName}/${objectPath}`;
  }

  async writeArchive(
    snapshotDate: string,
    runId: string,
    dailySnapshots: readonly DailySnapshotArchiveRow[],
    rawChangelog: readonly RawChangelogArchiveRow[],
    options?: WarehouseArchiveOptions,
  ): Promise<WarehouseArchiveResult> {
    const snapshotTask =
      dailySnapshots.length > 0
        ? this.stageAndBatchLoad(
            `staging/${snapshotDate}/${runId}_flats_daily_snapshots.ndjson.gz`,
            "flats_daily_snapshots",
            dailySnapshots,
          )
        : Promise.resolve<string | null>(null);

    const changelogTask =
      rawChangelog.length > 0
        ? this.stageAndBatchLoad(
            `staging/${snapshotDate}/${runId}_flats_raw_changelog.ndjson.gz`,
            "flats_raw_changelog",
            rawChangelog,
          )
        : Promise.resolve<string | null>(null);

    const metadataTask = options?.realtMetadata
      ? (async (): Promise<string> => {
          const metaPath = `staging/${snapshotDate}/${runId}_realt_metadata.json.gz`;
          const bucket = this.storage.bucket(this.bucketName);
          await bucket.file(metaPath).save(
            gzipSync(Buffer.from(JSON.stringify(options.realtMetadata, null, 2), "utf8")),
            { contentType: "application/gzip" },
          );
          return `gs://${this.bucketName}/${metaPath}`;
        })()
      : Promise.resolve<string | null>(null);

    const [snapshotLocation, changelogLocation, metadataLocation] = await Promise.all([
      snapshotTask,
      changelogTask,
      metadataTask,
    ]);

    return {
      sink: "gcp",
      snapshotRowsWritten: dailySnapshots.length,
      changelogRowsWritten: rawChangelog.length,
      snapshotLocation,
      changelogLocation,
      metadataLocation,
    };
  }
}

export function createWarehouseSink(config: CollectorConfig): WarehouseSink {
  if (config.warehouseSink === "gcp") {
    if (!config.gcpProjectId || !config.gcsStagingBucket) {
      throw new Error("WAREHOUSE_SINK=gcp requires GCP_PROJECT_ID and GCS_STAGING_BUCKET");
    }
    return new GcpBigQuerySink(config.gcpProjectId, config.gcsStagingBucket, config.bqDataset);
  }
  return new LocalFsSink(config.localWarehouseDir);
}
