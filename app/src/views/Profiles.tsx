import { useEffect, useMemo, useState } from 'preact/hooks';
import {
  loadCitiesMid, loadCountryCities, loadSummary, loadCountriesFull, loadConcepts, loadFootprint, lookupName, loadNameShard,
  loadNameCategory, loadCategoriesSummary, loadUsStates, loadCityQualitySummary,
  type CityRow, type NameRow, type SlimSummary, type CountryFull, type ConceptsData,
  type CategoriesSummary, type CategoryEntry, type UsState, type CityQualitySummary,
} from '../data/client';
import { splitUsStates, setSplitUsStates } from '../lib/usStates';
import { categoryLabel, isConfident } from '../lib/categories';
import { fmt, PageHead, Skeleton } from '../components/ui';
import { MetricSource } from '../components/MetricSource';
import { CityQualityPanel } from '../components/CityQualityPanel';
import { metricById, countryMetricById, formatMetricValue, NO_DATA } from '../lib/metrics';
import { percentileLabel, similarCities, neighbors, histogram, toCsv } from '../lib/logic';
import { addToCompare, isInCompare, removeFromCompare } from '../lib/compare';

/* ---------- shared bits ---------- */

function PctMeter({ label, pct }: { label: string; pct: number | null | undefined }) {
  if (pct == null) return null;
  return (
    <div class="pct-meter">
      <div class="pct-meter-head"><span>{label}</span><span class="num">{percentileLabel(pct)}</span></div>
      <div class="meter" role="img" aria-label={`${label}: ${percentileLabel(pct)}`}>
        <i style={{ width: `${Math.max(1, Math.min(100, pct))}%` }} />
      </div>
    </div>
  );
}

function MetricCard({ k, v, note, pctWorld, pctCountry, countryName }: {
  k: string; v: string; note?: string;
  pctWorld?: number | null; pctCountry?: number | null; countryName?: string;
}) {
  const missing = v === NO_DATA;
  return (
    <div class="kv metric-card">
      <div class="k">{k}</div>
      <div class={missing ? 'v no-data' : 'v num'}>{v}</div>
      {note && <div class="note">{note}</div>}
      <PctMeter label="Worldwide" pct={pctWorld} />
      {countryName && <PctMeter label={`In ${countryName}`} pct={pctCountry} />}
    </div>
  );
}

