import { useEffect, useMemo, useState } from 'preact/hooks';
import {
  loadCitiesMid, loadSummary, loadTopNames, loadConcepts, type ConceptsData,
  type CityRow, type NameRow, type SlimSummary,
} from '../data/client';
import { fmt, PageHead, Skeleton } from '../components/ui';
import { parseQuery, globalFilterSchema } from '../urlstate';

/* Section views: Names / Cities / Stories / Method.
   Atlas + Lab are full views (phase 2); Stories chapters arrive phase 3. */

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
