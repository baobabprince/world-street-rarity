/** Metric registry: every numeric city field the Atlas/Lab can plot,
 *  colour, sort or export — label, unit, formatting, plain-language
 *  explanation, a sensible colour domain, and provenance (#39): where
 *  the value comes from, whether it is observed / modeled / derived,
 *  how it is calculated, how much of the dataset it covers, and what
 *  it does not measure. Source versions are NOT hard-coded here; they
 *  come from the dataset manifest (#37) via provenanceSummary(), so a
 *  data refresh updates every label at once. Domains are fixed,
 *  documented scales (not per-filter), so colours stay comparable
 *  across views and shared links. */

export type SourceId = 'overture' | 'microsoft' | 'wikidata' | 'gemini';
/** observed = recorded in the source; modeled = ML estimate;
 *  derived = computed by this project's pipeline from source data. */
export type MetricKind = 'observed' | 'modeled' | 'derived';

export interface MetricProvenance {
  sources: SourceId[];
  kind: MetricKind;
  /** how the value is obtained, one plain sentence */
  method: string;
  /** geographic / dataset coverage, plain words */
  coverage: string;
  /** manifest coverage field whose live % replaces stale hard-coded
   *  numbers when rendering (see coverageText) */
  coverageKey?: 'founded' | 'width';
  /** what the value does not measure / main caveat */
  limitations: string;
}

export interface SourceInfo {
  id: SourceId;
  name: string;
  short: string;
  license: string;
  /** substring identifying this source in manifest.sources[].name */
  manifestMatch: string;
  description: string;
}

/** The source registry (#39): every upstream source a displayed
 *  metric can trace back to. Versions/dates live in the manifest. */
export const SOURCE_REGISTRY: Record<SourceId, SourceInfo> = {
  overture: {
    id: 'overture', name: 'Overture Maps (incl. OpenStreetMap)', short: 'Overture/OSM',
    license: 'ODbL / CDLA-Permissive-2.0 (per theme)', manifestMatch: 'Overture',
    description: 'Street names and geometry, city boundaries and population, built largely on OpenStreetMap.',
  },
  microsoft: {
    id: 'microsoft', name: 'Microsoft ML road detections', short: 'Microsoft ML',
    license: 'ODbL', manifestMatch: 'Microsoft',
    description: 'Road widths detected by a machine-learning model from aerial imagery; estimates, not surveyed widths.',
  },
  wikidata: {
    id: 'wikidata', name: 'Wikidata', short: 'Wikidata',
    license: 'CC0', manifestMatch: 'Wikidata',
    description: 'Founding years, cross-language concepts and commemorated-person data, via live API enrichment.',
  },
  gemini: {
    id: 'gemini', name: 'Gemini Decision 2 (Google)', short: 'Gemini Decision 2',
    license: 'Model output; see Google terms', manifestMatch: 'Gemini',
    description: 'Street-name category classification (#11): what a shared name form refers to (person, flora, abstract ideal…), judged from the name alone with a confidence score.',
  },
};

/** The slice of the dataset manifest (#37) the registry renders from. */
export interface ManifestLike {
  dataset_version?: string;
  schema_version?: number;
  metric_version?: number;
  snapshot_date?: string;
  sources?: { name: string; version: string | null; license?: string; note?: string }[];
  coverage?: {
    cities?: number;
    cities_with_founded_year_pct?: number;
    cities_with_road_width_pct?: number;
  };
}

/** Version of one source as recorded in the manifest, or null when the
 *  manifest does not pin it (e.g. Wikidata live API). */
export function sourceVersion(manifest: ManifestLike | null | undefined, id: SourceId): string | null {
  const match = SOURCE_REGISTRY[id].manifestMatch;
  return manifest?.sources?.find((s) => s.name.includes(match))?.version ?? null;
}

export const KIND_LABEL: Record<MetricKind, string> = {
  observed: 'Observed', modeled: 'Modeled (ML)', derived: 'Derived',
};

