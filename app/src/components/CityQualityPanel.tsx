import { useMemo } from 'preact/hooks';
import type {
  CityQualityCountrySummary, CityQualitySummary, CityRow, CountryFull,
} from '../data/client';
import {
  buildCityQualityProfile, summarizeCompareQuality,
  CAVEAT_META, DIMENSION_LABELS, DIMENSION_ORDER, STATUS_META,
  type CityQualityProfile, type DimensionResult,
} from '../lib/cityQuality';

function QualityBadge({ dim }: { dim: Pick<DimensionResult, 'label' | 'tone'> }) {
  return <span class={`q-badge q-${dim.tone}`}>{dim.label}</span>;
}

/** City-detail panel (#34): 7 independent coverage dimensions + structured
 *  caveats, clearly separated from street-name rarity and rankings. */
export function CityQualityPanel({ city, countryCtx, countryName, fallbackCountryCities }: {
  city: CityRow;
  countryCtx?: CityQualityCountrySummary | null;
  countryName?: string;
  fallbackCountryCities?: number | null;
}) {
  const profile = useMemo(
    () => buildCityQualityProfile(city, countryCtx, fallbackCountryCities),
    [city, countryCtx, fallbackCountryCities],
  );

  return (
    <section class="panel quality-panel" aria-labelledby="city-quality-heading">
      <div class="quality-head">
        <div>
          <h3 id="city-quality-heading">Data quality &amp; coverage profile</h3>
          <p class="muted small" style={{ margin: 0 }}>
            Coverage is shown separately from street-name rarity and is never mixed into rankings.
            Missing values mean no data — not a low score.{' '}
            <a href="#/method?section=quality">How coverage is evaluated</a>
          </p>
        </div>
        <div class="quality-counts muted small">
          {profile.warnCount > 0 && <span class="q-pill q-sparse">{profile.warnCount} warn</span>}
          {profile.infoCount > 0 && <span class="q-pill q-moderate">{profile.infoCount} note</span>}
          {profile.caveats.length === 0 && <span class="q-pill q-strong">No caveats</span>}
        </div>
      </div>

      <div class="quality-grid">
        {profile.dimensionList.map((dim) => (
          <div class="quality-item" key={dim.id}>
            <div class="quality-item-head">
              <span class="quality-dim">{DIMENSION_LABELS[dim.id]}</span>
              <QualityBadge dim={dim} />
            </div>
            <p class="muted small quality-item-note">{dim.summary}</p>
          </div>
        ))}
      </div>

      <div class="quality-caveats-wrap">
        <h4>Coverage caveats{countryName ? ` (${countryName})` : ''}</h4>
        {profile.caveats.length === 0 ? (
          <p class="muted small" style={{ margin: 0 }}>
            No coverage caveats triggered for this city.
          </p>
        ) : (
          <ul class="quality-caveats">
            {profile.caveats.map((code) => {
              const meta = CAVEAT_META[code];
              return (
                <li key={code} class={`quality-caveat q-sev-${meta.severity}`}>
                  <span class={`q-sev-tag q-sev-${meta.severity}`}>
                    {meta.severity === 'warn' ? 'Warn' : 'Note'}
                  </span>
                  <span>
                    <strong>{meta.label}:</strong>{' '}
                    <span class="muted">{meta.detail}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}

/** Side-by-side quality matrix for City Comparator (#34). Kept separate from
 *  the percentile radar and metric table, with zero "best value" bolding. */
export function CityQualityCompare({ cities, ids, colors, qualitySummary, countriesFull }: {
  cities: (CityRow | null)[];
  ids: string[];
  colors: string[];
  qualitySummary: CityQualitySummary | null;
  countriesFull: CountryFull[] | null;
}) {
  const countryCitiesMap = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of countriesFull ?? []) m.set(c.code, c.cities);
    return m;
  }, [countriesFull]);

  const profiles: (CityQualityProfile | null)[] = useMemo(
    () => cities.map((c) => {
      if (!c) return null;
      const cc = String(c.cc);
      return buildCityQualityProfile(
        c,
        qualitySummary?.countries?.[cc] ?? null,
        countryCitiesMap.get(cc) ?? null,
      );
    }),
    [cities, qualitySummary, countryCitiesMap],
  );

  const summary = useMemo(() => summarizeCompareQuality(profiles), [profiles]);

  return (
    <section class="panel quality-panel" aria-labelledby="compare-quality-heading">
      <div class="quality-head">
        <div>
          <h3 id="compare-quality-heading">Data quality &amp; coverage comparison</h3>
          <p class="muted small" style={{ margin: 0 }}>
            Shown separately from rarity rankings and radar percentiles. Missing values render as{' '}
            <span class="no-data">No data</span>, never zero.{' '}
            <a href="#/method?section=quality">Method</a>
          </p>
        </div>
      </div>

      <p class={`quality-banner ${summary.hasWarnings ? 'is-warn' : 'is-ok'}`} role="status">
        {summary.summaryText}
      </p>

      <div class="table-scroll" style={{ padding: 0 }}>
        <table class="data compare-table">
          <caption class="sr-only">City data quality and coverage comparison</caption>
          <thead>
            <tr>
              <th>Dimension</th>
              {cities.map((c, i) => (
                <th key={ids[i]} style={{ color: colors[i] }}>
                  {c ? <a href={`#/city/${c.cc}/${c.slug}`} dir="auto">{String(c.name)}</a> : ids[i]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {DIMENSION_ORDER.map((dimId) => (
              <tr key={dimId}>
                <td class="muted">{DIMENSION_LABELS[dimId]}</td>
                {profiles.map((p, i) => {
                  const d = p?.dimensionList.find((x) => x.id === dimId);
                  return (
                    <td key={ids[i]}>
                      {d ? (
                        <div class="quality-cell">
                          <QualityBadge dim={d} />
                          <span class="muted small">{d.summary}</span>
                        </div>
                      ) : <span class="no-data">No data</span>}
                    </td>
                  );
                })}
              </tr>
            ))}
            <tr>
              <td class="muted">Active caveats</td>
              {profiles.map((p, i) => (
                <td key={ids[i]} class="small">
                  {!p ? <span class="no-data">No data</span>
                    : p.caveats.length === 0 ? <span class="muted">None</span>
                      : (
                        <span class="muted">
                          {p.warnCount > 0 ? `${p.warnCount} warn` : '0 warn'}
                          {p.infoCount > 0 ? ` · ${p.infoCount} note` : ''}
                        </span>
                      )}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Compact two-line coverage strip for the Atlas inspector sidebar (#34). */
export function CityQualityInline({ city, countryCtx, fallbackCountryCities }: {
  city: CityRow;
  countryCtx?: CityQualityCountrySummary | null;
  fallbackCountryCities?: number | null;
}) {
  const profile = useMemo(
    () => buildCityQualityProfile(city, countryCtx, fallbackCountryCities),
    [city, countryCtx, fallbackCountryCities],
  );
  const sample = STATUS_META.street_sample[profile.dimensions.street_sample];
  return (
    <div class="quality-inline">
      <div class="quality-inline-row">
        <span class="muted small">Coverage</span>
        <QualityBadge dim={sample} />
      </div>
      <div class="muted small">
        {profile.caveats.length === 0
          ? 'No caveats'
          : `${profile.warnCount} warn · ${profile.infoCount} note`}
        {' · '}
        <a href={`#/city/${city.cc}/${city.slug}`}>Full profile</a>
      </div>
    </div>
  );
}
