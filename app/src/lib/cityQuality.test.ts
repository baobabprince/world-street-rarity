// @ts-expect-error @types/node is not installed in app tsconfig
import { readFileSync, existsSync } from 'node:fs';
// @ts-expect-error @types/node is not installed in app tsconfig
import { join, dirname } from 'node:path';
// @ts-expect-error @types/node is not installed in app tsconfig
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  buildCityQualityProfile, summarizeCompareQuality, CAVEAT_CODES,
} from './cityQuality';
import type { CityQualityCountrySummary, CityRow } from '../data/client';
import { NO_DATA } from './metrics';

function baseCity(patch: Partial<CityRow> = {}): CityRow {
  return {
    slug: 'example',
    cc: 'XX',
    name: 'Example',
    region: 'Central',
    pop: 100_000,
    built_area: 20,
    muni_area: 50,
    built_share: 40,
    vast_territory: 0,
    streets: 800,
    pop_per_street: 125,
    mean_width: 11.5,
    ms_segs: 1200,
    founded: 1850,
    founded_type: 'founded',
    rarity: 42.3,
    ...patch,
  };
}

function baseCtx(patch: Partial<CityQualityCountrySummary> = {}): CityQualityCountrySummary {
  return {
    area_mode: 'locality',
    languages: ['en'],
    missing_languages: [],
    affix_rules: 25,
    multilingual_tags: false,
    cities: 50,
    ...patch,
  };
}

function readJsonOrParts(filePath: string): unknown {
  if (existsSync(filePath)) return JSON.parse(readFileSync(filePath, 'utf8'));
  let text = '';
  for (let i = 1; ; i++) {
    const p = `${filePath}.part${String(i).padStart(2, '0')}`;
    if (!existsSync(p)) break;
    text += readFileSync(p, 'utf8');
  }
  if (!text) throw new Error(`Missing ${filePath}`);
  return JSON.parse(text);
}

