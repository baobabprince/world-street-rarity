#!/usr/bin/env node
/**
 * Build compact, lazy-loadable indexes for the redesigned site from ../data.
 *
 * Outputs (app/public/data/):
 *   summary-slim.json     first-paint payload: totals + slim country rows + findings
 *   cities-mid.json       columnar global city index, core metrics (lab, rankings, similar)
 *   city-files/<CC>.json  full city records per country (profiles, compare)
 *   cities-lite.json      slim columnar city index for search
 *   countries-full.json   lazy: full per-country profile rows
 *   concepts.json         lazy: themes/concepts/gender/people (from themes.json)
 *   names/<shard>.json    global street-name index sharded by 2-char key prefix
 *   footprints/<shard>.json  per-name city coordinates, same sharding as names
 *   names-top.json        top 500 names worldwide (Names page, findings)
 *   names-manifest.json   split-prefix list for shard lookup
 *   percentiles.json      metric quantiles (world)
 *   meta.json             counts + sizes, for verification
 *
 * No calculations from the pipeline are changed; this only reshapes and
 * aggregates existing fields, plus percentile ranks / name ranks / findings
 * derived from them.
 */
import { readFileSync, writeFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const appDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = join(appDir, '..', 'data');
const outDir = join(appDir, 'public', 'data');
rmSync(outDir, { recursive: true, force: true });
mkdirSync(join(outDir, 'names'), { recursive: true });
mkdirSync(join(outDir, 'footprints'), { recursive: true });

const read = (p) => JSON.parse(readFileSync(p, 'utf8'));
const sizes = {};
function emit(rel, obj) {
  const text = JSON.stringify(obj);
  writeFileSync(join(outDir, rel), text);
  sizes[rel] = { raw: Buffer.byteLength(text), gzip: gzipSync(text).length };
  return obj;
}
const r1 = (n) => (n == null ? null : Math.round(n * 10) / 10);
const r2 = (n) => (n == null ? null : Math.round(n * 100) / 100);
const r3 = (n) => (n == null ? null : Math.round(n * 1000) / 1000);
const must = (v, what) => { if (v == null) throw new Error(`findings lookup failed: ${what}`); return v; };

const summary = read(join(dataDir, 'summary.json'));
const themes = read(join(dataDir, 'themes.json'));
const anomalies = read(join(dataDir, 'anomalies.json'));
const countryFiles = readdirSync(join(dataDir, 'countries')).filter((f) => f.endsWith('.json'));
const benchmarkCodes = new Set(summary.countries.filter((c) => c.is_benchmark).map((c) => c.code));

/* ---------- slugify (stable, ASCII, deduped within country) ---------- */
function slugify(name) {
  const s = name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return s || 'city';
}

/* ---------- load cities ---------- */
const PCT_FIELDS = ['rarity', 'mean_width', 'median_street_m', 'exclusive', 'numbered',
  'streets', 'pop', 'built_area', 'density'];
const CITY_FIELDS = [
  'slug', 'cc', 'name', 'local', 'region', 'lat', 'lon', 'pop', 'streets',
  'rarity', 'rarity_idf', 'rarity_len', 'exclusive', 'numbered', 'median_street_m',
  'mean_width', 'median_width', 'wide_pct', 'built_area', 'built_share',
  'total_street_km', 'density', 'founded', 'cliche_gap',
  ...PCT_FIELDS.flatMap((f) => [`${f}_pct_world`, `${f}_pct_country`]),
  'sample_unique', 'sample_common',
];
const cities = [];
const cityCoords = new Map(); // cc -> [[lat, lon], ...] in countries/<cc>.json order
for (const file of countryFiles) {
  const cc = file.replace('.json', '');
  const list = read(join(dataDir, 'countries', file));
  cityCoords.set(cc, list.map((c) => [r2(c.lat), r2(c.lon)]));
  const seen = new Map();
  for (const c of list) {
    let slug = slugify(c.name);
    const n = (seen.get(slug) ?? 0) + 1;
    seen.set(slug, n);
    if (n > 1) slug = `${slug}-${n}`;
    cities.push({
      slug, cc, name: c.name, local: c.local_name ?? null, region: c.region ?? null,
      lat: r2(c.lat), lon: r2(c.lon), pop: c.population ?? null, streets: c.streets,
      rarity: r1(c.rarity_mean_sqrt), rarity_idf: r1(c.rarity_mean_idf),
      rarity_len: r1(c.rarity_len_sqrt),
      exclusive: r1(c.exclusive_pct), numbered: r1(c.numbered_pct),
      median_street_m: r1(c.median_street_m), mean_width: r2(c.mean_width_m),
      median_width: r2(c.median_width_m), wide_pct: r1(c.wide_road_pct),
      built_area: r2(c.built_area_km2), built_share: r1(c.built_share_pct),
      total_street_km: r1(c.total_street_km),
      density: Math.round(c.pop_density ?? 0) || null,
      founded: c.founded_year ?? null, cliche_gap: r1(c.cliche_gap),
      sample_unique: (c.sample_unique ?? []).slice(0, 8),
      sample_common: (c.sample_common ?? []).slice(0, 8)
        .map((e) => [e.name, e.key, e.n]),
      benchmark: benchmarkCodes.has(cc),
    });
  }
}

/* ---------- percentiles (world: non-benchmark; country: within cc) ---------- */
function pctRanks(values) {
  // values: array of number|null -> array of percentile 0..100|null
  const sorted = values.filter((v) => v != null).sort((a, b) => a - b);
  const rank = (v) => {
    let lo = 0, hi = sorted.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (sorted[mid] < v) lo = mid + 1; else hi = mid; }
    return Math.round((lo / Math.max(1, sorted.length - 1)) * 1000) / 10;
  };
  return values.map((v) => (v == null ? null : rank(v)));
}
const mainCities = cities.filter((c) => !c.benchmark);
for (const field of PCT_FIELDS) {
  const ranks = pctRanks(mainCities.map((c) => c[field]));
  mainCities.forEach((c, i) => { c[`${field}_pct_world`] = ranks[i]; });
}
const byCountry = new Map();
for (const c of cities) {
  if (!byCountry.has(c.cc)) byCountry.set(c.cc, []);
  byCountry.get(c.cc).push(c);
}
for (const list of byCountry.values()) {
  for (const field of PCT_FIELDS) {
    const ranks = pctRanks(list.map((c) => c[field]));
    list.forEach((c, i) => { c[`${field}_pct_country`] = ranks[i]; });
  }
}
for (const c of cities) {
  for (const field of PCT_FIELDS) {
    c[`${field}_pct_world`] ??= null;
    c[`${field}_pct_country`] ??= null;
  }
}

