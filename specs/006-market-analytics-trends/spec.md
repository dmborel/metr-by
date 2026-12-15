# Feature Specification: Minsk Market Analytics ("Тренды")

**Feature Branch**: `006-market-analytics-trends`

**Created**: 2026-12-15

**Status**: Draft

**Input**: User description: "Add a Russian-language Minsk Market Analytics ("Тренды") section powered by BigQuery historical reports and served via cached precomputed JSON in metr.by:

1. BigQuery analytical views (`infra/bigquery/views.sql`, dataset `metr_by` in `europe-north1`):
   - `v_daily_latest`: deduplicate multiple daily runs per `(snapshot_date, ad_id)` keeping latest `last_seen_at`.
   - `v_ad_lifecycle`: per-ad first/last seen date, `first_price_usd`, `last_price_usd`, cumulative discount, `cdom_days`, and closed status.
   - 5 report views:
     (a) `v_rpt_price_index_monthly`: Minsk $/m² Price Index (median, P25–P75, MoM, YoY) split by `is_business_apartment` and `is_new_build`.
     (b) `v_rpt_daily_supply_pulse`: day-over-day active inventory, net `+new / -closed`, and median $/m² by `source` (`kufar` / `realt`) and segment (`flats` / `business_apartments`).
     (c) `v_rpt_daily_price_cut_velocity`: daily price cuts vs. 7-day rolling average, median cut ($ and %), drops vs. raises, and biggest single-day drops.
     (d) `v_rpt_weekly_absorption`: 7-day absorption rate (`closed_7d / active_start_7d`) by rooms (`1к`–`4+`), `is_new_build`, and Minsk district.
     (e) `v_rpt_cdom_discount_curve`: median CDOM and cumulative price cut (`first_price -> final_price`) for closed-this-week vs. still-active listings across age cohorts (`0–14d`, `15–30d`, `31–60d`, `60+d`).

2. Precomputed snapshot sync & Worker API (`packages/shared`, `collector/`, `worker/`):
   - Define strict Zod schemas for the `AnalyticsPayload` in `packages/shared`.
   - Add a lightweight CLI/collector step to query the 5 BigQuery views once per day and push the compact JSON payload to `POST /internal/analytics` (protected by `INTERNAL_INGEST_TOKEN`).
   - Store the payload in the existing D1 `snapshots` table under key `'analytics_v1'` (ZERO new D1 tables or secondary indexes on `listings`) and serve it via `GET /api/analytics` with `Cache-Control: public, max-age=21600`.

3. Mobile-first Russian UI ("Тренды" view in `web/`):
   - Add a `Список / Тренды` `SegmentedControl` toggle in `HeaderBar` keeping the existing `max-width: 672px` layout, hairline 2-column `MetricStrip`, and `DealList`-style rows.
   - Build all interactive controls exclusively with `@ui-sdk/react` (`SegmentedControl`, `Tabs`, `Progress`) styled via `[data-slot]` attributes — no hand-rolled ARIA roles.
   - Render all 5 reports in Russian (`Индекс $/м²`, `Пульс дня`, `Снижения цен`, `Ликвидность 7д`, `CDOM и скидки`) with global filters (`Квартиры / Бизнес-апарты`, `Все / Втор. / Нов.`, `Все / Kufar / Realt`).
   - Use lightweight, zero-dependency inline SVG charts with a mobile-friendly tap-to-inspect readout bar above each chart and zero horizontal overflow on 375px iPhone viewports."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Explore Minsk Monthly Price Index in "Тренды" (Priority: P1)

A Minsk homebuyer or real estate investor opens metr.by on their phone and switches the top header toggle from `Список` to `Тренды` to understand whether apartment prices per square meter are rising or falling. They see the Russian-language market analytics view inside the same narrow, mobile-first column, filter by segment (`Квартиры / Бизнес-апарты`), build type (`Все / Втор. / Нов.`), and source (`Все / Kufar / Realt`), review the headline median `$/м²`, interquartile range (`P25–P75`), month-over-month (`MoM`) and year-over-year (`YoY`) deltas, and tap individual months on the chart to read exact figures in the readout bar above the chart.

