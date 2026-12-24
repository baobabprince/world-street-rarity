import { describe, expect, it } from 'vitest';
import {
  categoryLabel, categoryShares, isConfident, type CategoriesSummary,
} from './categories';

const summary: CategoriesSummary = {
  meta: {
    model: 'gemini-decision-2', source: 'test', classified_at: '2026-12-24',
    confidence_threshold: 0.85,
    benchmark: { gold_names: 6176, accuracy_corrected: 0.92,
                 run_agreement: 0.983, at_threshold: 'x' },
    coverage: { shared_name_keys: 100, keys_classified: 40,
                keys_confident: 35, shared_incidences: 1000,
                incidences_classified: 900, incidences_confident: 800 },
    by_category_confident: {
      person: { names: 20, incidences: 600 },
      flora: { names: 15, incidences: 200 },
    },
    limitations: 'test',
  },
  categories: [
    { id: 'person', label: 'Person', color: '#e11d48' },
    { id: 'flora', label: 'Flora', color: '#10b981' },
  ],
};

describe('name categories', () => {
  it('confidence threshold separates fact from uncertain', () => {
    expect(isConfident([0, 85])).toBe(true);
    expect(isConfident([0, 84])).toBe(false);
    expect(isConfident(null)).toBe(false);
    expect(isConfident(undefined)).toBe(false);
  });
  it('labels resolve by index, missing stays null', () => {
    expect(categoryLabel(summary.categories, [1, 99])?.id).toBe('flora');
    expect(categoryLabel(summary.categories, null)).toBeNull();
    expect(categoryLabel(summary.categories, [9, 99])).toBeNull();
  });
  it('shares are of confident incidences, sorted desc', () => {
    const shares = categoryShares(summary);
    expect(shares[0].cat.id).toBe('person');
    expect(shares[0].share).toBeCloseTo(0.75);
    expect(shares[1].share).toBeCloseTo(0.25);
  });
});
