import { describe, expect, it } from 'vitest';
import {
  pearson, spearman, ols, summarize, brushSelect, percentileRank, corrLabel,
} from './stats';
import { gradientColor, normOnDomain, metricById, isMetricId } from './metrics';
import { eraOfYear, regionById, MACRO_REGIONS } from './regions';
import { parseQuery, serializeQuery } from '../urlstate';
import { labSchema, applyFilters, PRESET_QUESTIONS } from '../views/lab/state';
import { COLUMNS, COLUMN_PRESETS } from '../views/lab/Table';
import { toCsv } from './logic';
import type { CityRow } from '../data/client';

describe('correlation', () => {
  it('pearson of a perfect line is 1, reversed is -1', () => {
    expect(pearson([1, 2, 3, 4], [2, 4, 6, 8])).toBeCloseTo(1);
    expect(pearson([1, 2, 3, 4], [8, 6, 4, 2])).toBeCloseTo(-1);
  });
  it('spearman is rank-based and handles ties', () => {
    expect(spearman([10, 20, 30], [1, 5, 9])).toBeCloseTo(1);
    // monotone but nonlinear: spearman 1, pearson < 1
    expect(spearman([1, 2, 3, 4], [1, 4, 9, 16])).toBeCloseTo(1);
    expect(pearson([1, 2, 3, 4], [1, 4, 9, 16])).toBeLessThan(0.99);
    expect(Number.isNaN(spearman([1, 1, 1], [1, 2, 3]))).toBe(true);
  });
  it('ols recovers slope/intercept and R²', () => {
    const fit = ols([0, 1, 2, 3], [1, 3, 5, 7]);
    expect(fit.slope).toBeCloseTo(2);
    expect(fit.intercept).toBeCloseTo(1);
    expect(fit.r2).toBeCloseTo(1);
  });
  it('corrLabel describes strength and sign', () => {
    expect(corrLabel(0.05)).toContain('negligible');
    expect(corrLabel(-0.62)).toBe('strong negative');
  });
});

describe('brush + summary', () => {
  const pts = [
    { x: 1, y: 1 }, { x: 2, y: 5 }, { x: 9, y: 9 }, { x: 5, y: 2 },
  ];
  it('selects points inside the rectangle regardless of drag direction', () => {
    expect(brushSelect(pts, { x0: 0, x1: 6, y0: 0, y1: 6 })).toEqual([0, 1, 3]);
    expect(brushSelect(pts, { x0: 6, x1: 0, y0: 6, y1: 0 })).toEqual([0, 1, 3]);
    expect(brushSelect(pts, { x0: 20, x1: 30, y0: 20, y1: 30 })).toEqual([]);
  });
  it('summarize gives median/quartiles', () => {
    const s = summarize([1, 2, 3, 4, 100]);
    expect(s.n).toBe(5);
    expect(s.median).toBe(3);
    expect(s.max).toBe(100);
  });
  it('percentileRank is null for missing, 0..100 otherwise', () => {
    expect(percentileRank(null, [1, 2, 3])).toBeNull();
    expect(percentileRank(3, [1, 2, 3])).toBe(100);
    expect(percentileRank(1, [1, 2, 3])).toBe(0);
  });
});

describe('metrics + regions', () => {
  it('gradient endpoints and domain normalization clamp', () => {
    expect(gradientColor(0)).toBe('rgb(239,68,68)');
    expect(gradientColor(1)).toBe('rgb(16,185,129)');
    expect(normOnDomain(150, [0, 100])).toBe(1);
    expect(normOnDomain(-5, [0, 100])).toBe(0);
  });
  it('metric registry resolves and validates', () => {
    expect(metricById('cliche_gap').domain).toEqual([-30, 30]);
    expect(isMetricId('founded')).toBe(true);
    expect(isMetricId('nope')).toBe(false);
  });
  it('eras and macro-regions preserved and cover all regions without bench', () => {
    expect(eraOfYear(-800)?.id).toBe('antiquity');
    expect(eraOfYear(1850)?.id).toBe('industrial');
    expect(eraOfYear(null)).toBeNull();
    expect(regionById('middleeast')?.codes).toEqual(expect.arrayContaining(['IL', 'PS']));
    expect(regionById('seasia')?.codes).toEqual(expect.arrayContaining(['SG', 'TL']));
    expect(regionById('eastasia')?.codes).toEqual(expect.arrayContaining(['CN', 'JP', 'KR', 'TW', 'HK', 'MO', 'KP']));
    expect(regionById('bench')).toBeNull();
    const allCodes = MACRO_REGIONS.flatMap((m) => m.codes);
    expect(new Set(allCodes).size).toBe(allCodes.length);
  });
});