**Why this priority**: The monthly `$/м²` index is the primary anchor metric for anyone evaluating whether Minsk prices are heating up or cooling down, and establishing the `Список / Тренды` shell plus global filters unlocks all five reports.

**Independent Test**: Load the web application with a valid precomputed analytics snapshot, switch the header toggle to `Тренды`, verify the `Индекс $/м²` tab renders median `$/м²`, `P25–P75`, `MoM`, and `YoY` in Russian, change each global filter, tap different months on the chart to verify the readout bar updates, and confirm zero horizontal overflow on a `375px`-wide viewport.

**Acceptance Scenarios**:

1. **Given** a user is viewing the main listings feed (`Список`), **When** they select `Тренды` in the header toggle, **Then** the view switches to the Russian-language analytics section within the `672px` max-width layout, displaying the global filter controls, the five report tabs (`Индекс $/м²`, `Пульс дня`, `Снижения цен`, `Ликвидность 7д`, `CDOM и скидки`), and the default `Индекс $/м²` report.
2. **Given** the `Индекс $/м²` report is open, **When** the user toggles between `Квартиры` and `Бизнес-апарты` or switches `Все / Втор. / Нов.`, **Then** the headline metrics (median `$/м²`, `P25–P75`, `MoM`, `YoY`) and the monthly chart update immediately to reflect the selected segment.
3. **Given** the monthly price index chart is displayed on a mobile screen (`375px` width), **When** the user taps any month point on the chart, **Then** the tap-to-inspect readout bar above the chart updates to display that month's date, median `$/м²`, `P25–P75` band, and listing count without clipped tooltips or horizontal page overflow.
4. **Given** the user is in `Тренды`, **When** they switch the header toggle back to `Список`, **Then** they return seamlessly to the listings feed with their previous browsing experience intact.

---

### User Story 2 - Monitor Daily Supply Pulse and Price-Cut Velocity (Priority: P1)

An active buyer checking the market daily wants to see whether new inventory is flooding the market or disappearing, and whether sellers are cutting prices faster than usual. In `Пульс дня`, they inspect day-over-day active inventory, net `+новые / -снятые` flow, and median `$/м²` split by portal (`Kufar` / `Realt.by`) and segment (`Квартиры` / `Бизнес-апарты`). In `Снижения цен`, they compare daily price cuts against the 7-day rolling average, inspect median cut size (`$` and `%`), compare price drops against price raises, and scan the biggest single-day drops in compact list rows.

**Why this priority**: Daily supply shifts and seller price-cut velocity give immediate, actionable negotiation signals that complement the slower monthly price index.

**Independent Test**: Open `Тренды`, select `Пульс дня` and verify active inventory, net `+новые / -снятые`, and median `$/м²` respond to portal and segment filters with tap-to-inspect daily points; then select `Снижения цен` and verify daily cuts vs. 7-day rolling average, median cut (`$` and `%`), drops vs. raises counts, and the biggest single-day drops list render cleanly in Russian on a `375px` screen.

**Acceptance Scenarios**:

1. **Given** the user selects the `Пульс дня` tab, **When** the report renders, **Then** it displays hairline 2-column summary metrics (current active inventory, net `+новые / -снятые`, median `$/м²`), a daily chart with tap-to-inspect readout bar, and filtering by source (`Все / Kufar / Realt`) and segment (`Квартиры / Бизнес-апарты`).
2. **Given** the user selects the `Снижения цен` tab, **When** the report renders, **Then** it shows daily price-cut count compared against the 7-day rolling average, median cut in both `$` and `%`, a drops-versus-raises comparison, and a compact list of the biggest single-day price drops.
3. **Given** the user taps any day on the `Пульс дня` or `Снижения цен` chart, **When** the selection changes, **Then** the readout bar above the chart displays that exact day's figures in tabular numerals.

---

### User Story 3 - Analyze Weekly Liquidity and Time-on-Market Discount Curve (Priority: P2)

