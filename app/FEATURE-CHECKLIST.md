# Feature-checklist audit — world-street-rarity redesign, phase 4 acceptance

**Scope.** Every feature in §2 of `~/workspace/world-street-rarity/audit-frontend.md`
(the old-site preservation checklist, itself derived from root `index.html` +
`assets/tab-*.js`), verified against the new app in
`~/workspace/world-street-rarity/repo/app/src`. Static inspection only; no
build/tests run, no browser check. Where the old audit grouped sub-features,
rows below split them where their fates differ.

**Snapshot audited.** Branch `redesign`, HEAD `40dc040` (Phase 3) **plus the
uncommitted phase-4 working tree** (modified `app/index.html`,
`app/src/router.ts`, `app/src/views/Sections.tsx`, `app/src/data/client.ts`,
`app/src/styles.css`, `app/scripts/build-indexes.mjs`, etc.; untracked
`app/CUTOVER.md`, `app/deploy/`, `app/scripts/build-share-pages.mjs`,
`app/public/`). Findings credit that working tree (Umami, OG/meta, legacy-hash
redirects, expanded Method). `app/CUTOVER.md` claims "phase 4 complete" but
nothing is committed yet — acceptance should be against a commit, not this
tree.

**Status key.** `exists` = preserved (possibly reorganized/improved) ·
`partial` = recognizably present but narrower, fixed-parameter, or missing
sub-parts · `missing` = no equivalent surface · `droppable` = missing/partial
but the audit itself (§6 "remove or demote") or the redesign's intent makes
dropping defensible; still needs an explicit owner decision before cutover.
**Severity** = gap severity if cut over as-is: High (a must-preserve item from
audit §6 is lost or wrong), Medium (analytical depth lost, workaround exists),
Low (cosmetic/niche), — (no gap).

## Verdict

The redesign preserves the *spine* — search, profiles, Atlas footprint,
compare, Lab scatter/distributions/table+CSV, PS fields, stories — and adds
much the old site lacked (global ⌘K search, shareable URL state everywhere,
city/country/name/concept profiles, brush, PNG/CSV export, recents,
persistent compare tray). What it does **not** yet preserve is a long tail of
*country-level and curated* analysis: the old tabs were full of all-country
rankings/tables (scorecard, dimensions, urban/scaling, history, themes) and
curated anomaly exhibits (prestige bubble, asymmetric-paradox tables, ML
hallucination audit). The Lab substitutes city-level exploration for most of
these, which is a genuine equivalent for some and not for others. One
correctness bug needs fixing regardless: the boulevard-cliché-gap sign is
explained backwards in the metric registry (see §A).

## A. Correctness / regression findings (not in old checklist, found while auditing)

| # | Finding | Evidence | Severity | Small fix |
|---|---|---|---|---|
| A1 | **Cliché-gap sign inverted in explanations.** Data: `cliche_gap = rarity − rarity_len`, positive = long streets more generic (old `assets/tab-atlas.js:123` "Long = generic (+15%)"; `pct_longer_more_generic` counts gap>0; Stories `views/Stories.tsx` Geometry "Positive: length buys clichés"; city profile `views/Profiles.tsx:111` correct). But `lib/metrics.ts` city + country `cliche_gap` explain says the opposite ("Negative: the long boulevards are more generic…"), so Atlas legend and Lab scatter/distribution captions teach the wrong reading. | `app/src/lib/metrics.ts` (`cliche_gap`, `median_cliche_gap`) vs `views/Stories.tsx`, `views/Profiles.tsx:111` | **High** | Flip both `explain` strings; add a unit test pinning sign convention. |
| A2 | Broken Explore deep link: `#/lab?view=table&cc=PS&min=0` — `min` only accepts 20/50/100/250/500/1000, so it silently becomes the 500 default and the PS table looks near-empty. | `views/Stories.tsx` IlPs Explore; `views/lab/state.ts` `labSchema.min` | Medium | Link `min=20`, or accept `min=0` in schema. |
| A3 | "Distributions by era" Explore link goes to `#/lab?view=dist&min=500` = rarity by macro-region; Distributions has no era split at all. | `views/Stories.tsx` Age Explore; `views/lab/Distributions.tsx` (`split: region\|countries`) | Low | Add `era` to distribution split, or relabel link. |
| A4 | Stale phase copy: city profile "Full map in the Atlas (phase 2)", name profile "Full interactive map in phase 2" — Atlas shipped in phase 2; neither links to the footprint/city on the Atlas. | `views/Profiles.tsx` (Where panel, NameProfile Footprint) | Low | Link `#/atlas?name=<key>` / `#/atlas?cc=..&lat=..&lon=..&z=..`; drop "(phase 2)". |
| A5 | Computed-but-unused data shipped to the client: `length_by_tier` (CountryFull), `cross_country_shared` (summary-slim), `concepts.coverage`, `concepts.people`, IT prestige names (`it_names` in stories.json, never rendered). Dead payload + lost features (see rows below). | `data/client.ts` types; grep shows no view usage | Low | Either render (several rows below) or drop from indexes. |
| A6 | Compare matrix still highlights maximum as "best" (with a disclaimer sentence) — audit §6 said remove max=best where higher isn't better (density, population, residents/street…). | `views/lab/ComparePanel.tsx` `best-val` | Low | Highlight only rows where direction is meaningful, or drop highlight. |
| A7 | `README.md` still describes Phase 3 and lists phase-4 items (method long-form, checklist pass) as future; `CUTOVER.md` says phase 4 complete. Docs disagree with each other and with the tree. | `app/README.md`, `app/CUTOVER.md` | Low | Update README at commit time; record droppable decisions there. |

