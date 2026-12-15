import { useState } from "react";
import type { DailySupplyPulseRow } from "@metr-by/shared";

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
  const height = 180;
  const padL = 10;
  const padR = 10;
  const padT = 14;
  const padB = 26;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const counts = rows.map((r) => r.active_count);
  const minC = Math.min(...counts);
  const maxC = Math.max(...counts);
  const span = Math.max(1, maxC - minC);
  const yMin = Math.max(0, minC - span * 0.12);
  const yMax = maxC + span * 0.12;

  const xAt = (i: number) =>
    rows.length === 1 ? padL + plotW / 2 : padL + (i / (rows.length - 1)) * plotW;
  const yAt = (v: number) => padT + (1 - (v - yMin) / (yMax - yMin)) * plotH;

  const linePath = rows
    .map((r, i) => `${i === 0 ? "M" : "L"}${xAt(i).toFixed(1)},${yAt(r.active_count).toFixed(1)}`)
    .join(" ");

  const areaPath =
    rows.length >= 2
      ? `${linePath} L${xAt(rows.length - 1).toFixed(1)},${(padT + plotH).toFixed(1)} L${xAt(0).toFixed(1)},${(padT + plotH).toFixed(1)} Z`
      : "";

  const slotW = plotW / Math.max(1, rows.length);

  return (
    <div className="analytics-section">
      <section className="metric-strip" aria-label="Сводка пульса дня">
        <div className="metric-col-left">
          <div className="metric-label">Активных сегодня</div>
          <div className="metric-value num">{latest.active_count.toLocaleString("ru-RU")}</div>
          <div className="metric-sub num">
            Медиана: {latest.median_ppsm !== null ? `$${Math.round(latest.median_ppsm).toLocaleString("ru-RU")}/м²` : "—"}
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
          {areaPath && <path d={areaPath} className="svg-band" />}
          <path d={linePath} className="svg-line-primary" fill="none" />
          <line
            x1={xAt(selectedIdx)}
            x2={xAt(selectedIdx)}
            y1={padT}
            y2={padT + plotH}
            className="svg-guide"
          />
          {rows.map((r, i) => {
            const cx = xAt(i);
            const cy = yAt(r.active_count);
            const isSelected = i === selectedIdx;
            const showLabel =
              i === 0 || i === rows.length - 1 || i === Math.floor(rows.length / 2);
            return (
              <g key={r.snapshot_date}>
                <circle
                  cx={cx}
                  cy={cy}
                  r={isSelected ? 4.5 : 2}
                  className={isSelected ? "svg-dot-active" : "svg-dot"}
                />
                {showLabel && (
                  <text
                    x={cx}
                    y={height - 6}
                    textAnchor={i === 0 ? "start" : i === rows.length - 1 ? "end" : "middle"}
                    className="svg-axis-label"
                  >
                    {fmtShortDate(r.snapshot_date)}
                  </text>
                )}
                <rect
                  x={Math.max(0, cx - slotW / 2)}
                  y={0}
                  width={Math.max(14, slotW)}
                  height={height}
                  fill="transparent"
                  className="svg-hit"
                  data-testid={`supply-pulse-point-${r.snapshot_date}`}
                  onClick={() => setSelectedDate(r.snapshot_date)}
                />
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
