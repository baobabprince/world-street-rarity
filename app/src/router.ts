/** Hash router — GitHub Pages has no server rewrites, so routes live in the hash.
 *  Every view state is shareable: #/lab?x=built_area&y=rarity&min=500
 */
export interface Route {
  name: string;
  params: Record<string, string>;
  query: string; // raw query string without '?'
  path: string;
}

const PATTERNS: { name: string; re: RegExp; keys: string[] }[] = [
  { name: 'home', re: /^\/?$/, keys: [] },
  { name: 'atlas', re: /^\/atlas$/, keys: [] },
  { name: 'names', re: /^\/names$/, keys: [] },
  { name: 'cities', re: /^\/cities$/, keys: [] },
  { name: 'lab', re: /^\/lab$/, keys: [] },
  { name: 'stories', re: /^\/stories$/, keys: [] },
  { name: 'story', re: /^\/stories\/([a-z0-9-]+)$/, keys: ['slug'] },
  { name: 'method', re: /^\/method$/, keys: [] },
  { name: 'city', re: /^\/city\/([A-Za-z]{2})\/([^/]+)$/, keys: ['cc', 'slug'] },
  { name: 'country', re: /^\/country\/([A-Za-z]{2})$/, keys: ['cc'] },
  { name: 'state', re: /^\/state\/([A-Za-z]{2})$/, keys: ['cc'] },
  { name: 'name', re: /^\/name\/(.+)$/, keys: ['key'] },
  { name: 'concept', re: /^\/concept\/([^/]+)$/, keys: ['id'] },
  { name: 'compare', re: /^\/compare$/, keys: [] },
];

/** Old-site tab/section hashes (#atlas, #names-sec-cliches, …) mapped to
 *  their nearest new route, so pre-cutover deep links keep working. */
export const LEGACY_HASHES: Record<string, string> = {
  overview: '/', atlas: '/atlas', names: '/names', dimensions: '/lab',
  urban: '/stories/urban-geometry', history: '/stories/age-of-cities',
  anomalies: '/stories/prestige-gender', cities: '/lab',
};
export function legacyRedirect(hash: string): string | null {
  const raw = hash.replace(/^#/, '').toLowerCase();
  if (raw.startsWith('/')) return null; // new-style route
  const tab = raw.split('-sec-')[0].replace(/^sec-/, '');
  const bySection: Record<string, string> = {
    map: '/atlas', search: '/names', rank: '/names', urban: '/stories/urban-geometry',
  };
  return LEGACY_HASHES[tab] ?? bySection[tab] ?? null;
}

export function parseRoute(hash: string): Route {
  const legacy = legacyRedirect(hash);
  if (legacy) return parseRoute(`#${legacy}`);
  const raw = hash.replace(/^#/, '') || '/';
  const [pathPart, query = ''] = raw.split('?');
  const path = decodeURI(pathPart);
  for (const p of PATTERNS) {
    const m = path.match(p.re);
    if (m) {
      const params: Record<string, string> = {};
      p.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
      if (params.cc) params.cc = params.cc.toUpperCase();
      return { name: p.name, params, query, path };
    }
  }
  return { name: 'notfound', params: {}, query, path };
}

export function href(path: string, query = ''): string {
  return `#${path}${query}`;
}

export function navigate(path: string, query = ''): void {
  location.hash = href(path, query).slice(1);
}
