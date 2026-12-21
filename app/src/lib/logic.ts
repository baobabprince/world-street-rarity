/** Pure helpers shared by search, profiles, lab and compare.
 *  No DOM, no fetch — everything here is unit-tested in logic.test.ts. */

/* ------------------------------------------------------------------ fold */

/** Letters NFKD does not decompose into ASCII. */
const SPECIAL: Record<string, string> = {
  ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', đ: 'd', ð: 'd', þ: 'th', ł: 'l',
  ı: 'i', ŋ: 'n', ħ: 'h', ŧ: 't', ƒ: 'f', ə: 'e', ɍ: 'r', ꭰ: 'd',
  // Arabic letter variants people type interchangeably
  ة: 'ه', ى: 'ي', إ: 'ا', أ: 'ا', آ: 'ا', ؤ: 'و', ئ: 'ي',
};

/** Greek → Latin (search transliteration, not scholarly). */
const GREEK: Record<string, string> = {
  α: 'a', β: 'v', γ: 'g', δ: 'd', ε: 'e', ζ: 'z', η: 'i', θ: 'th',
  ι: 'i', κ: 'k', λ: 'l', μ: 'm', ν: 'n', ξ: 'x', ο: 'o', π: 'p',
  ρ: 'r', σ: 's', ς: 's', τ: 't', υ: 'y', φ: 'f', χ: 'ch', ψ: 'ps', ω: 'o',
  // precomposed tonos/dialytika forms (NFKD runs after transliteration)
  ά: 'a', έ: 'e', ή: 'i', ί: 'i', ό: 'o', ύ: 'y', ώ: 'o',
  ϊ: 'i', ϋ: 'y', ΐ: 'i', ΰ: 'y',
};

/** Cyrillic → Latin (covers Russian, Ukrainian, Belarusian, Serbian, Macedonian, Bulgarian). */
const CYRILLIC: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh',
  з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o',
  п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts',
  ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu',
  я: 'ya', є: 'ye', і: 'i', ї: 'yi', ґ: 'g', ђ: 'dj', ћ: 'c', џ: 'dz',
  љ: 'lj', њ: 'nj', ѕ: 'dz', ќ: 'kj', ѓ: 'gj', ў: 'u',
};

/**
 * Fold a string for search matching: lowercase, strip accents/diacritics
 * (incl. Hebrew niqqud and Arabic vowel marks, which are combining marks),
 * transliterate Greek/Cyrillic to Latin, map special Latin letters, drop
 * apostrophes, and collapse whitespace. Hyphens become spaces so
 * "saint-denis" matches "saint denis".
 *   fold('São Paulo') === 'sao paulo'; fold('Αθήνα') === 'athina';
 *   fold('Москва') === 'moskva'; fold("L'Aquila") === 'laquila'
 */
