import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import {
  matchesWatchedAddress,
  type CreateWatchlistRequest,
  type WatchlistItem,
} from "@metr-by/shared";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@ui-sdk/react/dialog";
import {
  Drawer,
  DrawerBackdrop,
  DrawerClose,
  DrawerContent,
  DrawerTitle,
} from "@ui-sdk/react/drawer";
import {
  fetchListingDetail,
  listingFullUrl,
  listingThumbUrl,
  type ListingDetailRecord,
} from "../api/client.js";
import { fmtSignedUsd, fmtUsd, type DisplaySnapshotRow } from "../state/filters.js";

const INITIAL_VISIBLE_LINKS = 5;

function buildFallbackAdLink(adId: string, source: "kufar" | "realt"): string {
  if (source === "realt") {
    return `https://realt.by/sale-flats/object/${adId.replace(/^realt:/i, "")}/`;
  }
  return `https://re.kufar.by/vi/${adId}`;
}

interface ListingDrawerProps {
  readonly selectedAdId: string | null;
  readonly selectedRow: DisplaySnapshotRow | null;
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
  const visiblePhotos = photos.slice(0, 10);
  const [activeIdx, setActiveIdx] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const [fullFallback, setFullFallback] = useState<ReadonlySet<string>>(new Set());
  const stripRef = useRef<HTMLDivElement | null>(null);
  const swipeRef = useRef<{ x: number; y: number } | null>(null);

  const safeIdx = Math.min(activeIdx, Math.max(0, visiblePhotos.length - 1));
  const activePath = visiblePhotos[safeIdx] ?? "";

  useEffect(() => {
    setActiveIdx(0);
    setLightboxOpen(false);
    setZoomed(false);
    setFullFallback(new Set());
  }, [photos.length, visiblePhotos[0]]);

  const step = useCallback(
    (delta: number) => {
      if (visiblePhotos.length <= 1) return;
      setActiveIdx((prev) => (prev + delta + visiblePhotos.length) % visiblePhotos.length);
      setZoomed(false);
    },
    [visiblePhotos.length],
  );

  useEffect(() => {
    if (!lightboxOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        step(-1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        step(1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightboxOpen, step]);

  useEffect(() => {
    const activeBtn = stripRef.current?.querySelector<HTMLButtonElement>('[data-active="true"]');
    activeBtn?.scrollIntoView?.({ behavior: "smooth", inline: "center", block: "nearest" });
  }, [safeIdx]);

  if (visiblePhotos.length === 0) return null;

  const activeThumbSrc = listingThumbUrl(activePath);
  const activeFullSrc = fullFallback.has(activePath)
    ? activeThumbSrc
    : listingFullUrl(activePath);

  const handleSwipeStart = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    swipeRef.current = { x: e.clientX, y: e.clientY };
  };

  const handleSwipeEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    const start = swipeRef.current;
    swipeRef.current = null;
    if (!start) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) {
      step(dx < 0 ? 1 : -1);
    }
  };

