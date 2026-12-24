# Geometry fix pilot (#8) — 2026-12-23

Branch `geometry-fix`, local only, not pushed or published. Baseline:
`docs/data-quality-baseline.md` (239 countries, 24,694 cities, metric v1).

## What changed

- `scripts/extract_overture.py`: street aggregation is scoped to the active
  urban core. A 250m cell is active with >=2 distinct street names or >=3
  segments; segments whose midpoint cell is within a 500m (2-cell) buffer
  of an active cell are kept, the rest (rural highway spans inside huge
  administrative polygons) are dropped before per-name length aggregation.
  The older built-area cell rule (>=2 names OR >=300m) is deliberately not
  reused for activity: one long rural segment contributes its whole length
  to its midpoint cell and would self-activate. Built-area computation is
  unchanged, so `built_share_pct` stays comparable with the baseline.
- Vast territories (`muni_area_km2 > 25,000` and built share < 0.2%) are
  flagged `vast_territory` in the cities cache and city output, not
  dropped — the town is real, only its polygon is not municipal.
  Country summaries gain `vast_territory_cities`.
- Cache versions bumped: cities v4, streets v5, lang pairs v5.
  `scripts/extract_batch.py` applies the same core filter and cache
  versions so it cannot poison the cache with old-geometry rows.
- `SCHEMA_VERSION` and `METRIC_VERSION` bumped 1 -> 2 in
  `scripts/build_manifest.py`. The committed `data/manifest.json` still
  describes the published v1 dataset until a full rebuild is approved.

## Pilot results (re-extracted from Overture 2026-11-18.0)

Before = published data; after = core-scoped extraction + `process_country`.

| Country | Cities | Median street m | Mean street m | City streets | Median rarity (sqrt) | Median built share |
|---|---|---|---|---|---|---|
| BO | 107 -> 69 | 1488.2 -> 533.6 | 4111.0 -> 768.2 | 19,352 -> 17,001 | 78.2 -> 67.8 | 0.4% -> 0.5% |
| HN | 25 -> 23 | 1462.0 -> 1023.2 | 3812.9 -> 1309.1 | 1,858 -> 1,762 | 89.2 -> 88.0 | 1.1% -> 1.1% |
| NI | 44 -> 35 | 1274.3 -> 858.7 | 4309.0 -> 1075.0 | 1,316 -> 1,082 | 85.2 -> 85.4 | 0.8% -> 0.8% |

Segments kept: BO 93.9%, HN 96.3%, NI 93.0%. The dropped segments are few
but very long, hence mean street length collapses while medians fall less:
in HN/NI towns only a handful of non-numbered names survive normalization
and the median name is a real avenue crossing a sprawling town.

Vast-territory flags in pilot: BO 3 (Concepción, San Ignacio de Velasco,
Charagua), HN 0, NI 0.

Side-effect check on a locality-polygon country: IL kept 99,011/99,112
segments (99.9%), so normal countries barely move.

### City loss is the main tradeoff

BO loses 38/107 cities, NI 9/44, HN 2/25. Dropped BO cities had a median
of 29 named streets before (median street 3,738m — mostly rural caminos);
after core scoping they fall below the inclusion thresholds
(>=20 total / >=5 named). Example: Inquisivi keeps 7 core names with a
sane 319m median, but is excluded. Options before expanding:

1. Expand as-is: rural municipalities disappear from the atlas.
2. Relax inclusion thresholds for core-scoped extraction (metric change,
   affects all countries).
3. Soften activity to >=2 segments/cell: BO 75 cities, HN 24, NI 37,
   medians 551/1094/786m (measured). Retains more cities, slightly
   weaker rural filtering. A 750m buffer was also measured and was not
   better (BO 70, HN 24, NI 38; medians 571/1118/871m).

## Density clustering (DBSCAN) comparison — 2026-12-23

`scripts/pilot_core_compare.py` rebuilds the joined segments from the local
cache and scores each filter through the real `process_country` pipeline
(so city counts, medians and rarity are exactly comparable). DBSCAN is
implemented in the script (weighted, grid-hashed; no new dependency).
Variants measured: endpoint DBSCAN at eps 200/300/500m, min_samples 3/5/10,
largest-cluster-only vs multi-cluster, both-endpoints vs midpoint keep
rules; building-centroid DBSCAN (Overture buildings, bbox columns only,
50m cells) at eps 200/300/500m. Full numbers in
`.cache/pilot_core_compare.json`; the informative rows:

