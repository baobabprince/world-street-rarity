# World Street Rarity — redesigned app (Phase 4: polish + cutover prep)

The new atlas + research-lab frontend. It lives beside the current site
(`../index.html` + `../assets/`) and does not modify it. Deployment is not
wired yet; the build is static and GitHub-Pages-compatible (relative base).

Phase 1 delivered: full editorial Home, production global search (⌘K),
rich City / Country / Name / Concept profiles, compare tray.
Phase 2 delivered: the MapLibre GL **Atlas** and the full **Research Lab**
(scatter, distributions, compare, table). Phase 3 delivered the seven
**Story chapters**. Phase 4 (this state): feature-checklist pass
(`FEATURE-CHECKLIST.md`), long-form Method page with per-country coverage
table, accessibility/mobile fixes (mobile nav, contrast, skip link,
focus/title on route change, touch targets), SEO/OG + per-chapter share
stubs (`public/share/stories/`, generated), legacy old-site hash redirects,
Umami ported, and cutover preparation — see **`CUTOVER.md`** and
`deploy/deploy.yml`. The live site is NOT replaced yet; cutover is one
approved sequence in CUTOVER.md.

## Run / build

```bash
cd app
npm install
npm run dev        # builds data indexes, then Vite dev server
npm run build      # builds indexes + typechecks + production build to dist/
npm run preview    # serve dist/ locally
npm test           # vitest: URL state + logic + lab stats + stories (53 tests)
npm run indexes    # regenerate data indexes only
```

## Structure

```
app/
  index.html                 fonts (Fraunces + Inter), meta
  scripts/build-indexes.mjs  ../data  ->  public/data/ compact indexes
  src/
    main.tsx, app.tsx        shell + hash-route dispatch + compare tray
    router.ts                hash routes (Pages has no rewrites)
    urlstate.ts              typed query-state parse/serialize (+ tests)
    lib/logic.ts             fold/transliterate, percentiles, similar cities,
                             neighbours, histogram, search ranking, CSV (+ tests)
    lib/compare.ts           compare tray state (localStorage + URL)
    styles.css               design system: "night atlas" tokens/components
    data/client.ts           lazy data client, in-memory cache, no cache-busting
    components/              Header/Footer, SearchBox (⌘K), CompareTray
    views/                   Home, Atlas (MapLibre, lazy), Lab (lazy),
                             Stories (7 chapters, lazy), Sections
                             (Names/Cities/Method), Profiles, Compare
    views/lab/               Scatter, Distributions, Table, ComparePanel, state
    lib/metrics.ts           metric registry (labels, domains, explanations)
    lib/stats.ts             correlation / OLS / brush / percentiles
    lib/regions.ts           macro-regions + eras (preserved from old site)
    lib/export.ts            CSV/PNG download, share link, citation
  public/data/               GENERATED, gitignored — see below
```

Routes: `#/` home · `#/atlas` · `#/names` · `#/cities` · `#/lab` ·
`#/stories` · `#/stories/:slug` · `#/method` · `#/city/:cc/:slug` · `#/country/:cc` ·
`#/name/:key` · `#/concept/:id` · `#/compare?cities=CC/slug,...`.
Filter state lives in the query string, e.g. `#/lab?x=founded&y=rarity&min=500`,
`#/atlas?name=church&metric=width&min=1000`, so every
view is shareable. Name form vs concept is explicit: `#/name/freedom` is the
English form only; `#/concept/freedom` unifies Liberty/Libertà/Свободы/… via
Wikidata (themes data), and each profile cross-links the other.

## Data indexes (generated, not committed)

`scripts/build-indexes.mjs` reads `../data` and emits `public/data/`. Every
headline number on Home comes from the computed `findings` object in
`summary-slim.json` (build throws if a lookup misses — nothing hardcoded).

| File | Purpose | Gzip |
|---|---|---:|
| `summary-slim.json` | first paint: totals + slim countries + findings | **17.8 KB** |
| `cities-lite.json` | search index (lazy, on first search focus) | 610 KB |
| `cities-mid.json` | core metrics for rankings/similar cities (lazy) | 985 KB |
| `cities-lab.json` | full columnar city index: all numeric fields, macro-region, PS fields (Atlas/Lab, lazy) | 1,606 KB |
| `concept-footprints/<id>.json` | per-concept city coordinates, union of variant forms (Atlas, lazy) | largest 28 KB |
| `compare-presets.json` | old site's 12 compare presets resolved to city ids | 0.6 KB |
| `stories.json` | phase-3 chapter data: canons, concepts, prestige, geometry, numbered, eras, IL/PS groups (lazy, stories route only) | 9.5 KB |
| `city-files/<CC>.json` | full city records per country, percentiles + name samples (lazy; IL 13 KB, TH 24 KB, US 594 KB worst) | per country |
| `countries-full.json` | country profile data: DNA inputs, scaling, correlations, extremes, top clichés | 89 KB |
| `concepts.json` | 354 concepts + variants, country theme DNA, gender balance, global people | 132 KB |
| `names/<shard>.json` | global name index, 3,661 shards, adaptive split; largest shard 114 KB | one at a time |
| `footprints/<shard>.json` | per-name city coordinates for footprint maps; split by point count, largest shard 108 KB | one at a time |
| `names-top.json` / manifests / `percentiles.json` / `meta.json` | top 500 names, shard lookup, quantiles, verification counts | ≤12 KB each |

