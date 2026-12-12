# Feature Specification: Mobile-First Russian Best Deals Dashboard

**Feature Branch**: `002-mobile-first-web-ui`

**Created**: 2026-12-11

**Status**: Draft

**Reference Design**: `docs/design/dashboard-mock.html`

**Input**: User description: "Feature: Mobile-First Russian Best Deals Dashboard (web) — US-1: Mobile-First Best Deals Feed & Summary Strip; US-2: Detailed Filters Bottom Sheet / Drawer; US-3: Listing Detail Sheet (Photos, Price History & Cluster Siblings); US-4: Snapshot Extension & Workers Static Assets Integration."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Mobile-First Best Deals Feed & Summary Strip (Priority: P1)

As a Minsk apartment buyer browsing on a phone or desktop, I want a compact, Russian-language Best Deals feed with a live summary metric strip, so that I can quickly scan top bargains, median/average prices, and real price drops without horizontal scrolling or visual clutter.

**Why this priority**: Scanning ranked bargains and market medians on a mobile screen is the core daily user journey. Delivering the feed, quick room/market filters, sorting, and live summary strip provides immediate end-to-end buyer value.

**Independent Test**: Can be fully tested by loading the dashboard at mobile (375px) and desktop (1280px) viewports against precomputed market snapshots, switching room and market quick-filters, changing sort order, and verifying that the 2-column metric strip and 2-line listing rows update instantaneously with zero horizontal overflow.

**Acceptance Scenarios**:

1. **Given** active Minsk market snapshots are available, **When** a user opens the dashboard on a 375px mobile screen, **Then** they see a sticky compact Russian header, horizontally scrollable quick-filter controls for Rooms (`Все`, `1к`, `2к`, `3к`, `4+`) and Market (`Все`, `Втор.`, `Нов.`), a 2-column hairline summary strip, and compact 2-line listing rows (~56px tall) filling 100% width with zero horizontal overflow.
2. **Given** a user selects `2к` and `Втор.` in the quick-filter bar, **When** the feed updates, **Then** the 2-column summary strip immediately recomputes **Медиана и средняя** (median $/m², average $/m², and average flat price) and **Снижения цены** (count of flats with price drops, average USD drop, median Cluster CDOM, and count with ≥ 10% market discount) strictly for matching listings.
3. **Given** a user changes the sort selector (`По выгоде`, `Скидка %`, `Снижение $`, `Дешевле`, `Дольше CDOM`), **When** the selection changes, **Then** the visible list re-orders immediately without issuing additional backend requests.
4. **Given** a listing is on the first floor or the top floor of its building, **When** its row is rendered in the feed, **Then** its floor indicator (`floor/total`) is subtly highlighted in warning color while keeping the rest of the row monochrome and scannable.

---

### User Story 2 - Detailed Filters Bottom Sheet / Drawer (Priority: P2)

As a buyer narrowing down specific Minsk apartments, I want a detailed filter sheet with numeric inputs, multi-select toggles, and switches, so that I can filter precisely by budget, area, building age, wall material, renovation, metro proximity, and genuine price drops.

**Why this priority**: Quick room/market filters cover broad browsing, but serious buyers need precise budget, wall-material, renovation, floor, and metro constraints to isolate actionable listings.

**Independent Test**: Can be fully tested by opening the `Фильтры` sheet, entering numeric price/area/year bounds, toggling multiple wall materials and renovation states, enabling floor and price-drop switches, verifying live match count updates on the `Показать (N)` button, dismissing via backdrop or Escape key, and removing individual active-filter chips.

**Acceptance Scenarios**:

