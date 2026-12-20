import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { asUsdDollars, parseKufarAd } from "@metr-by/shared";
import { parseCollectorConfig } from "../src/config.js";
import { computeStableContentHash } from "../src/kufar/client.js";
import { createWarehouseSink, LocalFsSink } from "../src/sinks/warehouse.js";

describe("LocalFsSink & WarehouseSink parity (US4)", () => {
  it("writes valid gzipped NDJSON snapshot and changelog files locally", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "metr-by-wh-"));
    try {
      const sink = new LocalFsSink(tmpDir);
      const res = await sink.writeArchive(
        "2026-12-06",
        "run-1",
        [
          {
            snapshot_date: "2026-12-06",
            ad_id: "101",
            source: "kufar",
            cluster_id: "c-101",
            status: "active",
            price_usd: 68500,
            price_byn: 225000,
            currency: "USD",
            ppsm: 1612,
            rooms: 1,
            area_total: 42.5,
            area_snb: 44.2,
            area_living: 24.1,
            area_kitchen: 9.8,
            floor: 5,
            total_floors: 12,
            year_built: 2018,
            is_new_build: false,
            is_business_apartment: false,
            house_type: "Каркасно-блочный",
            flat_repair: "Евроремонт",
            ceiling_height: "от 2.7 м",
            balcony: "Лоджия",
            bathroom: "Совмещенный",
            district: "Московский",
            microdistrict: "Грушевка",
            apartment_complex: "ЖК Гранд Хаус",
            distance_to_center_km: 3.4,
            address: "пр-т Дзержинского 15",
            yandex_building_key: "~street-dzerzhinskogo~house-15",
            lat: 53.8869,
            lon: 27.5152,
            metro_station: "Грушевка",
            metro_walk_min: 4,
            company_ad: true,
            account_id: "99",
            seller_name: "ООО Риэлт",
            trademark: "ЭТАЖИ",
            vat_number: "191234567",
            deal_score: 84,
            peer_discount_pct: 9.2,
            gross_yield_pct: 7.1,
            payback_years: 14.1,
            cdom_days: 12,
            first_seen_at: "2026-11-24T08:00:00Z",
            last_seen_at: "2026-12-06T08:00:00Z",
            payload_hash: "abc123",
          },
        ],
        [
          {
            observed_at: "2026-12-06T08:00:00Z",
            snapshot_date: "2026-12-06",
            ad_id: "101",
            source: "kufar",
            payload_hash: "abc123",
            raw_payload: { ad_id: 101, price_usd: "6850000" },
          },
        ],
        {
          sourceScope: "realt",
          realtMetadata: {
            fetched_at: "2026-12-06T08:00:00Z",
            fx_to_usd: { "840": 1, "933": 0.33 },
            enums: {
              houseType: { 11: "Каркасно-блочный" },
              wallsMaterial: { 3: "Каркасно-блочный" },
              repairState: { 8: "Евроремонт" },
              balconyType: { 2: "Лоджия" },
              toilet: {},
              objectType: {},
            },
          },
        },
      );

      assert.equal(res.sink, "local");
      assert.equal(res.snapshotRowsWritten, 1);
      assert.equal(res.changelogRowsWritten, 1);
      assert.ok(res.snapshotLocation);
      assert.ok(res.changelogLocation);
      assert.ok(res.metadataLocation);
      const meta = JSON.parse(gunzipSync(readFileSync(res.metadataLocation!)).toString("utf8")) as {
        fx_to_usd: Record<string, number>;
      };
      assert.equal(meta.fx_to_usd["933"], 0.33);

      const snapText = gunzipSync(readFileSync(res.snapshotLocation!)).toString("utf8").trim();
      const parsedSnap = JSON.parse(snapText) as { ad_id: string; price_usd: number };
      assert.equal(parsedSnap.ad_id, "101");
      assert.equal(parsedSnap.price_usd, 68500);

      const logText = gunzipSync(readFileSync(res.changelogLocation!)).toString("utf8").trim();
      const parsedLog = JSON.parse(logText) as { ad_id: string; raw_payload: { ad_id: number } };
      assert.equal(parsedLog.ad_id, "101");
      assert.equal(parsedLog.raw_payload.ad_id, 101);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("validates GCP sink env requirements cleanly", () => {
    const localCfg = parseCollectorConfig([], { WAREHOUSE_SINK: "local" });
    assert.ok(createWarehouseSink(localCfg) instanceof LocalFsSink);

    const gcpMissing = parseCollectorConfig([], { WAREHOUSE_SINK: "gcp" });
    assert.throws(() => createWarehouseSink(gcpMissing), /GCP_PROJECT_ID/);
  });

  it("produces stable content hash ignoring FX drift and bump timestamps", () => {
    const base = {
      ad_id: "101",
      list_time: "2026-12-06T06:00:00Z",
      price_usd: "6850000",
      price_byn: "22500000",
      subject: "1-комн. квартира",
      ad_parameters: [
        { p: "rooms", v: "1" },
        { p: "size", v: 42.5 },
        { p: "floor", v: [5] },
      ],
    };
    const bumpedWithFx = {
      ...base,
      list_time: "2026-12-06T17:00:00Z",
      price_usd: "6854000", // +$40 FX drift
      price_byn: "22550000",
      account_id: "O0ljwOCw3lRNWiJNhg_RilQ", // Kufar rotates account_id on every request
      calculator: [{ currency: "EUR", price: "999999" }],
    };
    const edited = { ...base, subject: "1-комн. квартира (срочно)" };

    const r1 = parseKufarAd(base, "");
    const r2 = parseKufarAd(bumpedWithFx, "");
    const r3 = parseKufarAd(edited, "");
    assert.ok(r1.ok && r2.ok && r3.ok);
    if (!r1.ok || !r2.ok || !r3.ok) return;

    assert.equal(computeStableContentHash(r1.listing), computeStableContentHash(r2.listing));
    assert.notEqual(computeStableContentHash(r1.listing), computeStableContentHash(r3.listing));
    assert.equal(r1.listing.price_usd, asUsdDollars(68500));
  });
});
