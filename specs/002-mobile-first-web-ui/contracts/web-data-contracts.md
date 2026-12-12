# Contract: Web UI Data & Static Asset Interfaces

**Feature**: `002-mobile-first-web-ui`  
**Frontend**: `web/` (built to `web/dist/`)  
**Backend**: `worker/` (single-origin `:8787` locally, Cloudflare Workers Static Assets in prod)

## 1. Snapshot Loading Strategy (Client → Worker)
The web client loads ONLY the snapshot shard(s) needed for the active room/market selection and caches decoded rows in memory for the session:
- `rooms = "1"` + `cond = "sec"` → `GET /api/snapshot/r1_sec`
- `rooms = "1"` + `cond = "new"` → `GET /api/snapshot/r1_new`
- `rooms = "2"` → `GET /api/snapshot/r2`
- `rooms = "3"` → `GET /api/snapshot/r3`
- `rooms = "4"` → `GET /api/snapshot/r4plus`
- `rooms = "all"` → parallel fetch of `r1_sec`, `r1_new`, `r2`, `r3`, `r4plus` (ignoring `404` shards gracefully if a partial local smoke sweep only populated some shards).

All snapshot responses are cached at the Cloudflare edge (`Cache-Control: public, max-age=21600`) and decoded via `decodeColumnarSnapshot` from `@metr-by/shared`.

## 2. On-Demand Listing Detail (`GET /api/listing/:id`)
Triggered **only** when the user taps a listing row to open the Detail Drawer:
- Displays a clean skeleton/loading state while fetching.
- Renders `image_paths_json` thumbnails directly from `https://rms.kufar.by/v1/list_thumbs_2x/{path}` with `loading="lazy"` and graceful fallback on image load error.
- Links out to `listing.ad_link` (`target="_blank" rel="noopener noreferrer"`).

## 3. Single-Origin Static Asset Serving (`worker/wrangler.toml`)
```toml
[assets]
directory = "../web/dist"
binding = "ASSETS"
not_found_handling = "single-page-application"
```
Worker routing priority:
1. `/health`, `/internal/*`, `/api/*` → handled by `worker/src/index.ts`.
2. All other `GET` requests → delegated to `env.ASSETS.fetch(request)` (serves `web/dist/index.html` and hashed JS/CSS bundles).