## B. README deferred items — disposition

From `app/README.md` "Deferred explicitly" (phase 2) + "Phase 4 next steps":

| Deferred item | Disposition now | Evidence / note |
|---|---|---|
| Choropleth country polygons (dots instead) | Still deferred; droppable | Atlas caveat states it plainly (`views/Atlas.tsx`); no boundary data shipped. Owner decision to accept dots. |
| Lat/lon gradient scatters (old Atlas) | Still missing; droppable-ish | Lab axes have no lat/lon metric though `cities-lab` carries `lat`/`lon` (`lib/metrics.ts` has neither). Cheap to add as two metrics. |
| 29 camera presets → region presets + country filter | Partial | Region select flies to region (`flyToRegion`); country select filters but does **not** fly; no explicit Reset-view button (Region=All flies home). |
| PS/IL three-column settlement-group table (phase 3) | **Absorbed partially** | Stories ch.7 has PS-group medians table + all-PS-localities table, but not the old 3-column × 12-metric table (see §K). |
| Scaling/era/prestige/theme analyses (phase 3) | **Absorbed partially** | Stories ch.2/3/4/6 cover headline findings; the full analytical surfaces (all-country tables, toggles, bubble) are not reproduced (see §F–§J). |
| Methodology long-form + per-country dataset table (phase 4) | **Still partial in working tree** | `views/Sections.tsx` Method: 9 short sections + citation + 6-column coverage table. Formulas, Z17/drop-version, direct JSON links still absent (see §L). README's phase-4 promise not yet met. |
| Globe projection | Still deferred; droppable | Mercator chosen deliberately; documented. |
| `cities-lab.json` column-splitting (phase-4 perf) | Not done | README itself conditions it on profiling; not a feature gap. |
| Single-city unique names not searchable | Still missing; documented | Method "What is not in the index yet"; city profile shows samples unlinked. Old site also couldn't search them — not a regression. |
| Accessibility/mobile/perf polish, SEO/OG share pages (phase 4) | In uncommitted tree | OG/Twitter/canonical/JSON-LD/Umami in `app/index.html`; `scripts/build-share-pages.mjs`, `public/robots.txt|sitemap.xml|og.png` untracked. Not audited for quality here; needs commit + verification per CUTOVER step 5. |

## C. Phase-3 absorption map (old tab → story chapter)

| Old tab | Chapter | Absorbed | Left behind |
|---|---|---|---|
| Overview | Home findings + ch.1 Clichés | Canons, birch belt, Park, Bangkok/Hoffman, country rarity extremes | Macro-region cards/chart, all-country rankings, scorecard, most-shared grid, cross-country chips (§E) |
| Names & Clichés | ch.1 + ch.2 Exported names | Concepts, Freedom forms, people top/women, starter pack, place exports, dominant-theme DNA | Theme lexicon/filter, stacked DNA all countries, gender toggle, country-scoped search, gap-by-tier (§F) |
| Dimensions | ch.4 Urban geometry (+ch.5 Numbered) | Gap extremes, width extremes/countries, length extremes (prose), numbered | Country ranking 6 metrics, fingerprint scatter, width p25–p90, quantile profiles, methodology boxes (§G) |
| Urban & Scaling | ch.4 (scaling figure only) | One exponent (streets~built) for 8 countries, plain-language | 5 other exponents, country scaling table, density/residents rankings, built-vs-muni (§H) |
| History | ch.6 Age of cities | Era rarity+width curve, oldest/newest, coverage caveat | Era 5-metric modes, founded-vs-record stack, era table, country history rankings, historical table filters (§I) |
| Anomalies & Prestige | ch.3 Prestige & gender | IL category lengths, IL/BY individual honours (length), divide ratios, gender weighted | Prestige bubble IL/IT/BY, asymmetric tables, IT honours, structural outliers, cross-border raw clichés, ML audit (§J) |
| Explorer & Compare | Lab + Compare (phase 2) | Presets/radar/matrix/autocomplete/table/CSV/PS columns | Matrix rows (unique/shared samples, L/W, network density), PS/IL table (§K) |
| Atlas | Atlas (phase 2) | MapLibre, 22 metrics, footprint name+concept, inspector, URL camera | L/W + categorical-country layers, total-km sizing, lat/lon scatters, camera presets (§E2) |


## D. Global shell & cross-tab (audit §2.1, §1.2–1.11)