describe('lab URL state', () => {
  it('round-trips a full configuration', () => {
    const state = parseQuery(
      'view=scatter&x=founded&y=rarity&logx=0&min=1000&region=south&cc=IT,ES&era=medieval&color=country',
      labSchema,
    );
    expect(state.x).toBe('founded');
    expect(state.logx).toBe(false);
    expect(state.cc).toEqual(['IT', 'ES']);
    const again = parseQuery(serializeQuery(state, labSchema), labSchema);
    expect(again).toEqual(state);
  });
  it('defaults are omitted and invalid values fall back', () => {
    const state = parseQuery('x=bogus&view=wat&min=7', labSchema);
    expect(state.x).toBe('built_area');
    expect(state.view).toBe('scatter');
    expect(state.min).toBe(500);
    expect(serializeQuery(parseQuery('', labSchema), labSchema)).toBe('');
  });
  it('preset questions produce valid state patches', () => {
    for (const p of PRESET_QUESTIONS) {
      const merged = { ...parseQuery('', labSchema), ...p.patch };
      const round = parseQuery(serializeQuery(merged, labSchema), labSchema);
      expect(round.view).toBe(merged.view);
      if (p.patch.x) expect(round.x).toBe(p.patch.x);
      if (p.patch.dm) expect(round.dm).toBe(p.patch.dm);
    }
  });
});

describe('filters', () => {
  const city = (patch: Partial<CityRow>): CityRow => ({
    slug: 'x', cc: 'IT', name: 'X', streets: 600, benchmark: 0,
    macro: 'south', founded: 1200, ...patch,
  } as CityRow);
  const base = parseQuery('', labSchema);
  it('applies min streets, region, country, era, benchmark', () => {
    const cities = [
      city({}),
      city({ streets: 100 }),
      city({ cc: 'FR', macro: 'west' }),
      city({ benchmark: 1, cc: 'NY', macro: 'bench' }),
      city({ founded: 1950 }),
    ];
    expect(applyFilters(cities, base)).toHaveLength(3);
    expect(applyFilters(cities, { ...base, region: 'south' })).toHaveLength(2);
    expect(applyFilters(cities, { ...base, cc: ['FR'] })).toHaveLength(1);
    expect(applyFilters(cities, { ...base, era: 'medieval' })).toHaveLength(2);
    expect(applyFilters(cities, { ...base, bench: true })).toHaveLength(4);
  });
});

describe('table columns + CSV', () => {
  it('preserves the old Explorer: 37 columns, 5 presets, all resolvable', () => {
    expect(COLUMNS).toHaveLength(37);
    expect(Object.keys(COLUMN_PRESETS)).toEqual(
      ['overview', 'naming', 'dimensions', 'urban', 'history']);
    for (const preset of Object.values(COLUMN_PRESETS)) {
      for (const id of preset.cols) {
        expect(COLUMNS.some((c) => c.id === id), `${preset.label}:${id}`).toBe(true);
      }
    }
  });
  it('CSV escapes commas and quotes', () => {
    const csv = toCsv([{ city: 'Washington, D.C.', note: 'say "hi"', n: 3 }]);
    expect(csv).toContain('"Washington, D.C."');
    expect(csv).toContain('"say ""hi"""');
  });
});
