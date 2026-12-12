# Quickstart Validation Guide: Mobile-First Russian Best Deals Dashboard

**Feature**: `002-mobile-first-web-ui`  
**References**: [data-model.md](./data-model.md) · [web-data-contracts.md](./contracts/web-data-contracts.md) · [dashboard-mock.html](../../docs/design/dashboard-mock.html)

## Prerequisites
- All commands execute inside the VS Code Dev Container (`mcr.microsoft.com/devcontainers/typescript-node:22`) with `metr-by-node-modules` Docker volume (zero host Node).
- Local D1 populated via `001-data-collection-pipeline` (at least one `--mode=inc` or `--mode=full` run so snapshots exist).

## 1. Typecheck, Build & Automated Tests
```bash
npm install
npm run typecheck
npm test
npm run build --workspace=@metr-by/web
```
**Expected outcome:** 0 TypeScript errors across `packages/shared`, `collector`, `worker`, and `web`; all unit tests (extended columnar snapshot codec, filter/KPI engine, and `web/` `@ui-sdk/react` keyboard/ARIA component tests) pass; `web/dist/` builds cleanly.

## 2. Refresh Local Snapshots with Enriched Columns (Optional if DB already populated)
With `npm run dev:worker` running on `:8787`:
```bash
npm run collect -- --mode=inc --limit-pages=2 --skip-ai --skip-images
```
**Expected outcome:** `GET /api/snapshot/r1_sec` returns columnar JSON containing `address`, `microdistrict`, `house_type`, `flat_repair`, and `total_drop_usd`.

## 3. Verify Single-Origin Local App (`http://127.0.0.1:8787`)
```bash
npm run dev:worker
```
Open `http://127.0.0.1:8787` (and test at 375px mobile viewport in DevTools):
1. Verify Russian sticky header, quick `Комнат` / `Рынок` controls, 2-column hairline metric strip (`Медиана и средняя` + `Снижения цены`), and compact 2-line rows with 0px horizontal overflow.
2. Open `Фильтры` bottom sheet, enter price/area bounds, toggle wall material/renovation/switches, verify live `Показать (N)` count, removable chips, and 0 extra network calls during filtering.
3. Tap any listing row, verify on-demand `GET /api/listing/:id`, live `rms.kufar.by` photos, hairline spec ledger, price history, cluster siblings, Kufar link, and `Escape` / backdrop dismissal.