| Old feature | Status | Evidence (route / file) | Severity | Small-fix suggestion |
|---|---|---|---|---|
| Eight-tab nav + per-tab section subnav | partial (intentional) | 6-item nav Atlas/Names/Cities/Lab/Stories/Method + profiles/compare (`components/ui.tsx` Header, `router.ts`) | Low | Accept reorganization; ensure legacy hashes land sensibly (below). |
| Global country selector incl. benchmarks | partial | Per-view only: Atlas `cc` select, Lab multi-select `cc`, country profiles; no site-wide persistent scope. Benchmarks opt-in toggle Atlas/Lab | Medium | Decide: accept per-view scope (document), or persist last country in header. |
| Global min-streets 20/50/100/250/500/1000 | partial | Same options (`components/controls.tsx` MinStreetsSelect) in Atlas/Lab; Cities floors at ≥500 regardless; defaults now 500 (old 20); not shared across routes except via URL | Low | Accept 500 default (documented rationale); let Cities honour `min<500` or label the floor. |
| Global rarity metric Sqrt/Norm-IDF/Log | partial | No global switch; all three exist as fields in Lab axes/table (`lib/metrics.ts`, `views/lab/Table.tsx`) and compare matrix rows; Home/Cities/profiles/radar fixed to Sqrt | Medium | Add metric param to Cities rankings + radar axis choice, or explicitly document Sqrt-canonical. |
| Scope readout | partial | Lab "N cities in scope", Atlas legend count + filters; none on Names/Cities/Stories | Low | Add count line to Cities/Names heads. |
| Header coverage/source pills; GitHub + Israel deep-dive links | partial | Footer has sources/GitHub/Israel deep-dive + updated date (`components/ui.tsx` Footer); Overture release only inside Method citation; no header pills | Low | Put release + coverage in footer line (data already in summary). |
| Footer source attribution | exists | `components/ui.tsx` Footer; Method attribution paragraph | — | — |
| City modal from charts/tables/map/search/compare | exists (upgraded) | City profile route `#/city/:cc/:slug` (`views/Profiles.tsx`); linked from Atlas inspector, scatter pick, table name, stories bars, search, compare | — | Row-click (not just name link) in Lab table would match old behaviour. |
| Modal content: badges (country/region/rank/PS group+script %) | partial | Eyebrow country+region; percentiles instead of rank; **no PS settlement group, script %, IL overlap, within-group rarity on PS city profiles** | Medium | Render PS fields from city record when present (already in cities-lab; check city-files carry them). |
| Modal stats: rarity, exclusive n+%, streets, numbered %, population, built area/share, built vs muni density, median/mean length, mean width + p25–p90 + wide %, L/W or total km, network density, pop/street, length-wtd + gap, founded year/type, unique + shared chips | partial | Profile shows rarity/gap, streets, exclusive %, numbered %, median length, mean width+wide %, population+density, built area/share, founded year, shared/unique chips, percentiles, similar/neighbours, locator. Missing on profile: pure-exclusive count, muni density, mean length, median/p25/p90 width, L/W, total km, network density, pop/street, founded type (all in Lab table / JSON download) | Medium | Add a compact "all measures" table to profile from the same record (fields already loaded). |
| Modal actions: Show on Atlas (fly z≥10), +Compare | partial | +Compare exists with full-state message; "Full map in the Atlas" is a bare `#/atlas` link — does not fly to the city | Medium | Link `#/atlas?cc=CC&min=20&lat=..&lon=..&z=9` (Atlas URL already supports camera). |
| Street chip → search + highlight on Atlas | partial | Chips go to name profile; Atlas footprint reachable via Atlas "Follow a name" search or hand-built `#/atlas?name=`; no highlight action on name/concept/city chips | Medium | Add "See footprint on Atlas" button on name + concept profiles (`?name=` / `?concept=` already work). |
| Country click → focus country globally | exists | Country profile links throughout; Atlas inspector "Show its cities" | — | — |
| Add/remove compare (max 4) from many surfaces | partial | Profile, Atlas inspector, scatter pick/brush, Lab table, compare autocomplete, tray; not from Cities rankings, country city table, search results, story extremes. 5th city refused with notice (better than old silent FIFO eviction); persisted + shareable URL | Low | Add +Compare to Cities tables (cheap, tray exists). |
| Compare presets (12), autocomplete, radar, matrix | exists/partial | See §K | — | — |
| Hash links to tabs/sections | partial | New hash routes + `LEGACY_HASHES` tab mapping (`router.ts`, uncommitted); but prefixed anchors (`#ov-…`, `#names-…` without `-sec-`) → 404; `#dimensions`→Lab scatter default, `#cities`→Lab scatter (not table/compare), section granularity lost | Medium | Extend `legacyRedirect` prefixes (`ov/atlas/names/dim/urb/hist/anom/cities-`) and map `#cities`→`#/lab?view=table`, `#dimensions`→scatter preset. |
| Shareable state (country/metric/filters/search/compare/map) | exists (new) | URL query state Atlas/Lab/Cities/compare; profiles/name/concept routes | — | Search query itself not in URL (old also lacked it). |
| Umami analytics | exists | Same website-id in `app/index.html` (uncommitted) | — | Verify events after deploy (CUTOVER step 5). |
| Global search city/country/street/concept | exists (new) | ⌘K SearchBox, grouped, keyboard, recents (`components/SearchBox.tsx`) | — | — |

## E. Overview (audit §2.2) → Home / Cities / Stories ch.1

