# Feature Specification: Address Watchlist & Telegram Alerts

**Feature Branch**: `005-address-watchlist-alerts`

**Created**: 2026-12-12

**Status**: Draft

**Input**: User description: "Add an Address Watchlist with Telegram push notifications for new listings and any price changes at watched Minsk addresses: cross-portal address normalization & matching (Kufar + Realt.by), zero new secondary indexes on listings, push-only Telegram notifications on ingest (new listings + any price changes above FX deadband, burst digest, idempotent delivery, local no-op when unconfigured), and Web UI management (one-click toggle in listing details + watched addresses manager with autocomplete and optional admin token protection)."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Receive Telegram Alerts for New Listings & Price Changes at a Watched Address (Priority: P1)

A homebuyer or investor tracking a specific Minsk building or street adds that address to their watchlist. Whenever a subsequent market data collection discovers a brand-new apartment listing at that address (on either Kufar or Realt.by) or detects any meaningful price change (drop or increase) on an existing listing at that address, the user receives a concise Telegram message with key apartment details and a direct link to the listing.

**Why this priority**: Automated push notifications for watched buildings are the core value of the feature—eliminating the need to manually check portals every day for target buildings.

**Independent Test**: Add an address to the watchlist, run an ingestion cycle containing (a) a newly appearing listing at that address and (b) a price change on an existing listing at that address, and verify that Telegram receives one concise notification per qualifying event with accurate details and direct link, and zero duplicate messages on retry.

**Acceptance Scenarios**:

1. **Given** an address is on the watchlist and Telegram delivery is configured, **When** a new listing matching that address is ingested from Kufar or Realt.by, **Then** a Telegram message is sent containing a new-listing indicator, address, rooms, total area, floor/total floors, source portal name, price, price per m², and a direct link to the listing.
2. **Given** an address is on the watchlist and an existing listing at that address changes price above the FX-jitter deadband (either a decrease or an increase), **When** that price change is ingested, **Then** a Telegram message is sent indicating a price drop or price increase, showing the new price, price per m², dollar and percentage change, and a direct link to the listing.
3. **Given** an address is newly added to the watchlist when listings already exist at that address, **When** the next ingestion runs, **Then** no "new listing" alert is sent for listings that were already discovered before the address was added.
4. **Given** an ingestion batch triggers more than 5 watchlist events at once, **When** notifications are dispatched, **Then** the events are combined into a single concise digest message instead of flooding the chat with individual messages.
5. **Given** the same ingestion payload is retried or reprocessed, **When** watchlist evaluation runs again, **Then** previously sent notifications for the same `(watched address, listing, event type, price)` are not sent a second time.
6. **Given** Telegram delivery credentials are not configured (such as during local development), **When** matching events occur during ingestion, **Then** the system skips sending without failing the ingestion and logs that delivery is unconfigured.

---

### User Story 2 - Cross-Portal Address Matching Across Different Portal Formats (Priority: P1)

Because Kufar and Realt.by format Minsk addresses differently (for example, `"Игоря Лученка ул, 22, Минск"` vs `"ул. Игоря Лученка, 22"`) and only one portal provides a building identifier, the watchlist must reliably match listings from both portals to the same watched building or street.

**Why this priority**: Half the market listings come from Realt.by and half from Kufar; if a watched building only matches one portal's format, the user will miss listings and price changes.

**Independent Test**: Watch an address created from a Kufar listing (or from address search) and evaluate sample listings from both Kufar and Realt.by with varied street abbreviations, letter casing, `ё`/`е` differences, or slight coordinate offsets; verify all true matches trigger and unrelated buildings on the same street do not trigger when a specific house number is watched.

**Acceptance Scenarios**:

1. **Given** a watched address has a known building identifier, **When** a listing arrives with the same building identifier, **Then** it matches immediately.
2. **Given** a watched address specifies a street and house number (e.g., `"Игоря Лученка ул, 22"`), **When** a listing arrives from another portal with differently formatted text (e.g., `"ул. Игоря Лученка, д. 22, Минск"` or `"Игоря Лученка 22"`), **Then** normalized street-and-house comparison matches it, while a listing at house `20` on the same street does not match.
3. **Given** a watched address specifies only a street without a house number, **When** any listing on that normalized street arrives, **Then** it matches regardless of house number.
4. **Given** a listing's text address is abbreviated or missing a recognizable street string, **When** both the watched address and the listing have geographic coordinates within the configured proximity radius (default 75 meters), **Then** the listing matches via proximity fallback.

