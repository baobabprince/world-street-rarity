import { useMemo, useRef, useState } from 'preact/hooks';
import type { CityRow, SlimSummary } from '../../data/client';
import { fmt } from '../../components/ui';
import { Field, Select, Toggle, ShareButtons, Caveat } from '../../components/controls';
import { HISTORICAL_ERAS, eraOfYear, fmtYear } from '../../lib/regions';
import { fold, toCsv } from '../../lib/logic';
import { downloadText } from '../../lib/export';
import { toggleCompare, getCompare, subscribeCompare } from '../../lib/compare';
import { useEffect } from 'preact/hooks';
import { num, cityId, type LabState } from './state';
import { metricById, NO_DATA } from '../../lib/metrics';
import { CoverageNote } from '../../components/MetricSource';

/* Table explorer: the old Explorer's 37 columns + 5 presets, virtualized.
   Column definitions preserve old labels/meanings (assets/tab-cities.js). */

export interface ColDef {
  id: string; label: string; numeric: boolean;
  get: (c: CityRow, rank: Map<string, number>) => number | string | null;
  format?: (v: number | string | null, c: CityRow) => string;
}
const n1 = (v: number | string | null) => (typeof v === 'number' ? fmt(v, 1) : NO_DATA);
const pct1 = (v: number | string | null) => (typeof v === 'number' ? `${fmt(v, 1)}%` : NO_DATA);
const metres = (v: number | string | null) => (typeof v === 'number' ? `${fmt(v)} m` : NO_DATA);
const plain = (v: number | string | null) => (v == null || v === '' ? NO_DATA : String(v));
const int = (v: number | string | null) => (typeof v === 'number' ? fmt(v) : NO_DATA);

