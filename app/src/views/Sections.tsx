import { useEffect, useMemo, useState } from 'preact/hooks';
import {
  loadCitiesMid, loadSummary, loadTopNames, loadConcepts, loadCountriesFull,
  loadCategoriesSummary, loadUsStates, loadCityQualitySummary, loadQaSummary,
  type ConceptsData, type CountryFull,
  type CityRow, type NameRow, type SlimSummary, type CategoriesSummary,
  type UsState, type CityQualitySummary, type QaSummary,
} from '../data/client';
import {
  DIMENSION_LABELS, DIMENSION_ORDER, STATUS_META,
} from '../lib/cityQuality';
import {
  comparisonUnits, splitUsStates, setSplitUsStates,
} from '../lib/usStates';
import { categoryLabel, categoryShares, isConfident } from '../lib/categories';
import { fmt, PageHead, Skeleton } from '../components/ui';
import {
  METRICS, COUNTRY_METRICS, SOURCE_REGISTRY, KIND_LABEL,
  coverageText, sourceVersion, type Metric, type CountryMetric,
} from '../lib/metrics';
import { parseQuery, globalFilterSchema } from '../urlstate';

/* Section views: Names / Cities / Method. Atlas, Lab (phase 2) and
   Stories chapters (phase 3) are full lazy views of their own. */