/** Coverage in plain words, with the live manifest percentage when the
 *  metric declares a coverageKey — never a hard-coded stale number. */
export function coverageText(prov: MetricProvenance, manifest?: ManifestLike | null): string {
  const pct = prov.coverageKey === 'founded'
    ? manifest?.coverage?.cities_with_founded_year_pct
    : prov.coverageKey === 'width'
      ? manifest?.coverage?.cities_with_road_width_pct
      : undefined;
  return pct == null ? prov.coverage : `${prov.coverage} (${pct}% of cities in this snapshot)`;
}

/** One-line provenance for point-of-use display, e.g.
 *  "Derived · Overture/OSM 2026-11-18.0 · All included cities". */
export function provenanceSummary(
  prov: MetricProvenance, manifest?: ManifestLike | null,
): string {
  const src = prov.sources.map((id) => {
    const v = sourceVersion(manifest, id);
    return v ? `${SOURCE_REGISTRY[id].short} ${v}` : SOURCE_REGISTRY[id].short;
  }).join(' + ');
  return `${KIND_LABEL[prov.kind]} · ${src} · ${coverageText(prov, manifest)}`;
}

export interface Metric {
  id: string;            // field name in cities-lab.json
  label: string;
  short: string;
  unit: string;
  digits: number;
  /** colour/axis domain [lo, hi]; values outside clamp */
  domain: [number, number];
  logByDefault?: boolean;
  explain: string;
  prov: MetricProvenance;
}

/** Missing is not zero (#39): null/undefined/NaN render as "No data",
 *  visually and textually distinct from a measured 0. */
export const isMissingValue = (v: unknown): boolean =>
  v == null || (typeof v === 'number' && Number.isNaN(v));

export const NO_DATA = 'No data';

export function formatMetricValue(
  m: { unit: string; digits: number }, v: number | null | undefined,
): string {
  if (isMissingValue(v)) return NO_DATA;
  const n = (v as number).toLocaleString('en-US', {
    maximumFractionDigits: m.digits, minimumFractionDigits: m.digits,
  });
  if (!m.unit) return n;
  return m.unit === '%' || m.unit === '°' ? `${n}${m.unit}` : `${n} ${m.unit}`;
}

/* Provenance presets shared by metric families. */
const OSM_LIMIT = 'OpenStreetMap completeness varies enormously by place; absence of a name is not proof it does not exist.';
const RARITY_LIMIT = 'Within-country measure: small or linguistically isolated countries score near 100 by construction. ' + OSM_LIMIT;
const provRarity = (method: string): MetricProvenance => ({
  sources: ['overture'], kind: 'derived', method,
  coverage: 'All included cities', limitations: RARITY_LIMIT,
});
const provNames = (method: string): MetricProvenance => ({
  sources: ['overture'], kind: 'derived', method,
  coverage: 'All included cities', limitations: OSM_LIMIT,
});
const provGeometry = (method: string, limitations = OSM_LIMIT): MetricProvenance => ({
  sources: ['overture'], kind: 'derived', method,
  coverage: 'All included cities', limitations,
});
const provWidth = (method: string): MetricProvenance => ({
  sources: ['microsoft'], kind: 'modeled', method,
  coverage: 'Cities with ML road detections', coverageKey: 'width',
  limitations: 'ML estimates from aerial imagery, audited for artifacts; not surveyed widths. Single-city extremes are unreliable — medians and percentiles are the reliable reading. Missing coverage is shown as no data, never zero.',
});
const provBuilt = (method: string): MetricProvenance => ({
  sources: ['overture'], kind: 'derived', method,
  coverage: 'All included cities',
  limitations: 'Administrative boundaries vary: a sprawling municipality and a dense core are both one "city", which moves built-up shares and densities.',
});

const M = (m: Metric) => m;