1. **Given** the user taps `Фильтры` in the sticky header, **When** the filter sheet opens, **Then** it slides up as a bottom sheet on mobile viewports and as a right-side drawer on desktop viewports, with a sticky footer containing `Сбросить` and `Показать (N)` displaying the live count of matching listings.
2. **Given** the filter sheet is open, **When** the user enters Price (`от` / `до` USD), Area (`от` / `до` m²), Min Year Built, selects Max Metro Walk (`до 5 / 10 / 15 мин`) or Min Market Discount (`от 5 / 10 / 12%`), toggles one or more Wall Materials (`Каркас-блок`, `Кирпич`, `Панель`) or Renovations (`Без отделки`, `Под ремонт`, `Хороший`, `Евроремонт`, `Дизайнерский`), or activates switches (`Только со снижением цены`, `Не первый этаж`, `Не последний этаж`), **Then** the matching count updates live and the feed reflects the combined filter criteria.
3. **Given** one or more filters from the sheet are active, **When** the sheet is closed, **Then** the `Фильтры` button shows the numeric badge of active filter groups and removable chips appear beneath the quick-filter bar allowing one-tap removal of any filter.
4. **Given** the filter sheet is open, **When** the user presses the `Escape` key or taps the backdrop, **Then** the sheet closes cleanly and focus returns to the trigger.

---

### User Story 3 - Listing Detail Sheet (Photos, Price History & Cluster Siblings) (Priority: P3)

As a buyer evaluating a specific apartment, I want tapping any listing row to open a detail sheet loaded on demand, so that I can inspect real photos, full specifications, FX-filtered price history, competing agency listings in the same cluster, and optional AI notes without leaving the feed.

**Why this priority**: Keeping heavy per-listing data (full photo galleries, price history timelines, cluster siblings, and AI summaries) out of the initial feed keeps browsing fast while giving buyers complete due-diligence context on demand.

**Independent Test**: Can be fully tested by tapping a row in the feed, verifying an on-demand fetch for that listing's full record, inspecting photos, the hairline specification ledger, price history entries, cluster sibling comparisons, external Kufar link, and closing via Escape or backdrop while preserving feed scroll and filter state.

**Acceptance Scenarios**:

1. **Given** a user taps any listing row in the Best Deals feed, **When** the detail sheet opens, **Then** it fetches full listing details on demand and displays a loading state followed by the listing's photo strip, address, district/microdistrict/complex, asking price, $/m², market discount %, and Deal Score.
2. **Given** the listing detail has loaded, **When** the user scrolls through the detail sheet, **Then** they see a hairline specification ledger (total & SNB area, living area & ratio, floor/total, year built & wall material, renovation, nearest metro & walking time, Cluster CDOM), the FX-filtered price history timeline, all deduplicated cluster sibling ads with agency name and asking price, an external link to the original Kufar listing, and the AI review note if present.
3. **Given** a listing has no recorded price changes, no cluster siblings, or no AI verdict, **When** the detail sheet renders, **Then** empty optional sections degrade gracefully without broken layouts or error messages.
4. **Given** the detail sheet is open, **When** the user presses `Escape` or taps the backdrop, **Then** the sheet closes and the underlying feed preserves all active filters and scroll position.

---

### User Story 4 - Enriched Market Snapshots & Single-Origin Delivery (Priority: P4)

As an operator running the platform locally and on free-tier hosting, I want all feed display fields and filter attributes included inside the compact precomputed market snapshots and the web interface served from the same origin as the data endpoints, so that client-side filtering requires zero additional operational database queries per user.

**Why this priority**: Including address, microdistrict, wall material, renovation, and cumulative price drop in the compact snapshots eliminates per-filter backend queries, preserving free-tier read budgets and delivering instant filter responsiveness.

**Independent Test**: Can be fully tested by regenerating market snapshots from active listings, verifying all 5 new snapshot fields round-trip losslessly, serving the built web interface from the same local origin as the snapshot and listing endpoints, and confirming that changing filters triggers zero network requests.

**Acceptance Scenarios**:

