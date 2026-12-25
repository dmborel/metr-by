import { Progress, ProgressIndicator, ProgressTrack } from "@ui-sdk/react/progress";
import type { WeeklyAbsorptionRow } from "@metr-by/shared";

interface AbsorptionReportProps {
  readonly roomRows: readonly WeeklyAbsorptionRow[];
  readonly buildTypeRows: readonly WeeklyAbsorptionRow[];
  readonly districtRows: readonly WeeklyAbsorptionRow[];
}

function labelBuildType(key: string): string {
  if (key === "secondary") return "Вторичка";
  if (key === "new_build") return "Новостройки";
  return key;
}

function AbsorptionGroup({
  title,
  rows,
  formatKey,
}: {
  readonly title: string;
  readonly rows: readonly WeeklyAbsorptionRow[];
  readonly formatKey?: (key: string) => string;
}) {
  if (rows.length === 0) return null;

  const maxRate = Math.max(
    1,
    ...rows.map((r) => (r.absorption_rate_pct !== null ? r.absorption_rate_pct : 0)),
  );

  return (
    <section className="analytics-group" aria-label={title}>
      <div className="analytics-subhead">{title}</div>
      <div className="analytics-bars">
        {rows.map((row) => {
          const label = formatKey ? formatKey(row.dimension_key) : row.dimension_key;
          const rate = row.absorption_rate_pct;
          return (
            <div key={`${row.dimension_type}:${row.dimension_key}`} className="absorption-row">
              <div className="absorption-row-top">
                <span className="absorption-label">{label}</span>
                <span className="absorption-meta num">
                  <strong className={rate !== null && rate > 0 ? "text-success" : undefined}>
                    {rate !== null ? `${rate.toFixed(1)}%` : "—"}
                  </strong>
                  <span className="muted-inline">
                    {" "}
                    ({row.closed_7d}/{row.active_start_7d})
                  </span>
                </span>
              </div>
              <Progress
                value={rate ?? 0}
                min={0}
                max={maxRate}
                aria-label={`${label}: ликвидность 7д ${rate !== null ? `${rate.toFixed(1)}%` : "нет данных"}`}
              >
                <ProgressTrack>
                  <ProgressIndicator />
                </ProgressTrack>
              </Progress>
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function AbsorptionReport({
  roomRows,
  buildTypeRows,
  districtRows,
}: AbsorptionReportProps) {
  const hasAny = roomRows.length > 0 || buildTypeRows.length > 0 || districtRows.length > 0;
  if (!hasAny) {
    return (
      <div className="empty-state">
        Нет данных по ликвидности за 7 дней для выбранных фильтров.
      </div>
    );
  }

  const totalStart = roomRows.reduce((s, r) => s + r.active_start_7d, 0);
  const totalClosed = roomRows.reduce((s, r) => s + r.closed_7d, 0);
  const overallRate = totalStart > 0 ? (totalClosed / totalStart) * 100 : null;

  return (
    <div className="analytics-section">
      <section className="metric-strip" aria-label="Сводка ликвидности за 7 дней">
        <div className="metric-col-left">
          <div className="metric-label">Поглощение за 7д</div>
          <div
            className={
              overallRate !== null && overallRate > 0
                ? "metric-value num text-success"
                : "metric-value num"
            }
          >
            {overallRate !== null ? `${overallRate.toFixed(1)}%` : "—"}
          </div>
          <div className="metric-sub">снято за 7д / активных 7д назад</div>
        </div>
        <div className="metric-col-right">
          <div className="metric-label">Ушло с рынка</div>
          <div className="metric-value num">{totalClosed.toLocaleString("ru-RU")}</div>
          <div className="metric-sub num">
            из {totalStart.toLocaleString("ru-RU")} активных
          </div>
        </div>
      </section>

      <AbsorptionGroup title="По комнатам" rows={roomRows} />
      <AbsorptionGroup
        title="Вторичка и новостройки"
        rows={buildTypeRows}
        formatKey={labelBuildType}
      />
      <AbsorptionGroup title="По районам Минска" rows={districtRows} />
    </div>
  );
}