export const METRICS: Metric[] = [
  M({ id: 'rarity', label: 'Name rarity (Sqrt)', short: 'Rarity', unit: '', digits: 1, domain: [0, 100],
    explain: 'How original a city’s street names are within its country: 100 = every name unique to this city, near 0 = all names shared everywhere. Default metric (1/√n per name).',
    prov: provRarity('Mean over named streets of 1/√n, where n = cities in the country sharing the normalized name; scaled 0–100.') }),
  M({ id: 'rarity_idf', label: 'Name rarity (Norm-IDF)', short: 'Rarity IDF', unit: '', digits: 1, domain: [0, 100],
    explain: 'Rarity under normalized inverse-document-frequency weighting; punishes very common names harder than Sqrt.',
    prov: provRarity('Rarity with normalized inverse-document-frequency weighting instead of 1/√n.') }),
  M({ id: 'rarity_log', label: 'Name rarity (Log)', short: 'Rarity Log', unit: '', digits: 1, domain: [0, 100],
    explain: 'Rarity under log weighting; the gentlest of the three metrics.',
    prov: provRarity('Rarity with log weighting instead of 1/√n.') }),
  M({ id: 'rarity_len', label: 'Length-weighted rarity', short: 'Len-wtd rarity', unit: '', digits: 1, domain: [0, 100],
    explain: 'Rarity weighted by street length — do the long, prominent streets carry original names?',
    prov: provRarity('Length-weighted mean of 1/√n over named streets, so long streets count more.') }),
  M({ id: 'cliche_gap', label: 'Boulevard cliché gap', short: 'Blvd gap', unit: '', digits: 1, domain: [-30, 30],
    explain: 'Plain rarity minus length-weighted rarity. Positive: the long boulevards are more generic than the side streets. Negative: the grand streets are the original ones.',
    prov: provRarity('Plain rarity minus length-weighted rarity.') }),
  M({ id: 'exclusive', label: 'Exclusive names', short: 'Exclusive %', unit: '%', digits: 1, domain: [0, 100],
    explain: 'Share of the city’s street names found in no other city in the country.',
    prov: provNames('Share of normalized names occurring in no other city in the country.') }),
  M({ id: 'numbered', label: 'Numbered names', short: 'Numbered %', unit: '%', digits: 1, domain: [0, 100],
    explain: 'Share of street names that are numbers (“5th”, “Calle 12”) rather than words.',
    prov: provNames('Share of names detected as numbers (e.g. “5th”, “Calle 12”) after normalization.') }),
  M({ id: 'streets', label: 'Named streets', short: 'Streets', unit: '', digits: 0, domain: [0, 5000], logByDefault: true,
    explain: 'Named streets measured in the city. Also a data-density signal: OpenStreetMap coverage varies hugely.',
    prov: provGeometry('Count of named street segments inside the city boundary.', 'Also a data-density signal: ' + OSM_LIMIT) }),
  M({ id: 'median_street_m', label: 'Median street length', short: 'Median length', unit: 'm', digits: 0, domain: [0, 800],
    explain: 'Median length of a named street segment, metres.',
    prov: provGeometry('Median length of named street segments inside the boundary.', 'Segmentation follows the source data, and rural polygon fallbacks can pull in long inter-city roads (see issue #8).') }),
  M({ id: 'mean_street_m', label: 'Mean street length', short: 'Mean length', unit: 'm', digits: 0, domain: [0, 1200],
    explain: 'Mean length of a named street segment, metres; pulled up by arterials.',
    prov: provGeometry('Mean length of named street segments inside the boundary.', 'Pulled up by arterials and by rural polygon fallbacks (see issue #8).') }),
  M({ id: 'total_street_km', label: 'Total street network', short: 'Network km', unit: 'km', digits: 0, domain: [0, 5000], logByDefault: true,
    explain: 'Total kilometres of named streets in the city.',
    prov: provGeometry('Sum of named street segment lengths inside the boundary.') }),
  M({ id: 'street_km_per_km2', label: 'Network density', short: 'km/km²', unit: 'km/km²', digits: 2, domain: [0, 30],
    explain: 'Street kilometres per built-up km² — how fine the street mesh is.',
    prov: provBuilt('Total named street kilometres divided by built-up area.') }),
  M({ id: 'mean_width', label: 'Mean street width (ML)', short: 'Mean width', unit: 'm', digits: 1, domain: [4, 18],
    explain: 'Mean road width from Microsoft ML aerial detections (ODbL). Estimates, audited for artifacts; not surveyed widths.',
    prov: provWidth('Mean of Microsoft ML detected road widths aggregated over the city’s segments.') }),
  M({ id: 'median_width', label: 'Median street width (ML)', short: 'Median width', unit: 'm', digits: 1, domain: [4, 16],
    explain: 'Median road width from Microsoft ML detections.',
    prov: provWidth('Median of Microsoft ML detected road widths aggregated over the city’s segments.') }),
  M({ id: 'p90_width', label: 'p90 street width (ML)', short: 'p90 width', unit: 'm', digits: 1, domain: [6, 26],
    explain: '90th-percentile road width — the grand avenues, Microsoft ML detections.',
    prov: provWidth('90th percentile of Microsoft ML detected road widths in the city.') }),
  M({ id: 'wide_pct', label: 'Wide roads (≥14 m)', short: 'Wide %', unit: '%', digits: 1, domain: [0, 60],
    explain: 'Share of detected road segments at least 14 m wide.',
    prov: provWidth('Share of detected road segments at least 14 m wide.') }),
  M({ id: 'built_area', label: 'Built-up area', short: 'Built area', unit: 'km²', digits: 1, domain: [0, 500], logByDefault: true,
    explain: 'Built-up area in km² (250 m grid over the municipal footprint).',
    prov: provBuilt('Area of active 250 m built-up grid cells inside the municipal footprint.') }),
  M({ id: 'built_share', label: 'Built share of municipality', short: 'Built %', unit: '%', digits: 1, domain: [0, 100],
    explain: 'What share of the municipal area is built up.',
    prov: provBuilt('Built-up grid area divided by municipal area.') }),
  M({ id: 'density', label: 'Population density (built-up)', short: 'Density', unit: '/km²', digits: 0, domain: [0, 15000], logByDefault: true,
    explain: 'Residents per built-up km².',
    prov: provBuilt('Municipal population divided by built-up area.') }),
  M({ id: 'pop', label: 'Population', short: 'Population', unit: '', digits: 0, domain: [0, 1000000], logByDefault: true,
    explain: 'Municipal population.',
    prov: { sources: ['overture'], kind: 'observed', method: 'Population recorded for the locality in Overture.', coverage: 'All included cities (inclusion threshold ≥ 10,000, with small-territory fallbacks)', limitations: 'Reference years differ by source country; municipal, not metropolitan, population.' } }),
  M({ id: 'pop_per_street', label: 'Residents per street', short: 'Pop/street', unit: '', digits: 0, domain: [0, 2000], logByDefault: true,
    explain: 'Population divided by named streets — how many people each street name serves.',
    prov: provGeometry('Municipal population divided by named street count.', 'Moves with both population reference year and OSM mapping completeness.') }),
  M({ id: 'founded', label: 'Founded year', short: 'Founded', unit: '', digits: 0, domain: [-500, 2025],
    explain: 'Founding year (Wikidata P571) or earliest written record (P1249). Coverage is partial and uneven by country; missing years are no data, not zero.',
    prov: { sources: ['wikidata'], kind: 'observed', method: 'Wikidata inception (P571) or earliest written record (P1249).', coverage: 'Cities with a Wikidata founding year', coverageKey: 'founded', limitations: 'Coverage is uneven by country and missing years are shown as no data, never zero. A founding year is not a street-naming date.' } }),
  M({ id: 'lat', label: 'Latitude', short: 'Latitude', unit: '°', digits: 2, domain: [-60, 75],
    explain: 'City centre latitude — for north–south gradient questions (the old Atlas lat/lon scatters).',
    prov: { sources: ['overture'], kind: 'observed', method: 'Latitude of the locality point in Overture.', coverage: 'All included cities', limitations: 'A point, not the city extent.' } }),
  M({ id: 'lon', label: 'Longitude', short: 'Longitude', unit: '°', digits: 2, domain: [-180, 180],
    explain: 'City centre longitude — for east–west gradient questions.',
    prov: { sources: ['overture'], kind: 'observed', method: 'Longitude of the locality point in Overture.', coverage: 'All included cities', limitations: 'A point, not the city extent.' } }),
];

