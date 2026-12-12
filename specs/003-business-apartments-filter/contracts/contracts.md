# Phase 1 Interface Contracts: Business Apartments Classification, Filtering & Separate Analytics

**Feature**: `003-business-apartments-filter`
**Date**: 2026-12-11

## 1. Shared Classifier Contract (`@metr-by/shared`)

```ts
export interface BusinessApartmentInput {
  readonly address: string | null;
  readonly apartment_complex?: string | null;
  readonly subject: string;
  readonly body_short: string | null;
}

export type BusinessApartmentMatchReason =
  | "verified_address"
  | "verified_quarter_address"
  | "verified_house_or_lot"
  | "explicit_text_marker";

export interface BusinessApartmentClassification {
  readonly is_business_apartment: boolean;
  readonly reason: BusinessApartmentMatchReason | null;
}

export function classifyBusinessApartment(
  input: BusinessApartmentInput,
): BusinessApartmentClassification;

export function isBusinessApartment(input: BusinessApartmentInput): boolean;
```

### Evaluation Order & Guarantees
1. **Verified Exact Address** (case-insensitive, trimmed): matches normalized addresses across the 5 verified `birby.by` Minsk World quarters (`Игоря Лученка ул, 4 / 18 / 20 / 22`, `Братская ул, 24`, `Михаила Савицкого ул, 24 / 25 / 27`, `Жореса Алфёрова ул, 22`, `Николы Теслы ул, 33`, `Леонида Щемелёва ул, 8С`, `площадь Старый Аэропорт` / `2` / `2С`, `Брилевская ул, 54`).
2. **Verified Quarter/Building Address Substring**: matches `квартал австралия и океания`, `квартал родная страна`, `квартал звёздный` / `звездный`, `квартал западный`, `здание каспиан/медитерранеан/атлантик/пацифик/адриатик/карибиан/лира/орион/андромеда/сириус/вега`.
3. **Verified House Name / Quarter Name / Lot Number in Text** (`subject` + `body_short`):
   - Distinct building names: `каспиан`, `медитерранеан`, `атлантик`, `пацифик`, `адриатик`, `карибиан`, `несвижский замок`, `мирский замок`, `континенталь`, `эверест`
   - Contextual building names (requiring `дом`/`здание` prefix to avoid unrelated matches): `лира`, `орион`, `андромеда`, `сириус`, `вега`
   - Quarter names: `квартал австралия и океания`, `квартал родная страна`, `квартал звёздный/звездный`, `квартал западный`
   - Lot numbers (requiring `дом` prefix): `11.1–11.6`, `16.38`, `16.39`, `24.2.1–24.2.5`, `21.1`, `4.1–4.4`
4. **Explicit Text Markers** (`subject` + `body_short`):
   - `бизнес[\s-]*апартам`
   - `многофункциональн\w*\s+(бизнес[\s-]*)?апартам`
   - `апартамент\w*\s+для\s+жизни\s+и\s+бизнеса`
   - `нежил\w*\s+помещени`
   - `статус\w*\s+апартамент`
5. **False-Positive Guarantees**:
   - Generic promotional phrases (*"Дизайнерские апартаменты"*, *"Стильные апартаменты"*) outside the verified registry return `{ is_business_apartment: false, reason: null }`.
   - Mixed-use buildings (e.g., `Белградская ул, 1`) are NOT in the address registry; ads there match only via explicit text markers.

## 2. Worker HTTP API Contracts

### `POST /internal/ingest`
- Request `listings[]` items accept `is_business_apartment?: boolean` (defaults to `false`).
- Persists `is_business_apartment` as `0 | 1` in D1 `listings`.

### `GET /api/snapshot/:key` (`r1_sec`, `r1_new`, `r2`, `r3`, `r4plus`)
- Returns `ColumnarSnapshot` JSON with `columns.is_business_apartment: (0 | 1)[]`.
- Web client requests `?v=5` (`SNAPSHOT_SCHEMA_VERSION = 5`) to invalidate stale v4 caches.

### `GET /api/snapshot/daily_stats`
- Returns JSON matching `DailyStatsSnapshot`:
```json
{
  "generated_at": "2026-12-11T14:07:45.733Z",
  "active_count": 4725,
  "total_active_count": 10760,
  "median_ppsm": 2310,
  "median_gross_yield_pct": null,
  "median_cdom_days": 5,
  "hot_deals_score_80plus": 85,
  "flats": {
    "active_count": 4725,
    "median_ppsm": 2310,
    "median_gross_yield_pct": null,
    "median_cdom_days": 5,
    "hot_deals_score_80plus": 85
  },
  "business_apartments": {
    "active_count": 6035,
    "median_ppsm": 1503,
    "median_gross_yield_pct": null,
    "median_cdom_days": 5,
    "hot_deals_score_80plus": 131
  }
}
```

### `GET /api/listing/:id`
- Returns `listing.is_business_apartment` (`0 | 1`) automatically via `SELECT * FROM listings WHERE ad_id = ?`.

## 3. Web UI Component Contracts
- **`FiltersSheet`**: renders a 3-way `ToggleGroup` (or `Select`) labeled **«Тип недвижимости»** with options:
  - `flats` → `Квартиры` (default)
  - `business_apartments` → `Бизнес-апартаменты`
  - `all` → `Все`
- **`MetricStrip`**: consumes `computeSummaryMetrics(filteredRows)` so counts, median `$/m²`, drops, CDOM, and ≥10% discount counts update dynamically for the selected property type.
- **`DealList` & `ListingDrawer`**: render a distinct pill badge `Бизнес-апартаменты` whenever `is_business_apartment === true` (list row) or `listing.is_business_apartment === 1` (drawer).
