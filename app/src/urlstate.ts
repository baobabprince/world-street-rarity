/** Typed URL query-state: parse/serialize with defaults omitted. */

export type QueryValue = string | number | boolean | string[];
export type QuerySchema<T extends Record<string, QueryValue>> = {
  [K in keyof T]: { default: T[K]; parse?: (raw: string) => T[K] | undefined };
};

export function parseQuery<T extends Record<string, QueryValue>>(
  search: string,
  schema: QuerySchema<T>,
): T {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const out = {} as T;
  for (const key of Object.keys(schema) as (keyof T)[]) {
    const spec = schema[key];
    const raw = params.get(key as string);
    if (raw == null || raw === '') { out[key] = spec.default; continue; }
    if (spec.parse) {
      const v = spec.parse(raw);
      out[key] = v === undefined ? spec.default : v;
    } else if (typeof spec.default === 'number') {
      const n = Number(raw);
      out[key] = (Number.isFinite(n) ? n : spec.default) as T[keyof T];
    } else if (typeof spec.default === 'boolean') {
      out[key] = (raw === '1' || raw === 'true') as T[keyof T];
    } else if (Array.isArray(spec.default)) {
      out[key] = raw.split(',').filter(Boolean) as T[keyof T];
    } else {
      out[key] = raw as T[keyof T];
    }
  }
  return out;
}

export function serializeQuery<T extends Record<string, QueryValue>>(
  state: T,
  schema: QuerySchema<T>,
): string {
  const params = new URLSearchParams();
  for (const key of Object.keys(schema) as (keyof T)[]) {
    const value = state[key];
    const def = schema[key].default;
    const equal = Array.isArray(value) && Array.isArray(def)
      ? value.length === def.length && value.every((v, i) => v === def[i])
      : value === def;
    if (equal) continue;
    if (Array.isArray(value)) { if (value.length) params.set(key as string, value.join(',')); }
    else if (typeof value === 'boolean') params.set(key as string, value ? '1' : '0');
    else params.set(key as string, String(value));
  }
  const s = params.toString();
  return s ? `?${s}` : '';
}

/** Shared filter state used across Atlas / Cities / Lab. */
export type GlobalFilters = {
  cc: string;        // country code or 'ALL'
  min: number;       // minimum streets
  metric: string;    // rarity metric: sqrt | idf | log
  q: string;         // free-text filter
}
export const globalFilterSchema: QuerySchema<GlobalFilters> = {
  cc: { default: 'ALL' },
  min: { default: 20, parse: (r) => { const n = parseInt(r, 10); return [20, 50, 100, 250, 500, 1000].includes(n) ? n : undefined; } },
  metric: { default: 'sqrt', parse: (r) => (['sqrt', 'idf', 'log'].includes(r) ? r : undefined) },
  q: { default: '' },
};
