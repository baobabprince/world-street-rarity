/** Compare-list state: up to 4 city ids ("CC/slug") in localStorage.
 *  Every mutation broadcasts a `wsr-compare-changed` CustomEvent (detail:
 *  the new list) so the tray and any "＋ Compare" buttons stay in sync
 *  within the tab; cross-tab sync comes from the `storage` event. */

export const MAX_COMPARE = 4;
export const COMPARE_STORAGE_KEY = 'wsr-compare';
export const COMPARE_EVENT = 'wsr-compare-changed';

export type CompareResult =
  | { ok: true; list: string[] }
  | { ok: false; reason: 'full' | 'duplicate' | 'invalid'; list: string[] };

/** Normalize "it/roma " → "IT/roma"; null when not a CC/slug id. */
export function normalizeCompareId(id: string): string | null {
  const m = /^\s*([A-Za-z]{2})\/(\S+)\s*$/.exec(id ?? '');
  return m ? `${m[1].toUpperCase()}/${m[2]}` : null;
}

function sanitize(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const v of raw) {
    const id = typeof v === 'string' ? normalizeCompareId(v) : null;
    if (id && !out.includes(id)) out.push(id);
    if (out.length >= MAX_COMPARE) break;
  }
  return out;
}

export function getCompare(): string[] {
  try {
    const raw = localStorage.getItem(COMPARE_STORAGE_KEY);
    return raw ? sanitize(JSON.parse(raw)) : [];
  } catch {
    return []; // no storage (SSR/tests) or corrupt JSON
  }
}

function write(list: string[]): string[] {
  try {
    localStorage.setItem(COMPARE_STORAGE_KEY, JSON.stringify(list));
  } catch { /* storage full/blocked — event still fires for this tab */ }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<string[]>(COMPARE_EVENT, { detail: [...list] }));
  }
  return list;
}

export function isInCompare(id: string): boolean {
  const norm = normalizeCompareId(id);
  return norm != null && getCompare().includes(norm);
}

/** Add a city. A 5th city is refused ({ok:false, reason:'full'}) rather
 *  than silently evicting the oldest — the tray tells the user why. */
export function addToCompare(id: string): CompareResult {
  const norm = normalizeCompareId(id);
  const list = getCompare();
  if (!norm) return { ok: false, reason: 'invalid', list };
  if (list.includes(norm)) return { ok: false, reason: 'duplicate', list };
  if (list.length >= MAX_COMPARE) return { ok: false, reason: 'full', list };
  return { ok: true, list: write([...list, norm]) };
}

export function removeFromCompare(id: string): string[] {
  const norm = normalizeCompareId(id);
  const list = getCompare();
  if (!norm || !list.includes(norm)) return list;
  return write(list.filter((x) => x !== norm));
}

export function clearCompare(): string[] {
  return getCompare().length ? write([]) : [];
}

export type ToggleResult = CompareResult & { added: boolean };

export function toggleCompare(id: string): ToggleResult {
  if (isInCompare(id)) return { ok: true, added: false, list: removeFromCompare(id) };
  const res = addToCompare(id);
  return { ...res, added: res.ok };
}

/** Subscribe to list changes (this tab via CustomEvent, other tabs via
 *  storage). Returns an unsubscribe function. */
export function subscribeCompare(cb: (list: string[]) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const onEvent = (e: Event) => {
    const detail = (e as CustomEvent).detail;
    cb(Array.isArray(detail) ? sanitize(detail) : getCompare());
  };
  const onStorage = (e: StorageEvent) => {
    if (e.key === COMPARE_STORAGE_KEY || e.key === null) cb(getCompare());
  };
  window.addEventListener(COMPARE_EVENT, onEvent);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(COMPARE_EVENT, onEvent);
    window.removeEventListener('storage', onStorage);
  };
}

/** '#/compare?cities=IT/roma,FR/paris' — '#/compare' when empty. */
export function compareHref(list: readonly string[] = getCompare()): string {
  const ids = sanitize([...list]);
  if (!ids.length) return '#/compare';
  const cities = ids
    .map((id) => id.split('/').map(encodeURIComponent).join('/'))
    .join(',');
  return `#/compare?cities=${cities}`;
}

/** "IT/san-gimignano" → "San Gimignano · IT" (tray chip label). */
export function prettifyCityId(id: string): string {
  const norm = normalizeCompareId(id);
  if (!norm) return id;
  const [cc, slug] = norm.split('/');
  const name = slug
    .replace(/-\d+$/, '') // dedupe suffix from slug generation
    .split('-')
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w))
    .join(' ');
  return `${name} · ${cc}`;
}