export const COLUMNS: ColDef[] = [
  { id: 'rank', label: '#', numeric: true, get: (c, rank) => rank.get(cityId(c)) ?? null, format: int },
  { id: 'name', label: 'City', numeric: false, get: (c) => String(c.name), format: plain },
  { id: 'country', label: 'Country', numeric: false, get: (c) => String(c.cc), format: plain },
  { id: 'region', label: 'Region', numeric: false, get: (c) => (c.region as string) ?? '', format: plain },
  { id: 'streets', label: 'Streets', numeric: true, get: (c) => num(c.streets), format: int },
  { id: 'pure_exclusive', label: 'Pure excl.', numeric: true, get: (c) => num(c.pure_exclusive), format: int },
  { id: 'exclusive', label: 'Excl. %', numeric: true, get: (c) => num(c.exclusive), format: pct1 },
  { id: 'numbered', label: 'Num. %', numeric: true, get: (c) => num(c.numbered), format: pct1 },
  { id: 'mean_rarity', label: 'Mean rarity %', numeric: true, get: (c) => num(c.rarity), format: n1 },
  { id: 'rarity', label: 'Rarity Sqrt %', numeric: true, get: (c) => num(c.rarity), format: n1 },
  { id: 'rarity_idf', label: 'Norm-IDF %', numeric: true, get: (c) => num(c.rarity_idf), format: n1 },
  { id: 'rarity_log', label: 'Log %', numeric: true, get: (c) => num(c.rarity_log), format: n1 },
  { id: 'rarity_len', label: 'Len-wtd %', numeric: true, get: (c) => num(c.rarity_len), format: n1 },
  { id: 'cliche_gap', label: 'Blvd gap', numeric: true, get: (c) => num(c.cliche_gap),
    format: (v) => (typeof v === 'number' ? `${v >= 0 ? '+' : ''}${fmt(v, 1)}` : NO_DATA) },
  { id: 'rarity_sum', label: 'Rarity sum', numeric: true, get: (c) => num(c.rarity_sum), format: n1 },
  { id: 'median_street_m', label: 'Median len.', numeric: true, get: (c) => num(c.median_street_m), format: metres },
  { id: 'mean_street_m', label: 'Mean len.', numeric: true, get: (c) => num(c.mean_street_m), format: metres },
  { id: 'total_street_km', label: 'Total km', numeric: true, get: (c) => num(c.total_street_km), format: int },
  { id: 'street_km_per_km2', label: 'km/km²', numeric: true, get: (c) => num(c.street_km_per_km2),
    format: (v) => (typeof v === 'number' ? fmt(v, 2) : NO_DATA) },
  { id: 'mean_width', label: 'Mean width', numeric: true, get: (c) => num(c.mean_width),
    format: (v) => (typeof v === 'number' ? `${fmt(v, 2)} m` : NO_DATA) },
  { id: 'median_width', label: 'Median width', numeric: true, get: (c) => num(c.median_width),
    format: (v) => (typeof v === 'number' ? `${fmt(v, 2)} m` : NO_DATA) },
  { id: 'w_spread', label: 'Width p25–p90', numeric: true,
    get: (c) => (num(c.p25_width) != null && num(c.p90_width) != null
      ? `${fmt(num(c.p25_width), 1)}–${fmt(num(c.p90_width), 1)} m` : null),
    format: plain },
  { id: 'wide_pct', label: 'Wide ≥14 m %', numeric: true, get: (c) => num(c.wide_pct), format: pct1 },
  { id: 'lw_ratio', label: 'L/W', numeric: true,
    get: (c) => (num(c.median_street_m) && num(c.mean_width)
      ? Math.round((Number(c.median_street_m) / Number(c.mean_width)) * 10) / 10 : null),
    format: (v) => (typeof v === 'number' ? `${fmt(v, 1)}×` : NO_DATA) },
  { id: 'footprint', label: 'Footprint m²', numeric: true,
    get: (c) => (num(c.median_street_m) && num(c.mean_width)
      ? Math.round(Number(c.median_street_m) * Number(c.mean_width)) : null),
    format: int },
  { id: 'ms_segs', label: 'MS segments', numeric: true, get: (c) => num(c.ms_segs), format: int },
  { id: 'built_area', label: 'Built km²', numeric: true, get: (c) => num(c.built_area), format: n1 },
  { id: 'muni_area', label: 'Muni km²', numeric: true, get: (c) => num(c.muni_area), format: n1 },
  { id: 'built_share', label: 'Built %', numeric: true, get: (c) => num(c.built_share), format: pct1 },
  { id: 'density', label: 'Built pop/km²', numeric: true, get: (c) => num(c.density), format: int },
  { id: 'muni_density', label: 'Muni pop/km²', numeric: true, get: (c) => num(c.muni_density), format: int },
  { id: 'pop_per_street', label: 'Pop/street', numeric: true, get: (c) => num(c.pop_per_street), format: int },
  { id: 'pop_per_street_km', label: 'Pop/km', numeric: true, get: (c) => num(c.pop_per_street_km), format: int },
  { id: 'founded', label: 'Founded', numeric: true, get: (c) => num(c.founded),
    format: (v) => (typeof v === 'number' ? fmtYear(v) : NO_DATA) },
  { id: 'founded_type', label: 'Year source', numeric: false,
    get: (c) => (c.founded_type === 'earliest_record' ? 'Earliest record'
      : c.founded_type === 'founded' ? 'Founded' : ''),
    format: plain },
  { id: 'era', label: 'Era', numeric: false,
    get: (c) => eraOfYear(num(c.founded))?.label ?? '', format: plain },
  { id: 'pop', label: 'Population', numeric: true, get: (c) => num(c.pop), format: int },
];

export const COLUMN_PRESETS: Record<string, { label: string; cols: string[] }> = {
  overview: { label: 'Overview', cols: ['rank', 'name', 'country', 'region', 'streets', 'rarity', 'exclusive', 'median_street_m', 'mean_width', 'built_area', 'density', 'founded', 'pop'] },
  naming: { label: 'Naming & rarity', cols: ['rank', 'name', 'country', 'streets', 'pure_exclusive', 'exclusive', 'numbered', 'rarity', 'rarity_idf', 'rarity_log', 'rarity_len', 'cliche_gap', 'rarity_sum'] },
  dimensions: { label: 'Length & width', cols: ['rank', 'name', 'country', 'median_street_m', 'mean_street_m', 'total_street_km', 'street_km_per_km2', 'mean_width', 'median_width', 'w_spread', 'wide_pct', 'lw_ratio', 'footprint', 'ms_segs'] },
  urban: { label: 'Urban form', cols: ['rank', 'name', 'country', 'pop', 'built_area', 'muni_area', 'built_share', 'density', 'muni_density', 'pop_per_street', 'pop_per_street_km', 'street_km_per_km2'] },
  history: { label: 'History', cols: ['rank', 'name', 'country', 'region', 'founded', 'founded_type', 'era', 'rarity', 'median_street_m', 'mean_width', 'density', 'pop'] },
};

