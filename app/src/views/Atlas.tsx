import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type * as ML from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import {
  loadCitiesLab, loadSummary, loadConcepts, loadFootprint, loadConceptFootprint,
  loadNameShard, lookupName, loadCityQualitySummary,
  type CityRow, type SlimSummary, type ConceptsData, type CityQualitySummary,
} from '../data/client';
import { fmt, PageHead, Skeleton } from '../components/ui';
import { MetricSource } from '../components/MetricSource';
import { CityQualityInline } from '../components/CityQualityPanel';
import {
  Field, Select, MinStreetsSelect, GradientLegend, ShareButtons, Caveat,
} from '../components/controls';
import { parseQuery, serializeQuery, type QuerySchema } from '../urlstate';
import {
  METRICS, COUNTRY_METRICS, metricById, countryMetricById, isMetricId,
  GRADIENT_STOPS,
} from '../lib/metrics';
import { MACRO_REGIONS, regionById } from '../lib/regions';
import { fold } from '../lib/logic';
import { getCompare, subscribeCompare, addToCompare } from '../lib/compare';
import { isNum } from '../lib/stats';

/* Atlas: MapLibre GL night map. Country dots + GPU city points, name /
   concept footprint mode, compare highlighting. All state in the URL.
   Basemap: CARTO dark-matter (free, no key, OSM attribution); if tiles
   fail, falls back to a blank night style — data layers keep working. */

const BASEMAP_STYLE = 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json';
const BLANK_STYLE = {
  version: 8,
  sources: {},
  layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#0a0e13' } }],
} as unknown as ML.StyleSpecification;

type AtlasState = {
  layer: string;      // cities | countries | both
  metric: string;     // city metric id
  cmetric: string;    // country metric id
  size: string;       // streets | pop | built_area | uniform
  min: number;
  region: string;     // macro-region id or ALL
  cc: string;         // country code or ALL
  name: string;       // street-name key footprint
  concept: string;    // concept id footprint
  base: string;       // dark | none
  bench: boolean;     // include NY/SG benchmark cities
  lat: number; lon: number; z: number;
};
const schema: QuerySchema<AtlasState> = {
  layer: { default: 'cities', parse: (r) => (['cities', 'countries', 'both'].includes(r) ? r : undefined) },
  metric: { default: 'rarity', parse: (r) => (isMetricId(r) ? r : undefined) },
  cmetric: { default: 'median_rarity', parse: (r) => (COUNTRY_METRICS.some((m) => m.id === r) ? r : undefined) },
  size: { default: 'streets', parse: (r) => (['streets', 'pop', 'built_area', 'uniform'].includes(r) ? r : undefined) },
  min: { default: 500, parse: (r) => { const n = parseInt(r, 10); return [20, 50, 100, 250, 500, 1000].includes(n) ? n : undefined; } },
  region: { default: 'ALL' },
  cc: { default: 'ALL' },
  name: { default: '' },
  concept: { default: '' },
  base: { default: 'dark', parse: (r) => (['dark', 'none'].includes(r) ? r : undefined) },
  bench: { default: false },
  lat: { default: 24 }, lon: { default: 12 }, z: { default: 1.6 },
};

const num = (v: unknown): number | null => (isNum(v as number) ? (v as number) : null);

function colorExpr(field: string, domain: [number, number]): unknown {
  const stops = GRADIENT_STOPS.flatMap(([t, c]) => [domain[0] + t * (domain[1] - domain[0]), c]);
  return [
    'case',
    ['==', ['get', field], null], '#42536a',
    ['interpolate', ['linear'], ['to-number', ['get', field]], ...stops],
  ];
}
function radiusExpr(size: string, base: number): unknown {
  if (size === 'uniform') return base;
  const field = size === 'pop' ? 'pop' : size === 'built_area' ? 'built_area' : 'streets';
  const hi = size === 'pop' ? 2000000 : size === 'built_area' ? 800 : 8000;
  return ['interpolate', ['linear'], ['sqrt', ['max', 0, ['to-number', ['get', field], 0]]],
    0, base * 0.55, Math.sqrt(hi), base * 3.4];
}

