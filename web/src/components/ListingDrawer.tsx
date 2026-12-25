import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import {
  matchesWatchedAddress,
  type CreateWatchlistRequest,
  type SnapshotRow,
  type WatchlistItem,
} from "@metr-by/shared";
import {
  Drawer,
  DrawerBackdrop,
  DrawerClose,
  DrawerContent,
  DrawerTitle,
} from "@ui-sdk/react/drawer";
import { fetchListingDetail, listingThumbUrl, type ListingDetailRecord } from "../api/client.js";
import { fmtSignedUsd, fmtUsd } from "../state/filters.js";

interface ListingDrawerProps {
  readonly selectedAdId: string | null;
  readonly selectedRow: SnapshotRow | null;
  readonly onClose: () => void;
  readonly watchlist?: readonly WatchlistItem[];
  readonly watchBusy?: boolean;
  readonly onAddWatch?: (input: CreateWatchlistRequest) => Promise<boolean>;
  readonly onRemoveWatch?: (id: string) => Promise<void>;
  readonly fetcher?: typeof fetch;
}

function parseImagePaths(json: string): string[] {
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
}

function PhotoGallery({
  photos,
  title,
  onImageError,
}: {
  readonly photos: readonly string[];
  readonly title: string;
  readonly onImageError: (path: string) => void;
}) {
  const stripRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ pointerId: number; startX: number; startLeft: number } | null>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);
  const [dragging, setDragging] = useState(false);

  const updateScrollState = useCallback(() => {
    const el = stripRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 2);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
  }, []);

  useEffect(() => {
    updateScrollState();
    const el = stripRef.current;
    if (!el) return;

    // Non-passive listener so vertical mouse wheel translates to horizontal gallery scroll.
    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth) return;
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      const atStart = el.scrollLeft <= 0 && e.deltaY < 0;
      const atEnd = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1 && e.deltaY > 0;
      if (atStart || atEnd) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    };

    el.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("resize", updateScrollState);
    return () => {
      el.removeEventListener("wheel", onWheel);
      window.removeEventListener("resize", updateScrollState);
    };
  }, [photos.length, updateScrollState]);

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== "mouse" || e.button !== 0) return;
    const el = stripRef.current;
    if (!el || el.scrollWidth <= el.clientWidth) return;
    e.stopPropagation();
    dragRef.current = { pointerId: e.pointerId, startX: e.clientX, startLeft: el.scrollLeft };
    el.setPointerCapture?.(e.pointerId);
    setDragging(true);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const el = stripRef.current;
    if (!drag || !el || drag.pointerId !== e.pointerId) return;
    el.scrollLeft = drag.startLeft - (e.clientX - drag.startX);
  };

  const handlePointerEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;
    stripRef.current?.releasePointerCapture?.(e.pointerId);
    setDragging(false);
  };

  const scrollStep = (dir: -1 | 1) => {
    const el = stripRef.current;
    if (!el) return;
    const delta = Math.max(200, Math.round(el.clientWidth * 0.7)) * dir;
    if (typeof el.scrollBy === "function") {
      el.scrollBy({ left: delta, behavior: "smooth" });
    } else {
      el.scrollLeft += delta;
    }
  };

  return (
    <div className="photo-gallery">
      <div
        ref={stripRef}
        className="photo-strip"
        aria-label="Фотографии квартиры"
        tabIndex={0}
        data-dragging={dragging ? "true" : undefined}
        onScroll={updateScrollState}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
      >
        {photos.slice(0, 10).map((path) => (
          <img
            key={path}
            src={listingThumbUrl(path)}
            alt={title}
            loading="eager"
            draggable={false}
            referrerPolicy="no-referrer"
            className="photo-thumb"
            onLoad={updateScrollState}
            onError={() => onImageError(path)}
          />
        ))}
      </div>
      {canScrollLeft && (
        <button
          type="button"
          className="photo-nav-btn photo-nav-prev"
          aria-label="Предыдущее фото"
          onClick={() => scrollStep(-1)}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M10 3.5L5.5 8 10 12.5" />
          </svg>
        </button>
      )}
      {canScrollRight && (
        <button
          type="button"
          className="photo-nav-btn photo-nav-next"
          aria-label="Следующее фото"
          onClick={() => scrollStep(1)}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M6 3.5L10.5 8 6 12.5" />
          </svg>
        </button>
      )}
    </div>
  );
}