| Method | BO cities / med / mean | HN cities / med / mean | NI cities / med / mean | IL segs kept |
|---|---|---|---|---|
| none (published) | 107 / 1488 / 4111 | 25 / 1462 / 3813 | 44 / 1274 / 4309 | 100% |
| grid (current pilot) | 69 / 534 / 768 | 23 / 1023 / 1309 | 35 / 859 / 1075 | 99.9% |
| grid_soft (>=2 segs/cell) | 75 / 551 / 872 | 24 / 1094 / 1683 | 37 / 786 / 1303 | 99.9% |
| DBSCAN endpoints eps300 m5, largest | 57 / 480 / 671 | 18 / 972 / 1107 | 26 / 642 / 802 | 94.3% |
| DBSCAN endpoints eps500 m10, multi | 58 / 535 / 749 | 20 / 956 / 1151 | 29 / 656 / 877 | 99.4% |
| DBSCAN endpoints eps500 m3, multi-low, mid500 | 71 / 564 / 852 | 24 / 1031 / 1788 | 36 / 841 / 1169 | 99.9% |
| DBSCAN buildings eps300 m20, buf250 | 85 / 596 / 1053 | 25 / 1185 / 2322 | 39 / 883 / 1671 | 97.9% |
| DBSCAN buildings eps200 m10, buf250 | 79 / 588 / 1014 | 25 / 1185 / 2048 | 39 / 883 / 1532 | 97.4% |
| DBSCAN buildings eps300 m100, buf250 | 73 / 544 / 872 | 24 / 1318 / 1834 | 38 / 850 / 1296 | 93.2% |
| hybrid grid_soft AND buildings eps300 m20 | 69 / 544 / 841 | 24 / 1018 / 1645 | 34 / 804 / 1163 | 97.8% |

Median rarity
moves little under every method (BO 65–73 vs 78 published; HN 88–91 vs 89;
NI 85–94 vs 85).

Findings:

- **Endpoint DBSCAN with strict settings filters hardest** (lowest medians
  and means) but loses the most cities — worse than the grid on retention
  (BO 57–58 vs 69, NI 26–29 vs 35) and it also cuts 6–15% of segments in
  IL, i.e. it bites normal locality-polygon countries too. Sparse towns
  have endpoints further apart than eps, so density clustering on street
  endpoints punishes exactly the poorly-mapped places.
- **Softening endpoint DBSCAN** (eps500, min_samples 3, keep every cluster
  with >=10 endpoints, midpoint-within-500m keep rule) lands almost exactly
  on the grid rule: BO 71 vs 69 cities, HN 24 vs 23, NI 36 vs 35, medians
  within ~6%, IL 99.9% kept. It is the grid rule with a rounder shape, not
  a better tradeoff.
- **Building-centroid DBSCAN retains the most cities** (BO 85, HN 25/25,
  NI 39 — better than grid_soft everywhere) and breaks the
  streets-filtering-streets circularity, but filters rural length weakest:
  means stay 1,014–2,322m vs grid_soft's 872–1,683m. Dispersed rural
  settlement (buildings along caminos) forms valid density clusters, so
  the long rural names survive. IL keeps 97.4–97.9% of segments — a real
  bite in a normal country, unlike the grid's 99.9%.
- Building download is feasible but not free: bbox columns only, row
  groups pruned by city segment bboxes — BO 101MB, HN 44MB, NI 39MB,
  IL 25MB for the pilot, plus polygon assignment. A 239-country expansion
  would add a buildings fetch of similar order to the segment fetch.

**Recommendation:** no DBSCAN variant dominates the grid rule. If city
retention is the priority, building DBSCAN eps200–300 is the best
retention/filtering compromise and the only non-circular option, at the
cost of weaker rural filtering (especially HN/NI means) and a buildings
download in the pipeline. If filtering strength and IL-style
do-no-harm matter more, grid_soft (or its DBSCAN twin, eps500 m3
multi-low mid500) is the better expansion candidate. Neither a denser
building threshold (eps300 m100: BO 73 cities but HN median worsens to
1318m and IL drops to 93.2% kept) nor a hybrid (grid_soft AND building
core: retention back down to grid levels, BO 69 / NI 34) beats both
parents.

## Weighted grid+buildings comparison — 2026-12-23

