import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  loadComparePresets, loadCityQualitySummary,
  type CityRow, type CountryFull, type SlimSummary,
  type ComparePreset, type CityQualitySummary,
} from '../../data/client';
import { fmt, Skeleton } from '../../components/ui';
import { ShareButtons, Caveat } from '../../components/controls';
import { percentileRank } from '../../lib/stats';
import { fold, toCsv, percentileLabel } from '../../lib/logic';
import { downloadText, downloadSvgPng } from '../../lib/export';
import { fmtYear } from '../../lib/regions';
import {
  getCompare, subscribeCompare, addToCompare, removeFromCompare, clearCompare,
  MAX_COMPARE,
} from '../../lib/compare';
import { num, cityId, type LabState } from './state';
import { metricById, formatMetricValue, NO_DATA } from '../../lib/metrics';
import { MetricSource } from '../../components/MetricSource';
import { CityQualityCompare } from '../../components/CityQualityPanel';

/* Compare upgraded: up to 4 cities AND up to 4 countries, six-axis
   percentile radar + matrix, the old site's 12 presets preserved.
   Missing values leave a gap in the radar (the old site plotted 0). */

export const COMPARE_COLORS = ['#38bdf8', '#4ade80', '#e3b341', '#fb7185'];

interface RadarAxis { label: string; field: string }
const CITY_AXES: RadarAxis[] = [
  { label: 'Rarity', field: 'rarity' },
  { label: 'Exclusivity', field: 'exclusive' },
  { label: 'Street length', field: 'median_street_m' },
  { label: 'Road width', field: 'mean_width' },
  { label: 'Density', field: 'density' },
  { label: 'Network density', field: 'street_km_per_km2' },
];
const COUNTRY_AXES: { label: string; field: keyof CountryFull }[] = [
  { label: 'Median rarity', field: 'median_rarity' },
  { label: 'Exclusivity', field: 'mean_exclusive' },
  { label: 'Street length', field: 'median_street_m' },
  { label: 'Road width', field: 'median_width' },
  { label: 'Density', field: 'median_density' },
  { label: 'Numbered %', field: 'mean_numbered' },
];

