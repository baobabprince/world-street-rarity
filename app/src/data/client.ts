/** Lazy data client: in-memory cache, no cache-busting (files are versioned
 *  by deployment; HTTP cache does its job). First paint needs only
 *  summary-slim.json (~18 KB gzip). Everything else loads on demand. */
import type { CategoriesSummary, CategoryEntry } from '../lib/categories';
export type { CategoriesSummary, CategoryEntry };

export interface SlimCountry {
  code: string; name: string; color: string; center: [number, number];
  bbox: [number, number, number, number]; region: string | null;
  cities: number; median_rarity: number; mean_exclusive: number;
  mean_numbered: number; median_cliche_gap: number;
  median_width: number | null; median_street_m: number;
  top_shared: [string, number | null][]; benchmark: boolean;
}
/** Headline numbers for the findings wall, computed at index-build time. */
export interface Findings {
  church: { gb: [number, number]; za: [number, number] };
  freedom: { countries: number; cities: number; peace_countries: number; school_countries: number };
  bangkok: { streets: number; rarity: number; exclusive: number; commonest_n: number };
  park: { us_cities: number; us_total: number; us_median_rarity: number };
  people: { pasteur: [number, number]; columbus: [number, number]; women: number; total: number };
  prestige: { founders_len: number; founders_width: number; women_len: number; women_width: number };
  numbered: { colombia: number; colombia_top_pct: number; baghdad: number };
  jerusalem: { cities: number; countries: number; brazil: number };
}
/** Dataset manifest slice (#37) carried in summary-slim: the canonical
 *  source of version/coverage metadata for the metric registry (#39). */
export interface ManifestInfo {
  dataset_version: string; schema_version: number;
  metric_version: number; code_revision: string | null;
  snapshot_date?: string;
  sources?: { name: string; version: string | null; license?: string; note?: string }[];
  coverage?: {
    countries?: number; cities?: number;
    cities_with_founded_year_pct?: number;
    cities_with_road_width_pct?: number;
  };
}
export interface SlimSummary {
  manifest: ManifestInfo | null;
  updated_at: string; overture_release: string;
  totals: { countries: number; cities: number; cities_with_benchmarks: number;
    city_streets: number; distinct_names: number; shared_name_entries: number;
    with_founded_year: number; with_road_width: number };
  findings: Findings;
  countries: SlimCountry[];
  cross_country_shared: { key: string; name: string; countries_count: number; total_cities: number }[];
}
/** Columnar city row; fields are listed in cities.json's header. Notable
 *  fields: slug/cc/name/local/region/lat/lon/pop/streets, rarity/rarity_idf/
 *  rarity_len, exclusive/numbered, median_street_m, mean_width/median_width/
 *  wide_pct, built_area/built_share/total_street_km/density, founded,
 *  cliche_gap, <field>_pct_world / <field>_pct_country for rarity, mean_width,
 *  median_street_m, exclusive, numbered, streets, pop, built_area, density
 *  sample_unique: string[] (≤8), sample_common: [name, key, n][] (≤8). */
export type CityRow = Record<string,
  string | number | string[] | [string, string, number][] | null>;
/** [key, display, cities, nCountries, topCountries, globalRankByCities,
 *  category?] — category [index, confidence%] is present only in
 *  names-top.json; per-name lookup uses loadNameCategory shards. */
export type NameRow = [string, string, number, number, [string, number][], number,
  ([number, number] | null)?];

