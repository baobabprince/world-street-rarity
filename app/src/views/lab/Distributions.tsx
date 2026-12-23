import { useMemo } from 'preact/hooks';
import type { CityRow, SlimSummary } from '../../data/client';
import { fmt } from '../../components/ui';
import { Field, Select, ShareButtons, Caveat } from '../../components/controls';
import { METRICS, metricById } from '../../lib/metrics';
import { MetricSource } from '../../components/MetricSource';
import { MACRO_REGIONS, regionById } from '../../lib/regions';
import { summarize } from '../../lib/stats';
import {
  effectiveScale, distDomain, distX, binCount, distBins, DOT_PLOT_MAX_N,
} from '../../lib/distribution';
import { toCsv } from '../../lib/logic';
import { downloadText } from '../../lib/export';
import { num, type LabState } from './state';

interface Point { name: string; value: number }
interface Group {
  id: string; label: string; color: string; points: Point[];
}

const PLOT_W = 760, PLOT_H = 66, BASE = 56;

export function Distributions({ cities, summary, state, setState }: {
  cities: CityRow[]; summary: SlimSummary | null;
  state: LabState; setState: (p: Partial<LabState>) => void;
}) {
  const metric = metricById(state.dm);

  const groups: Group[] = useMemo(() => {
    const withVal = cities
      .map((c) => ({ c, v: num(c[state.dm]) }))
      .filter((r): r is { c: CityRow; v: number } => r.v != null);
    const pts = (rows: typeof withVal): Point[] =>
      rows.map((r) => ({ name: String(r.c.name ?? ''), value: r.v }));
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
        points: pts(withVal.filter((r) => r.c.cc === cc)),
      })).filter((g) => g.points.length >= 5);
    }
    return MACRO_REGIONS.map((r) => ({
      id: r.id, label: r.name, color: r.color,
      points: pts(withVal.filter((row) => row.c.macro === r.id)),
    })).filter((g) => g.points.length >= 30);
  }, [cities, state.dm, state.split, state.cc, summary]);

  const pooled = useMemo(
    () => groups.flatMap((g) => g.points.map((p) => p.value)), [groups]);
  const scale = effectiveScale(state.dscale, metric.logByDefault, pooled);
  const canLog = pooled.length > 0 && pooled.every((v) => v > 0);
  // Bounded metrics keep their documented fixed domain in linear mode;
  // unbounded ones get the robust clipped domain.
  const bounded = metric.domain[1] - metric.domain[0] <= 130;
  const domain = useMemo(
    () => distDomain(pooled, scale, bounded ? metric.domain : undefined),
    [pooled, scale, bounded, metric]);
  const bins = useMemo(() => binCount(pooled, domain), [pooled, domain]);
  const x = (v: number) => distX(v, domain) * PLOT_W;
  const stats = groups.map((g) => ({
    g,
    s: summarize(g.points.map((p) => p.value)),
    below: g.points.filter((p) => p.value < domain.lo).length,
    above: g.points.filter((p) => p.value > domain.hi).length,
  }));

  const val = (v: number) => `${fmt(v, metric.digits)}${metric.unit}`;

  return (
    <div>
      <div class="panel lab-controls" aria-label="Distribution controls">
        <Field label="Metric">
          <Select ariaLabel="Distribution metric" value={state.dm}
            onChange={(v) => setState({ dm: v, dscale: 'auto' })}
            options={METRICS.map((m) => [m.id, m.label] as const)} />
        </Field>
        <Field label="Split by">
          <Select ariaLabel="Split distributions by" value={state.split}
            onChange={(v) => setState({ split: v })}
            options={[['region', 'Macro-region'], ['countries', 'Countries (filter or largest)']]} />
        </Field>
        <Field label="X scale">
          <div class="seg" role="group" aria-label="Distribution x scale">
            {(['linear', 'log'] as const).map((s) => (
              <button key={s} type="button"
                class={`seg-btn${scale === s ? ' active' : ''}`}
                aria-pressed={scale === s}
                disabled={s === 'log' && !canLog}
                title={s === 'log' && !canLog
                  ? 'Log scale needs all-positive values' : undefined}
                onClick={() => setState({ dscale: s })}>
                {s === 'linear' ? 'Linear' : 'Log'}
              </button>
            ))}
          </div>
        </Field>
        <p class="muted small" style={{ margin: 0, alignSelf: 'center' }}>
          {metric.explain}
          {state.split === 'countries' && state.cc.length === 0 &&
            ' Showing the six countries with most cities — pick countries in the filter bar to choose your own.'}
        </p>
        <MetricSource metric={metric} />
      </div>

      <div class="panel dist-panel">
        {groups.length === 0 ? (
          <p class="muted">No group has enough cities under these filters. Lower the street
            threshold or widen the region/country filter.</p>
        ) : (
          <>
            <div class="dist-rows" role="img"
              aria-label={`Distributions of ${metric.label} by ${state.split === 'region' ? 'macro-region' : 'country'}, ${scale} scale. Medians: ${stats.map(({ g, s }) => `${g.label} ${val(s.median)} (n=${s.n})`).join('; ')}`}>
              {stats.map(({ g, s, below, above }) => {
                const isDots = s.n < DOT_PLOT_MAX_N;
                const gbins = isDots ? [] : distBins(g.points.map((p) => p.value), domain, bins);
                const maxCount = Math.max(1, ...gbins.map((b) => b.count));
                const barW = PLOT_W / bins;
                const dots = [...g.points]
                  .filter((p) => p.value >= domain.lo && p.value <= domain.hi)
                  .sort((a, b) => a.value - b.value);
                return (
                  <div class="dist-row" key={g.id}>
                    <div class="dist-label">
                      <span class="dist-name">
                        <i style={{ background: g.color }} />{g.label}
                      </span>
                      <span class="dist-meta">
                        n={fmt(s.n)} · median <strong>{val(s.median)}</strong>
                      </span>
                      <span class="dist-meta">
                        p25–p75 {val(s.p25)}–{val(s.p75)}
                      </span>
                    </div>
                    <svg viewBox={`0 0 ${PLOT_W} ${PLOT_H}`} class="dist-plot"
                      aria-hidden="true">
                      {domain.ticks.map((t) => (
                        <line key={t} x1={x(t)} x2={x(t)} y1={4} y2={BASE}
                          stroke="#22303f" strokeDasharray="3 5" />
                      ))}
                      {/* IQR band behind the bars */}
                      <rect x={x(s.p25)} y={4}
                        width={Math.max(1.5, x(s.p75) - x(s.p25))} height={BASE - 4}
                        fill={g.color} opacity="0.13">
                        <title>{g.label}: interquartile range {val(s.p25)}–{val(s.p75)}</title>
                      </rect>
                      {gbins.map((b, bi) => {
                        const h = (b.count / maxCount) * (BASE - 10);
                        return b.count === 0 ? null : (
                          <rect key={bi} x={bi * barW + 0.75}
                            y={BASE - h} width={Math.max(2, barW - 1.5)}
                            height={h} rx="1.5" fill={g.color} opacity="0.88">
                            <title>{g.label}: {val(b.lo)}–{val(b.hi)} · {fmt(b.count)} cities</title>
                          </rect>
                        );
                      })}
                      {isDots && dots.map((p, i) => (
                        <circle key={i} cx={x(p.value)}
                          cy={16 + (i % 3) * 15} r="5"
                          fill={g.color} stroke="#0a0e13" strokeWidth="1.2">
                          <title>{p.name}: {val(p.value)}</title>
                        </circle>
                      ))}
                      <line x1={0} x2={PLOT_W} y1={BASE} y2={BASE}
                        stroke="#33465c" strokeWidth="1" />
                      {/* median: dark halo + white core, above everything */}
                      <line x1={x(s.median)} x2={x(s.median)} y1={2} y2={BASE}
                        stroke="#0a0e13" strokeWidth="4.5" />
                      <line x1={x(s.median)} x2={x(s.median)} y1={2} y2={BASE}
                        stroke="#fff" strokeWidth="2.2">
                        <title>{g.label} median: {val(s.median)}</title>
                      </line>
                    </svg>
                    <div class="dist-outliers">
                      {below > 0 && <span>← {fmt(below)} below</span>}
                      {above > 0 && <span>+{fmt(above)} beyond →</span>}
                    </div>
                  </div>
                );
              })}
              <div class="dist-row dist-axis-row" aria-hidden="true">
                <div class="dist-label" />
                <svg viewBox={`0 0 ${PLOT_W} 30`} class="dist-plot">
                  {domain.ticks.map((t, i) => (
                    <text key={t} x={x(t)} y={18} fill="#93a5b5" fontSize="13"
                      textAnchor={i === 0 ? 'start'
                        : i === domain.ticks.length - 1 ? 'end' : 'middle'}>
                      {val(t)}
                    </text>
                  ))}
                </svg>
                <div class="dist-outliers" />
              </div>
            </div>
            <p class="muted small">
              White tick = median (value in the label); shaded band = interquartile
              range (p25–p75). {scale === 'log'
                ? 'Log scale: equal distances are equal ratios — good for size-like metrics with extreme cities.'
                : 'Linear scale clipped to the pooled p0.5–p99.5; cities beyond the axis are counted at the row edge, not hidden.'}
              {' '}Each histogram is scaled to its own peak — compare shapes and
              medians, not bar heights. Groups under {DOT_PLOT_MAX_N} cities show
              one dot per city instead of bars.
            </p>
          </>
        )}
        <div class="export-bar">
          <button class="btn small" onClick={() => downloadText(toCsv(stats.map(({ g, s }) => ({
            group: g.label, metric: state.dm, n: s.n,
            median: s.median, mean: Math.round(s.mean * 100) / 100,
            p25: s.p25, p75: s.p75, min: s.min, max: s.max,
          }))), `wsr-distribution-${state.dm}.csv`)}>CSV (group stats)</button>
          <ShareButtons updatedAt={summary?.updated_at} />
        </div>
      </div>

      <div class="panel" style={{ padding: 8, overflowX: 'auto' }}>
        <table class="data">
          <caption class="sr-only">
            {metric.label} by {state.split === 'region' ? 'macro-region' : 'country'}:
            city count, median, mean and quartiles per group.
          </caption>
          <thead>
            <tr><th>Group</th><th class="n">Cities</th><th class="n">Median</th>
              <th class="n">Mean</th><th class="n">p25</th><th class="n">p75</th></tr>
          </thead>
          <tbody>
            {[...stats].sort((a, b) => b.s.median - a.s.median).map(({ g, s }) => (
              <tr key={g.id}>
                <td><span class="region-key"><i style={{ background: g.color }} />{g.label}</span></td>
                <td class="n num">{fmt(s.n)}</td>
                <td class="n num">{val(s.median)}</td>
                <td class="n num">{val(s.mean)}</td>
                <td class="n num">{val(s.p25)}</td>
                <td class="n num">{val(s.p75)}</td>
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