function Radar({ series, axes }: {
  series: { label: string; color: string; values: (number | null)[] }[];
  axes: string[];
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const C = 190, R = 128;
  const pt = (axis: number, v: number): [number, number] => {
    const a = (axis / axes.length) * Math.PI * 2 - Math.PI / 2;
    return [C + Math.cos(a) * R * (v / 100), C + Math.sin(a) * R * (v / 100)];
  };
  return (
    <div>
      <svg ref={svgRef} viewBox="0 0 380 380" class="radar" role="img"
        aria-label={`Percentile radar comparing ${series.map((s) => s.label).join(', ')}`}>
        {[25, 50, 75, 100].map((ring) => (
          <polygon key={ring} fill="none" stroke="#22303f"
            points={axes.map((_, i) => pt(i, ring).join(',')).join(' ')} />
        ))}
        {axes.map((label, i) => {
          const [x, y] = pt(i, 118);
          return (
            <g key={label}>
              <line x1={C} y1={C} x2={pt(i, 100)[0]} y2={pt(i, 100)[1]} stroke="#22303f" />
              <text x={x} y={y} fill="#93a5b5" fontSize="12" textAnchor="middle">{label}</text>
            </g>
          );
        })}
        {series.map((s) => {
          const present = s.values
            .map((v, i) => (v == null ? null : pt(i, v)))
            .filter((p): p is [number, number] => p != null);
          return (
            <g key={s.label}>
              {present.length >= 3 && (
                <polygon points={present.map((p) => p.join(',')).join(' ')}
                  fill={s.color} fillOpacity="0.16" stroke={s.color} strokeWidth="2" />
              )}
              {s.values.map((v, i) => v == null ? null : (
                <circle key={i} cx={pt(i, v)[0]} cy={pt(i, v)[1]} r="3.5" fill={s.color}>
                  <title>{s.label} · {axes[i]}: {percentileLabel(v)} percentile</title>
                </circle>
              ))}
            </g>
          );
        })}
      </svg>
      <div class="region-legend">
        {series.map((s) => (
          <span key={s.label} class="region-key">
            <i style={{ background: s.color }} />{s.label}
          </span>
        ))}
        <button class="btn small" onClick={() =>
          svgRef.current && downloadSvgPng(svgRef.current, 'wsr-compare-radar.png')}>PNG</button>
      </div>
    </div>
  );
}

const CITY_ROWS: { label: string; get: (c: CityRow) => string; raw?: (c: CityRow) => number | null }[] = [
  { label: 'Country / region', get: (c) => `${c.cc}${c.region ? ` · ${c.region}` : ''}` },
  { label: 'Population', get: (c) => formatMetricValue(metricById('pop'), num(c.pop)), raw: (c) => num(c.pop) },
  { label: 'Built-up area', get: (c) => formatMetricValue(metricById('built_area'), num(c.built_area)), raw: (c) => num(c.built_area) },
  { label: 'Built share', get: (c) => formatMetricValue(metricById('built_share'), num(c.built_share)), raw: (c) => num(c.built_share) },
  { label: 'Density (built-up)', get: (c) => formatMetricValue(metricById('density'), num(c.density)), raw: (c) => num(c.density) },
  { label: 'Named streets', get: (c) => fmt(num(c.streets)), raw: (c) => num(c.streets) },
  { label: 'Numbered share', get: (c) => formatMetricValue(metricById('numbered'), num(c.numbered)), raw: (c) => num(c.numbered) },
  { label: 'Exclusive share', get: (c) => formatMetricValue(metricById('exclusive'), num(c.exclusive)), raw: (c) => num(c.exclusive) },
  { label: 'Rarity (Sqrt)', get: (c) => fmt(num(c.rarity), 1), raw: (c) => num(c.rarity) },
  { label: 'Rarity (Norm-IDF)', get: (c) => fmt(num(c.rarity_idf), 1), raw: (c) => num(c.rarity_idf) },
  { label: 'Rarity (Log)', get: (c) => fmt(num(c.rarity_log), 1), raw: (c) => num(c.rarity_log) },
  { label: 'Length-weighted rarity', get: (c) => fmt(num(c.rarity_len), 1), raw: (c) => num(c.rarity_len) },
  { label: 'Boulevard cliché gap', get: (c) => fmt(num(c.cliche_gap), 1), raw: (c) => num(c.cliche_gap) },
  { label: 'Median street length', get: (c) => formatMetricValue(metricById('median_street_m'), num(c.median_street_m)), raw: (c) => num(c.median_street_m) },
  { label: 'Mean street length', get: (c) => formatMetricValue(metricById('mean_street_m'), num(c.mean_street_m)), raw: (c) => num(c.mean_street_m) },
  { label: 'Mean width (ML)', get: (c) => formatMetricValue({ ...metricById('mean_width'), digits: 2 }, num(c.mean_width)), raw: (c) => num(c.mean_width) },
  { label: 'Width p25–p90', get: (c) => (num(c.p25_width) != null
    ? `${fmt(num(c.p25_width), 1)}–${fmt(num(c.p90_width), 1)} m` : NO_DATA) },
  { label: 'Wide roads ≥14 m', get: (c) => formatMetricValue(metricById('wide_pct'), num(c.wide_pct)), raw: (c) => num(c.wide_pct) },
  { label: 'Network', get: (c) => formatMetricValue(metricById('total_street_km'), num(c.total_street_km)), raw: (c) => num(c.total_street_km) },
  { label: 'Residents per street', get: (c) => formatMetricValue(metricById('pop_per_street'), num(c.pop_per_street)), raw: (c) => num(c.pop_per_street) },
  { label: 'Founded', get: (c) => fmtYear(num(c.founded)) },
];

export function ComparePanel({ allCities, countriesFull, summary, state, setState, cityIds, onCityIds }: {
  allCities: CityRow[];
  countriesFull: CountryFull[] | null;
  summary: SlimSummary | null;
  state: LabState;
  setState: (p: Partial<LabState>) => void;
  /** When set (Compare route), selection comes from URL; else compare tray. */
  cityIds?: string[];
  onCityIds?: (ids: string[]) => void;
}) {
  const [tray, setTray] = useState<string[]>(() => getCompare());
  const [presets, setPresets] = useState<ComparePreset[]>([]);
  const [qualitySummary, setQualitySummary] = useState<CityQualitySummary | null>(null);
  const [search, setSearch] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => subscribeCompare(setTray), []);
  useEffect(() => { loadComparePresets().then(setPresets).catch(() => {}); }, []);
  useEffect(() => { loadCityQualitySummary().then(setQualitySummary).catch(() => {}); }, []);

  const ids = (cityIds ?? tray).slice(0, MAX_COMPARE);
  const byId = useMemo(() => new Map(allCities.map((c) => [cityId(c), c])), [allCities]);
  const picked = ids.map((id) => byId.get(id) ?? null);

  const setIds = (next: string[]) => {
    if (onCityIds) onCityIds(next.slice(0, MAX_COMPARE));
    else {
      clearCompare();
      next.slice(0, MAX_COMPARE).forEach((id) => addToCompare(id));
    }
  };
  const addCity = (id: string) => {
    if (ids.includes(id)) { setNotice('Already in the comparison.'); return; }
    if (ids.length >= MAX_COMPARE) {
      setNotice(`Comparison holds ${MAX_COMPARE} cities — remove one first (nothing is evicted silently).`);
      return;
    }
    setNotice('');
    setIds([...ids, id]);
  };

  const pools = useMemo(() => {
    const pool = allCities.filter((c) => !c.benchmark);
    return Object.fromEntries(CITY_AXES.map((a) => [
      a.field,
      pool.map((c) => num(c[a.field])).filter((v): v is number => v != null),
    ]));
  }, [allCities]);

  const hits = useMemo(() => {
    const fq = fold(search.trim());
    if (fq.length < 2) return [];
    return allCities
      .filter((c) => fold(String(c.name)).includes(fq) || fold(String(c.local ?? '')).includes(fq))
      .sort((a, b) => {
        const pa = fold(String(a.name)).startsWith(fq) ? 0 : 1;
        const pb = fold(String(b.name)).startsWith(fq) ? 0 : 1;
        return pa - pb || Number(b.pop ?? 0) - Number(a.pop ?? 0);
      })
      .slice(0, 14);
  }, [search, allCities]);

  const countryPicked = state.countries
    .map((cc) => countriesFull?.find((c) => c.code === cc) ?? null)
    .filter((c): c is CountryFull => !!c)
    .slice(0, MAX_COMPARE);
  const countryPools = useMemo(() => {
    const pool = (countriesFull ?? []).filter((c) => !c.benchmark);
    return Object.fromEntries(COUNTRY_AXES.map((a) => [
      a.field,
      pool.map((c) => num(c[a.field] as number)).filter((v): v is number => v != null),
    ]));
  }, [countriesFull]);

  const toggleCountry = (cc: string) => {
    const cur = state.countries;
    if (cur.includes(cc)) setState({ countries: cur.filter((x) => x !== cc) });
    else if (cur.length >= MAX_COMPARE) setNotice(`Country comparison holds ${MAX_COMPARE} — remove one first.`);
    else { setNotice(''); setState({ countries: [...cur, cc] }); }
  };

  return (
    <div>
      <div class="panel">
        <h3>Cities</h3>
        <div class="compare-chips" aria-live="polite">
          {ids.map((id, i) => (
            <span key={id} class="compare-chip" style={{ borderColor: COMPARE_COLORS[i] }}>
              <i class="cc-dot" style={{ background: COMPARE_COLORS[i] }} />
              {picked[i] ? (
                <a href={`#/city/${picked[i]!.cc}/${picked[i]!.slug}`} dir="auto">
                  {String(picked[i]!.name)} · {String(picked[i]!.cc)}
                </a>
              ) : id}
              <button aria-label={`Remove ${id}`} onClick={() => setIds(ids.filter((x) => x !== id))}>×</button>
            </span>
          ))}
          {ids.length < 2 && <span class="muted small">Pick 2–4 cities to compare.</span>}
          {ids.length > 0 && (
            <button class="btn small" onClick={() => setIds([])}>Clear</button>
          )}
        </div>
        <div class="preset-row" role="group" aria-label="Compare presets">
          {presets.map((p) => (
            <button key={p.id} class="chip" onClick={() => { setNotice(''); setIds(p.cities); }}>
              {p.label}
            </button>
          ))}
        </div>
        <input class="ctl-input" type="search" value={search} placeholder="Add a city… (2+ letters)"
          aria-label="Search city to add to comparison"
          onInput={(e) => setSearch((e.target as HTMLInputElement).value)} />
        {hits.length > 0 && (
          <ul class="hit-list">
            {hits.map((c) => (
              <li key={cityId(c)}>
                <button class="hit" onClick={() => { addCity(cityId(c)); setSearch(''); }}>
                  <span dir="auto">{String(c.name)} · {String(c.cc)}</span>
                  <span class="muted small">pop {fmt(num(c.pop))} · width {fmt(num(c.mean_width), 1)} m</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {search.trim().length >= 2 && hits.length === 0 && (
          <p class="muted small">No matching city found.</p>
        )}
        {notice && <p class="notice" role="status">{notice}</p>}
      </div>

      {picked.filter(Boolean).length >= 1 && (
        <>
        <div class="compare-grid">
          <div class="panel">
            <h3>Percentile radar</h3>
          <MetricSource metric={metricById('rarity')} manifest={summary?.manifest} />
          <MetricSource metric={metricById('mean_width')} manifest={summary?.manifest} />
          <MetricSource metric={metricById('founded')} manifest={summary?.manifest} />
            <p class="muted small" style={{ marginTop: 0 }}>
              Worldwide percentiles among non-benchmark cities. A missing value leaves a gap —
              it does not mean zero.
            </p>
            <Radar
              axes={CITY_AXES.map((a) => a.label)}
              series={picked.flatMap((c, i) => c ? [{
                label: `${String(c.name)} · ${String(c.cc)}`,
                color: COMPARE_COLORS[i],
                values: CITY_AXES.map((a) => percentileRank(num(c[a.field]), pools[a.field] ?? [])),
              }] : [])}
            />
          </div>
          <div class="panel" style={{ padding: 8, overflowX: 'auto' }}>
            <table class="data compare-table">
              <thead>
                <tr>
                  <th>Measure</th>
                  {picked.map((c, i) => (
                    <th key={ids[i]} style={{ color: COMPARE_COLORS[i] }}>
                      {c ? <a href={`#/city/${c.cc}/${c.slug}`} dir="auto">{String(c.name)}</a> : ids[i]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {CITY_ROWS.map((row) => {
                  const raws = picked.map((c) => (c && row.raw ? row.raw(c) : null));
                  const best = Math.max(...raws.filter((v): v is number => v != null), -Infinity);
                  return (
                    <tr key={row.label}>
                      <td class="muted">{row.label}</td>
                      {picked.map((c, i) => (
                        <td key={ids[i]} class={`num${raws[i] != null && raws[i] === best && picked.length > 1 ? ' best-val' : ''}`}>
                          {c ? (row.get(c) === NO_DATA ? <span class="no-data">{NO_DATA}</span> : row.get(c)) : 'not found'}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p class="muted small" style={{ padding: '0 12px' }}>
              Bold = highest value in the row — higher is not always “better”.
            </p>
          </div>
        </div>
        <CityQualityCompare
          cities={picked}
          ids={ids}
          colors={COMPARE_COLORS}
          qualitySummary={qualitySummary}
          countriesFull={countriesFull}
        />
        </>
      )}

      <div class="panel">
        <h3>Countries</h3>
        <p class="muted small" style={{ marginTop: 0 }}>
          Up to four countries on the same percentile logic (among {summary ? fmt(summary.totals.countries) : 'all'} countries &amp; territories).
        </p>
        {!countriesFull ? <Skeleton lines={3} /> : (
          <>
            <div class="country-picker" role="group" aria-label="Pick countries to compare">
              {[...countriesFull].filter((c) => !c.benchmark)
                .sort((a, b) => a.name.localeCompare(b.name))
                .map((c) => {
                  const active = state.countries.includes(c.code);
                  const idx = state.countries.indexOf(c.code);
                  return (
                    <button key={c.code} class={`chip${active ? ' chip-active' : ''}`}
                      aria-pressed={active}
                      style={active ? { borderColor: COMPARE_COLORS[idx], color: COMPARE_COLORS[idx] } : undefined}
                      onClick={() => toggleCountry(c.code)}>
                      {c.name}
                    </button>
                  );
                })}
            </div>
            {countryPicked.length >= 1 && (
              <div class="compare-grid" style={{ marginTop: 16 }}>
                <div>
                  <Radar
                    axes={COUNTRY_AXES.map((a) => a.label)}
                    series={countryPicked.map((c, i) => ({
                      label: c.name,
                      color: COMPARE_COLORS[i],
                      values: COUNTRY_AXES.map((a) =>
                        percentileRank(num(c[a.field] as number), countryPools[a.field] ?? [])),
                    }))}
                  />
                </div>
                <div style={{ overflowX: 'auto' }}>
                  <table class="data compare-table">
                    <thead>
                      <tr><th>Measure</th>
                        {countryPicked.map((c, i) => (
                          <th key={c.code} style={{ color: COMPARE_COLORS[i] }}>
                            <a href={`#/country/${c.code}`}>{c.name}</a>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {([
                        ['Cities', (c: CountryFull) => fmt(c.cities)],
                        ['Median rarity', (c: CountryFull) => fmt(c.median_rarity, 1)],
                        ['Mean exclusive', (c: CountryFull) => `${fmt(c.mean_exclusive, 1)}%`],
                        ['Mean numbered', (c: CountryFull) => `${fmt(c.mean_numbered, 1)}%`],
                        ['Median street length', (c: CountryFull) => `${fmt(c.median_street_m)} m`],
                        ['Median width (ML)', (c: CountryFull) => `${fmt(c.median_width, 2)} m`],
                        ['Boulevard cliché gap', (c: CountryFull) => fmt(c.median_cliche_gap, 1)],
                        ['Median founded', (c: CountryFull) => fmtYear(c.median_founded)],
                        ['Founded coverage', (c: CountryFull) => `${fmt(c.founded_coverage, 1)}%`],
                      ] as [string, (c: CountryFull) => string][]).map(([label, get]) => (
                        <tr key={label}>
                          <td class="muted">{label}</td>
                          {countryPicked.map((c) => <td key={c.code} class="num">{get(c)}</td>)}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      <div class="export-bar">
        <button class="btn small" disabled={picked.filter(Boolean).length === 0}
          onClick={() => downloadText(toCsv(
            CITY_ROWS.map((row) => Object.fromEntries([
              ['measure', row.label],
              ...picked.map((c, i) => [
                c ? `${String(c.name)} (${String(c.cc)})` : ids[i],
                c ? row.get(c) : '',
              ]),
            ])),
          ), 'wsr-compare-cities.csv')}>
          CSV (city matrix)
        </button>
        <ShareButtons updatedAt={summary?.updated_at} />
      </div>
      <Caveat>
        Rarity is measured within each country, so cross-country gaps partly reflect country
        size and language isolation. Widths are Microsoft ML detections.
      </Caveat>
    </div>
  );
}