| Old feature | Status | Evidence | Severity | Small-fix suggestion |
|---|---|---|---|---|
| Insight banner (most/least original country, width/length ranges; single-country variant) | partial | Home findings wall + story heroes carry equivalents; no single banner, no country variant (country profile head instead) | Low | Accept; findings cards are the replacement. |
| Six KPI cards (cities/countries, normalized names, mean rarity, median length, median width+coverage, length–width Spearman) | partial | Home stat band: countries/cities/incidences/distinct names; mean rarity, median length/width, coverage, Spearman absent from Home (Spearman reproducible in Lab scatter; coverage in Method) | Low | Add 2–3 stats to stat band from summary totals/findings. |
| Macro-region cards ×21 (rarity/length/width/exclusive/density/founded + country chips) | missing | Regions exist as Lab distribution split, scatter colour, Atlas filter (`lib/regions.ts`); no region cards/profiles | Medium | Region summary table on Cities page computed from cities-mid/lab, or accept Lab-distributions as equivalent and document. |
| Macro-region bar chart, 4 modes | partial | Lab Distributions by region, any of 22 metrics, median+IQR+stats table — broader, but city-level distributions, not region aggregates; width p25/mean/p90 mode not as such | Low | Accept as equivalent. |
| Cross-country ranking bars, all countries, 4 modes (rarity+exclusive; count- vs length-wtd; lexical diversity; Sqrt/IDF/Log) | partial | Stories ch.1 least/most median-rarity subsets; Atlas country dots (6 metrics); Method coverage sort (4 keys); no all-country ranked view for any of the 4 modes; lexical diversity nowhere (computable: unique/total in CountryFull); mean IDF/Log dropped by index builder | Medium | Add sortable all-country table to Cities/Method from countries-full (+ carry mean_rarity_idf/log through builder). |
| Sqrt vs Norm-IDF country scatter | partial | Lab city scatter `x=rarity&y=rarity_idf`; no country-level points/diagonal | Low | Droppable if country table lands; else small SVG from countries-full. |
| Most-shared-streets-by-country filterable card grid (top-5 chips) | partial | Country profile top-10 clichés per country; Stories canons (top-1 subset); no grid/filter across countries | Medium | Grid on Names page from summary `top_shared` (already shipped in slim summary). |
| Cross-country shared chips (≥3 countries, breakdown tooltips) | partial | Names top-50 forms + top-24 concepts; `cross_country_shared` computed but unused (A5) | Low | Render chips on Names from existing field, or drop field. |
| Master country scorecard, 13 cols, sortable, row→focus | partial | Method coverage table 6 cols, sort by 4 keys; Lab country compare ≤4 countries × 9 rows; no 13-col all-country scorecard | Medium | Same fix as rankings row: one sortable country table covers both. |

## E2. Interactive Atlas (audit §2.3)

| Old feature | Status | Evidence | Severity | Small-fix suggestion |
|---|---|---|---|---|
| World map, dark base + optional OSM layer | partial | MapLibre + CARTO dark-matter, blank-style fallback; basemap toggle dark/none, no standard OSM layer | Low | Accept (CARTO is OSM-derived, attributed). |
| City markers for all cities passing filters; hover tooltip; click inspector | exists | GPU points, hover popup, click inspector (`views/Atlas.tsx`); default min 500 (set 20 for all) | — | — |
| 14 colour layers | partial | 22-metric registry covers rarity, exclusivity, gap, numbered, mean/p90 width, wide %, length, density, pop/street, built share, founded + extras; **missing L/W ratio and categorical country colour** (country layer = 6 aggregate metrics instead) | Medium | Add `lw_ratio` derived field to cities-lab + registry (table already derives it). |
| Gradient + legend + visible count | exists | Same red→amber→sky→green, documented fixed domains, legend + explanation + count | — | Fix gap explanation sign (A1). |
| 5 size modes (streets/pop/built area/total km/uniform) | partial | 4 modes; total street km missing | Low | Add `total_street_km` to size select (field exists). |
| Min-streets slider + presets synced to global filter | partial | Select with same presets; no slider; per-route state | Low | Accept select. |
| 29 camera presets; reset view | partial | Region select flies; country select doesn't; reset = Region→All | Medium | Fly to country bbox on country select (bbox in summary); add Reset button. |
| Street-highlight mode (amber, banner, clear) | exists (extended) | Name **and concept** footprint, banner with count/profile/clear, URL state; footprint ignores min/region/country filters | Low | Note in banner that footprint is unfiltered, or apply filters. |
| Inspector: selected-city stats/chips/actions | partial | 6 stats + profile/compare; no street chips, fewer stats than old inspector/modal | Low | Add top-shared chips (needs city-file fetch) or accept profile as depth. |
| Inspector: view summary (count, mean rarity/width, top-4 unique, top-4 widest) | partial | "Highest <metric> in view" top-10 table (also the text alternative); no view means, single-metric ranking | Low | Add mean rarity/width line from filtered set (already in memory). |
| Lat/lon gradient scatters ×4 with Spearman, click→modal | missing (deferred) | README-deferred; Lab has no lat/lon axes | Low | Add lat/lon metrics to registry → Lab scatter covers it; then droppable as separate exhibit. |
| Choropleth / globe | droppable | Documented deferral; country dots sized by cities | Low | Owner sign-off. |

## F. Street Names & Clichés (audit §2.4) → Names / Stories ch.1–2,5 / Lab

