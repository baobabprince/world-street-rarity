import { describe, expect, it } from 'vitest';
import {
  METRICS, COUNTRY_METRICS, SOURCE_REGISTRY, NO_DATA,
  coverageText, formatMetricValue, isMissingValue,
  metricById, provenanceSummary, sourceVersion,
  type ManifestLike,
} from './metrics';

/* #39 acceptance: every major metric has an identified source and
 * method, version/coverage come from the manifest (#37), observed /
 * modeled / derived are distinguishable, and missing coverage is
 * never displayed as zero. */

const manifest: ManifestLike = {
  dataset_version: '2026-12-22+overture.2026-11-18.0',
  snapshot_date: '2026-12-22',
  sources: [
    { name: 'Overture Maps (places/divisions/transportation, incl. OpenStreetMap)', version: '2026-11-18.0' },
    { name: 'Microsoft ML road detections (road widths)', version: '2025.04.28' },
    { name: 'Wikidata (concepts, founding years, gender)', version: null },
  ],
  coverage: {
    cities: 24694,
    cities_with_founded_year_pct: 43.4,
    cities_with_road_width_pct: 95.2,
  },
};

describe('metric provenance registry (#39)', () => {
  it('every city and country metric carries full provenance', () => {
    for (const m of [...METRICS, ...COUNTRY_METRICS]) {
      expect(m.prov.sources.length, m.id).toBeGreaterThan(0);
      for (const id of m.prov.sources) expect(SOURCE_REGISTRY[id], m.id).toBeDefined();
      expect(['observed', 'modeled', 'derived'], m.id).toContain(m.prov.kind);
      expect(m.prov.method.length, m.id).toBeGreaterThan(10);
      expect(m.prov.coverage.length, m.id).toBeGreaterThan(3);
      expect(m.prov.limitations.length, m.id).toBeGreaterThan(10);
    }
  });

  it('distinguishes observed, modeled and derived values', () => {
    expect(metricById('pop').prov.kind).toBe('observed');
    expect(metricById('founded').prov.kind).toBe('observed');
    expect(metricById('mean_width').prov.kind).toBe('modeled');
    expect(metricById('mean_width').prov.sources).toEqual(['microsoft']);
    expect(metricById('rarity').prov.kind).toBe('derived');
    expect(metricById('rarity').prov.sources).toEqual(['overture']);
  });

  it('reads source versions from the manifest, not hard-coded strings', () => {
    expect(sourceVersion(manifest, 'overture')).toBe('2026-11-18.0');
    expect(sourceVersion(manifest, 'microsoft')).toBe('2025.04.28');
    // Wikidata is a live API: unpinned, reported as such
    expect(sourceVersion(manifest, 'wikidata')).toBeNull();
    expect(sourceVersion(null, 'overture')).toBeNull();
    expect(provenanceSummary(metricById('rarity').prov, manifest))
      .toContain('Overture/OSM 2026-11-18.0');
    expect(provenanceSummary(metricById('mean_width').prov, manifest))
      .toContain('Modeled (ML)');
  });

  it('coverage percentages come from the manifest snapshot', () => {
    expect(coverageText(metricById('founded').prov, manifest)).toContain('43.4%');
    expect(coverageText(metricById('mean_width').prov, manifest)).toContain('95.2%');
    // Without a manifest it degrades to plain words, never a stale number
    expect(coverageText(metricById('founded').prov, null)).not.toMatch(/\d+%/);
  });

  it('missing coverage is displayed as no data, never zero', () => {
    const width = metricById('mean_width');
    expect(formatMetricValue(width, null)).toBe(NO_DATA);
    expect(formatMetricValue(width, undefined)).toBe(NO_DATA);
    expect(formatMetricValue(width, NaN)).toBe(NO_DATA);
    expect(formatMetricValue(width, 0)).toBe('0.0 m');
    expect(formatMetricValue(metricById('exclusive'), null)).toBe(NO_DATA);
    expect(formatMetricValue(metricById('exclusive'), 0)).toBe('0.0%');
    expect(isMissingValue(null)).toBe(true);
    expect(isMissingValue(0)).toBe(false);
  });
});