Verified counts: 23,059 cities (+212 benchmark), 561,509 distinct normalized
names, 727,760 shared-name entries — matching the data audit. Findings
verified against the stories audit (Church 188/191 GB, Freedom 98 countries /
6,224 cities, Bangkok 19,047 streets / 99.0, “Park” street (Park Avenue/Street/…) 2,337 US cities,
Pasteur 43 vs Columbus 33 countries, IL prestige 693 m vs 193 m, Colombia
83.8% / Baghdad 93.4% numbered, Jerusalem 311 cities / 190 in Brazil).

**Initial payload (gzip):** HTML 0.5 KB + CSS 5.1 KB + JS 26.6 KB +
summary-slim 20.7 KB ≈ **53 KB** (Google Fonts load separately, ~30–60 KB).
Atlas/Lab/Compare are code-split chunks; MapLibre (285 KB gzip) loads only
on the Atlas route. Everything else is lazy per route. Compare with the old
site: ~35.5 MB raw before first render.

Per-route lazy payloads (gzip, first visit, beyond initial):
- Search focus: cities-lite 610 KB + concepts 132 KB + one name shard ≤114 KB
- City profile: city-file (country-sized) + cities-mid 985 KB (similar/neighbours)
- Country profile: city-file + countries-full 90 KB + concepts 132 KB
- Name profile: one name shard + one footprint shard (each ≤114 KB)
- Concept profile: concepts 132 KB
- **Atlas:** Atlas JS 6.2 KB + MapLibre JS 285 KB + MapLibre CSS 10.1 KB +
  shared stats chunk 5.4 KB + cities-lab 1,606 KB + concepts 132 KB
  ≈ **2.04 MB** (basemap tiles stream separately from CARTO)
- **Lab:** Lab JS 10.5 KB + ComparePanel 4.4 KB + stats 5.4 KB +
  cities-lab 1,606 KB + countries-full 90 KB + presets 0.6 KB ≈ **1.72 MB**
- Compare: Compare 0.9 KB + ComparePanel/stats + cities-lab + countries-full
  ≈ **1.71 MB**

`cities-lab.json` dominates both routes; it is the price of plotting any of
~30 fields for 23,271 cities without a server. It loads once and is
HTTP-cached; splitting it by column groups is a phase-4 optimization if
profiling shows it matters.

Notes / known limits:
- Name search covers shared names (≥2 cities in a country), as in the source
  index; single-city unique names are not searchable yet (shown as samples on
  city profiles, unlinked, with that explained).
- Rarity is within-country; caveats are shown wherever scores appear. City
  rankings default to ≥500 streets. Widths are Microsoft ML detections.
  Founding years cover ~42.5% of cities; theme/gender stats cover each
  country's top-250 names. Jerusalem sits under PS per the existing pipeline.
- City slugs are ASCII-folded and deduped within country (`-2`, `-3`, …);
  e.g. London is `GB/city-of-london`.
- Atlas country layer uses sized dots at country centres, not a choropleth:
  the dataset ships no boundary polygons. Adding Natural Earth polygons is
  a possible phase-3/4 enhancement.

## Phase 2 contents

**Atlas (`#/atlas`, MapLibre GL JS 5)** — dark CARTO basemap (free, no API
key, OSM attribution) with graceful fallback to a blank night style if tiles
fail; basemap toggle. Country dots coloured by selectable country metric
(median rarity, exclusive %, numbered %, width, cliché gap, street length)
with legend + plain-language explanation; GPU city points for all 23,059
cities (+212 benchmark, opt-in) coloured/sized by any registry metric,
filtered by min-streets (default ≥500), macro-region and country; hover
tooltips, click inspector → profile/compare; name **and concept** footprint
mode with search (`#/atlas?name=church`, `#/atlas?concept=freedom`);
compare-tray cities ringed in white; region camera presets; full URL state
including centre/zoom; text alternative (top-10 table) for accessibility.

**Lab (`#/lab`)** — global filters (min streets, region, country
multi-select, era, benchmarks) reflected in URL; four preset questions with
live-computed takeaways (age, width, size, numbered nations).
- *Scatter:* any city field on X/Y (22 metrics), colour by macro-region /
  country median rarity / uniform, size by population/streets, log scales,
  canvas rendering, drag-brush with selection summary + top cities,
  Spearman ρ + Pearson r + OLS trend/R², hover tooltips, click-to-inspect,
  add-to-compare, CSV (plotted/selection), PNG, share link, citation.