A buyer deciding how aggressively to negotiate wants to know which apartment types and Minsk districts sell fastest and how much sellers discount after sitting on the market. In `Ликвидность 7д`, they view 7-day absorption rates (`снято за 7д / активных на начало 7д`) across room counts (`1к`–`4+`), build type (`Вторичка` / `Новостройка`), and Minsk districts. In `CDOM и скидки`, they compare median cumulative days on market (`CDOM`) and cumulative price discounts (`первая цена → финальная цена`) between listings closed this week and still-active listings across four age cohorts (`0–14д`, `15–30д`, `31–60д`, `60+д`).

**Why this priority**: Liquidity by district/rooms and the CDOM discount curve turn raw historical data into concrete bargaining benchmarks, while remaining independently deliverable after the P1 reports.

**Independent Test**: Open `Ликвидность 7д` and verify visual progress bars and exact percentages for rooms (`1к`–`4+`), build type, and Minsk districts; then open `CDOM и скидки` and verify side-by-side cohort rows (`0–14д`, `15–30д`, `31–60д`, `60+д`) comparing closed-this-week versus still-active listings for median `CDOM` and cumulative price cut.

**Acceptance Scenarios**:

1. **Given** the user selects the `Ликвидность 7д` tab, **When** the report renders, **Then** it displays 7-day absorption rates (`closed_7d / active_start_7d`) with proportional visual bars and percentage labels grouped by room count (`1к`, `2к`, `3к`, `4+`), build type, and Minsk district.
2. **Given** the user selects the `CDOM и скидки` tab, **When** the report renders, **Then** it displays median `CDOM` and cumulative price cut (`$` and `%` from initial price to latest/final price) comparing listings closed in the past 7 days against still-active listings across the four age cohorts (`0–14д`, `15–30д`, `31–60д`, `60+д`).
3. **Given** a district or age cohort has zero closed listings in the current window, **When** the report renders, **Then** it displays `0%` or `—` cleanly without broken visual bars or calculation errors.

---

### User Story 4 - Daily Precomputed Analytics Sync & Cached Delivery (Priority: P1)

An operator or scheduled daily workflow generates the five historical market reports once per day from deduplicated daily listing snapshots and per-listing lifecycle records, validates the resulting compact analytics bundle, pushes it securely to the serving layer into existing snapshot storage (without adding new primary tables or listing indexes), and serves it to all visitors from edge-cached responses with a 6-hour cache window.

**Why this priority**: Precomputing and caching the analytics snapshot once per day is essential to keep serving costs at zero on the free tier and ensure instant mobile load times without exposing the analytical warehouse directly to user traffic.

**Independent Test**: Run the daily analytics sync step against a deduplicated historical dataset (including duplicate same-day collection runs), verify the generated payload passes strict validation, verify unauthenticated sync requests are rejected while authenticated sync requests overwrite the dedicated snapshot key, and verify the public analytics endpoint returns the cached payload with a 6-hour cache policy.

**Acceptance Scenarios**:

1. **Given** multiple collection runs were recorded for the same listing on the same calendar date, **When** historical daily deduplication runs, **Then** only the single latest observation per `(snapshot_date, ad_id)` is retained so inventory counts and medians are never double-counted.
2. **Given** multi-day historical observations exist for listings, **When** per-listing lifecycle metrics are computed, **Then** each listing accurately records its first seen date, last seen date, initial price, latest price, cumulative discount, cumulative days on market (`CDOM`), and whether it is closed.
3. **Given** the daily sync step completes querying the five analytical reports, **When** it pushes the validated payload with a valid internal authorization token, **Then** the serving layer stores it in existing snapshot storage under the dedicated analytics key without creating new database tables or listing indexes.
4. **Given** an unauthenticated or invalid-token request attempts to push analytics data, **When** the serving layer receives it, **Then** the request is rejected and existing stored analytics remain unchanged.
5. **Given** a valid analytics snapshot is stored, **When** a visitor opens `Тренды`, **Then** the public analytics endpoint serves the precomputed payload with a 6-hour public cache lifetime (`21,600` seconds).