export function fold(s: string): string {
  let out = '';
  for (const ch of s.toLowerCase()) {
    out += SPECIAL[ch] ?? GREEK[ch] ?? CYRILLIC[ch] ?? ch;
  }
  return out
    .normalize('NFKD')
    .replace(/\p{M}/gu, '') // combining marks: accents, niqqud, tashkeel
    .replace(/ـ/g, '') // Arabic tatweel
    .replace(/['’‘`ʼ]/g, '')
    .replace(/[-–—_/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/* --------------------------------------------------------- percentileLabel */

function ordinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1: return `${n}st`;
    case 2: return `${n}nd`;
    case 3: return `${n}rd`;
    default: return `${n}th`;
  }
}

/**
 * Human label for a 0–100 percentile rank (higher = more extreme).
 * Tails read as "top 4%" / "bottom 12%", the middle as "52nd percentile".
 *   percentileLabel(96) === 'top 4%'
 *   percentileLabel(12) === 'bottom 12%'
 *   percentileLabel(52) === '52nd percentile'
 */
export function percentileLabel(p: number): string {
  if (!Number.isFinite(p)) return '—';
  const v = Math.min(100, Math.max(0, p));
  if (v >= 85) return `top ${Math.max(1, Math.round(100 - v))}%`;
  if (v <= 15) return `bottom ${Math.max(1, Math.round(v))}%`;
  return `${ordinal(Math.round(v))} percentile`;
}

/* -------------------------------------------------------------- haversine */

export interface LatLon { lat?: unknown; lon?: unknown }

function num(v: unknown): number | null {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Great-circle distance in km between two {lat, lon} points (degrees).
 *  Returns NaN when either point lacks usable coordinates. */
export function haversineKm(a: LatLon, b: LatLon): number {
  const lat1 = num(a?.lat), lon1 = num(a?.lon);
  const lat2 = num(b?.lat), lon2 = num(b?.lon);
  if (lat1 == null || lon1 == null || lat2 == null || lon2 == null) return NaN;
  const R = 6371.0088; // mean Earth radius, km
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLon = (lon2 - lon1) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/* ------------------------------------------------------- cities: similar */

/** Structural minimum of a city row (CityRow from data/client satisfies it). */
export interface CityLike {
  cc?: unknown; slug?: unknown; name?: unknown;
  lat?: unknown; lon?: unknown;
  rarity?: unknown; exclusive?: unknown; numbered?: unknown;
  streets?: unknown; median_street_m?: unknown; mean_width?: unknown;
  [key: string]: unknown;
}

function sameCity(a: CityLike, b: CityLike): boolean {
  return a === b || (a.cc != null && a.cc === b.cc && a.slug != null && a.slug === b.slug);
}

/** Feature vector for similarity; log streets because city size spans orders
 *  of magnitude. Nulls stay null and are ignored pairwise. */
function features(c: CityLike): (number | null)[] {
  const streets = num(c.streets);
  return [
    num(c.rarity),
    num(c.exclusive),
    num(c.numbered),
    streets != null && streets > 0 ? Math.log10(streets) : null,
    num(c.median_street_m),
    num(c.mean_width),
  ];
}

/** A city row annotated with its similarity distance (lower = more similar). */
export type SimilarCity<T extends CityLike> = T & { distance: number };

/**
 * Cities most similar to `city` over normalized [rarity, exclusive, numbered,
 * log10 streets, median_street_m, mean_width]. Each dimension is scaled by
 * its standard deviation across `cities`; dimensions missing on either side
 * are ignored (distance is the RMS z-difference over shared dimensions).
 * Pairs sharing fewer than 2 dimensions are excluded. Self is excluded.
 * Returns copies of the rows with a `distance` field (0 = identical on
 * shared dimensions), most similar first.
 */
export function similarCities<T extends CityLike>(city: T, cities: readonly T[], n = 5): SimilarCity<T>[] {
  const target = features(city);
  const all = cities.map(features);
  const dims = target.length;
  const sd: number[] = [];
  for (let d = 0; d < dims; d++) {
    const vals = all.map((f) => f[d]).filter((v): v is number => v != null);
    if (vals.length < 2) { sd.push(0); continue; }
    const mean = vals.reduce((s, v) => s + v, 0) / vals.length;
    sd.push(Math.sqrt(vals.reduce((s, v) => s + (v - mean) ** 2, 0) / vals.length));
  }
  const out: SimilarCity<T>[] = [];
  cities.forEach((c, i) => {
    if (sameCity(city, c)) return;
    let sumSq = 0, shared = 0;
    for (let d = 0; d < dims; d++) {
      const a = target[d], b = all[i][d];
      if (a == null || b == null) continue;
      // Zero-variance dimension: identical values contribute 0; a target
      // outside the population falls back to a relative-difference scale.
      const scale = sd[d] > 0 ? sd[d] : Math.max(1, Math.abs(a), Math.abs(b));
      sumSq += ((a - b) / scale) ** 2;
      shared++;
    }
    if (shared >= 2) out.push({ ...c, distance: Math.sqrt(sumSq / shared) });
  });
  return out.sort((a, b) => a.distance - b.distance).slice(0, Math.max(0, n));
}

export interface NeighborCity<T extends CityLike> { city: T; km: number }

/** Nearest cities by great-circle distance; self and coord-less rows excluded. */
export function neighbors<T extends CityLike>(city: T, cities: readonly T[], n = 5): NeighborCity<T>[] {
  const out: NeighborCity<T>[] = [];
  for (const c of cities) {
    if (sameCity(city, c)) continue;
    const km = haversineKm(city, c);
    if (Number.isFinite(km)) out.push({ city: c, km });
  }
  return out.sort((a, b) => a.km - b.km).slice(0, Math.max(0, n));
}

/* -------------------------------------------------------------- histogram */

export interface HistogramBin { lo: number; hi: number; count: number }

/**
 * Equal-width histogram over the finite values (null/NaN ignored). Bins are
 * [lo, hi) except the last, which also includes the top edge. Pass
 * domainLo/domainHi for a fixed domain (e.g. histogram(rarities, 20, 0, 100));
 * values outside it clamp into the edge bins. Without a domain the data
 * range is used; empty input → [], a single distinct value → one bin.
 * `bins` is clamped to ≥ 1.
 */
export function histogram(
  values: readonly (number | null | undefined)[],
  bins = 10,
  domainLo?: number,
  domainHi?: number,
): HistogramBin[] {
  const vals = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  const count = Math.max(1, Math.floor(bins) || 1);
  const hasDomain = domainLo != null && domainHi != null && domainHi > domainLo;
  if (!vals.length && !hasDomain) return [];
  const min = hasDomain ? domainLo : Math.min(...vals);
  const max = hasDomain ? domainHi : Math.max(...vals);
  if (min === max) return [{ lo: min, hi: max, count: vals.length }];
  const width = (max - min) / count;
  const out: HistogramBin[] = Array.from({ length: count }, (_, i) => ({
    lo: min + i * width,
    hi: i === count - 1 ? max : min + (i + 1) * width,
    count: 0,
  }));
  for (const v of vals) {
    const i = Math.floor((v - min) / width);
    out[Math.min(count - 1, Math.max(0, i))].count++;
  }
  return out;
}

/* ----------------------------------------------------------- search score */

/**
 * Match quality of `query` against `text`, both folded first.
 * 100 exact · 80 prefix · 60 word-prefix · 40 substring · 0 no match.
 * Exact/prefix therefore always outrank substring hits.
 */
export function matchScore(query: string, text: string): number {
  return matchScoreFolded(fold(query), fold(text));
}

/** matchScore for already-folded inputs — for scanning a prepared index
 *  (fold each candidate once at load, not on every keystroke). */
export function matchScoreFolded(fq: string, ft: string): number {
  if (!fq || !ft) return 0;
  if (ft === fq) return 100;
  if (ft.startsWith(fq)) return 80;
  if (ft.split(' ').some((w) => w.startsWith(fq))) return 60;
  if (ft.includes(fq)) return 40;
  return 0;
}

export interface RankedHit<T> { item: T; score: number }

/**
 * Filter + rank search candidates: matchScore(query, getText(item)) first,
 * then log-scaled weight (population, city count, …) as tiebreaker, so a
 * prefix match on a small place still beats a substring match on a huge one,
 * while equally-good matches order by importance.
 */
export function rankSearchHits<T>(
  query: string,
  items: readonly T[],
  getText: (item: T) => string | readonly string[],
  getWeight: (item: T) => number = () => 0,
): RankedHit<T>[] {
  const out: (RankedHit<T> & { w: number })[] = [];
  for (const item of items) {
    const texts = getText(item);
    const score = typeof texts === 'string'
      ? matchScore(query, texts)
      : Math.max(0, ...texts.map((t) => matchScore(query, t)));
    if (score > 0) out.push({ item, score, w: Math.log10(1 + Math.max(0, getWeight(item) || 0)) });
  }
  return out
    .sort((a, b) => b.score - a.score || b.w - a.w)
    .map(({ item, score }) => ({ item, score }));
}

/* ------------------------------------------------------------------- csv */

function csvCell(v: unknown): string {
  let s: string;
  if (v == null) s = '';
  else if (Array.isArray(v)) s = v.map((x) => (x == null ? '' : String(x))).join(' | ');
  else if (v instanceof Date) s = v.toISOString();
  else s = String(v);
  return /[",\r\n]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * RFC 4180 CSV: header from the union of row keys (first-seen order),
 * CRLF line endings, fields quoted when they contain a comma, quote,
 * newline, or leading/trailing space. null/undefined → empty, arrays join
 * with " | ". Empty input → ''.
 */
export function toCsv(rows: readonly Record<string, unknown>[]): string {
  if (!rows.length) return '';
  const keys: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    for (const k of Object.keys(row)) {
      if (!seen.has(k)) { seen.add(k); keys.push(k); }
    }
  }
  const lines = [keys.map(csvCell).join(',')];
  for (const row of rows) lines.push(keys.map((k) => csvCell(row[k])).join(','));
  return lines.join('\r\n');
}
