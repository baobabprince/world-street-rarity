/** Pure scale/binning logic for Lab Distributions. Unit-tested.
 *  Design: shared bins across rows; log scale for heavily skewed metrics;
 *  linear domain clipped to pooled p0.5–p99.5 with outliers counted,
 *  never silently dropped. */
import { quantile } from './stats';

export type DistScale = 'linear' | 'log';

export interface DistDomain {
  scale: DistScale;
  /** data-space domain actually plotted */
  lo: number; hi: number;
  /** pooled values outside [lo,hi] (excluded from bins/dots, annotated) */
  below: number; above: number;
  ticks: number[];
}

const sorted = (xs: readonly number[]) =>
  xs.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);

/** Effective scale: explicit user choice wins; 'auto' follows the metric's
 *  logByDefault flag, but only when every value is positive. */
export function effectiveScale(
  choice: string, logByDefault: boolean | undefined, values: readonly number[],
): DistScale {
  const canLog = values.length > 0 && values.every((v) => v > 0);
  if (choice === 'log') return canLog ? 'log' : 'linear';
  if (choice === 'linear') return 'linear';
  return logByDefault && canLog ? 'log' : 'linear';
}

function niceTicks(lo: number, hi: number, target = 5): number[] {
  const span = hi - lo;
  if (!(span > 0)) return [lo];
  const raw = span / target;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag)
    .find((s) => span / s <= target + 1) ?? 10 * mag;
  const ticks: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) {
    ticks.push(Math.round(v / step) * step);
  }
  return ticks.length >= 2 ? ticks : [lo, hi];
}

function logTicks(lo: number, hi: number): number[] {
  const ticks: number[] = [];
  const decades = Math.log10(hi) - Math.log10(lo);
  for (let e = Math.ceil(Math.log10(lo)); 10 ** e <= hi; e++) {
    ticks.push(10 ** e);
    if (decades <= 2.2 && 3 * 10 ** e <= hi) ticks.push(3 * 10 ** e);
  }
  return ticks.sort((a, b) => a - b);
}

/**
 * Robust plotted domain for pooled group values.
 * - Bounded metrics (fixedDomain within [0,100] or [-30,30]-style signed
 *   small ranges passed by caller) keep their fixed domain in linear mode.
 * - Log: full positive range padded to half-decades — outliers stay visible.
 * - Linear otherwise: pooled p0.5–p99.5, padded 2%, floored at 0 for
 *   non-negative data when the clip point is near zero.
 */
export function distDomain(
  values: readonly number[], scale: DistScale,
  fixedDomain?: [number, number],
): DistDomain {
  const all = sorted(values);
  if (!all.length) {
    const [lo, hi] = fixedDomain ?? [0, 1];
    return { scale: 'linear', lo, hi, below: 0, above: 0, ticks: niceTicks(lo, hi) };
  }
  if (scale === 'log' && all[0] > 0) {
    const lo = 10 ** (Math.floor(Math.log10(all[0]) * 2) / 2);
    const hi = 10 ** (Math.ceil(Math.log10(all[all.length - 1]) * 2) / 2);
    return {
      scale, lo, hi: hi > lo ? hi : lo * 10,
      below: 0, above: 0, ticks: logTicks(lo, hi > lo ? hi : lo * 10),
    };
  }
  if (fixedDomain) {
    const [lo, hi] = fixedDomain;
    return {
      scale: 'linear', lo, hi,
      below: all.filter((v) => v < lo).length,
      above: all.filter((v) => v > hi).length,
      ticks: niceTicks(lo, hi),
    };
  }
  let lo = quantile(all, 0.005);
  let hi = quantile(all, 0.995);
  if (hi <= lo) { lo = all[0]; hi = all[all.length - 1]; }
  if (hi <= lo) hi = lo + 1;
  const pad = (hi - lo) * 0.02;
  lo -= pad; hi += pad;
  if (all[0] >= 0 && lo < (hi - lo) * 0.15) lo = 0;
  return {
    scale: 'linear', lo, hi,
    below: all.filter((v) => v < lo).length,
    above: all.filter((v) => v > hi).length,
    ticks: niceTicks(lo, hi),
  };
}

/** Map a data value to [0,1] plot position (clamped). */
export function distX(v: number, d: DistDomain): number {
  const t = d.scale === 'log'
    ? (Math.log10(Math.max(v, d.lo)) - Math.log10(d.lo)) /
      (Math.log10(d.hi) - Math.log10(d.lo))
    : (v - d.lo) / (d.hi - d.lo);
  return Math.min(1, Math.max(0, t));
}

const toDisplay = (v: number, scale: DistScale) =>
  scale === 'log' ? Math.log10(v) : v;
const fromDisplay = (v: number, scale: DistScale) =>
  scale === 'log' ? 10 ** v : v;

/** Freedman–Diaconis bin count on the display (possibly log) scale,
 *  bounded to [12, 40]; falls back to sqrt rule when IQR is 0. */
export function binCount(values: readonly number[], d: DistDomain): number {
  const xs = sorted(values)
    .filter((v) => v >= d.lo && v <= d.hi)
    .map((v) => toDisplay(v, d.scale));
  const n = xs.length;
  if (n < 2) return 12;
  const span = toDisplay(d.hi, d.scale) - toDisplay(d.lo, d.scale);
  const iqr = quantile(xs, 0.75) - quantile(xs, 0.25);
  let k: number;
  if (iqr > 0 && span > 0) {
    const width = 2 * iqr * n ** (-1 / 3);
    k = Math.ceil(span / width);
  } else {
    k = Math.ceil(Math.sqrt(n));
  }
  return Math.min(40, Math.max(12, k));
}

export interface DistBin { lo: number; hi: number; count: number }

/** Shared-edge bins for one group; values outside the domain are excluded
 *  (caller annotates them via domain below/above per group). */
export function distBins(
  values: readonly number[], d: DistDomain, bins: number,
): DistBin[] {
  const dlo = toDisplay(d.lo, d.scale);
  const dhi = toDisplay(d.hi, d.scale);
  const w = (dhi - dlo) / bins;
  const out: DistBin[] = Array.from({ length: bins }, (_, i) => ({
    lo: fromDisplay(dlo + i * w, d.scale),
    hi: fromDisplay(dlo + (i + 1) * w, d.scale),
    count: 0,
  }));
  for (const v of values) {
    if (!Number.isFinite(v) || v < d.lo || v > d.hi) continue;
    const i = Math.min(bins - 1,
      Math.floor((toDisplay(v, d.scale) - dlo) / w));
    out[Math.max(0, i)].count++;
  }
  return out;
}

/** Groups smaller than this render as a dot/strip plot, not a histogram. */
export const DOT_PLOT_MAX_N = 15;