interface FootprintInfo { label: string; points: [number, number][]; href: string; kind: string }

export function Atlas({ query }: { query: string }) {
  const [state, setStateRaw] = useState<AtlasState>(() => parseQuery(query, schema));
  const stateRef = useRef(state);
  const setState = (patch: Partial<AtlasState>) => {
    const next = { ...stateRef.current, ...patch };
    stateRef.current = next;
    setStateRaw(next);
    history.replaceState(null, '', `#/atlas${serializeQuery(next, schema)}`);
  };

  const [summary, setSummary] = useState<SlimSummary | null>(null);
  const [cities, setCities] = useState<CityRow[] | null>(null);
  const [concepts, setConcepts] = useState<ConceptsData | null>(null);
  const [qualitySummary, setQualitySummary] = useState<CityQualitySummary | null>(null);
  const [error, setError] = useState('');
  const [mapReady, setMapReady] = useState(false);
  const [tilesFailed, setTilesFailed] = useState(false);
  const [selected, setSelected] = useState<CityRow | null>(null);
  const [selectedCountry, setSelectedCountry] = useState<string>('');
  const [footprint, setFootprint] = useState<FootprintInfo | null>(null);
  const [compareIds, setCompareIds] = useState<string[]>(() => getCompare());
  const [searchText, setSearchText] = useState('');
  const [searchHits, setSearchHits] = useState<{ kind: string; label: string; meta: string; value: string }[]>([]);

  const mapEl = useRef<HTMLDivElement>(null);
  const mapRef = useRef<ML.Map | null>(null);
  const popupRef = useRef<ML.Popup | null>(null);
  const citiesRef = useRef<CityRow[] | null>(null);
  citiesRef.current = cities;

  useEffect(() => {
    loadSummary().then(setSummary).catch(() => setError('Could not load the dataset summary.'));
    loadCitiesLab().then(setCities).catch(() => setError('Could not load city data.'));
    loadConcepts().then(setConcepts).catch(() => {});
    loadCityQualitySummary().then(setQualitySummary).catch(() => {});
    return subscribeCompare(setCompareIds);
  }, []);

  const filtered = useMemo(() => (cities ?? []).filter((c) =>
    Number(c.streets) >= state.min &&
    (state.bench || !c.benchmark) &&
    (state.region === 'ALL' || c.macro === state.region) &&
    (state.cc === 'ALL' || c.cc === state.cc),
  ), [cities, state.min, state.bench, state.region, state.cc]);

  /* ---- map lifecycle ---- */
  useEffect(() => {
    if (!mapEl.current || mapRef.current) return;
    let cancelled = false;
    (async () => {
      const maplibregl = (await import('maplibre-gl')).default;
      if (cancelled || !mapEl.current) return;
      const s0 = stateRef.current;
      const map = new maplibregl.Map({
        container: mapEl.current,
        style: s0.base === 'none' ? BLANK_STYLE : BASEMAP_STYLE,
        center: [s0.lon, s0.lat],
        zoom: s0.z,
        minZoom: 1,
        maxZoom: 12,
        attributionControl: { compact: true },
        dragRotate: false,
      });
      mapRef.current = map;
      map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
      map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');
      popupRef.current = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 10 });

      let fellBack = false;
      map.on('error', () => {
        if (!fellBack && stateRef.current.base !== 'none' && !map.isStyleLoaded()) {
          fellBack = true;
          setTilesFailed(true);
          map.setStyle(BLANK_STYLE);
        }
      });

      const setupLayers = () => {
        if (map.getSource('cities')) return;
        map.addSource('countries', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
        map.addSource('cities', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
        map.addSource('footprint', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
        map.addSource('compare', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
        map.addLayer({
          id: 'countries', type: 'circle', source: 'countries',
          paint: {
            'circle-color': '#888', 'circle-opacity': 0.75,
            'circle-stroke-color': 'rgba(232,238,244,.55)', 'circle-stroke-width': 0.8,
            'circle-radius': ['interpolate', ['linear'], ['sqrt', ['get', 'cities']], 0, 4, 60, 22],
          },
        } as ML.CircleLayerSpecification);
        map.addLayer({
          id: 'cities', type: 'circle', source: 'cities',
          paint: {
            'circle-color': '#888', 'circle-opacity': 0.82,
            'circle-stroke-color': 'rgba(10,14,19,.65)', 'circle-stroke-width': 0.5,
            'circle-radius': 4,
          },
        } as ML.CircleLayerSpecification);
        map.addLayer({
          id: 'footprint', type: 'circle', source: 'footprint',
          paint: {
            'circle-color': '#e3b341', 'circle-opacity': 0.9,
            'circle-stroke-color': '#0a0e13', 'circle-stroke-width': 0.7,
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 1, 3, 6, 6],
          },
        } as ML.CircleLayerSpecification);
        map.addLayer({
          id: 'compare', type: 'circle', source: 'compare',
          paint: {
            'circle-color': 'rgba(0,0,0,0)', 'circle-opacity': 1,
            'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2,
            'circle-radius': 10,
          },
        } as ML.CircleLayerSpecification);
        setMapReady(true);
      };
      map.on('load', setupLayers);
      map.on('style.load', setupLayers);

      map.on('moveend', () => {
        const c = map.getCenter();
        const next = {
          ...stateRef.current,
          lat: Math.round(c.lat * 100) / 100,
          lon: Math.round(c.lng * 100) / 100,
          z: Math.round(map.getZoom() * 10) / 10,
        };
        stateRef.current = next;
        history.replaceState(null, '', `#/atlas${serializeQuery(next, schema)}`);
      });

      const pick = (e: ML.MapMouseEvent) => {
        const layers = ['cities', 'countries'].filter((l) => map.getLayer(l));
        const feats = map.queryRenderedFeatures(e.point, { layers });
        return feats[0];
      };
      map.on('mousemove', (e) => {
        const f = pick(e);
        map.getCanvas().style.cursor = f ? 'pointer' : '';
        const popup = popupRef.current;
        if (!f || !popup) { popup?.remove(); return; }
        const p = f.properties ?? {};
        const html = f.layer.id === 'cities'
          ? `<strong>${p.name}</strong> · ${p.cc}<br>Rarity ${fmt(num(p.rarity), 1)} · ${fmt(num(p.streets))} streets`
          : `<strong>${p.name}</strong><br>${fmt(num(p.cities))} cities · median rarity ${fmt(num(p.median_rarity), 1)}`;
        popup.setLngLat(e.lngLat).setHTML(html).addTo(map);
      });
      map.on('click', (e) => {
        const f = pick(e);
        if (!f) return;
        const p = f.properties ?? {};
        if (f.layer.id === 'cities') {
          const city = (citiesRef.current ?? []).find((c) => c.cc === p.cc && c.slug === p.slug);
          if (city) { setSelected(city); setSelectedCountry(''); }
        } else {
          setSelectedCountry(String(p.code));
          setSelected(null);
        }
      });
    })();
    return () => { cancelled = true; };
  }, []);

  /* basemap switch */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    map.setStyle(state.base === 'none' || tilesFailed ? BLANK_STYLE : BASEMAP_STYLE);
    // layers re-added by style.load handler; data effects below re-run on mapReady toggle
    setMapReady(false);
    const t = setTimeout(() => setMapReady(true), 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.base]);

  /* ---- data layers ---- */
  const cityFeatures = useMemo(() => ({
    type: 'FeatureCollection' as const,
    features: filtered.map((c) => ({
      type: 'Feature' as const,
      geometry: { type: 'Point' as const, coordinates: [Number(c.lon), Number(c.lat)] },
      properties: {
        slug: c.slug, cc: c.cc, name: c.name, streets: c.streets, pop: c.pop,
        built_area: c.built_area, rarity: c.rarity,
        ...Object.fromEntries(METRICS.map((m) => [m.id, num(c[m.id])])),
      },
    })),
  }), [filtered]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !map.getSource('cities')) return;
    (map.getSource('cities') as ML.GeoJSONSource).setData(cityFeatures as never);
    const m = metricById(state.metric);
    map.setPaintProperty('cities', 'circle-color', colorExpr(state.metric, m.domain) as never);
    map.setPaintProperty('cities', 'circle-radius', radiusExpr(state.size, 3.6) as never);
    map.setLayoutProperty('cities', 'visibility',
      state.layer === 'countries' ? 'none' : 'visible');
  }, [cityFeatures, state.metric, state.size, state.layer, mapReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !summary || !map.getSource('countries')) return;
    const cm = countryMetricById(state.cmetric);
    const features = summary.countries
      .filter((c) => state.region === 'ALL' || c.region === state.region)
      .map((c) => ({
        type: 'Feature' as const,
        geometry: { type: 'Point' as const, coordinates: [c.center[1], c.center[0]] },
        properties: {
          code: c.code, name: c.name, cities: c.cities,
          median_rarity: c.median_rarity, mean_exclusive: c.mean_exclusive,
          mean_numbered: c.mean_numbered, median_width: c.median_width,
          median_cliche_gap: c.median_cliche_gap, median_street_m: c.median_street_m,
        },
      }));
    (map.getSource('countries') as ML.GeoJSONSource)
      .setData({ type: 'FeatureCollection', features } as never);
    map.setPaintProperty('countries', 'circle-color', colorExpr(state.cmetric, cm.domain) as never);
    map.setLayoutProperty('countries', 'visibility',
      state.layer === 'cities' ? 'none' : 'visible');
  }, [summary, state.cmetric, state.layer, state.region, mapReady]);

  /* footprint */
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (state.name) {
        const [points, row] = await Promise.all([loadFootprint(state.name), lookupName(state.name)]);
        if (!cancelled) setFootprint({
          label: row ? row[1] : state.name, points,
          href: `#/name/${encodeURIComponent(state.name)}`, kind: 'Street name',
        });
      } else if (state.concept) {
        const points = await loadConceptFootprint(state.concept);
        const concept = concepts?.concepts.find((c) => c.id === state.concept);
        if (!cancelled) setFootprint({
          label: concept?.label ?? state.concept, points,
          href: `#/concept/${state.concept}`, kind: 'Concept',
        });
      } else if (!cancelled) setFootprint(null);
    })();
    return () => { cancelled = true; };
  }, [state.name, state.concept, concepts]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !map.getSource('footprint')) return;
    const features = (footprint?.points ?? []).map(([lat, lon]) => ({
      type: 'Feature' as const,
      geometry: { type: 'Point' as const, coordinates: [lon, lat] },
      properties: {},
    }));
    (map.getSource('footprint') as ML.GeoJSONSource)
      .setData({ type: 'FeatureCollection', features } as never);
  }, [footprint, mapReady]);

  /* compare highlight */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !cities || !map.getSource('compare')) return;
    const byId = new Map(cities.map((c) => [`${c.cc}/${c.slug}`, c]));
    const features = compareIds.flatMap((id) => {
      const c = byId.get(id);
      return c ? [{
        type: 'Feature' as const,
        geometry: { type: 'Point' as const, coordinates: [Number(c.lon), Number(c.lat)] },
        properties: { id },
      }] : [];
    });
    (map.getSource('compare') as ML.GeoJSONSource)
      .setData({ type: 'FeatureCollection', features } as never);
  }, [compareIds, cities, mapReady]);

  /* name/concept search */
  useEffect(() => {
    const q = searchText.trim();
    if (q.length < 2) { setSearchHits([]); return; }
    const t = setTimeout(async () => {
      const fq = fold(q);
      const [shard] = await Promise.all([loadNameShard(fq)]);
      const nameHits = shard
        .filter((r) => fold(r[0]).startsWith(fq) || fold(r[1]).startsWith(fq))
        .slice(0, 6)
        .map((r) => ({
          kind: 'name', label: r[1], value: r[0],
          meta: `${fmt(r[2])} cities · ${fmt(r[3])} countries`,
        }));
      const conceptHits = (concepts?.concepts ?? [])
        .filter((c) => fold(c.label).includes(fq) ||
          c.variants.some((v) => fold(v[1]) === fq || fold(v[2]) === fq))
        .slice(0, 4)
        .map((c) => ({
          kind: 'concept', label: c.label, value: c.id,
          meta: `concept · ${fmt(c.n_countries)} countries · ${fmt(c.total_cities)} cities`,
        }));
      setSearchHits([...conceptHits, ...nameHits]);
    }, 180);
    return () => clearTimeout(t);
  }, [searchText, concepts]);

  const flyToRegion = (regionId: string) => {
    const map = mapRef.current;
    if (!map || !summary) return;
    if (regionId === 'ALL') { map.flyTo({ center: [12, 24], zoom: 1.6 }); return; }
    const inRegion = summary.countries.filter((c) => c.region === regionId);
    if (!inRegion.length) return;
    const lons = inRegion.map((c) => c.center[1]);
    const lats = inRegion.map((c) => c.center[0]);
    map.fitBounds(
      [[Math.min(...lons) - 4, Math.min(...lats) - 4], [Math.max(...lons) + 4, Math.max(...lats) + 4]],
      { padding: 40, maxZoom: 5 },
    );
  };

  const metric = metricById(state.metric);
  const cmetric = countryMetricById(state.cmetric);
  const countryName = (cc: string) => summary?.countries.find((c) => c.code === cc)?.name ?? cc;
  const topVisible = useMemo(() => [...filtered]
    .filter((c) => num(c[state.metric]) != null)
    .sort((a, b) => Number(b[state.metric]) - Number(a[state.metric]))
    .slice(0, 10), [filtered, state.metric]);

  return (
    <main>
      <PageHead eyebrow="Atlas" title="Originality, mapped">
        Every measured city as a point of light, coloured by the metric you choose — or follow one
        street name across the planet. The whole view lives in the URL; copy the link to share it.
      </PageHead>
      <div class="wrap" style={{ paddingTop: 22 }}>
        {error && <div class="panel" role="alert">{error} <button class="btn small" onClick={() => location.reload()}>Retry</button></div>}
        <div class="atlas-layout">
          <div class="atlas-main">
            <div class="panel atlas-controls" aria-label="Map controls">
              <Field label="Layer">
                <Select ariaLabel="Map layer" value={state.layer}
                  onChange={(v) => setState({ layer: v })}
                  options={[['cities', 'Cities'], ['countries', 'Countries'], ['both', 'Both']]} />
              </Field>
              {state.layer !== 'countries' && (
                <Field label="City colour">
                  <Select ariaLabel="City colour metric" value={state.metric}
                    onChange={(v) => setState({ metric: v })}
                    options={METRICS.map((m) => [m.id, m.label] as const)} />
                </Field>
              )}
              {state.layer !== 'cities' && (
                <Field label="Country colour">
                  <Select ariaLabel="Country colour metric" value={state.cmetric}
                    onChange={(v) => setState({ cmetric: v })}
                    options={COUNTRY_METRICS.map((m) => [m.id, m.label] as const)} />
                </Field>
              )}
              <Field label="Point size">
                <Select ariaLabel="Point size" value={state.size}
                  onChange={(v) => setState({ size: v })}
                  options={[['streets', 'Streets'], ['pop', 'Population'], ['built_area', 'Built area'], ['uniform', 'Uniform']]} />
              </Field>
              <Field label="City filter">
                <MinStreetsSelect value={state.min} onChange={(v) => setState({ min: v })} />
              </Field>
              <Field label="Region">
                <Select ariaLabel="Macro-region" value={state.region}
                  onChange={(v) => { setState({ region: v }); flyToRegion(v); }}
                  options={[['ALL', 'All regions'],
                    ...MACRO_REGIONS.map((r) => [r.id, r.name] as const)]} />
              </Field>
              <Field label="Country">
                <Select ariaLabel="Country" value={state.cc}
                  onChange={(v) => setState({ cc: v })}
                  options={[['ALL', 'All countries'],
                    ...(summary?.countries ?? []).map((c) => [c.code, c.name] as const)]} />
              </Field>
              <Field label="Basemap">
                <Select ariaLabel="Basemap" value={state.base}
                  onChange={(v) => setState({ base: v })}
                  options={[['dark', 'Dark (CARTO/OSM)'], ['none', 'None']]} />
              </Field>
            </div>

            <div class="atlas-map-wrap">
              <div ref={mapEl} class="atlas-map" role="application"
                aria-label="Interactive world map of street-name rarity. Use the controls above and the table below for a text alternative." />
              {!cities && <div class="atlas-loading"><Skeleton lines={3} /></div>}
              {footprint && (
                <div class="atlas-banner" role="status">
                  <span>
                    {footprint.kind}: <strong dir="auto">{footprint.label}</strong> —{' '}
                    {fmt(footprint.points.length)} cities highlighted
                  </span>
                  <a href={footprint.href}>Profile</a>
                  <button class="btn small" onClick={() => setState({ name: '', concept: '' })}>
                    Clear
                  </button>
                </div>
              )}
            </div>
            {tilesFailed && (
              <Caveat>Basemap tiles could not be loaded, so the map is showing data layers on a
                plain night background. Everything else works as usual.</Caveat>
            )}
            <div class="atlas-legend panel">
              {state.layer !== 'countries' && (
                <div>
                  <strong>{metric.label}</strong>
                  <GradientLegend lo={metric.domain[0]} hi={metric.domain[1]}
                    unit={metric.unit} digits={metric.digits} />
                  <p class="muted small">{metric.explain}</p>
                  <MetricSource metric={metric} manifest={summary?.manifest} />
                </div>
              )}
              {state.layer !== 'cities' && (
                <div>
                  <strong>{cmetric.label}</strong> <span class="muted small">(country dots, sized by cities)</span>
                  <GradientLegend lo={cmetric.domain[0]} hi={cmetric.domain[1]}
                    unit={cmetric.unit} digits={cmetric.digits} />
                  <p class="muted small">{cmetric.explain}</p>
                  <MetricSource metric={cmetric} manifest={summary?.manifest} />
                </div>
              )}
              <p class="muted small" style={{ margin: 0 }}>
                Showing <strong class="num">{fmt(filtered.length)}</strong> cities
                {state.region !== 'ALL' && <> in {regionById(state.region)?.name}</>}
                {state.cc !== 'ALL' && <> in {countryName(state.cc)}</>}
                {' '}with ≥{fmt(state.min)} streets. Rarity is within-country; small or
                linguistically isolated countries score near 100 by construction, and
                OpenStreetMap coverage varies — hence the street-count filter.
              </p>
              <ShareButtons updatedAt={summary?.updated_at} />
            </div>
          </div>

          <aside class="atlas-side">
            <div class="panel">
              <h3>Follow a name</h3>
              <p class="muted small" style={{ marginTop: 0 }}>
                Search a street name or a cross-language concept and see its footprint.
                Try “church”, “libertad” or “via roma”.
              </p>
              <input
                class="ctl-input" type="search" value={searchText}
                placeholder="Street name or concept…"
                aria-label="Search street name or concept to highlight on map"
                onInput={(e) => setSearchText((e.target as HTMLInputElement).value)}
              />
              {searchHits.length > 0 && (
                <ul class="hit-list">
                  {searchHits.map((h) => (
                    <li key={`${h.kind}:${h.value}`}>
                      <button class="hit" onClick={() => {
                        setSearchText('');
                        setSearchHits([]);
                        setState(h.kind === 'name'
                          ? { name: h.value, concept: '' }
                          : { concept: h.value, name: '' });
                      }}>
                        <span dir="auto">{h.label}</span>
                        <span class="muted small">{h.meta}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 10 }}>
                {[['church', 'Church'], ['park', 'Park'], ['jerusalem', 'Jerusalem']].map(([k, label]) => (
                  <button key={k} class="chip" onClick={() => setState({ name: k, concept: '' })}>{label}</button>
                ))}
                <button class="chip" onClick={() => setState({ concept: 'freedom', name: '' })}>Freedom concept</button>
              </div>
            </div>

            <div class="panel" aria-live="polite">
              <h3>{selected ? 'City' : selectedCountry ? 'Country' : 'Inspector'}</h3>
              {selected ? (
                <>
                  <p style={{ margin: '0 0 8px' }}>
                    <strong dir="auto">{String(selected.name)}</strong>
                    {selected.local && selected.local !== selected.name && (
                      <> · <span dir="auto">{String(selected.local)}</span></>
                    )}<br />
                    <span class="muted">{countryName(String(selected.cc))}</span>
                  </p>
                  <table class="data mini">
                    <tbody>
                      <tr><td>Rarity</td><td class="n num">{fmt(num(selected.rarity), 1)}</td></tr>
                      <tr><td>Streets</td><td class="n num">{fmt(num(selected.streets))}</td></tr>
                      <tr><td>Exclusive</td><td class="n num">{fmt(num(selected.exclusive), 1)}%</td></tr>
                      <tr><td>Numbered</td><td class="n num">{fmt(num(selected.numbered), 1)}%</td></tr>
                      <tr><td>Median length</td><td class="n num">{fmt(num(selected.median_street_m))} m</td></tr>
                      <tr><td>Mean width (ML)</td><td class="n num">{fmt(num(selected.mean_width), 1)} m</td></tr>
                    </tbody>
                  </table>
                  <CityQualityInline
                    city={selected}
                    countryCtx={qualitySummary?.countries?.[String(selected.cc)] ?? null}
                    fallbackCountryCities={summary?.countries.find((x) => x.code === String(selected.cc))?.cities ?? null}
                  />
                  <p style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <a class="btn small primary" href={`#/city/${selected.cc}/${selected.slug}`}>Open profile</a>
                    <button class="btn small" onClick={() => addToCompare(`${selected.cc}/${selected.slug}`)}>
                      + Compare
                    </button>
                  </p>
                </>
              ) : selectedCountry ? (
                <>
                  <p style={{ margin: '0 0 8px' }}>
                    <strong>{countryName(selectedCountry)}</strong>
                  </p>
                  {(() => {
                    const c = summary?.countries.find((x) => x.code === selectedCountry);
                    return c ? (
                      <table class="data mini"><tbody>
                        <tr><td>Cities</td><td class="n num">{fmt(c.cities)}</td></tr>
                        <tr><td>Median rarity</td><td class="n num">{fmt(c.median_rarity, 1)}</td></tr>
                        <tr><td>Mean exclusive</td><td class="n num">{fmt(c.mean_exclusive, 1)}%</td></tr>
                        <tr><td>Mean numbered</td><td class="n num">{fmt(c.mean_numbered, 1)}%</td></tr>
                      </tbody></table>
                    ) : null;
                  })()}
                  <p style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <a class="btn small primary" href={`#/country/${selectedCountry}`}>Open profile</a>
                    <button class="btn small" onClick={() => setState({ cc: selectedCountry, layer: 'cities' })}>
                      Show its cities
                    </button>
                  </p>
                </>
              ) : (
                <p class="muted small" style={{ margin: 0 }}>
                  Click any city or country dot to inspect it. Cities in your compare tray
                  are ringed in white{compareIds.length ? ` (${compareIds.length} now)` : ''}.
                </p>
              )}
            </div>

            <div class="panel">
              <h3>Highest {metric.short.toLowerCase()} in view</h3>
              {!cities ? <Skeleton lines={5} /> : topVisible.length === 0 ? (
                <p class="muted small">No cities match these filters. Lower the street threshold.</p>
              ) : (
                <table class="data mini">
                  <tbody>
                    {topVisible.map((c) => (
                      <tr key={`${c.cc}/${c.slug}`}>
                        <td><a href={`#/city/${c.cc}/${c.slug}`} dir="auto">{String(c.name)}</a>{' '}
                          <span class="muted">{String(c.cc)}</span></td>
                        <td class="n num">{fmt(num(c[state.metric]), metric.digits)}{metric.unit}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <p class="muted small">
                Full sortable data: <a href={`#/lab?view=table&min=${state.min}`}>Lab table</a>.
              </p>
            </div>
          </aside>
        </div>
        <Caveat>
          Basemap © OpenStreetMap contributors, © CARTO. City points are municipal centroids;
          widths are Microsoft ML detections. Country dots sit at country centres — a choropleth
          needs boundary polygons the dataset does not ship, so dots are sized by city count instead.
        </Caveat>
      </div>
    </main>
  );
}
