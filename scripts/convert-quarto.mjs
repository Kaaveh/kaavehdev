// Converts an unpacked Quarto HTML book bundle into a ketab-reader manifest
// directory (`book.json`, `chapters/<id>.html`, `search.json`, static assets)
// and writes legacy Quarto `fa/...` routes to `.astro/book-redirects/<slug>.json`
// for redirect stub generation (spec 022).
//
// Zero external dependencies: uses a small stack-based HTML tag scanner to handle
// nested `nav#quarto-sidebar` groups, `<main>` extraction, chrome stripping,
// and attribute rewriting without fragile regexes.
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta',
  'param', 'source', 'track', 'wbr',
]);

const SKIP_DIRS = new Set(['site_libs']);
const SKIP_EXTS = new Set(['.html', '.pdf', '.epub']);
const EXTERNAL_URL_RE = /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i;

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

export function decodeEntities(str) {
  return str.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity) => {
    if (entity[0] === '#') {
      const code =
        entity[1] === 'x' || entity[1] === 'X'
          ? parseInt(entity.slice(2), 16)
          : parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match;
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? match;
  });
}

function escapeAttr(str) {
  return str.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
}

function decodeAnchor(raw) {
  if (!raw || !raw.includes('%')) return raw;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function slugFromPath(bookPath) {
  const slug = bookPath.replace(/^\/+|\/+$/g, '').split('/').pop();
  if (!slug) throw new Error(`convert-quarto: cannot derive slug from "${bookPath}"`);
  return slug;
}

/** Normalize a relative book path to POSIX form without leading `./` or query/hash. */
export function normalizeRelPath(raw) {
  const clean = raw.split('#')[0].split('?')[0].replace(/\\/g, '/');
  const norm = path.posix.normalize(clean);
  if (norm === '.' || norm === '' || norm === '/') return 'index.html';
  return norm.replace(/^\.\//, '');
}

export function hrefToChapterId(relPath) {
  const norm = normalizeRelPath(relPath).replace(/\.html?$/i, '');
  const id = norm
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
  return id || 'index';
}

function stripTags(html) {
  return decodeEntities(
    html
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim();
}

function parseAttrs(attrString) {
  const attrs = [];
  const re = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = re.exec(attrString))) {
    const name = m[1];
    const hasValue = m[2] !== undefined || m[3] !== undefined || m[4] !== undefined;
    // Decode once here so attribute manipulation never double-escapes; serializeStartTag escapes once.
    const value = hasValue ? decodeEntities(m[2] ?? m[3] ?? m[4] ?? '') : undefined;
    attrs.push({ name, lower: name.toLowerCase(), value });
  }
  return attrs;
}

function getAttr(attrs, name) {
  const found = attrs.find((a) => a.lower === name);
  return found?.value;
}

function hasClass(attrs, className) {
  const cls = getAttr(attrs, 'class');
  return cls ? cls.split(/\s+/).includes(className) : false;
}

function serializeStartTag(tagName, attrs, selfClosing) {
  const parts = attrs.map((a) =>
    a.value === undefined ? a.name : `${a.name}="${escapeAttr(a.value)}"`
  );
  const body = parts.length ? `${tagName} ${parts.join(' ')}` : tagName;
  return selfClosing ? `<${body} />` : `<${body}>`;
}

/**
 * Scan HTML into tag/text/comment tokens. Handles quoted `>` and comments.
 */
function tokenize(html) {
  const tokens = [];
  let i = 0;
  const len = html.length;

  while (i < len) {
    const lt = html.indexOf('<', i);
    if (lt === -1) {
      tokens.push({ type: 'text', raw: html.slice(i) });
      break;
    }
    if (lt > i) {
      tokens.push({ type: 'text', raw: html.slice(i, lt) });
    }
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      const stop = end === -1 ? len : end + 3;
      tokens.push({ type: 'comment', raw: html.slice(lt, stop) });
      i = stop;
      continue;
    }
    // Find closing `>` respecting quotes.
    let j = lt + 1;
    let quote = '';
    while (j < len) {
      const ch = html[j];
      if (quote) {
        if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        break;
      }
      j++;
    }
    if (j >= len) {
      tokens.push({ type: 'text', raw: html.slice(lt) });
      break;
    }
    const raw = html.slice(lt, j + 1);
    const inner = html.slice(lt + 1, j);
    if (inner.startsWith('/')) {
      const tag = inner.slice(1).trim().toLowerCase();
      tokens.push({ type: 'close', tag, raw });
    } else if (inner.startsWith('!') || inner.startsWith('?')) {
      tokens.push({ type: 'other', raw });
    } else {
      const m = /^([a-zA-Z][a-zA-Z0-9:-]*)([\s\S]*?)(\/?)$/.exec(inner);
      if (!m) {
        tokens.push({ type: 'text', raw });
      } else {
        const tag = m[1].toLowerCase();
        const selfClosing = m[3] === '/' || VOID_TAGS.has(tag);
        const attrs = parseAttrs(m[2]);
        tokens.push({ type: 'open', tag, tagName: m[1], attrs, selfClosing, raw });
        if (!selfClosing && (tag === 'script' || tag === 'style')) {
          // HTML5 raw-text elements: scan straight to matching close tag so `<` in JS/CSS isn't tokenized.
          const rest = html.slice(j + 1);
          const closeRe = new RegExp(`<\\/${tag}(?=[\\s/>])`, 'i');
          const cm = closeRe.exec(rest);
          if (cm) {
            if (cm.index > 0) tokens.push({ type: 'text', raw: rest.slice(0, cm.index) });
            i = j + 1 + cm.index;
            continue;
          }
          if (rest) tokens.push({ type: 'text', raw: rest });
          break;
        }
      }
    }
    i = j + 1;
  }
  return tokens;
}