---

### Edge Cases

- **No analytics snapshot synced yet**: When the serving layer has no stored analytics snapshot (e.g., fresh local development environment before the first sync), the public endpoint responds cleanly (e.g., empty/not-ready status) and the `Тренды` view displays a clear Russian empty state (`Аналитика ещё не сформирована`) without breaking the `Список` view.
- **Short historical window (< 12 months or < 2 months)**: When historical data spans fewer than 12 months, `YoY` displays `—`; when fewer than 2 months, `MoM` displays `—`; when fewer than 7 days, the 7-day rolling average uses available trailing days or displays `—` without failing.
- **Duplicate daily collection runs**: If the collector ran 2+ times on the same date, deduplication keeps only the latest `last_seen_at` record per `(snapshot_date, ad_id)` so daily active inventory and net `+new / -closed` are never inflated.
- **Zero-denominator segments**: If `active_start_7d` is `0` for a district, room count, or segment, absorption rate is reported as `null` (rendered as `—`) rather than dividing by zero.
- **Missing or invalid listing prices/areas**: Listings with missing, zero, or non-positive price or area are excluded from `$/м²` medians and discount percentages so outliers or malformed records cannot corrupt medians.
- **Zero price cuts on a given day**: If no listings dropped in price on a given day, `Снижения цен` shows `0` cuts, `—` for median cut, and a clear Russian empty state for the biggest single-day drops list.
- **Filter combinations with sparse data**: If a user selects a narrow filter combination (e.g., `Бизнес-апарты` + `Новостройки` + `Realt.by`) with zero matching records in a report, the view displays an informative Russian empty-segment message instead of blank charts or broken layouts.
- **Malformed sync payload**: If the daily sync sends a payload that fails strict schema validation (missing required report sections, invalid numbers, or wrong types), the serving layer rejects it and preserves the previously stored valid snapshot.

## Requirements *(mandatory)*

### Functional Requirements

#### Historical Data Deduplication & Analytical Reports
- **FR-001**: The historical analytics layer MUST deduplicate multiple daily observations per `(snapshot_date, ad_id)` by retaining only the latest observation (`last_seen_at`) for each listing on each calendar day.
- **FR-002**: The historical analytics layer MUST derive per-listing lifecycle records containing first seen date, last seen date, initial USD price (`first_price_usd`), latest/final USD price (`last_price_usd`), cumulative price discount (`$` and `%`), cumulative days on market (`cdom_days`), and closed status.
- **FR-003**: The system MUST compute the **Monthly Minsk `$/м²` Price Index** report containing monthly median `$/м²`, 25th and 75th percentiles (`P25–P75`), month-over-month (`MoM`) change, year-over-year (`YoY`) change, and sample count, segmented by `is_business_apartment` and `is_new_build`.
- **FR-004**: The system MUST compute the **Daily Supply Pulse** report containing day-over-day active inventory count, newly listed count (`+new`), closed/removed count (`-closed`), net change, and median `$/м²`, segmented by source portal (`kufar` / `realt`, plus combined total) and property segment (`flats` / `business_apartments`).
- **FR-005**: The system MUST compute the **Daily Price-Cut Velocity** report containing daily count of price cuts, 7-day rolling average of daily price cuts, median cut amount in USD and percentage, daily count of price drops versus price raises, and a ranked list of the biggest single-day price drops (with listing identifier, address/title, rooms, area, old/new price, cut `$` and `%`, and source).
- **FR-006**: The system MUST compute the **Weekly Absorption** report containing 7-day absorption rate (`closed_7d / active_start_7d`), active starting count, and 7-day closed count, broken down by room count (`1к`, `2к`, `3к`, `4+`), build type (`is_new_build`), and Minsk district.
- **FR-007**: The system MUST compute the **CDOM & Discount Curve** report containing median `CDOM` and median cumulative price cut (`first_price → final_price`, in `$` and `%`) comparing listings closed in the last 7 days against still-active listings across four listing age cohorts (`0–14d`, `15–30d`, `31–60d`, `60+d`).