Continuous weighting instead of the binary AND hybrid, scored through the
same pipeline (`scripts/pilot_core_compare.py weighted`). Variants: per-cell
score `w*min(segs/3,1) + (1-w)*min(buildings/50,1)` at w=0.3/0.5/0.7 and
thresholds 0.34/0.5 (+500m buffer); rescue (soft grid plus 1-segment cells
with >=10/20/40 buildings); validate-borderline (>=3 segs always, 2-seg
cells need >=10 buildings, 1-seg >=40); union (soft grid OR building core);
and per-city fallback (soft grid normally, building core only for cities
that would fall below 20 distinct street names under the grid).

| Method | BO cities / med / mean | HN cities / med / mean | NI cities / med / mean | IL segs kept |
|---|---|---|---|---|
| grid_soft (parent) | 75 / 551 / 872 | 24 / 1094 / 1683 | 37 / 786 / 1303 | 99.9% |
| DBSCAN buildings eps300 (parent) | 85 / 596 / 1053 | 25 / 1185 / 2322 | 39 / 883 / 1671 | 97.9% |
| weighted w70 t50 | 76 / 565 / 874 | 24 / 1095 / 1898 | 39 / 868 / 1250 | 99.9% |
| weighted w50 t50 | 75 / 564 / 874 | 24 / 1124 / 1898 | 39 / 853 / 1291 | 99.9% |
| rescue_b40 | 77 / 584 / 918 | 24 / 1100 / 1915 | 40 / 896 / 1297 | 100% |
| validate_borderline | 76 / 565 / 875 | 24 / 1061 / 1898 | 39 / 894 / 1268 | 99.9% |
| union grid_soft OR buildings | 87 / 613 / 1090 | 25 / 1185 / 2322 | 41 / 928 / 1780 | 100% |
| **fallback_union (min 20 names)** | **86 / 592 / 909** | **24 / 1094 / 1683** | **38 / 804 / 1305** | **100%** |
| fallback_union40 | 87 / 612 / 1010 | 25 / 1091 / 1652 | 41 / 883 / 1671 | 100% |

Findings:

- **Pure per-cell weighting does not beat both parents.** At threshold 0.5
  it matches grid_soft's means in BO/NI and retains like buildings in NI
  (39 cities, mean 1250-1291m), but BO retention stays at grid level
  (75-76) and HN means worsen to ~1898m under every weight — building
  density validates dispersed HN settlement cells the grid had dropped.
  Threshold 0.34 retains a little more (BO 78-80) at building-like means.
  The weight mostly slides along the same retention/filtering frontier.
- **Rescue/validate/union** also slide along the frontier: union retains
  the most cities anywhere (87/25/41) but at building-parent means.
- **Per-city fallback breaks the frontier.** fallback_union retains
  86/24/38 cities — more than grid_soft everywhere (+11 BO, +1 NI), one
  more than buildings in BO and one fewer in HN/NI — with means
  essentially at grid_soft level (909/1683/1305 vs 872/1683/1303) and
  IL untouched (100% kept, vs buildings' 97.9%). Strong filtering applies
  to cities that survive it; the building core only rescues cities the
  grid would have excluded entirely. Raising the fallback trigger to 40
  names retains 87/25/41 (HN then beats both parents) but BO/NI means
  climb back to building-parent level, so min-20 is the balanced point.

**Updated recommendation:** expand with fallback_union (soft grid +
building-core fallback below 20 street names). It needs the buildings
download, but only as a rescue path; a city with no building data simply
keeps the grid result. Metric v2 either way.

## Download cost measured

Cold cache, per country (division cache + segment fetch + extract):
HN ~3 min (~93MB), NI ~2.5 min (~50MB divisions + segments),
BO ~6 min (~131MB divisions + segments). Warm-cache re-extract is
3-9s per pilot country. Segment/division row groups are shared across
neighbouring countries, so a full 239-country expansion should use
regional division caches and parallel workers rather than 239 cold
per-country runs; sequential cold runs at pilot rates would be many
hours. Note: direct DuckDB S3 reads fail behind this environment's
proxy; the pilot used the local-cache path in `scripts/overture_fast.py`
(requests-based range downloads), which works.

## Decision needed

Approve expansion scope (all countries for metric consistency, or
spatial-mode countries only with a documented metric split) and the core
method (recommended: fallback_union; alternatives grid_soft vs building
DBSCAN eps200–300), and only then merge/publish. Nothing in `data/` was
changed by the pilot.