mkdirSync(join(outDir, 'city-files'), { recursive: true });
for (const [cc, list] of byCountry) {
  emit(join('city-files', `${cc}.json`), {
    fields: CITY_FIELDS,
    rows: list.map((c) => CITY_FIELDS.map((f) => c[f] ?? null)),
  });
}
const MID_FIELDS = ['slug', 'cc', 'name', 'local', 'pop', 'streets', 'rarity',
  'exclusive', 'numbered', 'median_street_m', 'mean_width', 'lat', 'lon',
  'founded', 'built_area', 'density', 'cliche_gap'];
emit('cities-mid.json', {
  fields: MID_FIELDS,
  rows: cities.map((c) => MID_FIELDS.map((f) => c[f] ?? null)),
});
const LITE_FIELDS = ['slug', 'cc', 'name', 'local', 'pop', 'streets', 'rarity', 'lat', 'lon'];
emit('cities-lite.json', {
  fields: LITE_FIELDS,
  rows: cities.map((c) => LITE_FIELDS.map((f) => c[f] ?? null)),
});

/* ---------- global name index + footprints, sharded by 2-char prefix ---------- */
// Search index streets entry: [display, n, [cityIndexes], aliases?]; cityIndexes
// index into countries/<cc>.json in file order (verified against n).
const nameAgg = new Map(); // key -> {display, cities, countries: Map cc->n}
const footprintAgg = new Map(); // key -> flat [lat, lon, lat, lon, ...] (2dp)
let sharedEntries = 0;
let footprintPoints = 0;
const jerusalem = { cities: 0, countries: 0, brazil: 0 };
for (const file of readdirSync(join(dataDir, 'search')).filter((f) => f.endsWith('.json'))) {
  const cc = file.replace('.json', '');
  const idx = read(join(dataDir, 'search', file));
  const coords = must(cityCoords.get(cc), `city coords for ${cc}`);
  for (const [key, entry] of Object.entries(idx.streets)) {
    sharedEntries++;
    const [display, n, cityIndexes] = entry;
    let agg = nameAgg.get(key);
    if (!agg) { agg = { display, cities: 0, countries: new Map() }; nameAgg.set(key, agg); }
    agg.cities += n;
    agg.countries.set(cc, (agg.countries.get(cc) ?? 0) + n);
    if (display && display.length < agg.display.length) agg.display = display;

    let flat = footprintAgg.get(key);
    if (!flat) { flat = []; footprintAgg.set(key, flat); }
    for (const ci of cityIndexes) {
      const [lat, lon] = coords[ci];
      flat.push(lat, lon);
      footprintPoints++;
    }

    if (key === 'jerusalem') {
      jerusalem.cities += n;
      jerusalem.countries++;
      if (cc === 'BR') jerusalem.brazil = n;
    }
  }
}
export function shardId(key) {
  const prefix = [...key.toLowerCase()].slice(0, 2).join('');
  return [...prefix].map((ch) => ch.codePointAt(0).toString(16)).join('-') || 'x';
}
const allNames = [];
const prefixCounts = new Map();
for (const [key, agg] of nameAgg) {
  const top = [...agg.countries.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
  allNames.push([key, agg.display, agg.cities, agg.countries.size, top]);
  const p2 = [...key.toLowerCase()].slice(0, 2).join('');
  prefixCounts.set(p2, (prefixCounts.get(p2) ?? 0) + 1);
}
// Global rank by cities desc (1-based; key asc breaks ties deterministically).
allNames.sort((a, b) => b[2] - a[2] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
allNames.forEach((row, i) => row.push(i + 1));
// Adaptive sharding: prefixes with >4000 names split by third character,
// so no single shard download is huge. Client reads names-manifest.json.
const splitPrefixes = [...prefixCounts.entries()].filter(([, n]) => n > 4000).map(([p]) => p);
const splitSet = new Set(splitPrefixes);
export function shardIdFor(key) {
  const chars = [...key.toLowerCase()];
  const p2 = chars.slice(0, 2).join('');
  const prefix = splitSet.has(p2) ? chars.slice(0, 3).join('') : p2;
  return [...prefix].map((ch) => ch.codePointAt(0).toString(16)).join('-') || 'x';
}
const shards = new Map();
for (const row of allNames) {
  const id = shardIdFor(row[0]);
  if (!shards.has(id)) shards.set(id, []);
  shards.get(id).push(row);
}
emit('names-manifest.json', { split_prefixes: splitPrefixes });
let shardRaw = 0, shardGzip = 0, maxShard = { id: null, gzip: 0 };
for (const [id, rows] of shards) {
  rows.sort((a, b) => b[2] - a[2] || a[5] - b[5]);
  emit(join('names', `${id}.json`), rows);
  const s = sizes[join('names', `${id}.json`)];
  shardRaw += s.raw; shardGzip += s.gzip;
  if (s.gzip > maxShard.gzip) maxShard = { id, gzip: s.gzip, entries: rows.length };
}
emit('names-top.json', allNames.slice(0, 500));

/* Footprint shards: same shardIdFor as names; key -> flat [lat, lon, ...].
   Cap 6000 points per name via deterministic thinning (even stride). */
const FOOTPRINT_CAP = 6000;
function thinFlat(flat) {
  const points = flat.length / 2;
  if (points <= FOOTPRINT_CAP) return flat;
  const out = [];
  const step = points / FOOTPRINT_CAP;
  for (let i = 0; i < FOOTPRINT_CAP; i++) {
    const j = Math.floor(i * step) * 2;
    out.push(flat[j], flat[j + 1]);
  }
  return out;
}
/* Footprint shards start from the names sharding, then split further by
   total point count: a shard over FP_SPLIT_POINTS points is subdivided by
   the next character (recursively, max prefix 6). Client mirrors this via
   footprints-manifest.json {split_prefixes}. */
const FP_SPLIT_POINTS = 24000;
const fpSplitPrefixes = [];
const prefixOf = (key, len) => [...key.toLowerCase()].slice(0, len).join('');
const basePrefixLen = (key) => (splitSet.has(prefixOf(key, 2)) ? 3 : 2);
let fpGroups = new Map(); // prefix -> [keys]
for (const key of footprintAgg.keys()) {
  const p = prefixOf(key, basePrefixLen(key));
  if (!fpGroups.has(p)) fpGroups.set(p, []);
  fpGroups.get(p).push(key);
}
for (let pass = 0; pass < 4; pass++) {
  let splitAny = false;
  const next = new Map();
  for (const [prefix, keys] of fpGroups) {
    const points = keys.reduce((a, k) => a + footprintAgg.get(k).length / 2, 0);
    const canSplit = [...prefix].length < 6 && keys.some((k) => [...k].length > [...prefix].length);
    if (points > FP_SPLIT_POINTS && canSplit) {
      splitAny = true;
      fpSplitPrefixes.push(prefix);
      for (const k of keys) {
        // keys equal to the prefix stay in a shard named by the prefix itself
        const p = [...k].length <= [...prefix].length
          ? prefix : prefixOf(k, [...prefix].length + 1);
        if (!next.has(p)) next.set(p, []);
        next.get(p).push(k);
      }
    } else {
      next.set(prefix, keys);
    }
  }
  fpGroups = next;
  if (!splitAny) break;
}
emit('footprints-manifest.json', { split_prefixes: fpSplitPrefixes });
const footprintShards = new Map(); // shardId -> {key: flat}
for (const [prefix, keys] of fpGroups) {
  const id = [...prefix].map((ch) => ch.codePointAt(0).toString(16)).join('-') || 'x';
  const obj = {};
  for (const key of keys.sort()) obj[key] = thinFlat(footprintAgg.get(key));
  footprintShards.set(id, obj);
}
fpGroups.clear();
footprintAgg.clear();
let fpRaw = 0, fpGzip = 0, maxFpShard = { id: null, gzip: 0 };
for (const [id, obj] of footprintShards) {
  emit(join('footprints', `${id}.json`), obj);
  const s = sizes[join('footprints', `${id}.json`)];
  fpRaw += s.raw; fpGzip += s.gzip;
  if (s.gzip > maxFpShard.gzip) maxFpShard = { id, gzip: s.gzip, entries: Object.keys(obj).length };
}
const footprintShardCount = footprintShards.size;
footprintShards.clear();

/* ---------- findings (all derived from ../data via lookups) ---------- */
const summaryCountry = (code) =>
  must(summary.countries.find((c) => c.code === code), `summary country ${code}`);
const topShared = (code, key) =>
  must((summaryCountry(code).top_shared ?? []).find((t) => t.key === key),
    `top_shared ${key} in ${code}`);
const rawCity = (cc, name) =>
  must(read(join(dataDir, 'countries', `${cc}.json`)).find((c) => c.name === name),
    `city ${name} in ${cc}`);
const concept = (id) =>
  must(themes.universal_concepts.find((c) => c.id === id), `concept ${id}`);
const person = (label) =>
  must(themes.global_people.find((p) => p.label === label), `person ${label}`);
const ilCategory = (label) =>
  must(anomalies.il_category_summary.find((c) => c.label === label), `il category ${label}`);

const bangkok = rawCity('TH', 'Bangkok');
const founders = ilCategory('PMs & Founders');
const womenCat = ilCategory('Commemorated Women');
const findings = {
  church: {
    gb: [topShared('GB', 'church').n_cities, summaryCountry('GB').cities_count],
    za: [topShared('ZA', 'church').n_cities, summaryCountry('ZA').cities_count],
  },
  freedom: {
    countries: concept('freedom').n_countries,
    cities: concept('freedom').total_cities,
    peace_countries: concept('peace').n_countries,
    school_countries: concept('school').n_countries,
  },
  bangkok: {
    streets: bangkok.streets,
    rarity: r1(bangkok.rarity_mean_sqrt),
    exclusive: r1(bangkok.exclusive_pct),
    commonest_n: Math.max(...(bangkok.sample_common ?? []).map((e) => e.n)),
  },
  park: {
    us_cities: topShared('US', 'park').n_cities,
    us_total: summaryCountry('US').cities_count,
    us_median_rarity: r1(summaryCountry('US').median_rarity_sqrt),
  },
  people: {
    pasteur: [person('Louis Pasteur').n_countries, person('Louis Pasteur').total_cities],
    columbus: [person('Christopher Columbus').n_countries, person('Christopher Columbus').total_cities],
    women: themes.global_people.filter((p) => p.gender === 'female').length,
    total: themes.global_people.length,
  },
  prestige: {
    founders_len: founders.med_len_m,
    founders_width: r2(founders.med_width_m),
    women_len: womenCat.med_len_m,
    women_width: r2(womenCat.med_width_m),
  },
  numbered: {
    colombia: r1(summaryCountry('CO').mean_numbered_pct),
    colombia_top_pct: r1(Math.max(...(summaryCountry('CO').top_shared ?? [])
      .map((t) => t.pct_cities ?? 0))),
    baghdad: r1(rawCity('IQ', 'Baghdad').numbered_pct),
  },
  jerusalem,
};

/* ---------- slim summary (first paint) ---------- */
const slim = {
  updated_at: summary.updated_at,
  overture_release: summary.overture_release,
  totals: {
    countries: summary.total_countries,
    cities: summary.total_cities,
    cities_with_benchmarks: cities.length,
    city_streets: summary.total_city_streets,
    distinct_names: nameAgg.size,
    shared_name_entries: sharedEntries,
    with_founded_year: summary.total_with_founded_year,
    with_road_width: summary.total_with_road_width,
  },
  findings,
  countries: summary.countries.map((c) => ({
    code: c.code, name: c.name, color: c.color, center: c.center,
    cities: c.cities_count, median_rarity: r1(c.median_rarity_sqrt),
    mean_exclusive: r1(c.mean_exclusive_pct), mean_numbered: r1(c.mean_numbered_pct),
    median_width: r2(c.median_mean_width_m), median_street_m: r1(c.median_street_m),
    top_shared: (c.top_shared ?? []).slice(0, 5).map((t) => [t.name ?? t.key, t.cities ?? t.count ?? null]),
    benchmark: !!c.is_benchmark,
  })),
  cross_country_shared: summary.cross_country_shared.slice(0, 25),
};
emit('summary-slim.json', slim);

/* ---------- countries-full (lazy: country profiles) ---------- */
const roundObj = (obj, fn) => Object.fromEntries(
  Object.entries(obj ?? {}).map(([k, v]) => [k, fn(v)]));
emit('countries-full.json', summary.countries.map((c) => ({
  code: c.code, name: c.name, color: c.color, center: c.center, bbox: c.bbox,
  cities: c.cities_count,
  total_city_streets: c.total_city_streets,
  unique_norm_streets: c.unique_norm_streets,
  pure_exclusive_streets: c.pure_exclusive_streets,
  median_rarity: r1(c.median_rarity_sqrt),
  mean_rarity: r1(c.mean_rarity_sqrt),
  median_rarity_len: r1(c.median_rarity_len_sqrt),
  median_cliche_gap: r1(c.median_cliche_gap),
  pct_longer_more_generic: r1(c.pct_longer_more_generic),
  mean_exclusive: r1(c.mean_exclusive_pct),
  mean_numbered: r2(c.mean_numbered_pct),
  median_built_area: r2(c.median_built_area_km2),
  median_built_share: r1(c.median_built_share_pct),
  median_density: r1(c.median_pop_density),
  median_street_m: r1(c.median_street_m),
  mean_street_m: r1(c.mean_street_m),
  median_width: r2(c.median_mean_width_m),
  median_wide_pct: r2(c.median_wide_road_pct),
  founded_coverage: r1(c.founded_coverage_pct),
  median_founded: c.median_founded_year ?? null,
  scaling: roundObj(c.scaling, (v) => (v == null ? null
    : { exponent: r3(v.exponent), r: r3(v.r) })),
  correlations: {
    built_area_rarity: r3(c.spearman_built_area_rarity),
    muni_area_rarity: r3(c.spearman_muni_area_rarity),
    founded_rarity: r3(c.spearman_founded_rarity),
    len_width: r3(c.spearman_len_width),
    width_rarity: r3(c.spearman_width_rarity),
  },
  length_by_tier: (c.length_by_tier ?? []).map((t) => ({
    tier: t.tier, count: t.count, median_m: r1(t.median_m), mean_m: r1(t.mean_m),
  })),
  most_unique_city: {
    name: c.most_unique_city.name, score_sqrt: r1(c.most_unique_city.score_sqrt),
    streets: c.most_unique_city.streets,
  },
  most_generic_city: {
    name: c.most_generic_city.name, score_sqrt: r1(c.most_generic_city.score_sqrt),
    streets: c.most_generic_city.streets,
  },
  widest_city: {
    name: c.widest_city.name, mean_width_m: r2(c.widest_city.mean_width_m),
    median_street_m: r1(c.widest_city.median_street_m),
  },
  narrowest_city: {
    name: c.narrowest_city.name, mean_width_m: r2(c.narrowest_city.mean_width_m),
    median_street_m: r1(c.narrowest_city.median_street_m),
  },
  top_shared: (c.top_shared ?? []).map((t) => ({
    key: t.key, name: t.name, n_cities: t.n_cities, pct_cities: r1(t.pct_cities),
  })),
  benchmark: !!c.is_benchmark,
})));

/* ---------- concepts (lazy: themes / gender / people) ---------- */
emit('concepts.json', {
  themes_meta: themes.themes_meta,
  coverage: themes.coverage_stats,
  concepts: themes.universal_concepts.map((c) => ({
    id: c.id, label: c.label, qid: c.qid, theme: c.theme, gender: c.gender,
    n_countries: c.n_countries, total_cities: c.total_cities,
    // variants: [cc, display, key, n] sorted by n desc (cc asc breaks ties)
    variants: Object.entries(c.by_country)
      .map(([cc, [display, key, n]]) => [cc, display, key, n])
      .sort((a, b) => b[3] - a[3] || (a[0] < b[0] ? -1 : 1)),
  })),
  country_profiles: themes.country_profiles.map((p) => ({
    code: p.code,
    classified_pct: r1(p.classified_pct),
    dominant_theme: p.dominant_theme,
    theme_shares: roundObj(p.theme_shares, r1),
  })),
  gender: themes.gender_balance.map((g) => ({
    code: g.code, n_humans: g.n_humans, n_female: g.n_female,
    female_pct: r1(g.female_pct), weighted_female_pct: r1(g.weighted_female_pct),
    top_women: g.top_women ?? [], top_men: g.top_men ?? [],
  })),
  people: themes.global_people,
});

/* ---------- percentiles / distributions ---------- */
function quantiles(values) {
  const s = values.filter((v) => v != null).sort((a, b) => a - b);
  const q = (p) => r2(s[Math.min(s.length - 1, Math.floor(p * s.length))]);
  return { n: s.length, p5: q(0.05), p25: q(0.25), p50: q(0.5), p75: q(0.75), p95: q(0.95) };
}
emit('percentiles.json', {
  world: {
    rarity: quantiles(mainCities.map((c) => c.rarity)),
    mean_width: quantiles(mainCities.map((c) => c.mean_width)),
    median_street_m: quantiles(mainCities.map((c) => c.median_street_m)),
    exclusive: quantiles(mainCities.map((c) => c.exclusive)),
    numbered: quantiles(mainCities.map((c) => c.numbered)),
  },
});

/* ---------- meta + report ---------- */
const meta = {
  generated_from: { updated_at: summary.updated_at, overture_release: summary.overture_release },
  counts: {
    countries: summary.total_countries,
    cities: mainCities.length,
    cities_with_benchmarks: cities.length,
    distinct_names: nameAgg.size,
    shared_name_entries: sharedEntries,
    name_shards: shards.size,
    footprint_shards: footprintShardCount,
    footprint_points: footprintPoints,
    concepts: themes.universal_concepts.length,
  },
  sizes: {
    ...Object.fromEntries(Object.entries(sizes)
      .filter(([k]) => !k.startsWith('names/') && !k.startsWith('footprints/'))),
    'names/* (all shards)': { raw: shardRaw, gzip: shardGzip },
    'names/largest shard': maxShard,
    'footprints/* (all shards)': { raw: fpRaw, gzip: fpGzip },
    'footprints/largest shard': maxFpShard,
  },
};
emit('meta.json', meta);

const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
console.log(`cities: ${mainCities.length} (+${cities.length - mainCities.length} benchmark)`);
console.log(`distinct names: ${nameAgg.size}, shared entries: ${sharedEntries}, shards: ${shards.size}`);
console.log(`footprint points: ${footprintPoints}`);
console.log(`findings: ${JSON.stringify(findings)}`);
for (const [k, v] of Object.entries(meta.sizes)) console.log(`  ${k}: raw ${kb(v.raw ?? 0)} gzip ${kb(v.gzip ?? 0)}`);
