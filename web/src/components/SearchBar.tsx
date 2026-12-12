import { useEffect, useMemo, useRef, useState } from "react";
import type { GeocodeSuggestion, SnapshotRow } from "@metr-by/shared";
import { fetchGeocodeSuggestions } from "../api/client.js";
import { filterRows, type FilterState } from "../state/filters.js";
import {
  countGeoMatches,
  defaultRadiusForKind,
  formatRadiusLabel,
  matchApartmentComplexes,
  matchBuildingsWithHouseNumber,
  parseKufarLinkOrId,
  RADIUS_OPTIONS,
  type BuildingSuggestion,
  type ComplexSuggestion,
} from "../state/search.js";

interface SearchBarProps {
  readonly allRows: readonly SnapshotRow[];
  readonly filters: FilterState;
  readonly onChange: (next: FilterState) => void;
  readonly onOpenAdId: (adId: string) => void;
  readonly fetcher?: typeof fetch;
}

type DropdownItem =
  | { readonly kind: "complex"; readonly item: ComplexSuggestion }
  | { readonly kind: "building"; readonly item: BuildingSuggestion }
  | { readonly kind: "geo"; readonly item: GeocodeSuggestion; readonly count: number };

export function SearchBar({
  allRows,
  filters,
  onChange,
  onOpenAdId,
  fetcher,
}: SearchBarProps) {
  const [input, setInput] = useState("");
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [degraded, setDegraded] = useState(false);
  const [suggestions, setSuggestions] = useState<readonly GeocodeSuggestion[]>([]);
  const [activeIndex, setActiveIndex] = useState(-1);
  const wrapRef = useRef<HTMLDivElement>(null);

  const detectedAdId = useMemo(() => parseKufarLinkOrId(input), [input]);
  const activeAdMatch = useMemo(
    () => (detectedAdId ? allRows.find((r) => r.ad_id === detectedAdId) ?? null : null),
    [allRows, detectedAdId],
  );

  // Base rows reflecting active Rooms/Market/FiltersSheet filters (excluding current search, no sort)
  const baseRows = useMemo(
    () =>
      filterRows(allRows, {
        ...filters,
        geo: null,
        apartmentComplex: null,
        adIdQuery: null,
        textQuery: "",
      }),
    [allRows, filters],
  );

  const complexSuggestions = useMemo(
    () => (detectedAdId ? [] : matchApartmentComplexes(baseRows, input, 4)),
    [baseRows, input, detectedAdId],
  );

  // Exact building fallback ONLY when query includes a house number (e.g. "савицкого 27")
  const buildingSuggestions = useMemo(
    () => (detectedAdId ? [] : matchBuildingsWithHouseNumber(baseRows, input, 3)),
    [baseRows, input, detectedAdId],
  );

  const combinedItems: DropdownItem[] = useMemo(() => {
    const hasNominatimHouse = suggestions.some((s) => s.kind === "house");
    const items: DropdownItem[] = [];

    for (const c of complexSuggestions) {
      items.push({ kind: "complex", item: c });
    }
    if (!hasNominatimHouse) {
      for (const b of buildingSuggestions) {
        items.push({ kind: "building", item: b });
      }
    }
    for (const s of suggestions) {
      const radiusMeters = defaultRadiusForKind(s.kind);
      const count = countGeoMatches(baseRows, {
        lat: s.lat,
        lon: s.lon,
        radiusMeters,
        bbox: s.bbox,
      });
      items.push({ kind: "geo", item: s, count });
    }

    return items;
  }, [complexSuggestions, buildingSuggestions, suggestions, baseRows]);

  // Sync input when external chip/reset clears search filters
  useEffect(() => {
    if (!filters.geo && !filters.adIdQuery && !filters.textQuery && !filters.apartmentComplex) {
      setInput("");
    }
  }, [filters.geo, filters.adIdQuery, filters.textQuery, filters.apartmentComplex]);

  // Close popover on outside click
  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, []);

  // External Nominatim geocode for streets & addresses
  useEffect(() => {
    const trimmed = input.trim();
    if (detectedAdId || trimmed.length < 3) {
      setSuggestions([]);
      setLoading(false);
      setDegraded(false);
      setActiveIndex(-1);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => {
      setLoading(true);
      fetchGeocodeSuggestions(trimmed, controller.signal, fetcher)
        .then((res) => {
          if (!controller.signal.aborted) {
            setSuggestions(res.suggestions);
            setDegraded(Boolean(res.degraded));
            setActiveIndex(-1);
            setLoading(false);
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setSuggestions([]);
            setDegraded(true);
            setLoading(false);
          }
        });
    }, 450);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [input, detectedAdId, fetcher]);

  const selectComplex = (c: ComplexSuggestion) => {
    setInput(c.name);
    setOpen(false);
    setSuggestions([]);
    onChange({
      ...filters,
      apartmentComplex: c.name,
      geo: null,
      adIdQuery: null,
      textQuery: "",
      sort: filters.sort === "distance" ? "score" : filters.sort,
    });
  };

  const selectBuilding = (b: BuildingSuggestion) => {
    setInput(b.label);
    setOpen(false);
    setSuggestions([]);
    onChange({
      ...filters,
      apartmentComplex: null,
      geo: {
        label: b.label,
        lat: b.lat,
        lon: b.lon,
        radiusMeters: defaultRadiusForKind("house"),
      },
      adIdQuery: null,
      textQuery: "",
    });
  };

  const selectSuggestion = (s: GeocodeSuggestion) => {
    setInput(s.label);
    setOpen(false);
    setSuggestions([]);
    onChange({
      ...filters,
      apartmentComplex: null,
      geo: {
        label: s.label,
        lat: s.lat,
        lon: s.lon,
        radiusMeters: defaultRadiusForKind(s.kind),
        ...(s.bbox ? { bbox: s.bbox } : {}),
      },
      adIdQuery: null,
      textQuery: "",
    });
  };

  const openDetectedAd = (id: string) => {
    setOpen(false);
    onOpenAdId(id);
  };

  const applyTextFallback = () => {
    const trimmed = input.trim();
    setOpen(false);
    if (!trimmed) {
      onChange({
        ...filters,
        apartmentComplex: null,
        geo: null,
        adIdQuery: null,
        textQuery: "",
        sort: filters.sort === "distance" ? "score" : filters.sort,
      });
      return;
    }
    onChange({
      ...filters,
      apartmentComplex: null,
      geo: null,
      adIdQuery: null,
      textQuery: trimmed,
      sort: filters.sort === "distance" ? "score" : filters.sort,
    });
  };

  const clearAll = () => {
    setInput("");
    setSuggestions([]);
    setOpen(false);
    onChange({
      ...filters,
      apartmentComplex: null,
      geo: null,
      adIdQuery: null,
      textQuery: "",
      sort: filters.sort === "distance" ? "score" : filters.sort,
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      setOpen(false);
      return;
    }
    if (detectedAdId) {
      if (e.key === "Enter") {
        e.preventDefault();
        openDetectedAd(detectedAdId);
      }
      return;
    }
    if (e.key === "ArrowDown") {
      if (combinedItems.length > 0) {
        e.preventDefault();
        setOpen(true);
        setActiveIndex((prev) => (prev + 1) % combinedItems.length);
      }
      return;
    }
    if (e.key === "ArrowUp") {
      if (combinedItems.length > 0) {
        e.preventDefault();
        setActiveIndex((prev) => (prev <= 0 ? combinedItems.length - 1 : prev - 1));
      }
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      if (open && activeIndex >= 0 && combinedItems[activeIndex]) {
        const picked = combinedItems[activeIndex]!;
        if (picked.kind === "complex") selectComplex(picked.item);
        else if (picked.kind === "building") selectBuilding(picked.item);
        else selectSuggestion(picked.item);
      } else {
        applyTextFallback();
      }
    }
  };

  const showPopover =
    open &&
    (Boolean(detectedAdId) ||
      loading ||
      combinedItems.length > 0 ||
      (degraded && input.trim().length >= 3));

  return (
    <div className="search-block" ref={wrapRef}>
      <div className="search-input-wrap">
        <svg
          className="search-icon"
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <circle cx="7" cy="7" r="4.8" />
          <path d="M10.8 10.8L14 14" />
        </svg>

        <input
          type="search"
          className="search-input"
          aria-label="Адрес, ЖК или ссылка Kufar"
          placeholder="Адрес, ЖК или ссылка Kufar"
          value={input}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            const nextVal = e.target.value;
            setInput(nextVal);
            setOpen(true);
            if (!nextVal.trim()) {
              onChange({
                ...filters,
                apartmentComplex: null,
                geo: null,
                adIdQuery: null,
                textQuery: "",
                sort: filters.sort === "distance" ? "score" : filters.sort,
              });
            }
          }}
          onKeyDown={handleKeyDown}
        />

        {(input ||
          filters.geo ||
          filters.textQuery ||
          filters.adIdQuery ||
          filters.apartmentComplex) && (
          <button
            type="button"
            className="search-clear-btn"
            aria-label="Очистить поиск"
            onClick={clearAll}
          >
            ×
          </button>
        )}
      </div>

      {showPopover && (
        <div className="search-dropdown" role="listbox" aria-label="Подсказки поиска">
          {detectedAdId ? (
            <button
              type="button"
              role="option"
              aria-selected="true"
              className="search-option"
              data-active="true"
              onClick={() => openDetectedAd(detectedAdId)}
            >
              <span className="search-option-main">
                <span className="search-option-title">
                  {activeAdMatch
                    ? `Открыть #${detectedAdId} · ${activeAdMatch.rooms}к, ${activeAdMatch.address ?? activeAdMatch.microdistrict ?? "Минск"}`
                    : `Найти объявление #${detectedAdId} в архиве`}
                </span>
                <span className="search-option-sub">
                  {activeAdMatch ? "Активное объявление" : "Запрос к базе по ID"}
                </span>
              </span>
              <span className="search-option-count num">{activeAdMatch ? "1" : "архив"}</span>
            </button>
          ) : (
            <>
              {combinedItems.map((entry, idx) => {
                if (entry.kind === "complex") {
                  return (
                    <button
                      key={`complex:${entry.item.name}`}
                      type="button"
                      role="option"
                      aria-selected={idx === activeIndex}
                      className="search-option"
                      data-active={idx === activeIndex ? "true" : undefined}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => selectComplex(entry.item)}
                    >
                      <span className="search-option-main">
                        <span className="search-option-title">{entry.item.name}</span>
                        <span className="search-option-sub">Жилой комплекс</span>
                      </span>
                      <span className="search-option-count num">
                        {entry.item.count.toLocaleString("ru-RU")}
                      </span>
                    </button>
                  );
                }

                if (entry.kind === "building") {
                  return (
                    <button
                      key={entry.item.id}
                      type="button"
                      role="option"
                      aria-selected={idx === activeIndex}
                      className="search-option"
                      data-active={idx === activeIndex ? "true" : undefined}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => selectBuilding(entry.item)}
                    >
                      <span className="search-option-main">
                        <span className="search-option-title">{entry.item.label}</span>
                        <span className="search-option-sub">
                          {entry.item.sublabel} · точный дом · ≤100 м
                        </span>
                      </span>
                      <span className="search-option-count num">
                        {entry.item.count.toLocaleString("ru-RU")}
                      </span>
                    </button>
                  );
                }

                const radiusLabel = formatRadiusLabel(defaultRadiusForKind(entry.item.kind));
                return (
                  <button
                    key={entry.item.id}
                    type="button"
                    role="option"
                    aria-selected={idx === activeIndex}
                    className="search-option"
                    data-active={idx === activeIndex ? "true" : undefined}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => selectSuggestion(entry.item)}
                  >
                    <span className="search-option-main">
                      <span className="search-option-title">{entry.item.label}</span>
                      <span className="search-option-sub">
                        {entry.item.sublabel
                          ? `${entry.item.sublabel} · ≤${radiusLabel}`
                          : `≤${radiusLabel}`}
                      </span>
                    </span>
                    <span
                      className="search-option-count num"
                      data-empty={entry.count === 0 ? "true" : undefined}
                    >
                      {entry.count.toLocaleString("ru-RU")}
                    </span>
                  </button>
                );
              })}
              {loading && <div className="search-status">Поиск адреса…</div>}
              {!loading && combinedItems.length === 0 && degraded && (
                <button
                  type="button"
                  className="search-option"
                  onClick={applyTextFallback}
                >
                  <span className="search-option-main">
                    <span className="search-option-title">Искать «{input.trim()}» по тексту</span>
                    <span className="search-option-sub">
                      Геокодер недоступен · поиск по ЖК и адресам
                    </span>
                  </span>
                </button>
              )}
            </>
          )}
        </div>
      )}

      {filters.geo && (
        <div className="radius-strip" role="group" aria-label="Радиус поиска от адреса">
          <span className="radius-label">Радиус:</span>
          {RADIUS_OPTIONS.map((r) => (
            <button
              key={r}
              type="button"
              className="radius-pill num"
              aria-pressed={filters.geo?.radiusMeters === r}
              data-active={filters.geo?.radiusMeters === r ? "true" : undefined}
              onClick={() =>
                filters.geo &&
                onChange({
                  ...filters,
                  geo: { ...filters.geo, radiusMeters: r },
                })
              }
            >
              {formatRadiusLabel(r)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