| Old feature | Status | Evidence | Severity | Small-fix suggestion |
|---|---|---|---|---|
| Six KPI cards (occurrences, distinct, pure exclusive, shared clichés, mean numbered %, universal/cross-country) | partial | Distinct names + incidences on Home/Names intro; pure-exclusive/shared/numbered-mean/universal counts not presented as KPIs (universal = 354 concepts in data, not stated) | Low | KPI strip on Names from summary+concepts totals. |
| Street Query Explorer: country selector incl. all-countries mode | partial | Global search is all-countries only; no country-scoped street search (country profile top-10 is the scoped view) | Medium | Accept global+profile, or add country filter chip to search name results. |
| Live debounced search, suggestion chips | exists | SearchBox (80 ms debounce, suggestions, recents, keyboard); Atlas follow-a-name suggestions | — | — |
| Deep Search All Countries | exists (absorbed) | Shard search covers all shared names globally by default; no separate mode needed. Single-city unique names still unsearchable (both sites) | — | — |
| Result cards: country/city counts, rarity weight, city chips→Atlas, Highlight on Atlas, QID, theme/gender badges | partial | Search hits show counts; name profile shows cities/countries/rank/footprint/top countries/related; concept profile QID+theme; **no rarity weight, no city chips, no highlight-on-Atlas action, no gender badge** | Medium | Add Atlas-footprint button (D) + rarity-weight line (1/√n per top country) to name profile. |
| Most ubiquitous street per country / single-country top-15, click→search/highlight | partial | Stories canons (subset, share %); country profile top-10; click→name profile, not highlight | Low | Top-15 on country profile (data already top_shared) + Atlas button. |
| Universal concepts vs exact cognates top-20 toggle | partial | Names: concepts top-24 cards + forms top-50 table, no toggle/unified ranking; Stories ch.2 concept bars | Low | Accept side-by-side; add "show all 354 concepts" expansion. |
| Themes coverage stats line | missing | `concepts.coverage` shipped, never rendered (gender coverage shown in ch.3) | Low | One line on Names from existing field. |
| Single-country thematic-DNA focus banner + example chips | partial | Country profile DNA bars + dominant theme; no example street chips | Low | Accept, or chips from concept variants for that country. |
| 100%-stacked thematic-DNA bars, all countries, sort by theme/classified | missing | Stories ch.2 dominant-theme share only, countries ≥40% classified; country profile per-country bars | Medium | Stacked bar component on Names from `country_profiles` (already shipped); sort select. |
| Universal concept lexicon table: theme filter pills, top 80, QID links, click→search | partial | Names concept cards top-24, no theme filter, no table, no QID until profile | Medium | Filterable concept table on Names (concepts.json already loaded there). |
| Gender-balance bars, distinct vs city-weighted toggle, top women/men tooltips | partial | Stories ch.3 weighted bars (subset of countries); country profile both % + top-4 women/men; no toggle, no all-country ranking | Medium | Toggle + full ranking on Names from `gender` array (already shipped). |
| Commemorated-people leaderboard top-22, click→highlight in leading country | partial | Stories ch.2 people bars (subset) + women-in-top; bars not linked; `concepts.people` (60) unused in views | Low | Link bars to concept/name where resolvable; render top-22 on Names. |
| City ranking bars top/bottom 25 ×4 modes (unique/generic/rarity sum/exclusive %) | partial | Cities top/bottom-15 rarity only (≥500 floor); Lab table sorts by rarity_sum/exclusive etc. but no ranking-bar view | Medium | Mode select on Cities page (cities-mid has fields) + extend to 25. |
| Boulevard Cliché Gap chart ×3 modes (country overview; length-by-tier selected country; generic vs unique cities) | partial | Stories ch.4 country/city extremes; Lab scatter/table gap; **length-by-tier missing despite `length_by_tier` shipped unused** | Medium | Tier bars on country profile from existing field. Fix sign copy (A1). |
| Numbered-grid: top-25 cities; by-country top-20 or numbered×rarity scatter | exists | Stories ch.5 country + city bars; Lab scatter `x=numbered&y=rarity`, distributions, Atlas layer | — | — |

## G. Street Length & Width / Dimensions (audit §2.5) → Stories ch.4–5 / Lab

| Old feature | Status | Evidence | Severity | Small-fix suggestion |
|---|---|---|---|---|
| Insight banner + Map Widths/Lengths shortcuts | exists | Stories ch.4 + Explore links to Atlas-by-width / Lab scatter | — | Add Atlas-by-length link alongside width. |
| Six KPI cards (width coverage, median length, median width p25–p90, widest/longest leaders, Spearman, median footprint) | partial | Leaders in ch.4 prose/figures; coverage in Method table; global medians/Spearman/footprint not as KPIs | Low | Accept, or KPI strip on Lab from percentiles.json (shipped, unused?). |
| Country ranking bars ×6 metrics (mean width, median length, p90 width, wide %, L/W, footprint) | partial | Ch.4 country median-width bars (subset); Atlas country metrics (width/length/gap/numbered/rarity/exclusive); no all-country ranking for p90/wide/L/W/footprint — builder drops `median_p90_width_m`, `median_wide_pct` is carried but unrendered as ranking | Medium | Country table (E) + carry p90/wide medians through builder. |
| Country fingerprint scatter length×width, quadrants, click→focus | missing | Lab scatter is city-level; country compare is radar/matrix ≤4 | Medium | Small country scatter on Cities from countries-full (median length × median width). |
| Country comparison table 13 cols incl. widest/narrowest/longest city, correlation, coverage | partial | Country profile extremes (unique/generic/widest/narrowest) + correlation sentences; Method coverage; no single table; longest-street city absent | Medium | Country table (E) with extremes columns from CountryFull. |
| City scatter explorer ×5 modes with Spearman, click→modal | partial | Lab scatter any×any of 22 metrics + brush/OLS/CSV/PNG covers 4/5 modes; **width × absolute latitude impossible** (no lat metric) | Low | Add lat/lon metrics (E2). |
| Width-distribution floating p25–p90 bars (all countries / top-22 cities of selected) | partial | Lab Distributions histograms median+IQR by region/country; table `w_spread` per city; no p25–p90 country/city chart | Medium | Accept distributions as equivalent, or p25–p90 dot-range in country table. |
| Width ranking bars top/bottom 25 ×4 (widest/narrowest/p90/wide %) | partial | Ch.4 widest/narrowest city subsets (mean width); Lab table sort mean/median/wide — **no standalone p90 column** (only spread string), scatter/distribution can use p90 | Low | Add `p90_width` + `p25_width` columns to Lab table (fields in cities-lab). |
| Length ranking bars top/bottom 25 ×4 (longest/shortest/L/W/footprint) | partial | Ch.4 hero/prose extremes only (`length_cities_long/short` computed, only [0] rendered); Lab table sorts median/mean/L/W/footprint | Low | Render the computed length extremes as figures in ch.4. |
| Quantile-profile grouped bars (top-16 widest countries / largest-16 cities; p25/median/mean/p90) | missing | Distributions IQR is the nearest equivalent | Low | Droppable if distributions accepted; document. |
| Methodology boxes (Overture length correction; MS ML join/250 m cells; Z17 floor; coverage gaps; ODbL) | partial | Method short sections mention ML/ODbL/artifacts; length correction, 250 m join, Z17, drop version, named coverage gaps absent | High | See §L — method long-form is a phase-4 promise. |

