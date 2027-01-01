# 022 — Build-time Quarto HTML → `ketab-reader` manifest adapter

## Context

Today `scripts/fetch-book.mjs` downloads each published book's latest Quarto HTML tarball (`<assetBase>-html.tar.gz`) and unpacks the entire Quarto site — including Bootstrap, `site_libs/`, sidebar markup duplicated across 70–154 HTML files per book, and Quarto scripts — straight into `public/translations/<slug>/`.

We are replacing Quarto's reader UI with the standalone open-source [`ketab-reader`](https://github.com/Kaaveh/ketab-reader) library **without changing any of the 5 book repositories**. Each book repo keeps releasing the exact same `-html.tar.gz`, `.pdf`, `-mobile.pdf`, and `.epub` assets via GitHub Releases + Cloudflare deploy hook (specs 020–021).

Observations verified against the unpacked books in `public/translations/` (2027-01-01):
- Every book has `nav#quarto-sidebar` with `<ul class="list-unstyled mt-1">` containing `.sidebar-item` leaves and `.sidebar-item-section` collapsible groups with nested `<ul class="sidebar-section">`.
- Every chapter page has `<main id="quarto-document-content">` containing the prose.
- Every book ships `search.json` with `{ objectID, href, title, section, text, crumbs }[]`.
- Books use **two** styles of footnote/endnote links — `linji-lu` uses custom `<a href="#n2-2"><sup>۲</sup></a>` anchors, while Pandoc/Quarto books may use `a.footnote-ref` / `section.footnotes`.
- Legacy chapter URLs live under `fa/...` (e.g. `fa/1-14.html` or `fa/01-discourses/01.html`), and Cloudflare Workers may serve them without `.html`.
- Book counts observed: `record-of-linji` (82 HTML files), `linji-lu` (76), `lao-tzu-taoteching` (88), `ikkyu-crazy-cloud` (154), `no-nonsense-zen` (71).

## Goal

Convert each unpacked Quarto book bundle into a clean, compact `ketab-reader` manifest (`book.json` + chapter HTML fragments + `search.json` + assets) in `public/books/<slug>/`, record legacy Quarto `fa/...` paths for redirect stub generation (spec 023), and stop copying raw Quarto `site_libs/` into `public/translations/<slug>/`.

## Dependencies

- `ketab-reader` `v0.1.0` manifest contract (`ketab-reader/specs/001-core-paginated-engine.md` and `003-toc-bookmarks-search.md`).
- Specs 018, 020 (existing `scripts/fetch-book.mjs` ETag caching and `src/data/translations.ts`).

## Requirements

### 1. New adapter script: `scripts/convert-quarto.mjs`

Pure Node.js ESM script (zero new heavy npm dependencies; uses a minimal HTML parser or `node-html-parser` only if needed — prefer a tiny zero-dep tokenizer/DOM helper or evaluate `node-html-parser` strictly if regex proves fragile on nested `nav#quarto-sidebar` groups; keep the smallest reliable solution).

Input: `{ unpackedDir, outDir, translation }` where:
- `unpackedDir` is the temporary directory where `tar -xzf` extracted `<assetBase>-html.tar.gz`.
- `outDir` is `public/books/<slug>/` (derived from `translation.path`, e.g. `/translations/record-of-linji/` → `record-of-linji`).

Output written to `public/books/<slug>/`:
1. **`book.json`** matching `ketab-reader`'s `BookManifest`:
   ```json
   {
     "id": "<slug>",
     "title": "<translation.title>",
     "subtitle": "<translation.romanized>",
     "author": "<translation.sourceAuthor>",
     "lang": "<translation.languageTag>",
     "dir": "rtl",
     "chapters": [
       { "id": "index", "title": "دربارهٔ این برگردان", "src": "chapters/index.html", "weight": 4210 }
     ],
     "toc": [
       { "title": "...", "chapterId": "...", "children": [...] }
     ],
     "searchIndexUrl": "search.json"
   }
   ```
   - `chapterId` derivation: normalize relative href (strip leading `./`, trailing `.html`, replace `/` with `--` or preserve safe slug e.g. `fa/01-discourses/01.html` → `fa/01-discourses/01` sanitized consistently, e.g. `fa-01-discourses-01` or preserving readability with URL-safe chars only `[a-zA-Z0-9_-]+`). Keep a deterministic `legacyPath → chapterId` map.
   - `weight`: plain-text character length of the extracted chapter (so global page counts in `ketab-reader` reflect real chapter lengths accurately!).