/** Find matching close token index for an open token at `openIdx` (returns -1 if unclosed). */
function findMatchingClose(tokens, openIdx) {
  const tag = tokens[openIdx].tag;
  let depth = 0;
  for (let i = openIdx; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type === 'open' && t.tag === tag && !t.selfClosing) depth++;
    else if (t.type === 'close' && t.tag === tag) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** Return inner tokens/raw HTML of the first element matching `predicate(token)`. */
function extractElementInner(html, predicate) {
  const tokens = tokenize(html);
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type === 'open' && !t.selfClosing && predicate(t)) {
      const closeIdx = findMatchingClose(tokens, i);
      if (closeIdx === -1) return null;
      return tokens
        .slice(i + 1, closeIdx)
        .map((tok) => tok.raw)
        .join('');
    }
  }
  return null;
}

function parseSidebarUl(tokens, ulOpenIdx, ulCloseIdx) {
  const items = [];
  let i = ulOpenIdx + 1;
  while (i < ulCloseIdx) {
    const t = tokens[i];
    if (t.type === 'open' && t.tag === 'li' && hasClass(t.attrs, 'sidebar-item')) {
      const liClose = findMatchingClose(tokens, i);
      if (liClose === -1 || liClose > ulCloseIdx) break;

      let title = '';
      let href = '';
      let children = [];

      // Walk direct structure inside this <li>, skipping nested <ul> subtrees for title/href.
      let j = i + 1;
      while (j < liClose) {
        const sub = tokens[j];
        if (sub.type === 'open' && sub.tag === 'ul') {
          const nestedClose = findMatchingClose(tokens, j);
          if (nestedClose !== -1 && nestedClose < liClose) {
            children = children.concat(parseSidebarUl(tokens, j, nestedClose));
            j = nestedClose + 1;
            continue;
          }
        }
        if (sub.type === 'open' && sub.tag === 'a' && !hasClass(sub.attrs, 'sidebar-item-toggle')) {
          const aClose = findMatchingClose(tokens, j);
          if (aClose !== -1 && aClose < liClose) {
            const rawHref = getAttr(sub.attrs, 'href');
            const label = stripTags(
              tokens
                .slice(j + 1, aClose)
                .map((x) => x.raw)
                .join('')
            );
            if (!title && label) title = label;
            if (!href && rawHref && /\.html?(?:$|[?#])/i.test(rawHref) && !EXTERNAL_URL_RE.test(rawHref)) {
              href = rawHref;
            }
            j = aClose + 1;
            continue;
          }
        }
        j++;
      }

      if (title || href || children.length) {
        items.push({ title, href: href || undefined, children });
      }
      i = liClose + 1;
      continue;
    }
    i++;
  }
  return items;
}

/**
 * Parse `nav#quarto-sidebar` into a nested array of `{ title, href?, children }`.
 */
export function parseSidebar(indexHtml) {
  const navInner = extractElementInner(
    indexHtml,
    (t) => t.tag === 'nav' && getAttr(t.attrs, 'id') === 'quarto-sidebar'
  );
  if (!navInner) throw new Error('convert-quarto: missing nav#quarto-sidebar in index.html');

  const tokens = tokenize(navInner);
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type === 'open' && t.tag === 'ul' && hasClass(t.attrs, 'mt-1')) {
      const closeIdx = findMatchingClose(tokens, i);
      if (closeIdx !== -1) return parseSidebarUl(tokens, i, closeIdx);
    }
  }
  // Fallback: first <ul> inside .sidebar-menu-container or nav.
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type === 'open' && t.tag === 'ul' && !hasClass(t.attrs, 'dropdown-menu')) {
      const closeIdx = findMatchingClose(tokens, i);
      if (closeIdx !== -1) return parseSidebarUl(tokens, i, closeIdx);
    }
  }
  throw new Error('convert-quarto: no TOC <ul> found inside nav#quarto-sidebar');
}

