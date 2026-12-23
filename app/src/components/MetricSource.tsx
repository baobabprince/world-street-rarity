import { useEffect, useState } from 'preact/hooks';
import { loadSummary, type ManifestInfo } from '../data/client';
import {
  KIND_LABEL, coverageText, provenanceSummary,
  type Metric, type CountryMetric,
} from '../lib/metrics';

/** Point-of-use provenance (#39): what kind of value this is, where it
 *  came from (version from the dataset manifest, #37), how much of the
 *  dataset it covers, its main limitation, and a link to the full
 *  source registry on the Method page. Manifest loads once and is
 *  cached by the data client; until it arrives the line renders
 *  without versions rather than blocking the view. */
export function MetricSource({ metric, manifest: given }: {
  metric: Metric | CountryMetric;
  manifest?: ManifestInfo | null;
}) {
  const [manifest, setManifest] = useState<ManifestInfo | null>(given ?? null);
  useEffect(() => {
    if (given !== undefined) { setManifest(given); return; }
    let live = true;
    loadSummary()
      .then((s) => { if (live) setManifest(s.manifest); })
      .catch(() => { /* provenance line still renders without versions */ });
    return () => { live = false; };
  }, [given]);

  const prov = metric.prov;
  return (
    <p class="metric-source muted small">
      <span class={`kind-badge kind-${prov.kind}`}>{KIND_LABEL[prov.kind]}</span>{' '}
      <strong>{metric.label}</strong> — {provenanceSummary(prov, manifest)}.{' '}
      {prov.method} {prov.limitations}{' '}
      <a href="#/method?section=sources">Source &amp; limits</a>
    </p>
  );
}

/** Compact coverage note for places that already explain the metric:
 *  live manifest percentage, never a hard-coded stale number. */
export function CoverageNote({ metric }: { metric: Metric | CountryMetric }) {
  const [manifest, setManifest] = useState<ManifestInfo | null>(null);
  useEffect(() => {
    let live = true;
    loadSummary()
      .then((s) => { if (live) setManifest(s.manifest); })
      .catch(() => {});
    return () => { live = false; };
  }, []);
  return <>{coverageText(metric.prov, manifest)}</>;
}