---

### User Story 3 - One-Click Building Watch Toggle from Listing Details (Priority: P2)

While browsing apartments in the web interface, a user inspects an interesting listing in the listing detail view and wants to start watching that building immediately without typing its address.

**Why this priority**: Users discover target buildings while browsing listings; a one-click toggle removes friction and captures exact address and location metadata automatically.

**Independent Test**: Open a listing in the detail panel, click the watch toggle button, verify the building is added to the watchlist and the button updates to reflect watched status; click again to remove it and verify it is no longer watched.

**Acceptance Scenarios**:

1. **Given** a user opens the detail panel of a listing whose building is not currently watched, **When** they click `"Следить за домом"`, **Then** the building is saved to the watchlist (capturing its display label, normalized address, building identifier if present, and coordinates) and the button state changes to `"В отслеживаемых"`.
2. **Given** a user opens the detail panel of a listing whose building is already on the watchlist, **When** the panel renders, **Then** the button displays `"В отслеживаемых"`, and clicking it removes that address from the watchlist.
3. **Given** watchlist write protection is enabled on the deployment, **When** the user adds or removes a watched address without a saved admin token, **Then** the interface prompts for the admin token once, remembers it in browser storage, and retries the action.

---

### User Story 4 - View, Add via Autocomplete, and Remove Watched Addresses (Priority: P2)

A user wants to see all addresses currently being watched, add a new Minsk building or street by typing its address with autocomplete suggestions, or remove addresses they are no longer interested in.

**Why this priority**: Users need a dedicated place to review their watchlist, add addresses that currently have zero active listings on the market, and clean up old entries.

**Independent Test**: Open the watched addresses panel from the header bar, search for a Minsk address via autocomplete, add it, confirm it appears in the list after page reload, and remove it.

**Acceptance Scenarios**:

1. **Given** the user clicks `"Отслеживаемые"` in the top navigation bar, **When** the watchlist panel opens, **Then** it displays all currently watched addresses with their labels and a delete action for each.
2. **Given** the watchlist panel is open, **When** the user types a Minsk address into the search input and selects a suggestion from autocomplete, **Then** the address (with its coordinates) is added to the watchlist and immediately appears in the list.
3. **Given** an address is already in the watchlist, **When** the user attempts to add the same address again, **Then** the system avoids creating a duplicate entry and keeps the existing watch intact.
4. **Given** the user clicks remove on a watched address, **When** removal completes, **Then** the address disappears from the list and no further Telegram notifications are sent for it.

---

### Edge Cases

