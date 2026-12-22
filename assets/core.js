/* Core state, math helpers, dynamic aggregation, modal & tab router */

const TABS = [
  {
    id: 'overview',
    label: 'Overview',
    subnav: [
      { href: '#ov-sec-regions', label: 'Macro-Regions' },
      { href: '#ov-sec-countries', label: 'Countries' },
      { href: '#ov-sec-formula', label: 'Formula & Showcase' },
      { href: '#ov-sec-scorecard', label: 'Scorecard' }
    ]
  },
  {
    id: 'atlas',
    label: 'Interactive Atlas',
    subnav: [
      { href: '#atlas-sec-map', label: 'Multi-Layer Map' },
      { href: '#atlas-sec-geo', label: 'Lat / Lon Gradients' }
    ]
  },
  {
    id: 'names',
    label: 'Street Names & Clichés',
    subnav: [
      { href: '#names-sec-search', label: 'Street Search' },
      { href: '#names-sec-cliches', label: 'National Icons' },
      { href: '#names-sec-themes', label: 'Universal Themes & Gender' },
      { href: '#names-sec-rankings', label: 'Rankings & Boulevard Gap' },
      { href: '#names-sec-numbered', label: 'Numbered Grids' }
    ]
  },
  {
    id: 'dimensions',
    label: 'Street Length & Width',
    subnav: [
      { href: '#dim-sec-countries', label: 'Countries' },
      { href: '#dim-sec-explore', label: 'Length × Width' },
      { href: '#dim-sec-rank', label: 'Rankings' },
      { href: '#dim-sec-profile', label: 'Quantile Profile & Method' }
    ]
  },
  {
    id: 'urban',
    label: 'Urban Form & Scaling',
    subnav: [
      { href: '#urb-sec-footprint', label: 'Built-Up vs Municipal' },
      { href: '#urb-sec-scaling', label: 'Scaling Laws' },
      { href: '#urb-sec-rank', label: 'Density Rankings' },
      { href: '#urb-sec-table', label: 'Scaling Table' }
    ]
  },
  {
    id: 'history',
    label: 'History & City Age',
    subnav: [
      { href: '#hist-sec-eras', label: 'Historical Eras' },
      { href: '#hist-sec-timeline', label: 'Timeline & Countries' },
      { href: '#hist-sec-rank', label: 'Oldest vs Newest' },
      { href: '#hist-sec-table', label: 'Historical Table' }
    ]
  },
  {
    id: 'anomalies',
    label: 'Anomalies & Prestige',
    subnav: [
      { href: '#anom-sec-prestige', label: 'Commemoration Prestige' },
      { href: '#anom-sec-categories', label: 'Category & Gender Divide' },
      { href: '#anom-sec-structural', label: 'Global City Outliers' },
      { href: '#anom-sec-crossborder', label: 'Cross-Border & ML Audit' }
    ]
  },
  {
    id: 'cities',
    label: 'Explorer & Compare',
    subnav: [
      { href: '#cities-sec-compare', label: 'City Comparator' },
      { href: '#cities-sec-table', label: 'Explorer Table' },
      { href: '#cities-sec-method', label: 'Methodology & Data' }
    ]
  }
];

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
  { id: 'centam', name: 'Central America & Caribbean', color: '#06b6d4', codes: ['BZ', 'GT', 'HN', 'SV', 'NI', 'CR', 'PA', 'CU', 'DO', 'HT', 'PR', 'GP', 'MQ', 'JM', 'TT', 'BS', 'LC', 'KY', 'BB', 'AG', 'GD', 'DM', 'KN', 'VC', 'AW', 'CW', 'SX', 'VI', 'VG', 'TC', 'AI', 'BL', 'BQ', 'MF', 'MS'] }
];

const HISTORICAL_ERAS = [
  { id: 'antiquity', label: 'Antiquity (<500)', short: '<500', test: y => y < 500 },
  { id: 'early_med', label: 'Early Medieval (500–999)', short: '500–999', test: y => y >= 500 && y < 1000 },
  { id: 'medieval', label: 'Medieval (1000–1499)', short: '1000–1499', test: y => y >= 1000 && y < 1500 },
  { id: 'early_mod', label: 'Early Modern (1500–1799)', short: '1500–1799', test: y => y >= 1500 && y < 1800 },
  { id: 'industrial', label: '19th c. (1800–1899)', short: '1800–1899', test: y => y >= 1800 && y < 1900 },
  { id: 'modern', label: 'Modern (1900+)', short: '1900+', test: y => y >= 1900 }
];

let SUMMARY = null;
let COUNTRY_MAP = {};
let CITY_CACHE = {};
let SEARCH_CACHE = {};
let ALL_CITIES_FLAT = [];
let GLOBAL_PCT_POOLS = {};
let ANOMALIES_DATA = null;
let THEMES_DATA = null;

