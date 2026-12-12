# Feature Specification: Business Apartments Classification, Filtering & Separate Analytics

**Feature Branch**: `003-business-apartments-filter`

**Created**: 2026-12-11

**Status**: Draft

**Input**: User description: "Add business apartment classification, filtering, and separate analytics for Minsk real estate listings (flats vs. business apartments): keep collecting all listings with zero data loss, classify business apartments deterministically using 5 verified Minsk World quarters plus explicit text markers with false-positive guards, compute separate peer scoring and daily market statistics for flats vs. business apartments, and expose a 3-way property-type filter (defaulting to flats) with clear visual badges in the UI."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Residential Flat Buyer Views Unskewed Market by Default (Priority: P1)

A homebuyer browsing Minsk apartments opens the web dashboard to find residential flats. By default, the listing feed, summary metrics strip, peer-discount percentages, and deal scores reflect only regular residential flats—automatically excluding Minsk World business apartments that otherwise represent more than half of active listings and drag down the apparent citywide median price per square meter.

**Why this priority**: Over half of active Minsk listings are business apartments priced significantly lower per square meter than standard residential flats. Without separating them by default, residential buyers see noisy feeds, misleading citywide price benchmarks, and distorted deal scores.

**Independent Test**: Open the dashboard with default filters against a dataset containing both residential flats and business apartments from the 5 verified Minsk World quarters. Verify that no business apartments appear in the default feed, the summary metrics strip reflects only residential flats, and peer-discount / deal-score values for residential flats are unaffected by business-apartment prices.

**Acceptance Scenarios**:

1. **Given** a dataset containing both residential flats and business apartments, **When** a user opens the dashboard with default settings, **Then** only residential flats are displayed in the listing feed and counted in the summary metrics strip.
2. **Given** a residential flat in a district that also contains lower-priced business apartments, **When** its peer median price per square meter, peer discount, and deal score are computed, **Then** those values are calculated solely against peer residential flats (never diluted by business apartments).
3. **Given** a user has changed the property-type filter away from the default, **When** they click "Reset filters", **Then** the property-type filter returns to residential flats only.

---

### User Story 2 - Investor Browses & Filters Business Apartments Explicitly (Priority: P1)

An investor or buyer interested in multifunctional business apartments switches the property-type filter to "Business Apartments" (or "All"). They can browse all classified business-apartment listings, immediately distinguish them from regular flats via a clear visual badge in both the list and the detail view, and see dedicated summary metrics (listing count, median price per square meter, price drops, days on market, and discounted deals) for the selected segment.

**Why this priority**: Business apartments are a distinct legal and investment asset class in Minsk. Investors still need full access to them with accurate peer comparisons inside their own segment, and users viewing "All" need unmistakable visual differentiation so they never confuse a business apartment with a standard residential flat.

**Independent Test**: Switch the property-type filter to "Business Apartments" and then to "All". Verify that business-apartment listings appear with a visible "Бизнес-апартаменты" badge in both the listing row and detail drawer, that active filter tags reflect non-default selections, and that the summary metrics strip updates to match the active selection.

**Acceptance Scenarios**:

1. **Given** a user is on the dashboard, **When** they switch the property-type filter to "Business Apartments", **Then** only classified business apartments are displayed, each row and detail view shows a "Бизнес-апартаменты" badge, and the summary metrics strip reflects only business apartments.
2. **Given** a user switches the property-type filter to "All", **Then** both residential flats and business apartments are displayed together, business apartments are visually distinguished with the "Бизнес-апартаменты" badge while regular flats are not, and the summary metrics strip reflects the combined filtered results.
3. **Given** a user selects a non-default property-type filter ("Business Apartments" or "All"), **Then** an active filter tag is displayed and clearing that tag restores the default "Flats" view.

---

### User Story 3 - Complete Data Collection & Separate Market-Level Statistics (Priority: P2)

A market analyst or automated downstream consumer inspects daily market statistics and historical archives. The collection pipeline continues gathering and archiving 100% of listings (both residential flats and business apartments) with zero data loss, while publishing separate aggregate market statistics for residential flats and business apartments alongside backward-compatible top-level summary fields.

**Why this priority**: Preserving full market coverage in operational and historical archives enables longitudinal price-spread analysis (e.g., residential vs. business-apartment $/m² gap), while separate daily statistics ensure dashboards and external consumers get truthful segment benchmarks.

**Independent Test**: Run a collection and stats-generation cycle over a mixed dataset containing residential flats and business apartments. Verify that zero listings are dropped during collection/archiving, every listing carries its classification flag, and the daily statistics output contains separate, accurate summary blocks for flats and business apartments.

**Acceptance Scenarios**:

1. **Given** a source feed containing both residential flats and business apartments, **When** a collection sweep completes, **Then** 100% of valid listings are retained in operational storage and historical archives with their business-apartment classification recorded.
2. **Given** active listings across both segments, **When** daily market statistics are generated, **Then** separate summary metrics (active count, median price per square meter, median gross yield, median cumulative days on market, and hot-deals count with score ≥ 80) are published for residential flats and for business apartments.
3. **Given** existing historical listings already stored prior to this feature, **When** the backfill process runs, **Then** existing records are classified deterministically and published snapshots and daily statistics are refreshed to match.

---

### Edge Cases

- **Marketing buzzwords on regular flats**: A residential flat outside the verified business-apartment quarters uses promotional copy such as "Дизайнерские апартаменты" or "Стильные апартаменты" — the classifier MUST treat it as a regular residential flat (not a business apartment).
- **Mixed-use buildings**: A building such as `Белградская ул, 1` contains both regular residential flats and some business apartments — it MUST NOT be bulk-classified by address alone; individual listings there are classified as business apartments only when explicit text markers are present.
- **Unaddressed or generic-quarter listings**: New-build listings in Minsk World often omit a street number and specify only the quarter or building name (e.g., `квартал Австралия и Океания`, `площадь Старый Аэропорт`, `здание Лира`, or lot numbers like `Дом 24.2.2` / `Дом 11.2`) — the classifier MUST still identify them via quarter/building/lot matching.
- **Legacy snapshots lacking the new flag**: If the web interface reads an older cached snapshot that predates the business-apartment flag, listings MUST default cleanly to regular residential flats without errors.
- **Empty segment**: If a user combines the "Business Apartments" filter with incompatible secondary filters (e.g., a district with zero business apartments), the interface MUST show the standard empty state with a working filter reset action and safe null/dash summary metrics.
- **Peer group sparsity**: When computing peer medians within `(district, rooms, is_new_build, is_business_apartment)`, if a specific segment has no valid priced peers, peer discount gracefully remains null rather than falling back across the flat/business-apartment boundary.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001 (Zero Data Loss in Collection)**: The collection pipeline MUST continue fetching, deduplicating, archiving, and persisting 100% of valid listings regardless of whether they are residential flats or business apartments; no business apartment may be discarded at collection time.
- **FR-002 (Authoritative 5-Quarter Business-Apartment Registry)**: The deterministic classifier MUST classify a listing as a business apartment if its address, subject, or description matches any of the 5 verified Minsk World business-apartment quarters:
  - **Квартал «Австралия и Океания»** (buildings Каспиан 11.1, Медитерранеан 11.2, Атлантик 11.3, Пацифик 11.4, Адриатик 11.5, Карибиан 11.6): street addresses `Игоря Лученка ул, 18`, `Игоря Лученка ул, 20`, `Игоря Лученка ул, 22`, `Братская ул, 24`, `Михаила Савицкого ул, 25`, `Михаила Савицкого ул, 27`; quarter/building address strings (`квартал Австралия и Океания`, `здание Каспиан/Медитерранеан/Атлантик/Пацифик/Адриатик/Карибиан`); or building names and lot numbers `11.1`–`11.6`.
  - **Квартал «Родная страна»** (buildings Несвижский замок 16.38, Мирский замок 16.39): street addresses `Жореса Алфёрова ул, 22`, `Михаила Савицкого ул, 24`; quarter string `квартал Родная страна`; or building names and lot numbers `16.38`–`16.39`.
  - **Квартал 4** (building Эверест 4.2 and lots 4.1–4.4): street addresses `Николы Теслы ул, 33`, `Леонида Щемелёва ул, 8С`; or building name `Эверест` and lot numbers `4.1`–`4.4`.
  - **Квартал «Звёздный»** (buildings Лира 24.2.1, Орион 24.2.2, Андромеда 24.2.3, Сириус 24.2.4, Вега 24.2.5): addresses `площадь Старый Аэропорт` (unnumbered, `2`, `2С`), `Игоря Лученка ул, 4`; quarter/building address strings (`квартал Звёздный`, `здание Лира/Орион/Андромеда/Сириус/Вега`); or building names (in building context, e.g., `дом Лира/Орион/Андромеда/Сириус/Вега`) and lot numbers `24.2.1`–`24.2.5`.
  - **Квартал «Западный»** (building Континенталь 21.1): street address `Брилевская ул, 54`; quarter string `квартал Западный`; or building name `Континенталь` and lot number `21.1`.
