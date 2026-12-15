import { useState } from "react";
import type { PriceIndexMonthlyRow } from "@metr-by/shared";

interface PriceIndexReportProps {
  readonly rows: readonly PriceIndexMonthlyRow[];
}

function fmtUsd(n: number | null): string {
  if (n === null) return "—";
  return `$${Math.round(n).toLocaleString("ru-RU")}`;
}

function fmtSignedPct(n: number | null): string {
  if (n === null) return "—";
  const sign = n > 0 ? "+" : "";
  return `${sign}${n.toFixed(1)}%`;
}

function fmtMonthRu(ym: string): string {
  const [y, m] = ym.split("-");
  const months = [
    "янв",
    "фев",
    "мар",
    "апр",
    "май",
    "июн",
    "июл",
    "авг",
    "сен",
    "окт",
    "ноя",
    "дек",
  ];
  const idx = Number(m) - 1;
  return `${months[idx] ?? m} ${y}`;
}

export function PriceIndexReport({ rows }: PriceIndexReportProps) {
  const [selectedMonth, setSelectedMonth] = useState<string | null>(null);

  if (rows.length === 0) {
    return (
      <div className="empty-state">
        Нет данных по индексу $/м² для выбранных фильтров.
      </div>
    );
  }

  const foundIdx = selectedMonth ? rows.findIndex((r) => r.month === selectedMonth) : -1;
  const selectedIdx = foundIdx >= 0 ? foundIdx : rows.length - 1;
  const latest = rows[rows.length - 1]!;
  const active = rows[selectedIdx] ?? latest;

  const width = 600;
  const height = 180;
  const padL = 10;
  const padR = 10;
  const padT = 14;
  const padB = 26;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  let minVal = Infinity;
  let maxVal = -Infinity;
  for (const r of rows) {
    if (r.p25_ppsm < minVal) minVal = r.p25_ppsm;
    if (r.p75_ppsm > maxVal) maxVal = r.p75_ppsm;
  }
  const span = Math.max(1, maxVal - minVal);
  const yMin = minVal - span * 0.08;
  const yMax = maxVal + span * 0.08;

  const xAt = (i: number) =>
    rows.length === 1 ? padL + plotW / 2 : padL + (i / (rows.length - 1)) * plotW;
  const yAt = (v: number) => padT + (1 - (v - yMin) / (yMax - yMin)) * plotH;

  const medianLine = rows
    .map((r, i) => `${i === 0 ? "M" : "L"}${xAt(i).toFixed(1)},${yAt(r.median_ppsm).toFixed(1)}`)
    .join(" ");

  const bandPath =
    rows.length >= 2
      ? [
          ...rows.map(
            (r, i) => `${i === 0 ? "M" : "L"}${xAt(i).toFixed(1)},${yAt(r.p75_ppsm).toFixed(1)}`,
          ),
          ...[...rows]
            .reverse()
            .map((r, revI) => {
              const i = rows.length - 1 - revI;
              return `L${xAt(i).toFixed(1)},${yAt(r.p25_ppsm).toFixed(1)}`;
            }),
          "Z",
        ].join(" ")
      : "";

  const slotW = rows.length > 0 ? plotW / rows.length : plotW;

  return (
    <div className="analytics-section">
      <section className="metric-strip" aria-label="Ключевые показатели индекса $/м²">
        <div className="metric-col-left">
          <div className="metric-label">Медиана $/м²</div>
          <div className="metric-value num">{fmtUsd(latest.median_ppsm)}/м²</div>
          <div className="metric-sub num">
            P25–P75: {fmtUsd(latest.p25_ppsm)}–{fmtUsd(latest.p75_ppsm)}
          </div>
        </div>
        <div className="metric-col-right">
          <div className="metric-label">Динамика</div>
          <div className="metric-inline num">
            <span className="metric-value">{fmtSignedPct(latest.mom_pct)}</span>
            <span className="metric-sub">MoM</span>
          </div>
          <div className="metric-sub num">
            YoY: {fmtSignedPct(latest.yoy_pct)} · {latest.listing_count.toLocaleString("ru-RU")} об.
          </div>
        </div>
      </section>

      <div className="chart-card">
        <div className="chart-readout num" data-testid="price-index-readout">
          <span className="chart-readout-date">{fmtMonthRu(active.month)}</span>
          <span className="chart-readout-main">{fmtUsd(active.median_ppsm)}/м²</span>
          <span className="chart-readout-meta">
            P25–P75: {fmtUsd(active.p25_ppsm)}–{fmtUsd(active.p75_ppsm)} · MoM{" "}
            {fmtSignedPct(active.mom_pct)} · {active.listing_count.toLocaleString("ru-RU")} об.
          </span>
        </div>

        <svg
          className="analytics-svg"
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label="График индекса цены за квадратный метр по месяцам"
        >
          {bandPath && <path d={bandPath} className="svg-band" />}
          <path d={medianLine} className="svg-line-primary" fill="none" />
          <line
            x1={xAt(selectedIdx)}
            x2={xAt(selectedIdx)}
            y1={padT}
            y2={padT + plotH}
            className="svg-guide"
          />
          {rows.map((r, i) => {
            const cx = xAt(i);
            const cy = yAt(r.median_ppsm);
            const isSelected = i === selectedIdx;
            const showLabel =
              i === 0 || i === rows.length - 1 || i === Math.floor(rows.length / 2);
            return (
              <g key={r.month}>
                <circle
                  cx={cx}
                  cy={cy}
                  r={isSelected ? 4.5 : 2.5}
                  className={isSelected ? "svg-dot-active" : "svg-dot"}
                />
                {showLabel && (
                  <text
                    x={cx}
                    y={height - 6}
                    textAnchor={i === 0 ? "start" : i === rows.length - 1 ? "end" : "middle"}
                    className="svg-axis-label"
                  >
                    {fmtMonthRu(r.month)}
                  </text>
                )}
                <rect
                  x={Math.max(0, cx - slotW / 2)}
                  y={0}
                  width={Math.max(16, slotW)}
                  height={height}
                  fill="transparent"
                  className="svg-hit"
                  data-testid={`price-index-point-${r.month}`}
                  onClick={() => setSelectedMonth(r.month)}
                />
              </g>
            );
          })}
        </svg>

        <div className="chart-legend">
          <span>
            <i className="legend-dot legend-dot-primary" /> Медиана $/м²
          </span>
          <span>
            <i className="legend-dot legend-dot-band" /> Коридор P25–P75
          </span>
        </div>
      </div>
    </div>
  );
}