#### Precomputed Snapshot Sync & Cached Serving
- **FR-008**: The system MUST enforce a single shared, strictly validated contract for the precomputed analytics payload used across generation, ingestion, and client rendering, including a generation timestamp (`generated_at`) and data freshness date (`as_of_date`).
- **FR-009**: The system MUST provide a lightweight daily sync operation that queries the five analytical reports, assembles the compact precomputed payload, and pushes it to a protected internal ingestion endpoint authenticated by the existing shared internal ingest token.
- **FR-010**: The serving layer MUST store the precomputed analytics payload inside the existing snapshot storage under a dedicated key (`analytics_v1`) with zero new primary database tables and zero new secondary indexes on listings.
- **FR-011**: The serving layer MUST expose a public read endpoint that serves the stored precomputed analytics payload with a 6-hour public cache lifetime (`21,600` seconds) and returns a clean, non-erroring unavailable state when no snapshot has been synced yet.
- **FR-012**: When an analytics sync payload fails validation or authentication, the serving layer MUST reject the update and keep any previously stored valid snapshot intact.

#### Mobile-First Russian User Interface ("Тренды")
- **FR-013**: The header bar MUST provide a `Список / Тренды` segmented toggle allowing users to switch between the listings feed and the market analytics view while maintaining the existing `672px` maximum-width centered layout.
- **FR-014**: All user-facing copy in the analytics view—including navigation labels, filter options, report tab names (`Индекс $/м²`, `Пульс дня`, `Снижения цен`, `Ликвидность 7д`, `CDOM и скидки`), metric labels, legends, empty states, and error states—MUST be in Russian (allowing established domain abbreviations `metr.by`, `Kufar`, `Realt.by`, `CDOM`, `USD`/`$`, `$/м²`, `MoM`, `YoY`, `P25–P75`).
- **FR-015**: The analytics view MUST provide global filter controls for property segment (`Квартиры / Бизнес-апарты`), build type (`Все / Втор. / Нов.`), and source portal (`Все / Kufar / Realt`), immediately updating all applicable metrics and visualizations.
- **FR-016**: All interactive controls in the analytics view (view switcher, global filters, report tabs, and proportional liquidity/cohort bars) MUST use the project's standardized accessible UI primitives rather than custom hand-rolled accessibility widgets.
- **FR-017**: Every chart in the analytics view MUST be lightweight, zero-dependency, responsive to viewport width, and paired with a mobile-friendly tap-to-inspect readout bar positioned above the chart that displays exact aligned tabular numerals for the selected point or bar.
- **FR-018**: Summary metrics MUST follow the existing hairline-divided 2-column metric strip pattern, and tabular lists (such as biggest single-day drops, district liquidity, and cohort rows) MUST follow compact mobile-friendly list row patterns with aligned tabular numerals and zero horizontal overflow at `375px` viewport width.
- **FR-019**: The analytics view MUST display the data freshness timestamp (`Обновлено: ...`) from the precomputed payload so users always know how current the market figures are.

### Key Entities *(include if feature involves data)*

