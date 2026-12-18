import { useState } from "react";
import type { BiggestDailyDropRow, DailyPriceCutVelocityRow } from "@metr-by/shared";
import { buildMonotonePath, fmtCompactTick, pickAxisIndices } from "./chartUtils.js";

interface PriceCutsReportProps {
  readonly rows: readonly DailyPriceCutVelocityRow[];
  readonly biggestDrops: readonly BiggestDailyDropRow[];
  readonly onOpenAdId?: (adId: string) => void;
}

function fmtShortDate(iso: string): string {
  const [, m, d] = iso.split("-");
  return `${d}.${m}`;
}

function fmtSignedUsd(n: number | null): string {
  if (n === null) return "—";
  const abs = Math.abs(Math.round(n)).toLocaleString("ru-RU");
  return n < 0 ? `−$${abs}` : `+$${abs}`;
}

function fmtSignedPct(n: number | null): string {
  if (n === null) return "—";
  const sign = n > 0 ? "+" : "";
  return `${sign}${n.toFixed(1)}%`;
}

export function PriceCutsReport({ rows, biggestDrops, onOpenAdId }: PriceCutsReportProps) {
  const [selectedDate, setSelectedDate] = useState<string | null>(null);

  if (rows.length === 0) {
    const hasDatedDrops = biggestDrops.some((d) => Boolean(d.snapshot_date));
  const visibleDrops = hasDatedDrops
    ? biggestDrops.filter((d) => d.snapshot_date === active.snapshot_date)
    : biggestDrops;

  return (
      <div className="empty-state">
        Нет данных по снижениям цен для выбранных фильтров.
      </div>
    );
  }

  const foundIdx = selectedDate ? rows.findIndex((r) => r.snapshot_date === selectedDate) : -1;
  const selectedIdx = foundIdx >= 0 ? foundIdx : rows.length - 1;
  const latest = rows[rows.length - 1]!;
  const active = rows[selectedIdx] ?? latest;

  const width = 600;
  const height = 204;
  const padL = 36;
  const padR = 14;
  const padT = 16;
  const padB = 28;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const maxRaw = Math.max(
    1,
    ...rows.map((r) => Math.max(r.cuts_count, r.rolling_7d_avg_cuts ?? 0)),
  );
  const yMax = Math.ceil(maxRaw * 1.15);
  const ticks = [0, Math.round(yMax / 2), yMax];

  const slotW = plotW / Math.max(1, rows.length);
  const barW = Math.max(6, Math.min(26, slotW * 0.56));
  const xCenter = (i: number) => padL + (i + 0.5) * slotW;
  const yAt = (v: number) => padT + (1 - v / Math.max(1, yMax)) * plotH;
  const baseY = padT + plotH;

  const avgPts = rows
    .map((r, i) =>
      r.rolling_7d_avg_cuts !== null
        ? { x: xCenter(i), y: yAt(r.rolling_7d_avg_cuts) }
        : null,
    )
    .filter((p): p is { x: number; y: number } => p !== null);
  const avgLine = buildMonotonePath(avgPts);
  const labelIndices = pickAxisIndices(rows.length, rows.length <= 7 ? rows.length : 5);

  const hasDatedDrops = biggestDrops.some((d) => Boolean(d.snapshot_date));
  const visibleDrops = hasDatedDrops
    ? biggestDrops.filter((d) => d.snapshot_date === active.snapshot_date)
    : biggestDrops;

  return (
    <div className="analytics-section">
      <section className="metric-strip" aria-label="Сводка снижений цен">
        <div className="metric-col-left">
          <div className="metric-label">Снижений за день</div>
          <div className="metric-inline num">
            <span className="metric-value">{latest.cuts_count}</span>
            <span className="metric-sub">
              ср. 7д:{" "}
              {latest.rolling_7d_avg_cuts !== null ? latest.rolling_7d_avg_cuts.toFixed(1) : "—"}
            </span>
          </div>
          <div className="metric-sub num">
            ↓ {latest.drops_count} снижений · ↑ {latest.raises_count} повышений
          </div>
        </div>
        <div className="metric-col-right">
          <div className="metric-label">Медианное снижение</div>
          <div className="metric-value num text-success">
            {fmtSignedUsd(latest.median_cut_usd)}
          </div>
          <div className="metric-sub num">{fmtSignedPct(latest.median_cut_pct)} от цены</div>
        </div>
      </section>

      <div className="chart-card">
        <div className="chart-readout num" data-testid="price-cuts-readout">
          <span className="chart-readout-date">{fmtShortDate(active.snapshot_date)}</span>
          <span className="chart-readout-main">{active.cuts_count} сниж.</span>
          <span className="chart-readout-meta">
            ср. 7д:{" "}
            {active.rolling_7d_avg_cuts !== null ? active.rolling_7d_avg_cuts.toFixed(1) : "—"} ·{" "}
            {fmtSignedUsd(active.median_cut_usd)} ({fmtSignedPct(active.median_cut_pct)}) · ↑
            {active.raises_count}
          </span>
        </div>

        <svg
          className="analytics-svg"
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label="График ежедневных снижений цен и скользящего среднего за 7 дней"
        >
          {ticks.map((tick, idx) => {
            const y = yAt(tick);
            const hasDatedDrops = biggestDrops.some((d) => Boolean(d.snapshot_date));
  const visibleDrops = hasDatedDrops
    ? biggestDrops.filter((d) => d.snapshot_date === active.snapshot_date)
    : biggestDrops;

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

          {rows.map((r, i) => {
            const cx = xCenter(i);
            const yTop = yAt(r.cuts_count);
            const barH = Math.max(2, baseY - yTop);
            const isSelected = i === selectedIdx;
            const showLabel = labelIndices.has(i);
            const hasDatedDrops = biggestDrops.some((d) => Boolean(d.snapshot_date));
  const visibleDrops = hasDatedDrops
    ? biggestDrops.filter((d) => d.snapshot_date === active.snapshot_date)
    : biggestDrops;

  return (
              <g key={r.snapshot_date}>
                <rect
                  x={cx - barW / 2}
                  y={yTop}
                  width={barW}
                  height={barH}
                  rx={3}
                  className={isSelected ? "svg-bar-active" : "svg-bar"}
                />
                {showLabel && (
                  <text
                    x={cx}
                    y={height - 7}
                    textAnchor="middle"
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
                  data-testid={`price-cuts-bar-${r.snapshot_date}`}
                  onClick={() => setSelectedDate(r.snapshot_date)}
                />
              </g>
            );
          })}

          {avgLine && <path d={avgLine} className="svg-line-accent-halo" fill="none" />}
          {avgLine && <path d={avgLine} className="svg-line-accent" fill="none" />}
        </svg>

        <div className="chart-legend">
          <span>
            <i className="legend-dot legend-dot-bar" /> Снижения за день
          </span>
          <span>
            <i className="legend-dot legend-dot-accent" /> Среднее 7д
          </span>
        </div>
      </div>

      <div className="analytics-subhead">
        Крупнейшие снижения за {fmtShortDate(active.snapshot_date)}
      </div>
      {visibleDrops.length === 0 ? (
        <div className="empty-state analytics-empty-compact">
          За {fmtShortDate(active.snapshot_date)} крупных снижений по выбранным фильтрам нет.
        </div>
      ) : (
        <ul className="analytics-list" aria-label="Крупнейшие снижения за выбранный день">
          {visibleDrops.slice(0, 10).map((item) => (
            <li key={`${item.snapshot_date ?? active.snapshot_date}-${item.ad_id}`}>
              <button
                type="button"
                className="analytics-drop-row analytics-drop-btn"
                onClick={() => onOpenAdId?.(item.ad_id)}
              >
                <div className="analytics-drop-top">
                  <span className="analytics-drop-title">
                    {item.rooms}к · {item.area_total} м² · {item.address ?? item.district ?? "Минск"}
                  </span>
                  <span className="analytics-drop-delta num text-success">
                    {fmtSignedUsd(item.cut_usd)} ({fmtSignedPct(item.cut_pct)})
                  </span>
                </div>
                <div className="analytics-drop-sub num">
                  <span>
                    ${Math.round(item.prev_price_usd).toLocaleString("ru-RU")} → $
                    {Math.round(item.new_price_usd).toLocaleString("ru-RU")}
                    {item.ppsm !== null
                      ? ` · $${Math.round(item.ppsm).toLocaleString("ru-RU")}/м²`
                      : ""}
                  </span>
                  <span>
                    {item.district ? `${item.district} · ` : ""}
                    {item.source === "realt" ? "Realt.by" : "Kufar"}
                  </span>
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