const PS_COLUMNS: ColDef[] = [
  { id: 'settlement_group', label: 'Settlement group (script proxy)', numeric: false,
    get: (c) => (c.settlement_group as string) ?? '', format: plain },
  { id: 'he_script_pct', label: 'Hebrew-script %', numeric: true, get: (c) => num(c.he_script_pct), format: pct1 },
  { id: 'ar_script_pct', label: 'Arabic-script %', numeric: true, get: (c) => num(c.ar_script_pct), format: pct1 },
  { id: 'il_overlap_pct', label: 'Shared with IL %', numeric: true, get: (c) => num(c.il_overlap_pct), format: pct1 },
  { id: 'within_group_rarity', label: 'Within-group rarity', numeric: true, get: (c) => num(c.within_group_rarity), format: n1 },
  { id: 'il_pool_rarity', label: 'Rarity vs IL pool', numeric: true, get: (c) => num(c.il_pool_rarity), format: n1 },
];

const ROW_H = 37;
const VIEW_H = 560;

export function LabTable({ cities, summary, state, setState }: {
  cities: CityRow[]; summary: SlimSummary | null;
  state: LabState; setState: (p: Partial<LabState>) => void;
}) {
  const [compareIds, setCompareIds] = useState<string[]>(() => getCompare());
  useEffect(() => subscribeCompare(setCompareIds), []);
  const [scrollTop, setScrollTop] = useState(0);
  const scroller = useRef<HTMLDivElement>(null);

  const isPs = state.cc.length === 1 && state.cc[0] === 'PS';
  const allCols = isPs ? [...COLUMNS, ...PS_COLUMNS] : COLUMNS;
  const activeIds = state.cols.length
    ? state.cols.filter((id) => allCols.some((c) => c.id === id))
    : [...(COLUMN_PRESETS[state.preset]?.cols ?? COLUMN_PRESETS.overview.cols),
      ...(isPs ? PS_COLUMNS.map((c) => c.id) : [])];
  const activeCols = activeIds
    .map((id) => allCols.find((c) => c.id === id))
    .filter((c): c is ColDef => !!c);

  const filtered = useMemo(() => {
    const fq = fold(state.q.trim());
    return cities.filter((c) =>
      (!state.widthonly || num(c.mean_width) != null) &&
      (!fq || fold(String(c.name)).includes(fq) ||
        fold(String(c.local ?? '')).includes(fq) ||
        fold(String(c.region ?? '')).includes(fq)),
    );
  }, [cities, state.q, state.widthonly]);

  const rank = useMemo(() => {
    const sorted = [...filtered].sort((a, b) => Number(b.rarity) - Number(a.rarity));
    return new Map(sorted.map((c, i) => [cityId(c), i + 1]));
  }, [filtered]);

  const sorted = useMemo(() => {
    const col = allCols.find((c) => c.id === state.sort) ?? COLUMNS[8];
    const dir = state.dir === 'asc' ? 1 : -1;
    return [...filtered].sort((a, b) => {
      const va = col.get(a, rank);
      const vb = col.get(b, rank);
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      return (typeof va === 'number' && typeof vb === 'number'
        ? va - vb
        : String(va).localeCompare(String(vb))) * dir;
    });
  }, [filtered, state.sort, state.dir, rank, isPs]);

  const start = Math.max(0, Math.floor(scrollTop / ROW_H) - 6);
  const visible = sorted.slice(start, start + Math.ceil(VIEW_H / ROW_H) + 12);

  const toggleCol = (id: string) => {
    const next = activeIds.includes(id)
      ? activeIds.filter((x) => x !== id)
      : [...activeIds, id];
    setState({ cols: next });
  };

  const exportCsv = () => {
    downloadText(toCsv(sorted.map((c) => Object.fromEntries(
      activeCols.map((col) => [col.label, col.get(c, rank) ?? '']),
    ))), `wsr-cities-${state.cc.join('-') || 'all'}-${state.preset}.csv`);
  };

  return (
    <div>
      <div class="panel lab-controls" aria-label="Table controls">
        <Field label="Column preset">
          <Select ariaLabel="Column preset" value={state.preset}
            onChange={(v) => setState({ preset: v, cols: [] })}
            options={Object.entries(COLUMN_PRESETS).map(([id, p]) => [id, p.label] as const)} />
        </Field>
        <Field label="Text filter">
          <input class="ctl-input" type="search" value={state.q} placeholder="City, local name, region…"
            aria-label="Filter cities by text"
            onInput={(e) => setState({ q: (e.target as HTMLInputElement).value })} />
        </Field>
        <Field label="Era">
          <Select ariaLabel="Historical era" value={state.era}
            onChange={(v) => setState({ era: v })}
            options={[['ALL', 'All eras'],
              ...HISTORICAL_ERAS.map((e) => [e.id, e.label] as const)]} />
        </Field>
        <Toggle label="Width data only" checked={state.widthonly}
          onChange={(v) => setState({ widthonly: v })} />
        <span class="muted small" role="status">
          Showing {fmt(sorted.length)} of {fmt(cities.length)} filtered cities
          {' '}(rank = rarity within this scope)
        </span>
      </div>

      <details class="panel col-picker">
        <summary>Choose columns ({activeCols.length} of {allCols.length})</summary>
        <div class="col-picker-grid">
          {allCols.map((col) => (
            <label key={col.id} class="ctl-toggle">
              <input type="checkbox" checked={activeIds.includes(col.id)}
                onChange={() => toggleCol(col.id)} />
              <span>{col.label}</span>
            </label>
          ))}
        </div>
        {state.cols.length > 0 && (
          <button class="btn small" onClick={() => setState({ cols: [] })}>
            Reset to {COLUMN_PRESETS[state.preset]?.label ?? 'preset'} preset
          </button>
        )}
      </details>

      <div class="panel" style={{ padding: 0, overflow: 'hidden' }}>
        <div
          ref={scroller} class="table-scroller" style={{ height: VIEW_H }}
          onScroll={(e) => setScrollTop((e.target as HTMLDivElement).scrollTop)}
          tabIndex={0} aria-label="Scrollable city table"
        >
          <table class="data lab-table">
            <thead>
              <tr>
                <th aria-label="Compare" />
                {activeCols.map((col) => (
                  <th key={col.id} class={col.numeric ? 'n' : ''}
                    aria-sort={state.sort === col.id
                      ? (state.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
                    <button class="th-sort" onClick={() => setState(
                      state.sort === col.id
                        ? { dir: state.dir === 'asc' ? 'desc' : 'asc' }
                        : { sort: col.id, dir: col.numeric ? 'desc' : 'asc' },
                    )}>
                      {col.label}{state.sort === col.id ? (state.dir === 'asc' ? ' ↑' : ' ↓') : ''}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {start > 0 && <tr aria-hidden="true"><td colSpan={activeCols.length + 1}
                style={{ height: start * ROW_H, padding: 0, border: 0 }} /></tr>}
              {visible.map((c) => {
                const id = cityId(c);
                const inCompare = compareIds.includes(id);
                return (
                  <tr key={id} style={{ height: ROW_H }}>
                    <td>
                      <button class="btn small" aria-pressed={inCompare}
                        aria-label={`${inCompare ? 'Remove' : 'Add'} ${String(c.name)} ${inCompare ? 'from' : 'to'} compare`}
                        onClick={() => toggleCompare(id)}>
                        {inCompare ? '✓' : '+'}
                      </button>
                    </td>
                    {activeCols.map((col) => {
                      const v = col.get(c, rank);
                      const text = (col.format ?? plain)(v, c);
                      return (
                        <td key={col.id} class={text === NO_DATA ? 'n no-data' : col.numeric ? 'n num' : ''}>
                          {col.id === 'name' ? (
                            <>
                              <a href={`#/city/${c.cc}/${c.slug}`} dir="auto"><strong>{text}</strong></a>
                              {c.settlement_group != null && (
                                <span class="badge" title="Street-script settlement group (proxy, not population)">
                                  {String(c.settlement_group)}
                                </span>
                              )}
                            </>
                          ) : col.id === 'country' ? (
                            <a href={`#/country/${c.cc}`}>{text}</a>
                          ) : text}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
              {start + visible.length < sorted.length && (
                <tr aria-hidden="true"><td colSpan={activeCols.length + 1}
                  style={{ height: (sorted.length - start - visible.length) * ROW_H, padding: 0, border: 0 }} /></tr>
              )}
              {sorted.length === 0 && (
                <tr><td colSpan={activeCols.length + 1} class="muted" style={{ padding: 20 }}>
                  No cities match. Lower the street threshold or clear the text filter.
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      <div class="export-bar">
        <button class="btn small" onClick={exportCsv}>
          CSV (all {fmt(sorted.length)} filtered rows, active columns)
        </button>
        <ShareButtons updatedAt={summary?.updated_at} />
      </div>
      <Caveat>
        Virtualized table over the filtered pool; CSV exports every filtered row, not just the
        visible window. Widths are Microsoft ML detections; founding years: <CoverageNote metric={metricById('founded')} />.
        {isPs && ' PS contains Palestinian Arab-script localities from Overture XW/XG; Hebrew-script-majority localities from XW (including Jerusalem) are classified under IL.'}
      </Caveat>
    </div>
  );
}
