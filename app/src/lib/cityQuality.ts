/** Transparent city-level data quality & coverage profile (#34).
 *
 *  Mirrors scripts/build_city_quality.py verbatim (guarded by a
 *  cross-language parity test in cityQuality.test.ts).
 *
 *  Core guarantees:
 *  - No opaque 0–100 composite score: 7 independent dimensions + caveats.
 *  - Never mixed into rarity scores or rarity rankings.
 *  - Missing data is strictly distinct from a low/sparse score ('missing'
 *    renders as "No data", never 0, "sparse", or "thin"). In particular,
 *    population <= 0 is treated as missing population.
 */
import type { CityQualityCountrySummary, CityRow } from '../data/client';
import { fmt } from '../components/ui';
import { NO_DATA } from './metrics';

export const PROFILE_VERSION = 1;

export type QualityTone = 'strong' | 'moderate' | 'sparse' | 'missing';

export type StreetSampleStatus = 'dense' | 'moderate' | 'sparse' | 'very_sparse' | 'missing';
export type GeographyStatus = 'compact' | 'mixed' | 'sprawling' | 'vast_territory' | 'missing';
export type MetadataStatus = 'complete' | 'partial' | 'missing';
export type RoadWidthStatus = 'dense' | 'moderate' | 'thin' | 'missing';
export type FoundingYearStatus = 'present' | 'earliest_record' | 'missing';
export type NormalizationStatus = 'configured' | 'partial' | 'missing';
export type ComparisonPoolStatus = 'adequate' | 'small_pool' | 'single_city' | 'missing';

export type DimensionId =
  | 'street_sample'
  | 'geography'
  | 'metadata'
  | 'road_width'
  | 'founding_year'
  | 'normalization'
  | 'comparison_pool';

export type CoreMetadataField = 'population' | 'built_area' | 'muni_area' | 'region';

export const CAVEAT_CODES = [
  'very_small_street_sample',
  'small_street_sample',
  'sparse_osm_for_population',
  'vast_territory_boundary',
  'low_built_share_boundary',
  'missing_population',
  'missing_metadata',
  'missing_road_width',
  'thin_road_width_sample',
  'missing_founding_year',
  'missing_normalization_rules',
  'single_city_country',
  'small_country_pool',
] as const;

export type CaveatCode = (typeof CAVEAT_CODES)[number];
export type CaveatSeverity = 'warn' | 'info';

export const DIMENSION_ORDER: DimensionId[] = [
  'street_sample',
  'geography',
  'metadata',
  'road_width',
  'founding_year',
  'normalization',
  'comparison_pool',
];

export const DIMENSION_LABELS: Record<DimensionId, string> = {
  street_sample: 'Street sample',
  geography: 'Boundary & built-up',
  metadata: 'Core metadata',
  road_width: 'ML road widths',
  founding_year: 'Founding year',
  normalization: 'Normalization rules',
  comparison_pool: 'Country pool',
};

export const STATUS_META: Record<DimensionId, Record<string, { label: string; tone: QualityTone }>> = {
  street_sample: {
    dense: { label: 'Dense', tone: 'strong' },
    moderate: { label: 'Moderate', tone: 'moderate' },
    sparse: { label: 'Sparse', tone: 'sparse' },
    very_sparse: { label: 'Very sparse', tone: 'sparse' },
    missing: { label: NO_DATA, tone: 'missing' },
  },
  geography: {
    compact: { label: 'Compact', tone: 'strong' },
    mixed: { label: 'Mixed', tone: 'moderate' },
    sprawling: { label: 'Sprawling', tone: 'sparse' },
    vast_territory: { label: 'Vast territory', tone: 'sparse' },
    missing: { label: NO_DATA, tone: 'missing' },
  },
  metadata: {
    complete: { label: 'Complete', tone: 'strong' },
    partial: { label: 'Partial', tone: 'moderate' },
    missing: { label: NO_DATA, tone: 'missing' },
  },
  road_width: {
    dense: { label: 'Dense', tone: 'strong' },
    moderate: { label: 'Moderate', tone: 'moderate' },
    thin: { label: 'Thin sample', tone: 'sparse' },
    missing: { label: NO_DATA, tone: 'missing' },
  },
  founding_year: {
    present: { label: 'Present', tone: 'strong' },
    earliest_record: { label: 'Earliest record', tone: 'moderate' },
    missing: { label: NO_DATA, tone: 'missing' },
  },
  normalization: {
    configured: { label: 'Configured', tone: 'strong' },
    partial: { label: 'Partial', tone: 'sparse' },
    missing: { label: NO_DATA, tone: 'missing' },
  },
  comparison_pool: {
    adequate: { label: 'Adequate (20+)', tone: 'strong' },
    small_pool: { label: 'Small (<20)', tone: 'sparse' },
    single_city: { label: 'Single city', tone: 'sparse' },
    missing: { label: NO_DATA, tone: 'missing' },
  },
};