let ACTIVE_TAB = 'overview';
let TAB_DIRTY = { overview: true, atlas: true, names: true, dimensions: true, urban: true, history: true, anomalies: true, cities: true };
let TAB_MOUNTED = {};
let TAB_RENDERERS = {};

let ACTIVE_COUNTRY = 'ALL';
let METRIC = 'sqrt';
let MIN_STREETS = 20;
let CHARTS = {};
let MODAL_CITY = null;
let COMPARE_CITIES = [];

/* ==================== FORMATTING & MATH ==================== */
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function fmt(n) { return n == null || isNaN(n) ? '—' : Number(n).toLocaleString('en-US'); }
function fmtYear(y, short = false) {
  if (y == null || isNaN(y)) return '—';
  const n = Number(y);
  return n < 0 ? (short ? `${Math.abs(n)} BC` : `${Math.abs(n)} BCE`) : String(n);
}
function avg(a) { return a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0; }
function median(a) {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
function powerLawFit(xs, ys) {
  const lx = [], ly = [];
  for (let i = 0; i < xs.length; i++) {
    if (xs[i] > 0 && ys[i] > 0 && isFinite(xs[i]) && isFinite(ys[i])) {
      lx.push(Math.log10(xs[i]));
      ly.push(Math.log10(ys[i]));
    }
  }
  const n = lx.length;
  if (n < 5) return null;
  const mx = avg(lx), my = avg(ly);
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = lx[i] - mx, dy = ly[i] - my;
    sxy += dx * dy; sxx += dx * dx; syy += dy * dy;
  }
  if (sxx <= 0 || syy <= 0) return null;
  const exponent = sxy / sxx;
  return { exponent, intercept: my - exponent * mx, r: sxy / Math.sqrt(sxx * syy) };
}
function spearmanCorr(xs, ys, posX = true) {
  const pairs = [];
  for (let i = 0; i < xs.length; i++) {
    if ((!posX || xs[i] > 0) && xs[i] != null && ys[i] != null && isFinite(xs[i]) && isFinite(ys[i])) {
      pairs.push([xs[i], ys[i]]);
    }
  }
  const n = pairs.length;
  if (n < 5) return null;
  const rankOf = arr => {
    const idx = arr.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]);
    const r = new Array(n);
    for (let i = 0; i < n;) {
      let j = i;
      while (j + 1 < n && idx[j + 1][0] === idx[i][0]) j++;
      const rk = (i + j) / 2 + 1;
      for (let k = i; k <= j; k++) r[idx[k][1]] = rk;
      i = j + 1;
    }
    return r;
  };
  const rx = rankOf(pairs.map(p => p[0])), ry = rankOf(pairs.map(p => p[1]));
  const mx = avg(rx), my = avg(ry);
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = rx[i] - mx, dy = ry[i] - my;
    sxy += dx * dy; sxx += dx * dx; syy += dy * dy;
  }
  return (sxx > 0 && syy > 0) ? sxy / Math.sqrt(sxx * syy) : null;
}

