# Research & Technical Decisions: Mobile-First Russian Best Deals Dashboard

**Feature**: `002-mobile-first-web-ui`  
**Date**: 2026-12-11  
**Reference Design**: `docs/design/dashboard-mock.html`

## 1. Frontend Stack & `ui-sdk` Composition
- **Decision:** Vite 6 + React 19 + strict TypeScript + `@ui-sdk/core` + `@ui-sdk/react` (exact pinned versions) + plain modern CSS (`@import "@ui-sdk/core/layer.css";` + `[data-slot]` / state-attribute selectors + CSS custom properties for light/dark themes).
- **Rationale:** Locked in `AGENTS.md` and aligned with `.agents/skills/ui-sdk/SKILL.md`. Plain CSS targeting `[data-slot="..."]` and `[data-open]` / `[data-state]` / `[data-pressed]` avoids utility-class bloat, keeps the static bundle tiny (~40–60 KB gzipped on Cloudflare Free), and reproduces `docs/design/dashboard-mock.html` with 1-to-1 Swiss-editorial precision.
- **Component Mapping (import from per-component entries per `ui-sdk` rules; verify exact entry names against `node_modules/@ui-sdk/react/docs/llms.txt` after install):**
  - Rooms & Market quick bar → `SegmentedControl` (`@ui-sdk/react/segmented-control` or `RadioGroup`)
  - Sort & District / Metro / Discount selectors → `Select` (`@ui-sdk/react/select`)
  - Wall Material & Renovation multi-select → `ToggleGroup` / `Toggle` (`@ui-sdk/react/toggle-group` or `@ui-sdk/react/toggle`)
  - Price-drop & Floor exclusion toggles → `Switch` (`@ui-sdk/react/switch`)
  - Detailed Filters sheet & Listing Detail sheet → `Drawer` (`@ui-sdk/react/drawer`, bottom edge on `<768px`, right edge on `>=768px`, native Escape + backdrop dismissal + focus management)
  - Numeric inputs (`от`/`до`) → `Field` + `Input` (`inputMode="numeric"`)
- **Alternatives considered:** Tailwind CSS — rejected per Option 1 lock-in (`AGENTS.md`) and `vercel-labs/ui` native `[data-slot]` styling philosophy. Hand-rolled `role="dialog"` / `role="radiogroup"` — explicitly forbidden by `ui-sdk` skill rules.

## 2. Snapshot Enrichment for Zero-Query Client-Side Filtering
- **Decision:** Extend `SnapshotRow` and `ColumnarSnapshot` in `packages/shared/src/snapshot.ts` (and `collector/src/analytics/snapshots.ts`) with 5 nullable/numeric columns: `address`, `microdistrict`, `house_type`, `flat_repair`, and `total_drop_usd`.
- **Rationale:** All 5 fields are already stored in D1 `listings` / `listing_price_history` and collected by `001-data-collection-pipeline`. Including them in the 5 precomputed columnar snapshots (`r1_sec`, `r1_new`, `r2`, `r3`, `r4plus`) allows every row, metric strip calculation, and filter-sheet criterion to execute in-memory in `<20ms` with **0 extra D1 reads per user**.
- **Payload Budget:** Adding 5 compact/nullable columns to columnar JSON adds ~15–20 KB gzipped across 11,400 flats, staying well under edge-cache and mobile transfer budgets.

## 3. Progressive Rendering for 11,400+ Active Listings
- **Decision:** Keep full decoded snapshot rows in memory for instant filtering/sorting/KPI math, and render pages of 50 rows initially with a clean `"Показать ещё (N)"` button (resetting to 50 whenever filters/sort change).
- **Rationale:** Keeps DOM node count ~50–150 rows on mobile (instant 60fps scroll, zero jank) without pulling in a heavy virtualization dependency.

## 4. Single-Origin Cloudflare Workers Static Assets
- **Decision:** Configure `[assets] directory = "../web/dist"` + `binding = "ASSETS"` (or `not_found_handling = "single-page-application"`, `run_worker_first = ["/api/*", "/internal/*", "/health"]`) in `worker/wrangler.toml`, and proxy `/api/*` in `web/vite.config.ts` to `http://127.0.0.1:8787` for fast Vite HMR during dev.
- **Rationale:** Serves static UI assets at `$0/mo` and `$0 egress` on Cloudflare Free Tier with zero CORS issues; local `wrangler dev --local` serves both the built UI and live `/api/*` endpoints from `http://127.0.0.1:8787`.
- **Note on Wrangler Version:** `wrangler` 3.109.2 supports `[assets]` natively (`directory`, `binding`, `not_found_handling`); we will verify `wrangler dev --local` serves `web/dist/index.html` cleanly.

## 5. Testing Strategy (Inside Dev Container)
- **Decision:** Pure client filter/sort/KPI logic unit tests (`node --test` or `vitest`) + `@metr-by/shared` columnar snapshot round-trip tests + automated component/keyboard/a11y tests for `web/` (using `vitest` + `@testing-library/react` + `jsdom` inside Docker with `metr-by-node-modules` volume).
- **Rationale:** Satisfies Constitution Principle V and `ui-sdk` testing rules (keyboard navigation, ARIA names, Escape dismissal, and filter state accuracy).