describe('city quality profile (#34)', () => {
  it('evaluates a complete city cleanly without mutating city or rarity', () => {
    const city = baseCity();
    const snap = JSON.stringify(city);
    const p = buildCityQualityProfile(city, baseCtx());
    expect(JSON.stringify(city)).toBe(snap);
    expect(p.dimensions).toEqual({
      street_sample: 'dense',
      geography: 'compact',
      metadata: 'complete',
      road_width: 'dense',
      founding_year: 'present',
      normalization: 'configured',
      comparison_pool: 'adequate',
    });
    expect(p.missing_fields).toEqual([]);
    expect(p.caveats).toEqual([]);
    expect(p.warnCount).toBe(0);
    expect(p.infoCount).toBe(0);
  });

  it('keeps missing strictly distinct from low/sparse/zero across all dimensions', () => {
    const p = buildCityQualityProfile(
      baseCity({
        pop: 0,
        built_area: null,
        muni_area: 0,
        built_share: null,
        region: '  ',
        streets: null,
        pop_per_street: 9999,
        mean_width: null,
        ms_segs: 0,
        founded: null,
        founded_type: null,
      }),
      null,
    );
    expect(p.dimensions).toEqual({
      street_sample: 'missing',
      geography: 'missing',
      metadata: 'missing',
      road_width: 'missing',
      founding_year: 'missing',
      normalization: 'missing',
      comparison_pool: 'missing',
    });
    for (const d of p.dimensionList) {
      expect(d.label, d.id).toBe(NO_DATA);
      expect(d.tone, d.id).toBe('missing');
    }
    expect(p.missing_fields).toEqual(['population', 'built_area', 'muni_area', 'region']);
    expect(p.caveats).toContain('missing_population');
    expect(p.caveats).toContain('missing_metadata');
    expect(p.caveats).toContain('missing_road_width');
    expect(p.caveats).toContain('missing_founding_year');
    expect(p.caveats).toContain('missing_normalization_rules');
    expect(p.caveats).not.toContain('sparse_osm_for_population');
    expect(p.caveats).not.toContain('thin_road_width_sample');
  });

  it('matches all boundary rules including negative ancient founding years', () => {
    expect(buildCityQualityProfile(baseCity({ streets: 49 }), baseCtx()).dimensions.street_sample).toBe('very_sparse');
    expect(buildCityQualityProfile(baseCity({ streets: 50 }), baseCtx()).dimensions.street_sample).toBe('sparse');
    expect(buildCityQualityProfile(baseCity({ streets: 199 }), baseCtx()).dimensions.street_sample).toBe('sparse');
    expect(buildCityQualityProfile(baseCity({ streets: 200 }), baseCtx()).dimensions.street_sample).toBe('moderate');
    expect(buildCityQualityProfile(baseCity({ streets: 499 }), baseCtx()).dimensions.street_sample).toBe('moderate');
    expect(buildCityQualityProfile(baseCity({ streets: 500 }), baseCtx()).dimensions.street_sample).toBe('dense');
    expect(buildCityQualityProfile(baseCity({ streets: 600, pop_per_street: 2000.1 }), baseCtx()).dimensions.street_sample).toBe('sparse');
    expect(buildCityQualityProfile(baseCity({ streets: 600, pop_per_street: 5000.1 }), baseCtx()).dimensions.street_sample).toBe('very_sparse');

    expect(buildCityQualityProfile(baseCity({ built_share: 4.9 }), baseCtx()).dimensions.geography).toBe('sprawling');
    expect(buildCityQualityProfile(baseCity({ built_share: 5.0 }), baseCtx()).dimensions.geography).toBe('mixed');
    expect(buildCityQualityProfile(baseCity({ built_share: 24.9 }), baseCtx()).dimensions.geography).toBe('mixed');
    expect(buildCityQualityProfile(baseCity({ built_share: 25.0 }), baseCtx()).dimensions.geography).toBe('compact');
    expect(buildCityQualityProfile(baseCity({ built_share: 0.0, vast_territory: 1 }), baseCtx()).dimensions.geography).toBe('vast_territory');

    expect(buildCityQualityProfile(baseCity({ ms_segs: 99 }), baseCtx()).dimensions.road_width).toBe('thin');
    expect(buildCityQualityProfile(baseCity({ ms_segs: 100 }), baseCtx()).dimensions.road_width).toBe('moderate');
    expect(buildCityQualityProfile(baseCity({ ms_segs: 500 }), baseCtx()).dimensions.road_width).toBe('dense');

    expect(buildCityQualityProfile(baseCity({ founded: -753 }), baseCtx()).dimensions.founding_year).toBe('present');
    expect(buildCityQualityProfile(baseCity({ founded: 1249, founded_type: 'earliest_record' }), baseCtx()).dimensions.founding_year).toBe('earliest_record');

    expect(buildCityQualityProfile(baseCity(), baseCtx({ missing_languages: ['zz'] })).dimensions.normalization).toBe('partial');
    expect(buildCityQualityProfile(baseCity(), baseCtx({ affix_rules: 0 })).dimensions.normalization).toBe('missing');

    expect(buildCityQualityProfile(baseCity(), baseCtx({ cities: 1 })).dimensions.comparison_pool).toBe('single_city');
    expect(buildCityQualityProfile(baseCity(), baseCtx({ cities: 19 })).dimensions.comparison_pool).toBe('small_pool');
    expect(buildCityQualityProfile(baseCity(), baseCtx({ cities: 20 })).dimensions.comparison_pool).toBe('adequate');
  });

  it('summarizes comparison caveats honestly', () => {
    const clean = buildCityQualityProfile(baseCity(), baseCtx());
    const sparse = buildCityQualityProfile(baseCity({ streets: 40 }), baseCtx());
    expect(summarizeCompareQuality([clean, clean]).hasWarnings).toBe(false);
    const mixed = summarizeCompareQuality([clean, sparse]);
    expect(mixed.hasWarnings).toBe(true);
    expect(mixed.warnCities).toBe(1);
    expect(mixed.summaryText).toContain('sparse street coverage');
  });

  it('matches Python data/city_quality.json verbatim on real benchmark cities', () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const dataDir = join(here, '..', '..', '..', 'data');
    const cq = JSON.parse(readFileSync(join(dataDir, 'city_quality.json'), 'utf8')) as {
      caveat_codes: string[];
      status_tables: Record<string, string[]>;
      countries: Record<string, CityQualityCountrySummary>;
      cities: { fields: string[]; rows: [string, string, number, number, number, number, number, number, number, number[]][] };
    };
    expect(cq.caveat_codes).toEqual([...CAVEAT_CODES]);

    const rowMap = new Map(cq.cities.rows.map((r) => [`${r[0]}:${r[1]}`, r]));
    const dimKeys = Object.keys(cq.status_tables);
    const targets: [string, string][] = [
      ['IT', 'Rome'],
      ['NG', 'Lagos'],
      ['IL', 'Shefaram'],
      ['AU', 'Broome'],
      ['AD', 'Canillo'],
      ['SG', 'Singapore'],
    ];

    for (const [cc, name] of targets) {
      const rawCities = readJsonOrParts(join(dataDir, 'countries', `${cc}.json`)) as Record<string, unknown>[];
      const raw = rawCities.find((c) => c.name === name);
      expect(raw, `${cc}/${name}`).toBeDefined();
      const pyRow = rowMap.get(`${cc}:${String(raw!.id)}`);
      expect(pyRow, `pyRow ${cc}/${name}`).toBeDefined();

      // Mirror app/scripts/build-indexes.mjs mapping exactly
      const pop = Number(raw!.population);
      const cityRow: CityRow = {
        slug: name.toLowerCase(),
        cc,
        name: String(raw!.name),
        region: (raw!.region as string | null) ?? null,
        pop: Number.isFinite(pop) && pop > 0 ? pop : null,
        streets: (raw!.streets as number | null) ?? null,
        pop_per_street: (raw!.pop_per_street as number | null) ?? null,
        built_area: (raw!.built_area_km2 as number | null) ?? null,
        muni_area: (raw!.muni_area_km2 as number | null) ?? null,
        built_share: (raw!.built_share_pct as number | null) ?? null,
        vast_territory: raw!.vast_territory ? 1 : 0,
        mean_width: (raw!.mean_width_m as number | null) ?? null,
        ms_segs: (raw!.ms_road_segs as number | null) ?? null,
        founded: (raw!.founded_year as number | null) ?? null,
        founded_type: (raw!.founded_type as string | null) ?? null,
      };
      const tsProfile = buildCityQualityProfile(cityRow, cq.countries[cc]);
      const pyDims = Object.fromEntries(
        dimKeys.map((k, i) => [k, cq.status_tables[k][pyRow![2 + i] as number]]),
      );
      const pyCavs = pyRow![9].map((ci) => cq.caveat_codes[ci]);

      expect(tsProfile.dimensions, `${cc}/${name} dims`).toEqual(pyDims);
      expect(tsProfile.caveats, `${cc}/${name} caveats`).toEqual(pyCavs);
    }
  });
});