const SCRIPT_MAP = {
  'а':'a','б':'b','в':'v','г':'g','ґ':'g','д':'d','ђ':'dj','ѓ':'g','е':'e','ё':'e','є':'je','ж':'z','з':'z','ѕ':'dz',
  'и':'i','і':'i','ї':'ji','й':'j','ј':'j','к':'k','л':'l','љ':'lj','м':'m','н':'n','њ':'nj','о':'o','п':'p','р':'r',
  'с':'s','т':'t','ћ':'c','ќ':'k','у':'u','ў':'u','ф':'f','х':'h','ц':'c','ч':'c','џ':'dz','ш':'s','щ':'st','ъ':'a',
  'ы':'y','ь':'','э':'e','ю':'ju','я':'ja',
  'ә':'a','ғ':'g','қ':'k','ң':'n','ө':'o','ұ':'u','ү':'u','һ':'h','ҳ':'h','ҷ':'j','ӣ':'i','ӯ':'u',
  'α':'a','ά':'a','β':'v','γ':'g','δ':'d','ε':'e','έ':'e','ζ':'z','η':'i','ή':'i','θ':'th','ι':'i','ί':'i','ϊ':'i','ΐ':'i',
  'κ':'k','λ':'l','μ':'m','ν':'n','ξ':'x','ο':'o','ό':'o','π':'p','ρ':'r','σ':'s','ς':'s','τ':'t','υ':'y','ύ':'y','ϋ':'y','ΰ':'y',
  'φ':'f','χ':'ch','ψ':'ps','ω':'o','ώ':'o'
};
function foldQuery(s) {
  const mapped = String(s || '')
    .replace(/[\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\u061c]/g, '')
    .replace(/\u200c/g, ' ')
    .replace(/\u3000/g, ' ')
    .replace(/[\uff01-\uff5e]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[\u064b-\u065f\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/[ىی]/g, 'ي').replace(/ک/g, 'ك').replace(/[ةۀہۂۃ]/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
    .replace(/[٠-٩]/g, ch => String(ch.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, ch => String(ch.charCodeAt(0) - 0x06f0))
    .replace(/[\u0966-\u096f]/g, ch => String(ch.charCodeAt(0) - 0x0966))
    .replace(/[\u09e6-\u09ef]/g, ch => String(ch.charCodeAt(0) - 0x09e6))
    .replace(/[\u0e50-\u0e59]/g, ch => String(ch.charCodeAt(0) - 0x0e50))
    .replace(/[\u0ed0-\u0ed9]/g, ch => String(ch.charCodeAt(0) - 0x0ed0))
    .replace(/[\u1040-\u1049]/g, ch => String(ch.charCodeAt(0) - 0x1040))
    .replace(/[\u17e0-\u17e9]/g, ch => String(ch.charCodeAt(0) - 0x17e0))
    .replace(/İ/g, 'i').replace(/ı/g, 'i').replace(/Ə/g, 'e').replace(/ə/g, 'e')
    .toLowerCase()
    .replace(/[\u0370-\u04ff]/g, ch => SCRIPT_MAP[ch] ?? ch)
    .replace(/đ/g, 'dj').replace(/ð/g, 'd').replace(/þ/g, 'th').replace(/ß/g, 'ss').replace(/ł/g, 'l');
  return mapped.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').normalize('NFC')
    .replace(/[^a-z0-9\u0530-\u058f\u0590-\u05ff\u0600-\u06ff\u0780-\u07bf\u0900-\u0eff\u0f00-\u0fff\u1000-\u10ff\u1100-\u11ff\u1200-\u137f\u1780-\u17ff\u3040-\u30ff\u3130-\u318f\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\s']/g, ' ').replace(/\s+/g, ' ').trim();
}

function meanKey() { return METRIC === 'idf' ? 'rarity_mean_idf' : METRIC === 'log' ? 'rarity_mean_log' : 'rarity_mean_sqrt'; }
function sumKey() { return METRIC === 'idf' ? 'rarity_sum_idf' : METRIC === 'log' ? 'rarity_sum_log' : 'rarity_sum_sqrt'; }
function meanOf(d) { return d[meanKey()] ?? d.rarity_mean_sqrt ?? 0; }
function sumOf(d) { return d[sumKey()] ?? d.rarity_sum_sqrt ?? 0; }
function countryMeanOf(cs) { return METRIC === 'idf' ? cs.mean_rarity_idf : METRIC === 'log' ? cs.mean_rarity_log : cs.mean_rarity_sqrt; }
function countryMedianOf(cs) { return METRIC === 'idf' ? cs.median_rarity_idf : METRIC === 'log' ? cs.median_rarity_log : cs.median_rarity_sqrt; }
function metricLabel() { return METRIC === 'idf' ? 'Norm-IDF' : METRIC === 'log' ? 'Log' : 'Sqrt'; }

function lwRatioOf(d) { return (d.median_street_m > 0 && d.mean_width_m > 0) ? (d.median_street_m / d.mean_width_m) : null; }
function footprintOf(d) { return (d.median_street_m > 0 && d.mean_width_m > 0) ? (d.median_street_m * d.mean_width_m) : null; }
function countryLwRatioOf(c) { return (c.median_street_m > 0 && c.median_mean_width_m > 0) ? (c.median_street_m / c.median_mean_width_m) : null; }
function countryFootprintOf(c) { return (c.median_street_m > 0 && c.median_mean_width_m > 0) ? (c.median_street_m * c.median_mean_width_m) : null; }

function eraOfYear(y) {
  if (y == null || isNaN(y)) return null;
  return HISTORICAL_ERAS.find(e => e.test(Number(y))) || null;
}

function macroRegionOf(code) {
  return MACRO_REGIONS.find(m => m.codes.includes(code)) || null;
}

function gradColor(t) {
  const cl = Math.max(0, Math.min(1, t));
  const stops = [[0, [239, 68, 68]], [0.38, [245, 158, 11]], [0.72, [56, 189, 248]], [1, [16, 185, 129]]];
  for (let i = 0; i < stops.length - 1; i++) {
    const [t0, c0] = stops[i], [t1, c1] = stops[i + 1];
    if (cl <= t1) {
      const f = (cl - t0) / (t1 - t0);
      return `rgb(${Math.round(c0[0] + (c1[0] - c0[0]) * f)},${Math.round(c0[1] + (c1[1] - c0[1]) * f)},${Math.round(c0[2] + (c1[2] - c0[2]) * f)})`;
    }
  }
  return '#10b981';
}

function countryBadge(code) {
  const c = COUNTRY_MAP[code];
  if (!c) return `<span class="badge other">${esc(code)}</span>`;
  return `<span class="badge" style="background:${c.color}28;color:${c.color}">${esc(c.name)}</span>`;
}

function settlementGroupMeta(grp) {
  if (grp === 'jewish') return { label: 'Hebrew-script majority (Jewish)', short: 'Jewish (He-script)', cls: 'cyan' };
  if (grp === 'arab') return { label: 'Arabic-script majority (Arab)', short: 'Arab (Ar-script)', cls: 'green' };
  if (grp === 'mixed') return { label: 'Mixed / Disputed', short: 'Mixed / Disputed', cls: 'amber' };
  return null;
}

function destroyChart(key) {
  if (CHARTS[key]) {
    CHARTS[key].destroy();
    delete CHARTS[key];
  }
}

function percentileRank(val, sortedArr) {
  if (val == null || isNaN(val) || !sortedArr || !sortedArr.length) return null;
  let lo = 0, hi = sortedArr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sortedArr[mid] <= val) lo = mid + 1;
    else hi = mid;
  }
  return Math.round((lo / sortedArr.length) * 100);
}

/* ==================== DATA ACCESS & DYNAMIC FILTERING ==================== */
async function ensureCountryLoaded(code) {
  if (CITY_CACHE[code]) return CITY_CACHE[code];
  const r = await fetch(`data/countries/${code}.json?t=${Date.now()}`);
  if (!r.ok) throw new Error(`Failed loading ${code}`);
  CITY_CACHE[code] = await r.json();
  return CITY_CACHE[code];
}
async function ensureAllCountriesLoaded() {
  await Promise.all(SUMMARY.countries.map(c => ensureCountryLoaded(c.code)));
}
async function ensureSearchLoaded(code) {
  if (SEARCH_CACHE[code]) return SEARCH_CACHE[code];
  const r = await fetch(`data/search/${code}.json?t=${Date.now()}`);
  if (!r.ok) throw new Error(`Failed loading search index for ${code}`);
  SEARCH_CACHE[code] = await r.json();
  return SEARCH_CACHE[code];
}

function nonBenchmarkCountries() {
  return (SUMMARY?.countries || []).filter(c => !c.is_benchmark);
}
function filteredCitiesFor(code) {
  const list = CITY_CACHE[code] || [];
  return MIN_STREETS <= 20 ? list : list.filter(d => (d.streets || 0) >= MIN_STREETS);
}
function activeCities() {
  if (ACTIVE_COUNTRY === 'ALL') return nonBenchmarkCountries().flatMap(c => filteredCitiesFor(c.code));
  return filteredCitiesFor(ACTIVE_COUNTRY);
}

function countryStatsFor(cs) {
  if (MIN_STREETS <= 20) return cs;
  const list = filteredCitiesFor(cs.code);
  if (!list.length) return null;
  const sq = list.map(d => d.rarity_mean_sqrt);
  const idf = list.map(d => d.rarity_mean_idf);
  const lg = list.map(d => d.rarity_mean_log);
  const lsq = list.map(d => d.rarity_len_sqrt).filter(v => v != null);
  const built = list.map(d => d.built_area_km2).filter(v => v > 0);
  const muni = list.map(d => d.muni_area_km2).filter(v => v > 0);
  const bshr = list.map(d => d.built_share_pct).filter(v => v != null);
  const dens = list.map(d => d.pop_density).filter(v => v > 0);
  const mdens = list.map(d => d.muni_pop_density).filter(v => v > 0);
  const skm2 = list.map(d => d.street_km_per_km2).filter(v => v > 0);
  const pps = list.map(d => d.pop_per_street).filter(v => v > 0);
  const ppkm = list.map(d => d.pop_per_street_km).filter(v => v > 0);
  const medm = list.map(d => d.median_street_m).filter(v => v > 0);
  const meanm = list.map(d => d.mean_street_m).filter(v => v > 0);
  const gaps = list.map(d => d.cliche_gap).filter(v => v != null);
  const nums = list.map(d => d.numbered_pct || 0);
  const withW = list.filter(d => d.mean_width_m != null);
  const mw = withW.map(d => d.mean_width_m);
  const p25w = withW.map(d => d.p25_width_m).filter(v => v != null);
  const p90w = withW.map(d => d.p90_width_m).filter(v => v != null);
  const widep = withW.map(d => d.wide_road_pct).filter(v => v != null);
  const withF = list.filter(d => d.founded_year != null);
  const yrs = withF.map(d => d.founded_year);
  const widest = withW.length ? withW.reduce((a, b) => b.mean_width_m > a.mean_width_m ? b : a) : null;
  const narrowest = withW.length ? withW.reduce((a, b) => b.mean_width_m < a.mean_width_m ? b : a) : null;
  const mostU = list.reduce((a, b) => b.rarity_mean_sqrt > a.rarity_mean_sqrt ? b : a);
  const mostG = list.reduce((a, b) => b.rarity_mean_sqrt < a.rarity_mean_sqrt ? b : a);
  return {
    ...cs,
    cities_count: list.length,
    mean_rarity_sqrt: avg(sq),
    median_rarity_sqrt: median(sq),
    median_rarity_len_sqrt: lsq.length ? Number(median(lsq).toFixed(1)) : null,
    mean_rarity_idf: avg(idf),
    median_rarity_idf: median(idf),
    mean_rarity_log: avg(lg),
    median_rarity_log: median(lg),
    mean_exclusive_pct: avg(list.map(d => d.exclusive_pct)),
    mean_numbered_pct: Number(avg(nums).toFixed(2)),
    median_built_area_km2: built.length ? Number(median(built).toFixed(1)) : null,
    median_muni_area_km2: muni.length ? Number(median(muni).toFixed(1)) : null,
    median_built_share_pct: bshr.length ? Number(median(bshr).toFixed(1)) : null,
    median_pop_density: dens.length ? median(dens) : null,
    median_muni_pop_density: mdens.length ? median(mdens) : null,
    median_street_km_per_km2: skm2.length ? Number(median(skm2).toFixed(2)) : null,
    median_pop_per_street: pps.length ? median(pps) : null,
    median_pop_per_street_km: ppkm.length ? median(ppkm) : null,
    median_street_m: medm.length ? median(medm) : null,
    mean_street_m: meanm.length ? median(meanm) : null,
    median_cliche_gap: gaps.length ? Number(median(gaps).toFixed(1)) : 0,
    pct_longer_more_generic: gaps.length ? Number((gaps.filter(g => g > 0).length / gaps.length * 100).toFixed(1)) : 0,
    spearman_built_area_rarity: spearmanCorr(list.map(d => d.built_area_km2), sq),
    spearman_muni_area_rarity: spearmanCorr(list.map(d => d.muni_area_km2), sq),
    width_coverage_pct: Number((withW.length / list.length * 100).toFixed(1)),
    median_mean_width_m: mw.length ? Number(median(mw).toFixed(2)) : null,
    mean_width_m: mw.length ? Number(avg(mw).toFixed(2)) : null,
    median_p25_width_m: p25w.length ? Number(median(p25w).toFixed(2)) : null,
    median_p90_width_m: p90w.length ? Number(median(p90w).toFixed(2)) : null,
    median_wide_road_pct: widep.length ? Number(median(widep).toFixed(1)) : null,
    spearman_len_width: withW.length >= 5 ? spearmanCorr(withW.map(d => d.median_street_m), mw) : null,
    spearman_width_rarity: withW.length >= 5 ? spearmanCorr(mw, withW.map(meanOf)) : null,
    widest_city: widest ? { name: widest.name, mean_width_m: widest.mean_width_m, median_street_m: widest.median_street_m } : null,
    narrowest_city: narrowest ? { name: narrowest.name, mean_width_m: narrowest.mean_width_m, median_street_m: narrowest.median_street_m } : null,
    most_unique_city: { name: mostU.name, score_sqrt: mostU.rarity_mean_sqrt, streets: mostU.streets },
    most_generic_city: { name: mostG.name, score_sqrt: mostG.rarity_mean_sqrt, streets: mostG.streets },
    founded_coverage_pct: Number((withF.length / list.length * 100).toFixed(1)),
    median_founded_year: yrs.length ? Math.round(median(yrs)) : null,
    spearman_founded_rarity: withF.length >= 5 ? spearmanCorr(yrs, withF.map(d => d.rarity_mean_sqrt), false) : null,
    scaling: {
      streets_vs_built_area: powerLawFit(list.map(d => d.built_area_km2), list.map(d => d.streets)),
      pop_vs_built_area: powerLawFit(list.map(d => d.built_area_km2), list.map(d => d.population)),
      streets_vs_muni_area: powerLawFit(list.map(d => d.muni_area_km2), list.map(d => d.streets)),
      streets_vs_pop: powerLawFit(list.map(d => d.population), list.map(d => d.streets)),
      street_km_vs_built_area: powerLawFit(list.map(d => d.built_area_km2), list.map(d => d.total_street_km))
    }
  };
}
function activeCountrySummaries() {
  return SUMMARY.countries.map(countryStatsFor).filter(Boolean);
}

/* ==================== CHART.JS SHARED PLUGINS ==================== */
const COUNTRY_LABEL_PLUGIN = {
  id: 'countryLabels',
  afterDatasetsDraw(chart) {
    const { ctx, scales: { x, y } } = chart;
    if (!x || !y) return;
    const med = chart.config.options._quadMedians;
    const diag = chart.config.options._diagLine;
    ctx.save();
    if (diag) {
      const lo = Math.max(x.min, y.min), hi = Math.min(x.max, y.max);
      if (hi > lo) {
        ctx.strokeStyle = 'rgba(148,163,184,0.35)';
        ctx.lineWidth = 1.2;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(x.getPixelForValue(lo), y.getPixelForValue(lo));
        ctx.lineTo(x.getPixelForValue(hi), y.getPixelForValue(hi));
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    if (med && isFinite(med.mx) && isFinite(med.my)) {
      const px = x.getPixelForValue(med.mx), py = y.getPixelForValue(med.my);
      ctx.strokeStyle = 'rgba(148,163,184,0.32)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(px, y.top); ctx.lineTo(px, y.bottom);
      ctx.moveTo(x.left, py); ctx.lineTo(x.right, py);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(143,161,188,0.72)';
      ctx.font = '600 10px system-ui,sans-serif';
      const ql = med.labels || ['Short & Wide', 'Long & Wide', 'Short & Narrow', 'Long & Narrow'];
      ctx.textAlign = 'left';
      ctx.fillText(ql[0], x.left + 6, y.top + 14);
      ctx.fillText(ql[2], x.left + 6, y.bottom - 8);
      ctx.textAlign = 'right';
      ctx.fillText(ql[1], x.right - 6, y.top + 14);
      ctx.fillText(ql[3], x.right - 6, y.bottom - 8);
    }
    ctx.font = '600 10px system-ui,sans-serif';
    ctx.fillStyle = '#cbd5e1';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const ds = chart.data.datasets[0];
    const meta = chart.getDatasetMeta(0);
    if (ds && meta && meta.data) {
      meta.data.forEach((pt, i) => {
        const raw = ds.data[i];
        if (raw && raw.code) ctx.fillText(raw.code, pt.x + 6, pt.y);
      });
    }
    ctx.restore();
  }
};

/* ==================== CITY MODAL & COMPARATOR HELPERS ==================== */
function rankInCountry(city) {
  const list = filteredCitiesFor(city.country);
  const sorted = [...list].sort((a, b) => meanOf(b) - meanOf(a));
  const idx = sorted.findIndex(x => x.id === city.id);
  if (idx >= 0) return { rank: idx + 1, total: list.length };
  const full = CITY_CACHE[city.country] || [];
  const fSorted = [...full].sort((a, b) => meanOf(b) - meanOf(a));
  return { rank: fSorted.findIndex(x => x.id === city.id) + 1, total: full.length };
}

function streetChipsHtml(d) {
  const uniq = (d.sample_unique && d.sample_unique.length)
    ? d.sample_unique.map(s => `<span class="chip uniq">${esc(s)}</span>`).join('')
    : '<span class="muted">No exclusive streets sampled</span>';
  const common = (d.sample_common && d.sample_common.length)
    ? d.sample_common.map(s => `<button type="button" class="chip common btn-chip" data-query-street="${esc(s.key || s.name)}" data-query-cc="${esc(d.country)}" title="Click to search and highlight this street on the Atlas">${esc(s.name)} · ${fmt(s.n)} cities</button>`).join('')
    : '<span class="muted">No shared streets sampled</span>';
  return { uniq, common };
}

function wireStreetChipClicks(container) {
  container.querySelectorAll('[data-query-street]').forEach(btn => {
    btn.onclick = async () => {
      closeCityModal();
      if (typeof runStreetSearchAndHighlight === 'function') {
        await runStreetSearchAndHighlight(btn.dataset.queryCc, btn.dataset.queryStreet, true);
      }
    };
  });
}

function isInCompare(cityId) {
  return COMPARE_CITIES.some(c => c.id === cityId);
}

function addToCompare(city, jumpToTab = false) {
  if (!city) return;
  if (!isInCompare(city.id)) {
    if (COMPARE_CITIES.length >= 4) COMPARE_CITIES.shift();
    COMPARE_CITIES.push(city);
  }
  TAB_DIRTY.cities = true;
  if (jumpToTab) {
    switchTab('cities');
    document.getElementById('cities-sec-compare')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } else if (ACTIVE_TAB === 'cities' && TAB_RENDERERS.cities?.renderComparator) {
    TAB_RENDERERS.cities.renderComparator();
  }
}

function removeFromCompare(cityId) {
  COMPARE_CITIES = COMPARE_CITIES.filter(c => c.id !== cityId);
  TAB_DIRTY.cities = true;
  if (ACTIVE_TAB === 'cities' && TAB_RENDERERS.cities?.renderComparator) {
    TAB_RENDERERS.cities.renderComparator();
  }
}

function updateModalCompareBtn() {
  const btn = document.getElementById('modal-compare');
  if (!btn || !MODAL_CITY) return;
  const inCmp = isInCompare(MODAL_CITY.id);
  btn.textContent = inCmp ? 'In Compare ✓' : '+ Compare';
  btn.classList.toggle('active-btn', inCmp);
}

function openCityModal(d) {
  MODAL_CITY = d;
  const rk = rankInCountry(d);
  document.getElementById('modal-title').textContent = d.name + (d.local_name && d.local_name !== d.name ? ` (${d.local_name})` : '');
  const mr = macroRegionOf(d.country);
  const sg = d.settlement_group ? settlementGroupMeta(d.settlement_group) : null;
  document.getElementById('modal-badges').innerHTML = `
    ${countryBadge(d.country)}
    ${sg ? `<span class="badge ${sg.cls}" title="Source: ${esc(d.settlement_group_source || '')}">${esc(sg.label)}${d.he_script_pct != null ? ` · He ${d.he_script_pct}% / Ar ${d.ar_script_pct}%` : ''}</span>` : ''}
    ${mr ? `<span class="badge other">${esc(mr.name)}</span>` : ''}
    ${d.region ? `<span class="badge other">${esc(d.region)}</span>` : ''}
    <span class="badge other">Rank #${rk.rank} of ${fmt(rk.total)} in ${esc(COUNTRY_MAP[d.country]?.name || d.country)}</span>`;
  updateModalCompareBtn();

  const { uniq, common } = streetChipsHtml(d);
  const gapStr = d.cliche_gap != null ? `${d.cliche_gap >= 0 ? '+' : ''}${d.cliche_gap.toFixed(1)}%` : '—';
  const ratio = lwRatioOf(d);
  const body = document.getElementById('modal-body');
  body.innerHTML = `
    <div class="modal-stats">
      <div class="modal-stat"><div class="v">${meanOf(d).toFixed(1)}%</div><div class="k">Mean Rarity (${metricLabel()})</div></div>
      <div class="modal-stat"><div class="v">${fmt(d.pure_exclusive)} (${d.exclusive_pct.toFixed(1)}%)</div><div class="k">Pure Exclusive</div></div>
      <div class="modal-stat"><div class="v">${fmt(d.streets)}</div><div class="k">Named Streets${d.numbered_pct > 0 ? ' (' + d.numbered_pct.toFixed(1) + '% num)' : ''}</div></div>
      <div class="modal-stat"><div class="v">${fmt(d.population)}</div><div class="k">Population</div></div>
      <div class="modal-stat"><div class="v">${d.built_area_km2 != null ? fmt(d.built_area_km2) + ' km²' : '—'}</div><div class="k">Built Area (${d.built_share_pct != null ? d.built_share_pct + '% of ' + fmt(d.muni_area_km2) + ' km²' : '250m grid'})</div></div>
      <div class="modal-stat"><div class="v">${d.pop_density != null ? fmt(Math.round(d.pop_density)) + '/km²' : '—'}</div><div class="k">Built-Up Density (Muni ${d.muni_pop_density != null ? fmt(Math.round(d.muni_pop_density)) : '—'})</div></div>
      <div class="modal-stat"><div class="v">${d.median_street_m != null ? Math.round(d.median_street_m) + ' m' : '—'}</div><div class="k">Med Length (Mean ${d.mean_street_m != null ? Math.round(d.mean_street_m) + 'm' : '—'})</div></div>
      ${d.mean_width_m != null ? `<div class="modal-stat"><div class="v">${d.mean_width_m.toFixed(2)} m</div><div class="k">Mean Width · p25 ${d.p25_width_m?.toFixed(1) ?? '—'}–p90 ${d.p90_width_m?.toFixed(1) ?? '—'}m · ≥14m: ${d.wide_road_pct ?? '—'}%</div></div>` : ''}
      <div class="modal-stat"><div class="v">${ratio != null ? ratio.toFixed(1) + '×' : (d.total_street_km != null ? fmt(d.total_street_km) + ' km' : '—')}</div><div class="k">${ratio != null ? `L/W Ratio · ${fmt(d.total_street_km)} km net` : 'Total Street Network'}</div></div>
      <div class="modal-stat"><div class="v">${d.street_km_per_km2 != null ? d.street_km_per_km2.toFixed(2) + ' km/km²' : '—'}</div><div class="k">Network Density · ${d.pop_per_street != null ? Math.round(d.pop_per_street) + ' pop/st' : '—'}</div></div>
      <div class="modal-stat"><div class="v">${d.rarity_len_sqrt != null ? d.rarity_len_sqrt.toFixed(1) + '%' : '—'} (${gapStr})</div><div class="k">Length-Wtd Rarity (Boulevard Gap)</div></div>
      ${d.il_overlap_pct != null ? `<div class="modal-stat"><div class="v">${d.il_overlap_pct.toFixed(1)}%</div><div class="k">IL Shared-Street Overlap · IL-Pool Rarity ${d.il_pool_rarity_sqrt != null ? d.il_pool_rarity_sqrt.toFixed(1) + '%' : '—'}</div></div>` : ''}
      ${d.within_group_rarity_sqrt != null ? `<div class="modal-stat"><div class="v">${d.within_group_rarity_sqrt.toFixed(1)}%</div><div class="k">Within-Group Rarity (${esc(sg?.short || d.settlement_group)} · ${d.within_group_exclusive_pct?.toFixed(1) ?? '—'}% excl)</div></div>` : ''}
      ${d.founded_year != null ? `<div class="modal-stat"><div class="v">${esc(fmtYear(d.founded_year))}</div><div class="k">${d.founded_type === 'earliest_record' ? 'Earliest Record (Wikidata)' : 'Founded (Wikidata)'}</div></div>` : ''}
    </div>
    <div class="modal-block">
      <h4>Sample Unique Streets (only in ${esc(d.name)})</h4>
      <div>${uniq}</div>
    </div>
    <div class="modal-block">
      <h4>Most Shared Streets in ${esc(d.name)} <span class="muted">(click any to search &amp; highlight on Atlas)</span></h4>
      <div>${common}</div>
    </div>`;
  wireStreetChipClicks(body);
  document.getElementById('city-modal').classList.add('open');
}

function closeCityModal() {
  document.getElementById('city-modal').classList.remove('open');
}

/* ==================== TAB ROUTER & GLOBAL CONTROLS ==================== */
function renderSubnav(tabId) {
  const nav = document.getElementById('sub-nav');
  const scope = document.getElementById('sub-scope');
  const tab = TABS.find(t => t.id === tabId);
  if (nav && tab) {
    nav.innerHTML = tab.subnav.map(s => `<a href="${esc(s.href)}">${esc(s.label)}</a>`).join('');
  }
  if (scope) {
    const cname = ACTIVE_COUNTRY === 'ALL' ? `All ${SUMMARY?.total_countries || SUMMARY?.countries?.length || ''} Countries` : (COUNTRY_MAP[ACTIVE_COUNTRY]?.name || ACTIVE_COUNTRY);
    scope.innerHTML = `<span>Scope: <strong>${esc(cname)}</strong> · ≥${fmt(MIN_STREETS)} sts · ${esc(metricLabel())}</span>`;
  }
}

function renderActiveTab() {
  const renderer = TAB_RENDERERS[ACTIVE_TAB];
  if (!renderer) return;
  if (!TAB_MOUNTED[ACTIVE_TAB] && renderer.mount) {
    renderer.mount();
    TAB_MOUNTED[ACTIVE_TAB] = true;
  }
  if (renderer.render) renderer.render();
  TAB_DIRTY[ACTIVE_TAB] = false;
  renderSubnav(ACTIVE_TAB);
}

function switchTab(tabId, opts = {}) {
  const { updateHash = true, scrollTop = false } = opts;
  if (!TABS.some(t => t.id === tabId)) tabId = 'overview';
  ACTIVE_TAB = tabId;

  document.querySelectorAll('#view-tabs button[data-tab]').forEach(b => {
    const on = b.dataset.tab === tabId;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  for (const t of TABS) {
    document.getElementById(`tab-${t.id}-panel`)?.classList.toggle('hidden', t.id !== tabId);
  }
  renderSubnav(tabId);

  if (updateHash) {
    const want = `#${tabId}`;
    if (window.location.hash !== want) history.replaceState(null, '', want);
  }
  if (TAB_DIRTY[tabId] || !TAB_MOUNTED[tabId]) {
    renderActiveTab();
  }
  if (scrollTop) window.scrollTo({ top: 0, behavior: 'smooth' });
  if (tabId === 'atlas' && TAB_RENDERERS.atlas?.onShow) {
    setTimeout(() => TAB_RENDERERS.atlas.onShow(), 60);
  }
}

function openAtlasWithLayer(layerKey) {
  if (TAB_RENDERERS.atlas?.setLayer) TAB_RENDERERS.atlas.setLayer(layerKey);
  switchTab('atlas', { updateHash: true, scrollTop: true });
}

function markAllTabsDirty() {
  for (const t of TABS) TAB_DIRTY[t.id] = true;
}

async function selectGlobalCountry(code) {
  ACTIVE_COUNTRY = code;
  const gc = document.getElementById('global-country');
  if (gc) gc.value = code;
  if (code !== 'ALL') await ensureCountryLoaded(code);
  markAllTabsDirty();
  if (TAB_RENDERERS.atlas?.onCountryChange) TAB_RENDERERS.atlas.onCountryChange(code);
  renderActiveTab();
}

function setMinStreets(val) {
  const n = Math.max(20, Number(val) || 20);
  MIN_STREETS = n;
  const gs = document.getElementById('global-min-streets');
  if (gs) {
    const customOpt = gs.querySelector('option[data-custom]');
    if (customOpt) customOpt.remove();
    const hasOpt = [...gs.options].some(o => Number(o.value) === n);
    if (!hasOpt) {
      const o = document.createElement('option');
      o.value = String(n); o.textContent = `Min: ${fmt(n)}+ sts`; o.dataset.custom = '1';
      gs.appendChild(o);
    }
    gs.value = String(n);
  }
  const sl = document.getElementById('atlas-min-streets');
  if (sl) sl.value = String(Math.min(1000, n));
  markAllTabsDirty();
  renderActiveTab();
}

function setMetric(m) {
  METRIC = m;
  document.querySelectorAll('#metric-toggle button').forEach(b => b.classList.toggle('active', b.dataset.metric === m));
  markAllTabsDirty();
  renderActiveTab();
}
