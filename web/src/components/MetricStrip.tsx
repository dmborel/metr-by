import {
  fmtCompactUsd,
  fmtSignedUsd,
  fmtUsd,
  type SummaryMetrics,
} from "../state/filters.js";

interface MetricStripProps {
  readonly metrics: SummaryMetrics;
}

export function MetricStrip({ metrics }: MetricStripProps) {
  return (
    <section className="metric-strip" aria-label="Сводка по выборке">
      <div className="metric-col-left">
        <div className="metric-label">Медиана и средняя</div>
        <div className="metric-value num">
          {metrics.medianPpsm !== null ? `${fmtUsd(metrics.medianPpsm)}/м²` : "—"}
        </div>
        <div className="metric-sub num">
          {metrics.avgPpsm !== null && metrics.avgPriceUsd !== null
            ? `средн. ${fmtUsd(metrics.avgPpsm)} · ${fmtCompactUsd(metrics.avgPriceUsd)}`
            : "нет данных"}
        </div>
      </div>

      <div className="metric-col-right">
        <div className="metric-label">Снижения цены</div>
        <div className="metric-inline num">
          <span className="metric-value">{metrics.dropCount}</span>
          <span
            className={metrics.medianDropUsd !== null ? "metric-sub text-success" : "metric-sub"}
          >
            {metrics.medianDropUsd !== null
              ? `мед. ${fmtSignedUsd(metrics.medianDropUsd)}`
              : "без снижений"}
          </span>
        </div>
        <div className="metric-sub num">
          {metrics.totalCount > 0
            ? `CDOM ${metrics.medianCdomDays ?? 0}д · скидка ≥10%: ${metrics.discount10PlusCount} · из ${metrics.totalCount}`
            : "0 объявлений"}
        </div>
      </div>
    </section>
  );
}
