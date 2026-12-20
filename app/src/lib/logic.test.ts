import { describe, it, expect } from 'vitest';
import {
  fold, percentileLabel, haversineKm, similarCities, neighbors,
  histogram, matchScore, rankSearchHits, toCsv, type CityLike,
} from './logic';

describe('fold', () => {
  it('lowercases and strips accents', () => {
    expect(fold('São Paulo')).toBe('sao paulo');
    expect(fold('Zürich')).toBe('zurich');
    expect(fold('Malmö')).toBe('malmo');
    expect(fold('İSTANBUL')).toBe('istanbul');
  });
  it('maps special Latin letters', () => {
    expect(fold('Straße')).toBe('strasse');
    expect(fold('Ærøskøbing')).toBe('aeroskobing');
    expect(fold('Łódź')).toBe('lodz');
    expect(fold('Œuvre')).toBe('oeuvre');
  });
  it('transliterates Greek and Cyrillic', () => {
    expect(fold('Αθήνα')).toBe('athina');
    expect(fold('Москва')).toBe('moskva');
    expect(fold('Київ')).toBe('kiyiv');
  });
  it('strips Hebrew niqqud and Arabic vowel marks', () => {
    expect(fold('יְרוּשָׁלַיִם')).toBe('ירושלים');
    expect(fold('القَاهِرَة')).toBe('القاهره'); // ة folds to ه
  });
  it('normalizes apostrophes, hyphens and whitespace', () => {
    expect(fold("L'Aquila")).toBe('laquila');
    expect(fold('Saint-Denis')).toBe('saint denis');
    expect(fold('  New   York ')).toBe('new york');
    expect(fold('')).toBe('');
  });
});

describe('percentileLabel', () => {
  it('labels the tails as top/bottom', () => {
    expect(percentileLabel(96)).toBe('top 4%');
    expect(percentileLabel(99.6)).toBe('top 1%');
    expect(percentileLabel(85)).toBe('top 15%');
    expect(percentileLabel(12)).toBe('bottom 12%');
    expect(percentileLabel(0)).toBe('bottom 1%');
    expect(percentileLabel(15)).toBe('bottom 15%');
  });
  it('labels the middle as an ordinal percentile', () => {
    expect(percentileLabel(52)).toBe('52nd percentile');
    expect(percentileLabel(51)).toBe('51st percentile');
    expect(percentileLabel(53)).toBe('53rd percentile');
    expect(percentileLabel(21)).toBe('21st percentile');
    expect(percentileLabel(50)).toBe('50th percentile');
  });
  it('clamps out-of-range input', () => {
    expect(percentileLabel(140)).toBe('top 1%');
    expect(percentileLabel(-5)).toBe('bottom 1%');
    expect(percentileLabel(NaN)).toBe('—');
  });
});

describe('haversineKm', () => {
  it('measures known distances', () => {
    // Jerusalem → Tel Aviv ≈ 54 km
    const d = haversineKm({ lat: 31.78, lon: 35.22 }, { lat: 32.08, lon: 34.78 });
    expect(d).toBeGreaterThan(50);
    expect(d).toBeLessThan(58);
    // Paris → London ≈ 344 km
    expect(haversineKm({ lat: 48.85, lon: 2.35 }, { lat: 51.51, lon: -0.13 }))
      .toBeCloseTo(344, -1);
  });
  it('is zero for identical points and symmetric', () => {
    const a = { lat: 10, lon: 20 }, b = { lat: -30, lon: 110 };
    expect(haversineKm(a, a)).toBe(0);
    expect(haversineKm(a, b)).toBeCloseTo(haversineKm(b, a), 9);
  });
  it('accepts numeric strings, NaN on missing coords', () => {
    expect(haversineKm({ lat: '0', lon: '0' }, { lat: 0, lon: 1 })).toBeCloseTo(111.2, 0);
    expect(haversineKm({ lat: null, lon: 0 }, { lat: 0, lon: 0 })).toBeNaN();
    expect(haversineKm({ lat: undefined, lon: undefined }, { lat: 0, lon: 0 })).toBeNaN();
  });
});

const city = (over: Partial<CityLike>): CityLike => ({
  cc: 'IT', slug: 'x', name: 'X', lat: 45, lon: 9,
  rarity: 50, exclusive: 60, numbered: 5, streets: 1000,
  median_street_m: 200, mean_width: 8, ...over,
});

describe('similarCities', () => {
  const target = city({ slug: 'target' });
  const twin = city({ slug: 'twin', cc: 'FR' }); // identical metrics
  const near = city({ slug: 'near', cc: 'FR', rarity: 52, streets: 1200 });
  const far = city({ slug: 'far', cc: 'US', rarity: 5, exclusive: 10, numbered: 80, streets: 20000, median_street_m: 900, mean_width: 20 });
  const sparse = city({ slug: 'sparse', cc: 'FR', rarity: 50, exclusive: null, numbered: null, streets: null, median_street_m: null, mean_width: null });
  const all = [target, far, sparse, near, twin];

  it('ranks identical first, then near, then far; excludes self', () => {
    const res = similarCities(target, all, 5);
    expect(res.map((r) => r.slug)).toEqual(['twin', 'near', 'far']);
    expect(res[0].distance).toBe(0);
    expect(res[1].distance).toBeLessThan(res[2].distance);
  });
  it('ignores null dimensions but requires ≥2 shared', () => {
    // sparse shares only rarity with target → excluded above.
    const partial = city({ slug: 'partial', cc: 'FR', exclusive: null, mean_width: null });
    const res = similarCities(target, [target, partial], 5);
    expect(res).toHaveLength(1);
    expect(res[0].distance).toBe(0); // identical on the 4 shared dims
  });
  it('respects n', () => {
    expect(similarCities(target, all, 1)).toHaveLength(1);
    expect(similarCities(target, all, 0)).toHaveLength(0);
  });
});