1. **Given** active listings with address, microdistrict, wall material, renovation state, and cumulative price drop history, **When** market snapshots are generated, **Then** each room/condition snapshot includes those 5 attributes in compact columnar form alongside existing metrics.
2. **Given** a user loads the dashboard and interacts with all quick filters, detailed sheet filters, and sorting options, **When** network activity is inspected, **Then** zero additional listing queries are sent to the backend after the initial snapshot load; on-demand requests occur only when opening an individual listing's detail sheet.

---

### Edge Cases

- **No matching listings:** When filter combinations yield 0 results, the feed displays a clear Russian empty state (`Нет квартир по заданным фильтрам.`) with a one-tap `Сбросить фильтры` button, and the summary strip shows `—` / `0` gracefully without `NaN`.
- **Nullable listing attributes:** Listings missing `floor`, `total_floors`, `year_built`, `microdistrict`, `house_type`, `flat_repair`, `metro_station`, or `price_usd` render cleanly (omitting missing metadata fragments rather than showing `null` or `undefined`), and unpriced listings are excluded from price/$/m² medians.
- **Large snapshot volume (~11,400 active flats):** When `Все` rooms is selected, rendering must stay smooth on mobile devices (e.g., showing a clean initial page / progressive load-more or virtualized window rather than freezing the browser with 11,000 DOM nodes at once).
- **Missing or broken listing photos:** If a listing has no photos or a photo fails to load from the external CDN, the detail sheet falls back cleanly to a neutral placeholder without broken image icons.
- **Snapshot not yet generated (404) or network failure:** Displays a concise Russian retry state rather than a blank screen.
- **Light and dark color schemes:** All text maintains ≥ 4.5:1 contrast and interactive control borders/focus rings maintain ≥ 3:1 contrast in both light and dark modes.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The entire user interface — including headers, navigation, filter labels, sort options, summary metrics, empty/error states, and detail sheet sections — MUST be written in natural Russian matching the approved reference design (`docs/design/dashboard-mock.html`).
- **FR-002**: The layout MUST be mobile-first with zero horizontal page overflow at 375px viewport width, using a monochrome editorial aesthetic free of decorative card clutter, emojis, or multi-badge noise.
- **FR-003**: The sticky header MUST display the application title, active listing count, sort selector (`По выгоде`, `Скидка %`, `Снижение $`, `Дешевле`, `Дольше CDOM`), `Фильтры` button with active-filter count badge, and horizontally scrollable quick-filter controls for Rooms (`Все`, `1к`, `2к`, `3к`, `4+`) and Market (`Все`, `Втор.`, `Нов.`).
- **FR-004**: The summary strip MUST display a compact 2-column hairline layout dynamically recomputed for the currently filtered listings:
  - Column 1 (**Медиана и средняя**): median $/m², average $/m², and average flat asking price.
  - Column 2 (**Снижения цены**): count of listings with real price drops, average USD drop, median Cluster CDOM, and count with ≥ 10% market discount.
- **FR-005**: Each listing row in the Best Deals feed MUST use a compact 2-line layout (~56px tall, 100% width) showing:
  - Line 1: room count and address (left); asking price in USD and market discount % (right).
  - Line 2: microdistrict, total area, floor/total (with subtle warning highlight on 1st or last floor), and nearest metro + walk minutes (left); $/m², cumulative USD price drop (when < 0), Cluster CDOM, and Deal Score (right).
