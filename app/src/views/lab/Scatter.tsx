import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { CityRow, SlimSummary } from '../../data/client';
import { fmt } from '../../components/ui';
import { Field, Select, Toggle, GradientLegend, ShareButtons, Caveat } from '../../components/controls';
import { METRICS, metricById, gradientColor, normOnDomain } from '../../lib/metrics';
import { MetricSource, CoverageNote } from '../../components/MetricSource';
import { regionById } from '../../lib/regions';
import {
  pearson, spearman, ols, summarize, brushSelect, corrLabel, quantile,
  type BrushRect,
} from '../../lib/stats';
import { toCsv } from '../../lib/logic';
import { downloadBlob, downloadText } from '../../lib/export';
import { addToCompare } from '../../lib/compare';
import { num, cityId, type LabState } from './state';

interface Pt { city: CityRow; x: number; y: number; tx: number; ty: number; px: number; py: number }

const W = 1060, H = 560, PAD = { l: 64, r: 24, t: 18, b: 52 };

export function Scatter({ cities, allCities, summary, state, setState }: {
  cities: CityRow[]; allCities: CityRow[]; summary: SlimSummary | null;
  state: LabState; setState: (p: Partial<LabState>) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [brush, setBrush] = useState<BrushRect | null>(null);
  const [hover, setHover] = useState<Pt | null>(null);
  const [picked, setPicked] = useState<CityRow | null>(null);
  const dragRef = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const [dragRect, setDragRect] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);

  const xm = metricById(state.x);
  const ym = metricById(state.y);
  const countryRarity = useMemo(
    () => new Map((summary?.countries ?? []).map((c) => [c.code, c.median_rarity])),
    [summary],
  );

  const raw = useMemo(() => cities.flatMap((city) => {
    const x = num(city[state.x]);
    const y = num(city[state.y]);
    if (x == null || y == null) return [];
    if (state.logx && x <= 0) return [];
    if (state.logy && y <= 0) return [];
    return [{ city, x, y, tx: state.logx ? Math.log10(x) : x, ty: state.logy ? Math.log10(y) : y }];
  }), [cities, state.x, state.y, state.logx, state.logy]);

  const scale = useMemo(() => {
    const domainOf = (vals: number[], metricDomain: [number, number], log: boolean) => {
      const sorted = [...vals].sort((a, b) => a - b);
      let lo = quantile(sorted, 0.005);
      let hi = quantile(sorted, 0.995);
      if (!log && metricDomain[0] >= 0 && metricDomain[1] <= 100) { lo = metricDomain[0]; hi = metricDomain[1]; }
      if (state.x === 'founded' || state.y === 'founded') { /* keep quantile domain */ }
      if (hi <= lo) { hi = lo + 1; }
      const pad = (hi - lo) * 0.04;
      return [lo - pad, hi + pad] as [number, number];
    };
    const xd = domainOf(raw.map((p) => p.tx), xm.domain, state.logx);
    const yd = domainOf(raw.map((p) => p.ty), ym.domain, state.logy);
    return {
      xd, yd,
      px: (tx: number) => PAD.l + ((tx - xd[0]) / (xd[1] - xd[0])) * (W - PAD.l - PAD.r),
      py: (ty: number) => H - PAD.b - ((ty - yd[0]) / (yd[1] - yd[0])) * (H - PAD.t - PAD.b),
      invX: (px: number) => xd[0] + ((px - PAD.l) / (W - PAD.l - PAD.r)) * (xd[1] - xd[0]),
      invY: (py: number) => yd[0] + ((H - PAD.b - py) / (H - PAD.t - PAD.b)) * (yd[1] - yd[0]),
    };
  }, [raw, xm, ym, state.logx, state.logy, state.x, state.y]);

  const points: Pt[] = useMemo(
    () => raw.map((p) => ({ ...p, px: scale.px(p.tx), py: scale.py(p.ty) })),
    [raw, scale],
  );
  const inDomain = useMemo(
    () => points.filter((p) => p.px >= PAD.l && p.px <= W - PAD.r && p.py >= PAD.t && p.py <= H - PAD.b),
    [points],
  );

  const stats = useMemo(() => {
    const xs = raw.map((p) => p.x), ys = raw.map((p) => p.y);
    const txs = raw.map((p) => p.tx), tys = raw.map((p) => p.ty);
    return {
      n: raw.length,
      rho: spearman(xs, ys),
      r: pearson(txs, tys),
      fit: ols(txs, tys),
    };
  }, [raw]);

  const selectedIdx = useMemo(
    () => (brush ? brushSelect(raw.map((p) => ({ x: p.tx, y: p.ty })), brush) : []),
    [brush, raw],
  );
  const selected = selectedIdx.map((i) => raw[i]);
  const selStats = useMemo(() => selected.length ? {
    x: summarize(selected.map((p) => p.x)),
    y: summarize(selected.map((p) => p.y)),
    top: [...selected].sort((a, b) => b.y - a.y).slice(0, 8),
  } : null, [selected]);

  const colorOf = (city: CityRow): string => {
    if (state.color === 'region') return regionById(String(city.macro))?.color ?? '#93a5b5';
    if (state.color === 'country') {
      const v = countryRarity.get(String(city.cc));
      return v == null ? '#42536a' : gradientColor(normOnDomain(v, [10, 100]));
    }
    return '#2dd4bf';
  };
  const radiusOf = (city: CityRow): number => {
    if (state.size === 'uniform') return 2.4;
    const v = num(city[state.size === 'pop' ? 'pop' : 'streets']) ?? 0;
    const hi = state.size === 'pop' ? 3_000_000 : 10_000;
    return 1.6 + 4.6 * Math.min(1, Math.sqrt(v / hi));
  };

  /* ---- canvas render ---- */
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(2, devicePixelRatio || 1);
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    ctx.fillStyle = '#0e141c';
    ctx.fillRect(0, 0, W, H);

    const fmtTick = (t: number, log: boolean, digits: number) => {
      const v = log ? 10 ** t : t;
      return Math.abs(v) >= 10000 ? `${Math.round(v / 1000)}k` : fmt(v, digits);
    };
    ctx.font = '12px Inter, system-ui, sans-serif';
    ctx.strokeStyle = '#22303f';
    ctx.fillStyle = '#7a90a5';
    ctx.setLineDash([3, 5]);
    for (let i = 0; i <= 4; i++) {
      const tx = scale.xd[0] + (i / 4) * (scale.xd[1] - scale.xd[0]);
      const px = scale.px(tx);
      ctx.beginPath(); ctx.moveTo(px, PAD.t); ctx.lineTo(px, H - PAD.b); ctx.stroke();
      ctx.textAlign = 'center';
      ctx.fillText(fmtTick(tx, state.logx, xm.digits), px, H - PAD.b + 20);
      const ty = scale.yd[0] + (i / 4) * (scale.yd[1] - scale.yd[0]);
      const py = scale.py(ty);
      ctx.beginPath(); ctx.moveTo(PAD.l, py); ctx.lineTo(W - PAD.r, py); ctx.stroke();
      ctx.textAlign = 'right';
      ctx.fillText(fmtTick(ty, state.logy, ym.digits), PAD.l - 8, py + 4);
    }
    ctx.setLineDash([]);
    ctx.fillStyle = '#93a5b5';
    ctx.font = '13px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`${xm.label}${xm.unit ? ` (${xm.unit})` : ''}${state.logx ? ' — log scale' : ''}`, W / 2, H - 10);
    ctx.save();
    ctx.translate(16, H / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText(`${ym.label}${ym.unit ? ` (${ym.unit})` : ''}${state.logy ? ' — log scale' : ''}`, 0, 0);
    ctx.restore();

    const selSet = new Set(selectedIdx);
    for (const [i, p] of points.entries()) {
      if (p.px < PAD.l || p.px > W - PAD.r || p.py < PAD.t || p.py > H - PAD.b) continue;
      ctx.globalAlpha = brush && !selSet.has(i) ? 0.14 : 0.62;
      ctx.fillStyle = colorOf(p.city);
      ctx.beginPath();
      ctx.arc(p.px, p.py, radiusOf(p.city), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    if (Number.isFinite(stats.fit.slope)) {
      ctx.strokeStyle = '#e3b341';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      const y0 = stats.fit.intercept + stats.fit.slope * scale.xd[0];
      const y1 = stats.fit.intercept + stats.fit.slope * scale.xd[1];
      ctx.moveTo(scale.px(scale.xd[0]), scale.py(Math.max(scale.yd[0], Math.min(scale.yd[1], y0))));
      ctx.lineTo(scale.px(scale.xd[1]), scale.py(Math.max(scale.yd[0], Math.min(scale.yd[1], y1))));
      ctx.stroke();
      ctx.lineWidth = 1;
    }
    if (dragRect) {
      ctx.strokeStyle = '#e3b341';
      ctx.fillStyle = 'rgba(227,179,65,.12)';
      const x = Math.min(dragRect.x0, dragRect.x1), y = Math.min(dragRect.y0, dragRect.y1);
      const w = Math.abs(dragRect.x1 - dragRect.x0), h = Math.abs(dragRect.y1 - dragRect.y0);
      ctx.fillRect(x, y, w, h);
      ctx.strokeRect(x, y, w, h);
    }
    if (hover) {
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(hover.px, hover.py, radiusOf(hover.city) + 3.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.lineWidth = 1;
    }
  });

  const toCanvas = (e: PointerEvent) => {
    const rect = (canvasRef.current as HTMLCanvasElement).getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * W,
      y: ((e.clientY - rect.top) / rect.height) * H,
    };
  };
  const nearest = (x: number, y: number): Pt | null => {
    let best: Pt | null = null;
    let bestD = 12 * 12;
    for (const p of inDomain) {
      const d = (p.px - x) ** 2 + (p.py - y) ** 2;
      if (d < bestD) { bestD = d; best = p; }
    }
    return best;
  };

  const exportCsv = (rows: { city: CityRow; x: number; y: number }[], name: string) => {
    downloadText(toCsv(rows.map(({ city, x, y }) => ({
      city: city.name, country: city.cc, slug: city.slug,
      [state.x]: x, [state.y]: y,
      streets: city.streets, population: city.pop, rarity: city.rarity,
    }))), name);
  };

  const regionLegend = useMemo(() => {
    if (state.color !== 'region') return [];
    const present = new Map<string, number>();
    for (const c of cities) present.set(String(c.macro), (present.get(String(c.macro)) ?? 0) + 1);
    return [...present.entries()]
      .map(([id, n]) => ({ region: regionById(id), n }))
      .filter((r) => r.region)
      .sort((a, b) => b.n - a.n);
  }, [cities, state.color]);

  return (
    <div>
      <div class="panel lab-controls" aria-label="Scatter controls">
        <Field label="X axis">
          <Select ariaLabel="X axis metric" value={state.x}
            onChange={(v) => setState({ x: v, logx: metricById(v).logByDefault ?? false })}
            options={METRICS.map((m) => [m.id, m.label] as const)} />
        </Field>
        <Field label="Y axis">
          <Select ariaLabel="Y axis metric" value={state.y}
            onChange={(v) => setState({ y: v, logy: metricById(v).logByDefault ?? false })}
            options={METRICS.map((m) => [m.id, m.label] as const)} />
        </Field>
        <Field label="Colour">
          <Select ariaLabel="Colour by" value={state.color}
            onChange={(v) => setState({ color: v })}
            options={[['region', 'Macro-region'], ['country', 'Country median rarity'], ['none', 'Uniform']]} />
        </Field>
        <Field label="Size">
          <Select ariaLabel="Point size" value={state.size}
            onChange={(v) => setState({ size: v })}
            options={[['pop', 'Population'], ['streets', 'Streets'], ['uniform', 'Uniform']]} />
        </Field>
        <Toggle label="Log X" checked={state.logx} onChange={(v) => setState({ logx: v })} />
        <Toggle label="Log Y" checked={state.logy} onChange={(v) => setState({ logy: v })} />
        <button class="btn small" onClick={() => {
          setState({ x: state.y, y: state.x, logx: state.logy, logy: state.logx });
        }}>Swap axes</button>
      </div>

      <div class="panel" style={{ padding: 14 }}>
        <div class="scatter-wrap">
          <canvas
            ref={canvasRef} class="scatter" width={W} height={H}
            role="img"
            aria-label={`Scatter plot: ${xm.label} versus ${ym.label}, ${fmt(stats.n)} cities. Spearman correlation ${fmt(stats.rho, 2)}.`}
            onPointerDown={(e) => {
              const p = toCanvas(e as unknown as PointerEvent);
              dragRef.current = { ...p, moved: false };
              (e.target as HTMLElement).setPointerCapture((e as unknown as PointerEvent).pointerId);
            }}
            onPointerMove={(e) => {
              const p = toCanvas(e as unknown as PointerEvent);
              if (dragRef.current) {
                const d = dragRef.current;
                if (Math.abs(p.x - d.x) + Math.abs(p.y - d.y) > 6) d.moved = true;
                if (d.moved) setDragRect({ x0: d.x, y0: d.y, x1: p.x, y1: p.y });
              } else {
                setHover(nearest(p.x, p.y));
              }
            }}
            onPointerUp={(e) => {
              const p = toCanvas(e as unknown as PointerEvent);
              const d = dragRef.current;
              dragRef.current = null;
              setDragRect(null);
              if (!d) return;
              if (d.moved) {
                setBrush({
                  x0: scale.invX(d.x), x1: scale.invX(p.x),
                  y0: scale.invY(d.y), y1: scale.invY(p.y),
                });
              } else {
                const hit = nearest(p.x, p.y);
                setPicked(hit?.city ?? null);
              }
            }}
            onPointerLeave={() => setHover(null)}
          />
          {hover && (
            <div class="scatter-tip" style={{
              left: `${Math.min(88, (hover.px / W) * 100)}%`,
              top: `${Math.max(0, (hover.py / H) * 100 - 4)}%`,
            }}>
              <strong dir="auto">{String(hover.city.name)}</strong> · {String(hover.city.cc)}<br />
              {xm.short}: {fmt(hover.x, xm.digits)}{xm.unit} · {ym.short}: {fmt(hover.y, ym.digits)}{ym.unit}<br />
              <span class="muted">{fmt(num(hover.city.streets))} streets · rarity {fmt(num(hover.city.rarity), 1)}</span>
            </div>
          )}
        </div>

        <div class="lab-stats" role="status">
          <span><strong class="num">{fmt(stats.n)}</strong> cities plotted
            {inDomain.length < points.length && <> ({fmt(points.length - inDomain.length)} outside axis range)</>}</span>
          <span>Spearman ρ <strong class="num">{fmt(stats.rho, 3)}</strong> ({corrLabel(stats.rho)})</span>
          <span>Pearson r <strong class="num">{fmt(stats.r, 3)}</strong>{state.logx || state.logy ? ' on log scale' : ''}</span>
          <span>Trend R² <strong class="num">{fmt(stats.fit.r2, 3)}</strong></span>
        </div>
        <p class="muted small" style={{ margin: '6px 0 0' }}>
          Drag to brush a region; click a point to inspect it. {xm.explain} {ym.explain}
        </p>
        <MetricSource metric={xm} />
        <MetricSource metric={ym} />
        {state.color === 'region' && (
          <div class="region-legend" aria-label="Region colours">
            {regionLegend.map(({ region, n }) => (
              <span key={region!.id} class="region-key">
                <i style={{ background: region!.color }} />{region!.name} ({fmt(n)})
              </span>
            ))}
          </div>
        )}
        {state.color === 'country' && (
          <div style={{ marginTop: 8 }}>
            <span class="muted small">Country median rarity </span>
            <GradientLegend lo={10} hi={100} />
          </div>
        )}
        <div class="export-bar">
          <button class="btn small" onClick={() => exportCsv(raw, `wsr-scatter-${state.x}-${state.y}.csv`)}>
            CSV (plotted cities)
          </button>
          <button class="btn small" onClick={() =>
            canvasRef.current?.toBlob((b) => b && downloadBlob(b, `wsr-scatter-${state.x}-${state.y}.png`), 'image/png')}>
            PNG
          </button>
          <ShareButtons updatedAt={summary?.updated_at} />
        </div>
      </div>

      {picked && (
        <div class="panel" aria-live="polite">
          <h3 dir="auto">{String(picked.name)} <span class="muted">· {String(picked.cc)}</span></h3>
          <p class="muted" style={{ marginTop: 0 }}>
            {xm.label}: <strong class="num">{fmt(num(picked[state.x]), xm.digits)}{xm.unit}</strong> ·{' '}
            {ym.label}: <strong class="num">{fmt(num(picked[state.y]), ym.digits)}{ym.unit}</strong> ·{' '}
            {fmt(num(picked.streets))} streets · rarity {fmt(num(picked.rarity), 1)}
          </p>
          <p style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: 0 }}>
            <a class="btn small primary" href={`#/city/${picked.cc}/${picked.slug}`}>Open profile</a>
            <button class="btn small" onClick={() => addToCompare(cityId(picked))}>+ Compare</button>
            <a class="btn small" href={`#/atlas?cc=${picked.cc}&min=20`}>Show on Atlas</a>
          </p>
        </div>
      )}

      {brush && selStats && (
        <div class="panel" aria-live="polite">
          <h3>Brush selection — {fmt(selected.length)} cities</h3>
          <table class="data mini">
            <thead><tr><th>Measure</th><th class="n">Median</th><th class="n">Mean</th><th class="n">p25–p75</th><th class="n">Range</th></tr></thead>
            <tbody>
              <tr>
                <td>{xm.label}</td>
                <td class="n num">{fmt(selStats.x.median, xm.digits)}{xm.unit}</td>
                <td class="n num">{fmt(selStats.x.mean, xm.digits)}{xm.unit}</td>
                <td class="n num">{fmt(selStats.x.p25, xm.digits)}–{fmt(selStats.x.p75, xm.digits)}</td>
                <td class="n num">{fmt(selStats.x.min, xm.digits)}–{fmt(selStats.x.max, xm.digits)}</td>
              </tr>
              <tr>
                <td>{ym.label}</td>
                <td class="n num">{fmt(selStats.y.median, ym.digits)}{ym.unit}</td>
                <td class="n num">{fmt(selStats.y.mean, ym.digits)}{ym.unit}</td>
                <td class="n num">{fmt(selStats.y.p25, ym.digits)}–{fmt(selStats.y.p75, ym.digits)}</td>
                <td class="n num">{fmt(selStats.y.min, ym.digits)}–{fmt(selStats.y.max, ym.digits)}</td>
              </tr>
            </tbody>
          </table>
          <p class="muted small">
            Highest {ym.short.toLowerCase()} in selection:{' '}
            {selStats.top.map((p, i) => (
              <span key={cityId(p.city)}>
                {i > 0 && ' · '}
                <a href={`#/city/${p.city.cc}/${p.city.slug}`} dir="auto">{String(p.city.name)}</a>
                {' '}({fmt(p.y, ym.digits)}{ym.unit})
              </span>
            ))}
          </p>
          <div class="export-bar">
            <button class="btn small" onClick={() => exportCsv(selected, 'wsr-brush-selection.csv')}>
              CSV (selection)
            </button>
            <button class="btn small" onClick={() => {
              selected.slice(0, 4).forEach((p) => addToCompare(cityId(p.city)));
            }}>Add top 4 to compare</button>
            <button class="btn small" onClick={() => setBrush(null)}>Clear brush</button>
          </div>
        </div>
      )}
      <Caveat>
        Correlation is not causation, and rarity is within-country: a “relationship” can partly
        reflect which countries dominate the filter. Widths are Microsoft ML detections;
        founding years: <CoverageNote metric={metricById('founded')} />. {allCities.length > 0 && (
          <>Pool: {fmt(allCities.length)} cities before filters.</>
        )}
      </Caveat>
    </div>
  );
}