- **Daily Listing Observation**: A deduplicated per-day snapshot of a single listing (`snapshot_date`, `ad_id`, `source`, `price_usd`, `price_per_sqm`, `area_sqm`, `rooms`, `is_new_build`, `is_business_apartment`, `district`, `last_seen_at`).
- **Listing Lifecycle**: Aggregated lifespan of a listing across days (`ad_id`, `first_seen_date`, `last_seen_date`, `first_price_usd`, `last_price_usd`, `cumulative_discount_usd`, `cumulative_discount_pct`, `cdom_days`, `is_closed`).
- **Precomputed Analytics Snapshot (`analytics_v1`)**: A single compact, versioned structured data document containing `generated_at`, `as_of_date`, and the pre-aggregated datasets for all five reports across supported filter dimensions.
- **Monthly Price Index Point**: Monthly aggregate per `(month, is_business_apartment, is_new_build)` holding `median_sqm`, `p25_sqm`, `p75_sqm`, `mom_pct`, `yoy_pct`, and `listing_count`.
- **Daily Supply Pulse Point**: Daily aggregate per `(date, source, segment)` holding `active_count`, `new_count`, `closed_count`, `net_change`, and `median_sqm`.
- **Daily Price-Cut Velocity Point & Drop Item**: Daily aggregate holding `cuts_count`, `rolling_7d_avg_cuts`, `median_cut_usd`, `median_cut_pct`, `drops_count`, `raises_count`, plus ranked biggest single-day drop items.
- **Weekly Absorption Row**: 7-day liquidity metric per dimension (`rooms`, `is_new_build`, or `district`) holding `active_start_7d`, `closed_7d`, and `absorption_rate_pct`.
- **CDOM Discount Cohort Row**: Comparison metric per age cohort (`0–14d`, `15–30d`, `31–60d`, `60+d`) and status (`closed_7d` vs. `active`) holding `listing_count`, `median_cdom_days`, `median_discount_usd`, and `median_discount_pct`.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Users can switch from `Список` to `Тренды` and view the `Индекс $/м²` report with loaded market metrics in under 1 second on a standard mobile connection when served from cache.
- **SC-002**: All five Russian-language reports (`Индекс $/м²`, `Пульс дня`, `Снижения цен`, `Ликвидность 7д`, `CDOM и скидки`) render with zero horizontal overflow on a `375px`-wide mobile viewport.
- **SC-003**: Tapping any data point on any chart updates the readout bar above the chart immediately (within 100ms) with exact figures for that period, with zero clipped floating tooltips.
- **SC-004**: Daily historical deduplication produces 100% unique `(snapshot_date, ad_id)` records even when multiple collection runs occur on the same day, eliminating double-counting across all five reports.
- **SC-005**: Serving analytics traffic incurs zero live analytical warehouse queries per user visit and adds zero new primary database tables or listing secondary indexes, keeping serving infrastructure within the `$0/month` free tier.
- **SC-006**: The precomputed analytics snapshot stays compact (under `150 KB` uncompressed) so mobile clients download and parse all five reports in a single request.
- **SC-007**: All interactive controls across the analytics view are fully keyboard- and touch-accessible using standardized UI primitives with zero hand-rolled accessibility roles.

## Assumptions

- **Default View & Filters**: Opening `Тренды` defaults to the `Индекс $/м²` tab with global filters set to `Квартиры` (excluding business apartments, matching the existing listings default), `Все` (both resale and new-build), and `Все` (both Kufar and Realt.by).
- **Compact Time Windows**: To keep the precomputed snapshot fast and compact for mobile devices, `Индекс $/м²` includes up to 36 months of monthly points, `Пульс дня` and `Снижения цен` include the trailing 30 days of daily points (with the 7-day rolling average computed accurately using trailing history before the window start), and `Снижения цен` includes the top 10 biggest single-day drops from the latest available day.
- **Filter Scope per Report**: Global filters (`Квартиры / Бизнес-апарты`, `Все / Втор. / Нов.`, `Все / Kufar / Realt`) filter every report whose underlying breakdown includes that dimension; if a specific report does not slice by one of the global dimensions (e.g., source portal on `Индекс $/м²` or `Ликвидность 7д`), the UI either includes that slice or clearly indicates that the active report reflects combined data for that dimension so users are never misled.
- **Closed Listing Definition**: A listing is considered closed on the date following its last observed active snapshot once it has been absent long enough to satisfy the project's existing inactive threshold (or is marked inactive in the historical snapshot).
- **Local-First Operation**: In local development without cloud warehouse credentials, the daily analytics sync step can either be skipped safely or tested with fixture data pushed to the local serving layer, and the web interface degrades gracefully to an empty state when `analytics_v1` is not yet populated.
- **Existing Security & Deployment Boundaries**: The internal analytics sync reuses the existing internal ingestion authentication token, and no new user accounts or public write endpoints are introduced.
