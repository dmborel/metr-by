# UI & Design Guidelines (`metr-by`)

Read this guide together with `.agents/skills/ui-sdk/SKILL.md` before changing `web/`, creating standalone HTML design mockups, or writing user-facing Telegram copy.

## 1. UI Primitives (`ui-sdk`)
- **In `web/` (React):** Import components from their subpath entries (`@ui-sdk/react/segmented-control`, `@ui-sdk/react/tabs`, `@ui-sdk/react/drawer`, `@ui-sdk/react/select`, `@ui-sdk/react/progress`, `@ui-sdk/react/switch`, etc.). Keep `@ui-sdk/core` and `@ui-sdk/react` pinned to matching versions in `web/package.json`.
- **In standalone HTML design mockups / artifacts:** Load the exact same pinned release without a bundler:
  ```html
  <link rel="stylesheet" href="https://ui-sdk.dev/web@<version>.css" />
  <script type="module" src="https://ui-sdk.dev/web@<version>.js"></script>
  ```
  Use native `<ui-segmented-control>`, `<ui-tabs>`, `<ui-progress>`, etc. (never unpinned `web.js` or `web@0.js`).
- **Never hand-roll shipped primitives:** Do not write custom `role="tablist"`, `"dialog"`, `"listbox"`, `"switch"`, `"radiogroup"`, `"progressbar"`, or `"menu"` widgets when `ui-sdk` provides them.
- **Style from state:** Target `[data-slot="..."]`, state attributes (`[data-checked]`, `[data-selected]`, `[data-open]`), and `ui-sdk` CSS variables (`--segmented-control-indicator-*`, `--progress-value`).
- **iOS Safari Drawers:** Always pass `driver="pointer"` on `<Drawer>` so touch devices do not collapse `scroll-snap` sheets, and keep `.sheet-body > * { flex-shrink: 0; }` for scrollable drawer content.

## 2. Language & Copy
- **Russian UI everywhere:** All user-facing copy in `web/`, standalone HTML mockups, and Telegram notifications/digests MUST be in Russian (labels, tabs, filters, empty states, tooltips, error messages, and chart legends).
- Allowed proper nouns / domain abbreviations already established in the UI: `metr.by`, `Kufar`, `Realt.by`, `CDOM`, `USD` / `$`, `$/м²`.

## 3. Mobile-First Layout & Visual System
- Follow the existing tokens and patterns in `web/src/styles/tokens.css` and `web/src/styles/app.css`:
  - Centered narrow column: `max-width: 672px; margin: 0 auto`.
  - Compact sticky `.topbar` with horizontal scrollable segmented filter strips (`.quick-strip`).
  - Hairline-divided 2-column `.metric-strip` (`1px solid var(--border)`) instead of heavy shadowed cards.
  - Compact 2-line list rows (`.deal-row`) rather than wide multi-column tables that overflow on `375px` viewports.
  - Tabular numerals (`font-variant-numeric: tabular-nums`) on all prices, counts, deltas, and dates.

## 4. Lightweight Mobile Charts
- **Zero external chart libraries:** Build charts with lightweight inline SVG (`viewBox` scaled to `width: 100%; height: auto`) or `<ui-progress>` bars.
- **Touch-friendly inspection:** Prefer a tap-to-inspect readout bar above the chart (updating on tap/click of any point or bar) rather than floating hover tooltips that clip on mobile screens.
- **No horizontal overflow:** Verify all charts, filter bars, and lists fit cleanly within a `375px` viewport.
