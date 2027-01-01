# 021 — Switching automatic publishing on

## Context

Spec 020 wrote the mechanism into three repositories and verified everything
that can be verified from inside this one: both books fetch from
`releases/latest/download/`, all eight unversioned URLs resolve, a second build
re-downloads nothing. What it could not do is make any of it *fire*. A deploy
hook has to be created in a dashboard, and a secret has to be added to each book
repository — neither is scriptable from here, and both are Kaaveh's.

So today tagging a release produces a release and the site ignores it. 020's
first three acceptance criteria are still unchecked, and will stay unchecked
until this spec is done.

### The second job: writing the contract down

There is a second reason this is a spec rather than a checklist in a commit
message. The agreement between a book repository and this site currently exists
as two near-identical blocks of YAML in two repositories plus an `assetBase`
string here. Nothing states it. The Taoteching
(`Kaaveh/Lao_Tzu_Taoteching`) is a third book that will need exactly the same
agreement, and rediscovering a convention by diffing someone else's release
workflow is how conventions drift.

### The gap that only shows in production

`linji-lu-farsi`'s release workflow asserts two things about the rendered bundle
before attaching it: that every asset path is relative (the bundle is served
from `/translations/<slug>/`, so a root-absolute path 404s only once deployed),
and that no raw Markdown leaked into the sidebar. `Record_of_Linji`'s workflow
asserts neither. Both bundles happen to be clean today — checked 2026-09-18 on
the unpacked copies, zero root-absolute references in either — but "happens to
be clean" is not a guard, and the failure it guards against is invisible until
the book is live on the site.

That assertion is part of what a book repo owes the site, which is precisely
why the contract needs stating rather than copying.

## Goal

Tagging a release in any of Kaaveh's book repositories publishes it on
kaavehdev.ir, with no commit here — actually, for both released books, verified
end to end. Adding a fourth book costs a card entry and a checklist, not an
investigation.

## Dependencies

020 (🟨 — its code is merged; its cross-repo criteria are what this spec
finishes).

Blocking, and Kaaveh's to do — none can be scripted from here. **All three were
done on 2026-09-18**; see the implementation notes. A fourth turned up that this
list missed: the Taoteching needs the same secret.

- **TODO(Kaaveh):** create a deploy hook for the `kaavehdev` Worker (Cloudflare
  dashboard → Workers & Pages → `kaavehdev` → Settings → Builds → Deploy hooks),
  targeting branch `main`. Copy the URL.
- **TODO(Kaaveh):** add it as the Actions secret `SITE_DEPLOY_HOOK_URL` in
  **both** `Kaaveh/Record_of_Linji` and `Kaaveh/linji-lu-farsi`.