- **FR-003 (Explicit Text Markers)**: The classifier MUST also classify a listing as a business apartment when its subject or description contains explicit business-apartment or non-residential markers: `бизнес-апартамент*`, `бизнес апартамент*`, `многофункциональн* апартамент*`, `апартамент* для жизни и бизнеса`, `нежилое помещение`, or `статус апартамент*`.
- **FR-004 (False-Positive Guard)**: The classifier MUST NOT classify a listing as a business apartment solely because its title or description contains generic promotional wording such as "дизайнерские апартаменты" or "стильные апартаменты" outside the verified 5-quarter registry, and MUST NOT include mixed-use buildings (such as `Белградская ул, 1`) in the unconditional address registry.
- **FR-005 (Classification Persistence & Backfill)**: Every listing record in operational storage, compact dashboard snapshots, and daily historical archive snapshots MUST carry the `is_business_apartment` classification flag without adding any new secondary indexes to the operational listings table (preserving free-tier storage and index constraints). Existing operational records MUST be backfillable and snapshots rebuildable idempotently.
- **FR-006 (Segmented Peer Scoring)**: Peer median price-per-square-meter groups MUST be partitioned by `(district, rooms, is_new_build, is_business_apartment)` so that `peer_discount_pct` and `deal_score` compare residential flats only against peer residential flats and business apartments only against peer business apartments.
- **FR-007 (Separate Daily Market Statistics)**: Daily market statistics MUST compute and expose separate summary blocks for `flats` and `business_apartments`, each containing `active_count`, `median_ppsm`, `median_gross_yield_pct`, `median_cdom_days`, and `hot_deals_score_80plus`, while retaining backward-compatible top-level summary fields.
- **FR-008 (3-Way Property-Type Filter in Web UI)**: Users MUST be able to filter listings across three mutually exclusive modes: **Flats** (default), **Business Apartments**, and **All**. The active selection MUST integrate with filter reset and active filter tags.
- **FR-009 (Dynamic Summary Metrics Strip)**: The dashboard summary metrics strip MUST compute and display counts, median price per square meter, price-drop statistics, days on market, and discount counts strictly for the currently filtered property-type selection.
- **FR-010 (Visual Distinction Badge)**: Whenever a listing with `is_business_apartment = true` is rendered in the listing feed or listing detail view, it MUST display a clear, recognizable `Бизнес-апартаменты` badge; regular residential flats MUST NOT display this badge.

### Key Entities *(include if feature involves data)*

- **Listing**: Represents a single real-estate ad, extended with the `is_business_apartment` classification flag indicating whether the unit is a multifunctional business apartment (`true`) or a regular residential flat (`false`).
- **Business Apartment Classification Result**: Deterministic output of the shared classifier indicating the boolean classification and the matched rule/reason (e.g., verified address, verified quarter/building/lot, or explicit text marker) for auditability and testing.
- **Daily Market Statistics**: Aggregated daily snapshot of market health, extended to hold dedicated segment summaries for `flats` and `business_apartments` alongside backward-compatible top-level metrics.
- **Property-Type Filter Selection**: User-facing filter state with three values—`flats` (default), `business_apartments`, and `all`—controlling feed filtering, active filter tags, and dynamic summary metrics.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of active listings belonging to the 5 verified Minsk World quarters or containing explicit business-apartment text markers are classified as business apartments.
- **SC-002**: 0% false-positive classification rate on residential control listings (including promotional "Дизайнерские апартаменты" / "Стильные апартаменты" ads and residential flats in mixed-use buildings like `Белградская ул, 1`).
- **SC-003**: 0% reduction in total listings collected, archived, and stored by the collection pipeline (100% data retention across both segments).
- **SC-004**: Residential flat median price per square meter and deal scores are completely insulated from business-apartment pricing—changing or removing business-apartment listings produces a 0% change in residential flat peer medians and deal scores.
- **SC-005**: Users can switch between Flats, Business Apartments, and All in a single interaction and immediately see updated feed results, badges, and summary metrics reflecting the chosen segment.
- **SC-006**: Operational storage stays within the existing index budget (0 new secondary indexes added to the listings table) and remains backward-compatible with previously generated snapshots.

## Assumptions

- **Default View**: The primary user persona is a residential flat buyer, so the web dashboard defaults to showing **Flats** only while keeping **Business Apartments** and **All** one tap away in the filters.
- **Top-Level `daily_stats` Compatibility**: Top-level fields in `daily_stats` remain present for backward compatibility and represent regular residential `flats` (or full-market compatibility as finalized during planning), while explicit `flats` and `business_apartments` sub-objects provide unambiguous segment statistics.
- **Registry Maintenance**: The 5 verified Minsk World quarters (`Австралия и Океания`, `Родная страна`, `Квартал 4`, `Звёздный`, `Западный`) represent the authoritative launch registry; future quarters or complexes can be added cleanly to the shared registry without schema changes.
- **Backward-Compatible Snapshots**: Older cached snapshots without the `is_business_apartment` column are gracefully treated as `false` until the next collection/backfill rebuilds them.