- **Price change within FX-jitter deadband**: Minor USD fluctuations caused solely by exchange-rate movement below the established deadband MUST NOT trigger watchlist price-change notifications.
- **Listing without address and without coordinates**: Listings missing both usable address text and geographic coordinates MUST safely evaluate as non-matching without errors.
- **Building with corps/letter suffix** (e.g., `22`, `22к1`, `22/1`, `8С`): House number normalization MUST distinguish different corps/building numbers (e.g., `22` vs `22к2`) while normalizing formatting variants like `22 к. 1` and `22к1`.
- **Telegram delivery failure**: If the Telegram service returns an error or times out during ingestion, the error MUST be logged without failing or rolling back the listing ingestion itself, and the failed event MUST NOT be marked as sent so a subsequent attempt is not silently lost.
- **Unauthorized write attempt**: When admin token protection is configured, requests to add or remove watched addresses with a missing or invalid token MUST be rejected with an unauthorized error; viewing the watchlist remains readable.
- **Empty watchlist**: When no addresses are watched, ingestion skips notification evaluation with negligible overhead.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST provide deterministic Minsk address normalization that strips city prefixes (`Минск`), standardizes street-type abbreviations (`ул.`, `пр-т`, `пер.`, `б-р`, `пл.`, etc.), folds `ё` to `е`, normalizes case and punctuation, and separates normalized street name and house/corps identifier.
- **FR-002**: System MUST match listings against watched addresses across both Kufar and Realt.by using three ordered rules: (1) exact building identifier match when both sides have one, (2) normalized street + house/corps match (or street-only match when the watch has no house number), and (3) geographic proximity within the watch's configured radius (default 75 meters) when coordinates are present on both sides.
- **FR-003**: System MUST persist watched addresses with a unique identifier, human-readable label, normalized street, optional normalized house/corps, optional building identifier, optional coordinates, matching radius, and creation timestamp, without adding any secondary indexes to the core listings storage.
- **FR-004**: System MUST prevent duplicate watched entries representing the same normalized building/address.
- **FR-005**: System MUST evaluate watched addresses during each listing ingestion cycle for two event types: (a) newly discovered listings that did not previously exist in storage and were first observed at or after the watch's creation timestamp, and (b) any price change (decrease or increase) recorded above the existing FX-jitter deadband.
- **FR-006**: System MUST send outbound Telegram push notifications only (no interactive Telegram bot commands or incoming webhook).
- **FR-007**: Each individual Telegram notification MUST include the event type indicator (new listing, price drop, or price increase), listing address, room count, total area, floor and total floors (when known), source portal name (`Kufar` or `Realt.by`), current price in USD, price per m², price delta in USD and percent (for price changes), and a direct link to the listing.
- **FR-008**: When more than 5 watchlist notification events trigger within a single ingestion batch, the system MUST combine them into a single concise digest message rather than sending more than 5 separate messages.
- **FR-009**: System MUST record delivered notifications keyed by `(watched address, listing, event type, price)` and skip sending if an identical notification was already delivered.
- **FR-010**: When Telegram credentials are not configured, the system MUST gracefully skip outbound delivery and log the skip without failing ingestion.
- **FR-011**: System MUST expose operations to list all watched addresses, add a watched address, and remove a watched address by identifier.
- **FR-012**: When an optional admin token is configured, add and remove watchlist operations MUST require a valid matching token; when no admin token is configured (local development), those operations MUST be allowed without a token.
- **FR-013**: The web interface MUST provide a one-click watch/unwatch toggle (`Следить за домом` / `В отслеживаемых`) inside the listing detail panel that automatically passes the listing's address, building identifier, and coordinates.
- **FR-014**: The web interface MUST provide a compact `Отслеживаемые` trigger in the header bar opening a watchlist manager where users can view watched addresses, add new addresses using existing Minsk address autocomplete, and delete watched addresses.
- **FR-015**: When a write operation in the web interface receives an unauthorized response, the interface MUST prompt the user for the admin token, store it locally in the browser for subsequent requests, and retry the action.

### Key Entities *(include if feature involves data)*

- **Watched Address**: A user-tracked Minsk building or street, containing its display label, normalized street and optional house/corps, optional building identifier, optional latitude/longitude and matching radius (default 75 m), and creation timestamp.
- **Watchlist Notification Record**: An audit and deduplication entry linking a Watched Address to a Listing, event type (`new_listing` or `price_change`), observed price in USD, and delivery timestamp, ensuring each distinct event is delivered at most once.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Users can add a building to the watchlist from a listing detail panel in 1 click (under 3 seconds) or via address autocomplete in under 15 seconds.
- **SC-002**: 100% of test address pairs representing the same Minsk building across Kufar and Realt.by formatting conventions (street-type abbreviations, word order, `ё`/`е`, city prefix) match accurately, with 0% false matches across distinct house numbers on the same street.
- **SC-003**: Qualifying new listings and price changes (drops and increases above the FX deadband) at a watched address produce a Telegram notification during the same ingestion cycle in which they are recorded, with 0 duplicate notifications when an ingestion batch is retried.
- **SC-004**: Any ingestion batch triggering more than 5 matching watchlist events produces exactly 1 combined digest message instead of individual messages.
- **SC-005**: Adding the watchlist feature introduces 0 additional secondary indexes on the core listings table and 0 ingestion failures when Telegram delivery is unconfigured or temporarily unavailable.

## Assumptions

- This is a single-owner deployment: all watchlist notifications are sent to a single configured Telegram chat/channel rather than per-user multi-tenant accounts.
- No Telegram bot commands (`/watch`, `/list`, `/unwatch`) or incoming Telegram webhook are needed; management happens exclusively through the web interface and its endpoints.
- Price changes are evaluated on top of the existing FX-jitter deadband (`|Δ| >= $250` and `|Δ%| >= 1.0%`), so exchange-rate noise is already filtered out before watchlist notification evaluation.
- No per-watch room count or maximum price filters are needed in v1; all apartment listings matching the watched address qualify.
- Existing Minsk geocoding autocomplete is reused for adding arbitrary addresses in the watchlist manager.
