import { useState } from "react";
import type { SnapshotRow } from "@metr-by/shared";
import { listingThumbUrl } from "../api/client.js";
import { fmtSignedUsd, fmtUsd, type DisplaySnapshotRow } from "../state/filters.js";

interface DealListProps {
  readonly rows: readonly DisplaySnapshotRow[];
  readonly visibleCount: number;
  readonly onLoadMore: () => void;
  readonly onSelect: (row: SnapshotRow) => void;
  readonly onReset: () => void;
  readonly emptyMessage?: string;
}

export function DealList({
  rows,
  visibleCount,
  onLoadMore,
  onSelect,
  onReset,
  emptyMessage = "Нет квартир по заданным фильтрам.",
}: DealListProps) {
  const [failedThumbs, setFailedThumbs] = useState<ReadonlySet<string>>(new Set());

  if (rows.length === 0) {
    return (
      <div className="empty-state">
        <div>{emptyMessage}</div>
        <button type="button" className="link-btn" onClick={onReset}>
          Сбросить фильтры
        </button>
      </div>
    );
  }

  const slice = rows.slice(0, visibleCount);
  const remaining = rows.length - slice.length;

  return (
    <main className="deal-list" aria-label="Лучшие предложения">
      {slice.map((row, idx) => {
        const floorWarn =
          row.floor !== null &&
          (row.floor <= 1 || (row.total_floors !== null && row.floor >= row.total_floors));
        const title = row.address || row.microdistrict || row.district || `ID ${row.ad_id}`;
        const locationLabel = row.microdistrict || row.district || "";
        const floorLabel =
          row.floor !== null
            ? row.total_floors !== null
              ? `${row.floor}/${row.total_floors}`
              : `${row.floor} эт`
            : null;

        const thumbPath =
          row.cover_image_path && !failedThumbs.has(row.cover_image_path)
            ? row.cover_image_path
            : null;

        return (
          <button
            key={row.ad_id}
            type="button"
            className="deal-row"
            onClick={() => onSelect(row)}
          >
            {thumbPath ? (
              <img
                src={listingThumbUrl(thumbPath)}
                alt=""
                width={52}
                height={40}
                loading={idx < 12 ? "eager" : "lazy"}
                decoding="async"
                referrerPolicy="no-referrer"
                className="deal-thumb"
                onError={() =>
                  setFailedThumbs((prev) => new Set([...prev, thumbPath]))
                }
              />
            ) : (
              <div className="deal-thumb deal-thumb-fallback" aria-hidden="true">
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <rect x="2" y="3" width="12" height="10" rx="1.5" />
                  <circle cx="5.5" cy="6.5" r="1" />
                  <path d="M14 10.5l-3-3-4.5 4.5" />
                </svg>
              </div>
            )}

            <div className="deal-content">
              <div className="deal-line">
                <div className="deal-title-wrap">
                  <span className="deal-rooms">{row.rooms}к</span>
                  <span className="deal-title">{title}</span>
                  {row.duplicateCount && row.duplicateCount > 1 && (
                    <span
                      className="badge-dup num"
                      title={`Скрыто ${row.duplicateCount - 1} похожих объявлений`}
                    >
                      +{row.duplicateCount - 1}
                    </span>
                  )}
                  {row.is_business_apartment && (
                    <span className="badge-biz-apt">Бизнес-апартаменты</span>
                  )}
                </div>
                <div className="deal-price-wrap num">
                  <span className="deal-price">
                    {row.price_usd !== null ? fmtUsd(row.price_usd) : "Договорная"}
                  </span>
                  {row.peer_discount_pct !== null && row.peer_discount_pct > 0 && (
                    <span className="deal-discount">−{Math.round(row.peer_discount_pct)}%</span>
                  )}
                </div>
              </div>

              <div className="deal-line">
                <div className="deal-sub-left num">
                  {(row.clusterSources && row.clusterSources.length > 0
                    ? row.clusterSources
                    : [row.source ?? "kufar"]
                  ).map((src) => (
                    <span
                      key={src}
                      className={`badge-src ${
                        src === "realt" ? "badge-src-realt" : "badge-src-kufar"
                      }`}
                    >
                      {src === "realt" ? "Realt" : "Kufar"}
                    </span>
                  ))}
                  {locationLabel ? `${locationLabel} · ` : ""}
                  {row.area_total}м²
                  {floorLabel && (
                    <>
                      {" · "}
                      <span className={floorWarn ? "text-warning" : undefined}>{floorLabel}</span>
                    </>
                  )}
                  {row.metro_station && (
                    <>
                      {" · м. "}
                      {row.metro_station}
                      {row.metro_walk_min !== null ? ` ${row.metro_walk_min}м` : ""}
                    </>
                  )}
                </div>

                <div className="deal-sub-right num">
                  {row.ppsm !== null && <span>{fmtUsd(row.ppsm)}/м²</span>}
                  {row.total_drop_usd < 0 && (
                    <span className="text-success">{fmtSignedUsd(row.total_drop_usd)}</span>
                  )}
                  <span>· {row.cdom_days}д</span>
                  <span className="deal-score" data-hot={row.deal_score >= 85 ? "true" : undefined}>
                    {row.deal_score}
                  </span>
                </div>
              </div>
            </div>
          </button>
        );
      })}

      {remaining > 0 && (
        <div className="load-more-wrap">
          <button type="button" className="load-more-btn" onClick={onLoadMore}>
            Показать ещё ({Math.min(50, remaining)} из {remaining})
          </button>
        </div>
      )}
    </main>
  );
}
