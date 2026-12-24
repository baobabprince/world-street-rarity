/** Street-name categories (#11): 13-way classification of shared name
 *  forms by what the name refers to, produced by Gemini Decision 2 and
 *  shipped as lazy shards (categories/<shard>.json, same sharding as
 *  the name index) so first paint never pays for it. Encoded entry:
 *  [categoryIndex, confidencePercent]. Below the confidence threshold
 *  the label is shown as uncertain, never as fact (#39). */

export interface CategoryMeta { id: string; label: string; color: string }
export type CategoryEntry = [number, number];

export interface CategoriesSummary {
  meta: {
    model: string;
    source: string;
    classified_at: string;
    confidence_threshold: number;
    benchmark: {
      gold_names: number; accuracy_corrected: number;
      run_agreement: number; at_threshold: string;
    };
    coverage: {
      shared_name_keys: number; keys_classified: number;
      keys_confident: number; shared_incidences: number;
      incidences_classified: number; incidences_confident: number;
    };
    by_category_confident: Record<string, { names: number; incidences: number }>;
    limitations: string;
  };
  categories: CategoryMeta[];
}

export const isConfident = (
  entry: CategoryEntry | null | undefined, threshold = 0.85,
): boolean => entry != null && entry[1] >= threshold * 100;

export function categoryLabel(
  categories: CategoryMeta[], entry: CategoryEntry | null | undefined,
): CategoryMeta | null {
  if (!entry) return null;
  return categories[entry[0]] ?? null;
}

/** Share (0-1) of confident incidences per category, sorted desc. */
export function categoryShares(summary: CategoriesSummary):
  { cat: CategoryMeta; names: number; incidences: number; share: number }[] {
  const total = summary.meta.coverage.incidences_confident || 1;
  return summary.categories
    .map((cat) => {
      const v = summary.meta.by_category_confident[cat.id]
        ?? { names: 0, incidences: 0 };
      return { cat, names: v.names, incidences: v.incidences,
               share: v.incidences / total };
    })
    .sort((a, b) => b.incidences - a.incidences);
}
