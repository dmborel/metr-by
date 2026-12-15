import { useId, useState } from "react";
import type { DailySupplyPulseRow } from "@metr-by/shared";
import {
  buildMonotonePath,
  computeYDomain,
  fmtCompactTick,
  pickAxisIndices,
} from "./chartUtils.js";

interface SupplyPulseReportProps {
  readonly rows: readonly DailySupplyPulseRow[];
}

function fmtShortDate(iso: string): string {
  const [, m, d] = iso.split("-");
  return `${d}.${m}`;
}

function fmtSignedInt(n: number): string {
  return `${n > 0 ? "+" : ""}${n.toLocaleString("ru-RU")}`;
}

export function SupplyPulseReport({ rows }: SupplyPulseReportProps) {
  const gradId = useId();
  const [selectedDate, setSelectedDate] = useState<string | null>(null);

  if (rows.length === 0) {
    return (
      <div className="empty-state">
        Нет данных по пульсу предложения для выбранных фильтров.
      </div>
    );
  }

  const foundIdx = selectedDate ? rows.findIndex((r) => r.snapshot_date === selectedDate) : -1;
  const selectedIdx = foundIdx >= 0 ? foundIdx : rows.length - 1;
  const latest = rows[rows.length - 1]!;
  const active = rows[selectedIdx] ?? latest;

  const width = 600;
  const height = 204;
  const padL = 44;
  const padR = 14;
  const padT = 16;
  const padB = 28;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const counts = rows.map((r) => r.active_count);
  const { yMin, yMax, ticks } = computeYDomain(Math.min(...counts), Math.max(...counts), true);

  const xAt = (i: number) =>
    rows.length === 1 ? padL + plotW / 2 : padL + (i / (rows.length - 1)) * plotW;
  const yAt = (v: number) => padT + (1 - (v - yMin) / Math.max(1, yMax - yMin)) * plotH;

  const pts = rows.map((r, i) => ({ x: xAt(i), y: yAt(r.active_count) }));
  const linePath = buildMonotonePath(pts);
  const baseY = padT + plotH;
  const areaPath =
    rows.length >= 2
      ? `${linePath} L${pts[pts.length - 1]!.x.toFixed(1)},${baseY.toFixed(1)} L${pts[0]!.x.toFixed(1)},${baseY.toFixed(1)} Z`
      : "";

  const slotW = plotW / Math.max(1, rows.length);
  const labelIndices = pickAxisIndices(rows.length, rows.length <= 7 ? rows.length : 5);
  const selX = xAt(selectedIdx);
  const selY = yAt(active.active_count);

  return (
    <div className="analytics-section">
      <section className="metric-strip" aria-label="Сводка пульса дня">
        <div className="metric-col-left">
          <div className="metric-label">Активных сегодня</div>
          <div className="metric-value num">{latest.active_count.toLocaleString("ru-RU")}</div>
          <div className="metric-sub num">
            Медиана:{" "}
            {latest.median_ppsm !== null
              ? `$${Math.round(latest.median_ppsm).toLocaleString("ru-RU")}/м²`
              : "—"}
          </div>
        </div>
        <div className="metric-col-right">
          <div className="metric-label">Баланс за день</div>
          <div className="metric-inline num">
            <span
              className={
                latest.net_change < 0
                  ? "metric-value text-success"
                  : latest.net_change > 0
                    ? "metric-value text-warning"
                    : "metric-value"
              }
            >
              {fmtSignedInt(latest.net_change)}
            </span>
          </div>
          <div className="metric-sub num">
            +{latest.new_count.toLocaleString("ru-RU")} новых · −
            {latest.closed_count.toLocaleString("ru-RU")} снято
          </div>
        </div>
      </section>

      <div className="chart-card">
        <div className="chart-readout num" data-testid="supply-pulse-readout">
          <span className="chart-readout-date">{fmtShortDate(active.snapshot_date)}</span>
          <span className="chart-readout-main">
            {active.active_count.toLocaleString("ru-RU")} акт.
          </span>
          <span className="chart-readout-meta">
            +{active.new_count} / −{active.closed_count} ({fmtSignedInt(active.net_change)}) ·{" "}
            {active.median_ppsm !== null
              ? `$${Math.round(active.median_ppsm).toLocaleString("ru-RU")}/м²`
              : "—"}
          </span>
        </div>

        <svg
          className="analytics-svg"
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label="График активного предложения по дням"
        >
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="currentColor" stopOpacity="0.16" />
              <stop offset="100%" stopColor="currentColor" stopOpacity="0.0" />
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
                  {fmtCompactTick(tick)}
                </text>
              </g>
            );
          })}

          {areaPath && <path d={areaPath} fill={`url(#${gradId})`} className="svg-area-tint" />}
          <path d={linePath} className="svg-line-primary" fill="none" />
          <line x1={selX} x2={selX} y1={padT} y2={baseY} className="svg-guide" />

          {rows.map((r, i) => {
            const cx = xAt(i);
            const cy = yAt(r.active_count);
            const isSelected = i === selectedIdx;
            const showLabel = labelIndices.has(i);
            return (
              <g key={r.snapshot_date}>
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
                    {fmtShortDate(r.snapshot_date)}
                  </text>
                )}
                <rect
                  x={Math.max(padL, cx - slotW / 2)}
                  y={0}
                  width={Math.max(16, slotW)}
                  height={height}
                  fill="transparent"
                  className="svg-hit"
                  data-testid={`supply-pulse-point-${r.snapshot_date}`}
                  onClick={() => setSelectedDate(r.snapshot_date)}
                />
              </g>
            );
          })}

          <circle cx={selX} cy={selY} r={7} className="svg-dot-halo" />
          <circle cx={selX} cy={selY} r={4} className="svg-dot-active" />
        </svg>
      </div>
    </div>
  );
}
