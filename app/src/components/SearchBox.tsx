import { useEffect, useId, useRef, useState } from 'preact/hooks';
import {
  loadCitiesLite, loadConcepts, loadNameShard, loadSummary, loadUsStates,
  type CityRow, type NameRow, type SlimCountry, type UsState,
} from '../data/client';
import { splitUsStates } from '../lib/usStates';
import { navigate } from '../router';
import { fold, matchScoreFolded } from '../lib/logic';

type HitKind = 'city' | 'country' | 'state' | 'name' | 'concept';
interface Hit { kind: HitKind; label: string; meta: string; path: string }

const GROUP_LABEL: Record<HitKind, string> = {
  city: 'Cities', country: 'Countries', state: 'US states',
  name: 'Street names', concept: 'Concepts',
};
const KIND_LABEL: Record<HitKind, string> = {
  city: 'City', country: 'Country', state: 'US state',
  name: 'Street name', concept: 'Concept',
};
const SUGGESTIONS = ['Freedom', 'Libertad', 'Bangkok', 'Italy', 'Herzl'];

/* ------------------------------------------------------------- recents */

const RECENTS_KEY = 'wsr-recents';
const MAX_RECENTS = 6;

function loadRecents(): Hit[] {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENTS_KEY) ?? '[]');
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((h): h is Hit => h && typeof h.label === 'string' && typeof h.path === 'string'
        && h.path.startsWith('/') && h.kind in GROUP_LABEL)
      .slice(0, MAX_RECENTS);
  } catch {
    return [];
  }
}

function saveRecent(hit: Hit): Hit[] {
  const next = [hit, ...loadRecents().filter((h) => h.path !== hit.path)].slice(0, MAX_RECENTS);
  try { localStorage.setItem(RECENTS_KEY, JSON.stringify(next)); } catch { /* blocked storage */ }
  return next;
}

/* -------------------------------------------------------------- indexes */

/** Minimal local shape of a concept (data/client ConceptsPayload). */
interface ConceptLike {
  id: string; label: string; n_countries: number; total_cities: number;
  variants: [string, string, string, number][];
}

interface PreparedCity { row: CityRow; texts: string[]; pop: number }
interface PreparedConcept { concept: ConceptLike; texts: string[] }
interface Indexes {
  cities: PreparedCity[];
  countries: { country: SlimCountry; texts: string[] }[];
  states: { state: UsState; texts: string[] }[];
  concepts: PreparedConcept[];
}

/** Shared across SearchBox instances (header + hero); built on first focus. */
let indexesPromise: Promise<Indexes> | null = null;
function ensureIndexes(): Promise<Indexes> {
  if (!indexesPromise) {
    indexesPromise = (async () => {
      const [cities, summary, conceptsPayload, usStates] = await Promise.all([
        loadCitiesLite().catch(() => [] as CityRow[]),
        loadSummary().catch(() => null),
        loadConcepts().catch(() => null),
        // Lazy state index; only surfaced when the split toggle is on.
        loadUsStates().catch(() => null),
      ]);
      const concepts = ((conceptsPayload as { concepts?: ConceptLike[] } | null)?.concepts ?? [])
        .map((concept) => ({
          concept,
          // Label, id, and every language variant — "freedom" and "libertad"
          // both find the Freedom concept.
          texts: [concept.label, concept.id,
            ...concept.variants.flatMap((v) => [v[1], v[2]])].map(fold),
        }));
      return {
        cities: cities.map((row) => ({
          row,
          texts: [String(row.name ?? ''), row.local ? String(row.local) : ''].map(fold),
          pop: Number(row.pop ?? 0) || 0,
        })),
        countries: (summary?.countries ?? []).map((country) => ({
          country,
          texts: [fold(country.name), country.code.toLowerCase()],
        })),
        states: (usStates?.states ?? []).map((state) => ({
          state,
          texts: [fold(state.name), state.code.toLowerCase(),
            fold(`${state.name} united states`)],
        })),
        concepts,
      };
    })();
  }
  return indexesPromise;
}

const bestScore = (fq: string, texts: string[]) =>
  Math.max(0, ...texts.map((t) => matchScoreFolded(fq, t)));

/* ------------------------------------------------------------ component */

/** Global search over cities, countries, street names and cross-language
 *  concepts. Indexes load lazily on first focus — never on first paint. */