## H. Urban Form & Scaling (audit §2.6) → Lab / Stories ch.4

| Old feature | Status | Evidence | Severity | Small-fix suggestion |
|---|---|---|---|---|
| Six KPI cards (built area/share, built/muni density, network density, residents/street + /street-km) | partial | All fields in Lab table/distributions/Atlas metrics except muni density & pop/street-km (table-only); no KPI strip | Low | Accept Lab as surface. |
| Built-up share bars (all countries / top-20 cities selected country) | partial | Atlas built-share layer, Lab distributions/table sort; no country bars | Low | Country table column (E). |
| Built vs municipal density grouped bars top-18 | partial | Both densities are table columns; muni density not a Lab/Atlas metric, no grouped chart | Low | Add `muni_density` (+`muni_area`) to metric registry. |
| Scaling scatter ×6 modes, log-log OLS exponent/r/n or Spearman, click→modal | partial | Lab scatter covers built×streets/km/pop/rarity, pop×streets (log toggles, Spearman/Pearson/R², brush); **muni-area×streets impossible** (no metric); **power-law exponent not displayed** (fit is linear/log Pearson) | Medium | Add muni metrics; show log-log slope as exponent when both axes log. |
| Scaling exponents by country bars ×5 exponent choices | partial | Ch.4 one exponent (streets~built) × 8 countries; country profile same one in prose; other 4 exponents in CountryFull `scaling`, unrendered | Medium | Exponent columns/select in country table (E); data already shipped. |
| Full country scaling table 14 cols (areas, built %, densities, km/km², pop ratios, 5 exponents+r, built/rarity corr) | missing | Fragments: profile prose, Method coverage, compare ≤4 | Medium | Country table (E) — this is its strongest justification. |
| Density rankings top-25 ×3 (pop/km², street-km/km², built %) | partial | Lab table sort + distributions + Atlas layers; no ranking view | Low | Accept table-sort equivalent. |
| Residents-per-street rankings ×3 | partial | Table sort pop/street + pop/km; Atlas pop/street layer | Low | Accept. |

## I. History & City Age (audit §2.7) → Stories ch.6 / Lab

| Old feature | Status | Evidence | Severity | Small-fix suggestion |
|---|---|---|---|---|
| Six KPI cards (dated coverage, BCE count, median founding, oldest city, founded/rarity + founded/width Spearman) | partial | Ch.6 coverage + oldest/newest; BCE count, global median founding, both Spearmans not stated (Lab scatter can compute; preset question age) | Low | KPI line in ch.6 from stories data. |
| Six-era analysis: era metric bars ×5 (rarity/width/length/density/gap) | partial | Ch.6 era rarity curve + width bars (8 cohorts, ≥100 streets); length/density/gap by era absent; Lab era filter exists but Distributions can't split by era (A3) | Medium | Add era split to Distributions → all 22 metrics by era. |
| Stacked founded (P571) vs earliest-record (P1249) counts; 8-col era summary table | missing | `founded_type` is a Lab table column; no counts/stack/table anywhere | Medium | Era summary table in ch.6 (builder: aggregate cities-lab by era×type). |
| Timeline scatter founded × rarity/width/length/density(log)/pop(log) + Spearman | exists | Lab scatter `x=founded`, any y, log toggles, Spearman; ch.6 Explore deep-links rarity preset | — | — |
| Country historical-profile bars ×3 (median founding, age/rarity corr, coverage %) | partial | Country profile founding coverage + median + corr sentence; Method sort by founded %; no ranking bars | Low | Country table columns (E). |
| Oldest-25 / newest-25 ranking bars, click→modal | partial | Ch.6 oldest/newest subsets linked to profiles; Lab table sort by founded (set min=20, era filter) reaches full lists | Low | Accept; link ch.6 to table sorted by founded. |
| Historical cities table: era + record-type + text filters, oldest-first, 250 cap + show-all, 11 cols | partial | Lab table: era filter ✓, text filter ✓, founded-type column but **no record-type filter**, sort by founded ✓, virtualized all rows (better than cap), columns superset via presets | Low | Add founded-type filter select beside era (state field + applyFilters). |

## J. Anomalies & Prestige (audit §2.8) → Stories ch.3 (+ch.1/2/4)

