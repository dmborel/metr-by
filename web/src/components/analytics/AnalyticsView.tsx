import { useEffect, useMemo, useState } from "react";
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from "@ui-sdk/react/segmented-control";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs";
import type {
  AnalyticsBuildType,
  AnalyticsPayload,
  AnalyticsSegment,
  AnalyticsSource,
} from "@metr-by/shared";
import { fetchAnalytics } from "../../api/client.js";
import { PriceIndexReport } from "./PriceIndexReport.js";
import { SupplyPulseReport } from "./SupplyPulseReport.js";
import { PriceCutsReport } from "./PriceCutsReport.js";
import { AbsorptionReport } from "./AbsorptionReport.js";
import { CdomDiscountReport } from "./CdomDiscountReport.js";

interface AnalyticsViewProps {
  readonly fetcher?: typeof fetch;
  readonly onOpenAdId?: (adId: string) => void;
}

function fmtUpdatedRu(asOfDate: string): string {
  const [y, m, d] = asOfDate.split("-");
  if (!y || !m || !d) return asOfDate;
  return `${d}.${m}.${y}`;
}

function filterByDimensions<
  T extends {
    readonly segment: AnalyticsSegment;
    readonly build_type: AnalyticsBuildType;
    readonly source: AnalyticsSource;
  },
>(
  rows: readonly T[],
  segment: AnalyticsSegment,
  buildType: AnalyticsBuildType,
  source: AnalyticsSource,
): T[] {
  const exact = rows.filter(
    (r) => r.segment === segment && r.build_type === buildType && r.source === source,
  );
  if (exact.length > 0) return exact;

  const fallbackSource = rows.filter(
    (r) => r.segment === segment && r.build_type === buildType && r.source === "all",
  );
  if (fallbackSource.length > 0) return fallbackSource;

  const fallbackBuild = rows.filter(
    (r) => r.segment === segment && r.build_type === "all" && r.source === source,
  );
  if (fallbackBuild.length > 0) return fallbackBuild;

  return rows.filter(
    (r) => r.segment === segment && r.build_type === "all" && r.source === "all",
  );
}

