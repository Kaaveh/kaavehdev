import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

import {
  convertQuarto,
  extractAndRewriteChapter,
  hrefToChapterId,
  parseSidebar,
  writeLegacyRedirects,
} from './convert-quarto.mjs';

const translation = {
  title: 'کتاب نمونه',
  romanized: 'Ketāb-e Nemuneh',
  sourceAuthor: 'Sample Author',
  languageTag: 'fa',
  path: '/translations/sample-book/',
};

function makeFixture() {
  const root = mkdtempSync(path.join(tmpdir(), 'convert-quarto-test-'));
  const unpackedDir = path.join(root, 'unpacked');
  const outDir = path.join(root, 'out');
  const redirectsFile = path.join(root, 'redirects', 'sample-book.json');

  mkdirSync(path.join(unpackedDir, 'fa', '01-discourses'), { recursive: true });
  mkdirSync(path.join(unpackedDir, 'assets'), { recursive: true });
  mkdirSync(path.join(unpackedDir, 'fonts'), { recursive: true });
  mkdirSync(path.join(unpackedDir, 'fa', 'images'), { recursive: true });
  mkdirSync(path.join(unpackedDir, 'site_libs', 'bootstrap'), { recursive: true });

  writeFileSync(path.join(unpackedDir, 'assets', 'rtl.css'), 'body { direction: rtl; }');
  writeFileSync(path.join(unpackedDir, 'fonts', 'Vazirmatn-Regular.ttf'), 'font');
  writeFileSync(path.join(unpackedDir, 'fa', 'images', 'plate.png'), 'png');
  writeFileSync(path.join(unpackedDir, 'site_libs', 'bootstrap', 'bootstrap.js'), 'noop');
  writeFileSync(path.join(unpackedDir, 'sample.pdf'), 'pdf');
  writeFileSync(path.join(unpackedDir, 'sample.epub'), 'epub');

  const indexHtml = `<!doctype html>
<html><body>
<nav id="quarto-sidebar" class="sidebar">
  <ul class="dropdown-menu"><li><a href="./sample.pdf">PDF</a></li></ul>
  <ul class="list-unstyled mt-1">
    <li class="sidebar-item">
      <div class="sidebar-item-container">
        <a href="./index.html" class="sidebar-item-text sidebar-link active">
          <span class="menu-text">دربارهٔ این برگردان</span>
        </a>
      </div>
    </li>
    <li class="sidebar-item sidebar-item-section">
      <div class="sidebar-item-container">
        <a class="sidebar-item-text sidebar-link collapsed" data-bs-toggle="collapse" data-bs-target="#sec-1">
          <span class="menu-text">دفتر یکم</span>
        </a>
        <a class="sidebar-item-toggle" data-bs-toggle="collapse" data-bs-target="#sec-1" aria-label="بازکردن"></a>
      </div>
      <ul id="sec-1" class="collapse list-unstyled sidebar-section depth1">
        <li class="sidebar-item">
          <div class="sidebar-item-container">
            <a href="./fa/01-discourses/01.html" class="sidebar-item-text sidebar-link">
              <span class="chapter-title">گفتار نخست</span>
            </a>
          </div>
        </li>
        <li class="sidebar-item sidebar-item-section">
          <div class="sidebar-item-container">
            <a href="./fa/part-2.html" class="sidebar-item-text sidebar-link">
              <span class="menu-text">بخش دوم</span>
            </a>
            <a class="sidebar-item-toggle" data-bs-toggle="collapse" data-bs-target="#sec-2"></a>
          </div>
          <ul id="sec-2" class="collapse list-unstyled sidebar-section depth2">
            <li class="sidebar-item">
              <div class="sidebar-item-container">
                <a href="./fa/02.html" class="sidebar-item-text sidebar-link">
                  <span class="chapter-title">فصل ۲</span>
                </a>
              </div>
            </li>
          </ul>
        </li>
      </ul>
    </li>
  </ul>
</nav>
<main class="content" id="quarto-document-content">
  <header id="title-block-header" class="quarto-title-block default">
    <h1 class="title">کتاب نمونه</h1>
  </header>
  <section id="about" class="level1">
    <h1>دربارهٔ این برگردان</h1>
    <p>متن معرفی کتاب با <a href="https://example.com">پیوند بیرونی</a>.</p>
  </section>
  <script>alert('strip me');</script>
</main>
</body></html>`;

  const ch01Html = `<!doctype html><html><body>
<main class="content" id="quarto-document-content">
  <header id="title-block-header" class="quarto-title-block default">
    <nav class="quarto-page-breadcrumbs"><ol><li><a href="../../index.html">خانه</a></li></ol></nav>
    <div class="quarto-title"><h1 class="title">گفتار نخست</h1></div>
    <div class="quarto-title-meta">meta</div>
  </header>
  <p>متن با یادداشت سفارشی<a id="m2-2"></a><a href="#n2-2"><sup>۲</sup></a> و ارجاع <a href="../../fa/02.html#sec-note">به فصل دوم</a>.</p>
  <p><img src="../images/plate.png" srcset="../images/plate.png 1x, ../../assets/plate-2x.png 2x" alt="plate"></p>
  <p>فونت: <a href="../../fonts/Vazirmatn-Regular.ttf">Vazirmatn</a></p>
  <p data-quarto-source-file="01.qmd" data-bs-toggle="tooltip" class="quarto-badge lead">پاراگراف</p>
  <section id="notes">
    <h2>یادداشت‌ها</h2>
    <p><a id="n2-2"></a>۲. توضیح یادداشت دوم. <a href="#m2-2">↩︎</a></p>
  </section>
  <script>console.log('bad');</script>
</main></body></html>`;

  const part2Html = `<!doctype html><html><body>
<main id="quarto-document-content">
  <header id="title-block-header"><h1 class="title">بخش دوم</h1></header>
  <p>مقدمه بخش دوم.</p>
  <header><span>زیرتیتر داخل متن</span></header>
</main></body></html>`;

  const ch02Html = `<!doctype html><html><body>
<article>
  <p>متن پانداک<a href="#fn1" class="footnote-ref" id="fnref1" role="doc-noteref"><sup>1</sup></a></p>
  <section id="footnotes" class="footnotes footnotes-end-of-document" role="doc-endnotes">
    <hr />
    <ol><li id="fn1"><p>پانویس پانداک <a href="#fnref1" class="footnote-back" role="doc-backlink">↩︎</a></p></li></ol>
  </section>
</article></body></html>`;

  writeFileSync(path.join(unpackedDir, 'index.html'), indexHtml);
  writeFileSync(path.join(unpackedDir, 'fa', '01-discourses', '01.html'), ch01Html);
  writeFileSync(path.join(unpackedDir, 'fa', 'part-2.html'), part2Html);
  writeFileSync(path.join(unpackedDir, 'fa', '02.html'), ch02Html);

  writeFileSync(
    path.join(unpackedDir, 'search.json'),
    JSON.stringify([
      {
        objectID: 'index.html#about',
        href: 'index.html#about',
        title: 'کتاب نمونه',
        section: 'دربارهٔ این برگردان',
        text: 'متن معرفی کتاب',
        crumbs: ['دربارهٔ این برگردان'],
      },
      {
        objectID: 'fa/01-discourses/01.html',
        href: 'fa/01-discourses/01.html',
        title: 'گفتار نخست',
        section: '',
        text: 'متن با یادداشت سفارشی',
        crumbs: ['دفتر یکم', 'گفتار نخست'],
      },
      {
        objectID: 'fa/missing.html',
        href: 'fa/missing.html',
        title: 'حذف شود',
        section: '',
        text: 'نباید باشد',
      },
    ])
  );

  return { root, unpackedDir, outDir, redirectsFile };
}

