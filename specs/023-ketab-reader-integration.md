# 023 — Integrate `ketab-reader` & legacy Quarto URL redirects

## Context

Spec 022 converts every published book's Quarto release tarball into a clean `ketab-reader` manifest under `public/books/<slug>/` and emits a map of legacy Quarto chapter URLs in `.astro/book-redirects/<slug>.json`. Meanwhile, `ketab-reader` `v0.1.0` is published with the full paginated RTL/LTR engine, 4 Taaghche-faithful themes, typography settings, mobile UX, footnote popovers, unified drawer (TOC / Bookmarks / Notes / Search), and resilient highlights & notes.

This spec replaces the live reading experience at `/translations/<slug>/` with `ketab-reader` and ensures every old shared chapter link (e.g. `https://kaavehdev.ir/translations/no-nonsense-zen/fa/1-14`) redirects cleanly instead of returning 404.

## Goal

Mount `ketab-reader` full-screen at `/translations/<slug>/` for every published book in `src/data/translations.ts`, inherit `kaavehdev.ir`'s theme on first visit, sync reading position to the URL, preserve all legacy `/fa/...` URLs with static HTML redirect stubs, and verify production build & Cloudflare Workers serving.

## Dependencies

- `ketab-reader` tagged at `v0.1.0` (`ketab-reader/specs/001`–`004`).
- Spec 022 (`public/books/<slug>/` manifest output and `.astro/book-redirects/<slug>.json`).

## Requirements

### 1. Dependency & Persian reading font

- Install `ketab-reader` from its GitHub tag in `package.json`:
  ```json
  "ketab-reader": "github:Kaaveh/ketab-reader#v0.1.0"
  ```
  (If npm publishing is done later, switching to a semver range is a one-line follow-up.)