export function Names() {
  const [top, setTop] = useState<NameRow[] | null>(null);
  const [concepts, setConcepts] = useState<ConceptsData | null>(null);
  const [summary, setSummary] = useState<SlimSummary | null>(null);
  const [catSummary, setCatSummary] = useState<CategoriesSummary | null>(null);
  const [catFilter, setCatFilter] = useState<number | null>(null);
  useEffect(() => {
    loadTopNames().then(setTop).catch(() => {});
    loadConcepts().then(setConcepts).catch(() => {});
    loadSummary().then(setSummary).catch(() => {});
    loadCategoriesSummary().then(setCatSummary).catch(() => {});
  }, []);
  const filteredTop = (top ?? []).filter((r) =>
    catFilter == null || (r[6] != null && r[6][0] === catFilter
      && isConfident(r[6], catSummary?.meta.confidence_threshold)));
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
        {catSummary && (
          <section>
            <h2 style={{ fontSize: '1.5rem', marginBottom: 6 }}>What the repeated names refer to</h2>
            <p class="muted" style={{ marginTop: 0 }}>
              {fmt(catSummary.meta.coverage.keys_classified)} of{' '}
              {fmt(catSummary.meta.coverage.shared_name_keys)} shared name forms classified
              by {catSummary.meta.model} ({catSummary.meta.classified_at}), most repeated
              first — that is{' '}
              {Math.round(100 * catSummary.meta.coverage.incidences_confident
                / catSummary.meta.coverage.shared_incidences)}% of all shared-name
              city incidences at ≥{Math.round(catSummary.meta.confidence_threshold * 100)}%
              confidence. Bars: share of confident incidences. <a href="#/method">Method &amp; limits</a>
            </p>
            <div class="panel">
              <div class="cliche-list">
                {categoryShares(catSummary).map(({ cat, names, share }) => (
                  <div class="cliche-row" key={cat.id}>
                    <span class="cliche-name" style={{ color: cat.color }}>{cat.label}</span>
                    <span class="cliche-track">
                      <i style={{ width: `${Math.max(1, share * 100)}%`, background: cat.color }} />
                    </span>
                    <span class="num muted">{(share * 100).toFixed(1)}% · {fmt(names)} names</span>
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}
        <section>
          <h2 style={{ fontSize: '1.5rem', marginBottom: 12 }}>Most repeated name forms</h2>
          {catSummary && (
            <p style={{ marginTop: 0 }}>
              <button type="button" class={catFilter == null ? 'chip chip-active' : 'chip'}
                aria-pressed={catFilter == null} onClick={() => setCatFilter(null)}>All</button>
              {catSummary.categories.map((cat, i) => (
                <button type="button" key={cat.id}
                  class={catFilter === i ? 'chip chip-active' : 'chip'}
                  aria-pressed={catFilter === i}
                  onClick={() => setCatFilter(catFilter === i ? null : i)}>
                  <span style={{ color: cat.color }}>●</span> {cat.label}
                </button>
              ))}
            </p>
          )}
        {!top ? <Skeleton lines={8} /> : (
          <div class="panel" style={{ padding: 8 }}>
            <table class="data">
              <thead><tr><th>#</th><th>Street name</th>{catSummary && <th>Refers to</th>}<th class="n">Cities</th><th class="n">Countries</th><th>Strongest in</th></tr></thead>
              <tbody>
                {filteredTop.slice(0, 50).map((r) => {
                  const cat = catSummary ? categoryLabel(catSummary.categories, r[6]) : null;
                  const confident = isConfident(r[6], catSummary?.meta.confidence_threshold);
                  return (
                  <tr key={r[0]}>
                    <td class="num muted">{r[5]}</td>
                    <td><a dir="auto" href={`#/name/${encodeURIComponent(r[0])}`}>{r[1]}</a></td>
                    {catSummary && (
                      <td>{cat
                        ? <span style={{ color: cat.color }}>{cat.label}{confident ? '' : ' (?)'}</span>
                        : <span class="no-data">Not classified</span>}</td>
                    )}
                    <td class="n num">{fmt(r[2])}</td>
                    <td class="n num">{fmt(r[3])}</td>
                    <td>{r[4].map(([cc, n]) => `${cc} (${fmt(n)})`).join(' · ')}</td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
            {catFilter != null && (
              <p class="muted small" style={{ padding: '8px 14px' }}>
                {fmt(filteredTop.length)} of the top 500 name forms are confidently{' '}
                {catSummary?.categories[catFilter]?.label}; showing the first 50.
              </p>
            )}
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
  const [summary, setSummary] = useState<SlimSummary | null>(null);
  const [states, setStates] = useState<UsState[] | null>(null);
  const filters = parseQuery(query, globalFilterSchema);
  const usParam: string = parseQuery(query, { us: { default: '' as string } }).us;
  const [splitUs, setSplitUs] = useState(
    () => usParam === 'states' || splitUsStates());
  const [unitSort, setUnitSort] = useState<'median_rarity' | 'cities' | 'median_width'>('median_rarity');
  useEffect(() => {
    loadCitiesMid().then(setCities).catch(() => {});
    loadSummary().then(setSummary).catch(() => {});
  }, []);
  useEffect(() => {
    if (splitUs && !states) {
      loadUsStates().then((d) => setStates(d.states)).catch(() => setStates([]));
    }
  }, [splitUs, states]);
  const toggleSplit = (on: boolean) => { setSplitUs(on); setSplitUsStates(on); };
  const big = useMemo(
    () => (cities ?? []).filter((c) => Number(c.streets) >= Math.max(500, filters.min)),
    [cities, filters.min],
  );
  const original = useMemo(() => [...big].sort((a, b) => Number(b.rarity) - Number(a.rarity)).slice(0, 15), [big]);
  const generic = useMemo(() => [...big].sort((a, b) => Number(a.rarity) - Number(b.rarity)).slice(0, 15), [big]);
  const units = useMemo(() => {
    if (!summary) return [];
    const all = comparisonUnits(summary.countries, states ?? [], splitUs)
      .filter((u) => u.cities >= 20);
    return all.sort((a, b) => (b[unitSort] ?? -1) - (a[unitSort] ?? -1));
  }, [summary, states, splitUs, unitSort]);
  const unitSortBtn = (key: typeof unitSort, label: string) => (
    <button type="button" class={unitSort === key ? 'chip chip-active' : 'chip'}
      aria-pressed={unitSort === key} onClick={() => setUnitSort(key)}>{label}</button>
  );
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
      <div class="wrap" style={{ paddingTop: 28, display: 'grid', gap: 14 }}>
        <section>
          <h2 style={{ fontSize: '1.5rem', marginBottom: 6 }}>
            {splitUs ? 'Countries & US states, compared' : 'Countries, compared'}
          </h2>
          <p class="muted" style={{ marginTop: 0 }}>
            Median city rarity per unit (units with at least 20 cities).
            Rarity is computed within each unit; with the split on, the United
            States is replaced by its 50 states and DC, each scored within
            itself exactly like a country.
          </p>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
            <button type="button" class={splitUs ? 'chip chip-active' : 'chip'}
              aria-pressed={splitUs} onClick={() => toggleSplit(!splitUs)}>
              Split United States into states: {splitUs ? 'on' : 'off'}
            </button>
            <span role="group" aria-label="Sort comparison table">
              {unitSortBtn('median_rarity', 'Median rarity')}
              {unitSortBtn('cities', 'Cities')}
              {unitSortBtn('median_width', 'Road width')}
            </span>
          </div>
          {!summary || (splitUs && !states) ? <Skeleton lines={10} /> : (
            <div class="panel table-scroll" style={{ padding: 8 }}>
              <table class="data">
                <caption class="sr-only">
                  {splitUs ? 'Countries and US states' : 'Countries'} by median rarity
                </caption>
                <thead><tr><th>#</th><th>Unit</th><th class="n">Cities</th>
                  <th class="n">Median rarity</th><th class="n">Exclusive %</th>
                  <th class="n">Numbered %</th><th class="n">Median street</th>
                  <th class="n">Median width</th></tr></thead>
                <tbody>
                  {units.map((u, i) => (
                    <tr key={u.id}>
                      <td class="num muted">{i + 1}</td>
                      <td><a href={u.href}>{u.name}</a>{' '}
                        <span class="muted">{u.kind === 'state' ? u.id : u.id}</span></td>
                      <td class="n num">{fmt(u.cities)}</td>
                      <td class="n num">{fmt(u.median_rarity, 1)}</td>
                      <td class="n num">{fmt(u.mean_exclusive, 1)}</td>
                      <td class="n num">{fmt(u.mean_numbered, 1)}</td>
                      <td class="n num">{fmt(u.median_street_m)} m</td>
                      <td class="n num">{u.median_width == null ? 'No data' : `${fmt(u.median_width, 1)} m`}</td>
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

const methodSections = (widthPct: string, foundedPct: string): [string, string][] => [
  ['What a “city” is here',
   'Cities are Overture Maps locality places with population ≥ 10,000, at least 20 streets and at least 5 named streets, matched to the street segments inside their boundary (with regional/county/territory-polygon fallback for microstates and small islands where locality polygons or population metadata are absent). Every country and inhabited territory with mapped named streets is included by default — including New York City unified inside the US, Singapore, Hong Kong, Macau, and small island territories, with zero benchmark exclusions. Boundaries are administrative, so a “city” can be a dense core or a sprawling municipality — built-up area and density are shown alongside every score so you can judge.'],
  ['Where the streets come from',
   'Street names and geometry come from Overture Maps (release shown in the footer of the data table below), which is built largely on OpenStreetMap. Names are normalized before counting: road-type words (Street, Rue, Straße, רחוב…) are stripped across 85 language configurations, accents and scripts are folded for matching, and the original display name is always preserved. “Park Avenue”, “Park Street” and “Park Road” therefore count as one name form, Park. Numbered streets (Calle 45, 5th Avenue) are detected and reported separately rather than treated as names.'],
  ['Streets are scoped to the urban core',
   'Administrative boundaries can be enormous rural jurisdictions, which would pull inter-city highways into a town’s street lengths. Since metric v2, street aggregation is therefore scoped to the active urban core: 250m cells containing at least two street segments, plus a 500m buffer. A city that this filter would push below the 20-street inclusion threshold instead falls back to the union of the grid core and a density-clustering (DBSCAN) core of Overture building footprints, so rural municipalities are rescued by their buildings rather than deleted. Built-up area itself is computed the same way as before, so built-share stays comparable across versions.'],
  ['The rarity score',
   'Rarity is computed within each country. A name found in n cities of the country contributes 1/√n to a city that has it; a city’s score is the mean over its named streets, scaled 0–100. A city whose every name is unique scores 100; a city built entirely from the national canon scores low. Two variants are available in the Lab: an IDF (log) weighting that punishes clichés harder, and a length-weighted score that asks whether a city’s long, important streets are more generic than its side streets (the cliché gap).'],
  ['Why small and isolated countries score ~100',
   'Because rarity is within-country, a country with few cities, or a language spoken in one country, produces near-100 scores by construction — there is simply nobody to share names with. Single-unit territories and city-states (such as Singapore, Monaco, Hong Kong, Macau, and small island territories) are trivially 100. Cross-country rarity comparisons are therefore about naming culture and repetition inside a country, not absolute originality. Country rankings filter to ≥20 cities and city rankings default to ≥500 streets for the same reason: tiny places are unique by default.'],
  ['Coverage follows OpenStreetMap — unevenly',
   'OSM completeness varies enormously. Bangkok contributes 3,022 named streets; Lagos, a far larger city, contributes 139 in this data. Absence of a name is not proof it does not exist, and low-coverage cities can look artificially original or artificially generic. The per-country table below shows exactly how much data stands behind each country; treat thin rows as sketches, not verdicts.'],
  ['Road widths are machine-detected',
   `Widths come from Microsoft’s ML road detections from aerial imagery (ODbL), aggregated per street and city, with an audited artifact filter (snow-covered and misdetected segments are dropped; a few known artifacts, e.g. in Kajaani and Basel, are documented in the repo). Width covers ${widthPct} of cities in this snapshot; cities without detections show no data, never zero. Single-city extremes are estimates — medians and percentiles are the reliable reading.`],
  ['Founding years, themes and gender are partial',
   `${foundedPct} of cities have a founding year (from Wikidata/OSM) in this snapshot, unevenly by country; missing years show as no data, never zero. Age analyses state their coverage and filter. Theme classification and gender balance cover only each country’s top-250 street names (median ~46% of name incidences classified), unified across languages through Wikidata concepts; a person counts toward gender statistics only when Wikidata records it. Prestige lengths/widths per honoree are curated for Israel, Italy and Belarus only.`],
  ['Israel / Palestine',
   'Israeli and Palestinian localities come from the same Overture pipeline with the same thresholds. Because Overture separates West Bank (XW) and Gaza Strip (XG) from IL, street-name script majority determines routing: Palestinian Arab cities are classified under PS, while Hebrew-script-majority localities from XW (>50% Hebrew script, more Hebrew than Arabic — including Jerusalem) are classified under IL. Arab and Druze cities inside Israel remain under IL. Country rarity scores are computed inside each resulting file. See the Israel/Palestine story chapter for the full table and caveats.'],
  ['Splitting the United States into states',
   'An optional view (toggle on the Cities page and the US profile) replaces the United States with its 50 states and DC as separate comparison units, using the state (region) already recorded for every US city from Overture divisions. Each state is scored exactly like a country: rarity is recomputed within the state, so a name shared by n cities of the state weighs 1/√n regardless of how common it is elsewhere in the US. The within-US score is kept on state profiles as secondary information. Small states are noisy — units under 20 cities are filtered from comparison tables, as with small countries, and their profiles say so. Puerto Rico and other territories are already separate country units in the dataset and are not part of the split.'],
  ['What is not in the index yet',
   'Names that occur in exactly one city of a country (the majority of distinct names) are not yet searchable — city profiles show samples of them, unlinked. There are no street geometries or city polygons in the shipped data, so maps show city points, not street lines. There is no time series: this is a snapshot of the Overture release below, not a history of renaming.'],
];

export function Method({ query = '' }: { query?: string }) {
  const [summary, setSummary] = useState<SlimSummary | null>(null);
  const [countries, setCountries] = useState<CountryFull[] | null>(null);
  const [catSummary, setCatSummary] = useState<CategoriesSummary | null>(null);
  const [qualitySummary, setQualitySummary] = useState<CityQualitySummary | null>(null);
  const [qaSummary, setQaSummary] = useState<QaSummary | null>(null);
  const [sortKey, setSortKey] = useState<'cities' | 'streets' | 'founded' | 'width'>('cities');
  useEffect(() => {
    loadSummary().then(setSummary).catch(() => {});
    loadCountriesFull().then(setCountries).catch(() => {});
    loadCategoriesSummary().then(setCatSummary).catch(() => {});
    loadCityQualitySummary().then(setQualitySummary).catch(() => {});
    loadQaSummary().then(setQaSummary).catch(() => {});
  }, []);
  useEffect(() => {
    const section = parseQuery(query, { section: { default: '', parse: (r) => r } }).section;
    if (section === 'sources' || section === 'quality' || section === 'qa') {
      document.getElementById(section)?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [query, summary, qualitySummary, qaSummary]);
  const rows = useMemo(() => {
    const val = (c: CountryFull) => sortKey === 'cities' ? c.cities
      : sortKey === 'streets' ? c.total_city_streets
      : sortKey === 'founded' ? c.founded_coverage : c.width_coverage;
    return [...(countries ?? [])].sort((a, b) => val(b) - val(a));
  }, [countries, sortKey]);
  const sortBtn = (key: typeof sortKey, label: string) => (
    <button type="button" class={sortKey === key ? 'chip chip-active' : 'chip'}
      aria-pressed={sortKey === key} onClick={() => setSortKey(key)}>{label}</button>
  );
  return (
    <main>
      <PageHead eyebrow="Method & data" title="How this is measured — and its limits">
        Transparency is part of the exhibit. Every score on this site can be traced to the
        definitions below; where the data is thin, the site says so at the point of use.
      </PageHead>
      <div class="wrap" style={{ paddingTop: 28, display: 'grid', gap: 16 }}>
        {methodSections(
          summary?.manifest?.coverage?.cities_with_road_width_pct != null
            ? `${summary.manifest.coverage.cities_with_road_width_pct}%` : 'most',
          summary?.manifest?.coverage?.cities_with_founded_year_pct != null
            ? `${summary.manifest.coverage.cities_with_founded_year_pct}%` : 'A minority',
        ).map(([h, b]) => (
          <section class="panel" key={h}><h2 style={{ fontSize: '1.3rem', marginBottom: 8 }}>{h}</h2>
            <p class="muted" style={{ margin: 0 }}>{b}</p></section>
        ))}
        {catSummary && (
          <section class="panel" id="name-categories">
            <h2 style={{ fontSize: '1.3rem', marginBottom: 8 }}>Name categories — modeled, partial</h2>
            <p class="muted" style={{ margin: 0 }}>
              Each classified shared name form carries one of 13 categories for what it
              refers to (person, place, flora, abstract ideal…), assigned by{' '}
              {catSummary.meta.model} from the name alone on {catSummary.meta.classified_at},
              most repeated names first. Coverage:{' '}
              {fmt(catSummary.meta.coverage.keys_classified)} of{' '}
              {fmt(catSummary.meta.coverage.shared_name_keys)} shared name forms, covering{' '}
              {Math.round(100 * catSummary.meta.coverage.incidences_classified
                / catSummary.meta.coverage.shared_incidences)}% of shared-name city
              incidences ({Math.round(100 * catSummary.meta.coverage.incidences_confident
                / catSummary.meta.coverage.shared_incidences)}% at ≥
              {Math.round(catSummary.meta.confidence_threshold * 100)}% confidence).
              Quality was measured against {fmt(catSummary.meta.benchmark.gold_names)}{' '}
              independently labeled names: {(catSummary.meta.benchmark.accuracy_corrected * 100).toFixed(0)}%
              accuracy, {(catSummary.meta.benchmark.run_agreement * 100).toFixed(1)}% agreement
              between two runs; at the confidence threshold, {catSummary.meta.benchmark.at_threshold}.
              {' '}{catSummary.meta.limitations} Unclassified names show as such, never guessed.
            </p>
          </section>
        )}
        <section class="panel" id="quality">
          <h2 style={{ fontSize: '1.3rem', marginBottom: 8 }}>City data quality &amp; coverage profile (#34)</h2>
          <p class="muted" style={{ marginTop: 0 }}>
            Every city carries seven independent coverage dimensions plus structured caveats —
            with <strong>no opaque 0–100 composite score</strong> and{' '}
            <strong>never mixed into rarity rankings</strong>. Missing data is always kept
            distinct from a low or sparse value (for example, <code>population = 0</code> on
            fallback localities is recorded as <span class="no-data">No data</span>, not zero,
            and missing ML road widths are never zero metres).
            {qualitySummary?.global && (
              <> Snapshot <code>{qualitySummary.dataset_version}</code>:{' '}
                <strong>{fmt(qualitySummary.global.cities_without_caveats)}</strong> cities with
                no caveats, <strong>{fmt(qualitySummary.global.cities_with_warn_caveats)}</strong>{' '}
                with ≥1 warning caveat (out of {fmt(qualitySummary.global.total_cities)}).</>
            )}
          </p>
          {qualitySummary?.global ? (
            <div class="table-scroll" style={{ padding: 0 }}>
              <table class="data">
                <caption class="sr-only">Global distribution across city quality dimensions</caption>
                <thead><tr><th>Dimension</th><th>Breakdown (cities)</th></tr></thead>
                <tbody>
                  {DIMENSION_ORDER.map((dimId) => {
                    const counts = qualitySummary.global?.dimensions[dimId] ?? {};
                    const metaMap = STATUS_META[dimId];
                    return (
                      <tr key={dimId}>
                        <td>{DIMENSION_LABELS[dimId]}</td>
                        <td>
                          <div class="quality-breakdown">
                            {Object.entries(counts).map(([status, n]) => {
                              const meta = metaMap[status] ?? { label: status, tone: 'missing' };
                              return (
                                <span key={status} class="quality-breakdown-item">
                                  <span class={`q-badge q-${meta.tone}`}>{meta.label}</span>{' '}
                                  <span class="num muted">{fmt(n)}</span>
                                </span>
                              );
                            })}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p class="muted small" style={{ margin: 0 }}>
              Global breakdown unavailable for this snapshot.
            </p>
          )}
          <p class="muted small" style={{ marginTop: 10, marginBottom: 0 }}>
            Country-level normalization rules indicate rule configuration only; per-street
            match provenance is tracked separately in issue #35.
          </p>
        </section>
        <section class="panel" id="qa">
          <h2 style={{ fontSize: '1.3rem', marginBottom: 8 }}>Automated build QA &amp; known exceptions (#38)</h2>
          <p class="muted" style={{ marginTop: 0 }}>
            Six deterministic check families (<code>schema</code>, <code>duplicates</code>,{' '}
            <code>count_changes</code>, <code>rarity</code>, <code>geometry</code>, and{' '}
            <code>coverage</code>) run before publication. Severe <code>error</code> findings
            fail CI; <code>warn</code> findings are reported without blocking releases by
            default. Accepted upstream gaps live in <code>config/qa_exceptions.json</code>{' '}
            and can never waive an <code>error</code> with a <code>warn</code> entry.
            {qaSummary && (
              <> Snapshot <code>{qaSummary.dataset_version}</code>:{' '}
                <span class={`q-badge q-${qaSummary.status === 'pass' ? 'strong' : qaSummary.status === 'fail' ? 'sparse' : 'moderate'}`}>
                  {qaSummary.status === 'pass' ? 'Pass' : qaSummary.status === 'fail' ? 'Fail' : 'Pass with warnings'}
                </span>{' '}
                · {fmt(qaSummary.summary.checks_run)} checks ·{' '}
                <strong>{fmt(qaSummary.summary.active.error)}</strong> errors ·{' '}
                <strong>{fmt(qaSummary.summary.active.warn)}</strong> warnings ·{' '}
                <strong>{fmt(qaSummary.summary.total_waived)}</strong> waived.
              </>
            )}
          </p>
          {qaSummary && qaSummary.exceptions.length > 0 ? (
            <div class="table-scroll" style={{ padding: 0 }}>
              <table class="data">
                <caption class="sr-only">Documented QA known exceptions</caption>
                <thead><tr><th>Exception</th><th>Scope</th><th>Check</th><th class="n">Findings</th><th>Reason &amp; reference</th></tr></thead>
                <tbody>
                  {qaSummary.exceptions.map((exc) => {
                    const scopeParts = Object.entries(exc.scope)
                      .filter(([, v]) => v != null)
                      .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`);
                    return (
                      <tr key={exc.id}>
                        <td><code>{exc.id}</code></td>
                        <td class="small muted">{scopeParts.length ? scopeParts.join('; ') : 'all'}</td>
                        <td><code>{exc.check}</code></td>
                        <td class="n num">{fmt(exc.matched_count)}</td>
                        <td class="small muted">
                          {exc.reason}
                          {exc.issue ? <> ({exc.issue})</> : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p class="muted small" style={{ margin: 0 }}>
              QA report summary unavailable for this snapshot.
            </p>
          )}
        </section>
        <section class="panel" id="sources">
          <h2 style={{ fontSize: '1.3rem', marginBottom: 8 }}>Source registry — every metric, traced</h2>
          <p class="muted" style={{ marginTop: 0 }}>
            Each displayed metric is <strong>observed</strong> (recorded in a source),{' '}
            <strong>modeled</strong> (ML estimate) or <strong>derived</strong> (computed by this
            project’s pipeline). Versions and coverage below come from the dataset manifest
            {summary?.manifest ? <> (<code>{summary.manifest.dataset_version}</code>, snapshot{' '}
            {summary.manifest.snapshot_date ?? summary.updated_at})</> : ''}, so they always match
            the data on screen. Missing coverage is shown as <span class="no-data">No data</span>,
            never as zero.
          </p>
          <div class="table-scroll" style={{ padding: 0 }}>
            <table class="data">
              <caption class="sr-only">Upstream sources and versions</caption>
              <thead><tr><th>Source</th><th>Version</th><th>License</th><th>What it supplies</th></tr></thead>
              <tbody>
                {Object.values(SOURCE_REGISTRY).map((src) => (
                  <tr key={src.id}>
                    <td>{src.name}</td>
                    <td class="num">{sourceVersion(summary?.manifest, src.id)
                      ?? <span class="no-data">not pinned (live API)</span>}</td>
                    <td>{src.license}</td>
                    <td>{src.description}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div class="table-scroll" style={{ padding: 0, marginTop: 16 }}>
            <table class="data">
              <caption class="sr-only">Per-metric source, method, coverage and limitations</caption>
              <thead><tr><th>Metric</th><th>Kind</th><th>Source</th><th>Coverage</th><th>Method &amp; limitations</th></tr></thead>
              <tbody>
                {([...METRICS, ...COUNTRY_METRICS] as (Metric | CountryMetric)[]).map((m, i) => (
                  <tr key={`${m.id}-${i}`}>
                    <td>{m.label}</td>
                    <td><span class={`kind-badge kind-${m.prov.kind}`}>{KIND_LABEL[m.prov.kind]}</span></td>
                    <td>{m.prov.sources.map((id) => {
                      const v = sourceVersion(summary?.manifest, id);
                      return v ? `${SOURCE_REGISTRY[id].short} ${v}` : SOURCE_REGISTRY[id].short;
                    }).join(' + ')}</td>
                    <td>{coverageText(m.prov, summary?.manifest)}</td>
                    <td>{m.prov.method} {m.prov.limitations}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        <section class="panel">
          <h2 style={{ fontSize: '1.3rem', marginBottom: 8 }}>Cite this dataset</h2>
          <p class="muted" style={{ marginTop: 0 }}>
            Street-name rarity computed within-country (1/√n) over Overture Maps
            {summary ? ` release ${summary.overture_release}` : ''} / OpenStreetMap street names
            for {summary ? fmt(summary.totals.cities) : '…'} cities in{' '}
            {summary ? fmt(summary.totals.countries) : '…'} countries; road widths from Microsoft
            ML detections (ODbL); concepts and founding years via Wikidata.
            Data snapshot {summary?.updated_at ?? '…'}
            {summary?.manifest
              ? `, dataset ${summary.manifest.dataset_version} (schema v${summary.manifest.schema_version}, metric v${summary.manifest.metric_version}, code ${summary.manifest.code_revision ?? 'unknown'})`
              : ''}. Source and pipeline:{' '}
            <a href="https://github.com/baobabprince/world-street-rarity">github.com/baobabprince/world-street-rarity</a>.
          </p>
          <p class="muted" style={{ margin: 0 }}>
            Attribution: © OpenStreetMap contributors (ODbL), Overture Maps Foundation,
            Microsoft road detections (ODbL), Wikidata (CC0). Derived indexes on this site
            inherit ODbL share-alike where applicable.
          </p>
        </section>
        <section>
          <h2 style={{ fontSize: '1.5rem', marginBottom: 6 }}>Coverage by country</h2>
          <p class="muted" style={{ marginTop: 0 }}>
            How much data stands behind each country: cities included, named-street
            incidences, and the share of cities with a founding year / road width.
            Sort by:
          </p>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }} role="group" aria-label="Sort coverage table">
            {sortBtn('cities', 'Cities')}{sortBtn('streets', 'Streets')}
            {sortBtn('founded', 'Founded %')}{sortBtn('width', 'Width %')}
          </div>
          {!countries ? <Skeleton lines={10} /> : (
            <div class="panel table-scroll" style={{ padding: 8 }}>
              <table class="data">
                <caption class="sr-only">Per-country dataset coverage</caption>
                <thead><tr><th>Country</th><th class="n">Cities</th><th class="n">Street incidences</th>
                  <th class="n">Distinct names</th><th class="n">Founded %</th><th class="n">Width %</th></tr></thead>
                <tbody>
                  {rows.map((c) => (
                    <tr key={c.code}>
                      <td><a href={`#/country/${c.code}`}>{c.name}</a> <span class="muted">{c.code}</span></td>
                      <td class="n num">{fmt(c.cities)}</td>
                      <td class="n num">{fmt(c.total_city_streets)}</td>
                      <td class="n num">{fmt(c.unique_norm_streets)}</td>
                      <td class="n num">{fmt(c.founded_coverage, 1)}</td>
                      <td class="n num">{fmt(c.width_coverage, 1)}</td>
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