function buildManifestEntries(rawItems, legacyPathToId, idToLegacyPath, seenChapterIds) {
  const chapters = [];
  const toc = [];

  function registerHref(rawHref, title) {
    const relPath = normalizeRelPath(rawHref);
    if (!legacyPathToId.has(relPath)) {
      const id = hrefToChapterId(relPath);
      const existing = idToLegacyPath.get(id);
      if (existing && existing !== relPath) {
        throw new Error(
          `convert-quarto: chapterId collision "${id}" for "${existing}" and "${relPath}"`
        );
      }
      legacyPathToId.set(relPath, id);
      idToLegacyPath.set(id, relPath);
    }
    const id = legacyPathToId.get(relPath);
    if (!seenChapterIds.has(id)) {
      seenChapterIds.add(id);
      chapters.push({ id, title: title || id, relPath, src: `chapters/${id}.html` });
    }
    return id;
  }

  function convertNodes(nodes) {
    const result = [];
    for (const node of nodes) {
      let chapterId;
      if (node.href) {
        chapterId = registerHref(node.href, node.title);
      }
      const children = node.children.length ? convertNodes(node.children) : [];
      if (!chapterId && children.length) {
        chapterId = children[0].chapterId;
      }
      if (!chapterId) continue;
      const entry = { title: node.title || chapterId, chapterId };
      if (children.length) entry.children = children;
      result.push(entry);
    }
    return result;
  }

  toc.push(...convertNodes(rawItems));
  return { chapters, toc };
}

function resolveRelativeBookPath(origDir, rawUrl) {
  const hashIdx = rawUrl.indexOf('#');
  const hash = hashIdx === -1 ? '' : rawUrl.slice(hashIdx);
  const beforeHash = hashIdx === -1 ? rawUrl : rawUrl.slice(0, hashIdx);
  const qIdx = beforeHash.indexOf('?');
  const query = qIdx === -1 ? '' : beforeHash.slice(qIdx);
  const filePart = qIdx === -1 ? beforeHash : beforeHash.slice(0, qIdx);
  if (!filePart) return null;
  const joined = origDir === '.' ? filePart : `${origDir}/${filePart}`;
  const resolved = path.posix.normalize(joined);
  if (resolved.startsWith('..') || resolved.startsWith('/')) return null;
  return { resolved, query, hash };
}

function sanitizeAttrs(attrs) {
  return attrs
    .filter(
      (a) =>
        !a.lower.startsWith('data-bs-') &&
        !a.lower.startsWith('data-quarto-') &&
        !a.lower.startsWith('quarto-')
    )
    .map((a) => {
      if (a.lower === 'class' && a.value) {
        const cleaned = a.value
          .split(/\s+/)
          .filter((c) => c && !c.startsWith('quarto-') && c !== 'anchored')
          .join(' ');
        return cleaned ? { ...a, value: cleaned } : null;
      }
      return a;
    })
    .filter(Boolean);
}

function rewriteSrcset(value, origDir) {
  return value
    .split(',')
    .map((candidate) => {
      const trimmed = candidate.trim();
      if (!trimmed) return trimmed;
      const spaceIdx = trimmed.search(/\s/);
      const urlPart = spaceIdx === -1 ? trimmed : trimmed.slice(0, spaceIdx);
      const descriptor = spaceIdx === -1 ? '' : trimmed.slice(spaceIdx);
      if (EXTERNAL_URL_RE.test(urlPart) || urlPart.startsWith('/')) return trimmed;
      const res = resolveRelativeBookPath(origDir, urlPart);
      if (!res) return trimmed;
      // ketab-reader resolves relative URLs against chapters/<id>.html.
      return `../${res.resolved}${res.query}${res.hash}${descriptor}`;
    })
    .join(', ');
}

