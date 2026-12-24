import { describe, expect, it } from 'vitest';
import { US_STATE_CODES, US_STATE_NAMES, comparisonUnits } from './usStates';

const country = (code: string, cities: number) => ({
  code, name: code, cities, median_rarity: 20, mean_exclusive: 10,
  mean_numbered: 5, median_width: 12, median_street_m: 300,
});
const state = (code: string, name: string, cities: number) => ({
  code, name, cities, median_rarity: 22, mean_exclusive: 9,
  mean_numbered: 8, median_width: 12.2, median_street_m: 330,
});

describe('US state codes', () => {
  it('covers 50 states + DC, round-tripping names', () => {
    expect(Object.keys(US_STATE_CODES)).toHaveLength(51);
    expect(US_STATE_CODES.California).toBe('CA');
    expect(US_STATE_CODES['District of Columbia']).toBe('DC');
    expect(US_STATE_NAMES.TX).toBe('Texas');
  });
});

describe('comparisonUnits', () => {
  const countries = [country('US', 3492), country('IL', 75), country('FR', 900)];
  const states = [state('CA', 'California', 370), state('TX', 'Texas', 233)];

  it('keeps the US whole when the toggle is off', () => {
    const units = comparisonUnits(countries, states, false);
    expect(units.map((u) => u.id)).toEqual(['US', 'IL', 'FR']);
  });

  it('replaces the US with its states when split, preserving city totals', () => {
    const units = comparisonUnits(countries, states, true);
    expect(units.map((u) => u.id)).toEqual(['IL', 'FR', 'US-CA', 'US-TX']);
    expect(units.find((u) => u.id === 'US-CA')?.href).toBe('#/state/CA');
    expect(units.find((u) => u.id === 'US-CA')?.kind).toBe('state');
  });

  it('drops benchmark countries either way', () => {
    const withBench = [...countries, { ...country('XX', 1), benchmark: true }];
    expect(comparisonUnits(withBench, states, true).some((u) => u.id === 'XX')).toBe(false);
  });
});