export function SearchBox({ large = false, autoFocus = false }: { large?: boolean; autoFocus?: boolean }) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Hit[]>([]);
  const [recents, setRecents] = useState<Hit[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [sel, setSel] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  const seq = useRef(0);
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);
  const listId = `search-${useId().replace(/:/g, '')}`;

  const searching = q.trim().length >= 2;
  const items = searching ? hits : recents;
  const panelVisible = open;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => () => { if (debounce.current) clearTimeout(debounce.current); }, []);

  useEffect(() => {
    if (open && sel >= 0) {
      document.getElementById(`${listId}-opt-${sel}`)?.scrollIntoView({ block: 'nearest' });
    }
  }, [sel, open, listId]);

  async function search(raw: string) {
    const mySeq = ++seq.current;
    const query = raw.trim();
    if (query.length < 2) { setHits([]); setLoading(false); return; }
    setLoading(true);
    const fq = fold(query);
    const idx = await ensureIndexes();

    const cityHits = idx.cities
      .map((c) => ({ c, score: bestScore(fq, c.texts) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || b.c.pop - a.c.pop)
      .slice(0, 5)
      .map(({ c }): Hit => ({
        kind: 'city', label: String(c.row.name),
        meta: `${c.row.cc} · rarity ${c.row.rarity}`,
        path: `/city/${c.row.cc}/${c.row.slug}`,
      }));

    const countryHits = idx.countries
      .map((c) => ({ c, score: bestScore(fq, c.texts) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || b.c.country.cities - a.c.country.cities)
      .slice(0, 3)
      .map(({ c }): Hit => ({
        kind: 'country', label: c.country.name,
        meta: `${c.country.code} · ${c.country.cities.toLocaleString()} cities`,
        path: `/country/${c.country.code}`,
      }));

    const stateHits: Hit[] = splitUsStates() ? idx.states
      .map((x) => ({ x, score: bestScore(fq, x.texts) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || b.x.state.cities - a.x.state.cities)
      .slice(0, 3)
      .map(({ x }): Hit => ({
        kind: 'state', label: x.state.name,
        meta: `${x.state.code} · United States · ${x.state.cities.toLocaleString()} cities`,
        path: `/state/${x.state.code}`,
      })) : [];

    const conceptHits = idx.concepts
      .map((c) => ({ c, score: bestScore(fq, c.texts) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || b.c.concept.total_cities - a.c.concept.total_cities)
      .slice(0, 4)
      .map(({ c }): Hit => ({
        kind: 'concept', label: c.concept.label,
        meta: `${c.concept.n_countries.toLocaleString()} countries · ${c.concept.total_cities.toLocaleString()} cities · concept across languages`,
        path: `/concept/${encodeURIComponent(c.concept.id)}`,
      }));

    let nameHits: Hit[] = [];
    try {
      // Shards are keyed by normalized prefix; try the folded query and, when
      // it differs (accents typed), the raw lowercase query too.
      const shardQueries = [...new Set([fq, query.toLowerCase()])];
      const shards = await Promise.all(shardQueries.map((s) => loadNameShard(s)));
      const byKey = new Map<string, NameRow>();
      for (const shard of shards) for (const row of shard) byKey.set(row[0], row);
      nameHits = [...byKey.values()]
        .map((r) => ({ r, score: Math.max(matchScoreFolded(fq, fold(r[0])), matchScoreFolded(fq, fold(r[1]))) }))
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score || b.r[2] - a.r[2])
        .slice(0, 6)
        .map(({ r }): Hit => ({
          kind: 'name', label: r[1],
          meta: `${r[2].toLocaleString()} cities · ${r[3]} countries`,
          path: `/name/${encodeURIComponent(r[0])}`,
        }));
    } catch { /* name search is best-effort */ }

    if (seq.current !== mySeq) return; // a newer keystroke superseded us
    setHits([...cityHits, ...countryHits, ...stateHits, ...nameHits, ...conceptHits]);
    setSel(0);
    setLoading(false);
    setOpen(true);
  }

  const go = (hit: Hit) => {
    setRecents(saveRecent(hit));
    setOpen(false);
    setQ('');
    setHits([]);
    setSel(-1);
    navigate(hit.path);
  };

  const onInput = (value: string) => {
    setQ(value);
    setOpen(true);
    if (debounce.current) clearTimeout(debounce.current);
    if (value.trim().length < 2) {
      seq.current++; // cancel any in-flight search
      setHits([]);
      setLoading(false);
      setSel(-1);
      return;
    }
    setLoading(true);
    debounce.current = setTimeout(() => { void search(value); }, 80);
  };

  const trySuggestion = (s: string) => {
    setQ(s);
    setOpen(true);
    inputRef.current?.focus();
    void search(s);
  };

  const renderHit = (hit: Hit, index: number, showKind = false) => (
    <a
      key={hit.path} id={`${listId}-opt-${index}`} href={`#${hit.path}`}
      role="option" aria-selected={index === sel}
      class={`search-hit search-hit-${hit.kind}${index === sel ? ' sel' : ''}`}
      onMouseDown={(e) => { e.preventDefault(); go(hit); }}
      onMouseEnter={() => setSel(index)}
    >
      <span class="search-hit-label" dir="auto">{hit.label}</span>
      {showKind && <span class="hit-kind search-hit-kind">{KIND_LABEL[hit.kind]}</span>}
      <span class="meta search-hit-meta">{hit.meta}</span>
    </a>
  );

  const suggestions = (
    <div class="search-suggestions">
      <span class="search-suggestions-label">Try</span>
      {SUGGESTIONS.map((s) => (
        <button
          key={s} type="button" class="chip search-suggestion"
          onMouseDown={(e) => { e.preventDefault(); trySuggestion(s); }}
        >
          {s}
        </button>
      ))}
    </div>
  );

  let flatIndex = -1;
  return (
    <div class={`searchbox${large ? ' searchbox-large' : ''}`} role="search">
      <input
        ref={inputRef} type="search" value={q} autoFocus={autoFocus}
        placeholder={large ? 'Search a street, city, or country — try “Freedom”, “Bangkok”, “Italy”' : 'Search streets, cities, countries…'}
        aria-label="Search streets, cities, countries, and street-name concepts"
        role="combobox" aria-expanded={panelVisible} aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={panelVisible && sel >= 0 && items[sel] ? `${listId}-opt-${sel}` : undefined}
        autoComplete="off" spellcheck={false}
        onFocus={() => {
          void ensureIndexes(); // lazy: first focus only
          setRecents(loadRecents());
          setOpen(true);
        }}
        onInput={(e) => onInput((e.target as HTMLInputElement).value)}
        onBlur={(e) => {
          const next = e.relatedTarget as Node | null;
          if (!next || !(e.currentTarget.parentElement?.contains(next))) {
            setTimeout(() => setOpen(false), 120);
          }
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            if (!open) { setOpen(true); return; }
            if (!items.length) return;
            const dir = e.key === 'ArrowDown' ? 1 : -1;
            setSel((s) => (s < 0
              ? (dir > 0 ? 0 : items.length - 1)
              : (s + dir + items.length) % items.length));
          } else if (e.key === 'Home' && open && items.length) {
            e.preventDefault(); setSel(0);
          } else if (e.key === 'End' && open && items.length) {
            e.preventDefault(); setSel(items.length - 1);
          } else if (e.key === 'Enter' && open && items[sel]) {
            e.preventDefault(); go(items[sel]);
          } else if (e.key === 'Escape') {
            if (open) setOpen(false);
            else if (q) onInput('');
          }
        }}
      />
      <span class="kbd" aria-hidden="true">⌘K</span>
      {panelVisible && (
        <div
          class="search-results search-panel" role="listbox" id={listId}
          aria-label="Search results"
          onMouseDown={(e) => { if (e.target !== e.currentTarget) e.preventDefault(); }}
        >
          {searching ? (
            <>
              {loading && <div class="search-loading" role="status">Searching…</div>}
              {!loading && hits.length === 0 && (
                <>
                  <div class="search-empty">
                    No matches for “{q.trim()}” in cities, countries, shared street names, or concepts.
                  </div>
                  {suggestions}
                </>
              )}
              {(['city', 'country', 'name', 'concept'] as const).map((kind) => {
                const group = hits.filter((h) => h.kind === kind);
                if (!group.length) return null;
                return (
                  <div key={kind} class="search-group" role="group" aria-label={GROUP_LABEL[kind]}>
                    <div class="group search-group-label" aria-hidden="true">{GROUP_LABEL[kind]}</div>
                    {group.map((h) => renderHit(h, ++flatIndex))}
                  </div>
                );
              })}
            </>
          ) : (
            <>
              {q.trim().length === 1 && <div class="search-hint">Keep typing — search starts at two characters.</div>}
              {recents.length > 0 ? (
                <div class="search-group search-recents" role="group" aria-label="Recent searches">
                  <div class="search-recent-head">
                    <span class="group search-group-label" aria-hidden="true">Recent</span>
                    <button
                      type="button" class="search-recents-clear"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        try { localStorage.removeItem(RECENTS_KEY); } catch { /* ignore */ }
                        setRecents([]);
                        setSel(-1);
                      }}
                    >
                      Clear
                    </button>
                  </div>
                  {recents.map((h, i) => renderHit(h, i, true))}
                </div>
              ) : (
                <>
                  <div class="search-hint">Search more than 23,000 cities, every country, shared street names, and concepts across languages.</div>
                  {suggestions}
                </>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
