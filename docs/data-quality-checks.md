# Automated data-quality anomaly checks (#38)

Deterministic regression and anomaly checks run in the build/test pipeline via
[scripts/check_data_quality.py](../scripts/check_data_quality.py) before data is
published. Uses Python stdlib only and emits byte-deterministic outputs (no
wall-clock timestamps).

## Principles

1. **Deterministic & reproducible.** Identical inputs produce byte-identical
   `data/qa_report.json`, `data/qa_baseline.json`, and Markdown CI summaries.
2. **Actionable findings.** Every finding identifies the affected scope
   (`global` / `country` / `city`), `country`, `city_id` / `city_name` (when
   city-scoped), triggering `metric`, observed `value`, `threshold`, and (for
   diff checks) `baseline_value`, `delta`, and `delta_pct`.
3. **Severity tiers & CI gating.**
   - `error` — invariant violations, missing artifacts, cross-file drift, or
     severe regressions. Fails CI with exit code `1`.
   - `warn` — outliers, coverage gaps, or moderate shifts. Reported in the JSON
     artifact and CI summary, **non-blocking by default** (pass
     `--fail-on-warn` to fail on warnings too).
   - `info` — informational changes such as newly added countries.
4. **Auditable known exceptions.** Accepted findings live in
   [config/qa_exceptions.json](../config/qa_exceptions.json) with reason,
   reference, review date, optional release expiry, and `max_severity`. A `warn`
   exception can **never** waive an `error` finding.
5. **Coordinated with #8, #34, and #37.**
   - **#8** — enforces `built_area_km2 <= muni_area_km2`, `vast_territory` flag
     consistency (with 1dp rounding tolerance around `0.2%`), street-length
     outlier/shift thresholds, and the Finland CNN road-width guard.
   - **#34** — live re-evaluates `data/city_quality.json` against
     `scripts/build_city_quality.py` (global, per-country, and per-city parity)
     and tracks warn-caveat share spikes against the baseline.
   - **#37** — verifies `data/manifest.json` matches `data/summary.json` and
     supports diffing against `data/manifests/*.json` when no full baseline is
     present.
6. **No schema/metric bump.** `SCHEMA_VERSION` and `METRIC_VERSION` remain `2`.

## Check catalog & thresholds

| Category | Check IDs | Key thresholds |
|---|---|---|
| `schema` | `schema.missing_artifact`, `schema.missing_summary_fields`, `schema.missing_city_fields`, `schema.cross_file_mismatch`, `schema.missing_optional_metadata_spike`, `schema.exception_expired` | Global missing pop/region: warn `>= 2.5%`, error `>= 10%`. Country (`>= 20` cities) missing pop: warn `>= 20%`, error `>= 50%` (capped at warn when `include_null_pop` is enabled). Missing region: warn `>= 25%`, error `>= 60%`. Live parity check on `data/city_quality.json`. |
| `duplicates` | `duplicates.country_code`, `duplicates.city_id`, `duplicates.search_index_duplicate_city`, `duplicates.exact_coordinate`, `duplicates.close_city_name` | Duplicate country codes, city IDs (within/across countries), and search indices are `error`. Exact coordinate overlap (rounded to 4dp, ~11 m) and same `(country, name, region)` within `< 2.0 km` (excluding exact-coord pairs) are `warn`. |
| `count_changes` | `count_changes.country_missing`, `count_changes.country_added`, `count_changes.global_cities`, `count_changes.global_streets`, `count_changes.country_cities`, `count_changes.country_streets` | Global cities: warn `>= 2%`, error `>= 10%`. Global streets: warn `>= 3%`, error `>= 12%`. Country cities: warn `>= 10%` & `>= 3` (`>= 50%` & `>= 2` if `< 10` base), error `>= 25%` & `>= 5` (or drop to `0`). Country streets: warn `>= 15%` & `>= 200` (`>= 30%` if `< 1000` base), error `>= 35%` & `>= 500` (`>= 60%` if `50–999` base). |
| `rarity` | `rarity.bounds_violation`, `rarity.country_median_shift`, `rarity.country_cliche_gap_shift` | Bounds invariants (`0 <= pure_exclusive <= streets`, `rarity_sum_sqrt <= streets + 0.2`, means in `[0, 100]`, single-city countries `= 100`) are `error`. Country median rarity / cliché-gap shifts vs baseline: warn `>= 3.0 pts`, error `>= 8.0 pts` (`>= 5` / `>= 10` cities). |
| `geometry` | `geometry.built_exceeds_muni`, `geometry.vast_territory_flag_mismatch`, `geometry.country_median_street_length_high`, `geometry.city_median_street_length_high`, `geometry.country_median_street_length_shift`, `geometry.road_width_invariants`, `geometry.road_width_outlier` | Country median street length: warn `> 1,200 m`, error `> 2,500 m`. City median street length: warn `> 5,000 m`, error `> 12,000 m`. Country length shift vs baseline: warn `>= 20%` & `>= 80 m`, error `>= 50%` & `>= 250 m`. Road width invariants `[2, 45] m`, monotonic quantiles, `ms_road_segs >= 10`, FI `Kajaani`/`Muurame` CNN guard (`mean < 12 m`, `median < 15 m`). Width outlier warn: `< 3 m` or `> 25 m`. |
| `coverage` | `coverage.normalization_incomplete`, `coverage.zero_width_country`, `coverage.enrichment_coverage_drop`, `coverage.quality_warn_spike` | Missing normalization rules: `error`; partial: `warn`. Country `0.0%` width coverage: `warn`. Global enrichment drop: warn `>= 3 pts`, error `>= 10 pts` (country `>= 10` cities: warn `>= 10 pts`, error `>= 25 pts`). Global `city_quality` warn-caveat spike: warn `>= 3 pts`, error `>= 10 pts` (country `>= 10` cities: warn `>= 15 pts`, error `>= 30 pts`). |

