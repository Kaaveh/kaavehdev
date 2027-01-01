# Specs Roadmap — kaavehdev.ir

How to work on this project: see `CLAUDE.md` at the repo root. Shared context for
every spec: [`000-overview.md`](./000-overview.md).

One spec = one implementation session. Update the **Status** column when you start
(`🟨 In progress`) and when you finish (`✅ Done`).

## Status table

| #   | Spec                                                             | Depends on   | Status         |
|-----|------------------------------------------------------------------|--------------|----------------|
| 000 | [Overview & shared context](./000-overview.md)                  | —            | 📖 Reference   |
| 001 | [Project scaffold](./001-project-scaffold.md)                   | —            | ✅ Done        |
| 002 | [Design system](./002-design-system.md)                         | 001          | ✅ Done        |
| 003 | [Content & data layer](./003-content-data.md)                   | 001          | ✅ Done        |
| 004 | [Hero section](./004-hero-section.md)                           | 002, 003     | ✅ Done        |
| 005 | [Experience section](./005-experience-section.md)               | 002, 003     | ✅ Done        |
| 006 | [Skills section](./006-skills-section.md)                       | 002, 003     | ✅ Done        |
| 007 | [Projects showcase](./007-projects-showcase.md)                 | 002, 003     | ✅ Done        |
| 008 | [Writing & talks section](./008-writing-talks-section.md)       | 002, 003     | ✅ Done        |
| 009 | [YouTube — Code With Kaaveh](./009-youtube-code-section.md)     | 002, 003     | ✅ Done        |
| 010 | [Education, certificates & footer](./010-education-certs-footer.md) | 002, 003 | ✅ Done        |
| 011 | [Beyond Code page](./011-beyond-code-page.md)                   | 002, 003     | ✅ Done        |
| 012 | [Podcasts section](./012-podcasts-section.md)                   | 011          | ✅ Done        |
| 013 | [Navigation](./013-navigation.md)                               | 004–012      | ✅ Done        |
| 014 | [SEO & meta](./014-seo-meta.md)                                 | 003          | ✅ Done        |
| 015 | [Polish: a11y & performance](./015-polish-a11y-performance.md)  | 001–014      | ✅ Done        |
| 016 | [Liquid Glass: foundation & chrome](./016-liquid-glass-foundation.md) | 002, 013, 015 | ✅ Done        |
| 017 | [Liquid Glass: content surfaces](./017-liquid-glass-surfaces.md) | 016         | ✅ Done        |
| 018 | [Translations section](./018-translations-section.md)           | 003, 013, 017 | ✅ Done        |
| 019 | [Book: RTL fixes & dark theme](./019-book-rtl-and-dark-theme.md) | 018        | ✅ Done        |
| 020 | [Automatic book publishing](./020-automatic-book-publishing.md)  | 018, 019     | 🟨 In progress |
| 021 | [Switching automatic publishing on](./021-switch-on-automatic-publishing.md) | 020 | 🟨 In progress |
| 022 | [Quarto HTML to ketab-reader adapter](./022-quarto-to-ketab-adapter.md) | 020 | ⬜ Not started |
| 023 | [Integrate ketab-reader & legacy redirects](./023-ketab-reader-integration.md) | 022 | ⬜ Not started |

Recommended order: top to bottom. Specs 004–011 are independent of each other and
can be done in any order once 002 and 003 are ✅. 014 can slot in any time after
003, but its OG image is most useful once the visual identity (002) exists.
Specs 016–017 are the Liquid Glass theme migration and must run in order:
016 (material + chrome) before 017 (content surfaces). 019 is the odd one out:
almost all of it is implemented in the book's own repo, and this repo's share is
a one-line version bump. 020 then removes that bump entirely — it spans
every book repo, and its code is merged. 021 is what switches it on: the deploy
hook and the per-repo secret are Kaaveh's to create, so 020 stays 🟨 until 021
is done, and 021 also writes down the contract a book repo has to satisfy before
a fourth book needs it. 021 is 🟨 for exactly that reason: its code and its prose
are done (see its implementation notes), and it stays open until the hook, three
secrets and three PR merges exist and a real release proves the chain.

## Definition of done (every spec)

- [ ] Every item in the spec's **Acceptance criteria** is checked and true.
- [ ] `npm run build` succeeds with no errors or new warnings.
- [ ] The result was visually checked via `npm run dev` (and
      `npm run build && npx wrangler dev` for anything touching deployment).
- [ ] Both themes (dark + light) and mobile + desktop widths were checked for any
      UI change.
- [ ] No invented content: everything user-facing traces to `src/data/` or the
      spec; `TODO(Kaaveh)` items are resolved with the user or left out visibly.
- [ ] Status table above updated; work committed and pushed.
