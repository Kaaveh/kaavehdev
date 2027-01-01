// Fetches the pre-rendered Quarto books listed in src/data/translations.ts,
// unpacks each tarball into a temporary directory, and converts it into a
// ketab-reader bundle under public/books/<slug>/ plus legacy redirect routes
// in .astro/book-redirects/<slug>.json (specs 018, 020, 022).
//
// Why fetch instead of render: Cloudflare Workers Builds has no Quarto or TeX,
// and committing the rendered books would dwarf this repo's history.
//
// Always the *latest* release, never a pinned tag (spec 020): tagging a release
// in a book repo POSTs a Cloudflare deploy hook, which rebuilds this site, which
// runs this script. `releases/latest/download/` resolves an unversioned asset
// name, so no GitHub API call is involved — that API is 60 requests/hour per IP
// and Cloudflare's build runners share IPs.
//
// Run by `npm run build` before `astro build`. Needs Node's built-in fetch and
// the system `tar`; no npm dependency.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { site } from '../src/data/site.ts';
import { releaseAsset, translations } from '../src/data/translations.ts';
import { convertQuarto, slugFromPath, writeLegacyRedirects } from './convert-quarto.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));

for (const translation of translations) {
  const { title, assetBase, path: bookPath } = translation;

  // No published release (or nowhere to serve it): nothing to do, and the card
  // renders as work in progress. Not an error.
  if (!assetBase || !bookPath) {
    console.log(`fetch-book: ${title} — not published yet, skipping`);
    continue;
  }

  const slug = slugFromPath(bookPath);
  const outDir = path.join(root, 'public', 'books', slug);
  const legacyDir = path.join(root, 'public', bookPath);
  const redirectsFile = path.join(root, '.astro', 'book-redirects', `${slug}.json`);
  const manifestFile = path.join(outDir, 'book.json');
  // The stamp lives in .astro/ (gitignored build cache), not in public/, so it
  // never ships to dist/. Losing it only costs one re-download.
  const stamp = path.join(root, '.astro', `book${bookPath.replace(/\/$/, '').replace(/\//g, '-')}`);

  // Freshness signal is the tarball's ETag, asked for in the same request that
  // downloads it: a 304 means the converted copy and redirect map are current,
  // which keeps `npm run dev` / rebuilds from pulling the tarballs again.
  const ready = existsSync(manifestFile) && existsSync(redirectsFile);
  const etag = ready && existsSync(stamp) ? readFileSync(stamp, 'utf8').trim() : '';

  const url = releaseAsset(translation, '-html.tar.gz');
  console.log(`fetch-book: ${etag ? 'checking' : 'downloading'} ${url}`);

  const response = await fetch(url, { headers: etag ? { 'if-none-match': etag } : {} });

  if (response.status === 304) {
    const stubCount = writeLegacyRedirects({
      redirectsFile,
      outDir: legacyDir,
      bookPath,
      siteUrl: site.siteUrl,
    });
    console.log(`fetch-book: ${slug} already current (${stubCount} redirect stubs)`);
    continue;
  }

  // A published book that can't be fetched is a real error — fail the build.
  if (!response.ok) {
    throw new Error(`fetch-book: ${url} → HTTP ${response.status} ${response.statusText}`);
  }

  const scratch = mkdtempSync(path.join(tmpdir(), 'fetch-book-'));
  let result;
  try {
    const tarball = path.join(scratch, 'book.tar.gz');
    const unpackedDir = path.join(scratch, 'unpacked');
    writeFileSync(tarball, Buffer.from(await response.arrayBuffer()));
    mkdirSync(unpackedDir, { recursive: true });
    execFileSync('tar', ['-xzf', tarball, '-C', unpackedDir]);

    if (!existsSync(path.join(unpackedDir, 'index.html'))) {
      throw new Error(`fetch-book: ${url} unpacked without an index.html`);
    }

    result = convertQuarto({ unpackedDir, outDir, redirectsFile, translation });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }

  if (
    !existsSync(manifestFile) ||
    !existsSync(redirectsFile) ||
    !result.manifest.chapters.some((ch) => ch.id === 'index')
  ) {
    throw new Error(`fetch-book: ${slug} conversion produced incomplete output`);
  }

  // Replace any stale raw Quarto output with lightweight redirect stubs so
  // site_libs/ never ships to dist/ while legacy /fa/... links keep working.
  const stubCount = writeLegacyRedirects({
    redirectsFile,
    outDir: legacyDir,
    bookPath,
    siteUrl: site.siteUrl,
  });

  // No ETag from the CDN: leave no stamp rather than a stamp that can't match.
  const fresh = response.headers.get('etag');
  rmSync(stamp, { force: true });
  if (fresh) {
    mkdirSync(path.dirname(stamp), { recursive: true });
    writeFileSync(stamp, `${fresh}\n`);
  }
  console.log(
    `fetch-book: ${slug} updated (${result.manifest.chapters.length} chapters, ${result.searchCount} search entries, ${stubCount} redirect stubs)`
  );
}