| Old feature | Status | Evidence | Severity | Small-fix suggestion |
|---|---|---|---|---|
| Insight banner + shortcuts | exists | Ch.3 hero/prose + Explore links | — | — |
| Six KPI cards (IL PM-vs-women length ratio, women width, extreme split, Belarus ideology gap, matched segments IL/IT/BY, top concept) | partial | Ratio/lengths in ch.3 + Home card; women width/art % in prose; Belarus Lenin length; matched-segment count and extreme split not stated | Low | KPI strip in ch.3 from stories data. |
| Prestige matrix bubble: log length × width, bubble=cities, IL/IT/BY toggle, category pills, quadrants, highlighted labels, rich tooltips | **missing** | Ch.3 bars: IL categories (length), IL + BY individual honours (length only; width/art only in category label/prose); **IT honours computed (`it_names`) but never rendered**; no bubble, toggle, categories, quadrants, rel-length/width-delta/notes | **High** | Bubble SVG in ch.3 from anomalies `prestige_countries` items (builder must carry rel_len/width_delta/art_pct/category/note); render IT bars as interim. |
| "Short & narrow" table | missing | `asymmetric.short_narrow` not carried into indexes | Medium | Carry `asymmetric` into stories.json; tables in ch.3. |
| Asymmetric-paradox tables ×modes (long&narrow, short&wide, variance, grand boulevards; per country) | missing | Same — data exists in `data/anomalies.json`, builder drops it | Medium | Same fix as above. |
| Israel category/gender divide bars ×3 metrics (length/width/arterial %) + era narrative | partial | Length bars with arterial % in labels; width in prose for founders/women only; no metric toggle; era-effect narrative absent | Medium | Metric toggle on ch.3 category figure (data in `il_categories`). |
| International power-vs-culture/women chasm grouped bars, 6 countries, 1.0× reference | partial | Ch.3 divide-ratio bars (high vs low labels, ratio ×); not grouped relative-length with 1.0× line | Low | Accept ratio form; note equivalence. |
| Global structural outliers ×6 modes, top/bottom-12 tables, respects filters | partial | Scattered: gap extremes (ch.4), numbered (ch.5), size-vs-rarity scatter, L/W table sort; **border illusions and width-vs-country curated tables absent**; no unified outlier exhibit | Medium | Outlier tables via Lab table presets/deep links, or a ch.4 appendix computed in builder. |
| Cross-border cliché bars, concepts vs raw strings toggle, click→search | partial | Concepts (Names/ch.2) + raw forms (Names top-50) exist separately; raw `cross_border_cliches` (Victoria 45 countries…) not indexed; no toggle | Low | Carry cross_border list into Names; toggle concepts/forms. |
| Microsoft ML CNN-hallucination audit table (raw vs cleaned mean/median, wide %, segments, control badges, Finland/filter explanation) | **missing** | Method one sentence ("audited artifact filter… Kajaani and Basel documented in repo"); `ml_artifact_audit`, `rural_wide_road_audit`, `ms_coverage_gaps_audit` all dropped by builder | **High** | Audit table(s) on Method page from anomalies.json via builder — must-preserve per audit §6.7. |

## K. Explorer & Compare + PS/IL (audit §2.9) → Lab / Compare / Stories ch.7

| Old feature | Status | Evidence | Severity | Small-fix suggestion |
|---|---|---|---|---|
| 12 compare presets | exists | `compare-presets.json`, preset row in ComparePanel; incl. benchmarks | — | — |
| City autocomplete (folded incl. local, ≥2 chars, prefix-first then pop, top-14, pop+width, empty state) | exists | `views/lab/ComparePanel.tsx` hits logic matches spec | — | Keyboard navigation of hits absent (old also lacked; global search has it). |
| Removable colour-coded chips; 2–4 prompt; tray | exists (improved) | Chips + persistent tray + localStorage + shareable `#/compare?cities=`; refusal notice instead of FIFO eviction | — | — |
| Six-axis percentile radar (rarity active metric, exclusivity, length, width, density, network) | partial | Same six axes, missing=gap (fixed old zero bug), PNG export; rarity fixed Sqrt (no active metric, §D) | Low | Axis metric choice if global metric added. |
| 20-row matrix (country/region, pop, built area/share, density, streets/numbered, pure exclusive, all rarity variants, len-wtd/gap, median/mean length, mean width, spread, wide %, L/W, network/density, residents/street, founded, sample unique, top shared) | partial | 22 rows; missing pure-exclusive count (share only), L/W, network density km/km², **sample unique + top shared streets** (not in cities-lab); best=max highlight retained (A6); CSV export added | Medium | Add L/W + network-density rows (derivable); unique/shared need city-file merge or accept profile link. |
| City header → modal | exists | Header/chips link to profile | — | — |
| Country compare (new) | exists (new) | ≤4 countries radar + 9-row matrix, URL state | — | — |
| PS/IL: always rendered, subject to min-streets | partial | Ch.7 fixed all-localities view; Lab PS table filterable but Explore link broken (A2) | Medium | Fix A2. |
| PS/IL 3 columns (IL / PS Hebrew-majority / PS Arab-majority) × 12 metric rows | partial | Ch.7 table: PS groups only (arab/jewish/mixed) × localities, script %, native/within-group/IL-pool rarity, IL overlap; IL medians in prose. Missing rows: total named streets, within-group exclusive %, median length, median width, median wide %, median built density, median founded; no IL column | **High** | Extend builder ilps groups with the 7 missing medians + IL row; render 3-col table. Data is in country files. |
| PS locality chips → modal; mixed/disputed listed separately | exists | All-PS-localities table linked to profiles, Jerusalem mixed/disputed, group column | — | — |
| Classification-rule explanation; scores-unchanged + script-not-population caveats | exists | Ch.7 prose/caveats + Lab table caveat + Method section | — | — |
| Explorer 5 column presets, 37 columns | exists | Same 5 presets; 37 columns (43 defs incl. PS + duplicates `mean_rarity`/`rarity`); column picker added; virtualized | — | Dedupe mean_rarity/rarity; add p25/p90 width columns (G). |
| PS badge beside city names | exists | Badge + tooltip in Lab table | — | Also on PS city profile (D). |
| Filters: region, era, folded text, width-only (+global country/min/metric) | partial | Region/country-multi/min/era/text/width-only all present; metric is column choice, not filter | Low | Accept. |
| Sortable columns (except spread), rank by rarity in scope, showing X of Y, row→modal, per-row compare toggle | partial | All columns sortable incl. spread (string sort — misleading); rank in filtered scope; count shown; **row click does not open profile** (name link only); compare toggle ✓ | Low | Make spread sort by p90 numeric or unsortable; row click → profile. |
| 250-row cap + Show all | exists (better) | Virtualized scrolling over all filtered rows | — | — |
| CSV export all filtered rows, active preset, filename country+preset; PS extra columns (group, group source, script %, IL overlap, IL-pool rarity) | partial | CSV all filtered, active columns, filename `wsr-cities-<cc>-<preset>.csv`; PS columns: group, he/ar script %, IL overlap, within-group, IL-pool — **group_source missing** | Low | Add group_source to cities-lab PS fields + PS_COLUMNS. |
| Methodology boxes 1–3 | partial | See §L | High | §L |
| Expandable per-country dataset table + direct `data/countries/<CC>.json` links | partial | Method coverage table 6 cols (country/cities/incidences/distinct/founded %/width %), sort 4 keys, not expandable; **no JSON links**; missing median built area/length, mean width+coverage detail, mean Sqrt/IDF | High | §L |

