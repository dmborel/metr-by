import { useId, useState } from "react";
import type { PriceIndexMonthlyRow } from "@metr-by/shared";
import { buildMonotonePath, computeYDomain, pickAxisIndices } from "./chartUtils.js";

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
  const gradId = useId();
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
  const height = 204;
  const padL = 48;
  const padR = 14;
  const padT = 16;
  const padB = 28;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  let minVal = Infinity;
  let maxVal = -Infinity;
  for (const r of rows) {
    if (r.p25_ppsm < minVal) minVal = r.p25_ppsm;
    if (r.p75_ppsm > maxVal) maxVal = r.p75_ppsm;
  }
  const { yMin, yMax, ticks } = computeYDomain(minVal, maxVal, false);

  const xAt = (i: number) =>
    rows.length === 1 ? padL + plotW / 2 : padL + (i / (rows.length - 1)) * plotW;
  const yAt = (v: number) => padT + (1 - (v - yMin) / Math.max(1, yMax - yMin)) * plotH;

  const medianPts = rows.map((r, i) => ({ x: xAt(i), y: yAt(r.median_ppsm) }));
  const medianLine = buildMonotonePath(medianPts);
  const p75Line = buildMonotonePath(rows.map((r, i) => ({ x: xAt(i), y: yAt(r.p75_ppsm) })));
  const p25RevLine = buildMonotonePath(
    [...rows].reverse().map((r, revI) => {
      const i = rows.length - 1 - revI;
      return { x: xAt(i), y: yAt(r.p25_ppsm) };
    }),
  );

  const bandPath =
    rows.length >= 2
      ? `${p75Line} L${xAt(rows.length - 1).toFixed(1)},${yAt(rows[rows.length - 1]!.p25_ppsm).toFixed(1)} ${p25RevLine.replace(/^M/, "L")} Z`
      : "";

  const slotW = plotW / Math.max(1, rows.length);
  const labelIndices = pickAxisIndices(rows.length, 5);
  const selX = xAt(selectedIdx);
  const selY = yAt(active.median_ppsm);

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
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="currentColor" stopOpacity="0.14" />
              <stop offset="100%" stopColor="currentColor" stopOpacity="0.03" />
            </linearGradient>
          </defs>

          {ticks.map((tick, idx) => {
            const y = yAt(tick);
            return (
              <g key={idx}>
                <line
                  x1={padL}
                  x2={width - padR}
                  y1={y}
                  y2={y}
                  className={idx === 0 ? "svg-baseline" : "svg-grid"}
                />
                <text x={padL - 8} y={y + 3.5} textAnchor="end" className="svg-y-label">
                  ${Math.round(tick).toLocaleString("ru-RU")}
                </text>
              </g>
            );
          })}

          {bandPath && <path d={bandPath} fill={`url(#${gradId})`} className="svg-band-tint" />}
          <path d={medianLine} className="svg-line-primary" fill="none" />
          <line x1={selX} x2={selX} y1={padT} y2={padT + plotH} className="svg-guide" />

          {rows.map((r, i) => {
            const cx = xAt(i);
            const cy = yAt(r.median_ppsm);
            const isSelected = i === selectedIdx;
            const showLabel = labelIndices.has(i);
            return (
              <g key={r.month}>
                {!isSelected && rows.length <= 16 && (
                  <circle cx={cx} cy={cy} r={2.2} className="svg-dot" />
                )}
                {showLabel && (
                  <text
                    x={cx}
                    y={height - 7}
                    textAnchor={i === 0 ? "start" : i === rows.length - 1 ? "end" : "middle"}
                    className={isSelected ? "svg-axis-label svg-axis-label-active" : "svg-axis-label"}
                  >
                    {fmtMonthRu(r.month)}
                  </text>
                )}
                <rect
                  x={Math.max(padL, cx - slotW / 2)}
                  y={0}
                  width={Math.max(18, slotW)}
                  height={height}
                  fill="transparent"
                  className="svg-hit"
                  data-testid={`price-index-point-${r.month}`}
                  onClick={() => setSelectedMonth(r.month)}
                />
              </g>
            );
          })}

          <circle cx={selX} cy={selY} r={7} className="svg-dot-halo" />
          <circle cx={selX} cy={selY} r={4} className="svg-dot-active" />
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