export interface CountryFull {
  code: string; name: string; color: string;
  center: [number, number]; bbox: [number, number, number, number]; region: string | null;
  cities: number; total_city_streets: number;
  unique_norm_streets: number; pure_exclusive_streets: number;
  median_rarity: number; mean_rarity: number; median_rarity_len: number;
  median_cliche_gap: number; pct_longer_more_generic: number;
  mean_exclusive: number; mean_numbered: number;
  median_built_area: number; median_built_share: number; median_density: number;
  median_street_m: number; mean_street_m: number;
  median_width: number | null; median_wide_pct: number | null;
  founded_coverage: number; width_coverage: number; median_founded: number | null;
  scaling: Record<string, { exponent: number; r: number } | null>;
  correlations: {
    built_area_rarity: number | null; muni_area_rarity: number | null;
    founded_rarity: number | null; len_width: number | null;
    width_rarity: number | null;
  };
  length_by_tier: { tier: string; count: number; median_m: number; mean_m: number }[];
  most_unique_city: { name: string; score_sqrt: number; streets: number };
  most_generic_city: { name: string; score_sqrt: number; streets: number };
  widest_city: { name: string; mean_width_m: number; median_street_m: number } | null;
  narrowest_city: { name: string; mean_width_m: number; median_street_m: number } | null;
  top_shared: { key: string; name: string; n_cities: number; pct_cities: number }[];
  benchmark: boolean;
}

export interface ThemeMeta { id: string; label: string; color: string; description: string }
export interface Concept {
  id: string; label: string; qid: string; theme: string;
  gender: 'male' | 'female' | null;
  n_countries: number; total_cities: number;
  /** [cc, display, key, n] sorted by n desc */
  variants: [string, string, string, number][];
}
export interface ConceptCountryProfile {
  code: string; classified_pct: number; dominant_theme: string;
  theme_shares: Record<string, number>;
}
export interface GenderPerson { name: string; label: string; qid: string; n: number }
export interface GenderBalance {
  code: string; n_humans: number; n_female: number;
  female_pct: number | null; weighted_female_pct: number | null;
  top_women: GenderPerson[]; top_men: GenderPerson[];
}
export interface GlobalPerson {
  qid: string; label: string; theme: string; gender: 'male' | 'female' | null;
  n_countries: number; total_cities: number;
  /** [cc, display, key, n] */
  top_countries: [string, string, string, number][];
}
export interface ConceptsData {
  themes_meta: ThemeMeta[];
  coverage: {
    total_concepts_defined: number; concepts_matched_2plus: number;
    top_streets_evaluated: number; top_streets_classified: number;
    classified_pct: number; distinct_people_linked: number;
  };
  concepts: Concept[];
  country_profiles: ConceptCountryProfile[];
  gender: GenderBalance[];
  people: GlobalPerson[];
}

const cache = new Map<string, Promise<unknown>>();
function load<T>(rel: string): Promise<T> {
  if (!cache.has(rel)) {
    cache.set(rel, fetch(`${import.meta.env.BASE_URL}data/${rel}`).then((r) => {
      if (!r.ok) throw new Error(`Failed to load ${rel}: ${r.status}`);
      return r.json();
    }));
  }
  return cache.get(rel) as Promise<T>;
}

export const loadSummary = () => load<SlimSummary>('summary-slim.json');
export const loadTopNames = () => load<NameRow[]>('names-top.json');
export const loadCountriesFull = () => load<CountryFull[]>('countries-full.json');

/** One US state as a comparison unit (optional split view). Aggregated
 *  at index-build time from the region field on US city records; rarity
 *  is recomputed within the state with the country formula, and *_us
 *  fields keep the within-US scores as secondary information. */