export function ListingDrawer({
  selectedAdId,
  selectedRow,
  onClose,
  watchlist = [],
  watchBusy = false,
  onAddWatch,
  onRemoveWatch,
  fetcher,
}: ListingDrawerProps) {
  const [detail, setDetail] = useState<ListingDetailRecord | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failedImages, setFailedImages] = useState<ReadonlySet<string>>(new Set());

  const activeAdId = selectedAdId ?? selectedRow?.ad_id ?? null;

  useEffect(() => {
    if (!activeAdId) {
      setDetail(null);
      setError(null);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    setDetail(null);
    setFailedImages(new Set());

    fetchListingDetail(activeAdId, fetcher)
      .then((res) => {
        if (!cancelled) {
          setDetail(res);
          setLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError("Объявление не найдено в базе.");
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activeAdId, fetcher]);

  const listing = detail?.listing;
  const photos = listing
    ? parseImagePaths(listing.image_paths_json).filter((p) => !failedImages.has(p))
    : [];

  const title =
    listing?.address ||
    selectedRow?.address ||
    listing?.subject ||
    (activeAdId ? `Квартира #${activeAdId}` : "");

  const ppsm =
    selectedRow?.ppsm ??
    (listing?.price_usd != null && listing.area_total > 0
      ? Math.round(listing.price_usd / listing.area_total)
      : null);

  const cdomDays =
    selectedRow?.cdom_days ??
    (listing?.first_seen_at
      ? Math.max(
          0,
          Math.floor((Date.now() - new Date(listing.first_seen_at).getTime()) / 86_400_000),
        )
      : 0);

  const isNewBuild = selectedRow ? selectedRow.is_new_build : listing?.is_new_build === 1;
  const isBusinessApartment =
    selectedRow?.is_business_apartment === true || listing?.is_business_apartment === 1;
  const source =
    listing?.source ??
    selectedRow?.source ??
    (activeAdId?.startsWith("realt:") ? "realt" : "kufar");
  const portalName = source === "realt" ? "Realt.by" : "Kufar";
  const displayAdId = activeAdId?.replace(/^realt:/i, "") ?? "";

  const livingRatio =
    listing && listing.area_living && listing.area_total > 0
      ? Math.round((listing.area_living / listing.area_total) * 100)
      : null;

  const watchCandidate = listing
    ? {
        address: listing.address ?? selectedRow?.address ?? null,
        yandex_building_key: listing.yandex_building_key ?? null,
        lat: listing.lat ?? selectedRow?.lat ?? null,
        lon: listing.lon ?? selectedRow?.lon ?? null,
      }
    : null;

  const matchedWatch = watchCandidate
    ? watchlist.find((w) => matchesWatchedAddress(watchCandidate, w)) ?? null
    : null;

  const canWatch =
    Boolean(onAddWatch && onRemoveWatch) &&
    watchCandidate !== null &&
    Boolean(watchCandidate.address || watchCandidate.yandex_building_key || (watchCandidate.lat != null && watchCandidate.lon != null));

  const handleToggleWatch = () => {
    if (!watchCandidate || !onAddWatch || !onRemoveWatch) return;
    if (matchedWatch) {
      void onRemoveWatch(matchedWatch.id);
    } else {
      const label = (watchCandidate.address || title || "").trim();
      if (!label) return;
      void onAddWatch({
        label,
        yandex_building_key: watchCandidate.yandex_building_key,
        lat: watchCandidate.lat,
        lon: watchCandidate.lon,
      });
    }
  };

  return (
    <Drawer
      driver="pointer"
      open={activeAdId !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DrawerBackdrop />
      <DrawerContent>
        <div className="sheet-grip" aria-hidden="true" />
        <div className="sheet-header">
          <DrawerTitle className="sheet-title mono">
            {activeAdId
              ? `${portalName} #${displayAdId} · ${isNewBuild ? "Новостройка" : "Вторичка"}${
                  listing?.status === "inactive" ? " · Снято с публикации" : ""
                }`
              : "Квартира"}
          </DrawerTitle>
          <DrawerClose className="icon-close-btn" aria-label="Закрыть карточку">
            <svg
              width="16"
              height="16"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M4 4l8 8M12 4l-8 8" />
            </svg>
          </DrawerClose>
        </div>

        {activeAdId && (
          <div className="sheet-body">
            {loading && <div className="photo-placeholder">Загрузка данных…</div>}
            {error && <div className="photo-placeholder">{error}</div>}

            {!loading && listing && (
              <>
                {photos.length > 0 ? (
                  <PhotoGallery
                    photos={photos}
                    title={title}
                    onImageError={(path) =>
                      setFailedImages((prev) => new Set([...prev, path]))
                    }
                  />
                ) : (
                  <div className="photo-placeholder">Нет доступных фото</div>
                )}

                <div>
                  {isBusinessApartment && (
                    <div style={{ marginBottom: 6 }}>
                      <span className="badge-biz-apt">Бизнес-апартаменты</span>
                    </div>
                  )}
                  <div style={{ fontSize: 15, fontWeight: 600 }}>
                    {listing.rooms}-комн. · {title}
                  </div>
                  <div className="text-muted" style={{ marginTop: 2 }}>
                    {[listing.district, listing.microdistrict, listing.apartment_complex]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                  {canWatch && (
                    <div style={{ marginTop: 8 }}>
                      <button
                        type="button"
                        className={`watch-toggle-btn${matchedWatch ? " is-watched" : ""}`}
                        disabled={watchBusy}
                        onClick={handleToggleWatch}
                      >
                        {matchedWatch ? "В отслеживаемых" : "Следить за домом"}
                      </button>
                    </div>
                  )}
                </div>

                <div className="detail-price-bar num">
                  <div>
                    <div className="detail-price-main">
                      {listing.price_usd !== null ? fmtUsd(listing.price_usd) : "Договорная"}
                    </div>
                    <div className="text-muted">
                      {ppsm !== null ? `${fmtUsd(ppsm)}/м²` : "—"}
                      {listing.peer_discount_pct !== null && listing.peer_discount_pct > 0 && (
                        <span className="text-success">
                          {" "}
                          · ниже рынка на {listing.peer_discount_pct}%
                        </span>
                      )}
                    </div>
                  </div>
                  <div style={{ textAlign: "right" }}>
                    <div className="text-muted">Оценка</div>
                    <div
                      className="deal-score"
                      data-hot={listing.deal_score >= 85 ? "true" : undefined}
                      style={{ fontSize: 17 }}
                    >
                      {listing.deal_score}/100
                    </div>
                  </div>
                </div>

                <dl className="spec-ledger">
                  <div className="spec-row">
                    <dt>Площадь / СНБ</dt>
                    <dd className="num">
                      {listing.area_total}
                      {listing.area_snb ? ` / ${listing.area_snb}` : ""} м²
                    </dd>
                  </div>
                  {listing.area_living !== null && (
                    <div className="spec-row">
                      <dt>Жилая</dt>
                      <dd className="num">
                        {listing.area_living} м²{livingRatio !== null ? ` (${livingRatio}%)` : ""}
                      </dd>
                    </div>
                  )}
                  <div className="spec-row">
                    <dt>Этаж</dt>
                    <dd className="num">
                      {listing.floor !== null
                        ? listing.total_floors !== null
                          ? `${listing.floor} из ${listing.total_floors}`
                          : `${listing.floor}`
                        : "—"}
                    </dd>
                  </div>
                  <div className="spec-row">
                    <dt>Дом</dt>
                    <dd>
                      {[
                        listing.year_built ? `${listing.year_built} г.` : null,
                        listing.house_type,
                      ]
                        .filter(Boolean)
                        .join(" · ") || "—"}
                    </dd>
                  </div>
                  {listing.flat_repair && (
                    <div className="spec-row">
                      <dt>Ремонт</dt>
                      <dd>{listing.flat_repair}</dd>
                    </div>
                  )}
                  {listing.metro_station && (
                    <div className="spec-row">
                      <dt>Метро</dt>
                      <dd className="num">
                        м. {listing.metro_station}
                        {listing.metro_walk_min !== null ? ` · ${listing.metro_walk_min} мин` : ""}
                      </dd>
                    </div>
                  )}
                  <div className="spec-row">
                    <dt>В продаже (CDOM)</dt>
                    <dd className="num">{cdomDays} дн.</dd>
                  </div>
                </dl>

                {detail.price_history.length > 0 && (() => {
                  const oldestEvent = detail.price_history[detail.price_history.length - 1];
                  const startPrice =
                    listing.first_price_usd ?? oldestEvent?.prev_price_usd ?? null;
                  return (
                    <div className="detail-section">
                      <div className="field-label">История цены</div>
                      <div className="detail-list num">
                        {detail.price_history.map((h) => (
                          <div
                            key={`${h.observed_at}-${h.new_price_usd}`}
                            className="detail-list-row"
                          >
                            <span className="text-muted">{formatShortDate(h.observed_at)}</span>
                            <span>{fmtUsd(h.new_price_usd)}</span>
                            <span className={h.delta_usd < 0 ? "text-success" : "text-muted"}>
                              {fmtSignedUsd(h.delta_usd)}
                            </span>
                          </div>
                        ))}
                        {startPrice !== null && (
                          <div className="detail-list-row">
                            <span className="text-muted">
                              {formatShortDate(listing.first_seen_at)}
                            </span>
                            <span>{fmtUsd(startPrice)}</span>
                            <span className="text-muted">старт</span>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })()}

                {detail.ai_verdict && (
                  <div className="detail-section">
                    <div className="field-label">Краткий разбор ИИ</div>
                    <p style={{ margin: 0, lineHeight: 1.5 }}>{detail.ai_verdict.summary}</p>
                  </div>
                )}

                {(() => {
                  const allAds = [
                    {
                      ad_id: listing.ad_id,
                      source: (listing.source ??
                        (listing.ad_id.startsWith("realt:") ? "realt" : "kufar")) as
                        | "kufar"
                        | "realt",
                      ad_link: listing.ad_link,
                      price_usd: listing.price_usd,
                    },
                    ...detail.cluster_siblings.map((s) => ({
                      ad_id: s.ad_id,
                      source: (s.source ?? (s.ad_id.startsWith("realt:") ? "realt" : "kufar")) as
                        | "kufar"
                        | "realt",
                      ad_link: s.ad_link,
                      price_usd: s.price_usd,
                    })),
                  ].sort(
                    (a, b) =>
                      (a.price_usd ?? Number.MAX_SAFE_INTEGER) -
                      (b.price_usd ?? Number.MAX_SAFE_INTEGER),
                  );

                  const portalCounts = new Map<string, number>();
                  for (const item of allAds) {
                    portalCounts.set(item.source, (portalCounts.get(item.source) ?? 0) + 1);
                  }

                  return (
                    <div className="ext-links-stack">
                      {allAds.map((item, idx) => {
                        const labelPortal = item.source === "realt" ? "Realt.by" : "Kufar";
                        const dupSamePortal = (portalCounts.get(item.source) ?? 0) > 1;
                        const shortId = item.ad_id.replace(/^realt:/i, "");
                        const pricePart =
                          allAds.length > 1
                            ? ` · ${item.price_usd !== null ? fmtUsd(item.price_usd) : "Договорная"}`
                            : "";
                        const idPart = dupSamePortal ? ` #${shortId}` : "";
                        return (
                          <a
                            key={item.ad_id}
                            href={item.ad_link}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={idx === 0 ? "ext-link num" : "ext-link-secondary num"}
                          >
                            Открыть на {labelPortal}
                            {idPart}
                            {pricePart}
                          </a>
                        );
                      })}
                    </div>
                  );
                })()}
              </>
            )}
          </div>
        )}
      </DrawerContent>
    </Drawer>
  );
}