describe('neighbors', () => {
  it('sorts by distance, excludes self and coord-less rows', () => {
    const home = city({ slug: 'home', lat: 45, lon: 9 });
    const close = city({ slug: 'close', lat: 45.1, lon: 9.1 });
    const distant = city({ slug: 'distant', lat: 40, lon: 9 });
    const lost = city({ slug: 'lost', lat: null, lon: null });
    const res = neighbors(home, [distant, lost, home, close], 5);
    expect(res.map((r) => r.city.slug)).toEqual(['close', 'distant']);
    expect(res[0].km).toBeLessThan(res[1].km);
    expect(neighbors(home, [home, close, distant], 1)).toHaveLength(1);
  });
});

describe('histogram', () => {
  it('bins values, last bin includes the max', () => {
    const bins = histogram([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 5);
    expect(bins).toHaveLength(5);
    expect(bins.map((b) => b.count)).toEqual([2, 2, 2, 2, 3]);
    expect(bins[0]).toMatchObject({ lo: 0, hi: 2 });
    expect(bins[4]).toMatchObject({ lo: 8, hi: 10 });
    expect(bins.reduce((s, b) => s + b.count, 0)).toBe(11);
  });
  it('handles empty, non-finite and constant input', () => {
    expect(histogram([], 10)).toEqual([]);
    expect(histogram([NaN, Infinity, null, undefined], 10)).toEqual([]);
    expect(histogram([7, 7, 7], 10)).toEqual([{ lo: 7, hi: 7, count: 3 }]);
    expect(histogram([1, 2, 3], 0)).toHaveLength(1);
  });
  it('supports a fixed domain, clamping outliers into edge bins', () => {
    const bins = histogram([0, 25, 50, 99, 100, -5, 140, null], 4, 0, 100);
    expect(bins.map((b) => [b.lo, b.hi])).toEqual([[0, 25], [25, 50], [50, 75], [75, 100]]);
    expect(bins.map((b) => b.count)).toEqual([2, 1, 1, 3]);
    // fixed domain still yields bins for empty data (stable chart axes)
    expect(histogram([], 20, 0, 100)).toHaveLength(20);
  });
});

describe('matchScore / rankSearchHits', () => {
  it('scores exact > prefix > word-prefix > substring > none', () => {
    expect(matchScore('roma', 'Roma')).toBe(100);
    expect(matchScore('rom', 'Roma')).toBe(80);
    expect(matchScore('york', 'New York')).toBe(60);
    expect(matchScore('ork', 'New York')).toBe(40);
    expect(matchScore('xyz', 'New York')).toBe(0);
    expect(matchScore('', 'Roma')).toBe(0);
  });
  it('matches across accents and scripts', () => {
    expect(matchScore('sao', 'São Paulo')).toBe(80);
    expect(matchScore('moskva', 'Москва')).toBe(100);
  });
  it('prefix beats substring regardless of weight; weight breaks ties', () => {
    const items = [
      { name: 'New York', pop: 8_000_000 },   // word-prefix for "york"
      { name: 'York', pop: 200_000 },          // exact
      { name: 'Yorktown', pop: 10_000 },       // prefix
      { name: 'Boston', pop: 700_000 },        // no match
    ];
    const res = rankSearchHits('york', items, (i) => i.name, (i) => i.pop);
    expect(res.map((r) => r.item.name)).toEqual(['York', 'Yorktown', 'New York']);
    const ties = rankSearchHits('san', [
      { name: 'San Small', pop: 10 }, { name: 'San Big', pop: 10_000_000 },
    ], (i) => i.name, (i) => i.pop);
    expect(ties[0].item.name).toBe('San Big');
  });
  it('accepts multiple texts per item (name + local name)', () => {
    const res = rankSearchHits('athina', [{ name: 'Athens', local: 'Αθήνα' }],
      (i) => [i.name, i.local]);
    expect(res).toHaveLength(1);
    expect(res[0].score).toBe(100);
  });
});

describe('toCsv', () => {
  it('writes header + rows with CRLF', () => {
    expect(toCsv([{ city: 'Roma', streets: 100 }, { city: 'Milano', streets: 200 }]))
      .toBe('city,streets\r\nRoma,100\r\nMilano,200');
  });
  it('quotes commas, quotes, newlines and edge spaces', () => {
    expect(toCsv([{ name: 'Washington, D.C.', note: 'say "hi"', multi: 'a\nb', pad: ' x ' }]))
      .toBe('name,note,multi,pad\r\n"Washington, D.C.","say ""hi""","a\nb"," x "');
  });
  it('unions keys in first-seen order; missing/null become empty', () => {
    expect(toCsv([{ a: 1 }, { b: null, a: 2 }])).toBe('a,b\r\n1,\r\n2,');
    expect(toCsv([])).toBe('');
  });
  it('joins arrays and formats booleans', () => {
    expect(toCsv([{ tags: ['a', 'b'], ok: true }])).toBe('tags,ok\r\na | b,true');
  });
});