export interface UsState {
  code: string; name: string; cities: number;
  total_city_streets: number; unique_norm_streets: number;
  median_rarity: number; mean_rarity: number;
  median_rarity_idf: number; median_rarity_log: number;
  median_rarity_us: number; mean_rarity_us: number;
  median_rarity_len_us: number; median_cliche_gap_us: number;
  mean_exclusive: number; mean_exclusive_us: number; mean_numbered: number;
  median_street_m: number; mean_street_m: number;
  median_width: number | null; median_wide_pct: number | null;
  founded_coverage: number; width_coverage: number;
  median_founded: number | null;
  center: [number, number]; bbox: [number, number, number, number];
  most_unique_city: { name: string; slug: string; score_sqrt: number; score_us: number; streets: number };
  most_generic_city: { name: string; slug: string; score_sqrt: number; score_us: number; streets: number };
  /** [slug, within-state rarity, within-state exclusive %, within-US rarity] */
  city_scores: [string, number, number, number][];
  top_shared: { key: string; name: string; n_cities: number; pct_cities: number }[];
  categories: { id: string; label: string; color: string;
    incidences: number; share_pct: number }[];
  category_incidences_confident: number;
}
export interface UsStatesData { note: string; total_cities: number; states: UsState[] }
export const loadUsStates = () => load<UsStatesData>('us-states.json');
export interface CityQualityCounts {
  dimensions: Record<string, Record<string, number>>;
  caveats: Record<string, number>;
}
export interface CityQualityCountrySummary {
  area_mode: string | null;
  languages: string[];
  missing_languages: string[];
  affix_rules: number;
  multilingual_tags: boolean;
  cities: number | null;
  dimensions?: Record<string, Record<string, number>>;
  caveats?: Record<string, number>;
}
export interface CityQualityGlobalSummary extends CityQualityCounts {
  total_cities: number;
  total_countries: number;
  cities_with_warn_caveats: number;
  cities_without_caveats: number;
}
export interface CityQualitySummary {
  profile_version: number;
  dataset_version: string;
  global: CityQualityGlobalSummary | null;
  countries: Record<string, CityQualityCountrySummary>;
}
export const loadCityQualitySummary = () =>
  load<CityQualitySummary>('city-quality-summary.json');

export interface QaExceptionSummary {
  id: string;
  check: string;
  max_severity: string;
  scope: Record<string, string | string[] | null>;
  reason: string;
  issue: string | null;
  reviewed_at: string;
  matched_count: number;
}
export interface QaSummary {
  report_version: number;
  dataset_version: string;
  status: 'pass' | 'pass_with_warnings' | 'fail';
  baseline: {
    source_format: string;
    dataset_version: string | null;
    snapshot_date: string | null;
    overture_release: string | null;
  } | null;
  summary: {
    checks_run: number;
    total_active: number;
    total_waived: number;
    active: { error: number; warn: number; info: number };
    waived: { error: number; warn: number; info: number };
    by_category: Record<string, { error: number; warn: number; info: number; waived: number }>;
    unused_exception_ids: string[];
  };
  exceptions: QaExceptionSummary[];
}
export async function loadQaSummary(): Promise<QaSummary | null> {
  try { return await load<QaSummary>('qa-summary.json'); }
  catch { return null; }
}

export const loadConcepts = () => load<ConceptsData>('concepts.json');
export const loadPercentiles = () => load<{ world: Record<string, { n: number; p5: number; p25: number; p50: number; p75: number; p95: number }> }>('percentiles.json');

function rowsToObjects(payload: { fields: string[]; rows: unknown[][] }): CityRow[] {
  return payload.rows.map((row) => Object.fromEntries(payload.fields.map((f, i) => [f, row[i]])) as CityRow);
}
export const loadCitiesLite = async (): Promise<CityRow[]> =>
  rowsToObjects(await load('cities-lite.json'));
export const loadCitiesMid = async (): Promise<CityRow[]> =>
  rowsToObjects(await load('cities-mid.json'));
/** Full lab index: all numeric fields + macro-region + PS fields (Atlas/Lab). */
export const loadCitiesLab = async (): Promise<CityRow[]> =>
  rowsToObjects(await load('cities-lab.json'));

export interface ComparePreset { id: string; label: string; cities: string[] }
export const loadComparePresets = () => load<ComparePreset[]>('compare-presets.json');

/** City coordinates for a cross-language concept (union of variant forms). */
export async function loadConceptFootprint(id: string): Promise<[number, number][]> {
  try {
    const flat = await load<number[]>(`concept-footprints/${encodeURIComponent(id)}.json`);
    const points: [number, number][] = [];
    for (let i = 0; i + 1 < flat.length; i += 2) points.push([flat[i], flat[i + 1]]);
    return points;
  } catch {
    return [];
  }
}
/** Full city records for one country (profiles, compare). */
export const loadCountryCities = async (cc: string): Promise<CityRow[]> =>
  rowsToObjects(await load(`city-files/${cc.toUpperCase()}.json`));

