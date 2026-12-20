import { useEffect, useMemo, useState } from 'preact/hooks';
import { loadCountryCities, loadSummary, type CityRow } from '../data/client';
import { fmt, PageHead, Skeleton } from '../components/ui';
import { parseQuery } from '../urlstate';
import { getCompare, removeFromCompare, clearCompare } from '../lib/compare';
import { percentileLabel } from '../lib/logic';

const schema = { cities: { default: [] as string[] } };

const ROWS: { label: string; get: (c: CityRow) => string; pct?: string }[] = [
  { label: 'Rarity score', get: (c) => fmt(Number(c.rarity), 1), pct: 'rarity_pct_world' },
  { label: 'Streets', get: (c) => fmt(Number(c.streets)), pct: 'streets_pct_world' },
  { label: 'Exclusive names', get: (c) => `${fmt(Number(c.exclusive), 1)}%`, pct: 'exclusive_pct_world' },
  { label: 'Numbered names', get: (c) => `${fmt(Number(c.numbered), 1)}%`, pct: 'numbered_pct_world' },
  { label: 'Median street length', get: (c) => `${fmt(Number(c.median_street_m))} m`, pct: 'median_street_m_pct_world' },
  { label: 'Mean street width (ML)', get: (c) => (c.mean_width == null ? '—' : `${fmt(Number(c.mean_width), 1)} m`), pct: 'mean_width_pct_world' },
  { label: 'Population', get: (c) => fmt(Number(c.pop)), pct: 'pop_pct_world' },
  { label: 'Built-up area', get: (c) => `${fmt(Number(c.built_area), 1)} km²`, pct: 'built_area_pct_world' },
  { label: 'Density (built-up)', get: (c) => (c.density ? `${fmt(Number(c.density))} /km²` : '—'), pct: 'density_pct_world' },
  { label: 'Founded', get: (c) => (c.founded ? String(c.founded) : 'unknown') },
  { label: 'Boulevard cliché gap', get: (c) => (c.cliche_gap == null ? '—' : fmt(Number(c.cliche_gap), 1)) },
];

export function Compare({ query }: { query: string }) {
  const [cities, setCities] = useState<CityRow[] | null>(null);
  const [countryNames, setCountryNames] = useState<Record<string, string>>({});
  const [tray, setTray] = useState<string[]>(() => getCompare());
  const fromUrl0 = parseQuery(query, schema).cities;
  const idsKey = (fromUrl0.length ? fromUrl0 : tray).join(',');
  useEffect(() => {
    const ccs = [...new Set(idsKey.split(',').filter(Boolean).map((id) => id.split('/')[0]))];
    Promise.all(ccs.map((cc) => loadCountryCities(cc).catch(() => [] as CityRow[])))
      .then((lists) => setCities(lists.flat()));
  }, [idsKey]);
  useEffect(() => {
    loadSummary().then((s) => setCountryNames(Object.fromEntries(s.countries.map((c) => [c.code, c.name])))).catch(() => {});
    const onChange = () => setTray(getCompare());
    addEventListener('wsr-compare-changed', onChange);
    return () => removeEventListener('wsr-compare-changed', onChange);
  }, []);
  const fromUrl = parseQuery(query, schema).cities;
  const ids = fromUrl.length ? fromUrl : tray;
  const picked = useMemo(
    () => ids.map((id) => {
      const [cc, slug] = id.split('/');
      return cities?.find((c) => c.cc === cc && c.slug === slug) ?? null;
    }),
    [cities, ids.join(',')],
  );

  return (
    <main>
      <PageHead eyebrow="Compare" title="Side by side">
        Up to four cities, every measure with its worldwide percentile. The selection lives in the
        URL — copy the link to share this exact comparison. Full Lab compare (radar, distributions,
        export) arrives in phase 2.
      </PageHead>
      <div class="wrap" style={{ paddingTop: 26 }}>
        {!cities ? <Skeleton lines={8} /> : ids.length === 0 ? (
          <div class="panel">
            <h3 style={{ marginBottom: 8 }}>Nothing to compare yet</h3>
            <p class="muted" style={{ margin: 0 }}>
              Open any city profile and press “+ Compare”, or search above. Try{' '}
              <a href="#/compare?cities=TH/bangkok,US/hoffman-estates,FR/paris,IT/rome">Bangkok vs Hoffman Estates vs Paris vs Rome</a>.
            </p>
          </div>
        ) : (
          <>
            <div class="panel" style={{ padding: 8, overflowX: 'auto' }}>
              <table class="data compare-table">
                <thead>
                  <tr>
                    <th>Measure</th>
                    {picked.map((c, i) => (
                      <th key={ids[i]}>
                        {c ? (
                          <>
                            <a href={`#/city/${c.cc}/${c.slug}`}>{String(c.name)}</a>
                            <div class="muted" style={{ fontWeight: 400 }}>{countryNames[String(c.cc)] ?? c.cc}</div>
                          </>
                        ) : ids[i]}
                        <button class="btn small" style={{ marginTop: 6 }} onClick={() => removeFromCompare(ids[i])} aria-label={`Remove ${ids[i]} from comparison`}>Remove</button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {ROWS.map((row) => (
                    <tr key={row.label}>
                      <td class="muted">{row.label}</td>
                      {picked.map((c, i) => (
                        <td key={ids[i]} class="num">
                          {c ? row.get(c) : 'not found'}
                          {c && row.pct && c[row.pct] != null && (
                            <div class="muted" style={{ fontSize: '.8rem' }}>{percentileLabel(Number(c[row.pct]))} worldwide</div>
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p style={{ marginTop: 16 }}>
              <button class="btn" onClick={() => clearCompare()}>Clear comparison</button>{' '}
              <a class="btn" href="#/lab">Open in the Lab</a>
            </p>
            <p class="muted" style={{ fontSize: '.88rem' }}>
              Rarity is measured within each country, so cross-country gaps partly reflect country
              size and language isolation. Widths are Microsoft ML detections.
            </p>
          </>
        )}
      </div>
    </main>
  );
}