export const metricById = (id: string): Metric =>
  METRICS.find((m) => m.id === id) ?? METRICS[0];

export const isMetricId = (id: string): boolean => METRICS.some((m) => m.id === id);

/** Country-level metrics for the Atlas country layer / country compare.
 *  `field` is the SlimCountry / CountryFull field. */
export interface CountryMetric {
  id: string; label: string; unit: string; digits: number;
  domain: [number, number]; explain: string;
  prov: MetricProvenance;
}
export const COUNTRY_METRICS: CountryMetric[] = [
  { id: 'median_rarity', label: 'Median city rarity', unit: '', digits: 1, domain: [10, 100],
    explain: 'Median within-country name rarity of the country’s cities. Small or linguistically isolated countries score near 100 by construction.',
    prov: provRarity('Median of city rarity scores in the country.') },
  { id: 'mean_exclusive', label: 'Mean exclusive names', unit: '%', digits: 1, domain: [0, 100],
    explain: 'Average share of a city’s names found in no other city in the country.',
    prov: provNames('Mean of city exclusive-name shares in the country.') },
  { id: 'mean_numbered', label: 'Mean numbered names', unit: '%', digits: 1, domain: [0, 90],
    explain: 'Average share of numbered street names.',
    prov: provNames('Mean of city numbered-name shares in the country.') },
  { id: 'median_width', label: 'Median street width (ML)', unit: 'm', digits: 1, domain: [5, 15],
    explain: 'Median of city mean widths, Microsoft ML detections.',
    prov: provWidth('Median of city mean widths in the country.') },
  { id: 'median_cliche_gap', label: 'Median boulevard cliché gap', unit: '', digits: 1, domain: [-25, 25],
    explain: 'Positive: long streets carry more generic names than side streets.',
    prov: provRarity('Median of city cliché gaps in the country.') },
  { id: 'median_street_m', label: 'Median street length', unit: 'm', digits: 0, domain: [50, 700],
    explain: 'Median of city median street lengths.',
    prov: provGeometry('Median of city median street lengths in the country.') },
];
export const countryMetricById = (id: string): CountryMetric =>
  COUNTRY_METRICS.find((m) => m.id === id) ?? COUNTRY_METRICS[0];

/** Night-atlas sequential gradient (red → amber → sky → green), shared by
 *  map paint expressions, legends and canvas scatter. t in [0,1]. */
export const GRADIENT_STOPS: [number, string][] = [
  [0, '#ef4444'], [0.38, '#f59e0b'], [0.72, '#38bdf8'], [1, '#10b981'],
];

export function gradientColor(t: number): string {
  const cl = Math.max(0, Math.min(1, t));
  const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  for (let i = 0; i < GRADIENT_STOPS.length - 1; i++) {
    const [t0, c0] = GRADIENT_STOPS[i];
    const [t1, c1] = GRADIENT_STOPS[i + 1];
    if (cl <= t1) {
      const f = t1 === t0 ? 0 : (cl - t0) / (t1 - t0);
      const a = rgb(c0), b = rgb(c1);
      return `rgb(${a.map((v, k) => Math.round(v + (b[k] - v) * f)).join(',')})`;
    }
  }
  return GRADIENT_STOPS[GRADIENT_STOPS.length - 1][1];
}

/** Normalize a value into [0,1] on a metric domain (clamped). */
export const normOnDomain = (v: number, domain: [number, number]): number =>
  Math.max(0, Math.min(1, (v - domain[0]) / (domain[1] - domain[0])));
