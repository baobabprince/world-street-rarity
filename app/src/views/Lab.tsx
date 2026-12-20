import { useEffect, useMemo, useState } from 'preact/hooks';
import {
  loadCitiesLab, loadSummary, loadCountriesFull,
  type CityRow, type CountryFull, type SlimSummary,
} from '../data/client';
import { fmt, PageHead, Skeleton } from '../components/ui';
import { Field, Select, Toggle, MinStreetsSelect } from '../components/controls';
import { parseQuery, serializeQuery } from '../urlstate';
import { MACRO_REGIONS } from '../lib/regions';
import { spearman, summarize, corrLabel } from '../lib/stats';
import { labSchema, applyFilters, num, PRESET_QUESTIONS, type LabState } from './lab/state';
import { Scatter } from './lab/Scatter';
import { Distributions } from './lab/Distributions';
import { LabTable } from './lab/Table';
import { ComparePanel } from './lab/ComparePanel';

/* Research Lab: scatter explorer, distributions, compare, table.
   Global filters + every view state live in the URL. */

const VIEWS = [
  ['scatter', 'Scatter'],
  ['dist', 'Distributions'],
  ['compare', 'Compare'],
  ['table', 'Table'],
] as const;

export function Lab({ query }: { query: string }) {
  const [state, setStateRaw] = useState<LabState>(() => parseQuery(query, labSchema));
  const setState = (patch: Partial<LabState>) => {
    setStateRaw((prev) => {
      const next = { ...prev, ...patch };
      history.replaceState(null, '', `#/lab${serializeQuery(next, labSchema)}`);
      return next;
    });
  };
  const [cities, setCities] = useState<CityRow[] | null>(null);
  const [summary, setSummary] = useState<SlimSummary | null>(null);
  const [countriesFull, setCountriesFull] = useState<CountryFull[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    loadCitiesLab().then(setCities).catch(() => setError('Could not load city data.'));
    loadSummary().then(setSummary).catch(() => {});
    loadCountriesFull().then(setCountriesFull).catch(() => {});
  }, []);

  const filtered = useMemo(
    () => (cities ? applyFilters(cities, state) : []),
    [cities, state],
  );

  /* Preset takeaways, computed from data at the preset's own filter. */
  const takeaways = useMemo(() => {
    if (!cities) return {} as Record<string, string>;
    const pool = cities.filter((c) => Number(c.streets) >= 500 && !c.benchmark);
    const rho = (x: string, y: string) => {
      const pairs = pool.flatMap((c) => {
        const a = num(c[x]), b = num(c[y]);
        return a != null && b != null ? [[a, b] as const] : [];
      });
      return { r: spearman(pairs.map((p) => p[0]), pairs.map((p) => p[1])), n: pairs.length };
    };
    const age = rho('founded', 'rarity');
    const wide = rho('mean_width', 'cliche_gap');
    const size = rho('built_area', 'rarity');
    const numberedByRegion = MACRO_REGIONS.map((r) => ({
      name: r.name,
      median: summarize(pool.filter((c) => c.macro === r.id)
        .map((c) => num(c.numbered)).filter((v): v is number => v != null)).median,
    })).filter((r) => Number.isFinite(r.median)).sort((a, b) => b.median - a.median)[0];
    return {
      age: `Spearman ρ ${fmt(age.r, 2)} (${corrLabel(age.r)}) across ${fmt(age.n)} dated cities ≥500 streets.`,
      wide: `ρ ${fmt(wide.r, 2)} (${corrLabel(wide.r)}) between mean width and boulevard cliché gap, n=${fmt(wide.n)}.`,
      size: `ρ ${fmt(size.r, 2)} (${corrLabel(size.r)}) between built-up area and rarity, n=${fmt(size.n)}.`,
      numbered: numberedByRegion
        ? `Highest median numbered share: ${numberedByRegion.name} at ${fmt(numberedByRegion.median, 1)}%.`
        : '',
    };
  }, [cities]);

  return (
    <main>
      <PageHead eyebrow="Research lab" title="Ask your own question">
        {summary
          ? `${fmt(summary.totals.cities)} cities, every measure on either axis, brushable,
             exportable — and the whole configuration is the URL, so a link reproduces the view.`
          : 'Every measure on either axis, brushable, exportable — the whole configuration is the URL.'}
      </PageHead>
      <div class="wrap" style={{ paddingTop: 20, display: 'grid', gap: 18 }}>
        {error && (
          <div class="panel" role="alert">{error}{' '}
            <button class="btn small" onClick={() => location.reload()}>Retry</button>
          </div>
        )}

        <section aria-label="Preset questions">
          <div class="card-grid preset-questions">
            {PRESET_QUESTIONS.map((p) => (
              <button key={p.id} class="card preset-card"
                onClick={() => setState({ ...p.patch, region: 'ALL', cc: [], era: 'ALL' })}>
                <div class="tag tag-teal">Try it yourself</div>
                <h3>{p.question}</h3>
                <p>{takeaways[p.id] ?? 'Computing from the data…'}</p>
              </button>
            ))}
          </div>
        </section>

        <div class="panel lab-filters" aria-label="Global lab filters">
          <Field label="Minimum streets">
            <MinStreetsSelect value={state.min} onChange={(v) => setState({ min: v })} />
          </Field>
          <Field label="Region">
            <Select ariaLabel="Macro-region filter" value={state.region}
              onChange={(v) => setState({ region: v })}
              options={[['ALL', 'All regions'],
                ...MACRO_REGIONS.map((r) => [r.id, r.name] as const)]} />
          </Field>
          <Field label="Countries">
            <select class="ctl-select" multiple size={1} aria-label="Country filter (multi-select)"
              onChange={(e) => setState({
                cc: [...(e.target as HTMLSelectElement).selectedOptions].map((o) => o.value),
              })}>
              {(summary?.countries ?? []).map((c) => (
                <option key={c.code} value={c.code} selected={state.cc.includes(c.code)}>{c.name}</option>
              ))}
            </select>
          </Field>
          {state.cc.length > 0 && (
            <span class="muted small">
              {state.cc.join(', ')}{' '}
              <button class="btn small" onClick={() => setState({ cc: [] })}>Clear</button>
            </span>
          )}
          <Toggle label="Include NY/SG benchmarks" checked={state.bench}
            onChange={(v) => setState({ bench: v })} />
          <span class="muted small" role="status">
            {cities ? `${fmt(filtered.length)} cities in scope` : 'Loading cities…'}
          </span>
        </div>

        <div class="lab-tabs" role="tablist" aria-label="Lab views">
          {VIEWS.map(([id, label]) => (
            <button key={id} role="tab" aria-selected={state.view === id}
              class={state.view === id ? 'lab-tab active' : 'lab-tab'}
              onClick={() => setState({ view: id })}>
              {label}
            </button>
          ))}
        </div>

        {!cities ? <Skeleton lines={8} /> : state.view === 'scatter' ? (
          <Scatter cities={filtered} allCities={cities} summary={summary}
            state={state} setState={setState} />
        ) : state.view === 'dist' ? (
          <Distributions cities={filtered} summary={summary} state={state} setState={setState} />
        ) : state.view === 'compare' ? (
          <ComparePanel allCities={cities} countriesFull={countriesFull} summary={summary}
            state={state} setState={setState} />
        ) : (
          <LabTable cities={filtered} summary={summary} state={state} setState={setState} />
        )}
      </div>
    </main>
  );
}