export const CAVEAT_META: Record<CaveatCode, { severity: CaveatSeverity; label: string; detail: string }> = {
  very_small_street_sample: {
    severity: 'warn',
    label: 'Very small street sample (<50)',
    detail: 'Rarity scores are highly sensitive to individual street names.',
  },
  small_street_sample: {
    severity: 'info',
    label: 'Moderate-small street sample (50–199)',
    detail: 'Interpret rarity scores with moderate sample caution.',
  },
  sparse_osm_for_population: {
    severity: 'warn',
    label: 'Sparse OSM coverage for population',
    detail: 'More than 2,000 residents per named street; likely under-mapped in OpenStreetMap.',
  },
  vast_territory_boundary: {
    severity: 'warn',
    label: 'Vast administrative boundary',
    detail: 'Municipal polygon exceeds 25,000 km² with <0.2% built up; urban-core filtering is essential.',
  },
  low_built_share_boundary: {
    severity: 'info',
    label: 'Low built-up share (<5%)',
    detail: 'Large rural administrative area surrounds the urban core.',
  },
  missing_population: {
    severity: 'warn',
    label: 'Missing population',
    detail: 'No positive population record; density and residents-per-street are unavailable.',
  },
  missing_metadata: {
    severity: 'info',
    label: 'Missing metadata fields',
    detail: 'One or more of built area, municipal area, or region are missing.',
  },
  missing_road_width: {
    severity: 'info',
    label: 'No ML road-width coverage',
    detail: 'No Microsoft ML detections for this city — not zero width.',
  },
  thin_road_width_sample: {
    severity: 'warn',
    label: 'Thin road-width sample (<100 segments)',
    detail: 'Width estimates rest on few detected segments and may be noisy.',
  },
  missing_founding_year: {
    severity: 'info',
    label: 'No founding year',
    detail: 'No Wikidata founding year or earliest written record linked to this city.',
  },
  missing_normalization_rules: {
    severity: 'warn',
    label: 'Incomplete normalization rules',
    detail: 'Country lacks complete street-name normalization rules.',
  },
  single_city_country: {
    severity: 'warn',
    label: 'Single-city country unit',
    detail: 'Within-country rarity is 100 by construction when there are no peer cities.',
  },
  small_country_pool: {
    severity: 'warn',
    label: 'Small country pool (<20 cities)',
    detail: 'Within-country rarity is inflated when few peer cities exist.',
  },
};

export const BOUNDARY_SOURCE_LABELS: Record<string, string> = {
  locality: 'Locality polygon',
  locality_or_county_spatial: 'Locality / county fallback',
  county_spatial: 'County polygon (spatial)',
  county_direct: 'County polygon (direct)',
  localadmin_spatial: 'Local admin polygon',
  region_spatial: 'Region polygon (spatial)',
  region_direct: 'Region polygon (direct)',
  country_polygon: 'Country/territory polygon',
  country_union: 'Country union polygon',
};

export interface DimensionResult {
  id: DimensionId;
  status: string;
  label: string;
  tone: QualityTone;
  summary: string;
}

export interface CityQualityProfile {
  profile_version: number;
  dimensions: {
    street_sample: StreetSampleStatus;
    geography: GeographyStatus;
    metadata: MetadataStatus;
    road_width: RoadWidthStatus;
    founding_year: FoundingYearStatus;
    normalization: NormalizationStatus;
    comparison_pool: ComparisonPoolStatus;
  };
  dimensionList: DimensionResult[];
  boundary_source: string | null;
  missing_fields: CoreMetadataField[];
  caveats: CaveatCode[];
  warnCount: number;
  infoCount: number;
}