function setOrUpdateAttr(attrs, name, value) {
  const lower = name.toLowerCase();
  const idx = attrs.findIndex((a) => a.lower === lower);
  const next = { name, lower, value };
  if (idx === -1) attrs.push(next);
  else attrs[idx] = next;
}

/**
 * Extract `<main id="quarto-document-content">` (fallback: `<article>`, `<main>`),
 * strip Quarto chrome, rewrite internal chapter links and relative asset paths,
 * and return `{ html, weight }`.
 */
export function extractAndRewriteChapter(fullHtml, origRelPath, legacyPathToId) {
  let inner =
    extractElementInner(
      fullHtml,
      (t) => t.tag === 'main' && getAttr(t.attrs, 'id') === 'quarto-document-content'
    ) ??
    extractElementInner(fullHtml, (t) => t.tag === 'article') ??
    extractElementInner(fullHtml, (t) => t.tag === 'main');

  if (inner === null) {
    throw new Error(`convert-quarto: no <main> or <article> found in "${origRelPath}"`);
  }

  const origDir = path.posix.dirname(origRelPath);
  const tokens = tokenize(inner);

  // If the chapter body already contains an <h1> outside header#title-block-header,
  // drop the entire title-block header to avoid duplicate titles (e.g. index.html).
  let bodyHasH1 = false;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type === 'open' && t.tag === 'header' && getAttr(t.attrs, 'id') === 'title-block-header') {
      const closeIdx = findMatchingClose(tokens, i);
      if (closeIdx !== -1) {
        i = closeIdx;
        continue;
      }
    }
    if (t.type === 'open' && t.tag === 'h1') {
      bodyHasH1 = true;
      break;
    }
  }

  const out = [];
  let unwrappedHeaderDepth = 0;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];

    // Strip <script>, <nav>, and .quarto-page-breadcrumbs / .quarto-title-meta.
    if (
      t.type === 'open' &&
      !t.selfClosing &&
      (t.tag === 'script' ||
        t.tag === 'nav' ||
        hasClass(t.attrs, 'quarto-page-breadcrumbs') ||
        hasClass(t.attrs, 'quarto-title-meta'))
    ) {
      const closeIdx = findMatchingClose(tokens, i);
      if (closeIdx !== -1) {
        i = closeIdx;
        continue;
      }
    }

    // Handle header#title-block-header: drop entirely if body already has <h1>,
    // otherwise unwrap it so breadcrumbs/meta are stripped while chapter <h1> stays.
    if (t.type === 'open' && t.tag === 'header' && getAttr(t.attrs, 'id') === 'title-block-header') {
      const closeIdx = findMatchingClose(tokens, i);
      if (bodyHasH1 && closeIdx !== -1) {
        i = closeIdx;
      } else {
        unwrappedHeaderDepth++;
      }
      continue;
    }
    if (unwrappedHeaderDepth > 0 && t.type === 'open' && t.tag === 'header' && !t.selfClosing) {
      unwrappedHeaderDepth++;
    } else if (unwrappedHeaderDepth > 0 && t.type === 'close' && t.tag === 'header') {
      unwrappedHeaderDepth--;
      if (unwrappedHeaderDepth === 0) continue;
    }

    // Strip Bootstrap anchorjs / collapse buttons inside headings if present.
    if (t.type === 'open' && t.tag === 'a' && hasClass(t.attrs, 'anchorjs-link')) {
      const closeIdx = findMatchingClose(tokens, i);
      if (closeIdx !== -1) {
        i = closeIdx;
        continue;
      }
    }

    if (t.type === 'open') {
      let attrs = sanitizeAttrs(t.attrs);

      if (t.tag === 'a') {
        const href = getAttr(attrs, 'href');
        if (href && !EXTERNAL_URL_RE.test(href) && !href.startsWith('/')) {
          const res = resolveRelativeBookPath(origDir, href);
          if (res) {
            const targetId = legacyPathToId.get(res.resolved);
            if (targetId) {
              const anchor = res.hash ? decodeAnchor(res.hash.slice(1)) : '';
              setOrUpdateAttr(attrs, 'href', `../?ch=${targetId}${res.hash}`);
              setOrUpdateAttr(attrs, 'data-kr-chapter', targetId);
              if (anchor) setOrUpdateAttr(attrs, 'data-kr-anchor', anchor);
            } else {
              // Non-chapter relative file link: prefix ../ for chapters/<id>.html.
              setOrUpdateAttr(attrs, 'href', `../${res.resolved}${res.query}${res.hash}`);
            }
          }
        }
      } else {
        for (const attrName of ['src', 'href']) {
          const val = getAttr(attrs, attrName);
          if (val && !EXTERNAL_URL_RE.test(val) && !val.startsWith('/')) {
            const res = resolveRelativeBookPath(origDir, val);
            if (res) {
              setOrUpdateAttr(attrs, attrName, `../${res.resolved}${res.query}${res.hash}`);
            }
          }
        }
        const srcset = getAttr(attrs, 'srcset');
        if (srcset) {
          setOrUpdateAttr(attrs, 'srcset', rewriteSrcset(srcset, origDir));
        }
      }

      out.push(serializeStartTag(t.tagName, attrs, t.selfClosing));
      continue;
    }

    if (t.type === 'comment') continue;
    out.push(t.raw);
  }

  const html = out.join('').trim();
  const weight = stripTags(html).length;
  return { html, weight };
}