## Baseline & input formats

- **`data/qa_baseline.json`** (`baseline_version = 1`): compact (~127 KB)
  deterministic snapshot containing global and per-country counts, rarity
  medians, street lengths, built share, enrichment coverage, and #34
  warn-caveat counts.
- **`load_baseline()`** also accepts historical `data/summary.json` (global +
  per-country, without warn-caveat counts) and `data/manifest.json` /
  `data/manifests/*.json` (global coverage only).
- Supports both plain `data/countries/<CC>.json` / `data/search/<CC>.json` and
  chunked `.json.partNN` files (plain file wins if both exist).

## Known exceptions (`config/qa_exceptions.json`)

Each entry contains:

- `id` — unique kebab-case identifier
- `check` — exact `check_id` from the catalog above
- `scope` — object restricting `country`, `city_id`, `city_name`, and/or
  `metric` (scalar string or list of strings)
- `max_severity` — `"warn"` or `"error"` (never waives severer findings)
- `reason` — factual rationale
- `issue` — issue or doc reference (e.g. `"#8"`, `"#34"`, `"README.md"`)
- `reviewed_at` — ISO date last reviewed
- `expires_after_release` — optional Overture release string; emits
  `schema.exception_expired` (`warn`) when a newer release runs

Invalid exception configs (unknown checks, duplicate IDs, bad scope keys, empty
reasons) fail fast with `ValueError`. Unmatched exceptions are surfaced in
`summary.unused_exception_ids` so stale waivers get cleaned up.

## CLI & CI usage

```bash
# Run checks against default data/qa_baseline.json and config/qa_exceptions.json
.venv/bin/python scripts/check_data_quality.py --report data/qa_report.json

# Write a Markdown CI summary (appends if path == $GITHUB_STEP_SUMMARY)
.venv/bin/python scripts/check_data_quality.py \
  --report data/qa_report.json \
  --summary-md "${GITHUB_STEP_SUMMARY:-/tmp/qa_summary.md}"

# Compare against an older summary or manifest snapshot
.venv/bin/python scripts/check_data_quality.py \
  --baseline data/manifests/2026-12-22-132b3a1f.json

# Refresh baseline after static checks pass with 0 active errors
.venv/bin/python scripts/check_data_quality.py --write-baseline --report data/qa_report.json

# Treat active warnings as failures
.venv/bin/python scripts/check_data_quality.py --fail-on-warn
```

In `.github/workflows/update-data.yml`, checks run after enrichments and before
`pytest` and commit/deploy. On a clean data refresh, `data/qa_baseline.json`
advances to the newly published snapshot and `data/qa_report.json` is
regenerated against it.