function finiteNumber(v: unknown): number | null {
  if (v == null || typeof v === 'boolean' || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function nonEmptyStr(v: unknown): boolean {
  return typeof v === 'string' && v.trim().length > 0;
}

function boundaryLabel(mode: string | null | undefined): string | null {
  if (!mode) return null;
  return BOUNDARY_SOURCE_LABELS[mode] ?? mode;
}

/** Build a city's transparent quality profile directly from its record
 *  and its country's quality context. Pure — never mutates `city`. */
export function buildCityQualityProfile(
  city: CityRow,
  countryCtx?: CityQualityCountrySummary | null,
  fallbackCountryCities?: number | null,
): CityQualityProfile {
  const pop = finiteNumber(city.pop);
  const hasPop = pop != null && pop > 0;

  const builtArea = finiteNumber(city.built_area);
  const hasBuiltArea = builtArea != null && builtArea > 0;

  const muniArea = finiteNumber(city.muni_area);
  const hasMuniArea = muniArea != null && muniArea > 0;

  const hasRegion = nonEmptyStr(city.region);

  const builtShare = finiteNumber(city.built_share);
  const vastFlag: unknown = city.vast_territory;
  const isVast = vastFlag === true || vastFlag === 1;

  const streets = finiteNumber(city.streets);
  const rawPps = finiteNumber(city.pop_per_street);
  const pps = hasPop && rawPps != null && rawPps > 0 ? rawPps : null;

  const meanWidth = finiteNumber(city.mean_width);
  const msSegs = finiteNumber(city.ms_segs);

  const founded = finiteNumber(city.founded);
  const foundedType = typeof city.founded_type === 'string' ? city.founded_type : null;

  // 1. street_sample
  let street_sample: StreetSampleStatus;
  if (streets == null || streets < 0) street_sample = 'missing';
  else if (streets < 50 || (pps != null && pps > 5000)) street_sample = 'very_sparse';
  else if (streets < 200 || (pps != null && pps > 2000)) street_sample = 'sparse';
  else if (streets < 500) street_sample = 'moderate';
  else street_sample = 'dense';

  // 2. geography
  let geography: GeographyStatus;
  if (!hasBuiltArea || !hasMuniArea || builtShare == null) geography = 'missing';
  else if (isVast) geography = 'vast_territory';
  else if (builtShare < 5.0) geography = 'sprawling';
  else if (builtShare < 25.0) geography = 'mixed';
  else geography = 'compact';

  // 3. metadata (canonical order)
  const missing_fields: CoreMetadataField[] = [];
  if (!hasPop) missing_fields.push('population');
  if (!hasBuiltArea) missing_fields.push('built_area');
  if (!hasMuniArea) missing_fields.push('muni_area');
  if (!hasRegion) missing_fields.push('region');

  const metadata: MetadataStatus = missing_fields.length === 4
    ? 'missing'
    : missing_fields.length > 0
      ? 'partial'
      : 'complete';

  // 4. road_width
  let road_width: RoadWidthStatus;
  if (meanWidth == null || msSegs == null || msSegs <= 0) road_width = 'missing';
  else if (msSegs < 100) road_width = 'thin';
  else if (msSegs < 500) road_width = 'moderate';
  else road_width = 'dense';

  // 5. founding_year (negative ancient years like -753 are valid, NOT missing)
  let founding_year: FoundingYearStatus;
  if (founded == null) founding_year = 'missing';
  else if (foundedType === 'earliest_record') founding_year = 'earliest_record';
  else founding_year = 'present';

  // 6. normalization (country-level rule coverage)
  let normalization: NormalizationStatus;
  const langs = countryCtx?.languages ?? [];
  const missingLangs = countryCtx?.missing_languages ?? [];
  const affixRules = finiteNumber(countryCtx?.affix_rules) ?? 0;
  if (!countryCtx || langs.length === 0 || affixRules <= 0) normalization = 'missing';
  else if (missingLangs.length > 0) normalization = 'partial';
  else normalization = 'configured';

  // 7. comparison_pool
  const rawPool = finiteNumber(countryCtx?.cities ?? fallbackCountryCities);
  const poolSize = rawPool != null && rawPool > 0 ? rawPool : null;
  let comparison_pool: ComparisonPoolStatus;
  if (poolSize == null) comparison_pool = 'missing';
  else if (poolSize === 1) comparison_pool = 'single_city';
  else if (poolSize < 20) comparison_pool = 'small_pool';
  else comparison_pool = 'adequate';

  const caveats: CaveatCode[] = [];
  if (streets != null && streets >= 0 && streets < 50) caveats.push('very_small_street_sample');
  else if (streets != null && streets >= 50 && streets < 200) caveats.push('small_street_sample');
  if (pps != null && pps > 2000) caveats.push('sparse_osm_for_population');
  if (geography === 'vast_territory') caveats.push('vast_territory_boundary');
  else if (geography === 'sprawling') caveats.push('low_built_share_boundary');
  if (missing_fields.includes('population')) caveats.push('missing_population');
  if (missing_fields.some((f) => f === 'built_area' || f === 'muni_area' || f === 'region')) {
    caveats.push('missing_metadata');
  }
  if (road_width === 'missing') caveats.push('missing_road_width');
  else if (road_width === 'thin') caveats.push('thin_road_width_sample');
  if (founding_year === 'missing') caveats.push('missing_founding_year');
  if (normalization === 'missing' || normalization === 'partial') {
    caveats.push('missing_normalization_rules');
  }
  if (comparison_pool === 'single_city') caveats.push('single_city_country');
  else if (comparison_pool === 'small_pool') caveats.push('small_country_pool');

  const boundary_source = countryCtx?.area_mode ?? null;
  const bLabel = boundaryLabel(boundary_source);

  const FIELD_LABEL: Record<CoreMetadataField, string> = {
    population: 'population',
    built_area: 'built area',
    muni_area: 'municipal area',
    region: 'region',
  };

  const summaries: Record<DimensionId, string> = {
    street_sample: streets == null || streets < 0
      ? 'No street count recorded.'
      : `${fmt(streets)} named streets${pps != null ? ` · ${fmt(Math.round(pps))} residents/street` : ''}`,
    geography: !hasBuiltArea || !hasMuniArea || builtShare == null
      ? 'Built-up or municipal area unavailable.'
      : `${fmt(builtShare, 1)}% built up (${fmt(builtArea, 1)} / ${fmt(muniArea, 1)} km²)${bLabel ? ` · ${bLabel}` : ''}`,
    metadata: metadata === 'complete'
      ? 'Population, built area, municipal area & region present.'
      : `Missing: ${missing_fields.map((f) => FIELD_LABEL[f]).join(', ')}`,
    road_width: road_width === 'missing'
      ? 'No Microsoft ML detections — not zero width.'
      : `${fmt(msSegs)} ML segments · mean ${fmt(meanWidth, 2)} m`,
    founding_year: founding_year === 'missing'
      ? 'No Wikidata founding year linked.'
      : founding_year === 'earliest_record'
        ? `Earliest written record: ${founded}`
        : `Wikidata inception: ${founded}`,
    normalization: !countryCtx
      ? 'Country rule metadata unavailable.'
      : normalization === 'missing'
        ? 'No affix rules configured for this country.'
        : `${fmt(affixRules)} affix rules (${langs.join(', ')})${countryCtx.multilingual_tags ? ' · multilingual tags' : ''}`,
    comparison_pool: poolSize == null
      ? 'Country pool size unavailable.'
      : `${fmt(poolSize)} ${poolSize === 1 ? 'city' : 'cities'} in country pool`,
  };

  const dimensions = {
    street_sample,
    geography,
    metadata,
    road_width,
    founding_year,
    normalization,
    comparison_pool,
  };

  const dimensionList: DimensionResult[] = DIMENSION_ORDER.map((id) => {
    const status = dimensions[id];
    const meta = STATUS_META[id][status] ?? { label: status, tone: 'missing' as QualityTone };
    return { id, status, label: meta.label, tone: meta.tone, summary: summaries[id] };
  });

  let warnCount = 0;
  let infoCount = 0;
  for (const code of caveats) {
    if (CAVEAT_META[code].severity === 'warn') warnCount++;
    else infoCount++;
  }

  return {
    profile_version: PROFILE_VERSION,
    dimensions,
    dimensionList,
    boundary_source,
    missing_fields,
    caveats,
    warnCount,
    infoCount,
  };
}

export interface CompareQualitySummary {
  hasWarnings: boolean;
  warnCities: number;
  mixedPools: boolean;
  summaryText: string;
}

/** Summarize whether compared cities have material coverage or pool caveats
 *  so users can separate data gaps from substantive differences. */
export function summarizeCompareQuality(profiles: (CityQualityProfile | null)[]): CompareQualitySummary {
  const valid = profiles.filter((p): p is CityQualityProfile => p != null);
  const warnCities = valid.filter((p) => p.warnCount > 0).length;
  const poolStatuses = new Set(valid.map((p) => p.dimensions.comparison_pool));
  const mixedPools = poolStatuses.size > 1;
  const hasSmallPool = valid.some(
    (p) => p.dimensions.comparison_pool === 'small_pool' || p.dimensions.comparison_pool === 'single_city',
  );
  const hasSparse = valid.some((p) => p.dimensions.street_sample === 'very_sparse'
    || p.caveats.includes('sparse_osm_for_population'));
  const hasMissingPop = valid.some((p) => p.caveats.includes('missing_population'));
  const hasVast = valid.some((p) => p.dimensions.geography === 'vast_territory');

  const reasons: string[] = [];
  if (hasSparse) reasons.push('sparse street coverage');
  if (hasVast) reasons.push('vast non-urban boundary');
  if (hasMissingPop) reasons.push('missing population');
  if (hasSmallPool || mixedPools) reasons.push('unequal/small country comparison pools');

  const hasWarnings = warnCities > 0 || mixedPools;
  const summaryText = hasWarnings
    ? `Coverage caution: ${reasons.length ? reasons.join(', ') : `${warnCities} cities carry warnings`} — compare scores with sample size and missingness in mind.`
    : 'All compared cities meet baseline coverage thresholds across the evaluated dimensions.';

  return { hasWarnings, warnCities, mixedPools, summaryText };
}
