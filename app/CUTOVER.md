# Cutover plan — replacing the live site (prepared, NOT executed)

Status: phase 4 complete on branch `redesign`. The live site
(https://baobabprince.github.io/world-street-rarity/, `main` root:
`index.html` + `assets/` + `data/`, Pages source "Deploy from branch")
is untouched. Cutover is one approved sequence below.

## The one decision for the owner

**Approve the GitHub Actions deployment path** (recommended), which needs
two owner-only actions Muse cannot do: paste one workflow file and flip
the Pages source setting. Fallback if you prefer not to: Muse builds
locally and force-pushes an orphan `gh-pages` branch (manual deploys,
rollback = saved SHA). Committing `dist/` into `main/docs/` is not
recommended: 173 MB / 9,328 generated files would bloat history forever.

Why Actions: generated indexes (171 MB, 9,316 files, gitignored) are built
in CI from `data/` already in the repo; nothing generated enters git;
deploys are reproducible and gated by `npm test`; pushes to `app/**` or
`data/**` redeploy automatically.

## Exact cutover sequence

1. **Tag the old site** (Muse, on approval): tag current `main` as
   `pre-redesign-cutover`. Rollback anchor.
2. **Merge `redesign` → `main`** (Muse push, on approval). This alone
   changes nothing live: root `index.html`/`assets/` are untouched and
   Pages still branch-deploys the old site. Do **not** delete old-site
   files in this merge — they are the instant rollback.
3. **Owner pastes the workflow**: copy `app/deploy/deploy.yml` to
   `.github/workflows/deploy.yml` on `main` (GitHub web UI → Add file).
   Muse's GitHub app lacks the `workflows` permission.
4. **Owner flips Pages source**: Settings → Pages → Source =
   "GitHub Actions". Immediately after, Actions → "Deploy World Street
   Rarity" → Run workflow. (Flipping the source before the first
   successful deploy risks a 404 window; dispatch right away.)
5. **Verify** (Muse + owner): homepage, search (⌘K), a city/country/
   name/concept profile, Atlas, Lab scatter, one story chapter, Method
   coverage table, an old hash link (`#names-sec-cliches` → Names),
   a share stub (`/share/stories/cliches.html`), mobile width, Umami
   receiving events.
6. **Annual data bot fix** (owner paste, can ride along): the Jan 1
   `update-data.yml` bot pushes with `GITHUB_TOKEN`, which does not
   trigger other workflows — without a fix the site would silently serve
   year-old data. Add at the end of `update-data.yml` a job
   `uses: ./.github/workflows/deploy.yml` (the deploy workflow already
   declares `workflow_call:`), or accept a manual dispatch each January.
7. **Cleanup later** (separate approval, after the new site is proven
   for a few weeks): remove old `index.html`/`assets/` from `main`,
   keep the `pre-redesign-cutover` tag.

## Rollback (minutes, zero code change)

As long as old `index.html` + `assets/` + `data/` remain on `main`:
Settings → Pages → Source back to "Deploy from branch: main / (root)".
The old site returns as-is. Alternatively revert the offending commit on
`main`; the push triggers a redeploy of the previous state. `data/` is
never touched by cutover in any option.

## Risks

- **Deploy size/time:** dist ≈ 173 MB / 9,328 files vs Pages' 1 GB
  published-site cap (~17%). Each deploy uploads that artifact; expect
  minutes. CI build (parse 87 MB data, emit 171 MB indexes, Vite copy)
  estimated 1–3 min, confirmed on first run (workflow logs `du`).
- **Bandwidth:** 100 GB/month soft limit. First paint is ~53 KB gzip and
  everything heavy is lazy + HTTP-cached, but Atlas/Lab/footprint shards
  are large; a viral moment could approach the cap. Pages gzip helps.
- **Silent staleness:** see step 6 — the main operational risk.
- **Cutover window:** step 4 sequencing avoids a 404 gap.
- **Analytics/SEO:** Umami script ported to the new `index.html` with the
  same website-id; OG/Twitter/canonical/favicon/robots/sitemap added;
  per-chapter share stubs under `/share/stories/`. Hash routes themselves
  remain non-indexable (fragment never reaches a crawler) — stubs are
  the mitigation, profiles still preview as the homepage.
- **Runtime externals:** Google Fonts, CARTO basemap tiles (Atlas has a
  blank-style fallback), Umami cloud. Unchanged by deployment choice.
- **Workflow ownership:** future edits to `deploy.yml`/`update-data.yml`
  also need owner pasting; Muse drafts, owner commits.
