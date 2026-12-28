# City-level data quality & coverage profile (#34)

Transparent, deterministic data-completeness and coverage profile generated for
every city in World Street Rarity (`data/city_quality.json`, `profile_version = 1`).

## Principles

1. **No opaque 0–100 composite score.** Seven independent dimensions and thirteen
   structured caveat codes are reported directly so users can see *what* is thin or
   missing instead of decoding a single weighted number.
2. **Strictly separate from rarity.** Coverage indicators are never folded into
   rarity scores, percentiles, or rankings. `SCHEMA_VERSION` and `METRIC_VERSION`
   remain `2`; `data/countries/*.json` and `data/summary.json` are untouched.
3. **Missing data ≠ low score.** Every dimension defines an explicit `missing`
   status rendered in the UI as **No data** (distinct dashed styling). In
   particular, `population <= 0` (143 fallback localities lacking population
   metadata) is treated as **missing population**, never `0`, and missing road
   width (`mean_width_m` or `ms_road_segs` missing / `<= 0`) is never `0 m` or
   `thin`.
4. **Deterministic & reproducible.** `data/city_quality.json` contains no
   wall-clock timestamps. Countries are sorted by ISO code, cities by `(cc, id)`.
   Running the generator twice on the same inputs produces byte-identical output.
5. **Single canonical specification.** Rules live in
   [scripts/build_city_quality.py](../scripts/build_city_quality.py) and are
   mirrored verbatim in
   [app/src/lib/cityQuality.ts](../app/src/lib/cityQuality.ts), guarded by a
   cross-language parity test in
   [app/src/lib/cityQuality.test.ts](../app/src/lib/cityQuality.test.ts).

## Dimensions

| Dimension | Inputs | Statuses & exact rules |
|---|---|---|
| `street_sample` | `streets`, `pop_per_street`, `population` | `missing` if `streets` is null/non-finite/`< 0`; `very_sparse` if `streets < 50` or (valid `population > 0` and `pop_per_street > 5000`); `sparse` if `streets < 200` or (valid `population > 0` and `pop_per_street > 2000`); `moderate` if `streets < 500`; else `dense`. |
| `geography` | `built_area_km2`, `muni_area_km2`, `built_share_pct`, `vast_territory` (plus country `area_mode` as `boundary_source`) | `missing` if `built_area_km2`, `muni_area_km2`, or `built_share_pct` is null/non-finite or area `<= 0`; `vast_territory` if `vast_territory` is true; `sprawling` if `built_share_pct < 5.0`; `mixed` if `built_share_pct < 25.0`; else `compact`. |
| `metadata` | `population`, `built_area_km2`, `muni_area_km2`, `region` | Checks `population > 0`, `built_area_km2 > 0`, `muni_area_km2 > 0`, and non-empty trimmed `region`. `missing` if all 4 missing; `partial` if 1–3 missing; else `complete`. |
| `road_width` | `mean_width_m`, `ms_road_segs` | `missing` if `mean_width_m` or `ms_road_segs` is null/non-finite or `ms_road_segs <= 0`; `thin` if `ms_road_segs < 100`; `moderate` if `ms_road_segs < 500`; else `dense`. |
| `founding_year` | `founded_year`, `founded_type` | `missing` if `founded_year` is null/non-finite (negative ancient years like `-753` are valid); `earliest_record` if `founded_type == 'earliest_record'`; else `present`. |
| `normalization` | `config/countries.json:languages`, `config/languages.json` | Country-level rule check summing lengths of `prefixes`, `suffixes`, `fused_prefixes`, and `fused_suffixes` across configured languages. `missing` if no country config, no languages, or 0 affix rules; `partial` if any configured language lacks a rule dict; else `configured`. Per-street match provenance is tracked separately in #35. |
| `comparison_pool` | `summary.countries[].cities_count` | `missing` if country city count is null/non-finite/`<= 0`; `single_city` if `== 1`; `small_pool` if `< 20`; else `adequate`. |

## Caveat codes