2. **`chapters/<id>.html`**:
   - Extracted inner HTML of `<main id="quarto-document-content">` (fallback: `<article>` or `<main>`).
   - Strip Quarto chrome (`header#title-block-header` duplicate title if redundant, `.quarto-page-breadcrumbs`, `<nav>`, `<script>`, inline `quarto-` attributes, and Bootstrap collapse widgets).
   - Preserve headings, paragraphs, blockquotes, poems/verse blocks, tables, images, `<figure>`, `section.footnotes`, and custom `<a href="#nX-Y"><sup>…</sup></a>` / `<p id="nX-Y">` footnote anchors intact!
   - Rewrite internal chapter links (`./fa/...html#anchor` or `../...html#anchor`) to `data-kr-chapter="<targetChapterId>"` + `data-kr-anchor="<anchor>"` (with safe fallback `href="../?ch=<targetChapterId>#<anchor>"`) so in-book cross-references work natively inside `ketab-reader`.
   - Rewrite relative asset `src`/`href` pointing into `assets/`, `fonts/`, or images so they resolve cleanly against `public/books/<slug>/` (`assets/...`, `fonts/...`).
   - Strip any root-absolute links inside chapter content only if malformed; preserve external `https://` links untouched (with `target="_blank" rel="noopener noreferrer"` if desired).
3. **`search.json`**:
   - Copy/transform Quarto's `search.json` into `ketab-reader`'s format, mapping each entry's `href` (without `#hash`) to `chapterId` + optional `anchor`.
4. **Static assets**:
   - Copy `assets/` and `fonts/` (if present in `unpackedDir`) into `public/books/<slug>/`.
   - Do **not** copy `site_libs/`, `*.pdf`, `*.epub`, or raw Quarto HTML pages into `public/books/<slug>/` (PDF/EPUB downloads continue coming directly from GitHub Releases via `releaseAsset()` in `src/data/translations.ts`).
