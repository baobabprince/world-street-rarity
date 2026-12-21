import { describe, expect, it } from 'vitest';
import {
  CHAPTERS, barPct, chapterBySlug, chapterNeighbours, divergingPct, eraIndex, ratio,
} from './stories';

describe('story chapters metadata', () => {
  it('has 7 unique slugs in reading order', () => {
    expect(CHAPTERS).toHaveLength(7);
    expect(new Set(CHAPTERS.map((c) => c.slug)).size).toBe(7);
    expect(CHAPTERS[0].slug).toBe('cliches');
    expect(CHAPTERS[6].slug).toBe('israel-palestine');
  });
  it('resolves slugs and neighbours', () => {
    expect(chapterBySlug('age-of-cities')?.title).toBe('The age of cities');
    expect(chapterBySlug('nope')).toBeUndefined();
    const { prev, next } = chapterNeighbours('urban-geometry');
    expect(prev?.slug).toBe('prestige-gender');
    expect(next?.slug).toBe('numbered-nations');
    expect(chapterNeighbours('cliches').prev).toBeUndefined();
    expect(chapterNeighbours('israel-palestine').next).toBeUndefined();
  });
});

describe('chart helpers', () => {
  it('barPct clamps and guards', () => {
    expect(barPct(50, 100)).toBe(50);
    expect(barPct(150, 100)).toBe(100);
    expect(barPct(-5, 100)).toBe(0);
    expect(barPct(10, 0)).toBe(0);
    expect(barPct(Number.NaN, 100)).toBe(0);
  });
  it('divergingPct centres at zero', () => {
    expect(divergingPct(0, 15)).toBe(50);
    expect(divergingPct(15, 15)).toBe(100);
    expect(divergingPct(-15, 15)).toBe(0);
    expect(divergingPct(-7.5, 15)).toBe(25);
  });
  it('ratio guards zero', () => {
    expect(ratio(693, 193)).toBe(3.6);
    expect(ratio(10, 0)).toBeNull();
  });
  it('eraIndex matches build buckets', () => {
    expect(eraIndex(-9600)).toBe(0);
    expect(eraIndex(0)).toBe(1);
    expect(eraIndex(1850)).toBe(4);
    expect(eraIndex(2025)).toBe(7);
  });
});