describe('convert-quarto', () => {
  it('parses nested nav#quarto-sidebar into hierarchical toc and ordered chapters', () => {
    const { root, unpackedDir } = makeFixture();
    try {
      const toc = parseSidebar(readFileSync(path.join(unpackedDir, 'index.html'), 'utf8'));
      assert.equal(toc.length, 2);
      assert.equal(toc[0].href, './index.html');
      assert.equal(toc[1].title, 'دفتر یکم');
      assert.equal(toc[1].href, undefined);
      assert.equal(toc[1].children.length, 2);
      assert.equal(toc[1].children[1].href, './fa/part-2.html');
      assert.equal(toc[1].children[1].children[0].href, './fa/02.html');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('derives deterministic URL-safe chapter IDs', () => {
    assert.equal(hrefToChapterId('./index.html'), 'index');
    assert.equal(hrefToChapterId('./fa/01-discourses/01.html'), 'fa-01-discourses-01');
    assert.equal(hrefToChapterId('fa/02.html#n2-2'), 'fa-02');
  });

  it('converts bundle, strips chrome, preserves footnotes, rewrites links & assets', () => {
    const { root, unpackedDir, outDir, redirectsFile } = makeFixture();
    try {
      const result = convertQuarto({ unpackedDir, outDir, redirectsFile, translation });
      const manifest = JSON.parse(readFileSync(path.join(outDir, 'book.json'), 'utf8'));

      assert.equal(manifest.id, 'sample-book');
      assert.equal(manifest.title, 'کتاب نمونه');
      assert.equal(manifest.subtitle, 'Ketāb-e Nemuneh');
      assert.equal(manifest.author, 'Sample Author');
      assert.equal(manifest.lang, 'fa');
      assert.equal(manifest.dir, 'rtl');
      assert.equal(manifest.searchIndexUrl, 'search.json');
      assert.deepEqual(
        manifest.chapters.map((c) => c.id),
        ['index', 'fa-01-discourses-01', 'fa-part-2', 'fa-02']
      );
      for (const ch of manifest.chapters) {
        assert.ok(ch.weight > 0, `expected positive weight for ${ch.id}`);
        assert.ok(existsSync(path.join(outDir, ch.src)));
      }

      // Section without own href falls back to first child chapterId.
      assert.equal(manifest.toc[1].chapterId, 'fa-01-discourses-01');
      assert.equal(manifest.toc[1].children[1].chapterId, 'fa-part-2');
      assert.equal(manifest.toc[1].children[1].children[0].chapterId, 'fa-02');

      // index.html drops duplicate header#title-block-header and <script>.
      const indexFrag = readFileSync(path.join(outDir, 'chapters', 'index.html'), 'utf8');
      assert.equal(indexFrag.includes('alert('), false);
      assert.equal(indexFrag.includes('title-block-header'), false);
      assert.equal((indexFrag.match(/<h1\b/g) || []).length, 1);
      assert.ok(indexFrag.includes('href="https://example.com"'));

      // Custom linji-lu-style footnote, cross-chapter link, ../ asset paths, and attribute stripping.
      const ch01Frag = readFileSync(
        path.join(outDir, 'chapters', 'fa-01-discourses-01.html'),
        'utf8'
      );
      assert.ok(ch01Frag.includes('<a id="m2-2"></a><a href="#n2-2"><sup>۲</sup></a>'));
      assert.ok(ch01Frag.includes('<a id="n2-2"></a>'));
      assert.ok(ch01Frag.includes('<a href="#m2-2">↩︎</a>'));
      assert.ok(ch01Frag.includes('data-kr-chapter="fa-02"'));
      assert.ok(ch01Frag.includes('data-kr-anchor="sec-note"'));
      assert.ok(ch01Frag.includes('href="../?ch=fa-02#sec-note"'));
      assert.ok(ch01Frag.includes('src="../fa/images/plate.png"'));
      assert.ok(ch01Frag.includes('srcset="../fa/images/plate.png 1x, ../assets/plate-2x.png 2x"'));
      assert.ok(ch01Frag.includes('href="../fonts/Vazirmatn-Regular.ttf"'));
      assert.equal(ch01Frag.includes('<script'), false);
      assert.equal(ch01Frag.includes('quarto-page-breadcrumbs'), false);
      assert.equal(ch01Frag.includes('data-quarto-source-file'), false);
      assert.equal(ch01Frag.includes('data-bs-toggle'), false);
      assert.equal(ch01Frag.includes('quarto-badge'), false);
      assert.ok(ch01Frag.includes('class="lead"'));
      assert.ok(ch01Frag.includes('<h1 class="title">گفتار نخست</h1>'));

      // Non-title <header> tags inside prose remain balanced.
      const part2Frag = readFileSync(path.join(outDir, 'chapters', 'fa-part-2.html'), 'utf8');
      assert.ok(part2Frag.includes('<header><span>زیرتیتر داخل متن</span></header>'));

      // Pandoc footnotes preserved via <article> fallback.
      const ch02Frag = readFileSync(path.join(outDir, 'chapters', 'fa-02.html'), 'utf8');
      assert.ok(ch02Frag.includes('class="footnotes footnotes-end-of-document"'));
      assert.ok(ch02Frag.includes('href="#fn1"'));
      assert.ok(ch02Frag.includes('href="#fnref1"'));

      // search.json emitted in ketab-reader SearchEntry[] schema.
      const search = JSON.parse(readFileSync(path.join(outDir, 'search.json'), 'utf8'));
      assert.equal(search.length, 2);
      assert.deepEqual(search[0], {
        chapterId: 'index',
        title: 'کتاب نمونه',
        section: 'دربارهٔ این برگردان',
        text: 'متن معرفی کتاب',
        anchor: 'about',
      });
      assert.deepEqual(search[1], {
        chapterId: 'fa-01-discourses-01',
        title: 'گفتار نخست',
        text: 'متن با یادداشت سفارشی',
      });

      // Static assets copied; site_libs, PDF, EPUB, and raw root HTML excluded.
      assert.ok(existsSync(path.join(outDir, 'assets', 'rtl.css')));
      assert.ok(existsSync(path.join(outDir, 'fonts', 'Vazirmatn-Regular.ttf')));
      assert.ok(existsSync(path.join(outDir, 'fa', 'images', 'plate.png')));
      assert.equal(existsSync(path.join(outDir, 'site_libs')), false);
      assert.equal(existsSync(path.join(outDir, 'sample.pdf')), false);
      assert.equal(existsSync(path.join(outDir, 'sample.epub')), false);
      assert.equal(existsSync(path.join(outDir, 'index.html')), false);

      // legacy-routes.json maps every non-index HTML chapter to a valid chapterId.
      const routes = JSON.parse(readFileSync(redirectsFile, 'utf8'));
      assert.deepEqual(routes, [
        { legacyPath: 'fa/01-discourses/01.html', chapterId: 'fa-01-discourses-01' },
        { legacyPath: 'fa/02.html', chapterId: 'fa-02' },
        { legacyPath: 'fa/part-2.html', chapterId: 'fa-part-2' },
      ]);
      assert.equal(result.searchCount, 2);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('keeps external links untouched and handles malformed chapter without main/article', () => {
    const { html } = extractAndRewriteChapter(
      '<main id="quarto-document-content"><p><a href="https://example.org/a?b=1">x</a></p></main>',
      'fa/01.html',
      new Map()
    );
    assert.ok(html.includes('href="https://example.org/a?b=1"'));
    assert.throws(() => extractAndRewriteChapter('<div>no main</div>', 'fa/bad.html', new Map()));
  });

  it('handles script raw text, srcset entities, single-quoted attrs, encoded anchors, and bad entities', () => {
    const map = new Map([['fa/02.html', 'fa-02']]);
    const input = `<main id="quarto-document-content">
      <script>if (1 < 2) { const s = "<script>nested"; alert(s); }</script>
      <p title='say "hi"'>&#99999999; &#x110000; <a href="../fa/02.html#%D9%88%D8%B6%D8%B9">وضع</a></p>
      <img src="images/a.png?x=1&amp;y=2" srcset="images/a.png?x=1&amp;y=2 1x, https://cdn.example.com/b.png?a=1&amp;b=2 2x">
      <style>p > span { color: red; }</style>
    </main>`;
    const { html } = extractAndRewriteChapter(input, 'fa/01.html', map);

    // <script> with `<` and quoted `<script>` is completely stripped.
    assert.equal(html.includes('<script'), false);
    assert.equal(html.includes('alert(s)'), false);
    assert.ok(html.includes('<style>p > span { color: red; }</style>'));

    // Single-quoted attribute containing `"` serializes cleanly.
    assert.ok(html.includes('title="say &quot;hi&quot;"'));

    // Percent-encoded Persian anchor decoded in data-kr-anchor.
    assert.ok(html.includes('data-kr-chapter="fa-02"'));
    assert.ok(html.includes('data-kr-anchor="وضع"'));

    // srcset entities are not double-escaped.
    assert.ok(
      html.includes(
        'srcset="../fa/images/a.png?x=1&amp;y=2 1x, https://cdn.example.com/b.png?a=1&amp;b=2 2x"'
      )
    );
    assert.ok(html.includes('src="../fa/images/a.png?x=1&amp;y=2"'));
    assert.equal(html.includes('&amp;amp;'), false);

    // Out-of-range numeric entities do not crash decodeEntities.
    assert.ok(html.includes('&#99999999;'));
    assert.ok(html.includes('&#x110000;'));
  });

  it('emits legacy HTML redirect stubs, clears stale site_libs, and rejects unsafe paths', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'legacy-redirects-test-'));
    try {
      const redirectsFile = path.join(root, 'book.json');
      const outDir = path.join(root, 'public', 'translations', 'sample-book');
      mkdirSync(path.join(outDir, 'site_libs'), { recursive: true });
      writeFileSync(path.join(outDir, 'site_libs', 'old.js'), 'noop');

      writeFileSync(
        redirectsFile,
        JSON.stringify([
          { legacyPath: 'fa/01-discourses/01.html', chapterId: 'fa-01-discourses-01' },
          { legacyPath: './index.html', chapterId: 'index' },
          { legacyPath: 'fa/../index.html', chapterId: 'index' },
          { legacyPath: 'fa/bad-id.html', chapterId: '' },
          { legacyPath: 'fa/missing-id.html' },
        ])
      );

      const count = writeLegacyRedirects({
        redirectsFile,
        outDir,
        bookPath: '/translations/sample-book/',
        siteUrl: 'https://kaavehdev.ir',
      });
      assert.equal(count, 1);
      assert.equal(existsSync(path.join(outDir, 'site_libs')), false);
      assert.equal(existsSync(path.join(outDir, 'index.html')), false);
      assert.equal(existsSync(path.join(outDir, 'fa', 'bad-id.html')), false);
      assert.equal(existsSync(path.join(outDir, 'fa', 'missing-id.html')), false);

      const stub = readFileSync(path.join(outDir, 'fa', '01-discourses', '01.html'), 'utf8');
      assert.ok(
        stub.includes(
          '<link rel="canonical" href="https://kaavehdev.ir/translations/sample-book/?ch=fa-01-discourses-01">'
        )
      );
      assert.ok(
        stub.includes(
          '<meta http-equiv="refresh" content="0; url=/translations/sample-book/?ch=fa-01-discourses-01">'
        )
      );
      assert.ok(
        stub.includes(
          'location.replace("/translations/sample-book/?ch=fa-01-discourses-01"+location.hash);'
        )
      );

      assert.throws(() =>
        writeLegacyRedirects({
          redirectsFile,
          outDir,
          bookPath: '//evil.example/book/',
          siteUrl: 'https://kaavehdev.ir',
        })
      );

      writeFileSync(
        redirectsFile,
        JSON.stringify([{ legacyPath: '../escape.html', chapterId: 'bad' }])
      );
      assert.throws(() =>
        writeLegacyRedirects({
          redirectsFile,
          outDir,
          bookPath: '/translations/sample-book/',
          siteUrl: 'https://kaavehdev.ir',
        })
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
