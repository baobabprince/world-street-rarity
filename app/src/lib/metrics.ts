/** Metric registry: every numeric city field the Atlas/Lab can plot,
 *  colour, sort or export — label, unit, formatting, plain-language
 *  explanation, and a sensible colour domain. Domains are fixed,
 *  documented scales (not per-filter), so colours stay comparable
 *  across views and shared links. */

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
}

const M = (m: Metric) => m;

export const METRICS: Metric[] = [
  M({ id: 'rarity', label: 'Name rarity (Sqrt)', short: 'Rarity', unit: '', digits: 1, domain: [0, 100],
    explain: 'How original a city’s street names are within its country: 100 = every name unique to this city, near 0 = all names shared everywhere. Default metric (1/√n per name).' }),
  M({ id: 'rarity_idf', label: 'Name rarity (Norm-IDF)', short: 'Rarity IDF', unit: '', digits: 1, domain: [0, 100],
    explain: 'Rarity under normalized inverse-document-frequency weighting; punishes very common names harder than Sqrt.' }),
  M({ id: 'rarity_log', label: 'Name rarity (Log)', short: 'Rarity Log', unit: '', digits: 1, domain: [0, 100],
    explain: 'Rarity under log weighting; the gentlest of the three metrics.' }),
  M({ id: 'rarity_len', label: 'Length-weighted rarity', short: 'Len-wtd rarity', unit: '', digits: 1, domain: [0, 100],
    explain: 'Rarity weighted by street length — do the long, prominent streets carry original names?' }),
  M({ id: 'cliche_gap', label: 'Boulevard cliché gap', short: 'Blvd gap', unit: '', digits: 1, domain: [-30, 30],
    explain: 'Plain rarity minus length-weighted rarity. Positive: the long boulevards are more generic than the side streets. Negative: the grand streets are the original ones.' }),
  M({ id: 'exclusive', label: 'Exclusive names', short: 'Exclusive %', unit: '%', digits: 1, domain: [0, 100],
    explain: 'Share of the city’s street names found in no other city in the country.' }),
  M({ id: 'numbered', label: 'Numbered names', short: 'Numbered %', unit: '%', digits: 1, domain: [0, 100],
    explain: 'Share of street names that are numbers (“5th”, “Calle 12”) rather than words.' }),
  M({ id: 'streets', label: 'Named streets', short: 'Streets', unit: '', digits: 0, domain: [0, 5000], logByDefault: true,
    explain: 'Named streets measured in the city. Also a data-density signal: OpenStreetMap coverage varies hugely.' }),
  M({ id: 'median_street_m', label: 'Median street length', short: 'Median length', unit: 'm', digits: 0, domain: [0, 800],
    explain: 'Median length of a named street segment, metres.' }),
  M({ id: 'mean_street_m', label: 'Mean street length', short: 'Mean length', unit: 'm', digits: 0, domain: [0, 1200],
    explain: 'Mean length of a named street segment, metres; pulled up by arterials.' }),
  M({ id: 'total_street_km', label: 'Total street network', short: 'Network km', unit: 'km', digits: 0, domain: [0, 5000], logByDefault: true,
    explain: 'Total kilometres of named streets in the city.' }),
  M({ id: 'street_km_per_km2', label: 'Network density', short: 'km/km²', unit: 'km/km²', digits: 2, domain: [0, 30],
    explain: 'Street kilometres per built-up km² — how fine the street mesh is.' }),
  M({ id: 'mean_width', label: 'Mean street width (ML)', short: 'Mean width', unit: 'm', digits: 1, domain: [4, 18],
    explain: 'Mean road width from Microsoft ML aerial detections (ODbL). Estimates, audited for artifacts; not surveyed widths.' }),
  M({ id: 'median_width', label: 'Median street width (ML)', short: 'Median width', unit: 'm', digits: 1, domain: [4, 16],
    explain: 'Median road width from Microsoft ML detections.' }),
  M({ id: 'p90_width', label: 'p90 street width (ML)', short: 'p90 width', unit: 'm', digits: 1, domain: [6, 26],
    explain: '90th-percentile road width — the grand avenues, Microsoft ML detections.' }),
  M({ id: 'wide_pct', label: 'Wide roads (≥14 m)', short: 'Wide %', unit: '%', digits: 1, domain: [0, 60],
    explain: 'Share of detected road segments at least 14 m wide.' }),
  M({ id: 'built_area', label: 'Built-up area', short: 'Built area', unit: 'km²', digits: 1, domain: [0, 500], logByDefault: true,
    explain: 'Built-up area in km² (250 m grid over the municipal footprint).' }),
  M({ id: 'built_share', label: 'Built share of municipality', short: 'Built %', unit: '%', digits: 1, domain: [0, 100],
    explain: 'What share of the municipal area is built up.' }),
  M({ id: 'density', label: 'Population density (built-up)', short: 'Density', unit: '/km²', digits: 0, domain: [0, 15000], logByDefault: true,
    explain: 'Residents per built-up km².' }),
  M({ id: 'pop', label: 'Population', short: 'Population', unit: '', digits: 0, domain: [0, 1000000], logByDefault: true,
    explain: 'Municipal population.' }),
  M({ id: 'pop_per_street', label: 'Residents per street', short: 'Pop/street', unit: '', digits: 0, domain: [0, 2000], logByDefault: true,
    explain: 'Population divided by named streets — how many people each street name serves.' }),
  M({ id: 'founded', label: 'Founded year', short: 'Founded', unit: '', digits: 0, domain: [-500, 2025],
    explain: 'Founding year (Wikidata P571) or earliest written record (P1249). Known for ~42.5% of cities, unevenly by country.' }),
  M({ id: 'lat', label: 'Latitude', short: 'Latitude', unit: '°', digits: 2, domain: [-60, 75],
    explain: 'City centre latitude — for north–south gradient questions (the old Atlas lat/lon scatters).' }),
  M({ id: 'lon', label: 'Longitude', short: 'Longitude', unit: '°', digits: 2, domain: [-180, 180],
    explain: 'City centre longitude — for east–west gradient questions.' }),
];