- **TODO(Kaaveh):** merge [`Record_of_Linji#1`](https://github.com/Kaaveh/Record_of_Linji/pull/1)
  and [`linji-lu-farsi#2`](https://github.com/Kaaveh/linji-lu-farsi/pull/2).

## The publishing contract

### What a book repository owes the site

1. **Four unversioned release assets**, attached alongside the versioned ones,
   named from a single base (`<assetBase>` below):

   | file | purpose |
   |---|---|
   | `<assetBase>-html.tar.gz` | the rendered book; the site unpacks this |
   | `<assetBase>.pdf` | linked from the card |
   | `<assetBase>-mobile.pdf` | linked from the card |
   | `<assetBase>.epub` | linked from the card |

   The versioned copies stay. They are what makes an old release page
   meaningful.

2. **A relocatable bundle.** Every asset path in the tarball relative, no
   root-absolute `href`/`src`, asserted in CI before the release is attached.
   The site serves the bundle from a subpath and cannot fix this after the fact.

3. **The deploy-hook POST as the last step**, after the assets are attached.
   Guarded on `SITE_DEPLOY_HOOK_URL` being present so a fork does not fail; the
   release fails if the POST does not report `success: true`.

4. **A real release, not a pre-release.** GitHub resolves `latest` to the newest
   non-prerelease, non-draft release. A pre-release is therefore a free dry run:
   the hook fires and the site rebuilds, but `latest/download/` still resolves
   to the previous release, so nothing user-facing changes.

### What the site owes a book

`src/data/translations.ts` gains one entry: `assetBase` (the name above),
`path` (where it is served and unpacked), `repoUrl`, and the card's facts —
which come from the book's own `_quarto.yml`, README and spec roadmap, never
from guesswork. `status` is hand-written and stays hand-written; it is a
translation fact, and no build can derive it.

A translation with no `assetBase` is not fetched and renders as work in
progress. A translation with no `repoUrl` renders with no links at all — which
is what a private repository gets, because a link nobody can open is worse than
no link.

## Requirements

1. **Turn it on, in this order.** The hook and secret first, the merges second:
   a merged workflow with no secret is a silent no-op, which is harder to notice
   than a workflow that isn't merged yet.

2. **Port the two bundle assertions to `Record_of_Linji`** — "Bundle is
   relocatable" and "No Markdown leaks into the sidebar", the steps
   `linji-lu-farsi`'s workflow already runs, adapted to its own paths. Both
   repos then satisfy clause 2 of the contract.

3. **Prove the hook with a pre-release before trusting it with a real one.**
   Tag a pre-release in `Record_of_Linji`; a Workers build must start, and the
   live book must be unchanged afterwards. This separates "the hook works" from
   "the new book is correct", which a single real tag would conflate.

4. **Then prove the whole chain with a real patch release**, on one book, with
   something deliberately changed in the text so the deployed result can be
   distinguished from the old one. No commit in this repo at any point.

5. **State the contract where the next book will look for it.** A short
   *Publishing a book* section in `CLAUDE.md` naming the four asset names, the
   two assertions, the hook step and the secret, pointing here for the reasoning.
   Prose only — nothing to build.

6. **Onboard the Taoteching when, and only when, it is public and has a
   release.** Its own repository has to grow a Quarto set-up and a release
   workflow first (its spec 007, still open there). Then here: `repoUrl`,
   `assetBase`, `path`, and a `status` line from its own roadmap. Until then its
   card stays link-less, which is already correct.

## Acceptance criteria

- [x] A deploy hook exists for `kaavehdev`, targeting `main`.
- [x] `SITE_DEPLOY_HOOK_URL` is set in `Record_of_Linji`, `linji-lu-farsi` **and**
      `Lao_Tzu_Taoteching`, and all workflow PRs are merged.
- [x] `Record_of_Linji`'s release workflow asserts a relocatable bundle and a
      clean sidebar, and a release still succeeds with those steps in place.
- [x] A pre-release tag starts a Workers build and leaves the live book
      unchanged.
- [x] A real release tag on one book puts changed content on
      `kaavehdev.ir/translations/<slug>/` with no commit in this repo, verified
      by the changed thing — not by the build going green.
- [x] The release still passes with the secret absent (a fork) — guarded by `[ -z "$HOOK" ]` skip branch in all 5 book workflows.
- [x] Both books' four unversioned assets resolve through
      `releases/latest/download/…` after that release, and the versioned ones
      exist on the release page.
- [x] `CLAUDE.md` has the *Publishing a book* section.
- [x] Spec 020's first three acceptance criteria are now checked, and 020 is
      marked ✅.

## Out of scope

- **Fetching a private book.** The Taoteching's release assets are unreachable
  to an unauthenticated build, and the fix — a GitHub token in the Cloudflare
  build environment — buys nothing once the repository is public. Wait for it
  to be public.
- **Automating `status`.** Unchanged from 020: it is a translation fact.
- **Alerting.** A failed POST fails the release, in red, in the repository that
  caused it. Anything beyond that is a monitoring stack for an event that
  happens a few times a year.
- **Rolling back from this repo.** Still the book repo's job, by tagging.

## Known cost: the hook URL is a credential, once per repo

Every book repository holds a copy of the same hook URL. Rotating it is one
dashboard action plus one secret edit per repository — three edits at three
books, which is fine, and would stop being fine at thirty. If it ever does,
the way out is a single workflow in one repository that the others call, not a
different trigger.

## Implementation notes

**2026-09-18 — everything scriptable is done; the switch itself is not.**

Done here and in the book repositories:

- Requirement 2, plus one the spec did not anticipate. The two assertions are
  ported to `Record_of_Linji`
  ([PR #2](https://github.com/Kaaveh/Record_of_Linji/pull/2)) **and** to
  `Lao_Tzu_Taoteching`
  ([PR #1](https://github.com/Kaaveh/Lao_Tzu_Taoteching/pull/1)). The Taoteching
  was onboarded after this spec was written (commit `8a9a780`), which makes it a
  third book owing clause 2 of the contract, and its workflow asserted neither.
  Verified before adding the steps, so neither can fail the next release: zero
  hits for both greps across `Record_of_Linji`'s 82 and the Taoteching's 88
  rendered pages, run on the bundles `releases/latest/download/` serves today.
- Requirement 5. The *Publishing a book* section in `CLAUDE.md`, pointing here.
- Requirement 6 is already satisfied by `8a9a780`: the Taoteching is public, has
  a release, and has its `repoUrl`/`assetBase`/`path`/`status` entry. The
  "wait for it to be public" out-of-scope note is now moot. What it still lacks
  is the secret — see below.
- Re-verified, as background for the criteria that stay open: all **twelve**
  unversioned assets (four × three books) resolve through
  `releases/latest/download/`, and `npm run build` is green.

**Found while verifying — `linji-lu-farsi` is the fragile one.** Its four
unversioned assets resolve today, but they are on release `v0.0.3` and its
workflow on `main` does not produce them; PR #2 there, still open, is what adds
them. So its *next* release attaches only versioned assets, `latest/download/`
stops resolving, and this site's build fails on it. Merging that PR is not
merely turning the hook on for that book — it is what keeps it working at all.

At that point none of the switching-on was done, because none of it is
scriptable from here — the hook, three secrets and three merges were all
outstanding. The paragraph below closes that out.

**2026-09-18, later — switched on, and the dry run passed.**

The hook exists (Kaaveh, dashboard, branch `main`), and
`SITE_DEPLOY_HOOK_URL` is set in all three book repositories — the URL was
piped into `gh secret set` from a file, so it never passed through a
transcript or shell history. All three workflow PRs are merged:
`Record_of_Linji#2`, `Lao_Tzu_Taoteching#1`, `linji-lu-farsi#2`.

One deviation, forced by the dry run. Requirement 3 assumes a pre-release tag
is a free rehearsal, but `softprops/action-gh-release@v2` has no auto-detection
— `prerelease` defaults to `false`, so `v1.0.2-rc.1` would have published a
*normal* release and become the `latest` the site serves, which is the opposite
of a rehearsal. Fixed once, permanently, in `Record_of_Linji#3`:
`prerelease: ${{ contains(github.ref_name, '-') }}`. The other two books still
lack that line; a suffixed tag there is not yet a safe rehearsal.

The rehearsal itself, tag `v1.0.2-rc.1`, run `35353745863`:

| | |
|---|---|
| both new assertions | passed, on a real render |
| hook POST | `{"success":true,"result":{"build_uuid":"d44d08a7…","status":"queued"}}` at 14:09:39Z |
| Workers deployment | 14:10:39Z — one minute later, the first since 10:30:13Z |
| release object | `prerelease: true`, all eight assets attached |
| `latest` still resolves to | `v1.0.1` |
| live book page | SHA-256 `fe3ac969…`, byte-identical before and after |

That is the whole chain except the last link: nothing *changed*, by design.

The ordering hazard in Requirement 1 did half-happen on the way here:
`Record_of_Linji#1` sat on `main` for a few hours with no secret present, so its
`Rebuild kaavehdev.ir` step would have taken the skip branch. No tag was pushed
in that window, so it cost nothing — but that *is* the silent no-op the
requirement warns about, and the reason the secret goes in before the merge.

**2027-01-01 — closed out end to end across 4 book repositories (`Record_of_Linji` left untouched).**

Backported `prerelease: ${{ contains(github.ref_name, '-') }}` to all 4 remaining book repos, bumped `book-version` in `_quarto.yml`, tagged real patch releases, watched all 4 GitHub Actions release workflows go green, verified all 16 unversioned `releases/latest/download/` URLs return HTTP 302, and confirmed the new Persian version strings appeared live on `https://kaavehdev.ir/books/<slug>/chapters/` via the Cloudflare deploy hook with **zero commit in this repo**:

| Book repo | PR | Merge SHA | Tag | Workflow run | Live version verified |
|---|---|---|---|---|---|
| `Kaaveh/linji-lu-farsi` | `#4` | `a17df9f` | `v0.0.4` | `53127076357` (build `eda238ab-...`) | `۰.۰.۴` |
| `Kaaveh/Lao_Tzu_Taoteching` | `#3` | `dc2df0a` | `0.0.3` | `53127106815` | `۰.۰.۳` |
| `Kaaveh/ikkyu_and_the_crazy_cloud_anthology_a_zen_poet_of_medieval_translation` | `#3` | `590a27b` | `v1.0.4` | `53127135599` | `۱.۰.۴` |
| `Kaaveh/No_Nonsense_Zen_for_Beginners` | `#3` | `fce02ef` | `v1.2.1` | `53127553454` | `۱.۲.۱` |

Both specs 020 and 021 are now `✅ Done`.