- **FR-006**: The detailed `Фильтры` sheet MUST open as a bottom sheet on mobile viewports and a right-side drawer on desktop viewports, supporting Escape-key and backdrop dismissal, keyboard navigation, and accessible names on every control.
- **FR-007**: The `Фильтры` sheet MUST support filtering by Minsk district, numeric `от`/`до` Price (USD), numeric `от`/`до` Area (m²), Min Year Built, Max Metro Walk (`до 5 / 10 / 15 мин`), Min Market Discount (`от 5 / 10 / 12%`), multi-select Wall Material (`Каркас-блок`, `Кирпич`, `Панель`), multi-select Renovation (`Без отделки`, `Под ремонт`, `Хороший`, `Евроремонт`, `Дизайнерский`), and boolean switches (`Только со снижением цены`, `Не первый этаж`, `Не последний этаж`).
- **FR-008**: Active filters applied from the sheet MUST display as removable chips beneath the header and update a live match count on the sticky `Показать (N)` button, with a `Сбросить` action resetting all filters cleanly.
- **FR-009**: Tapping any listing row MUST open a detail sheet (bottom sheet on mobile, right-side drawer on desktop) that fetches full listing data on demand and displays live Kufar photos, price & $/m² & market discount & Deal Score, a hairline specification ledger, FX-filtered price history, deduplicated cluster sibling ads with agency and price, an external Kufar link, and an optional AI verdict summary when present.
- **FR-010**: Precomputed market snapshots MUST include `address`, `microdistrict`, `house_type`, `flat_repair`, and `total_drop_usd` in addition to existing snapshot fields so all feed rendering and filtering execute client-side without extra backend queries.
- **FR-011**: The web interface MUST paginate or progressively render large result sets (e.g., 50 rows initially with a "Показать ещё" action) so browsing 11,000+ listings remains smooth on mobile devices.
- **FR-012**: The web interface MUST be served from the same origin as the snapshot and listing endpoints in both local development and production deployment.

### Key Entities *(include if feature involves data)*

- **Feed Listing Item**: Decoded row from a compact market snapshot containing identity (`ad_id`, `cluster_id`), pricing (`price_usd`, `ppsm`, `peer_discount_pct`, `total_drop_usd`), physical specs (`rooms`, `area_total`, `floor`, `total_floors`, `year_built`, `is_new_build`, `house_type`, `flat_repair`), location (`district`, `microdistrict`, `address`, `metro_station`, `metro_walk_min`), market dynamics (`cdom_days`, `deal_score`), and media/verdict references (`cover_image_path`, `ai_verdict`).
- **Filter State**: Client-side filter & sort configuration combining quick controls (rooms, market condition, sort key) and detailed sheet criteria (district, price range, area range, min year, max metro walk, min discount %, wall materials, renovation tiers, price-drop-only, floor exclusions).
- **Listing Detail Record**: On-demand full apartment payload combining full listing specifications, ordered photo paths, FX-filtered price history events, competing sibling listings in the same cluster, and optional AI verdict details.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: On a 375px mobile viewport, 0 pixels of horizontal overflow occur across the header, summary strip, listing feed, filter sheet, and detail sheet, with at least 6 listing rows visible without cramped text wrapping.
- **SC-002**: Applying any combination of quick filters, detailed sheet filters, or sort changes across 11,000+ loaded Minsk listings updates the summary strip and visible rows in under 150ms with 0 additional backend requests.
- **SC-003**: Tapping any listing row opens the detail sheet and renders photos, specifications, price history, and cluster siblings in under 500ms on a local connection.
- **SC-004**: 100% of interactive controls (segmented filters, selects, numeric inputs, toggle groups, switches, filter sheet, detail drawer) are keyboard-navigable, properly labeled for assistive technologies, and pass automated interaction tests.
- **SC-005**: The built web interface loads and functions end-to-end against real collected Minsk snapshots on the single local origin with zero console errors and zero cloud credentials required.

## Assumptions

- Rental yield is intentionally omitted from the main feed, summary strip, and filter sheet per user preference; the primary focus is purchase value (`$/m²`, market discount %, price drops, CDOM, Deal Score).
- Active listing photos are loaded directly from Kufar's thumbnail CDN (`rms.kufar.by`) inside the detail sheet only (not inside feed rows) to keep feed scanning fast and dense.
- Interactive Gemini Q&A (`POST /api/ai/ask`) is out of scope for this feature; when an AI verdict already exists in the listing detail response, its summary is shown cleanly in the detail sheet.
- The approved visual mockup at `docs/design/dashboard-mock.html` serves as the visual reference for layout hierarchy, spacing, Russian terminology, and monochrome styling.
