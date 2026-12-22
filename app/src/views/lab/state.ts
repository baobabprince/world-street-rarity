import type { CityRow } from '../../data/client';
import type { QuerySchema } from '../../urlstate';
import { isMetricId } from '../../lib/metrics';
import { eraOfYear } from '../../lib/regions';
import { isNum } from '../../lib/stats';

/** Full Lab state — every field shareable via URL (#/lab?x=founded&y=rarity…). */
export type LabState = {
  view: string;        // scatter | dist | compare | table
  x: string; y: string;
  color: string;       // region | country | none
  size: string;        // pop | streets | uniform
  logx: boolean; logy: boolean;
  min: number;
  region: string;      // macro-region id or ALL
  cc: string[];        // country codes filter (empty = all)
  era: string;         // historical era id or ALL
  bench: boolean;      // include NY/SG benchmarks
  dm: string;          // distribution metric
  split: string;       // region | countries
  dscale: string;      // distribution x scale: auto | linear | log
  countries: string[]; // country-compare selection
  preset: string;      // table column preset
  cols: string[];      // explicit table columns (overrides preset)
  sort: string;        // table sort column id
  dir: string;         // asc | desc
  q: string;           // table text filter
  widthonly: boolean;
};

export const labSchema: QuerySchema<LabState> = {
  view: { default: 'scatter', parse: (r) => (['scatter', 'dist', 'compare', 'table'].includes(r) ? r : undefined) },
  x: { default: 'built_area', parse: (r) => (isMetricId(r) ? r : undefined) },
  y: { default: 'rarity', parse: (r) => (isMetricId(r) ? r : undefined) },
  color: { default: 'region', parse: (r) => (['region', 'country', 'none'].includes(r) ? r : undefined) },
  size: { default: 'pop', parse: (r) => (['pop', 'streets', 'uniform'].includes(r) ? r : undefined) },
  logx: { default: true },
  logy: { default: false },
  min: { default: 500, parse: (r) => { const n = parseInt(r, 10); return [20, 50, 100, 250, 500, 1000].includes(n) ? n : undefined; } },
  region: { default: 'ALL' },
  cc: { default: [] as string[] },
  era: { default: 'ALL' },
  bench: { default: false },
  dm: { default: 'rarity', parse: (r) => (isMetricId(r) ? r : undefined) },
  split: { default: 'region', parse: (r) => (['region', 'countries'].includes(r) ? r : undefined) },
  dscale: { default: 'auto', parse: (r) => (['auto', 'linear', 'log'].includes(r) ? r : undefined) },
  countries: { default: [] as string[] },
  preset: { default: 'overview' },
  cols: { default: [] as string[] },
  sort: { default: 'rarity' },
  dir: { default: 'desc', parse: (r) => (['asc', 'desc'].includes(r) ? r : undefined) },
  q: { default: '' },
  widthonly: { default: false },
};

export const num = (v: unknown): number | null => (isNum(v as number) ? (v as number) : null);
export const cityId = (c: CityRow): string => `${c.cc}/${c.slug}`;

/** Global Lab filters: min streets, region, countries, era, benchmarks. */
export function applyFilters(cities: readonly CityRow[], s: LabState): CityRow[] {
  return cities.filter((c) =>
    Number(c.streets) >= s.min &&
    (s.bench || !c.benchmark) &&
    (s.region === 'ALL' || c.macro === s.region) &&
    (s.cc.length === 0 || s.cc.includes(String(c.cc))) &&
    (s.era === 'ALL' || eraOfYear(num(c.founded))?.id === s.era),
  );
}

export interface PresetQuestion {
  id: string; question: string; patch: Partial<LabState>;
}
/** "Try it yourself" entry points; takeaways are computed live in Lab.tsx. */
export const PRESET_QUESTIONS: PresetQuestion[] = [
  {
    id: 'age', question: 'Do older cities invent more?',
    patch: { view: 'scatter', x: 'founded', y: 'rarity', logx: false, logy: false, min: 500 },
  },
  {
    id: 'wide', question: 'Wide streets, generic names?',
    patch: { view: 'scatter', x: 'mean_width', y: 'cliche_gap', logx: false, logy: false, min: 500 },
  },
  {
    id: 'size', question: 'Does size predict originality?',
    patch: { view: 'scatter', x: 'built_area', y: 'rarity', logx: true, logy: false, min: 500 },
  },
  {
    id: 'numbered', question: 'Where do numbers replace names?',
    patch: { view: 'dist', dm: 'numbered', split: 'region', min: 500 },
  },
];