- Ensure a clean Persian reading font is available locally so the reader looks sharp on every OS (including Linux/macOS without `BNazanin` installed):
  - Check `@fontsource-variable/vazirmatn` (or copy bundled Vazirmatn `.woff2` already inside the book repos' `fonts/` if present, otherwise add `@fontsource-variable/vazirmatn` — matches existing `@fontsource-variable/inter` / `jetbrains-mono` / `space-grotesk` pattern in `package.json`).
  - Import the font only on the reader route (`src/pages/translations/[slug]/index.astro`), never bloating the main resume bundle (`/`).

### 2. Full-screen reader route: `src/pages/translations/[slug]/index.astro`

- `getStaticPaths()` enumerates every entry in `translations` (`src/data/translations.ts`) that has both `assetBase` and `path`. Extracts `slug` from `translation.path` (e.g. `/translations/record-of-linji/` → `record-of-linji`).
- Minimal standalone Astro HTML shell (does **not** wrap in `Base.astro`'s site navbar/footer, so the reader owns 100% of the viewport cleanly like `reader.taaghche.com`).
- Includes proper `<meta charset>`, `<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">`, `<title>{translation.title} — {site.name}</title>`, description meta, canonical URL, favicon, and `dir="rtl"` / `lang={translation.languageTag}`.
- Imports `ketab-reader/style.css` and mounts `mountReader()` onto `#reader-root`:
  - `src`: `/books/${slug}/book.json`
  - `backUrl`: `/translations/`
  - `brand`: `{ label: site.name, href: '/' }`
  - `storagePrefix`: `'kaavehdev-reader'`
  - **First-visit theme inheritance**: reads `localStorage.getItem('theme')` (set by `kaavehdev.ir`'s existing `ThemeToggle.astro`) or falls back to `prefers-color-scheme: light` → maps `dark` → `'gray'`, `light` → `'white'`. Passes that as `defaultTheme` (so once the reader picks Cream/Black/etc., `ketab-reader`'s saved setting always wins).
  - **URL sync**:
    - On load, reads `?ch=<chapterId>&p=<page>` (and optional `#anchor`) from `window.location` and passes `initialLocation` to `mountReader()`.
    - In `onLocationChange`, calls `history.replaceState(null, '', nextUrl)` with `?ch=<chapterId>&p=<pageInChapter>` (preserving no clutter and zero extra history entries on page turns).
  - Clean pre-hydration background color matching the resolved `defaultTheme` via an inline tiny `<script is:inline>` in `<head>` to prevent any white flash in dark mode.
- Downloads (PDF, mobile PDF, EPUB) remain on `/translations/` (keeps the reader chrome uncluttered and identical to Taaghche's distraction-free bar).

### 3. Legacy Quarto URL redirect stubs

- In `scripts/fetch-book.mjs` (or a small helper run at build time / Astro dynamic route), read `.astro/book-redirects/<slug>.json` and emit tiny static HTML redirect stubs into `public/translations/<slug>/<legacyPath>` (and extensionless sibling only if needed — check Cloudflare Workers `assets` pretty-URL handling via `npx wrangler dev`!).
  - Example: `public/translations/no-nonsense-zen/fa/1-14.html` redirects to `/translations/no-nonsense-zen/?ch=<chapterId>`.
  - Each stub contains `<meta http-equiv="refresh" content="0; url=...">`, `<link rel="canonical" href="...">`, and a JS `location.replace(...)` preserving any existing `#hash`.
  - Keep stubs tiny (~300 bytes each; ~450 files total ≈ < 150 KB).
- Verify in `npx wrangler dev` that BOTH `/translations/no-nonsense-zen/fa/1-14` AND `/translations/no-nonsense-zen/fa/1-14.html` redirect cleanly without 404.

### 4. Docs & cleanup

- Update `CLAUDE.md` ("Publishing a book" section) with one concise paragraph noting that `scripts/fetch-book.mjs` converts each Quarto tarball into `public/books/<slug>/` for `ketab-reader`, while the book repo contract remains unchanged.
- Confirm `src/pages/translations.astro` cards still link cleanly to `/translations/<slug>/` ("Read →") and all release downloads (PDF / PDF phone / EPUB / Source on GitHub).
- Mark specs 022 & 023 `✅ Done` in `specs/README.md` once acceptance criteria pass.

## Build order

1. Add `ketab-reader` (`github:Kaaveh/ketab-reader#v0.1.0`) and `@fontsource-variable/vazirmatn` (if not already provided by books' `fonts/`) to `package.json`; run `npm install`.
2. Create `src/pages/translations/[slug]/index.astro` mounting `ketab-reader` full-screen with inline anti-flash theme script, `defaultTheme` inheritance, `backUrl`, `brand`, and `?ch=&p=` URL sync.
3. Add legacy Quarto redirect stub generation from `.astro/book-redirects/<slug>.json` (verify both `.html` and extensionless URLs under `npx wrangler dev`).
4. Update `CLAUDE.md` note and run `npm run build` + `npm run test:scripts`.
5. Visually verify desktop (`1280×800`) and mobile (`390×844`) across dark/light/cream/gray themes, TOC/Bookmarks/Search/Highlights/Notes, and footnotes (`linji-lu` `#n2-2`) using `npx wrangler dev`.

## Acceptance criteria

- [x] `npm run build` and `npm run test:scripts` succeed with zero errors or new TypeScript warnings.
- [ ] All 5 books load cleanly at `/translations/<slug>/` using `ketab-reader` with zero console errors and zero Quarto `site_libs/` in `dist/` (HTTP 200, `book.json` 200, zero `site_libs/` verified; live browser console not yet run).
- [ ] First visit inherits `kaavehdev.ir`'s theme (`dark` → `gray`, `light` → `white`) with no white flash; subsequent visits remember the user's chosen reader theme (wired pre-paint + `defaultTheme`; live browser not yet run).
- [x] Back button returns to `/translations/`; PDF, mobile PDF, and EPUB download links on `/translations/` still work (`backUrl: '/translations/'` wired; `src/pages/translations.astro` unchanged).
- [ ] URL query `?ch=&p=` updates via `history.replaceState` on navigation and restores exact chapter/page on reload/share (wired via `initialLocation` + `onLocationChange`; live browser not yet run).
- [x] Legacy URLs (including `/translations/no-nonsense-zen/fa/1-14` and `/translations/record-of-linji/fa/01-discourses/01.html`) redirect cleanly under `npx wrangler dev`.
- [x] Main resume bundle (`/`) gains zero extra CSS/JS/font weight from `ketab-reader`.
- [ ] Mobile (`390×844`) and desktop (`1280×800`) layouts, footnotes, search, bookmarks, and highlights/notes verified live.
- [ ] Lighthouse mobile score remains ≥ 90 on `/` and `/translations/`.

## Implementation notes

- **Package version**: Installed `github:Kaaveh/ketab-reader#v0.1.1` (instead of `v0.1.0`), which includes `"prepare": "npm run build"` for git installs and `a[data-kr-chapter]` click handling. Verified `node_modules/ketab-reader/dist/ketab-reader.js` and `dist/ketab-reader.css` exist after `npm install`.
- **Persian reading font**: The 5 books bundle static `Vazirmatn-Regular.ttf`/`Vazirmatn-Bold.ttf` (120 KB each, 240 KB per book). Added `@fontsource-variable/vazirmatn` (`^6.0.2`) and emitted its woff2 variable font subsets exclusively on `src/pages/translations/[slug]/index.astro` under `font-family: 'Vazirmatn'` via inline `set:html` so it matches `ketab-reader`'s inline `--kr-font-family: 'Vazirmatn', system-ui, sans-serif` without adding any CSS/JS/font weight to `/`.
- **Anti-flash theme script**: Checks `kaavehdev-reader:settings` first (so returning users on `cream`/`black`/`gray`/`white` never flash), then falls back to `localStorage.getItem('theme')` (`light` → `white`, `dark` → `gray`) and `prefers-color-scheme: light`.
- **Legacy redirect stubs**: Added `writeLegacyRedirects()` in `scripts/convert-quarto.mjs`, invoked by `scripts/fetch-book.mjs` on both fresh download and `304` cache hits (clearing stale `site_libs/` first). Emits 466 tiny HTML stubs into `public/translations/<slug>/` (465 `fa/*.html` + `fa/06-reference-matter/index.html` in `record-of-linji`; total `dist/translations/` 1.9 MB including the 5 reader HTML shells).
- **Verified checks**: `npm run test:scripts` (6/6 pass), `npm run build` (0 errors, 0 warnings, 8 pages built, 5/5 books current), zero `site_libs/` in `dist/` or `public/`, zero `ketab-reader`/`vazirmatn` hits in `dist/index.html` and its referenced `/_astro/` assets, and `npx wrangler dev` verified HTTP 200 on all 5 reader pages and `book.json` manifests plus redirects on both `.html` (`307` → extensionless) and extensionless (`200` with `<meta http-equiv="refresh">` + `location.replace` preserving hash) legacy URLs.
- **Not run in this headless session**: Interactive browser QA across desktop/mobile viewports, themes, footnotes (`#n2-2`), search/bookmarks/highlights/notes, and Lighthouse mobile score checks on `/` and `/translations/`.
