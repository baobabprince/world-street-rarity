# Data-quality baseline — 2026-12-22

Baseline recorded at the start of the data-quality phase (#8, #34–#39),
before any metric or pipeline change. Later stages diff against this.

- Code revision: `132b3a1fe9c24fb745916fc4c89e6f35eb02e7a8`
- Dataset version: `2026-12-22+overture.2026-11-18.0` (schema v1, metric v1)
- Countries & territories: 239
- Cities: 24,694
- City street incidences: 9,348,551
- Cities with founding year: 10,724 (43.4%)
- Cities with road width: 23,507 (95.2%)
- Sources: Overture 2026-11-18.0; Microsoft road detections 2025.04.28; Wikidata (unpinned)
- Thresholds: population ≥ 10,000, streets ≥ 20, named streets ≥ 5; default metric `sqrt`
- Small samples: 159 countries with <30 cities, 115 with <10 (see #36)

## Known anomalies carried into this phase (#8)

Lowest median built share (rural polygon bloat candidates):

- GL Greenland: median built share 0.0%, median street 254.4 m, 5 cities
- SJ Svalbard and Jan Mayen: median built share 0.0%, median street 397.7 m, 1 cities
- LY Libya: median built share 0.1%, median street 1550.2 m, 21 cities
- ML Mali: median built share 0.1%, median street 1439.7 m, 8 cities
- SS South Sudan: median built share 0.1%, median street 1460.1 m, 5 cities

Machine-readable twin: `data/manifest.json` (history in `data/manifests/`).