export const metricById = (id: string): Metric =>
  METRICS.find((m) => m.id === id) ?? METRICS[0];

export const isMetricId = (id: string): boolean => METRICS.some((m) => m.id === id);

/** Country-level metrics for the Atlas country layer / country compare.
 *  `field` is the SlimCountry / CountryFull field. */
export interface CountryMetric {
  id: string; label: string; unit: string; digits: number;
  domain: [number, number]; explain: string;
}
export const COUNTRY_METRICS: CountryMetric[] = [
  { id: 'median_rarity', label: 'Median city rarity', unit: '', digits: 1, domain: [10, 100],
    explain: 'Median within-country name rarity of the country’s cities. Small or linguistically isolated countries score near 100 by construction.' },
  { id: 'mean_exclusive', label: 'Mean exclusive names', unit: '%', digits: 1, domain: [0, 100],
    explain: 'Average share of a city’s names found in no other city in the country.' },
  { id: 'mean_numbered', label: 'Mean numbered names', unit: '%', digits: 1, domain: [0, 90],
    explain: 'Average share of numbered street names.' },
  { id: 'median_width', label: 'Median street width (ML)', unit: 'm', digits: 1, domain: [5, 15],
    explain: 'Median of city mean widths, Microsoft ML detections.' },
  { id: 'median_cliche_gap', label: 'Median boulevard cliché gap', unit: '', digits: 1, domain: [-25, 25],
    explain: 'Positive: long streets carry more generic names than side streets.' },
  { id: 'median_street_m', label: 'Median street length', unit: 'm', digits: 0, domain: [50, 700],
    explain: 'Median of city median street lengths.' },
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