function copyStaticAssets(unpackedDir, outDir, rel = '') {
  const current = rel ? path.join(unpackedDir, rel) : unpackedDir;
  for (const entry of readdirSync(current)) {
    if (entry.startsWith('.')) continue;
    const entryRel = rel ? `${rel}/${entry}` : entry;
    const abs = path.join(unpackedDir, entryRel);
    const st = statSync(abs);
    if (st.isDirectory()) {
      if (SKIP_DIRS.has(entry)) continue;
      copyStaticAssets(unpackedDir, outDir, entryRel);
      continue;
    }
    if (entryRel === 'search.json') continue;
    if (SKIP_EXTS.has(path.extname(entry).toLowerCase())) continue;
    const dest = path.join(outDir, entryRel);
    mkdirSync(path.dirname(dest), { recursive: true });
    cpSync(abs, dest);
  }
}

function normalizeSearchIndex(unpackedDir, legacyPathToId) {
  const srcPath = path.join(unpackedDir, 'search.json');
  if (!existsSync(srcPath)) return [];
  const raw = JSON.parse(readFileSync(srcPath, 'utf8'));
  if (!Array.isArray(raw)) return [];

  const entries = [];
  for (const item of raw) {
    const rawHref = item.href || item.objectID || '';
    if (!rawHref) continue;
    const hashIdx = rawHref.indexOf('#');
    const filePart = hashIdx === -1 ? rawHref : rawHref.slice(0, hashIdx);
    const anchor = hashIdx === -1 ? '' : decodeAnchor(rawHref.slice(hashIdx + 1));
    const relPath = normalizeRelPath(filePart);
    const chapterId = legacyPathToId.get(relPath);
    if (!chapterId) continue;

    const entry = {
      chapterId,
      title: typeof item.title === 'string' ? item.title : '',
      text: typeof item.text === 'string' ? item.text : '',
    };
    if (item.section) entry.section = String(item.section);
    if (anchor) entry.anchor = anchor;
    entries.push(entry);
  }
  return entries;
}

/**
 * Convert an unpacked Quarto HTML directory into a ketab-reader book bundle.
 */
