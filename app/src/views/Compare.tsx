import { useEffect, useState } from 'preact/hooks';
import {
  loadCitiesLab, loadCountriesFull, loadSummary,
  type CityRow, type CountryFull, type SlimSummary,
} from '../data/client';
import { PageHead, Skeleton } from '../components/ui';
import { parseQuery } from '../urlstate';
import { labSchema, type LabState } from './lab/state';
import { ComparePanel } from './lab/ComparePanel';

/* #/compare?cities=TH/bangkok,FR/paris&countries=IT,JP — the shareable
   compare page; same panel as the Lab's Compare view. */

const schema = {
  cities: { default: [] as string[] },
  countries: { default: [] as string[] },
};

export function Compare({ query }: { query: string }) {
  const initial = parseQuery(query, schema);
  const [cityIds, setCityIds] = useState<string[]>(initial.cities);
  const [countries, setCountries] = useState<string[]>(initial.countries);
  const [cities, setCities] = useState<CityRow[] | null>(null);
  const [countriesFull, setCountriesFull] = useState<CountryFull[] | null>(null);
  const [summary, setSummary] = useState<SlimSummary | null>(null);

  useEffect(() => {
    loadCitiesLab().then(setCities).catch(() => {});
    loadCountriesFull().then(setCountriesFull).catch(() => {});
    loadSummary().then(setSummary).catch(() => {});
  }, []);

  const syncUrl = (nextCities: string[], nextCountries: string[]) => {
    const params = new URLSearchParams();
    if (nextCities.length) params.set('cities', nextCities.join(','));
    if (nextCountries.length) params.set('countries', nextCountries.join(','));
    const s = params.toString();
    history.replaceState(null, '', `#/compare${s ? `?${s}` : ''}`);
  };

  const state: LabState = {
    ...Object.fromEntries(
      Object.entries(labSchema).map(([k, v]) => [k, v.default]),
    ) as LabState,
    countries,
  };

  return (
    <main>
      <PageHead eyebrow="Compare" title="Side by side">
        Up to four cities and four countries, percentile radar and full matrix — including the
        twelve classic presets. The selection lives in the URL; copy the link to share it, or
        open the <a href="#/lab?view=compare">Lab compare view</a> for the same panel beside the
        scatter and table.
      </PageHead>
      <div class="wrap" style={{ paddingTop: 22, display: 'grid', gap: 18 }}>
        {!cities ? <Skeleton lines={8} /> : (
          <ComparePanel
            allCities={cities}
            countriesFull={countriesFull}
            summary={summary}
            state={state}
            setState={(patch) => {
              if (patch.countries) {
                setCountries(patch.countries);
                syncUrl(cityIds, patch.countries);
              }
            }}
            cityIds={cityIds}
            onCityIds={(ids) => { setCityIds(ids); syncUrl(ids, countries); }}
          />
        )}
        {cityIds.length === 0 && (
          <p class="muted">
            Nothing selected yet — try a preset above, or{' '}
            <a href="#/compare?cities=TH/bangkok,US/hoffman-estates,FR/paris,IT/rome">
              Bangkok vs Hoffman Estates vs Paris vs Rome
            </a>.
          </p>
        )}
      </div>
    </main>
  );
}