/* Name + footprint shards: 2-char prefix, adaptively split to 3 chars for huge
   prefixes. Mirrors scripts/build-indexes.mjs shardIdFor(). */
let splitPrefixes: Set<string> | null = null;
export function shardIdFor(key: string, split: Set<string>): string {
  const chars = [...key.toLowerCase()];
  const p2 = chars.slice(0, 2).join('');
  const prefix = split.has(p2) ? chars.slice(0, 3).join('') : p2;
  return [...prefix].map((ch) => ch.codePointAt(0)!.toString(16)).join('-') || 'x';
}
async function ensureSplitPrefixes(): Promise<Set<string>> {
  if (!splitPrefixes) {
    const m = await load<{ split_prefixes: string[] }>('names-manifest.json');
    splitPrefixes = new Set(m.split_prefixes);
  }
  return splitPrefixes;
}
export async function loadNameShard(query: string): Promise<NameRow[]> {
  const split = await ensureSplitPrefixes();
  try {
    return await load<NameRow[]>(`names/${shardIdFor(query, split)}.json`);
  } catch {
    return [];
  }
}
export async function lookupName(key: string): Promise<NameRow | null> {
  const shard = await loadNameShard(key);
  return shard.find((r) => r[0] === key.toLowerCase()) ?? null;
}
/* Name categories (#11): lazy shards mirroring the name index sharding,
   key -> [categoryIndex, confidence%]. Summary carries labels, colors,
   coverage and provenance. Both optional: older data snapshots without
   classification resolve to null and the UI says "not classified yet". */
export async function loadCategoriesSummary(): Promise<CategoriesSummary | null> {
  try { return await load<CategoriesSummary>('categories-summary.json'); }
  catch { return null; }
}
export async function loadNameCategory(key: string): Promise<CategoryEntry | null> {
  const split = await ensureSplitPrefixes();
  try {
    const shard = await load<Record<string, CategoryEntry>>(
      `categories/${shardIdFor(key, split)}.json`);
    return shard[key.toLowerCase()] ?? null;
  } catch { return null; }
}
/** City coordinates [lat, lon][] for every city containing this name key
 *  (capped at 6000 points at build time). [] if the name is unknown. */
let fpSplitPrefixes: Set<string> | null = null;
async function ensureFpSplitPrefixes(): Promise<Set<string>> {
  if (!fpSplitPrefixes) {
    try {
      const m = await load<{ split_prefixes: string[] }>('footprints-manifest.json');
      fpSplitPrefixes = new Set(m.split_prefixes);
    } catch { fpSplitPrefixes = new Set(); }
  }
  return fpSplitPrefixes;
}
export async function loadFootprint(key: string): Promise<[number, number][]> {
  const split = await ensureSplitPrefixes();
  const fpSplit = await ensureFpSplitPrefixes();
  // Mirror build-indexes: base prefix (2 or 3 chars), extended while the
  // prefix is in the footprint split set.
  const chars = [...key.toLowerCase()];
  let len = split.has(chars.slice(0, 2).join('')) ? 3 : 2;
  while (fpSplit.has(chars.slice(0, len).join('')) && len < chars.length) len++;
  const prefix = chars.slice(0, len).join('');
  const id = [...prefix].map((ch) => ch.codePointAt(0)!.toString(16)).join('-') || 'x';
  let shard: Record<string, number[]>;
  try {
    shard = await load<Record<string, number[]>>(`footprints/${id}.json`);
  } catch {
    return [];
  }
  const flat = shard[key] ?? shard[key.toLowerCase()];
  if (!flat) return [];
  const points: [number, number][] = [];
  for (let i = 0; i + 1 < flat.length; i += 2) points.push([flat[i], flat[i + 1]]);
  return points;
}

/* ---------- stories (phase 3 chapters; computed in build-indexes) ---------- */
export interface StoryCity {
  name: string; cc: string; slug: string; streets: number;
  rarity: number; exclusive: number; numbered: number;
  [k: string]: string | number | null;
}
export interface Canon { cc: string; country: string; key: string; name: string;
  n: number; total: number; pct: number }
