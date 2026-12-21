import { useMemo, useRef } from 'preact/hooks';
import type { CityRow, SlimSummary } from '../../data/client';
import { fmt } from '../../components/ui';
import { Field, Select, ShareButtons, Caveat } from '../../components/controls';
import { METRICS, metricById } from '../../lib/metrics';
import { MACRO_REGIONS, regionById } from '../../lib/regions';
import { summarize, quantile } from '../../lib/stats';
import { histogram, toCsv } from '../../lib/logic';
import { downloadText, downloadSvgPng } from '../../lib/export';
import { num, type LabState } from './state';

interface Group {
  id: string; label: string; color: string; values: number[];
}

export function Distributions({ cities, summary, state, setState }: {
  cities: CityRow[]; summary: SlimSummary | null;
  state: LabState; setState: (p: Partial<LabState>) => void;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const metric = metricById(state.dm);

  const groups: Group[] = useMemo(() => {
    const withVal = cities.filter((c) => num(c[state.dm]) != null);
    if (state.split === 'countries') {
      const codes = state.cc.length
        ? state.cc
        : [...(summary?.countries ?? [])]
          .filter((c) => !c.benchmark)
          .sort((a, b) => b.cities - a.cities)
          .slice(0, 6)
          .map((c) => c.code);
      return codes.map((cc) => ({
        id: cc,
        label: summary?.countries.find((c) => c.code === cc)?.name ?? cc,
        color: summary?.countries.find((c) => c.code === cc)?.color ?? '#93a5b5',
        values: withVal.filter((c) => c.cc === cc).map((c) => Number(c[state.dm])),
      })).filter((g) => g.values.length >= 5);
    }
    return MACRO_REGIONS.map((r) => ({
      id: r.id, label: r.name, color: r.color,
      values: withVal.filter((c) => c.macro === r.id).map((c) => Number(c[state.dm])),
    })).filter((g) => g.values.length >= 30);
  }, [cities, state.dm, state.split, state.cc, summary]);

  const domain = useMemo<[number, number]>(() => {
    const all = groups.flatMap((g) => g.values).sort((a, b) => a - b);
    if (!all.length) return metric.domain;
    if (metric.domain[0] >= 0 && metric.domain[1] <= 100) return metric.domain;
    return [quantile(all, 0.005), quantile(all, 0.995)];
  }, [groups, metric]);

  const BINS = 28;
  const W = 1060, rowH = 64, padL = 210, padR = 90;
  const H = Math.max(120, groups.length * rowH + 46);
  const x = (v: number) => padL + ((Math.max(domain[0], Math.min(domain[1], v)) - domain[0]) /
    (domain[1] - domain[0])) * (W - padL - padR);

  const stats = groups.map((g) => ({ g, s: summarize(g.values) }));

  return (
    <div>
      <div class="panel lab-controls" aria-label="Distribution controls">
        <Field label="Metric">
          <Select ariaLabel="Distribution metric" value={state.dm}
            onChange={(v) => setState({ dm: v })}
            options={METRICS.map((m) => [m.id, m.label] as const)} />
        </Field>
        <Field label="Split by">
          <Select ariaLabel="Split distributions by" value={state.split}
            onChange={(v) => setState({ split: v })}
            options={[['region', 'Macro-region'], ['countries', 'Countries (filter or largest)']]} />
        </Field>
        <p class="muted small" style={{ margin: 0, alignSelf: 'center' }}>
          {metric.explain}
          {state.split === 'countries' && state.cc.length === 0 &&
            ' Showing the six countries with most cities — pick countries in the filter bar to choose your own.'}
        </p>
      </div>

      <div class="panel" style={{ padding: 14 }}>
        {groups.length === 0 ? (
          <p class="muted">No group has enough cities under these filters. Lower the street
            threshold or widen the region/country filter.</p>
        ) : (
          <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} class="dist-svg" role="img"
            aria-label={`Histograms of ${metric.label} by ${state.split === 'region' ? 'macro-region' : 'country'}`}>
            {[0, 0.25, 0.5, 0.75, 1].map((t) => {
              const v = domain[0] + t * (domain[1] - domain[0]);
              return (
                <g key={t}>
                  <line x1={x(v)} x2={x(v)} y1={8} y2={H - 34} stroke="#22303f" strokeDasharray="3 5" />
                  <text x={x(v)} y={H - 14} fill="#7a90a5" fontSize="12" textAnchor="middle">
                    {fmt(v, metric.digits)}{metric.unit}
                  </text>
                </g>
              );
            })}
            {stats.map(({ g, s }, gi) => {
              const bins = histogram(g.values, BINS, domain[0], domain[1]);
              const maxCount = Math.max(1, ...bins.map((b) => b.count));
              const y0 = 12 + gi * rowH;
              const barW = (W - padL - padR) / BINS;
              return (
                <g key={g.id}>
                  <text x={padL - 12} y={y0 + 20} fill="#e8eef4" fontSize="13" textAnchor="end">
                    {g.label}
                  </text>
                  <text x={padL - 12} y={y0 + 38} fill="#7a90a5" fontSize="11" textAnchor="end">
                    n={fmt(s.n)} · median {fmt(s.median, metric.digits)}{metric.unit}
                  </text>
                  {bins.map((b, bi) => {
                    const h = (b.count / maxCount) * (rowH - 22);
                    return (
                      <rect key={bi} x={padL + bi * barW + 0.5} y={y0 + (rowH - 22) - h}
                        width={Math.max(1, barW - 1)} height={h} rx="1.5"
                        fill={g.color} opacity="0.85">
                        <title>{g.label}: {fmt(b.lo, metric.digits)}–{fmt(b.hi, metric.digits)}{metric.unit} · {fmt(b.count)} cities</title>
                      </rect>
                    );
                  })}
                  <line x1={x(s.median)} x2={x(s.median)} y1={y0} y2={y0 + rowH - 22}
                    stroke="#fff" strokeWidth="1.6" />
                  <line x1={x(s.p25)} x2={x(s.p75)} y1={y0 + rowH - 14} y2={y0 + rowH - 14}
                    stroke={g.color} strokeWidth="3" opacity="0.9" />
                </g>
              );
            })}
          </svg>
        )}
        <p class="muted small">White tick = median; thick bar = interquartile range (p25–p75).
          Each histogram is scaled to its own peak — compare shapes and medians, not bar heights.</p>
        <div class="export-bar">
          <button class="btn small" onClick={() => downloadText(toCsv(stats.map(({ g, s }) => ({
            group: g.label, metric: state.dm, n: s.n,
            median: s.median, mean: Math.round(s.mean * 100) / 100,
            p25: s.p25, p75: s.p75, min: s.min, max: s.max,
          }))), `wsr-distribution-${state.dm}.csv`)}>CSV (group stats)</button>
          <button class="btn small" onClick={() =>
            svgRef.current && downloadSvgPng(svgRef.current, `wsr-distribution-${state.dm}.png`)}>PNG</button>
          <ShareButtons updatedAt={summary?.updated_at} />
        </div>
      </div>

      <div class="panel" style={{ padding: 8, overflowX: 'auto' }}>
        <table class="data">
          <thead>
            <tr><th>Group</th><th class="n">Cities</th><th class="n">Median</th>
              <th class="n">Mean</th><th class="n">p25</th><th class="n">p75</th></tr>
          </thead>
          <tbody>
            {[...stats].sort((a, b) => b.s.median - a.s.median).map(({ g, s }) => (
              <tr key={g.id}>
                <td><span class="region-key"><i style={{ background: g.color }} />{g.label}</span></td>
                <td class="n num">{fmt(s.n)}</td>
                <td class="n num">{fmt(s.median, metric.digits)}{metric.unit}</td>
                <td class="n num">{fmt(s.mean, metric.digits)}{metric.unit}</td>
                <td class="n num">{fmt(s.p25, metric.digits)}</td>
                <td class="n num">{fmt(s.p75, metric.digits)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Caveat>
        Distributions inherit the global filters above (≥{fmt(state.min)} streets
        {state.region !== 'ALL' && <>, {regionById(state.region)?.name}</>}). Rarity is
        within-country, so regional rarity shapes partly reflect country size and language
        isolation rather than street-naming culture alone.
      </Caveat>
    </div>
  );
}