| Index | Code | Severity | Trigger |
|---:|---|---|---|
| 0 | `very_small_street_sample` | `warn` | `0 <= streets < 50` |
| 1 | `small_street_sample` | `info` | `50 <= streets < 200` |
| 2 | `sparse_osm_for_population` | `warn` | Valid `population > 0` and `pop_per_street > 2000` |
| 3 | `vast_territory_boundary` | `warn` | `geography == 'vast_territory'` |
| 4 | `low_built_share_boundary` | `info` | `geography == 'sprawling'` |
| 5 | `missing_population` | `warn` | `'population'` in `metadata.missing_fields` |
| 6 | `missing_metadata` | `info` | Any of `built_area`, `muni_area`, `region` in `metadata.missing_fields` |
| 7 | `missing_road_width` | `info` | `road_width == 'missing'` |
| 8 | `thin_road_width_sample` | `warn` | `road_width == 'thin'` |
| 9 | `missing_founding_year` | `info` | `founding_year == 'missing'` |
| 10 | `missing_normalization_rules` | `warn` | `normalization` in `('missing', 'partial')` |
| 11 | `single_city_country` | `warn` | `comparison_pool == 'single_city'` |
| 12 | `small_country_pool` | `warn` | `comparison_pool == 'small_pool'` |

## Artifact format & regeneration

- **Path:** `data/city_quality.json` (1,835,268 bytes for `2026-12-24+overture.2026-11-18.0`, under the 2.8 MB push limit so no `.partNN` chunking is required).
- **Encoding:**
  - `status_tables`: ordered status arrays per dimension.
  - `caveat_codes`: ordered caveat code list (indices 0–12 above).
  - `global`: dataset-wide counts per dimension status and caveat code.
  - `countries`: per-country context (`area_mode`, `languages`, `missing_languages`, `affix_rules`, `multilingual_tags`, `cities`) plus per-country dimension and caveat counts.
  - `cities`: `{ fields: ["cc","id", ...7 dimensions, "caveats"], rows: [...] }` where dimension values are 0-based indices into `status_tables[dimension]` and `caveats` are 0-based indices into `caveat_codes`.
- **Command:**
  ```bash
  .venv/bin/python scripts/build_city_quality.py
  ```
- **CI/Pipeline:** Runs in `.github/workflows/update-data.yml` after Wikidata founding-year and Microsoft ML road-width enrichments, and before tests.
- **Chunked inputs:** Supports both plain `data/countries/<CC>.json` and `.json.partNN` chunks (plain file wins if both exist, matching `app/scripts/build-indexes.mjs`).

## Snapshot summary (`2026-12-24+overture.2026-11-18.0`)

- **Coverage:** 239 countries & territories, 24,402 cities
- **Cities with no caveats:** 4,370 (17.9%)
- **Cities with ≥1 `warn` caveat:** 4,789 (19.6%)
- **Dimension breakdown:**
  - `street_sample`: 4,009 `dense`, 7,209 `moderate`, 9,493 `sparse`, 3,691 `very_sparse`, 0 `missing`
  - `geography`: 10,364 `compact`, 6,365 `mixed`, 7,528 `sprawling`, 145 `vast_territory`, 0 `missing`
  - `metadata`: 24,129 `complete`, 273 `partial` (143 missing `population`, 178 missing `region`), 0 `missing`
  - `road_width`: 20,579 `dense`, 2,524 `moderate`, 151 `thin`, 1,148 `missing`
  - `founding_year`: 9,717 `present`, 872 `earliest_record`, 13,813 `missing`
  - `normalization`: 24,402 `configured`, 0 `partial`, 0 `missing`
  - `comparison_pool`: 23,579 `adequate`, 781 `small_pool`, 42 `single_city`, 0 `missing`

## Related issues

- **#8** — Urban-core geometry fix & `vast_territory` flag (closed; inputs this profile exposes).
- **#35** — Multilingual normalization audit & per-street match provenance (future follow-up beyond country-level rules here).
- **#37** — Reproducible dataset manifest (`data/manifest.json`, supplies `dataset_version`).
- **#38** — Automated data-quality anomaly checks (builds on `data/city_quality.json` history/diffs).
- **#39** — Metric source registry (`observed` / `modeled` / `derived` provenance & `No data` convention).