export interface NameStat { key: string; display: string; cities: number;
  countries: number; top: [string, number][] }
export interface PrestigeName { label: string; local: string; category: string;
  len_m: number; width_m: number; width_delta_m: number; art_pct: number; cities: number }
export interface StoriesData {
  cliches: {
    canons: Canon[]; birch: Canon[];
    park: NameStat & { us: Canon; us_median_rarity: number; us_exclusive: number };
    country_rarity: { least: { cc: string; name: string; cities: number;
      median_rarity: number; exclusive: number }[];
      most: { cc: string; name: string; cities: number;
      median_rarity: number; exclusive: number }[] };
    least_original: StoryCity[]; most_original: StoryCity[];
    bangkok: StoryCity & { commonest_n: number }; hoffman: StoryCity;
  };
  exported: {
    concepts: { id: string; label: string; countries: number; cities: number;
      variants: { cc: string; display: string; key: string; n: number }[] }[];
    people: { label: string; gender: string | null; countries: number; cities: number }[];
    women_top: { label: string; countries: number; cities: number }[];
    people_total: number; starter_pack: NameStat[]; place_exports: NameStat[];
    herzl: NameStat; herzl_latin: NameStat;
    dna: { cc: string; name: string; theme: string; share: number; classified_pct: number }[];
    themes_meta: { id: string; label: string; color: string }[];
  };
  prestige: {
    il_categories: { label: string; color: string; sample_names: number;
      med_len_m: number; med_width_m: number; width_delta_m: number; art_pct: number }[];
    il_names: PrestigeName[]; by_names: PrestigeName[]; it_names: PrestigeName[];
    divide: { cc: string; country: string; cities: number; ratio_gap: number;
      low_label: string; high_label: string }[];
    gender: { cc: string; name: string; n_humans: number; n_female: number;
      female_pct: number; weighted_female_pct: number;
      top_women: GenderPerson[]; top_men: GenderPerson[] }[];
    gender_coverage: { evaluated: number; classified: number; classified_pct: number };
  };
  geometry: {
    gap_countries_pos: { cc: string; name: string; gap: number; pct: number }[];
    gap_countries_neg: { cc: string; name: string; gap: number; pct: number }[];
    gap_cities_pos: StoryCity[]; gap_cities_neg: StoryCity[];
    width_cities_wide: StoryCity[]; width_cities_narrow: StoryCity[];
    width_countries: { cc: string; name: string; median_width: number }[];
    length_cities_long: StoryCity[]; length_cities_short: StoryCity[];
    scaling: { cc: string; name: string; cities: number; exponent: number; r: number }[];
  };
  numbered: {
    countries: { cc: string; name: string; cities: number; numbered: number;
      median_rarity: number }[];
    turkey: { cc: string; name: string; numbered: number };
    baghdad: StoryCity; colombia_top: Canon; cities_top: StoryCity[];
  };
  age: {
    eras: { label: string; n: number; median_rarity: number; median_width: number }[];
    coverage_pct: number; dated: number; total: number;
    oldest: StoryCity[]; newest: StoryCity[]; jericho: StoryCity;
  };
  ilps: {
    il: { cities: number; median_rarity: number; mean_exclusive: number;
      top_shared: { key: string; name: string; n: number; pct: number }[] };
    ps: { cities: number; median_rarity: number; mean_exclusive: number;
      top_shared: { key: string; name: string; n: number; pct: number }[] };
    groups: { group: string; n: number; median_rarity: number;
      median_within_group: number | null; median_il_pool: number;
      median_he_script: number; median_ar_script: number;
      median_il_overlap: number; median_streets: number }[];
    ps_cities: { name: string; slug: string; group: string; streets: number;
      rarity: number; within_group: number | null; il_pool: number;
      he_script: number; ar_script: number; il_overlap: number }[];
  };
}
export const loadStories = () => load<StoriesData>('stories.json');
