import { describe, expect, it } from 'vitest';
import {
  effectiveScale, distDomain, distX, binCount, distBins, DOT_PLOT_MAX_N,
} from './distribution';

const skewed = [
  ...Array.from({ length: 200 }, (_, i) => 50 + i * 3),
  900, 1400, 2823, // Spanish-style outliers
];

describe('effectiveScale', () => {
  it('auto follows logByDefault only for positive data', () => {
    expect(effectiveScale('auto', true, [1, 10, 100])).toBe('log');
    expect(effectiveScale('auto', true, [0, 10])).toBe('linear');
    expect(effectiveScale('auto', false, [1, 10])).toBe('linear');
    expect(effectiveScale('auto', undefined, [-5, 5])).toBe('linear');
  });
  it('explicit choice wins, log impossible with non-positive values', () => {
    expect(effectiveScale('linear', true, [1, 100])).toBe('linear');
    expect(effectiveScale('log', false, [1, 100])).toBe('log');
    expect(effectiveScale('log', false, [-1, 100])).toBe('linear');
  });
});

describe('distDomain', () => {
  it('linear clips extreme outliers and counts them', () => {
    const d = distDomain(skewed, 'linear');
    expect(d.hi).toBeLessThan(2823);
    expect(d.above).toBeGreaterThanOrEqual(1);
    expect(d.lo).toBeGreaterThanOrEqual(0);
    expect(d.ticks.length).toBeGreaterThanOrEqual(3);
    expect(d.ticks.every((t) => t >= d.lo && t <= d.hi)).toBe(true);
  });
  it('log keeps the full range, half-decade padded, decade ticks', () => {
    const d = distDomain(skewed, 'log');
    expect(d.lo).toBeLessThanOrEqual(50);
    expect(d.hi).toBeGreaterThanOrEqual(2823);
    expect(d.above).toBe(0);
    expect(d.ticks).toContain(100);
    expect(d.ticks).toContain(1000);
  });
  it('fixed domain respected with outlier counts', () => {
    const d = distDomain([-40, 0, 10, 35], 'linear', [-30, 30]);
    expect([d.lo, d.hi]).toEqual([-30, 30]);
    expect(d.below).toBe(1);
    expect(d.above).toBe(1);
  });
  it('degenerate inputs do not crash', () => {
    expect(distDomain([], 'linear').hi).toBeGreaterThan(0);
    const d = distDomain([7, 7, 7], 'linear');
    expect(d.hi).toBeGreaterThan(d.lo);
  });
});

describe('distX', () => {
  it('linear and log positions clamp to [0,1]', () => {
    const lin = distDomain([0, 100], 'linear', [0, 100]);
    expect(distX(50, lin)).toBeCloseTo(0.5);
    expect(distX(999, lin)).toBe(1);
    const log = distDomain([10, 1000], 'log');
    expect(distX(100, log)).toBeCloseTo(0.5, 1);
    expect(distX(1, log)).toBe(0);
  });
});

describe('binning', () => {
  it('bin count bounded 12–40', () => {
    const d = distDomain(skewed, 'log');
    const k = binCount(skewed, d);
    expect(k).toBeGreaterThanOrEqual(12);
    expect(k).toBeLessThanOrEqual(40);
    expect(binCount([1, 2], distDomain([1, 2], 'linear'))).toBe(12);
    const big = Array.from({ length: 20000 }, (_, i) => (i % 1000) / 10);
    expect(binCount(big, distDomain(big, 'linear', [0, 100]))).toBeLessThanOrEqual(40);
  });
  it('shared bins count in-domain values only, edges in data units', () => {
    const d = distDomain(skewed, 'linear');
    const bins = distBins(skewed, d, 20);
    expect(bins).toHaveLength(20);
    const counted = bins.reduce((s, b) => s + b.count, 0);
    expect(counted).toBe(skewed.length - d.above - d.below);
    expect(bins[0].lo).toBeCloseTo(d.lo);
    expect(bins[19].hi).toBeCloseTo(d.hi);
  });
  it('log bins are equal-ratio', () => {
    const d = distDomain([10, 10000], 'log');
    const bins = distBins([10, 100, 1000, 10000], d, 12);
    const ratio = bins[1].hi / bins[1].lo;
    expect(bins[5].hi / bins[5].lo).toBeCloseTo(ratio);
    expect(bins.reduce((s, b) => s + b.count, 0)).toBe(4);
  });
  it('dot-plot threshold', () => {
    expect(DOT_PLOT_MAX_N).toBe(15);
  });
});
