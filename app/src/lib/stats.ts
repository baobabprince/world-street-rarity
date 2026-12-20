/** Pure statistics for the Lab: correlation, regression, quantiles,
 *  brush summaries. Unit-tested in lab.test.ts. */

export const isNum = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v);

export function mean(xs: readonly number[]): number {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN;
}

export function quantile(sorted: readonly number[], p: number): number {
  if (!sorted.length) return NaN;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.floor(p * sorted.length)));
  return sorted[i];
}

export interface Summary {
  n: number; mean: number; median: number; p25: number; p75: number;
  min: number; max: number;
}

export function summarize(xs: readonly number[]): Summary {
  const s = [...xs].sort((a, b) => a - b);
  return {
    n: s.length,
    mean: mean(s),
    median: quantile(s, 0.5),
    p25: quantile(s, 0.25),
    p75: quantile(s, 0.75),
    min: s[0] ?? NaN,
    max: s[s.length - 1] ?? NaN,
  };
}

/** Pearson product-moment correlation of paired samples. */
export function pearson(xs: readonly number[], ys: readonly number[]): number {
  const n = Math.min(xs.length, ys.length);
  if (n < 3) return NaN;
  const mx = mean(xs.slice(0, n));
  const my = mean(ys.slice(0, n));
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx, dy = ys[i] - my;
    sxy += dx * dy; sxx += dx * dx; syy += dy * dy;
  }
  if (sxx === 0 || syy === 0) return NaN;
  return sxy / Math.sqrt(sxx * syy);
}

/** Average ranks (ties share the mean rank), 1-based. */
export function ranks(xs: readonly number[]): number[] {
  const order = xs.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0]);
  const out = new Array<number>(xs.length);
  let i = 0;
  while (i < order.length) {
    let j = i;
    while (j + 1 < order.length && order[j + 1][0] === order[i][0]) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) out[order[k][1]] = avg;
    i = j + 1;
  }
  return out;
}

/** Spearman rank correlation ρ. */
export function spearman(xs: readonly number[], ys: readonly number[]): number {
  const n = Math.min(xs.length, ys.length);
  if (n < 3) return NaN;
  return pearson(ranks(xs.slice(0, n)), ranks(ys.slice(0, n)));
}

export interface Ols { slope: number; intercept: number; r2: number; n: number }

/** Ordinary least squares y = intercept + slope·x, with R². */
export function ols(xs: readonly number[], ys: readonly number[]): Ols {
  const n = Math.min(xs.length, ys.length);
  if (n < 3) return { slope: NaN, intercept: NaN, r2: NaN, n };
  const mx = mean(xs.slice(0, n));
  const my = mean(ys.slice(0, n));
  let sxy = 0, sxx = 0;
  for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; }
  if (sxx === 0) return { slope: NaN, intercept: NaN, r2: NaN, n };
  const slope = sxy / sxx;
  const r = pearson(xs, ys);
  return { slope, intercept: my - slope * mx, r2: r * r, n };
}

/** Percentile rank (0–100) of v within values; null when unknown. */
export function percentileRank(v: number | null | undefined, values: readonly number[]): number | null {
  if (!isNum(v) || !values.length) return null;
  let below = 0;
  for (const x of values) if (x < v) below++;
  return Math.round((below / Math.max(1, values.length - 1)) * 1000) / 10;
}

export interface BrushRect { x0: number; x1: number; y0: number; y1: number }

/** Indices of points inside a data-space brush rectangle (inclusive). */
export function brushSelect(
  points: readonly { x: number; y: number }[],
  rect: BrushRect,
): number[] {
  const [xlo, xhi] = rect.x0 <= rect.x1 ? [rect.x0, rect.x1] : [rect.x1, rect.x0];
  const [ylo, yhi] = rect.y0 <= rect.y1 ? [rect.y0, rect.y1] : [rect.y1, rect.y0];
  const out: number[] = [];
  points.forEach((p, i) => {
    if (p.x >= xlo && p.x <= xhi && p.y >= ylo && p.y <= yhi) out.push(i);
  });
  return out;
}

/** Plain-language strength label for a correlation coefficient. */
export function corrLabel(r: number): string {
  if (!Number.isFinite(r)) return 'not enough data';
  const a = Math.abs(r);
  const strength = a < 0.1 ? 'negligible' : a < 0.3 ? 'weak' : a < 0.5 ? 'moderate' : a < 0.7 ? 'strong' : 'very strong';
  return `${strength} ${r >= 0 ? 'positive' : 'negative'}`;
}