- *Distributions:* histogram small-multiples by macro-region or selected
  countries, median + IQR, stats table, CSV/PNG.
- *Compare:* up to 4 cities **and** 4 countries, six-axis percentile radar
  (missing = gap, not zero), 21-row city matrix + country matrix, the old
  site's 12 presets, city autocomplete, CSV/PNG. Same panel powers
  `#/compare?cities=…&countries=…`.
- *Table:* virtualized explorer over all filtered cities; the old site's
  37 columns and 5 column presets preserved, column picker, sorting,
  text/era/width filters, rarity rank in scope, per-row compare toggle,
  PS settlement-group columns when filtered to PS, CSV of all filtered rows.

**Preserved from the old site (audit-frontend checklist, Atlas/Lab scope):**
14 atlas colour layers → metric registry (22 city + 6 country metrics);
5 marker-size modes → streets/population/built-area/uniform (+network via
table); street-highlight mode → name/concept footprint; inspector panel;
compare presets/radar/matrix/autocomplete; explorer columns/presets/filters/
CSV/PS fields; macro-regions and historical eras verbatim.

**Deferred explicitly:**
- Choropleth country polygons (no boundary data shipped) — dots instead.
- Latitude/longitude gradient scatters from the old Atlas (subsumed by Lab
  scatter with lat/lon-free axes; add lat/lon as metrics if wanted).
- 29 old camera presets → region presets + country filter (equivalent reach).
- PS/IL three-column settlement-group comparison table (phase 3, with the
  Israel/Palestine story chapter; PS fields already in table/CSV).
- Scaling-law / era / prestige / theme analyses from old tabs (phase 3
  story chapters); methodology long-form + per-country dataset table
  (phase 4, Method page currently carries the short version).
- Globe projection (MapLibre globe is available; mercator chosen for
  point legibility — revisit in phase 4 polish).

## Phase 3 contents

**Stories (`#/stories`, `#/stories/:slug`)** — seven chapters, each with
editorial text, 3–5 live visuals from `stories.json` (computed at
index-build time; lookups throw on missing data), explore-yourself deep
links into Atlas/Lab/profiles with preset URL state, caveats at point of
use, share-link copy, prev/next navigation. Home chapter cards and the
findings wall link into real chapters.

1. **The clichés** — national canons (Church Road 188/191 GB, Via Roma
   1,015 IT), birch belt DK/SE/FI, Park in 2,337 US cities, least/most
   original big cities, country rarity extremes.
2. **Exported names** — Freedom concept 98 countries / 6,224 cities with
   local forms, Pasteur vs Columbus vs JFK, the 3 women in the top 60,
   developer starter pack, place-name exports (Jerusalem 311 cities),
   country theme DNA.
3. **Prestige & gender** — IL category medians (founders 693 m vs women
   193 m), individual honours IL/BY/IT, international divide (IL 8.6×),
   gender balance IT/NL/IL with top-250 caveat.
4. **Urban geometry** — boulevard cliché gap diverging charts (Georgia
   +7.0/96% vs Greece −14.2), city gap extremes, width extremes
   (Putrajaya 16.79 m vs Alta 6.02 m), length extremes (Bronte 62 m vs
   Casa Nova 3.1 km), scaling exponents in plain language.
5. **Numbered nations** — Colombia 83.8%, Baghdad 93.4%, Turkey 30.1%,
   most-numbered cities, methodology note on length inflation.
6. **The age of cities** — era rarity curve (pre-0 CE 65.5 → 1800–1900
   30.0 → 2000+ 47.6, cities ≥100 streets), width by era, oldest/newest,
   founding-coverage caveat (42.5%).
7. **Israel / Palestine** — neutral methodological chapter: script-group
   medians (native / within-group / IL-pool rarity, overlap), top shared
   names both files, full PS locality table, Jerusalem mixed/disputed,
   coverage caveats. Existing IL/PS scores untouched.

Payload: Stories JS chunk 9.8 KB gzip + stories.json 9.5 KB gzip, both
lazy; initial payload unchanged (~53 KB gzip).

## Phase 4 status

Done: checklist pass with gaps documented in `FEATURE-CHECKLIST.md`
(blockers fixed: cliché-gap sign explanations, broken PS deep link, stale
phase copy; remaining partials are country-level analytical long-tail,
listed with severities for owner sign-off), Method long-form + coverage
table, a11y/mobile fixes, SEO/OG/share stubs, legacy-hash redirects,
clean-clone CI simulation (npm ci + test + build ≈ 57 s, dist 173 MB /
9,339 files, smoke-tested). Final initial payload ≈ 57 KB gzip
(HTML 1.2 + CSS 5.6 + JS 29.4 + summary-slim ~21; fonts separate).
Not done by design: replacing the live site, pushing, merging — see
`CUTOVER.md` for the exact approved-step sequence and rollback.
