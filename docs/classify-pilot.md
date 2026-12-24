# Classify pilot — street-name categories with Gemini Decision 2 (#11)

Status: **prepared, not run.** Running needs a `GEMINI_API_KEY` (paid tier;
the free tier is for prototyping) and explicit approval. Budget cap: **$5
hard stop** in the runner, regardless of estimates.

## Why a pilot before the full run

Classifying all ~4M unique normalized names would cost roughly $20 at
$0.10/1M input tokens. The pilot spends well under $5 to answer the prior
question: is the classification *good enough* — per category, per script,
per frequency — and at what confidence threshold can it be trusted without
human review?

## Taxonomy (13 categories, mutually exclusive)

Aligned with the existing 9 themes in `data/themes.json`, but splitting out
the analytically interesting cuts the themes merge: person (arts/science/
leaders themes are person-centric), flora vs fauna vs nature/cosmos,
event/date, and number/direction. `other` = clear referent outside the
taxonomy; `unknown` = referent not tellable from the name alone. Keeping
those two apart is itself a quality signal: a good classifier says
`unknown` on opaque surname-like names instead of guessing `person`.

| id | refers to | examples |
|---|---|---|
| person | a specific person | Via Giuseppe Garibaldi, רחוב דוד בן גוריון, улица Пушкина |
| place_geography | a named place/feature | Rue de Paris, Avenida Brasil, רחוב ירושלים |
| nature_cosmos | generic nature/celestial nouns | Sunset Boulevard, Rue du Soleil, רחוב הים |
| flora | trees/flowers/plants | Oak Avenue, Rue des Roses, רחוב האלון |
| fauna | animals/birds/insects | Eagle Street, Rue du Lion, רחוב האריה |
| religion_tradition | saints, houses of worship, faith concepts | San Martín, Rue de l'Église, רחוב התורה |
| abstract_ideal | values/concepts | Liberty Street, Rue de la Paix, רחוב העצמאות |
| civic_institution | institutions/urban functions/trades | School Road, Rue de la Gare, Bahnhofstraße |
| arts_culture | works/genres, not one person | Rue de la Musique, רחוב השירה |
| event_date | events, battles, calendar dates | Rue du 8 Mai, Avenida 9 de Julio, רחוב כ״ט בנובמבר |
| number_direction | numbers/ordinals/compass/positional | 5th Avenue, Rue du Nord, רחוב הצפון |
| other | clear referent, none of the above | — |
| unknown | referent not tellable from the name | — |

Full definitions and multilingual examples live in
`scripts/classify_pilot.py` (`CATEGORIES`) and are sent as the `criteria`
of each choice question, so what is documented is exactly what is asked.

## Sample

50,000 names, stratified by frequency (appears in 2 / 3–9 / 10+ cities)
and script group, deterministic hash sampling, with a floor per script so
rare scripts (Hebrew, Arabic, CJK, Hangul, Thai, Georgian…) are measured,
not just present. Source: `data/search/*.json` — shared names (≥2 cities,
594k unique keys). One-city exclusive names are not in the committed data;
they join the full run from the extraction cache, and the pilot's
frequency strata show whether rare names classify worse, which is the
risk that matters for them.

Why 50k and not the full $5 worth (~100k): the pilot runs the sample
**twice** to measure run-to-run agreement, and still lands around $0.50
estimated — leaving headroom to re-run after a taxonomy fix without
touching the cap. 50k gives per-category shares with sub-percent sampling
error and thousands of names in every major script/frequency cell.

## Benchmark (gold labels, independent of the model)

- Universal concepts + linked people from `data/themes.json`
  (Wikidata-backed), mapped theme → category. The `nature` theme is
  excluded from gold because it mixes cosmos and wildlife.
- A hand-labeled seed set for categories the themes cover poorly
  (fauna, number/direction, event/date).

Benchmark names are classified in the same run, so accuracy is measured
on exactly the production prompt. Known limitation: concept gold is
biased toward frequent, well-known names — accuracy there is an upper
bound; the sample's confidence/unknown rates by stratum are the
counterweight for rare names.

## Quality metrics (`evaluate` command)