function download(filename: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function ShareButton() {
  const [copied, setCopied] = useState(false);
  return (
    <button class="btn" onClick={async () => {
      try { await navigator.clipboard.writeText(location.href); setCopied(true); setTimeout(() => setCopied(false), 1800); }
      catch { /* clipboard unavailable */ }
    }}>{copied ? 'Link copied ✓' : 'Copy share link'}</button>
  );
}

const num = (v: unknown): number | null => (v == null || Number.isNaN(Number(v)) ? null : Number(v));

/* ---------- city ---------- */

export function CityProfile({ cc, slug }: { cc: string; slug: string }) {
  const [cities, setCities] = useState<CityRow[] | null>(null);
  const [mid, setMid] = useState<CityRow[] | null>(null);
  const [summary, setSummary] = useState<SlimSummary | null>(null);
  const [full, setFull] = useState<CountryFull[] | null>(null);
  const [qualitySummary, setQualitySummary] = useState<CityQualitySummary | null>(null);
  const [inCompare, setInCompare] = useState(() => isInCompare(`${cc}/${slug}`));
  const [compareMsg, setCompareMsg] = useState('');
  useEffect(() => {
    loadCountryCities(cc).then(setCities).catch(() => setCities([]));
    loadCitiesMid().then(setMid).catch(() => setMid([]));
    loadSummary().then(setSummary).catch(() => {});
    loadCountriesFull().then(setFull).catch(() => {});
    loadCityQualitySummary().then(setQualitySummary).catch(() => {});
    setInCompare(isInCompare(`${cc}/${slug}`));
  }, [cc, slug]);

  const city = cities?.find((c) => c.cc === cc && c.slug === slug);
  const country = summary?.countries.find((c) => c.code === cc);
  const countryFull = full?.find((c) => c.code === cc);
  const similar = useMemo(() => (city && mid ? similarCities(city, mid, 6) : []), [city, mid]);
  const near = useMemo(() => (city && mid ? neighbors(city, mid, 6) : []), [city, mid]);

  if (!cities) return <main><div class="wrap page-head"><Skeleton lines={6} /></div></main>;
  if (!city) return (
    <main><PageHead eyebrow="City" title="Not found">
      No city “{slug}” in {cc}. <a href="#/cities">Browse city rankings</a> or search above.
    </PageHead></main>
  );

  const id = `${cc}/${slug}`;
  const common = (city.sample_common as [string, string, number][] | undefined) ?? [];
  const unique = (city.sample_unique as string[] | undefined) ?? [];
  const bbox = countryFull?.bbox;
  const sameCountry = cities.filter((c) => c.cc === cc);

  return (
    <main>
      <PageHead eyebrow={`City · ${country?.name ?? cc}${city.region ? ` · ${city.region}` : ''}`} title={String(city.name)}>
        {city.local && city.local !== city.name && <span dir="auto">{String(city.local)} · </span>}
        Rarity <strong class="num">{fmt(num(city.rarity), 1)}</strong> — {percentileLabel(num(city.rarity_pct_country) ?? 50)} in {country?.name ?? cc},{' '}
        {percentileLabel(num(city.rarity_pct_world) ?? 50)} worldwide.
        {Number(city.streets) < 500 && ' Small street count: treat the score gently — tiny places look original by construction.'}
      </PageHead>
      <div class="wrap profile-grid">
        <div class="profile-main">
          <div class="panel rarity-hero">
            <div>
              <div class="k">Name rarity (0–100)</div>
              <div class="rarity-big num">{fmt(num(city.rarity), 1)}</div>
              <p class="muted" style={{ margin: 0 }}>
                How unusual this city’s street names are <em>within {country?.name ?? cc}</em>:
                a name shared by n cities scores 1/√n. Length-weighted rarity: {fmt(num(city.rarity_len), 1)}.
                Boulevard cliché gap: {fmt(num(city.cliche_gap), 1)} (positive = long streets carry more generic names).
              </p>
            </div>
            <div class="rarity-meters">
              <PctMeter label={`In ${country?.name ?? cc}`} pct={num(city.rarity_pct_country)} />
              <PctMeter label="Worldwide" pct={num(city.rarity_pct_world)} />
            </div>
          </div>

          <div class="kv-grid">
            <MetricCard k="Streets" v={fmt(num(city.streets))}
              note={`${fmt(num(city.exclusive), 1)}% exclusive to this city`}
              pctWorld={num(city.streets_pct_world)} pctCountry={num(city.streets_pct_country)} countryName={country?.name} />
            <MetricCard k="Exclusive names" v={formatMetricValue(metricById('exclusive'), num(city.exclusive))}
              note="found in no other city in the country"
              pctWorld={num(city.exclusive_pct_world)} pctCountry={num(city.exclusive_pct_country)} countryName={country?.name} />
            <MetricCard k="Numbered names" v={formatMetricValue(metricById('numbered'), num(city.numbered))}
              note="share of names that are numbers"
              pctWorld={num(city.numbered_pct_world)} pctCountry={num(city.numbered_pct_country)} countryName={country?.name} />
            <MetricCard k="Median street length" v={formatMetricValue(metricById('median_street_m'), num(city.median_street_m))}
              note={country ? `${country.name} median: ${fmt(country.median_street_m)} m` : undefined}
              pctWorld={num(city.median_street_m_pct_world)} pctCountry={num(city.median_street_m_pct_country)} countryName={country?.name} />
            <MetricCard k="Mean street width" v={formatMetricValue(metricById('mean_width'), num(city.mean_width))}
              note={`Microsoft ML detections${city.wide_pct != null ? ` · ${fmt(num(city.wide_pct), 1)}% wide arterials (≥14 m)` : ''}`}
              pctWorld={num(city.mean_width_pct_world)} pctCountry={num(city.mean_width_pct_country)} countryName={country?.name} />
            <MetricCard k="Population" v={formatMetricValue(metricById('pop'), num(city.pop))}
              note={city.density ? `${fmt(num(city.density))} people / km² of built-up area` : undefined}
              pctWorld={num(city.pop_pct_world)} pctCountry={num(city.pop_pct_country)} countryName={country?.name} />
            <MetricCard k="Built-up area" v={formatMetricValue(metricById('built_area'), num(city.built_area))}
              note={city.built_share != null ? `${fmt(num(city.built_share), 1)}% of the municipal area is actively built up` : undefined}
              pctWorld={num(city.built_area_pct_world)} pctCountry={num(city.built_area_pct_country)} countryName={country?.name} />
            <MetricCard k="Founded" v={city.founded ? String(city.founded) : NO_DATA}
              note={city.founded ? 'Wikidata inception / earliest record' : 'no founding year in Wikidata for this city'} />
          </div>
          <MetricSource metric={metricById('rarity')} manifest={summary?.manifest} />
          <MetricSource metric={metricById('mean_width')} manifest={summary?.manifest} />
          <MetricSource metric={metricById('founded')} manifest={summary?.manifest} />

          <CityQualityPanel
            city={city}
            countryCtx={qualitySummary?.countries?.[cc] ?? null}
            countryName={country?.name}
            fallbackCountryCities={country?.cities ?? sameCountry.length}
          />

          <div class="two-col">
            <div class="panel">
              <h3>Shared with everyone</h3>
              <p class="muted small">This city’s most repeated names — click to follow one across the world.</p>
              <p>{common.map(([name, key, n]) => (
                <a key={key} dir="auto" class="chip" href={`#/name/${encodeURIComponent(key)}`}>
                  {name} · {fmt(n)} cities
                </a>
              ))}</p>
            </div>
            <div class="panel">
              <h3>Only here</h3>
              <p class="muted small">Sample of names found in no other {country?.name ?? cc} city. Single-city names aren’t in the search index yet.</p>
              <p>{unique.map((n) => <span key={n} dir="auto" class="chip static">{n}</span>)}</p>
            </div>
          </div>

          <div class="two-col">
            <div class="panel">
              <h3>Similar cities</h3>
              <p class="muted small">Closest in rarity, exclusivity, numbering, size, length and width.</p>
              <ul class="link-list">
                {similar.map((c) => (
                  <li key={`${c.cc}/${c.slug}`}>
                    <a href={`#/city/${c.cc}/${c.slug}`}>{String(c.name)}</a>
                    <span class="muted"> {String(c.cc)} · rarity {fmt(num(c.rarity), 1)} · {fmt(num(c.streets))} streets</span>
                  </li>
                ))}
              </ul>
            </div>
            <div class="panel">
              <h3>Geographic neighbours</h3>
              <p class="muted small">Nearest measured cities, any country.</p>
              <ul class="link-list">
                {near.map(({ city: c, km }) => (
                  <li key={`${c.cc}/${c.slug}`}>
                    <a href={`#/city/${c.cc}/${c.slug}`}>{String(c.name)}</a>
                    <span class="muted"> {String(c.cc)} · {fmt(km)} km · rarity {fmt(num(c.rarity), 1)}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>

        <aside class="profile-side">
          <div class="panel">
            <h3>Where</h3>
            {bbox ? (
              <svg viewBox="0 0 260 200" class="locator" role="img" aria-label={`Locator map of ${city.name} within ${country?.name ?? cc}`}>
                <rect x="4" y="4" width="252" height="192" rx="10" class="locator-bg" />
                {sameCountry.map((c) => {
                  const px = 4 + ((Number(c.lon) - bbox[0]) / Math.max(0.01, bbox[2] - bbox[0])) * 252;
                  const py = 196 - ((Number(c.lat) - bbox[1]) / Math.max(0.01, bbox[3] - bbox[1])) * 192;
                  if (px < 0 || px > 260 || py < 0 || py > 200) return null;
                  return <circle key={String(c.slug)} cx={px} cy={py} r="1.6" class="locator-dot" />;
                })}
                <circle
                  cx={4 + ((Number(city.lon) - bbox[0]) / Math.max(0.01, bbox[2] - bbox[0])) * 252}
                  cy={196 - ((Number(city.lat) - bbox[1]) / Math.max(0.01, bbox[3] - bbox[1])) * 192}
                  r="5" class="locator-here" />
              </svg>
            ) : <Skeleton lines={3} />}
            <p class="muted small">
              {fmt(num(city.lat), 2)}°, {fmt(num(city.lon), 2)}° · dots are measured cities in {country?.name ?? cc}.
              See it on the <a href="#/atlas">Atlas</a>.
            </p>
          </div>
          <div class="panel actions">
            <button class="btn primary" onClick={() => {
              if (inCompare) { removeFromCompare(id); setInCompare(false); setCompareMsg(''); }
              else {
                const res = addToCompare(id);
                if (res.ok) { setInCompare(true); setCompareMsg(''); }
                else setCompareMsg('Comparison is full (4 cities). Remove one from the tray below.');
              }
            }}>{inCompare ? '✓ In comparison — remove' : '+ Add to compare'}</button>
            {compareMsg && <p class="muted small" role="status">{compareMsg}</p>}
            <ShareButton />
            <button class="btn" onClick={() => download(`${cc}-${slug}.json`, JSON.stringify(city, null, 2), 'application/json')}>Download JSON</button>
            <button class="btn" onClick={() => download(`${cc}-${slug}.csv`, toCsv([Object.fromEntries(Object.entries(city).map(([k, v]) => [k, Array.isArray(v) ? JSON.stringify(v) : v]))]), 'text/csv')}>Download CSV</button>
            <a class="btn" href={`#/country/${cc}`}>More in {country?.name ?? cc}</a>
          </div>
        </aside>
      </div>
    </main>
  );
}

/* ---------- country ---------- */

function corrText(label: string, r: number | null | undefined, positive: string, negative: string): string | null {
  if (r == null || Math.abs(r) < 0.15) return null;
  const strength = Math.abs(r) >= 0.5 ? 'Strongly' : Math.abs(r) >= 0.3 ? 'Clearly' : 'Mildly';
  return `${strength}: ${r > 0 ? positive : negative} (Spearman ρ = ${r.toFixed(2)}).`;
}

export function CountryProfile({ cc }: { cc: string }) {
  const [summary, setSummary] = useState<SlimSummary | null>(null);
  const [full, setFull] = useState<CountryFull[] | null>(null);
  const [cities, setCities] = useState<CityRow[] | null>(null);
  const [concepts, setConcepts] = useState<ConceptsData | null>(null);
  const [usStates, setUsStates] = useState<UsState[] | null>(null);
  const [splitUs, setSplitUs] = useState(() => splitUsStates());
  const [sort, setSort] = useState<'rarity' | 'streets' | 'name'>('rarity');
  const [dir, setDir] = useState<1 | -1>(-1);
  useEffect(() => {
    loadSummary().then(setSummary).catch(() => {});
    loadCountriesFull().then(setFull).catch(() => {});
    loadCountryCities(cc).then(setCities).catch(() => setCities([]));
    loadConcepts().then(setConcepts).catch(() => {});
    if (cc === 'US') loadUsStates().then((d) => setUsStates(d.states)).catch(() => {});
  }, [cc]);

  const country = summary?.countries.find((c) => c.code === cc);
  const cf = full?.find((c) => c.code === cc);
  const mine = useMemo(() => cities ?? [], [cities]);
  const big = useMemo(() => mine.filter((c) => Number(c.streets) >= 500), [mine]);
  const hist = useMemo(() => histogram(mine.map((c) => num(c.rarity_state)), 20, 0, 100), [mine]);
  const table = useMemo(() => {
    const rows = [...mine];
    rows.sort((a, b) => {
      const va = sort === 'name' ? String(a.name) : Number(a[sort]);
      const vb = sort === 'name' ? String(b.name) : Number(b[sort]);
      return (va < vb ? -1 : va > vb ? 1 : 0) * dir;
    });
    return rows.slice(0, 25);
  }, [mine, sort, dir]);
  const rank = useMemo(() => {
    if (!summary || !country) return null;
    const sorted = summary.countries.filter((c) => !c.benchmark).sort((a, b) => b.median_rarity - a.median_rarity);
    return { pos: sorted.findIndex((c) => c.code === cc) + 1, of: sorted.length };
  }, [summary, country, cc]);
  const dna = concepts?.country_profiles.find((p) => p.code === cc);
  const gender = concepts?.gender.find((g) => g.code === cc);
  const themeMeta = concepts?.themes_meta ?? [];

  if (!summary) return <main><div class="wrap page-head"><Skeleton lines={6} /></div></main>;
  if (!country) return <main><PageHead eyebrow="Country" title="Not found">No country “{cc}” in the dataset.</PageHead></main>;

  const maxHist = Math.max(...hist.map((h) => h.count), 1);
  const correlations = cf ? [
    corrText('built', cf.correlations.built_area_rarity, 'bigger built-up cities have more original names', 'bigger built-up cities have more generic names'),
    corrText('founded', cf.correlations.founded_rarity, 'newer cities have more original names', 'older cities have more original names'),
    corrText('width', cf.correlations.width_rarity, 'wider-street cities have more original names', 'wider-street cities have more generic names'),
    corrText('lenwidth', cf.correlations.len_width, 'longer streets tend to be wider', 'longer streets tend to be narrower'),
  ].filter(Boolean) as string[] : [];
  const scaling = cf?.scaling?.streets_vs_built_area;

  return (
    <main>
      <PageHead eyebrow={`Country · ${cc}${country.benchmark ? ' · benchmark' : ''}`} title={country.name}>
        {fmt(country.cities)} cities · median rarity <strong class="num">{fmt(country.median_rarity, 1)}</strong>
        {rank && !country.benchmark && <> — ranked <strong>#{rank.pos} of {rank.of}</strong> countries by median rarity</>}.
        {' '}{fmt(country.mean_exclusive, 1)}% of names are exclusive to one city on average.
        Rarity is within-country, so small or linguistically isolated countries score high by construction.
      </PageHead>
      <div class="wrap profile-grid">
        <div class="profile-main">
          <div class="kv-grid">
            <MetricCard k="Median rarity" v={fmt(country.median_rarity, 1)} note="within-country measure" />
            <MetricCard k="Numbered names" v={`${fmt(country.mean_numbered, 1)}%`} note="mean across cities" />
            <MetricCard k="Median street" v={`${fmt(country.median_street_m)} m`} note={cf ? `mean ${fmt(cf.mean_street_m)} m` : undefined} />
            <MetricCard k="Median width" v={formatMetricValue(countryMetricById('median_width'), country.median_width)} note="Microsoft ML detections" />
            {cf && <MetricCard k="Distinct names" v={fmt(cf.unique_norm_streets)} note={`${fmt(cf.pure_exclusive_streets)} in exactly one city`} />}
            {cf && <MetricCard k="Founding years" v={`${fmt(cf.founded_coverage, 0)}%`} note={cf.median_founded ? `of cities · median founded ${cf.median_founded}` : 'of cities covered'} />}
          </div>
          <MetricSource metric={countryMetricById('median_rarity')} manifest={summary.manifest} />
          <MetricSource metric={countryMetricById('median_width')} manifest={summary.manifest} />

          {cc === 'US' && (
            <div class="panel">
              <h3>Split the United States into states</h3>
              <p class="muted small">
                Optional view: treat the 50 states and DC as separate units, like
                countries, in rankings, comparisons and search. Each state is
                scored within itself, exactly like a country.
              </p>
              <button type="button" class={splitUs ? 'chip chip-active' : 'chip'}
                aria-pressed={splitUs}
                onClick={() => { const on = !splitUs; setSplitUs(on); setSplitUsStates(on); }}>
                {splitUs ? 'States split: on' : 'States split: off'}
              </button>
              {splitUs && (
                <p class="muted small" style={{ marginTop: 8 }}>
                  Rankings now list states instead of the US as one unit —{' '}
                  <a href="#/cities?us=states">see the comparison table</a>, or open a state:
                </p>
              )}
              {splitUs && usStates && (
                <div>
                  {usStates.map((st) => (
                    <a key={st.code} class="chip" href={`#/state/${st.code}`}>
                      {st.name} · {fmt(st.cities)}
                    </a>
                  ))}
                </div>
              )}
            </div>
          )}

          <div class="panel">
            <h3>How rarity is distributed</h3>
            <p class="muted small">{fmt(mine.length)} cities, rarity 0 (every name repeated) to 100 (every name unique). Median {fmt(country.median_rarity, 1)}.</p>
            {!cities ? <Skeleton lines={4} /> : (
              <svg viewBox="0 0 720 190" class="histogram" role="img" aria-label={`Histogram of city rarity in ${country.name}`}>
                {hist.map((h, i) => (
                  <rect key={i} x={30 + i * 34} y={160 - (h.count / maxHist) * 140} width="30"
                        height={(h.count / maxHist) * 140} class="hist-bar">
                    <title>{h.lo}–{h.hi}: {h.count} cities</title>
                  </rect>
                ))}
                {[0, 25, 50, 75, 100].map((v) => (
                  <text key={v} x={30 + (v / 5) * 34} y={180} class="axis-label" textAnchor="middle">{v}</text>
                ))}
              </svg>
            )}
          </div>

          <div class="panel">
            <h3>The national clichés</h3>
            <p class="muted small">Most repeated street names, with the share of cities that have them.</p>
            <div class="cliche-list">
              {(cf?.top_shared ?? country.top_shared.map(([name, n]) => ({ key: name.toLowerCase(), name, n_cities: n ?? 0, pct_cities: country.cities ? (n ?? 0) / country.cities * 100 : 0 }))).slice(0, 10).map((t) => (
                <a key={t.key} class="cliche-row" href={`#/name/${encodeURIComponent(t.key)}`}>
                  <span dir="auto" class="cliche-name">{t.name}</span>
                  <span class="cliche-track"><i style={{ width: `${Math.min(100, t.pct_cities)}%` }} /></span>
                  <span class="num muted">{fmt(t.n_cities)} cities · {fmt(t.pct_cities, 1)}%</span>
                </a>
              ))}
            </div>
          </div>

          {dna && (
            <div class="panel">
              <h3>Theme DNA</h3>
              <p class="muted small">
                What the top street names commemorate (Wikidata-linked; {fmt(dna.classified_pct, 0)}% of the top 250 classified).
                Dominant theme: <strong>{themeMeta.find((t) => t.id === dna.dominant_theme)?.label ?? dna.dominant_theme}</strong>.
              </p>
              <div class="dna">
                {themeMeta.map((t) => (
                  <div class="dna-row" key={t.id}>
                    <span class="dna-label">{t.label}</span>
                    <span class="dna-track"><i style={{ width: `${dna.theme_shares[t.id] ?? 0}%`, background: t.color }} /></span>
                    <span class="num muted">{fmt(dna.theme_shares[t.id] ?? 0, 1)}%</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {gender && gender.n_humans >= 10 && (
            <div class="panel">
              <h3>Who gets remembered</h3>
              <p class="muted small">
                Of {fmt(gender.n_humans)} commemorated people among top names, {fmt(gender.n_female)} are women
                ({fmt(gender.female_pct, 1)}%; {fmt(gender.weighted_female_pct, 1)}% weighted by how many cities carry the name).
                Gender is known for top-250 names only.
              </p>
              <div class="two-col">
                <div>
                  <h4>Most honoured women</h4>
                  <ul class="link-list">{gender.top_women.slice(0, 4).map((w) => <li key={w.qid}><span dir="auto">{w.name}</span> <span class="muted">· {fmt(w.n)} cities</span></li>)}</ul>
                </div>
                <div>
                  <h4>Most honoured men</h4>
                  <ul class="link-list">{gender.top_men.slice(0, 4).map((w) => <li key={w.qid}><span dir="auto">{w.name}</span> <span class="muted">· {fmt(w.n)} cities</span></li>)}</ul>
                </div>
              </div>
            </div>
          )}

          {(scaling || correlations.length > 0) && (
            <div class="panel">
              <h3>Patterns in plain language</h3>
              {scaling && (
                <p class="muted">
                  Street count grows with built-up area to the power {scaling.exponent.toFixed(2)}
                  {scaling.exponent < 1 ? ' — bigger cities add streets slower than they add land' : ' — bigger cities add streets faster than land'}
                  {' '}(fit r = {scaling.r.toFixed(2)}).
                </p>
              )}
              <ul class="link-list">{correlations.map((c) => <li key={c}>{c}</li>)}</ul>
              {cf && <p class="muted small">In {fmt(cf.pct_longer_more_generic, 0)}% of cities, longer streets carry more generic names than short ones.</p>}
            </div>
          )}

          <div class="panel" style={{ padding: 8, overflowX: 'auto' }}>
            <h3 style={{ padding: '14px 14px 6px' }}>Cities</h3>
            <p class="muted small" style={{ padding: '0 14px' }}>
              Showing 25 of {fmt(mine.length)}. Rankings are fairer at 500+ streets ({fmt(big.length)} cities here qualify).
            </p>
            {!cities ? <Skeleton lines={6} /> : (
              <table class="data">
                <thead><tr>
                  {([['name', 'City'], ['streets', 'Streets'], ['rarity', 'Rarity']] as const).map(([key, label]) => (
                    <th key={key} class={key === 'name' ? '' : 'n'}>
                      <button class="th-sort" onClick={() => { if (sort === key) setDir(dir === 1 ? -1 : 1); else { setSort(key); setDir(key === 'name' ? 1 : -1); } }}
                              aria-label={`Sort by ${label}`}>{label}{sort === key ? (dir === -1 ? ' ↓' : ' ↑') : ''}</button>
                    </th>
                  ))}
                  <th class="n">Exclusive %</th><th class="n">Numbered %</th>
                </tr></thead>
                <tbody>
                  {table.map((c) => (
                    <tr key={String(c.slug)}>
                      <td><a href={`#/city/${cc}/${c.slug}`}>{String(c.name)}</a></td>
                      <td class="n num">{fmt(num(c.streets))}</td>
                      <td class="n num">{fmt(num(c.rarity_state), 1)}</td>
                      <td class="n num">{fmt(num(c.rarity_us), 1)}</td>
                      <td class="n num">{fmt(num(c.exclusive_state), 1)}</td>
                      <td class="n num">{fmt(num(c.numbered), 1)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>

        <aside class="profile-side">
          {cf && (
            <div class="panel">
              <h3>Extremes</h3>
              <ul class="link-list">
                <li>Most original: <strong>{cf.most_unique_city.name}</strong> <span class="muted">rarity {fmt(cf.most_unique_city.score_sqrt, 1)} · {fmt(cf.most_unique_city.streets)} streets</span></li>
                <li>Most generic: <strong>{cf.most_generic_city.name}</strong> <span class="muted">rarity {fmt(cf.most_generic_city.score_sqrt, 1)} · {fmt(cf.most_generic_city.streets)} streets</span></li>
                {cf.widest_city && <li>Widest streets: <strong>{cf.widest_city.name}</strong> <span class="muted">{fmt(cf.widest_city.mean_width_m, 1)} m mean (ML)</span></li>}
                {cf.narrowest_city && <li>Narrowest: <strong>{cf.narrowest_city.name}</strong> <span class="muted">{fmt(cf.narrowest_city.mean_width_m, 1)} m mean (ML)</span></li>}
              </ul>
            </div>
          )}
          <div class="panel actions">
            <ShareButton />
            <a class="btn" href={`#/lab?cc=${cc}&min=500`}>Explore {country.name} in the Lab</a>
            <a class="btn" href="#/atlas">Back to the Atlas</a>
          </div>
        </aside>
      </div>
    </main>
  );
}


/* ---------- US state (optional split view) ---------- */

export function StateProfile({ code }: { code: string }) {
  const [states, setStates] = useState<UsState[] | null>(null);
  const [cities, setCities] = useState<CityRow[] | null>(null);
  const [summary, setSummary] = useState<SlimSummary | null>(null);
  useEffect(() => {
    loadUsStates().then((d) => setStates(d.states)).catch(() => setStates([]));
    loadCountryCities('US').then(setCities).catch(() => setCities([]));
    loadSummary().then(setSummary).catch(() => {});
  }, [code]);

  const st = states?.find((x) => x.code === code);
  const mine = useMemo(() => {
    if (!st) return [];
    const scores = new Map(st.city_scores.map(([slug, rarity, exclusive, rarityUs]) =>
      [slug, { rarity, exclusive, rarityUs }]));
    return (cities ?? []).filter((c) => c.region === st.name).map((c) => {
      const sc = scores.get(String(c.slug));
      return sc ? { ...c, rarity_state: sc.rarity, exclusive_state: sc.exclusive,
        rarity_us: sc.rarityUs } : c;
    });
  }, [cities, st]);
  const hist = useMemo(() => histogram(mine.map((c) => num(c.rarity_state)), 20, 0, 100), [mine]);
  const table = useMemo(
    () => [...mine].sort((a, b) => Number(b.rarity_state) - Number(a.rarity_state)).slice(0, 25),
    [mine],
  );
  const rankStates = useMemo(() => {
    if (!states || !st) return null;
    const sorted = [...states].sort((a, b) => b.median_rarity - a.median_rarity);
    return { pos: sorted.findIndex((x) => x.code === code) + 1, of: sorted.length };
  }, [states, st, code]);
  const rankCountries = useMemo(() => {
    if (!summary || !st) return null;
    const units = summary.countries.filter(
      (c) => !c.benchmark && c.code !== 'US' && c.cities >= 20);
    const pos = units.filter((c) => c.median_rarity > st.median_rarity).length + 1;
    return { pos, of: units.length + 1 };
  }, [summary, st]);

  if (!states) return <main><div class="wrap page-head"><Skeleton lines={6} /></div></main>;
  if (!st) return (
    <main><PageHead eyebrow="US state" title="Not found">
      No state “{code}” in the dataset. <a href="#/country/US">Back to the United States</a>.
    </PageHead></main>
  );
  const maxHist = Math.max(...hist.map((h) => h.count), 1);

  return (
    <main>
      <PageHead eyebrow={`US state · ${st.code}`} title={st.name}>
        {fmt(st.cities)} cities · median rarity <strong class="num">{fmt(st.median_rarity, 1)}</strong>
        {rankStates && <> — ranked <strong>#{rankStates.pos} of {rankStates.of}</strong> US states</>}
        {rankCountries && <>, and would sit <strong>#{rankCountries.pos} of {rankCountries.of}</strong> if
        listed alongside countries with at least 20 cities (US itself excluded)</>}.
        {' '}Rarity is recomputed inside {st.name}, exactly as for a country:
        a name shared by n of its cities weighs 1/√n. The same cities score a
        median of {fmt(st.median_rarity_us, 1)} when measured within the whole US.
        {st.cities < 20 && <> With only {fmt(st.cities)} cities this is a small
        sample — treat the score as a sketch, and note it is filtered out of
        comparison tables like small countries.</>}
      </PageHead>
      <div class="wrap profile-grid">
        <div class="profile-main">
          <div class="kv-grid">
            <MetricCard k="Median rarity" v={fmt(st.median_rarity, 1)} note={`within ${st.name} · ${fmt(st.median_rarity_us, 1)} within the US`} />
            <MetricCard k="Numbered names" v={`${fmt(st.mean_numbered, 1)}%`} note="mean across cities" />
            <MetricCard k="Median street" v={`${fmt(st.median_street_m)} m`} note={`mean ${fmt(st.mean_street_m)} m`} />
            <MetricCard k="Median width" v={formatMetricValue(countryMetricById('median_width'), st.median_width)} note="Microsoft ML detections" />
            <MetricCard k="Distinct names" v={fmt(st.unique_norm_streets)} note="shared forms present + single-city names" />
            <MetricCard k="Founding years" v={`${fmt(st.founded_coverage, 0)}%`} note={st.median_founded ? `of cities · median founded ${st.median_founded}` : 'of cities covered'} />
          </div>
          {summary && <MetricSource metric={countryMetricById('median_rarity')} manifest={summary.manifest} />}

          <div class="panel">
            <h3>How rarity is distributed</h3>
            <p class="muted small">{fmt(mine.length)} cities, within-state rarity 0 (every name repeated) to 100 (every name unique). Median {fmt(st.median_rarity, 1)}.</p>
            {!cities ? <Skeleton lines={4} /> : (
              <svg viewBox="0 0 720 190" class="histogram" role="img" aria-label={`Histogram of city rarity in ${st.name}`}>
                {hist.map((h, i) => (
                  <rect key={i} x={30 + i * 34} y={160 - (h.count / maxHist) * 140} width="30"
                        height={(h.count / maxHist) * 140} class="hist-bar">
                    <title>{h.lo}–{h.hi}: {h.count} cities</title>
                  </rect>
                ))}
                {[0, 25, 50, 75, 100].map((v) => (
                  <text key={v} x={30 + (v / 5) * 34} y={180} class="axis-label" textAnchor="middle">{v}</text>
                ))}
              </svg>
            )}
          </div>

          <div class="panel">
            <h3>The state clichés</h3>
            <p class="muted small">Most repeated street names in {st.name}, with the share of its cities that have them.</p>
            <div class="cliche-list">
              {st.top_shared.slice(0, 10).map((t) => (
                <a key={t.key} class="cliche-row" href={`#/name/${encodeURIComponent(t.key)}`}>
                  <span dir="auto" class="cliche-name">{t.name}</span>
                  <span class="cliche-track"><i style={{ width: `${Math.min(100, t.pct_cities)}%` }} /></span>
                  <span class="num muted">{fmt(t.n_cities)} cities · {fmt(t.pct_cities, 1)}%</span>
                </a>
              ))}
            </div>
          </div>

          {st.categories.length > 0 && (
            <div class="panel">
              <h3>Name categories</h3>
              <p class="muted small">
                What the state’s repeated names refer to (Gemini-classified, confident
                labels only, weighted by city incidences).
              </p>
              <div class="dna">
                {st.categories.map((c) => (
                  <div class="dna-row" key={c.id}>
                    <span class="dna-label">{c.label}</span>
                    <span class="dna-track"><i style={{ width: `${c.share_pct}%`, background: c.color }} /></span>
                    <span class="num muted">{fmt(c.share_pct, 1)}%</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div class="panel" style={{ padding: 8, overflowX: 'auto' }}>
            <h3 style={{ padding: '14px 14px 6px' }}>Most original cities</h3>
            <p class="muted small" style={{ padding: '0 14px' }}>
              Top {fmt(table.length)} of {fmt(mine.length)} cities by within-state rarity
              (the within-US score is shown alongside).
            </p>
            {!cities ? <Skeleton lines={6} /> : (
              <table class="data">
                <thead><tr><th>City</th><th class="n">Streets</th><th class="n">Rarity in state</th>
                  <th class="n">Rarity in US</th><th class="n">Exclusive %</th><th class="n">Numbered %</th></tr></thead>
                <tbody>
                  {table.map((c) => (
                    <tr key={String(c.slug)}>
                      <td><a href={`#/city/US/${c.slug}`}>{String(c.name)}</a></td>
                      <td class="n num">{fmt(num(c.streets))}</td>
                      <td class="n num">{fmt(num(c.rarity_state), 1)}</td>
                      <td class="n num">{fmt(num(c.rarity_us), 1)}</td>
                      <td class="n num">{fmt(num(c.exclusive_state), 1)}</td>
                      <td class="n num">{fmt(num(c.numbered), 1)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>

        <aside class="profile-side">
          <div class="panel">
            <h3>Extremes</h3>
            <ul class="link-list">
              <li>Most original: <a href={`#/city/US/${st.most_unique_city.slug}`}><strong>{st.most_unique_city.name}</strong></a>{' '}
                <span class="muted">within-state rarity {fmt(st.most_unique_city.score_sqrt, 1)} ({fmt(st.most_unique_city.score_us, 1)} within the US) · {fmt(st.most_unique_city.streets)} streets</span></li>
              <li>Most generic: <a href={`#/city/US/${st.most_generic_city.slug}`}><strong>{st.most_generic_city.name}</strong></a>{' '}
                <span class="muted">within-state rarity {fmt(st.most_generic_city.score_sqrt, 1)} ({fmt(st.most_generic_city.score_us, 1)} within the US) · {fmt(st.most_generic_city.streets)} streets</span></li>
            </ul>
          </div>
          <div class="panel">
            <h3>Other states</h3>
            <div>
              {(states ?? []).filter((x) => x.code !== code).slice(0, 12).map((x) => (
                <a key={x.code} class="chip" href={`#/state/${x.code}`}>{x.name}</a>
              ))}
            </div>
          </div>
          <div class="panel actions">
            <ShareButton />
            <a class="btn" href="#/cities?us=states">Compare states &amp; countries</a>
            <a class="btn" href="#/country/US">United States as one unit</a>
          </div>
        </aside>
      </div>
    </main>
  );
}

/* ---------- name + concept ---------- */

function WorldDots({ points, label }: { points: [number, number][]; label: string }) {
  const W = 1060, H = 460;
  const x = (lon: number) => ((lon + 180) / 360) * W;
  const y = (lat: number) => ((90 - lat) / 180) * H;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} class="footprint" role="img" aria-label={label}>
      {[-60, -30, 0, 30, 60].map((lat) => (
        <line key={lat} x1={0} x2={W} y1={y(lat)} y2={y(lat)} stroke="#1a2634" strokeDasharray="2 6" />
      ))}
      {points.map(([lat, lon], i) => (
        <circle key={i} cx={x(lon)} cy={y(lat)} r="2.4" class="footprint-dot" />
      ))}
    </svg>
  );
}

export function NameProfile({ nameKey }: { nameKey: string }) {
  const [row, setRow] = useState<NameRow | null | undefined>(undefined);
  const [points, setPoints] = useState<[number, number][]>([]);
  const [related, setRelated] = useState<NameRow[]>([]);
  const [conceptId, setConceptId] = useState<string | null>(null);
  const [summary, setSummary] = useState<SlimSummary | null>(null);
  const [category, setCategory] = useState<CategoryEntry | null>(null);
  const [catSummary, setCatSummary] = useState<CategoriesSummary | null>(null);
  useEffect(() => {
    setRow(undefined); setPoints([]); setRelated([]); setConceptId(null);
    setCategory(null);
    loadNameCategory(nameKey).then(setCategory).catch(() => {});
    loadCategoriesSummary().then(setCatSummary).catch(() => {});
    lookupName(nameKey).then(setRow).catch(() => setRow(null));
    loadFootprint(nameKey).then(setPoints).catch(() => {});
    loadNameShard(nameKey).then((shard) => {
      const prefix = nameKey.toLowerCase().slice(0, 4);
      setRelated(shard.filter((r) => r[0] !== nameKey.toLowerCase() && r[0].startsWith(prefix)).slice(0, 8));
    }).catch(() => {});
    loadConcepts().then((data) => {
      const hit = data.concepts.find((c) => c.variants.some((v) => v[2] === nameKey.toLowerCase()));
      if (hit) setConceptId(hit.id);
    }).catch(() => {});
    loadSummary().then(setSummary).catch(() => {});
  }, [nameKey]);

  if (row === undefined) return <main><div class="wrap page-head"><Skeleton lines={5} /></div></main>;
  if (!row) return (
    <main><PageHead eyebrow="Street name" title={nameKey}>
      This exact normalized name is not in the shared-name index — it may be unique to one city,
      which the current index does not cover yet. <a href="#/names">Browse the most repeated names</a>.
    </PageHead></main>
  );
  const [key, display, nCities, nCountries, top, rank] = row;
  const countryName = (code: string) => summary?.countries.find((c) => c.code === code)?.name ?? code;
  const maxTop = Math.max(...top.map((t) => t[1]), 1);

  return (
    <main>
      <PageHead eyebrow="Street name · one normalized form" title={display}>
        <span dir="auto">{display}</span> appears in <strong>{fmt(nCities)} cities</strong> across{' '}
        <strong>{fmt(nCountries)} countries</strong>{rank ? <> — rank <strong>#{fmt(rank)}</strong> of all shared names</> : null}.
        Normalized key: <code dir="auto">{key}</code> (road-type words stripped, accents folded).
        {conceptId && <> This form belongs to a cross-language concept: <a href={`#/concept/${conceptId}`}>see the concept profile →</a></>}
      </PageHead>
      <div class="wrap profile-grid">
        <div class="profile-main">
          <div class="panel">
            <h3>Footprint</h3>
            <p class="muted small">Every measured city with this name ({fmt(points.length)} dots). Open the Atlas footprint mode to explore it interactively.</p>
            {points.length ? <WorldDots points={points} label={`Map of cities with a ${display} street`} /> : <Skeleton lines={4} />}
          </div>
          <div class="panel">
            <h3>Where it lives strongest</h3>
            <div class="cliche-list">
              {top.map(([cc, n]) => (
                <a key={cc} class="cliche-row" href={`#/country/${cc}`}>
                  <span class="cliche-name">{countryName(cc)}</span>
                  <span class="cliche-track"><i style={{ width: `${(n / maxTop) * 100}%` }} /></span>
                  <span class="num muted">{fmt(n)} cities</span>
                </a>
              ))}
            </div>
          </div>
          {related.length > 0 && (
            <div class="panel">
              <h3>Related forms</h3>
              <p>{related.map((r) => (
                <a key={r[0]} dir="auto" class="chip" href={`#/name/${encodeURIComponent(r[0])}`}>
                  {r[1]} · {fmt(r[2])} cities
                </a>
              ))}</p>
            </div>
          )}
        </div>
        <aside class="profile-side">
          <div class="kv-grid" style={{ gridTemplateColumns: '1fr' }}>
            <MetricCard k="Cities" v={fmt(nCities)} />
            <MetricCard k="Countries" v={fmt(nCountries)} />
            {rank ? <MetricCard k="Global rank" v={`#${fmt(rank)}`} note="among shared names, by cities" /> : null}
          </div>
          {catSummary && (() => {
            const cat = categoryLabel(catSummary.categories, category);
            const confident = isConfident(category, catSummary.meta.confidence_threshold);
            return (
              <div class="panel">
                <h3>What it refers to</h3>
                {cat && category ? (
                  <>
                    <p style={{ margin: '0 0 6px' }}>
                      <span class="tag" style={{ color: cat.color, fontWeight: 700 }}>
                        {cat.label}
                      </span>{' '}
                      <span class="muted small num">{category[1]}% confidence</span>
                      {!confident && <span class="muted small"> · uncertain</span>}
                    </p>
                    <p class="muted small" style={{ margin: 0 }}>
                      Classified by {catSummary.meta.model} from the name alone
                      ({catSummary.meta.classified_at}); labels under{' '}
                      {Math.round(catSummary.meta.confidence_threshold * 100)}% are
                      shown as uncertain. <a href="#/method">Method &amp; limits</a>
                    </p>
                  </>
                ) : (
                  <p class="muted small" style={{ margin: 0 }}>
                    Not classified yet — classification covers the most repeated
                    shared names first ({fmt(catSummary.meta.coverage.keys_classified)}{' '}
                    of {fmt(catSummary.meta.coverage.shared_name_keys)} name forms).
                  </p>
                )}
              </div>
            );
          })()}
          <div class="panel actions">
            <ShareButton />
            <a class="btn" href="#/names">Most repeated names</a>
          </div>
        </aside>
      </div>
    </main>
  );
}

export function ConceptProfile({ id }: { id: string }) {
  const [data, setData] = useState<ConceptsData | null>(null);
  const [summary, setSummary] = useState<SlimSummary | null>(null);
  useEffect(() => {
    loadConcepts().then(setData).catch(() => {});
    loadSummary().then(setSummary).catch(() => {});
  }, [id]);
  if (!data) return <main><div class="wrap page-head"><Skeleton lines={5} /></div></main>;
  const concept = data.concepts.find((c) => c.id === id);
  if (!concept) return (
    <main><PageHead eyebrow="Concept" title="Not found">
      No concept “{id}”. <a href="#/names">Browse names &amp; concepts</a>.
    </PageHead></main>
  );
  const theme = data.themes_meta.find((t) => t.id === concept.theme);
  const rank = [...data.concepts].sort((a, b) => b.n_countries - a.n_countries).findIndex((c) => c.id === id) + 1;
  const centerOf = (code: string) => summary?.countries.find((c) => c.code === code)?.center;
  const points: [number, number][] = concept.variants.flatMap(([cc, , , n]) => {
    const center = centerOf(cc);
    return center ? Array.from({ length: Math.min(40, Math.max(1, Math.round(Math.sqrt(n)))) }, () => center as [number, number]) : [];
  });
  const maxVariant = Math.max(...concept.variants.map((v) => v[3]), 1);

  return (
    <main>
      <PageHead eyebrow={`Concept · ${theme?.label ?? concept.theme} · across languages`} title={concept.label}>
        One idea, many street signs: <strong>{fmt(concept.n_countries)} countries</strong>,{' '}
        <strong>{fmt(concept.total_cities)} cities</strong> — rank #{rank} of {fmt(data.concepts.length)} universal concepts by reach.
        Unlike a single name form, a concept unifies translations via Wikidata ({concept.qid}).
      </PageHead>
      <div class="wrap profile-grid">
        <div class="profile-main">
          <div class="panel">
            <h3>Reach</h3>
            <p class="muted small">Country centres, dot count scaled by cities carrying the concept. Per-city footprint lives on each name form below.</p>
            {summary ? <WorldDots points={points} label={`Countries where ${concept.label} appears as a street name`} /> : <Skeleton lines={4} />}
          </div>
          <div class="panel">
            <h3>How the world says it</h3>
            <p class="muted small">Strongest local form per country. Click a form for its exact footprint.</p>
            <div class="cliche-list">
              {concept.variants.slice(0, 20).map(([cc, display, key, n]) => (
                <a key={cc} class="cliche-row" href={`#/name/${encodeURIComponent(key)}`}>
                  <span class="cliche-name"><span dir="auto">{display}</span> <span class="muted">· {cc}</span></span>
                  <span class="cliche-track"><i style={{ width: `${(n / maxVariant) * 100}%`, background: theme?.color }} /></span>
                  <span class="num muted">{fmt(n)} cities</span>
                </a>
              ))}
            </div>
            {concept.variants.length > 20 && <p class="muted small">…and {fmt(concept.variants.length - 20)} more countries.</p>}
          </div>
        </div>
        <aside class="profile-side">
          <div class="kv-grid" style={{ gridTemplateColumns: '1fr' }}>
            <MetricCard k="Countries" v={fmt(concept.n_countries)} />
            <MetricCard k="Cities" v={fmt(concept.total_cities)} />
            <MetricCard k="Concept rank" v={`#${rank}`} note={`of ${fmt(data.concepts.length)} concepts, by countries`} />
          </div>
          <div class="panel actions">
            <ShareButton />
            <a class="btn" href="#/names">Names &amp; concepts</a>
            <a class="btn" href={`https://www.wikidata.org/wiki/${concept.qid}`} target="_blank" rel="noopener">Wikidata {concept.qid}</a>
          </div>
        </aside>
      </div>
    </main>
  );
}