  return (
    <div className="photo-gallery" onPointerDown={(e) => e.stopPropagation()}>
      <div
        className="photo-hero"
        onPointerDown={handleSwipeStart}
        onPointerUp={handleSwipeEnd}
      >
        <img
          src={activeThumbSrc}
          alt=""
          aria-hidden="true"
          className="photo-hero-blur"
          referrerPolicy="no-referrer"
        />
        <button
          type="button"
          className="photo-hero-trigger"
          aria-label={`Увеличить фото ${safeIdx + 1} из ${visiblePhotos.length}`}
          onClick={() => {
            setZoomed(false);
            setLightboxOpen(true);
          }}
        >
          <img
            src={activeThumbSrc}
            alt={title}
            loading="eager"
            draggable={false}
            referrerPolicy="no-referrer"
            className="photo-hero-img"
            onError={() => onImageError(activePath)}
          />
        </button>

        {visiblePhotos.length > 1 && (
          <>
            <button
              type="button"
              className="photo-hero-arrow photo-hero-prev"
              aria-label="Предыдущее фото"
              onClick={() => step(-1)}
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M10 3.5L5.5 8 10 12.5" />
              </svg>
            </button>
            <button
              type="button"
              className="photo-hero-arrow photo-hero-next"
              aria-label="Следующее фото"
              onClick={() => step(1)}
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M6 3.5L10.5 8 6 12.5" />
              </svg>
            </button>
          </>
        )}

        <button
          type="button"
          className="photo-expand-btn"
          aria-label="Открыть во весь экран"
          onClick={() => {
            setZoomed(false);
            setLightboxOpen(true);
          }}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M10 2h4v4M6 14H2v-4M14 2l-4.5 4.5M2 14l4.5-4.5" />
          </svg>
        </button>

        <div className="photo-counter-pill num" data-testid="photo-hero-counter">
          {safeIdx + 1} / {visiblePhotos.length}
        </div>
      </div>

      {visiblePhotos.length > 1 && (
        <div
          ref={stripRef}
          className="photo-thumb-strip"
          aria-label="Миниатюры фотографий"
        >
          {visiblePhotos.map((path, i) => (
            <button
              key={path}
              type="button"
              className="photo-thumb-btn"
              data-active={i === safeIdx ? "true" : "false"}
              aria-label={`Фото ${i + 1} из ${visiblePhotos.length}`}
              onClick={() => setActiveIdx(i)}
            >
              <img
                src={listingThumbUrl(path)}
                alt=""
                loading="lazy"
                draggable={false}
                referrerPolicy="no-referrer"
                className="photo-thumb-mini"
                onError={() => onImageError(path)}
              />
            </button>
          ))}
        </div>
      )}

      <Dialog
        open={lightboxOpen}
        onOpenChange={(nextOpen) => {
          setLightboxOpen(nextOpen);
          if (!nextOpen) setZoomed(false);
        }}
      >
        <DialogBackdrop className="lightbox-backdrop" />
        <DialogContent className="lightbox-content">
          <div className="lightbox-header">
            <DialogTitle className="lightbox-title num">
              {safeIdx + 1} / {visiblePhotos.length} · {title}
            </DialogTitle>
            <div className="lightbox-actions">
              <button
                type="button"
                className="lightbox-btn"
                onClick={() => setZoomed((z) => !z)}
              >
                {zoomed ? "Сбросить 1×" : "Увеличить 2×"}
              </button>
              <DialogClose className="lightbox-close" aria-label="Закрыть просмотр">
                ✕
              </DialogClose>
            </div>
          </div>

          <div
            className="lightbox-stage"
            onPointerDown={handleSwipeStart}
            onPointerUp={handleSwipeEnd}
          >
            {visiblePhotos.length > 1 && (
              <button
                type="button"
                className="lightbox-nav lightbox-prev"
                aria-label="Предыдущее фото"
                onClick={() => step(-1)}
              >
                ‹
              </button>
            )}

            <button
              type="button"
              className="lightbox-zoom-wrap"
              data-zoomed={zoomed ? "true" : "false"}
              aria-label={zoomed ? "Уменьшить фото" : "Увеличить фото"}
              onClick={() => setZoomed((z) => !z)}
            >
              <img
                src={activeFullSrc}
                alt={title}
                draggable={false}
                referrerPolicy="no-referrer"
                className="lightbox-img"
                onError={() => {
                  if (!fullFallback.has(activePath)) {
                    setFullFallback((prev) => new Set([...prev, activePath]));
                  }
                }}
              />
            </button>

            {visiblePhotos.length > 1 && (
              <button
                type="button"
                className="lightbox-nav lightbox-next"
                aria-label="Следующее фото"
                onClick={() => step(1)}
              >
                ›
              </button>
            )}
          </div>

          {visiblePhotos.length > 1 && (
            <div className="lightbox-footer">
              <div className="lightbox-thumbs" aria-label="Все фотографии">
                {visiblePhotos.map((path, i) => (
                  <button
                    key={path}
                    type="button"
                    className="lightbox-thumb-btn"
                    data-active={i === safeIdx ? "true" : "false"}
                    aria-label={`Перейти к фото ${i + 1}`}
                    onClick={() => {
                      setActiveIdx(i);
                      setZoomed(false);
                    }}
                  >
                    <img
                      src={listingThumbUrl(path)}
                      alt=""
                      draggable={false}
                      referrerPolicy="no-referrer"
                      className="photo-thumb-mini"
                    />
                  </button>
                ))}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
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
  const [showAllLinks, setShowAllLinks] = useState(false);

  const activeAdId = selectedAdId ?? selectedRow?.ad_id ?? null;

  useEffect(() => {
    setShowAllLinks(false);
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
                  const adsById = new Map<
                    string,
                    {
                      ad_id: string;
                      source: "kufar" | "realt";
                      ad_link: string;
                      price_usd: number | null;
                    }
                  >();

                  const mainSource = (listing.source ??
                    (listing.ad_id.startsWith("realt:") ? "realt" : "kufar")) as
                    | "kufar"
                    | "realt";
                  adsById.set(listing.ad_id, {
                    ad_id: listing.ad_id,
                    source: mainSource,
                    ad_link: listing.ad_link,
                    price_usd: listing.price_usd,
                  });

                  for (const s of detail.cluster_siblings) {
                    if (adsById.has(s.ad_id)) continue;
                    const src = (s.source ?? (s.ad_id.startsWith("realt:") ? "realt" : "kufar")) as
                      | "kufar"
                      | "realt";
                    adsById.set(s.ad_id, {
                      ad_id: s.ad_id,
                      source: src,
                      ad_link: s.ad_link,
                      price_usd: s.price_usd,
                    });
                  }

                  for (const s of selectedRow?.collapsedSiblings ?? []) {
                    if (adsById.has(s.ad_id)) continue;
                    const src = (s.source ?? (s.ad_id.startsWith("realt:") ? "realt" : "kufar")) as
                      | "kufar"
                      | "realt";
                    adsById.set(s.ad_id, {
                      ad_id: s.ad_id,
                      source: src,
                      ad_link: buildFallbackAdLink(s.ad_id, src),
                      price_usd: s.price_usd,
                    });
                  }

                  const allAds = [...adsById.values()].sort((a, b) => {
                    const priceDiff =
                      (a.price_usd ?? Number.MAX_SAFE_INTEGER) -
                      (b.price_usd ?? Number.MAX_SAFE_INTEGER);
                    return priceDiff !== 0 ? priceDiff : a.ad_id.localeCompare(b.ad_id);
                  });

                  const portalCounts = new Map<string, number>();
                  for (const item of allAds) {
                    portalCounts.set(item.source, (portalCounts.get(item.source) ?? 0) + 1);
                  }

                  const hasOverflow = allAds.length > INITIAL_VISIBLE_LINKS;
                  const visibleAds =
                    hasOverflow && !showAllLinks
                      ? allAds.slice(0, INITIAL_VISIBLE_LINKS)
                      : allAds;
                  const hiddenCount = allAds.length - visibleAds.length;

                  return (
                    <div className={allAds.length > 1 ? "detail-section" : undefined}>
                      {allAds.length > 1 && (
                        <div className="field-label num">Объявления ({allAds.length})</div>
                      )}
                      <div className="ext-links-stack">
                        {visibleAds.map((item, idx) => {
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
                        {hasOverflow && (
                          <button
                            type="button"
                            className="ext-link-more num"
                            onClick={() => setShowAllLinks((v) => !v)}
                          >
                            {showAllLinks ? "Свернуть" : `Показать ещё ${hiddenCount}`}
                          </button>
                        )}
                      </div>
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