export function AnalyticsView({ fetcher, onOpenAdId }: AnalyticsViewProps) {
  const [payload, setPayload] = useState<AnalyticsPayload | null>(null);
  const [status, setStatus] = useState<"loading" | "ok" | "empty" | "error">("loading");
  const [reloadNonce, setReloadNonce] = useState(0);

  const [segment, setSegment] = useState<AnalyticsSegment>("flats");
  const [buildType, setBuildType] = useState<AnalyticsBuildType>("all");
  const [source, setSource] = useState<AnalyticsSource>("all");
  const [activeTab, setActiveTab] = useState<string>("price_index");

  useEffect(() => {
    let cancelled = false;
    setStatus("loading");

    fetchAnalytics(fetcher)
      .then((res) => {
        if (cancelled) return;
        if (res.status === "empty") {
          setPayload(null);
          setStatus("empty");
        } else {
          setPayload(res.data);
          setStatus("ok");
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPayload(null);
          setStatus("error");
        }
      });

    return () => {
      cancelled = true;
    };
  }, [fetcher, reloadNonce]);

  const priceIndexRows = useMemo(
    () =>
      payload
        ? filterByDimensions(payload.price_index_monthly, segment, buildType, source).sort((a, b) =>
            a.month.localeCompare(b.month),
          )
        : [],
    [payload, segment, buildType, source],
  );

  const supplyPulseRows = useMemo(
    () =>
      payload
        ? filterByDimensions(payload.daily_supply_pulse, segment, buildType, source).sort((a, b) =>
            a.snapshot_date.localeCompare(b.snapshot_date),
          )
        : [],
    [payload, segment, buildType, source],
  );

  const priceCutRows = useMemo(
    () =>
      payload
        ? filterByDimensions(payload.daily_price_cut_velocity, segment, buildType, source).sort(
            (a, b) => a.snapshot_date.localeCompare(b.snapshot_date),
          )
        : [],
    [payload, segment, buildType, source],
  );

  const biggestDrops = useMemo(
    () =>
      payload
        ? payload.biggest_daily_drops.filter((r) => {
            if (r.segment !== segment) return false;
            if (source !== "all" && r.source !== source) return false;
            if (buildType === "new_build" && !r.is_new_build) return false;
            if (buildType === "secondary" && r.is_new_build) return false;
            return true;
          })
        : [],
    [payload, segment, buildType, source],
  );

  const roomAbsorptionRows = useMemo(() => {
    if (!payload) return [];
    const order = ["1к", "2к", "3к", "4+"];
    return filterByDimensions(
      payload.weekly_absorption.filter((r) => r.dimension_type === "rooms"),
      segment,
      buildType,
      source,
    ).sort((a, b) => order.indexOf(a.dimension_key) - order.indexOf(b.dimension_key));
  }, [payload, segment, buildType, source]);

  const buildTypeAbsorptionRows = useMemo(
    () =>
      payload
        ? filterByDimensions(
            payload.weekly_absorption.filter((r) => r.dimension_type === "build_type"),
            segment,
            "all",
            source,
          )
        : [],
    [payload, segment, source],
  );

  const districtAbsorptionRows = useMemo(
    () =>
      payload
        ? filterByDimensions(
            payload.weekly_absorption.filter((r) => r.dimension_type === "district"),
            segment,
            buildType,
            source,
          ).sort((a, b) => (b.absorption_rate_pct ?? -1) - (a.absorption_rate_pct ?? -1))
        : [],
    [payload, segment, buildType, source],
  );

  const cdomRows = useMemo(
    () =>
      payload
        ? filterByDimensions(payload.cdom_discount_curve, segment, buildType, source)
        : [],
    [payload, segment, buildType, source],
  );

  if (status === "loading") {
    return <div className="empty-state">Загрузка аналитики рынка Минска…</div>;
  }

  if (status === "empty") {
    return (
      <div className="empty-state">
        <div>Аналитика ещё не сформирована</div>
        <div className="metric-sub">
          Снимок исторических отчётов появится после ежедневного обновления.
        </div>
      </div>
    );
  }

  if (status === "error" || !payload) {
    return (
      <div className="empty-state">
        <div>Не удалось загрузить аналитику рынка.</div>
        <button
          type="button"
          className="link-btn"
          onClick={() => setReloadNonce((n) => n + 1)}
        >
          Повторить
        </button>
      </div>
    );
  }

  return (
    <main className="analytics-view" aria-label="Тренды рынка Минска">
      <div className="analytics-meta-bar">
        <span className="analytics-freshness num">
          Обновлено: {fmtUpdatedRu(payload.as_of_date)}
        </span>
      </div>

      <div className="analytics-filters" aria-label="Фильтры аналитики">
        <SegmentedControl
          aria-label="Сегмент недвижимости"
          value={segment}
          onValueChange={(val) => {
            if (val) setSegment(val as AnalyticsSegment);
          }}
        >
          <SegmentedControlIndicator />
          <SegmentedControlItem value="flats">Квартиры</SegmentedControlItem>
          <SegmentedControlItem value="business_apartments">Бизнес-апарты</SegmentedControlItem>
        </SegmentedControl>

        <SegmentedControl
          aria-label="Тип жилья"
          value={buildType}
          onValueChange={(val) => {
            if (val) setBuildType(val as AnalyticsBuildType);
          }}
        >
          <SegmentedControlIndicator />
          <SegmentedControlItem value="all">Все</SegmentedControlItem>
          <SegmentedControlItem value="secondary">Втор.</SegmentedControlItem>
          <SegmentedControlItem value="new_build">Нов.</SegmentedControlItem>
        </SegmentedControl>

        <SegmentedControl
          aria-label="Площадка"
          value={source}
          onValueChange={(val) => {
            if (val) setSource(val as AnalyticsSource);
          }}
        >
          <SegmentedControlIndicator />
          <SegmentedControlItem value="all">Все</SegmentedControlItem>
          <SegmentedControlItem value="kufar">Kufar</SegmentedControlItem>
          <SegmentedControlItem value="realt">Realt</SegmentedControlItem>
        </SegmentedControl>
      </div>

      <Tabs
        value={activeTab}
        onValueChange={(val) => {
          if (val) setActiveTab(val);
        }}
      >
        <TabsList aria-label="Отчёты рынка Минска">
          <TabsTab value="price_index">Индекс $/м²</TabsTab>
          <TabsTab value="supply_pulse">Пульс дня</TabsTab>
          <TabsTab value="price_cuts">Снижения цен</TabsTab>
          <TabsTab value="absorption">Ликвидность 7д</TabsTab>
          <TabsTab value="cdom">CDOM и скидки</TabsTab>
        </TabsList>

        <TabsPanel value="price_index">
          <PriceIndexReport rows={priceIndexRows} />
        </TabsPanel>

        <TabsPanel value="supply_pulse">
          <SupplyPulseReport rows={supplyPulseRows} />
        </TabsPanel>

        <TabsPanel value="price_cuts">
          <PriceCutsReport
            rows={priceCutRows}
            biggestDrops={biggestDrops}
            onOpenAdId={onOpenAdId}
          />
        </TabsPanel>

        <TabsPanel value="absorption">
          <AbsorptionReport
            roomRows={roomAbsorptionRows}
            buildTypeRows={buildTypeAbsorptionRows}
            districtRows={districtAbsorptionRows}
          />
        </TabsPanel>

        <TabsPanel value="cdom">
          <CdomDiscountReport rows={cdomRows} />
        </TabsPanel>
      </Tabs>
    </main>
  );
}