5. **`legacy-routes.json`** (written to `.astro/book-redirects/<slug>.json`, **not** `public/`, so it doesn't ship as a public asset):
   - Array of `{ legacyPath: "fa/01-discourses/01.html", chapterId: "..." }` for every non-index HTML chapter found in the Quarto bundle. Consumed by spec 023 to emit lightweight static redirect stubs.

### 2. Update `scripts/fetch-book.mjs` & `.gitignore`

- Unpack `<assetBase>-html.tar.gz` into a temporary scratch dir inside `tmpdir()`.
- Run `convertQuarto({ unpackedDir, outDir: path.join(root, 'public', 'books', slug), redirectsFile, translation })`.
- Keep the existing ETag check (`if-none-match` → `304`), storing the stamp in `.astro/` — also invalidate if `public/books/<slug>/book.json` or `.astro/book-redirects/<slug>.json` is missing!
- Remove writing unpacked Quarto HTML into `public/translations/<slug>/`.
- Update `.gitignore` to ignore `public/books/` (and keep `public/translations/` ignored for safety during transition).
- Fail the build loudly if a book unpacks with 0 chapters, missing `book.json`, or missing `index` chapter.

### 3. Unit tests & verification across all 5 real books

- Add `scripts/convert-quarto.test.mjs` using Node's built-in `node:test` and `node:assert/strict` (zero new test dependency) covering:
  - Nested `nav#quarto-sidebar` → hierarchical `toc[]` and ordered `chapters[]`.
  - `<main id="quarto-document-content">` extraction and `<script>` / Quarto chrome stripping.
  - Footnote preservation for both Pandoc `section.footnotes` and custom `linji-lu` `<a href="#n2-2"><sup>۲</sup></a>`.
  - Internal cross-chapter link rewriting and relative asset path resolution.
  - `search.json` `href` → `chapterId` mapping.
  - `legacy-routes.json` output completeness.
- Add `"test:scripts": "node --test scripts/*.test.mjs"` to `package.json` (leave existing `build` working cleanly).
- Verify converting all 5 real books (`record-of-linji`, `linji-lu`, `lao-tzu-taoteching`, `ikkyu-crazy-cloud`, `no-nonsense-zen`) produces valid `book.json`, non-empty chapter fragments, preserved footnotes, and zero `site_libs/` inside `public/books/`.

## Build order

1. Create `scripts/convert-quarto.mjs` implementing sidebar parsing, chapter extraction/sanitization, link & asset rewriting, `search.json` normalization, and `legacy-routes.json` emission.
2. Add `scripts/convert-quarto.test.mjs` and `"test:scripts"` in `package.json`; run `npm run test:scripts` until green.
3. Update `scripts/fetch-book.mjs` to extract into scratch and invoke `convertQuarto()`, writing into `public/books/<slug>/` and `.astro/book-redirects/<slug>.json`.
4. Update `.gitignore` (`public/books/`) and verify `node --experimental-strip-types --disable-warning=ExperimentalWarning scripts/fetch-book.mjs` across all 5 books.

## Acceptance criteria

- [x] `npm run test:scripts` passes with zero errors.
- [x] Running `scripts/fetch-book.mjs` produces `public/books/<slug>/book.json`, `chapters/*.html`, `search.json`, and assets for all 5 published books.
- [x] Zero Quarto `site_libs/` directories exist anywhere in `public/books/` or `public/translations/`.
- [x] Every book's `book.json` has non-empty `chapters[]` and hierarchical `toc[]`, and chapter `weight` reflects real character lengths.
- [x] `linji-lu`'s custom `#n2-2` footnote links and targets are preserved intact in extracted chapters.
- [x] `.astro/book-redirects/<slug>.json` maps every legacy `fa/**/*.html` chapter path to a valid `chapterId` in `book.json`.
- [x] ETag 304 caching still skips re-downloading unchanged releases on subsequent builds.
- [x] Existing `src/pages/translations.astro` and `releaseAsset()` downloads continue working untouched.

## Implementation notes

- **Static assets under `fa/`**: Three of the five real books store images alongside chapters rather than under top-level `assets/` (`ikkyu-crazy-cloud`: `fa/images/plate_*.png`, `lao-tzu-taoteching`: `fa/media/images/*.jpg` (236 files), `record-of-linji`: `fa/00-front-matter/images/ruth_fuller_sasaki_1955.png`). `copyStaticAssets()` copies all non-`.html`/`.pdf`/`.epub`/dotfile assets outside `site_libs/` and `search.json` preserving their relative paths so zero images break.
- **`../` asset prefix for `ketab-reader` v0.1.1**: `resolveChapterUrls(html, chapterUrl)` resolves relative `src`/`href`/`srcset` against `chapters/<id>.html`, so rewritten relative asset paths are prefixed with `../` (e.g. `../fa/images/...`, `../assets/...`, `../fonts/...`).
- **Search index schema**: `search.json` is emitted directly in `ketab-reader`'s `SearchEntry[]` shape (`{ chapterId, title, section?, text, anchor? }[]`).
- **Title block header handling**: When a chapter already contains an `<h1>` in its body (e.g. `index.html`), the entire `header#title-block-header` is stripped to avoid duplicate titles. When it does not (most `fa/*.html` chapters), breadcrumbs and `.quarto-title-meta` are stripped while the chapter's `<h1>` is preserved (tracking nested `<header>` depth so in-prose `<header>` tags remain balanced).
- **Section headers without `href`**: Four books have non-linked `.sidebar-item-section` headers; those TOC entries inherit `children[0].chapterId` so every TOC node carries a valid `chapterId`. `no-nonsense-zen`'s linked section headers (`fa/part-*.html`) retain their own `chapterId`.
- **Stale Quarto cleanup**: After a successful conversion, `scripts/fetch-book.mjs` removes any leftover `public/translations/<slug>/` directory so old `site_libs/` folders cannot ship into `dist/`.
- **Verification**: `npm run test:scripts` (4/4 pass), `fetch-book.mjs` converted all 5 books (`record-of-linji` 82 ch, `linji-lu` 76 ch, `lao-tzu-taoteching` 88 ch, `ikkyu-crazy-cloud` 154 ch, `no-nonsense-zen` 71 ch) with zero broken assets, zero `site_libs/`, `#n2-2` preserved, and 5/5 ETag `304` hits on re-run. `npm run build` passed with 0 errors and 0 warnings.
