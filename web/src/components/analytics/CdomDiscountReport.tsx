import { Progress, ProgressIndicator, ProgressTrack } from "@ui-sdk/react/progress";
import type { AnalyticsCohort, CdomDiscountCohortRow } from "@metr-by/shared";

interface CdomDiscountReportProps {
  readonly rows: readonly CdomDiscountCohortRow[];
}

const COHORT_ORDER: readonly { key: AnalyticsCohort; label: string }[] = [
  { key: "0-14d", label: "0–14 дней" },
  { key: "15-30d", label: "15–30 дней" },
  { key: "31-60d", label: "31–60 дней" },
  { key: "60+d", label: "60+ дней" },
];

function fmtDiscount(usd: number | null, pct: number | null): string {
  if (usd === null && pct === null) return "—";
  const usdStr =
    usd !== null
      ? `${usd < 0 ? "−" : usd > 0 ? "+" : ""}$${Math.abs(Math.round(usd)).toLocaleString("ru-RU")}`
      : "—";
  const pctStr = pct !== null ? `${pct > 0 ? "+" : ""}${pct.toFixed(1)}%` : "";
  return pctStr ? `${usdStr} (${pctStr})` : usdStr;
}

export function CdomDiscountReport({ rows }: CdomDiscountReportProps) {
  if (rows.length === 0) {
    return (
      <div className="empty-state">
        Нет данных по CDOM и скидкам для выбранных фильтров.
      </div>
    );
  }

  const maxAbsPct = Math.max(
    5,
    ...rows.map((r) => (r.median_discount_pct !== null ? Math.abs(r.median_discount_pct) : 0)),
  );

  const closedRows = rows.filter((r) => r.bucket === "closed_7d");
  const activeRows = rows.filter((r) => r.bucket === "active");
  const totalClosed = closedRows.reduce((s, r) => s + r.listing_count, 0);
  const totalActive = activeRows.reduce((s, r) => s + r.listing_count, 0);

  return (
    <div className="analytics-section">
      <section className="metric-strip" aria-label="Сводка CDOM и скидок">
        <div className="metric-col-left">
          <div className="metric-label">Снято за 7д</div>
          <div className="metric-value num">{totalClosed.toLocaleString("ru-RU")}</div>
          <div className="metric-sub">первая цена → финальная</div>
        </div>
        <div className="metric-col-right">
          <div className="metric-label">Ещё в продаже</div>
          <div className="metric-value num">{totalActive.toLocaleString("ru-RU")}</div>
          <div className="metric-sub">по когортам возраста CDOM</div>
        </div>
      </section>

      <div className="analytics-subhead">Когорты CDOM: снятые за 7д против активных</div>
      <div className="cohort-list">
        {COHORT_ORDER.map(({ key, label }) => {
          const closed = rows.find((r) => r.cohort === key && r.bucket === "closed_7d") ?? null;
          const active = rows.find((r) => r.cohort === key && r.bucket === "active") ?? null;
          const closedPctAbs =
            closed?.median_discount_pct !== null && closed?.median_discount_pct !== undefined
              ? Math.abs(closed.median_discount_pct)
              : 0;
          const activePctAbs =
            active?.median_discount_pct !== null && active?.median_discount_pct !== undefined
              ? Math.abs(active.median_discount_pct)
              : 0;

          return (
            <div key={key} className="cohort-card">
              <div className="cohort-header">
                <span className="cohort-title">{label}</span>
                <span className="cohort-counts num">
                  снято {closed?.listing_count ?? 0} · акт. {active?.listing_count ?? 0}
                </span>
              </div>

              <div className="cohort-row">
                <div className="cohort-row-top">
                  <span className="cohort-badge cohort-badge-closed">Сняты 7д</span>
                  <span className="num">
                    CDOM {closed?.median_cdom_days !== null && closed?.median_cdom_days !== undefined ? `${Math.round(closed.median_cdom_days)}д` : "—"} ·{" "}
                    <strong className="text-success">
                      {fmtDiscount(closed?.median_discount_usd ?? null, closed?.median_discount_pct ?? null)}
                    </strong>
                  </span>
                </div>
                <Progress
                  value={closedPctAbs}
                  min={0}
                  max={maxAbsPct}
                  aria-label={`${label}, снятые 7д, скидка ${closedPctAbs.toFixed(1)}%`}
                >
                  <ProgressTrack>
                    <ProgressIndicator />
                  </ProgressTrack>
                </Progress>
              </div>

              <div className="cohort-row">
                <div className="cohort-row-top">
                  <span className="cohort-badge">Активные</span>
                  <span className="num">
                    CDOM {active?.median_cdom_days !== null && active?.median_cdom_days !== undefined ? `${Math.round(active.median_cdom_days)}д` : "—"} ·{" "}
                    <span>
                      {fmtDiscount(active?.median_discount_usd ?? null, active?.median_discount_pct ?? null)}
                    </span>
                  </span>
                </div>
                <Progress
                  value={activePctAbs}
                  min={0}
                  max={maxAbsPct}
                  aria-label={`${label}, активные, скидка ${activePctAbs.toFixed(1)}%`}
                >
                  <ProgressTrack>
                    <ProgressIndicator />
                  </ProgressTrack>
                </Progress>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
