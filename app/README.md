# World Street Rarity — redesigned app (Phase 1: Home + Search + Profiles)

The new atlas + research-lab frontend. It lives beside the current site
(`../index.html` + `../assets/`) and does not modify it. Deployment is not
wired yet; the build is static and GitHub-Pages-compatible (relative base).

Phase 1 delivers: full editorial Home (findings wall with mini-visuals, world
teaser, story chapters, lab presets), production global search (grouped
cities/countries/name forms/concepts, ⌘K, keyboard nav, recents), rich City /
Country / Name / Concept profiles, and a compare tray + `#/compare` table.
Atlas/Lab/Stories remain real-data shells until phases 2–3.

## Run / build

```bash
cd app
npm install
npm run dev        # builds data indexes, then Vite dev server
npm run build      # builds indexes + typechecks + production build to dist/
npm run preview    # serve dist/ locally
npm test           # vitest: URL state + pure logic (31 tests)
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
    views/                   Home, Sections (Atlas/Names/Cities/Lab/Stories/Method),
                             Profiles (city/country/name/concept), Compare
  public/data/               GENERATED, gitignored — see below
```

Routes: `#/` home · `#/atlas` · `#/names` · `#/cities` · `#/lab` ·
`#/stories` · `#/method` · `#/city/:cc/:slug` · `#/country/:cc` ·
`#/name/:key` · `#/concept/:id` · `#/compare?cities=CC/slug,...`.
Filter state lives in the query string, e.g. `#/lab?min=500&cc=IT`, so every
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
| `cities-mid.json` | core metrics for rankings/lab/similar cities (lazy) | 985 KB |
| `city-files/<CC>.json` | full city records per country, percentiles + name samples (lazy; IL 13 KB, TH 24 KB, US 594 KB worst) | per country |
| `countries-full.json` | country profile data: DNA inputs, scaling, correlations, extremes, top clichés | 89 KB |
| `concepts.json` | 354 concepts + variants, country theme DNA, gender balance, global people | 132 KB |
| `names/<shard>.json` | global name index, 3,661 shards, adaptive split; largest shard 114 KB | one at a time |
| `footprints/<shard>.json` | per-name city coordinates for footprint maps; split by point count, largest shard 108 KB | one at a time |
| `names-top.json` / manifests / `percentiles.json` / `meta.json` | top 500 names, shard lookup, quantiles, verification counts | ≤12 KB each |

Verified counts: 23,059 cities (+212 benchmark), 561,509 distinct normalized
names, 727,760 shared-name entries — matching the data audit. Findings
verified against the stories audit (Church 188/191 GB, Freedom 98 countries /
6,224 cities, Bangkok 19,047 streets / 99.0, Park Avenue 2,337 US cities,
Pasteur 43 vs Columbus 33 countries, IL prestige 693 m vs 193 m, Colombia
83.8% / Baghdad 93.4% numbered, Jerusalem 311 cities / 190 in Brazil).

**Initial payload (gzip):** HTML 0.5 KB + CSS 4.1 KB + JS 27.3 KB +
summary-slim 17.8 KB ≈ **49 KB** (Google Fonts load separately, ~30–60 KB).
Everything else is lazy per route. Compare with the old site: ~35.5 MB raw
before first render.

Per-route lazy payloads (gzip, first visit, beyond initial):
- Search focus: cities-lite 610 KB + concepts 132 KB + one name shard ≤114 KB
- City profile: city-file (country-sized) + cities-mid 985 KB (similar/neighbours)
- Country profile: city-file + countries-full 89 KB + concepts 132 KB
- Name profile: one name shard + one footprint shard (each ≤114 KB)
- Concept profile: concepts 132 KB
- Compare: city-files for the countries involved only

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
- `cities-mid.json` (985 KB gzip) is the heaviest lazy file; phase 2's Lab
  may split it by metric columns if profiling shows it matters.

## Phase 2 next steps (per approved plan)

1. MapLibre GL atlas: globe/choropleth, city points, name-footprint layer.
2. Full Lab: any-axis scatter + brush, distributions, compare radar/matrix,
   table explorer, CSV/PNG export, full URL state.
3. Then phase 3 story chapters, phase 4 polish + cutover (with approval).
