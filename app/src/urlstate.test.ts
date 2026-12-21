import { describe, it, expect } from 'vitest';
import { parseQuery, serializeQuery, globalFilterSchema } from './urlstate';
import { parseRoute } from './router';

describe('url state', () => {
  it('parses defaults for empty query', () => {
    expect(parseQuery('', globalFilterSchema)).toEqual({ cc: 'ALL', min: 20, metric: 'sqrt', q: '' });
  });
  it('parses and validates values', () => {
    expect(parseQuery('?cc=IL&min=500&metric=idf&q=herzl', globalFilterSchema))
      .toEqual({ cc: 'IL', min: 500, metric: 'idf', q: 'herzl' });
    // invalid values fall back to defaults
    expect(parseQuery('?min=37&metric=bogus', globalFilterSchema))
      .toEqual({ cc: 'ALL', min: 20, metric: 'sqrt', q: '' });
  });
  it('serializes omitting defaults and round-trips', () => {
    const state = { cc: 'IT', min: 250, metric: 'log', q: 'roma' };
    const s = serializeQuery(state, globalFilterSchema);
    expect(parseQuery(s, globalFilterSchema)).toEqual(state);
    expect(serializeQuery({ cc: 'ALL', min: 20, metric: 'sqrt', q: '' }, globalFilterSchema)).toBe('');
  });
});

describe('router', () => {
  it('parses profile routes', () => {
    expect(parseRoute('#/city/IL/jerusalem')).toMatchObject({ name: 'city', params: { cc: 'IL', slug: 'jerusalem' } });
    expect(parseRoute('#/country/it')).toMatchObject({ name: 'country', params: { cc: 'IT' } });
    expect(parseRoute('#/name/freedom?x=1')).toMatchObject({ name: 'name', params: { key: 'freedom' }, query: 'x=1' });
  });
  it('parses home and unknowns', () => {
    expect(parseRoute('').name).toBe('home');
    expect(parseRoute('#/').name).toBe('home');
    expect(parseRoute('#/nope').name).toBe('notfound');
  });
  it('redirects old-site tab hashes to nearest new route', () => {
    expect(parseRoute('#atlas').name).toBe('atlas');
    expect(parseRoute('#names-sec-cliches').name).toBe('names');
    expect(parseRoute('#history').params.slug).toBe('age-of-cities');
    expect(parseRoute('#cities-sec-table').name).toBe('lab');
    expect(parseRoute('#overview').name).toBe('home');
  });
});