export function convertQuarto({ unpackedDir, outDir, redirectsFile, translation }) {
  const indexPath = path.join(unpackedDir, 'index.html');
  if (!existsSync(indexPath)) {
    throw new Error(`convert-quarto: missing index.html in "${unpackedDir}"`);
  }

  const slug = slugFromPath(translation.path);
  const indexHtml = readFileSync(indexPath, 'utf8');
  const rawToc = parseSidebar(indexHtml);

  const legacyPathToId = new Map();
  const idToLegacyPath = new Map();
  const seenChapterIds = new Set();
  const { chapters: rawChapters, toc } = buildManifestEntries(
    rawToc,
    legacyPathToId,
    idToLegacyPath,
    seenChapterIds
  );

  if (rawChapters.length === 0) {
    throw new Error(`convert-quarto: ${slug} produced 0 chapters`);
  }
  if (!seenChapterIds.has('index')) {
    throw new Error(`convert-quarto: ${slug} is missing an "index" chapter`);
  }

  for (const ch of rawChapters) {
    if (!existsSync(path.join(unpackedDir, ch.relPath))) {
      throw new Error(`convert-quarto: ${slug} sidebar references missing file "${ch.relPath}"`);
    }
  }

  rmSync(outDir, { recursive: true, force: true });
  const chaptersDir = path.join(outDir, 'chapters');
  mkdirSync(chaptersDir, { recursive: true });

  const chapters = [];
  for (const ch of rawChapters) {
    const srcFile = path.join(unpackedDir, ch.relPath);
    const fullHtml = readFileSync(srcFile, 'utf8');
    const { html, weight } = extractAndRewriteChapter(fullHtml, ch.relPath, legacyPathToId);
    writeFileSync(path.join(chaptersDir, `${ch.id}.html`), `${html}\n`);
    chapters.push({
      id: ch.id,
      title: ch.title,
      src: ch.src,
      weight,
    });
  }

  const searchEntries = normalizeSearchIndex(unpackedDir, legacyPathToId);
  writeFileSync(path.join(outDir, 'search.json'), JSON.stringify(searchEntries));

  copyStaticAssets(unpackedDir, outDir);

  const manifest = {
    id: slug,
    title: translation.title,
    subtitle: translation.romanized,
    author: translation.sourceAuthor,
    lang: translation.languageTag,
    dir: 'rtl',
    chapters,
    toc,
    searchIndexUrl: 'search.json',
  };
  writeFileSync(path.join(outDir, 'book.json'), JSON.stringify(manifest, null, 2));

  const legacyRoutes = [];
  for (const [legacyPath, chapterId] of legacyPathToId.entries()) {
    if (legacyPath === 'index.html') continue;
    legacyRoutes.push({ legacyPath, chapterId });
  }
  legacyRoutes.sort((a, b) => a.legacyPath.localeCompare(b.legacyPath));

  if (redirectsFile) {
    mkdirSync(path.dirname(redirectsFile), { recursive: true });
    writeFileSync(redirectsFile, JSON.stringify(legacyRoutes, null, 2));
  }

  return { manifest, searchCount: searchEntries.length, legacyRoutes };
}

/**
 * Emit tiny static HTML redirect stubs from `.astro/book-redirects/<slug>.json`
 * into `outDir` (e.g. `public/translations/<slug>/fa/1-14.html`), replacing any
 * stale Quarto directory so `site_libs/` never ships to `dist/` (spec 023).
 */
export function writeLegacyRedirects({ redirectsFile, outDir, bookPath, siteUrl }) {
  const routes = JSON.parse(readFileSync(redirectsFile, 'utf8'));
  const normalizedBookPath = bookPath.endsWith('/') ? bookPath : `${bookPath}/`;
  if (!normalizedBookPath.startsWith('/') || normalizedBookPath.startsWith('//')) {
    throw new Error(`convert-quarto: refusing unsafe bookPath "${bookPath}"`);
  }
  const baseDir = path.resolve(outDir);
  const rootIndex = path.join(baseDir, 'index.html');

  rmSync(baseDir, { recursive: true, force: true });
  mkdirSync(baseDir, { recursive: true });

  let written = 0;
  for (const { legacyPath, chapterId } of routes) {
    if (
      typeof legacyPath !== 'string' ||
      !legacyPath ||
      typeof chapterId !== 'string' ||
      !chapterId
    ) {
      continue;
    }
    const dest = path.resolve(baseDir, legacyPath);
    if (!dest.startsWith(`${baseDir}${path.sep}`)) {
      throw new Error(`convert-quarto: refusing unsafe legacy redirect path "${legacyPath}"`);
    }
    if (dest === rootIndex) continue;

    const target = `${normalizedBookPath}?ch=${encodeURIComponent(chapterId)}`;
    const canonical = new URL(target, siteUrl).href;
    const jsTarget = JSON.stringify(target).replace(/</g, '\\u003c');
    const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Redirecting…</title>
<link rel="canonical" href="${escapeAttr(canonical)}">
<meta http-equiv="refresh" content="0; url=${escapeAttr(target)}">
<script>location.replace(${jsTarget}+location.hash);</script>
</head>
<body><p>Redirecting to <a href="${escapeAttr(target)}">this chapter</a>.</p></body>
</html>
`;
    mkdirSync(path.dirname(dest), { recursive: true });
    writeFileSync(dest, html);
    written += 1;
  }

  return written;
}