- Overall accuracy on the benchmark.
- Per-category precision / recall / F1 with support counts.
- Top confusion pairs (gold → predicted).
- Confidence calibration: accuracy by confidence bucket, expected
  calibration error (ECE), and accuracy-vs-coverage at thresholds
  0.5 / 0.7 / 0.85 / 0.95 — this picks the auto-accept threshold.
- `other` + `unknown` share and low-confidence (<0.7) share on the sample.
- Breakdowns by script group and frequency stratum (mean confidence,
  unknown share).
- Run-to-run agreement between the two pilot runs.

Suggested go/no-go bar for the full run: benchmark accuracy ≥ 0.90,
no major category F1 < 0.80, ECE ≤ 0.05, agreement ≥ 0.95, and an
auto-accept threshold covering ≥ 80% of names at ≥ 0.95 accuracy.
Below the bar: fix taxonomy/definitions on the confusion pairs and
re-run the pilot (still inside the $5 cap) before spending on 4M names.

## Runner and budget safety

`scripts/classify_pilot.py run --run` (dry-run by default):

- Batches of ≤1,000 choice questions per Decisions API request; shared
  instructions billed once per request.
- Pre-batch budget check against the $5 cap using estimated tokens;
  actual input-token usage from the API response is charged to the
  ledger and printed after every batch. The runner stops before any
  batch that could cross the cap.
- JSONL checkpoint per run (`data/classify_pilot/results_run{N}.jsonl`),
  resumable: already-classified names are skipped.
- No API key in the repo; `GEMINI_API_KEY` from the environment only.

## Commands

```
python scripts/classify_pilot.py sample     # sample.csv + benchmark.csv
python scripts/classify_pilot.py estimate   # cost estimate, no API call
python scripts/classify_pilot.py run --dry-run
GEMINI_API_KEY=... python scripts/classify_pilot.py run --run
python scripts/classify_pilot.py evaluate   # metrics -> evaluation.json
```

## Results and $5 expansion (2026-12-24)

Pilot (55,945 names x2): benchmark accuracy 0.892 raw / **0.920** after
correcting 175 gold-label errors (direction names), run-to-run agreement
**0.983**, ECE 0.029. At confidence >= 0.85 the benchmark keeps 86%
coverage at 94.9% accuracy — but on real shared names only ~47-50% of
labels reach 0.85, so confident coverage is much lower than classified
coverage. Labels below 0.85 are displayed as uncertain.

Expansion (`scripts/classify_expand.py`): single run, shared names not
yet classified, most frequent first, hard stop at **$5 total** including
the pilot's $1.28 paid portion (estimated cost reserved before each
batch, actual token cost charged after). Result: **214,931 additional
names, total pilot cost $4.9571**. Combined with the pilot sample,
267,584 of 594,084 shared name keys are classified (45.0%), covering
88.1% of shared-name city incidences; 127,888 keys / 49.0% of
incidences are confident (>= 0.85). The unclassified tail is mostly
2-3-city names; single-city names are still not in the committed data.

## Site integration

`scripts/build_name_categories.py` joins classifications onto normalized
name keys -> `data/name_categories.json` (5.3 MB; entries are
`[category_index, confidence_percent]`, plus provenance/coverage meta).
The app build (`app/scripts/build-indexes.mjs`) shards it lazily as
`categories/<shard>.json` (same sharding as the name index; largest
shard ~19 KB gzip) plus a 1 KB `categories-summary.json`, so first
paint is unchanged. Display: category badge with confidence on name
profiles, category distribution + filter on the Names page, provenance
in Method and the source registry (#39); `scripts/build_manifest.py`
adds the Gemini source and classification coverage to the manifest
(#37) on the next data build.

Merging with data/geometry rebuilds (e.g. `geometry-fix`): categories
are keyed by normalized name, not by city or geometry, so they survive
re-extraction for every key that still exists. Keys that vanish are
dropped at site-build time; new keys show "not classified yet" until a
future classification pass. No data files conflict: this branch adds
`data/name_categories.json` and touches no `data/search`, `data/countries`
or summary files. If both branches bump schema/metric versions, keep
the higher version; classification alone does not change any metric.

Full run (~$70) would classify the remaining ~326k shared keys plus
~3.4M single-city names from the extraction cache: coverage goes from
88% of shared incidences to effectively all names, but the marginal
names are the rarest and most opaque (lower confidence, more unknown),
so the visible gain is mainly completeness of the long tail, not a
different headline distribution.
