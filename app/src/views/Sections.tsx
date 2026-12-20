import { useEffect, useMemo, useState } from 'preact/hooks';
import {
  loadCitiesMid, loadSummary, loadTopNames, loadConcepts, type ConceptsData,
  type CityRow, type NameRow, type SlimSummary,
} from '../data/client';
import { fmt, PageHead, Skeleton } from '../components/ui';
import { parseQuery, globalFilterSchema } from '../urlstate';

/* Phase-0 section views: designed shells wired to real data.
   Full Atlas/Lab/Stories arrive in phases 2–3 (see app/README.md). */

export function Atlas({ query }: { query: string }) {
  const [summary, setSummary] = useState<SlimSummary | null>(null);
  useEffect(() => { loadSummary().then(setSummary).catch(() => {}); }, []);
  const filters = parseQuery(query, globalFilterSchema);
  const countries = useMemo(() => {
    const list = (summary?.countries ?? []).filter((c) => !c.benchmark);
    return [...list].sort((a, b) => b.median_rarity - a.median_rarity);
  }, [summary]);
  return (
    <main>
      <PageHead eyebrow="Atlas" title="Originality, mapped">
        Median street-name rarity by country. The interactive WebGL globe with city points and
        name footprints lands in phase 2 — the data below is already live.
        {filters.cc !== 'ALL' && <> Filtered to <strong>{filters.cc}</strong>.</>}
      </PageHead>
      <div class="wrap" style={{ paddingTop: 28 }}>
        {!summary ? <Skeleton lines={6} /> : (
          <div class="panel" style={{ padding: 8 }}>
            <table class="data">
              <thead><tr><th>Country</th><th class="n">Cities</th><th class="n">Median rarity</th><th style={{ width: '34%' }}>Scale</th><th>Top cliché</th></tr></thead>
              <tbody>
                {countries.slice(0, 40).map((c) => (
                  <tr key={c.code}>
                    <td><a href={`#/country/${c.code}`}>{c.name}</a></td>
                    <td class="n num">{fmt(c.cities)}</td>
                    <td class="n num">{fmt(c.median_rarity, 1)}</td>
                    <td><div class="meter"><i style={{ width: `${c.median_rarity}%` }} /></div></td>
                    <td dir="auto">{c.top_shared[0]?.[0] ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </main>
  );
}

export function Names() {
  const [top, setTop] = useState<NameRow[] | null>(null);
  const [concepts, setConcepts] = useState<ConceptsData | null>(null);
  const [summary, setSummary] = useState<SlimSummary | null>(null);
  useEffect(() => {
    loadTopNames().then(setTop).catch(() => {});
    loadConcepts().then(setConcepts).catch(() => {});
    loadSummary().then(setSummary).catch(() => {});
  }, []);
  const topConcepts = [...(concepts?.concepts ?? [])].sort((a, b) => b.n_countries - a.n_countries).slice(0, 24);
  return (
    <main>
      <PageHead eyebrow="Names & clichés" title="The names the world repeats">
        Two lenses: single name forms (Church, Park, Via Roma) and cross-language concepts
        (Freedom in {summary ? fmt(summary.findings.freedom.countries) : '…'} countries, however each
        language spells it). Use search (⌘K) to follow any of{' '}
        {summary ? fmt(summary.totals.distinct_names) : '…'} names.
      </PageHead>
      <div class="wrap" style={{ paddingTop: 28, display: 'grid', gap: 26 }}>
        <section>
          <h2 style={{ fontSize: '1.5rem', marginBottom: 6 }}>Concepts that crossed borders</h2>
          <p class="muted" style={{ marginTop: 0 }}>Universal concepts unified across languages via Wikidata, ranked by countries reached.</p>
          {!concepts ? <Skeleton lines={4} /> : (
            <div class="card-grid">
              {topConcepts.map((c) => (
                <a class="card" key={c.id} href={`#/concept/${c.id}`}>
                  <div class="tag tag-teal">{concepts.themes_meta.find((t) => t.id === c.theme)?.label ?? c.theme}</div>
                  <div class="big num">{fmt(c.n_countries)} <span style={{ fontSize: '1rem' }}>countries</span></div>
                  <h3>{c.label}</h3>
                  <p>{fmt(c.total_cities)} cities · strongest form: <span dir="auto">{c.variants[0]?.[1]}</span> ({c.variants[0]?.[0]})</p>
                </a>
              ))}
            </div>
          )}
        </section>
        <section>
          <h2 style={{ fontSize: '1.5rem', marginBottom: 12 }}>Most repeated name forms</h2>
        {!top ? <Skeleton lines={8} /> : (
          <div class="panel" style={{ padding: 8 }}>
            <table class="data">
              <thead><tr><th>#</th><th>Street name</th><th class="n">Cities</th><th class="n">Countries</th><th>Strongest in</th></tr></thead>
              <tbody>
                {top.slice(0, 50).map((r, i) => (
                  <tr key={r[0]}>
                    <td class="num muted">{i + 1}</td>
                    <td><a dir="auto" href={`#/name/${encodeURIComponent(r[0])}`}>{r[1]}</a></td>
                    <td class="n num">{fmt(r[2])}</td>
                    <td class="n num">{fmt(r[3])}</td>
                    <td>{r[4].map(([cc, n]) => `${cc} (${fmt(n)})`).join(' · ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        </section>
      </div>
    </main>
  );
}

function CityTable({ cities, title }: { cities: CityRow[]; title: string }) {
  return (
    <div class="panel" style={{ padding: 8 }}>
      <h3 style={{ padding: '14px 14px 6px', fontSize: '1.2rem' }}>{title}</h3>
      <table class="data">
        <thead><tr><th>City</th><th class="n">Streets</th><th class="n">Rarity</th><th class="n">Exclusive %</th></tr></thead>
        <tbody>
          {cities.map((c) => (
            <tr key={`${c.cc}/${c.slug}`}>
              <td><a href={`#/city/${c.cc}/${c.slug}`}>{String(c.name)}</a> <span class="muted">{String(c.cc)}</span></td>
              <td class="n num">{fmt(Number(c.streets))}</td>
              <td class="n num">{fmt(Number(c.rarity), 1)}</td>
              <td class="n num">{fmt(Number(c.exclusive), 1)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Cities({ query }: { query: string }) {
  const [cities, setCities] = useState<CityRow[] | null>(null);
  useEffect(() => { loadCitiesMid().then(setCities).catch(() => {}); }, []);
  const filters = parseQuery(query, globalFilterSchema);
  const big = useMemo(
    () => (cities ?? []).filter((c) => Number(c.streets) >= Math.max(500, filters.min)),
    [cities, filters.min],
  );
  const original = useMemo(() => [...big].sort((a, b) => Number(b.rarity) - Number(a.rarity)).slice(0, 15), [big]);
  const generic = useMemo(() => [...big].sort((a, b) => Number(a.rarity) - Number(b.rarity)).slice(0, 15), [big]);
  return (
    <main>
      <PageHead eyebrow="Cities & countries" title="Most original, most copy-pasted">
        Among cities with at least {fmt(Math.max(500, filters.min))} streets — small places score
        near 100 by construction, so rankings start where the data is dense.
      </PageHead>
      <div class="wrap" style={{ paddingTop: 28, display: 'grid', gap: 18, gridTemplateColumns: 'repeat(auto-fit,minmax(340px,1fr))' }}>
        {!cities ? <Skeleton lines={8} /> : (
          <>
            <CityTable cities={original} title="Most original" />
            <CityTable cities={generic} title="Least original" />
          </>
        )}
      </div>
    </main>
  );
}

export function Lab({ query }: { query: string }) {
  const [cities, setCities] = useState<CityRow[] | null>(null);
  useEffect(() => { loadCitiesMid().then(setCities).catch(() => {}); }, []);
  const filters = parseQuery(query, globalFilterSchema);
  const points = useMemo(() => {
    const rows = (cities ?? []).filter(
      (c) => Number(c.streets) >= filters.min && c.mean_width != null && c.rarity != null,
    );
    // deterministic thinning for a light SVG in phase 0
    return rows.filter((_, i) => i % 7 === 0).slice(0, 2600);
  }, [cities, filters.min]);
  const W = 1060, H = 460, pad = 44;
  const x = (w: number) => pad + ((Math.min(w, 20) - 4) / 16) * (W - pad * 2);
  const y = (r: number) => H - pad - (r / 100) * (H - pad * 2);
  return (
    <main>
      <PageHead eyebrow="Research lab" title="Ask your own question">
        Phase 0 preview: mean street width vs name rarity for {fmt(points.length)} sampled cities
        (≥{fmt(filters.min)} streets). The full lab — any axis, brushing, compare, export — is phase 2.
        State already lives in the URL: try <code>#/lab?min=500</code>.
      </PageHead>
      <div class="wrap" style={{ paddingTop: 28 }}>
        <div class="panel">
          {!cities ? <Skeleton lines={8} /> : (
            <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Scatter plot of street width versus name rarity" style={{ width: '100%', height: 'auto' }}>
              {[0, 25, 50, 75, 100].map((g) => (
                <g key={g}>
                  <line x1={pad} x2={W - pad} y1={y(g)} y2={y(g)} stroke="#22303f" strokeDasharray="3 5" />
                  <text x={pad - 8} y={y(g) + 4} fill="#64788c" fontSize="12" textAnchor="end">{g}</text>
                </g>
              ))}
              {points.map((c, i) => (
                <circle key={i} cx={x(Number(c.mean_width))} cy={y(Number(c.rarity))} r="2.1" fill="#2dd4bf" opacity="0.45" />
              ))}
              <text x={W / 2} y={H - 8} fill="#93a5b5" fontSize="13" textAnchor="middle">Mean street width (m, Microsoft ML)</text>
              <text x={14} y={H / 2} fill="#93a5b5" fontSize="13" textAnchor="middle" transform={`rotate(-90 14 ${H / 2})`}>Name rarity</text>
            </svg>
          )}
        </div>
      </div>
    </main>
  );
}

const STORIES = [
  ['The clichés', 'tag-gold', 'Church Road, Via Roma ×1,015, and the Scandinavian birch belt.'],
  ['Exported names', 'tag-teal', 'Freedom in 98 countries; Pasteur beats Columbus; Lenin still owns Belarus’s widest roads.'],
  ['Prestige & gender', 'tag-violet', 'Founders get boulevards, women get lanes — measured in metres.'],
  ['Urban geometry', 'tag-sky', '62 m streets in Sicily, 3.1 km in Brazil; Finland is narrow, Saudi Arabia is wide.'],
  ['Numbered nations', 'tag-coral', 'Colombia is 83.8% numbered streets. What does that say about planning?'],
  ['The age of cities', 'tag-green', 'Ancient cities invent; 19th-century cities copy; new cities invent again.'],
] as const;

export function Stories() {
  return (
    <main>
      <PageHead eyebrow="Stories" title="Chapters from the atlas">
        Short, visual essays built on live data. Full chapters arrive in phase 3;
        the findings below are already computed and verified.
      </PageHead>
      <div class="wrap" style={{ paddingTop: 28 }}>
        <div class="card-grid">
          {STORIES.map(([title, cls, body]) => (
            <a class="card" key={title} href="#/lab">
              <div class={`tag ${cls}`}>Chapter</div>
              <h3>{title}</h3>
              <p>{body}</p>
            </a>
          ))}
        </div>
      </div>
    </main>
  );
}

export function Method() {
  return (
    <main>
      <PageHead eyebrow="Method & data" title="How this is measured — and its limits">
        Transparency is part of the exhibit. The short version; the full methodology
        carries over from the current site in phase 4.
      </PageHead>
      <div class="wrap" style={{ paddingTop: 28, display: 'grid', gap: 16 }}>
        {[
          ['Rarity is within-country', 'A name scores by how many cities in the same country share it (default: 1/√n). Small or linguistically isolated countries therefore score near 100 by construction — compare with care, and prefer the ≥500-street filter for city rankings.'],
          ['Coverage follows OpenStreetMap', 'Street-name coverage varies enormously (Lagos: 139 named streets in the data; Bangkok: 19,047). Absence of a name is not proof it does not exist.'],
          ['Widths are machine-detected', 'Road widths come from Microsoft ML aerial detections (ODbL), with an audited artifact filter. Treat single-city width extremes as estimates.'],
          ['Founding years are partial', 'About 42.5% of cities have a founding year, unevenly distributed by country. Age analyses state their coverage.'],
          ['Names are normalized, respectfully', 'Road-type words are stripped across 67 language configs; accents and scripts are folded for matching while original display names are preserved. Unique (single-city) names are not yet in the search index.'],
        ].map(([h, b]) => (
          <div class="panel" key={h}><h3 style={{ marginBottom: 8 }}>{h}</h3><p class="muted" style={{ margin: 0 }}>{b}</p></div>
        ))}
      </div>
    </main>
  );
}