## L. Methodology, open data, attribution (audit §2.9, §6.8)

| Old feature | Status | Evidence | Severity | Small-fix suggestion |
|---|---|---|---|---|
| Box 1: Overture, 250 m grid, built-up area, dual-carriageway correction, inclusion rules, nested-locality removal | partial | Method: city definition + thresholds + normalization; 250 m grid only implied via built area metric explain; dual-carriageway + nested-locality absent | Medium | Port old copy into Method (it's in `assets/tab-cities.js`). |
| Box 2: Sqrt / Norm-IDF / Log / Boulevard Gap / scaling formulas | partial | Sqrt formula + gap in prose; Norm-IDF/Log named without formulas; scaling exponent explained in ch.4 without formula | Medium | Formula lines in Method; fix gap sign (A1). |
| Box 3: MS ML widths, drop version, 250 m join, Z17 floor, coverage gaps, ODbL, Wikidata P571/P1249 | partial | ML + ODbL + artifact sentence; drop version (`ms_road_detections_drop` in source), join, Z17, named gaps, P571/P1249 codes absent | High | Port old copy + render coverage-gap audit (J). |
| Direct JSON access per country | **missing** | Only derived city JSON download + GitHub repo link; at cutover `data/` is not in the deployed artifact (CUTOVER: dist = app indexes), so old `data/countries/<CC>.json` URLs break | **High** | Link raw GitHub data files from Method/country profile, or ship country JSONs; decide before cutover. |
| Coverage/missingness at point of use | exists (improved) | Caveats on Atlas/Lab/Stories/Method; founded/width coverage stated | — | — |
| Citation / share link | exists (new) | Copy citation + share buttons Atlas/Lab/compare/stories/profiles | — | — |

## M. Acceptance recommendation

**Blockers before cutover** (must-preserve losses or wrongness):
1. A1 cliché-gap sign explanations (wrong teaching on Atlas/Lab).
2. ML hallucination/coverage-gap audit tables (§J/§L) — audit §6.7 must-preserve, currently one sentence.
3. Prestige bubble + asymmetric tables + IT honours (§J), or explicit owner decision to demote to ch.3 bars.
4. PS/IL 12-metric three-column table (§K) — phase-3 absorption is partial; fix A2 link with it.
5. Method long-form + direct per-country JSON access (§L) — phase-4 promise; old data URLs break at cutover otherwise.
6. Commit the phase-4 tree; reconcile README/CUTOVER (A7); verify legacy hashes incl. prefixed anchors (§D).

**Should-fix, cheap** (data already shipped): country scorecard/rankings/scaling table (§E/G/H — one component), theme stacked-DNA + lexicon filter + gender toggle (§F), length-by-tier on country profile, PS fields on city profile, Atlas fly-to from profile + footprint buttons, L/W atlas layer, lat/lon + muni metrics, era split in Distributions, p25/p90 table columns, render IT/length-extremes/people data already computed.

**Droppable with explicit sign-off**: choropleth, globe, lat/lon gradient exhibit (if Lab lat/lon axes land), quantile-profile grouped bars (distributions equivalent), Sqrt-vs-IDF country scatter (if country table lands), 29 camera presets (if country fly-to + reset land), KPI strips per tab (audit §6 demote), eight-tab IA itself.

Everything not listed as partial/missing above was verified present, in most
cases improved: global search, profiles with percentiles/peers, Atlas
footprint (name+concept), Lab scatter/brush/distributions/table/CSV/PNG,
compare presets/radar/autocomplete/tray, numbered/age/cliché story coverage,
PS table fields + caveats, URL shareability, Umami, attribution.
