/** Optional split of the United States into its 50 states + DC as
 *  separate comparison units, like countries. Rarity is recomputed
 *  within each state with the pipeline's within-country formula (a name
 *  in n cities of the state weighs 1/sqrt(n)), so a state's median is
 *  directly comparable to a country's; the within-US scores ride along
 *  as secondary *_us fields. State membership comes
 *  from the `region` field already carried by every US city record
 *  (Overture divisions), aggregated at index-build time into the lazy
 *  us-states.json; first paint never pays for it. */

export const US_STATE_CODES: Record<string, string> = {
  Alabama: 'AL', Alaska: 'AK', Arizona: 'AZ', Arkansas: 'AR',
  California: 'CA', Colorado: 'CO', Connecticut: 'CT', Delaware: 'DE',
  'District of Columbia': 'DC', Florida: 'FL', Georgia: 'GA',
  Hawaii: 'HI', Idaho: 'ID', Illinois: 'IL', Indiana: 'IN', Iowa: 'IA',
  Kansas: 'KS', Kentucky: 'KY', Louisiana: 'LA', Maine: 'ME',
  Maryland: 'MD', Massachusetts: 'MA', Michigan: 'MI', Minnesota: 'MN',
  Mississippi: 'MS', Missouri: 'MO', Montana: 'MT', Nebraska: 'NE',
  Nevada: 'NV', 'New Hampshire': 'NH', 'New Jersey': 'NJ',
  'New Mexico': 'NM', 'New York': 'NY', 'North Carolina': 'NC',
  'North Dakota': 'ND', Ohio: 'OH', Oklahoma: 'OK', Oregon: 'OR',
  Pennsylvania: 'PA', 'Rhode Island': 'RI', 'South Carolina': 'SC',
  'South Dakota': 'SD', Tennessee: 'TN', Texas: 'TX', Utah: 'UT',
  Vermont: 'VT', Virginia: 'VA', Washington: 'WA',
  'West Virginia': 'WV', Wisconsin: 'WI', Wyoming: 'WY',
};
export const US_STATE_NAMES: Record<string, string> = Object.fromEntries(
  Object.entries(US_STATE_CODES).map(([name, code]) => [code, name]),
);

const TOGGLE_KEY = 'wsr-split-us-states';
const TOGGLE_EVENT = 'wsr-split-us-states-change';

export function splitUsStates(): boolean {
  try { return localStorage.getItem(TOGGLE_KEY) === '1'; } catch { return false; }
}
export function setSplitUsStates(on: boolean): void {
  try { localStorage.setItem(TOGGLE_KEY, on ? '1' : '0'); } catch { /* blocked */ }
  try { dispatchEvent(new CustomEvent(TOGGLE_EVENT, { detail: on })); } catch { /* noop */ }
}
export function onSplitUsStatesChange(fn: (on: boolean) => void): () => void {
  const handler = (e: Event) => fn(Boolean((e as CustomEvent).detail));
  addEventListener(TOGGLE_EVENT, handler);
  return () => removeEventListener(TOGGLE_EVENT, handler);
}

/** One row of the countries/states comparison table. */
export interface ComparisonUnit {
  id: string;            // country code, or US-CA for a state
  name: string;
  kind: 'country' | 'state';
  href: string;
  cities: number;
  median_rarity: number;
  mean_exclusive: number;
  mean_numbered: number;
  median_width: number | null;
  median_street_m: number;
}

interface CountryLike {
  code: string; name: string; cities: number; median_rarity: number;
  mean_exclusive: number; mean_numbered: number;
  median_width: number | null; median_street_m: number; benchmark?: boolean;
}
interface StateLike extends Omit<CountryLike, 'code' | 'benchmark'> { code: string }

/** Countries as-is, or with the US replaced by its states when split. */
export function comparisonUnits(
  countries: CountryLike[], states: StateLike[], split: boolean,
): ComparisonUnit[] {
  const units: ComparisonUnit[] = countries
    .filter((c) => !c.benchmark && !(split && c.code === 'US'))
    .map((c) => ({
      id: c.code, name: c.name, kind: 'country' as const,
      href: `#/country/${c.code}`, cities: c.cities,
      median_rarity: c.median_rarity, mean_exclusive: c.mean_exclusive,
      mean_numbered: c.mean_numbered, median_width: c.median_width,
      median_street_m: c.median_street_m,
    }));
  if (split) {
    for (const s of states) {
      units.push({
        id: `US-${s.code}`, name: `${s.name} (US)`, kind: 'state',
        href: `#/state/${s.code}`, cities: s.cities,
        median_rarity: s.median_rarity, mean_exclusive: s.mean_exclusive,
        mean_numbered: s.mean_numbered, median_width: s.median_width,
        median_street_m: s.median_street_m,
      });
    }
  }
  return units;
}
