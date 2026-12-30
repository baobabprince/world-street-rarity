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
 *   cities-lab.json       full columnar city index for Atlas/Lab/table (lazy)
 *   concept-footprints/<id>.json  per-concept city coordinates (Atlas)
 *   compare-presets.json  the old site's 12 compare presets, resolved to ids
 *   names-top.json        top 500 names worldwide (Names page, findings)
 *   categories/<shard>.json  name categories (#11), same sharding as names
 *   categories-summary.json  category labels, coverage, provenance (#11)
 *   us-states.json        lazy: US split into 50 states + DC (optional view)
 *   names-manifest.json   split-prefix list for shard lookup
 *   percentiles.json      metric quantiles (world)
 *   meta.json             counts + sizes, for verification
 *
 * No calculations from the pipeline are changed; this only reshapes and
 * aggregates existing fields, plus percentile ranks / name ranks / findings
 * derived from them.
 */
import { readFileSync, writeFileSync, mkdirSync, readdirSync, rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const appDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = join(appDir, '..', 'data');
const outDir = join(appDir, 'public', 'data');
rmSync(outDir, { recursive: true, force: true });
mkdirSync(join(outDir, 'names'), { recursive: true });
mkdirSync(join(outDir, 'footprints'), { recursive: true });

/* Chunked data files: a few data/*.json exceed the ~4MB request limit of
   the tooling used to push this repo, so they may be stored in git as
   text parts (<name>.json.part01, .part02, ...; see
   scripts/split-large-data.mjs) instead of one plain file.
   Precedence: a plain .json, when present, always wins and parts are
   ignored. That keeps the Jan 1 data bot (which regenerates plain files
   and pushes them with plain git) authoritative -- stale parts can never
   shadow fresh bot data. Tradeoff: after a bot run the parts linger
   stale in the repo until someone deletes them, and a locally
   regenerated set of parts is ignored while an old plain file sits next
   to it (hence the warning below). Parts are only read when the plain
   file is absent. */
const partPath = (p, i) => `${p}.part${String(i).padStart(2, '0')}`;
const read = (p) => {
  if (existsSync(p)) {
    if (existsSync(partPath(p, 1))) {
      console.warn(`warning: ${p} exists alongside .partNN files; plain file wins, parts ignored`);
    }
    return JSON.parse(readFileSync(p, 'utf8'));
  }
  if (!existsSync(partPath(p, 1))) {
    const err = new Error(`ENOENT: no such file, open '${p}' (and no .part01)`);
    err.code = 'ENOENT';
    throw err;
  }
  let text = '';
  for (let i = 1; existsSync(partPath(p, i)); i++) {
    text += readFileSync(partPath(p, i), 'utf8');
  }
  return JSON.parse(text);
};
/* Logical .json file names in a data dir, counting chunked files
   (US.json.part01 -> US.json) once, plain or chunked. Sorted so city
   order is deterministic across filesystems. */
const listJson = (dir) => [...new Set(readdirSync(dir)
  .map((f) => (f.endsWith('.json') ? f
    : /\.json\.part\d+$/.test(f) ? f.replace(/\.part\d+$/, '') : null))
  .filter(Boolean))].sort();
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

/* Macro-regions preserved verbatim from the old site (assets/core.js). */
const MACRO_REGIONS = [
  { id: 'west', name: 'Western Europe', color: '#3b82f6', codes: ['GB', 'IE', 'FR', 'NL', 'BE', 'LU', 'DE', 'CH', 'AT', 'LI', 'MC', 'JE', 'GG', 'IM'] },
  { id: 'south', name: 'Southern Europe', color: '#10b981', codes: ['ES', 'PT', 'IT', 'GR', 'MT', 'CY', 'AD', 'SM', 'VA', 'GI'] },
  { id: 'north', name: 'Northern Europe', color: '#38bdf8', codes: ['DK', 'SE', 'NO', 'FI', 'IS', 'EE', 'LV', 'LT', 'FO', 'GL', 'AX', 'SJ'] },
  { id: 'east', name: 'Central & Eastern Europe', color: '#f59e0b', codes: ['PL', 'CZ', 'SK', 'HU', 'RO', 'BG', 'UA', 'BY', 'MD', 'RU'] },
  { id: 'balkans', name: 'Balkans', color: '#f97316', codes: ['SI', 'HR', 'RS', 'BA', 'ME', 'MK', 'AL', 'XK'] },
  { id: 'tr', name: 'Turkey', color: '#e11d48', codes: ['TR'] },
  { id: 'middleeast', name: 'Middle East', color: '#ec4899', codes: ['IL', 'SA', 'AE', 'QA', 'BH', 'KW', 'OM', 'YE', 'JO', 'LB', 'SY', 'IQ', 'IR', 'PS'] },
  { id: 'northaf', name: 'North Africa', color: '#d97706', codes: ['MA', 'DZ', 'TN', 'LY', 'EG', 'SD'] },
  { id: 'westaf', name: 'West Africa', color: '#eab308', codes: ['ML', 'SN', 'GM', 'GN', 'SL', 'LR', 'CI', 'BF', 'GH', 'TG', 'BJ', 'NG', 'CV', 'MR', 'NE', 'GW'] },
  { id: 'centaf', name: 'Central Africa', color: '#14b8a6', codes: ['CM', 'GQ', 'GA', 'CG', 'CD', 'AO', 'TD', 'CF', 'ST'] },
  { id: 'eastaf', name: 'East Africa & Indian Ocean', color: '#22c55e', codes: ['SS', 'DJ', 'ET', 'SO', 'KE', 'UG', 'BI', 'TZ', 'MW', 'MZ', 'ZM', 'ZW', 'MG', 'MU', 'RE', 'YT', 'ER', 'RW', 'KM', 'SC'] },
  { id: 'southaf', name: 'Southern Africa', color: '#8b5cf6', codes: ['NA', 'BW', 'ZA', 'LS', 'SZ', 'SH'] },
  { id: 'southasia', name: 'South Asia', color: '#ea580c', codes: ['IN', 'PK', 'BD', 'NP', 'LK', 'BT', 'MV'] },
  { id: 'seasia', name: 'Southeast Asia', color: '#0ea5e9', codes: ['ID', 'TH', 'VN', 'PH', 'MY', 'SG', 'MM', 'KH', 'LA', 'BN', 'TL', 'CX', 'CC'] },
  { id: 'eastasia', name: 'East Asia', color: '#e11d48', codes: ['CN', 'JP', 'KR', 'TW', 'HK', 'MO', 'KP'] },
  { id: 'caucasus', name: 'South Caucasus', color: '#f43f5e', codes: ['GE', 'AM', 'AZ'] },
  { id: 'centasia', name: 'Central Asia', color: '#d946ef', codes: ['KZ', 'UZ', 'KG', 'TJ', 'TM', 'AF', 'MN'] },
  { id: 'oceania', name: 'Oceania', color: '#0284c7', codes: ['AU', 'NZ', 'PG', 'FJ', 'NC', 'PF', 'VU', 'KI', 'MH', 'SB', 'WS', 'TO', 'FM', 'PW', 'TV', 'GU', 'AS', 'MP', 'CK', 'NF', 'NU', 'PN'] },
  { id: 'southam', name: 'South America', color: '#16a34a', codes: ['BR', 'AR', 'CO', 'PE', 'VE', 'CL', 'EC', 'BO', 'PY', 'UY', 'GY', 'SR', 'GF', 'FK'] },
  { id: 'northam', name: 'North America', color: '#6366f1', codes: ['US', 'CA', 'MX', 'BM', 'PM'] },
  { id: 'centam', name: 'Central America & Caribbean', color: '#06b6d4', codes: ['BZ', 'GT', 'HN', 'SV', 'NI', 'CR', 'PA', 'CU', 'DO', 'HT', 'PR', 'GP', 'MQ', 'JM', 'TT', 'BS', 'LC', 'KY', 'BB', 'AG', 'GD', 'DM', 'KN', 'VC', 'AW', 'CW', 'SX', 'VI', 'VG', 'TC', 'AI', 'BL', 'BQ', 'MF', 'MS'] },
];
const regionOf = (cc) => MACRO_REGIONS.find((m) => m.codes.includes(cc))?.id ?? null;

const summary = read(join(dataDir, 'summary.json'));
const themes = read(join(dataDir, 'themes.json'));
const anomalies = read(join(dataDir, 'anomalies.json'));
/* #37: dataset manifest (scripts/build_manifest.py); optional so older
   data snapshots still build, but CI data always carries one. */
let manifest = null;
try { manifest = read(join(dataDir, 'manifest.json')); } catch { /* pre-#37 snapshot */ }
const countryFiles = listJson(join(dataDir, 'countries'));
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
  'ms_segs', 'muni_area', 'pop_per_street', 'street_km_per_km2',
  'founded_type', 'vast_territory',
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
      lat: r2(c.lat), lon: r2(c.lon), pop: c.population > 0 ? c.population : null, streets: c.streets,
      vast_territory: c.vast_territory ? 1 : 0,
      rarity: r1(c.rarity_mean_sqrt), rarity_idf: r1(c.rarity_mean_idf),
      rarity_log: r1(c.rarity_mean_log), rarity_len: r1(c.rarity_len_sqrt),
      rarity_sum: r1(c.rarity_sum_sqrt), pure_exclusive: c.pure_exclusive ?? null,
      exclusive: r1(c.exclusive_pct), numbered: r1(c.numbered_pct),
      median_street_m: r1(c.median_street_m), mean_width: r2(c.mean_width_m),
      median_width: r2(c.median_width_m), wide_pct: r1(c.wide_road_pct),
      built_area: r2(c.built_area_km2), built_share: r1(c.built_share_pct),
      total_street_km: r1(c.total_street_km),
      density: Math.round(c.pop_density ?? 0) || null,
      founded: c.founded_year ?? null, cliche_gap: r1(c.cliche_gap),
      mean_street_m: r1(c.mean_street_m), street_km_per_km2: r2(c.street_km_per_km2),
      p25_width: r2(c.p25_width_m), p90_width: r2(c.p90_width_m),
      ms_segs: c.ms_road_segs ?? null, muni_area: r2(c.muni_area_km2),
      muni_density: Math.round(c.muni_pop_density ?? 0) || null,
      pop_per_street: r1(c.pop_per_street), pop_per_street_km: r1(c.pop_per_street_km),
      founded_type: c.founded_type ?? null,
      settlement_group: c.settlement_group ?? null,
      he_script_pct: r1(c.he_script_pct), ar_script_pct: r1(c.ar_script_pct),
      il_overlap_pct: r1(c.il_overlap_pct),
      within_group_rarity: r1(c.within_group_rarity_sqrt),
      il_pool_rarity: r1(c.il_pool_rarity_sqrt),
      sample_unique: (c.sample_unique ?? []).slice(0, 8),
      sample_common: (c.sample_common ?? []).slice(0, 8)
        .map((e) => [e.name, e.key, e.n]),
      benchmark: benchmarkCodes.has(cc) ? 1 : 0, macro: regionOf(cc),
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
/* Full lab index: every numeric city field the Atlas/Lab/table can plot,
   sort or export (old Explorer's 37 columns included), plus macro-region,
   benchmark flag and the PS settlement-group fields. Lazy per route. */
const LAB_FIELDS = ['slug', 'cc', 'name', 'local', 'region', 'macro', 'benchmark',
  'lat', 'lon', 'pop', 'streets', 'pure_exclusive', 'exclusive', 'numbered',
  'rarity', 'rarity_idf', 'rarity_log', 'rarity_len', 'rarity_sum', 'cliche_gap',
  'median_street_m', 'mean_street_m', 'total_street_km', 'street_km_per_km2',
  'mean_width', 'median_width', 'p25_width', 'p90_width', 'wide_pct', 'ms_segs',
  'built_area', 'muni_area', 'built_share', 'density', 'muni_density',
  'pop_per_street', 'pop_per_street_km', 'founded', 'founded_type', 'vast_territory',
  'settlement_group', 'he_script_pct', 'ar_script_pct', 'il_overlap_pct',
  'within_group_rarity', 'il_pool_rarity'];
for (const f of LAB_FIELDS) {
  if (!cities.some((c) => c[f] != null)) {
    throw new Error(`cities-lab field ${f} is 100% null — field mapping broken`);
  }
}
emit('cities-lab.json', {
  fields: LAB_FIELDS,
  rows: cities.map((c) => LAB_FIELDS.map((f) => c[f] ?? null)),
});

/* ---------- global name index + footprints, sharded by 2-char prefix ---------- */
// Search index streets entry: [display, n, [cityIndexes], aliases?]; cityIndexes
// index into countries/<cc>.json in file order (verified against n).
const nameAgg = new Map(); // key -> {display, cities, countries: Map cc->n}
const footprintAgg = new Map(); // key -> flat [lat, lon, lat, lon, ...] (2dp)
let sharedEntries = 0;
let footprintPoints = 0;
const jerusalem = { cities: 0, countries: 0, brazil: 0 };
/* US-states split: per-state shared-name city counts, from the same
   cityIndexes (region = state name on every US city record), plus each
   US city's shared keys so rarity can be recomputed within its state.
   Names absent from the search index occur in exactly one US city
   (pure_exclusive), hence in exactly one city of their state too. */
const usCityRegions = (byCountry.get('US') ?? []).map((c) => c.region);
const usStateNames = new Map(); // state -> Map key -> [display, nCities]
const usCityKeys = usCityRegions.map(() => []); // city index -> shared keys
for (const file of listJson(join(dataDir, 'search'))) {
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

    if (cc === 'US') {
      const perState = new Map();
      for (const ci of cityIndexes) {
        const st = usCityRegions[ci];
        if (st) perState.set(st, (perState.get(st) ?? 0) + 1);
      }
      for (const [st, n] of perState) {
        if (!usStateNames.has(st)) usStateNames.set(st, new Map());
        usStateNames.get(st).set(key, [display, n]);
      }
      for (const ci of cityIndexes) usCityKeys[ci]?.push(key);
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
/* Name categories (#11): data/name_categories.json (Gemini Decision 2,
   keyed by normalized name) -> lazy categories/<shard>.json mirroring
   the name sharding + categories-summary.json (labels/coverage/meta).
   Optional input: snapshots without classification emit an empty
   summary and no shards; keys that vanished in a data rebuild are
   dropped here, new keys simply have no category yet. */
let nameCategories = null;
try { nameCategories = read(join(dataDir, 'name_categories.json')); } catch { /* pre-#11 snapshot */ }
const categoryOf = (key) => nameCategories?.entries?.[key] ?? null;
emit('names-top.json', allNames.slice(0, 500).map((row) => [...row, categoryOf(row[0])]));
if (nameCategories) {
  mkdirSync(join(outDir, 'categories'), { recursive: true });
  const catShards = new Map();
  let catKeys = 0;
  for (const row of allNames) {
    const entry = categoryOf(row[0]);
    if (!entry) continue;
    catKeys++;
    const id = shardIdFor(row[0]);
    if (!catShards.has(id)) catShards.set(id, {});
    catShards.get(id)[row[0]] = entry;
  }
  let catRaw = 0, catGzip = 0;
  for (const [id, obj] of catShards) {
    emit(join('categories', `${id}.json`), obj);
    const s = sizes[join('categories', `${id}.json`)];
    catRaw += s.raw; catGzip += s.gzip;
  }
  sizes['categories/* (all shards)'] = { raw: catRaw, gzip: catGzip };
  emit('categories-summary.json', {
    meta: nameCategories.meta, categories: nameCategories.categories,
  });
  console.log(`categories: ${catKeys} keys in ${catShards.size} shards, ` +
    `${(catGzip / 1024).toFixed(0)} KB gzip total (lazy)`);
}

/* ---------- US states (optional split view) ----------
   Each state is an independent comparison unit like a country: rarity
   is recomputed within the state with the pipeline's exact formula
   (scripts/build_data.py) — a name in n cities of the state weighs
   1/sqrt(n) (sqrt), 1/log2(1+n) (log), 1-ln(n)/ln(N) (idf, N = cities
   in the state); city score = 100 * mean weight over its named
   streets. Single-city names (pure_exclusive) weigh 1. The within-US
   scores are kept as secondary *_us fields. Length-weighted rarity
   cannot be recomputed here (no per-street lengths in the search
   index), so it stays a within-US aggregate, labelled as such.
   Lazy file: only the toggle/profile routes load it. Category shares
   use confident labels only (#11). */
const US_STATE_CODES = {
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
{
  const mean = (vals) => {
    const v = vals.filter((x) => x != null);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
  };
  const med = (vals) => {
    const v = vals.filter((x) => x != null).sort((a, b) => a - b);
    if (!v.length) return null;
    const m = v.length >> 1;
    return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
  };
  const usCities = byCountry.get('US') ?? [];
  const usIndex = new Map(usCities.map((c, i) => [c, i]));
  const byState = new Map();
  for (const c of usCities) {
    if (!byState.has(c.region)) byState.set(c.region, []);
    byState.get(c.region).push(c);
  }
  const states = [...byState.entries()].map(([name, list]) => {
    const code = must(US_STATE_CODES[name], `US state code for ${name}`);
    const names = usStateNames.get(name) ?? new Map();
    const topSharedState = [...names.entries()]
      .map(([key, [display, n]]) => ({ key, name: display, n_cities: n,
        pct_cities: r1((n / list.length) * 100) }))
      .sort((a, b) => b.n_cities - a.n_cities || (a.key < b.key ? -1 : 1))
      .slice(0, 15);
    // Category distribution over confident labels, incidence-weighted.
    const catCounts = new Map();
    let catTotal = 0;
    if (nameCategories) {
      for (const [key, [, n]] of names) {
        const entry = categoryOf(key);
        if (!entry || entry[1] < 85) continue;
        catCounts.set(entry[0], (catCounts.get(entry[0]) ?? 0) + n);
        catTotal += n;
      }
    }
    const categories = nameCategories && catTotal
      ? [...catCounts.entries()]
        .map(([i, n]) => ({ id: nameCategories.categories[i].id,
          label: nameCategories.categories[i].label,
          color: nameCategories.categories[i].color,
          incidences: n, share_pct: r1((n / catTotal) * 100) }))
        .sort((a, b) => b.incidences - a.incidences)
      : [];
    // Within-state rarity per city, pipeline formula (see header).
    const logC = Math.log(Math.max(2, list.length));
    const scored = list.map((c) => {
      const keys = usCityKeys[usIndex.get(c)] ?? [];
      let wSqrt = c.pure_exclusive ?? 0;      // weight 1 each
      let wLog = c.pure_exclusive ?? 0;
      let wIdf = c.pure_exclusive ?? 0;
      let exclusiveState = c.pure_exclusive ?? 0;
      for (const key of keys) {
        const n = names.get(key)?.[1] ?? 1;    // cities in this state
        wSqrt += 1 / Math.sqrt(n);
        wLog += 1 / Math.log2(1 + n);
        wIdf += 1 - Math.log(n) / logC;
        if (n === 1) exclusiveState++;
      }
      if ((c.pure_exclusive ?? 0) + keys.length !== c.streets) {
        throw new Error(`us-states street accounting broken for ${c.name}`);
      }
      return { c, rarity: (100 * wSqrt) / c.streets,
        rarity_idf: (100 * wIdf) / c.streets,
        rarity_log: (100 * wLog) / c.streets,
        exclusive: (100 * exclusiveState) / c.streets };
    });
    const byRarity = [...scored].sort((a, b) => b.rarity - a.rarity);
    const withWidth = list.filter((c) => c.mean_width != null);
    const lats = list.map((c) => c.lat); const lons = list.map((c) => c.lon);
    return {
      code, name, cities: list.length,
      total_city_streets: list.reduce((a, c) => a + c.streets, 0),
      // distinct shared keys present + names exclusive to one US city
      unique_norm_streets: names.size
        + list.reduce((a, c) => a + (c.pure_exclusive ?? 0), 0),
      median_rarity: r1(med(scored.map((x) => x.rarity))),
      mean_rarity: r1(mean(scored.map((x) => x.rarity))),
      median_rarity_idf: r1(med(scored.map((x) => x.rarity_idf))),
      median_rarity_log: r1(med(scored.map((x) => x.rarity_log))),
      median_rarity_us: r1(med(list.map((c) => c.rarity))),
      mean_rarity_us: r1(mean(list.map((c) => c.rarity))),
      median_rarity_len_us: r1(med(list.map((c) => c.rarity_len))),
      median_cliche_gap_us: r1(med(list.map((c) => c.cliche_gap))),
      mean_exclusive: r1(mean(scored.map((x) => x.exclusive))),
      mean_exclusive_us: r1(mean(list.map((c) => c.exclusive))),
      mean_numbered: r2(mean(list.map((c) => c.numbered))),
      median_street_m: r1(med(list.map((c) => c.median_street_m))),
      mean_street_m: r1(mean(list.map((c) => c.mean_street_m))),
      median_width: r2(med(list.map((c) => c.mean_width))),
      median_wide_pct: r2(med(list.map((c) => c.wide_pct))),
      founded_coverage: r1((list.filter((c) => c.founded != null).length
        / list.length) * 100),
      width_coverage: r1((withWidth.length / list.length) * 100),
      median_founded: med(list.map((c) => c.founded)),
      center: [r2(med(lats)), r2(med(lons))],
      bbox: [Math.min(...lons), Math.min(...lats),
        Math.max(...lons), Math.max(...lats)],
      most_unique_city: { name: byRarity[0].c.name, slug: byRarity[0].c.slug,
        score_sqrt: r1(byRarity[0].rarity), score_us: r1(byRarity[0].c.rarity),
        streets: byRarity[0].c.streets },
      most_generic_city: { name: byRarity.at(-1).c.name,
        slug: byRarity.at(-1).c.slug,
        score_sqrt: r1(byRarity.at(-1).rarity),
        score_us: r1(byRarity.at(-1).c.rarity),
        streets: byRarity.at(-1).c.streets },
      // [slug, within-state rarity, within-state exclusive %, within-US rarity]
      city_scores: scored.map((x) => [x.c.slug, r1(x.rarity),
        r1(x.exclusive), r1(x.c.rarity)]),
      top_shared: topSharedState,
      categories,
      category_incidences_confident: catTotal,
    };
  }).sort((a, b) => b.cities - a.cities);
  const usTotal = states.reduce((a, s) => a + s.cities, 0);
  if (usTotal !== (byCountry.get('US') ?? []).length) {
    throw new Error(`us-states city total ${usTotal} != US cities`);
  }
  emit('us-states.json', {
    note: 'US cities grouped by state (region field, Overture divisions). '
      + 'Rarity is recomputed within each state with the country formula; '
      + '*_us fields keep the within-US scores as secondary information.',
    total_cities: usTotal,
    states,
  });
  console.log(`us-states: ${states.length} states, ${usTotal} cities`);
}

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
/* Per-concept footprints: union of variant name-form coordinates, deduped
   by rounded coordinate, capped like name footprints. One file per concept
   so the Atlas downloads only the concept being mapped. */
mkdirSync(join(outDir, 'concept-footprints'), { recursive: true });
let conceptFpRaw = 0, conceptFpGzip = 0, maxConceptFp = { id: null, gzip: 0 };
for (const conceptDef of themes.universal_concepts) {
  const seen = new Set();
  const flat = [];
  for (const [, key] of Object.values(conceptDef.by_country)) {
    const pts = footprintAgg.get(key) ?? [];
    for (let i = 0; i + 1 < pts.length; i += 2) {
      const id = `${pts[i]},${pts[i + 1]}`;
      if (!seen.has(id)) { seen.add(id); flat.push(pts[i], pts[i + 1]); }
    }
  }
  const rel = join('concept-footprints', `${conceptDef.id}.json`);
  emit(rel, thinFlat(flat));
  conceptFpRaw += sizes[rel].raw; conceptFpGzip += sizes[rel].gzip;
  if (sizes[rel].gzip > maxConceptFp.gzip) maxConceptFp = { id: conceptDef.id, gzip: sizes[rel].gzip, points: flat.length / 2 };
}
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
  manifest: manifest && {
    dataset_version: manifest.dataset_version,
    schema_version: manifest.schema_version,
    metric_version: manifest.metric_version,
    code_revision: manifest.code_revision?.slice(0, 8) ?? null,
    // #39: source versions + coverage for the metric provenance registry
    snapshot_date: manifest.snapshot_date,
    sources: manifest.sources,
    coverage: manifest.coverage,
  },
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
    code: c.code, name: c.name, color: c.color, center: c.center, bbox: c.bbox,
    region: regionOf(c.code),
    cities: c.cities_count, median_rarity: r1(c.median_rarity_sqrt),
    mean_exclusive: r1(c.mean_exclusive_pct), mean_numbered: r1(c.mean_numbered_pct),
    median_cliche_gap: r1(c.median_cliche_gap),
    median_width: r2(c.median_mean_width_m), median_street_m: r1(c.median_street_m),
    top_shared: (c.top_shared ?? []).slice(0, 5).map((t) => [t.name ?? t.key, t.cities ?? t.count ?? null]),
    benchmark: !!c.is_benchmark,
  })),
  cross_country_shared: summary.cross_country_shared.slice(0, 25),
};
emit('summary-slim.json', slim);
if (manifest) emit('manifest.json', manifest);

/* ---------- countries-full (lazy: country profiles) ---------- */
const roundObj = (obj, fn) => Object.fromEntries(
  Object.entries(obj ?? {}).map(([k, v]) => [k, fn(v)]));
emit('countries-full.json', summary.countries.map((c) => ({
  code: c.code, name: c.name, color: c.color, center: c.center, bbox: c.bbox,
  region: regionOf(c.code),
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
  width_coverage: r1(c.width_coverage_pct),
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
  widest_city: c.widest_city ? {
    name: c.widest_city.name, mean_width_m: r2(c.widest_city.mean_width_m),
    median_street_m: r1(c.widest_city.median_street_m),
  } : null,
  narrowest_city: c.narrowest_city ? {
    name: c.narrowest_city.name, mean_width_m: r2(c.narrowest_city.mean_width_m),
    median_street_m: r1(c.narrowest_city.median_street_m),
  } : null,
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

/* ---------- compare presets (old site's 12, resolved to CC/slug ids) ---------- */
const CMP_PRESETS = [
  ['icons', 'Global Icons', ['IL:Tel-Aviv', 'US:New York', 'IT:Rome', 'NL:Amsterdam']],
  ['capitals', 'European Capitals', ['FR:Paris', 'ES:Madrid', 'PL:Warsaw', 'GR:Athens']],
  ['planned', 'Planned vs Historic', ['BR:Bras\u00edlia', 'US:New York', 'IT:Naples', 'PL:Krakow']],
  ['israel', 'Israel Cities', ['IL:Tel-Aviv', 'IL:Haifa', 'IL:Ashdod', 'IL:Rishon LeZion']],
  ['mega', 'Megacities', ['BR:S\u00e3o Paulo', 'RU:Moscow', 'FR:Paris', 'US:New York']],
  ['af_tr', 'Africa & Turkey', ['EG:Cairo', 'ZA:Cape Town', 'MA:Casablanca', 'TR:Fatih']],
  ['middleeast', 'Middle East', ['IR:Tehran', 'SA:Riyadh governorate', 'AE:Dubai Emirate', 'IQ:Baghdad']],
  ['ps_il', 'PS & IL', ['PS:Ramallah', 'PS:Gaza', 'IL:Jerusalem', 'IL:Tel-Aviv']],
  ['india', 'India Metros', ['IN:Delhi', 'IN:Bengaluru', 'IN:Chennai', 'IN:Kolkata']],
  ['seasia', 'SE Asia', ['SG:Singapore', 'ID:Jakarta', 'TH:Bangkok', 'VN:Ho Chi Minh City']],
  ['centasia', 'Central Asia & Caucasus', ['KZ:Almaty', 'UZ:Tashkent', 'GE:Tbilisi', 'AZ:Baku']],
  ['oceania', 'Oceania', ['AU:Sydney', 'AU:Melbourne', 'NZ:Auckland', 'NZ:Wellington']],
];
emit('compare-presets.json', CMP_PRESETS.map(([id, label, picks]) => ({
  id, label,
  cities: picks.map((spec) => {
    const [cc, ...rest] = spec.split(':');
    const city = must(cities.find((c) => c.cc === cc && c.name === rest.join(':')),
      `compare preset ${id} pick ${spec}`);
    return `${cc}/${city.slug}`;
  }),
})));

/* ---------- stories (phase 3 chapters; every number computed, must() on
   lookups so a data change fails the build instead of silently drifting) --- */
const median = (vals) => {
  const s = vals.filter((v) => v != null).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const cityRef = (c, extra = {}) => ({
  name: c.name, cc: c.cc, slug: c.slug, streets: c.streets,
  rarity: c.rarity, exclusive: c.exclusive, numbered: c.numbered, ...extra,
});
const findCity = (cc, name) =>
  must(cities.find((c) => c.cc === cc && c.name === name), `story city ${cc}/${name}`);
const canon = (cc, key) => {
  const c = summaryCountry(cc); const t = topShared(cc, key);
  return { cc, country: c.name, key, name: t.name, n: t.n_cities,
    total: c.cities_count, pct: r1(t.pct_cities) };
};
const nameStat = (key) => {
  // Exclude NY/SG benchmarks so story counts match the 163-country pool.
  const agg = must(nameAgg.get(key), `story name key ${key}`);
  const entries = [...agg.countries.entries()].filter(([cc]) => !benchmarkCodes.has(cc));
  return { key, display: agg.display,
    cities: entries.reduce((a, [, n]) => a + n, 0),
    countries: entries.length,
    top: entries.sort((a, b) => b[1] - a[1]).slice(0, 4) };
};
const bigCities = mainCities.filter((c) => c.streets >= 500);
const hugeCities = mainCities.filter((c) => c.streets >= 1000);
const midCities = mainCities.filter((c) => c.streets >= 300);

const prestigeItems = (cc) => must(anomalies.prestige_countries[cc], `prestige ${cc}`).items;
const prestigeName = (cc, match) => {
  const it = must(prestigeItems(cc).find((i) =>
    (i.en_name ?? '').toLowerCase().includes(match)), `prestige ${cc}/${match}`);
  return { label: it.en_name, local: it.name, category: it.cat ?? null,
    len_m: it.len_m, width_m: r2(it.width_m), width_delta_m: r2(it.width_delta_m),
    art_pct: it.art_pct ?? null, cities: it.n ?? null };
};
const genderOf = (cc) => {
  const g = must(themes.gender_balance.find((x) => x.code === cc), `gender ${cc}`);
  return { cc, name: summaryCountry(cc).name, n_humans: g.n_humans,
    n_female: g.n_female, female_pct: r1(g.female_pct),
    weighted_female_pct: r1(g.weighted_female_pct),
    top_women: (g.top_women ?? []).slice(0, 3), top_men: (g.top_men ?? []).slice(0, 3) };
};

/* Era buckets for the age chapter (cities ≥100 streets, as in the audit). */
const ERAS = [
  ['Before 0 CE', -Infinity, 0], ['0–1000', 0, 1000], ['1000–1500', 1000, 1500],
  ['1500–1800', 1500, 1800], ['1800–1900', 1800, 1900], ['1900–1950', 1900, 1950],
  ['1950–2000', 1950, 2000], ['2000+', 2000, Infinity],
];
const datedCities = mainCities.filter((c) => c.founded != null && c.streets >= 100);
const eras = ERAS.map(([label, from, to]) => {
  const inEra = datedCities.filter((c) => c.founded >= from && c.founded < to);
  return { label, n: inEra.length,
    median_rarity: r1(median(inEra.map((c) => c.rarity))),
    median_width: r2(median(inEra.map((c) => c.mean_width))) };
});

/* IL/PS: raw files carry the settlement-group fields the slim indexes drop. */
const psRaw = read(join(dataDir, 'countries', 'PS.json'));
const psGroups = [...new Set(psRaw.map((c) => c.settlement_group))].map((group) => {
  const rows = psRaw.filter((c) => c.settlement_group === group);
  return { group, n: rows.length,
    median_rarity: r1(median(rows.map((c) => c.rarity_mean_sqrt))),
    median_within_group: r1(median(rows.map((c) => c.within_group_rarity_sqrt))),
    median_il_pool: r1(median(rows.map((c) => c.il_pool_rarity_sqrt))),
    median_he_script: r1(median(rows.map((c) => c.he_script_pct))),
    median_ar_script: r1(median(rows.map((c) => c.ar_script_pct))),
    median_il_overlap: r1(median(rows.map((c) => c.il_overlap_pct))),
    median_streets: Math.round(median(rows.map((c) => c.streets))) };
}).sort((a, b) => b.n - a.n);
const psSlug = (name) => must(cities.find((c) => c.cc === 'PS' && c.name === name),
  `PS slug ${name}`).slug;

const stories = {
  cliches: {
    canons: [canon('ZA', 'church'), canon('GB', 'church'), canon('IT', 'roma'),
      canon('HU', 'arany janos'), canon('PL', 'sloneczna'), canon('DE', 'garten'),
      canon('RU', 'sovetskaja'), canon('MX', 'emiliano zapata')],
    birch: [canon('DK', 'birke'), canon('SE', 'bjork'), canon('FI', 'koivu')],
    park: { ...nameStat('park'), us: canon('US', 'park'),
      us_median_rarity: r1(summaryCountry('US').median_rarity_sqrt),
      us_exclusive: r1(summaryCountry('US').mean_exclusive_pct) },
    country_rarity: {
      least: summary.countries.filter((c) => !c.is_benchmark && c.cities_count >= 20)
        .sort((a, b) => a.median_rarity_sqrt - b.median_rarity_sqrt).slice(0, 6)
        .map((c) => ({ cc: c.code, name: c.name, cities: c.cities_count,
          median_rarity: r1(c.median_rarity_sqrt), exclusive: r1(c.mean_exclusive_pct) })),
      most: summary.countries.filter((c) => !c.is_benchmark && c.cities_count >= 20)
        .sort((a, b) => b.median_rarity_sqrt - a.median_rarity_sqrt).slice(0, 6)
        .map((c) => ({ cc: c.code, name: c.name, cities: c.cities_count,
          median_rarity: r1(c.median_rarity_sqrt), exclusive: r1(c.mean_exclusive_pct) })),
    },
    least_original: [...bigCities].sort((a, b) => a.rarity - b.rarity).slice(0, 8)
      .map((c) => cityRef(c)),
    most_original: [...hugeCities].sort((a, b) => b.rarity - a.rarity).slice(0, 8)
      .map((c) => cityRef(c)),
    bangkok: cityRef(findCity('TH', 'Bangkok'),
      { commonest_n: findings.bangkok.commonest_n }),
    hoffman: cityRef(findCity('US', 'Hoffman Estates')),
  },
  exported: {
    concepts: ['freedom', 'peace', 'school', 'victory', 'church', 'main_central']
      .map((id) => { const c = concept(id); return { id, label: c.label,
        countries: c.n_countries, cities: c.total_cities,
        variants: Object.entries(c.by_country)
          .map(([cc, [display, key, n]]) => ({ cc, display, key, n }))
          .sort((a, b) => b.n - a.n).slice(0, 6) }; }),
    people: ['Louis Pasteur', 'Christopher Columbus', 'John F. Kennedy',
      'Victor Hugo', 'Abraham Lincoln', 'Marie Curie'].map((label) => {
      const p = person(label);
      return { label, gender: p.gender, countries: p.n_countries, cities: p.total_cities };
    }),
    women_top: themes.global_people.filter((p) => p.gender === 'female')
      .map((p) => ({ label: p.label, countries: p.n_countries, cities: p.total_cities })),
    people_total: themes.global_people.length,
    starter_pack: ['iris', 'jupiter', 'venus', 'panorama', 'golf', 'hibiscus', 'orion']
      .map(nameStat).sort((a, b) => b.countries - a.countries),
    place_exports: ['jerusalem', 'israel', 'paris', 'roma', 'canada'].map(nameStat),
    herzl: nameStat('הרצל'),
    herzl_latin: nameStat('herzl'),
    dna: themes.country_profiles
      .filter((p) => p.classified_pct >= 40)
      .sort((a, b) => Math.max(...Object.values(b.theme_shares))
        - Math.max(...Object.values(a.theme_shares))).slice(0, 8)
      .map((p) => ({ cc: p.code, name: summaryCountry(p.code).name,
        theme: p.dominant_theme, share: r1(p.theme_shares[p.dominant_theme]),
        classified_pct: r1(p.classified_pct) })),
    themes_meta: themes.themes_meta.map((t) => ({ id: t.id, label: t.label, color: t.color })),
  },
  prestige: {
    il_categories: anomalies.il_category_summary.map((c) => ({
      label: c.label, color: c.color, sample_names: c.sample_names,
      med_len_m: c.med_len_m, med_width_m: r2(c.med_width_m),
      width_delta_m: r2(c.med_width_delta_m), art_pct: c.art_pct })),
    il_names: ['rabin', 'ben-gurion', 'herzl', 'hannah szenes', 'nili']
      .map((m) => prestigeName('IL', m)),
    by_names: ['lenin', 'soviet', 'marx', 'chekhov', 'lomonosov']
      .map((m) => prestigeName('BY', m)),
    it_names: ['roma', 'nazionale', 'jfk', 'anselmi']
      .map((m) => prestigeName('IT', m)),
    divide: anomalies.international_divide.map((d) => ({
      cc: d.code, country: d.country, cities: d.cities, ratio_gap: d.ratio_gap,
      low_label: d.low_label, high_label: d.high_label })),
    gender: ['IT', 'NL', 'IL', 'DE', 'ES', 'DO'].map(genderOf),
    gender_coverage: {
      evaluated: themes.coverage_stats.top_streets_evaluated,
      classified: themes.coverage_stats.top_streets_classified,
      classified_pct: r1(themes.coverage_stats.classified_pct),
    },
  },
  geometry: {
    gap_countries_pos: summary.countries.filter((c) => !c.is_benchmark && c.cities_count >= 20)
      .sort((a, b) => b.median_cliche_gap - a.median_cliche_gap).slice(0, 6)
      .map((c) => ({ cc: c.code, name: c.name, gap: r1(c.median_cliche_gap),
        pct: r1(c.pct_longer_more_generic) })),
    gap_countries_neg: summary.countries.filter((c) => !c.is_benchmark && c.cities_count >= 20)
      .sort((a, b) => a.median_cliche_gap - b.median_cliche_gap).slice(0, 6)
      .map((c) => ({ cc: c.code, name: c.name, gap: r1(c.median_cliche_gap),
        pct: r1(c.pct_longer_more_generic) })),
    gap_cities_pos: [...bigCities].filter((c) => c.cliche_gap != null)
      .sort((a, b) => b.cliche_gap - a.cliche_gap).slice(0, 5)
      .map((c) => cityRef(c, { cliche_gap: c.cliche_gap })),
    gap_cities_neg: [...bigCities].filter((c) => c.cliche_gap != null)
      .sort((a, b) => a.cliche_gap - b.cliche_gap).slice(0, 5)
      .map((c) => cityRef(c, { cliche_gap: c.cliche_gap })),
    width_cities_wide: [...midCities].filter((c) => c.mean_width != null)
      .sort((a, b) => b.mean_width - a.mean_width).slice(0, 6)
      .map((c) => cityRef(c, { mean_width: c.mean_width, wide_pct: c.wide_pct })),
    width_cities_narrow: [...midCities].filter((c) => c.mean_width != null)
      .sort((a, b) => a.mean_width - b.mean_width).slice(0, 6)
      .map((c) => cityRef(c, { mean_width: c.mean_width, wide_pct: c.wide_pct })),
    width_countries: ['SA', 'MY', 'IL', 'FI', 'NO', 'SE', 'DK'].map((cc) => {
      const c = summaryCountry(cc);
      return { cc, name: c.name, median_width: r2(c.median_mean_width_m) };
    }),
    length_cities_long: [...midCities].sort((a, b) => b.median_street_m - a.median_street_m)
      .slice(0, 5).map((c) => cityRef(c, { median_street_m: c.median_street_m })),
    length_cities_short: [...midCities].sort((a, b) => a.median_street_m - b.median_street_m)
      .slice(0, 5).map((c) => cityRef(c, { median_street_m: c.median_street_m })),
    scaling: ['MY', 'PH', 'ID', 'DK', 'CO', 'GB', 'DE', 'US'].map((cc) => {
      const c = summaryCountry(cc);
      const s = must(c.scaling?.streets_vs_built_area, `scaling ${cc}`);
      return { cc, name: c.name, cities: c.cities_count,
        exponent: r3(s.exponent), r: r3(s.r) };
    }),
  },
  numbered: {
    countries: summary.countries.filter((c) => !c.is_benchmark && c.cities_count >= 20)
      .sort((a, b) => b.mean_numbered_pct - a.mean_numbered_pct).slice(0, 10)
      .map((c) => ({ cc: c.code, name: c.name, cities: c.cities_count,
        numbered: r1(c.mean_numbered_pct), median_rarity: r1(c.median_rarity_sqrt) })),
    turkey: { cc: 'TR', name: summaryCountry('TR').name,
      numbered: r1(summaryCountry('TR').mean_numbered_pct) },
    baghdad: cityRef(findCity('IQ', 'Baghdad')),
    colombia_top: canon('CO', 'aeropuerto'),
    cities_top: [...bigCities].sort((a, b) => b.numbered - a.numbered).slice(0, 6)
      .map((c) => cityRef(c)),
  },
  age: {
    eras,
    coverage_pct: r1((summary.total_with_founded_year / summary.total_cities) * 100),
    dated: summary.total_with_founded_year, total: summary.total_cities,
    oldest: [...mainCities].filter((c) => c.founded != null)
      .sort((a, b) => a.founded - b.founded).slice(0, 6)
      .map((c) => cityRef(c, { founded: c.founded })),
    newest: [...mainCities].filter((c) => c.founded != null)
      .sort((a, b) => b.founded - a.founded).slice(0, 6)
      .map((c) => cityRef(c, { founded: c.founded })),
    jericho: cityRef(findCity('PS', 'Jericho'),
      { founded: findCity('PS', 'Jericho').founded }),
  },
  ilps: {
    il: { cities: summaryCountry('IL').cities_count,
      median_rarity: r1(summaryCountry('IL').median_rarity_sqrt),
      mean_exclusive: r1(summaryCountry('IL').mean_exclusive_pct),
      top_shared: summaryCountry('IL').top_shared.slice(0, 8)
        .map((t) => ({ key: t.key, name: t.name, n: t.n_cities, pct: r1(t.pct_cities) })) },
    ps: { cities: summaryCountry('PS').cities_count,
      median_rarity: r1(summaryCountry('PS').median_rarity_sqrt),
      mean_exclusive: r1(summaryCountry('PS').mean_exclusive_pct),
      top_shared: summaryCountry('PS').top_shared.slice(0, 8)
        .map((t) => ({ key: t.key, name: t.name, n: t.n_cities, pct: r1(t.pct_cities) })) },
    groups: psGroups,
    ps_cities: psRaw.map((c) => ({
      name: c.name, slug: psSlug(c.name), group: c.settlement_group,
      streets: c.streets, rarity: r1(c.rarity_mean_sqrt),
      within_group: r1(c.within_group_rarity_sqrt),
      il_pool: r1(c.il_pool_rarity_sqrt),
      he_script: r1(c.he_script_pct), ar_script: r1(c.ar_script_pct),
      il_overlap: r1(c.il_overlap_pct),
    })).sort((a, b) => b.streets - a.streets),
  },
};
emit('stories.json', stories);

/* ---------- city quality summary (#34, lazy) ---------- */
let cityQuality = null;
try { cityQuality = read(join(dataDir, 'city_quality.json')); } catch { /* pre-#34 snapshot */ }
if (cityQuality) {
  if (cityQuality.global?.total_cities !== cities.length) {
    throw new Error(
      `city_quality.json is stale: has ${cityQuality.global?.total_cities} cities, ` +
      `expected ${cities.length}. Re-run scripts/build_city_quality.py.`,
    );
  }
  emit('city-quality-summary.json', {
    profile_version: cityQuality.profile_version,
    dataset_version: cityQuality.dataset_version,
    global: cityQuality.global,
    countries: cityQuality.countries,
  });
} else {
  const cfgDir = join(appDir, '..', 'config');
  const countriesCfg = read(join(cfgDir, 'countries.json')).countries ?? [];
  const langsCfg = read(join(cfgDir, 'languages.json'));
  const fallbackCountries = {};
  for (const c of countriesCfg) {
    const languages = Array.isArray(c.languages) ? c.languages : [];
    const missingLanguages = [];
    let affixRules = 0;
    for (const lg of languages) {
      const rule = langsCfg[lg];
      if (!rule || typeof rule !== 'object') { missingLanguages.push(lg); continue; }
      for (const f of ['prefixes', 'suffixes', 'fused_prefixes', 'fused_suffixes']) {
        if (Array.isArray(rule[f])) affixRules += rule[f].length;
      }
    }
    fallbackCountries[c.code] = {
      area_mode: typeof c.area_mode === 'string' && c.area_mode.trim() ? c.area_mode.trim() : 'locality',
      languages,
      missing_languages: missingLanguages,
      affix_rules: affixRules,
      multilingual_tags: Boolean(c.lang_tags),
      cities: (byCountry.get(c.code) ?? []).length,
    };
  }
  emit('city-quality-summary.json', {
    profile_version: 1,
    dataset_version: manifest?.dataset_version ?? `${summary.updated_at}+overture.${summary.overture_release}`,
    global: null,
    countries: fallbackCountries,
  });
}

/* ---------- automated QA summary (#38, lazy) ---------- */
let qaReport = null;
try { qaReport = read(join(dataDir, 'qa_report.json')); } catch { /* pre-#38 snapshot */ }
let qaExceptions = null;
try { qaExceptions = read(join(appDir, '..', 'config', 'qa_exceptions.json')); } catch { /* optional */ }
if (qaReport) {
  if (manifest?.dataset_version && qaReport.dataset_version !== manifest.dataset_version) {
    throw new Error(
      `qa_report.json is stale: dataset_version ${qaReport.dataset_version} != ` +
      `${manifest.dataset_version}. Re-run scripts/check_data_quality.py.`,
    );
  }
  const matchCounts = {};
  for (const item of qaReport.waived_findings ?? []) {
    if (item?.exception_id) {
      matchCounts[item.exception_id] = (matchCounts[item.exception_id] ?? 0) + 1;
    }
  }
  const exceptionsList = (qaExceptions?.exceptions ?? []).map((exc) => ({
    id: exc.id,
    check: exc.check,
    max_severity: exc.max_severity,
    scope: exc.scope ?? {},
    reason: exc.reason,
    issue: exc.issue ?? null,
    reviewed_at: exc.reviewed_at,
    matched_count: matchCounts[exc.id] ?? 0,
  }));
  emit('qa-summary.json', {
    report_version: qaReport.report_version ?? 1,
    dataset_version: qaReport.dataset_version,
    status: qaReport.status,
    baseline: qaReport.baseline ?? null,
    summary: qaReport.summary,
    exceptions: exceptionsList,
  });
}

/* ---------- meta + report ---------- */
const meta = {
  generated_from: { updated_at: summary.updated_at, overture_release: summary.overture_release, manifest },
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
      .filter(([k]) => !k.startsWith('names/') && !k.startsWith('footprints/') && !k.startsWith('concept-footprints/') && !(k.startsWith('categories/') && k.endsWith('.json')))),
    'names/* (all shards)': { raw: shardRaw, gzip: shardGzip },
    'names/largest shard': maxShard,
    'footprints/* (all shards)': { raw: fpRaw, gzip: fpGzip },
    'footprints/largest shard': maxFpShard,
    'concept-footprints/* (all)': { raw: conceptFpRaw, gzip: conceptFpGzip },
    'concept-footprints/largest': maxConceptFp,
  },
};
emit('meta.json', meta);

const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
console.log(`cities: ${mainCities.length} (+${cities.length - mainCities.length} benchmark)`);
console.log(`distinct names: ${nameAgg.size}, shared entries: ${sharedEntries}, shards: ${shards.size}`);
console.log(`footprint points: ${footprintPoints}`);
console.log(`findings: ${JSON.stringify(findings)}`);
for (const [k, v] of Object.entries(meta.sizes)) console.log(`  ${k}: raw ${kb(v.raw ?? 0)} gzip ${kb(v.gzip ?? 0)}`);
