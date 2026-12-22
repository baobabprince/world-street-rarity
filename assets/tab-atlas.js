/* Tab 2: Interactive Atlas — 14 Color Layers, 5 Size Modes & Lat/Lon Gradients */

let ATLAS_MAP = null;
let ATLAS_LAYER = null;
let ATLAS_RENDERER = null;
let ATLAS_HIGHLIGHT_STREET = null;
let ATLAS_SELECTED_CITY = null;

(function () {
  let ATLAS_COLOR_MODE = 'rarity';
  let ATLAS_SIZE_MODE = 'streets';
  let ATLAS_GEO_METRIC = 'width'; // 'width' | 'rarity' | 'length' | 'density'
  let ATLAS_NEEDS_FIT = true;

  const CAMERA_PRESETS = [
    { id: 'world', label: 'World', center: [16.0, 5.0], zoom: 2 },
    { id: 'europe', label: 'Europe', center: [50.5, 13.0], zoom: 4 },
    { id: 'westeu', label: 'West EU', center: [48.5, 4.5], zoom: 5 },
    { id: 'balkans', label: 'Balkans', center: [43.2, 20.5], zoom: 6 },
    { id: 'nordics', label: 'Nordics', center: [62.0, 16.0], zoom: 5 },
    { id: 'tr', label: 'Turkey', center: [39.0, 35.2], zoom: 6 },
    { id: 'il', label: 'Israel', center: [31.65, 34.95], zoom: 8 },
    { id: 'ps', label: 'Palestine', center: [31.9, 35.1], zoom: 8 },
    { id: 'middleeast', label: 'Middle East', center: [28.0, 46.0], zoom: 4 },
    { id: 'africa', label: 'Africa', center: [2.0, 20.0], zoom: 3 },
    { id: 'northaf', label: 'North Africa', center: [28.0, 10.0], zoom: 4 },
    { id: 'westaf', label: 'West Africa', center: [12.0, -4.0], zoom: 5 },
    { id: 'eastafrica', label: 'East Africa', center: [1.0, 37.0], zoom: 5 },
    { id: 'southaf', label: 'Southern Africa', center: [-24.0, 24.0], zoom: 5 },
    { id: 'southasia', label: 'South Asia', center: [22.0, 79.0], zoom: 4 },
    { id: 'in', label: 'India', center: [22.0, 79.0], zoom: 4 },
    { id: 'caucasus', label: 'Caucasus', center: [41.5, 44.5], zoom: 6 },
    { id: 'centasia', label: 'Central Asia', center: [43.0, 68.0], zoom: 4 },
    { id: 'seasia', label: 'SE Asia', center: [6.0, 112.0], zoom: 4 },
    { id: 'eastasia', label: 'East Asia', center: [34.0, 118.0], zoom: 4 },
    { id: 'cn', label: 'China', center: [35.0, 105.0], zoom: 4 },
    { id: 'jp', label: 'Japan', center: [36.2, 138.25], zoom: 5 },
    { id: 'kr', label: 'South Korea', center: [36.3, 127.8], zoom: 7 },
    { id: 'tw', label: 'Taiwan', center: [23.7, 121.0], zoom: 7 },
    { id: 'hk', label: 'Hong Kong', center: [22.32, 114.17], zoom: 11 },
    { id: 'sg', label: 'Singapore', center: [1.35, 103.82], zoom: 11 },
    { id: 'oceania', label: 'Oceania', center: [-22.0, 145.0], zoom: 3 },
    { id: 'au', label: 'Australia', center: [-26.5, 134.0], zoom: 4 },
    { id: 'nz', label: 'New Zealand', center: [-41.5, 173.0], zoom: 5 },
    { id: 'ny', label: 'New York City', center: [40.71, -74.0], zoom: 10 },
    { id: 'us', label: 'USA', center: [39.5, -98.35], zoom: 4 },
    { id: 'ca', label: 'Canada', center: [54.0, -98.0], zoom: 3 },
    { id: 'mx', label: 'Mexico', center: [23.6, -102.5], zoom: 5 },
    { id: 'centam', label: 'Central Am. & Carib.', center: [16.5, -78.0], zoom: 5 },
    { id: 'southam', label: 'South America', center: [-16.0, -60.0], zoom: 3 },
    { id: 'br', label: 'Brazil', center: [-14.2, -51.9], zoom: 4 }
  ];

  function initAtlasMap() {
    if (ATLAS_MAP || typeof L === 'undefined') return;
    const el = document.getElementById('atlas-map');
    if (!el) return;
    ATLAS_RENDERER = L.canvas({ padding: 0.5 });
    ATLAS_MAP = L.map(el, { center: [16.0, 5.0], zoom: 2, minZoom: 2, maxZoom: 14, preferCanvas: true });
    const esriDark = L.layerGroup([
      L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}', { attribution: 'Tiles &copy; Esri', maxZoom: 16 }),
      L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}', { maxZoom: 16 })
    ]).addTo(ATLAS_MAP);
    const osmStd = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '&copy; OpenStreetMap contributors', maxZoom: 19 });
    L.control.layers({ 'Dark (Esri)': esriDark, 'OpenStreetMap': osmStd }, null, { position: 'topright' }).addTo(ATLAS_MAP);
    ATLAS_LAYER = L.layerGroup().addTo(ATLAS_MAP);
  }

  function fitAtlasToCountry(code) {
    if (!ATLAS_MAP) return;
    if (code === 'ALL') ATLAS_MAP.setView([16.0, 5.0], 2);
    else { const c = COUNTRY_MAP[code]; if (c) ATLAS_MAP.setView(c.center, c.zoom); }
  }

  function filteredAtlasCities() {
    if (ATLAS_HIGHLIGHT_STREET) {
      const raw = CITY_CACHE[ATLAS_HIGHLIGHT_STREET.country] || [];
      return raw.filter(d => d.lat != null && d.lon != null && ATLAS_HIGHLIGHT_STREET.cityNames.has(d.name));
    }
    return activeCities().filter(d => d.lat != null && d.lon != null);
  }

  function atlasMarkerColor(d) {
    if (ATLAS_HIGHLIGHT_STREET) return '#f59e0b';
    switch (ATLAS_COLOR_MODE) {
      case 'country': return COUNTRY_MAP[d.country]?.color || '#3b82f6';
      case 'exclusive': return gradColor((d.exclusive_pct || 0) / 80);
      case 'cliche_gap': return gradColor(((d.cliche_gap ?? 0) + 15) / 30);
      case 'numbered': return (d.numbered_pct || 0) <= 0 ? '#475569' : gradColor(1 - Math.min(1, d.numbered_pct / 40));
      case 'width': return d.mean_width_m == null ? '#475569' : gradColor((d.mean_width_m - 7.5) / 10.0);
      case 'p90': return d.p90_width_m == null ? '#475569' : gradColor((d.p90_width_m - 10) / 14.0);
      case 'wide_pct': return d.wide_road_pct == null ? '#475569' : gradColor(d.wide_road_pct / 45.0);
      case 'length': return gradColor(((d.median_street_m || 200) - 140) / 260);
      case 'lw_ratio': {
        const r = lwRatioOf(d);
        return r == null ? '#475569' : gradColor((r - 12) / 30.0);
      }
      case 'density': return gradColor(1 - Math.min(1, (Math.log10(Math.max(50, d.pop_density || 400)) - 1.7) / 2.3));
      case 'pop_per_st': return gradColor(1 - Math.min(1, (Math.log10(Math.max(20, d.pop_per_street || 80)) - 1.3) / 1.3));
      case 'built_share': return d.built_share_pct == null ? '#475569' : gradColor(d.built_share_pct / 90);
      case 'founded':
        if (d.founded_year == null) return '#475569';
        return gradColor(1 - Math.max(0, Math.min(1, (d.founded_year - 800) / 1200)));
      default:
        return gradColor((meanOf(d) - 20) / 65);
    }
  }

  function atlasMarkerRadius(d) {
    if (ATLAS_SIZE_MODE === 'uniform') return 5.5;
    if (ATLAS_SIZE_MODE === 'population') return Math.max(4, Math.min(15, 2 + Math.log10(Math.max(10000, d.population || 10000)) * 2.1 - 6.5));
    if (ATLAS_SIZE_MODE === 'built_area') return Math.max(4, Math.min(15, 3 + Math.sqrt(Math.max(0.5, d.built_area_km2 || 1)) * 0.45));
    if (ATLAS_SIZE_MODE === 'total_km') return Math.max(4, Math.min(15, 2.5 + Math.log10(Math.max(1, d.total_street_km || 1)) * 3.1));
    return Math.max(4, Math.min(14, 2.2 + Math.log2(Math.max(1, d.streets || 1)) * 1.05));
  }

  function updateAtlasLegend() {
    const leg = document.getElementById('atlas-legend');
    if (!leg) return;
    const sizeText = {
      streets: 'Circle size ∝ streets',
      population: 'Circle size ∝ population',
      built_area: 'Circle size ∝ built area',
      total_km: 'Circle size ∝ street km',
      uniform: 'Uniform markers'
    }[ATLAS_SIZE_MODE] || '';
    const map = {
      country: `<span>Colored by country (${SUMMARY.total_countries} regions)</span>`,
      exclusive: `<span>0% exclusive <span class="grad-bar"></span> 80%+ exclusive</span>`,
      cliche_gap: `<span>Long = unique (−15%) <span class="grad-bar"></span> Long = generic (+15%)</span>`,
      numbered: `<span>High numbered % (40%+) <span class="grad-bar"></span> Few numbered · <span style="color:#64748b">●</span> 0%</span>`,
      width: `<span>Narrow (≤7.5m) <span class="grad-bar"></span> Wide (≥17.5m) · <span style="color:#64748b">●</span> N/A</span>`,
      p90: `<span>Narrow p90 (≤10m) <span class="grad-bar"></span> Wide arterials p90 (≥24m) · <span style="color:#64748b">●</span> N/A</span>`,
      wide_pct: `<span>0% wide <span class="grad-bar"></span> ≥45% wide (≥14m) · <span style="color:#64748b">●</span> N/A</span>`,
      length: `<span>Short streets (≤140m) <span class="grad-bar"></span> Long streets (≥400m)</span>`,
      lw_ratio: `<span>Low L/W (≤12×) <span class="grad-bar"></span> High L/W (≥42×) · <span style="color:#64748b">●</span> N/A</span>`,
      density: `<span>High density (5k+/km²) <span class="grad-bar"></span> Low density (≤100/km²)</span>`,
      pop_per_st: `<span>Dense (350+ pop/st) <span class="grad-bar"></span> Sprawling (≤30 pop/st)</span>`,
      built_share: `<span>Rural muni (&lt;10% built) <span class="grad-bar"></span> Compact urban (90%+ built)</span>`,
      founded: `<span>Modern (20th c.) <span class="grad-bar"></span> Ancient/Medieval (≤800) · <span style="color:#64748b">●</span> N/A</span>`,
      rarity: `<span>Generic (20%) <span class="grad-bar"></span> Unique (85%+)</span>`
    };
    leg.innerHTML = `${map[ATLAS_COLOR_MODE] || map.rarity}<span>${sizeText}</span>`;
  }

  function renderAtlasInspector(visible) {
    const el = document.getElementById('atlas-inspector');
    if (!el) return;

    if (ATLAS_SELECTED_CITY) {
      const d = ATLAS_SELECTED_CITY;
      const rk = rankInCountry(d);
      const { uniq, common } = streetChipsHtml(d);
      const gapStr = d.cliche_gap != null ? `${d.cliche_gap >= 0 ? '+' : ''}${d.cliche_gap.toFixed(1)}%` : '—';
      const ratio = lwRatioOf(d);
      el.innerHTML = `
        <div class="insp-head">
          <div>
            <h3>${esc(d.name)}</h3>
            <div style="margin-top:.3rem;display:flex;flex-wrap:wrap;gap:.3rem">
              ${countryBadge(d.country)}
              ${d.region ? `<span class="badge other">${esc(d.region)}</span>` : ''}
              <span class="badge other">#${rk.rank} / ${fmt(rk.total)}</span>
            </div>
          </div>
          <button type="button" class="btn subtle sm" id="atlas-insp-back">Summary</button>
        </div>
        <div class="insp-stats">
          <div class="insp-stat"><div class="v">${meanOf(d).toFixed(1)}%</div><div class="k">Mean Rarity (${metricLabel()})</div></div>
          <div class="insp-stat"><div class="v">${fmt(d.pure_exclusive)} (${d.exclusive_pct.toFixed(1)}%)</div><div class="k">Exclusive Streets</div></div>
          <div class="insp-stat"><div class="v">${d.mean_width_m != null ? d.mean_width_m.toFixed(2) + ' m' : 'N/A'}</div><div class="k">Mean Width (p90 ${d.p90_width_m?.toFixed(1) ?? '—'}m)</div></div>
          <div class="insp-stat"><div class="v">${d.median_street_m != null ? Math.round(d.median_street_m) + ' m' : '—'}</div><div class="k">Med Length (L/W ${ratio != null ? ratio.toFixed(1) + '×' : '—'})</div></div>
          <div class="insp-stat"><div class="v">${d.built_area_km2 != null ? fmt(d.built_area_km2) + ' km²' : '—'}</div><div class="k">Built Area (${d.built_share_pct ?? '—'}%) · ${d.pop_density != null ? fmt(Math.round(d.pop_density)) + '/km²' : '—'}</div></div>
          <div class="insp-stat"><div class="v">${fmt(d.streets)} sts</div><div class="k">Gap ${gapStr}${d.founded_year != null ? ' · ' + esc(fmtYear(d.founded_year, true)) : ''}</div></div>
        </div>
        <div style="display:flex;gap:.45rem;margin-bottom:.4rem">
          <button type="button" class="btn sm" id="atlas-insp-modal" style="flex:1">Full City Details</button>
          <button type="button" class="btn sm ${isInCompare(d.id) ? 'active-btn' : 'subtle'}" id="atlas-insp-cmp" style="flex:1">${isInCompare(d.id) ? 'Open Compare →' : '+ Compare'}</button>
        </div>
        <div class="insp-block">
          <h4>Sample Unique Streets</h4>
          <div>${uniq}</div>
        </div>
        <div class="insp-block">
          <h4>Most Shared Streets <span class="muted">(click to highlight)</span></h4>
          <div>${common}</div>
        </div>`;
      document.getElementById('atlas-insp-back').onclick = () => { ATLAS_SELECTED_CITY = null; updateAtlasMap(); };
      document.getElementById('atlas-insp-modal').onclick = () => openCityModal(d);
      document.getElementById('atlas-insp-cmp').onclick = () => addToCompare(d, isInCompare(d.id));
      wireStreetChipClicks(el);
      return;
    }

    const mMean = avg(visible.map(meanOf));
    const withW = visible.filter(d => d.mean_width_m != null);
    const top4 = [...visible].sort((a, b) => meanOf(b) - meanOf(a)).slice(0, 4);
    const wide4 = [...withW].sort((a, b) => b.mean_width_m - a.mean_width_m).slice(0, 4);

    const mkRow = (d, valStr) => `<button type="button" class="quick-item" data-pick-id="${esc(d.id)}" data-pick-cc="${esc(d.country)}">
      <span><strong>${esc(d.name)}</strong> <span class="muted">(${fmt(d.streets)} sts)</span></span>
      <span style="display:inline-flex;align-items:center;gap:.35rem">${ACTIVE_COUNTRY === 'ALL' ? countryBadge(d.country) : ''}<strong>${valStr}</strong></span>
    </button>`;

    el.innerHTML = `
      <div class="insp-head">
        <div>
          <h3 style="font-size:1.05rem">Click any city on the Atlas</h3>
          <p class="muted" style="margin:.15rem 0 0">Switch among 14 color layers &amp; 5 marker sizes across naming, length, width, density, and founding age.</p>
        </div>
      </div>
      <div class="insp-stats">
        <div class="insp-stat"><div class="v">${fmt(visible.length)}</div><div class="k">Visible Cities (${MIN_STREETS}+ sts)</div></div>
        <div class="insp-stat"><div class="v">${visible.length ? mMean.toFixed(1) + '%' : '—'}</div><div class="k">Mean ${metricLabel()} · Width ${withW.length ? median(withW.map(d => d.mean_width_m)).toFixed(2) + 'm' : '—'}</div></div>
      </div>
      ${top4.length ? `
      <div class="insp-block">
        <h4>Most Unique in Current View</h4>
        <div class="quick-list">${top4.map(d => mkRow(d, meanOf(d).toFixed(1) + '%')).join('')}</div>
      </div>
      <div class="insp-block">
        <h4>Widest Roads in Current View (MS ML)</h4>
        <div class="quick-list">${wide4.map(d => mkRow(d, d.mean_width_m.toFixed(1) + 'm')).join('')}</div>
      </div>` : `<p class="muted" style="margin-top:.8rem">No cities match this filter.</p>`}`;

    el.querySelectorAll('[data-pick-id]').forEach(btn => {
      btn.onclick = () => {
        const city = (CITY_CACHE[btn.dataset.pickCc] || []).find(x => x.id === btn.dataset.pickId);
        if (city) focusCityOnAtlas(city, false);
      };
    });
  }

  function updateAtlasMap() {
    if (!ATLAS_MAP || !ATLAS_LAYER) return;
    ATLAS_LAYER.clearLayers();
    const visible = filteredAtlasCities();
    const totalPool = (ACTIVE_COUNTRY === 'ALL' ? nonBenchmarkCountries().flatMap(c => CITY_CACHE[c.code] || []) : (CITY_CACHE[ACTIVE_COUNTRY] || [])).length;

    const cntEl = document.getElementById('atlas-count');
    if (cntEl) cntEl.textContent = `Showing ${fmt(visible.length)} of ${fmt(totalPool)} cities`;
    const lblEl = document.getElementById('atlas-min-streets-val');
    if (lblEl) lblEl.textContent = `${MIN_STREETS}+`;
    document.querySelectorAll('#atlas-min-presets button').forEach(b => b.classList.toggle('active', Number(b.dataset.min) === MIN_STREETS));

    const banner = document.getElementById('atlas-highlight-banner');
    if (banner) {
      if (ATLAS_HIGHLIGHT_STREET) {
        banner.classList.add('active');
        document.getElementById('atlas-highlight-text').innerHTML =
          `Highlighting <strong>${fmt(visible.length)}</strong> cities in <strong>${esc(COUNTRY_MAP[ATLAS_HIGHLIGHT_STREET.country]?.name || ATLAS_HIGHLIGHT_STREET.country)}</strong> with street <strong>"${esc(ATLAS_HIGHLIGHT_STREET.name)}"</strong>`;
      } else banner.classList.remove('active');
    }

    updateAtlasLegend();
    const ordered = [...visible].sort((a, b) => (b.streets || 0) - (a.streets || 0));
    let selectedMarker = null;

    for (const d of ordered) {
      const isSel = ATLAS_SELECTED_CITY && ATLAS_SELECTED_CITY.id === d.id;
      const fill = atlasMarkerColor(d);
      const r = atlasMarkerRadius(d);
      const marker = L.circleMarker([d.lat, d.lon], {
        renderer: ATLAS_RENDERER,
        radius: isSel ? r + 3 : r,
        fillColor: fill,
        color: isSel ? '#ffffff' : '#0b111b',
        weight: isSel ? 2.6 : 0.9,
        opacity: 1,
        fillOpacity: isSel ? 0.98 : 0.82
      });
      const wStr = d.mean_width_m != null ? ` · width ${d.mean_width_m.toFixed(1)}m` : '';
      marker.bindTooltip(
        `<strong>${esc(d.name)}</strong> (${esc(d.country)}) · ${meanOf(d).toFixed(1)}%${wStr}<br>` +
        `${fmt(d.streets)} sts · med ${Math.round(d.median_street_m || 0)}m · built ${d.built_area_km2 || '—'} km² · pop ${fmt(d.population)}`,
        { direction: 'top', offset: [0, -r], className: 'map-tip' }
      );
      marker.on('click', () => { ATLAS_SELECTED_CITY = d; updateAtlasMap(); });
      marker.addTo(ATLAS_LAYER);
      if (isSel) selectedMarker = marker;
    }
    if (selectedMarker) selectedMarker.bringToFront();
    renderAtlasInspector(visible);
  }

  function renderGeoGradients() {
    const pool = activeCities().filter(d => d.lat != null && d.lon != null);
    const mCfg = {
      width: { label: 'Microsoft ML Mean Road Width (m)', get: d => d.mean_width_m, unit: 'm', min: undefined, max: undefined },
      rarity: { label: `Mean Rarity % (${metricLabel()})`, get: d => meanOf(d), unit: '%', min: 0, max: 100 },
      length: { label: 'Overture Median Street Length (m)', get: d => d.median_street_m > 0 ? d.median_street_m : null, unit: 'm', min: 0, max: undefined },
      density: { label: 'Built-Up Pop Density (/km²)', get: d => d.pop_density > 0 ? d.pop_density : null, unit: '', min: 0, max: undefined }
    }[ATLAS_GEO_METRIC];

    const buildScatter = (coordKey, canvasId, chartKey, xLabel) => {
      const countriesToShow = ACTIVE_COUNTRY === 'ALL' ? nonBenchmarkCountries() : [COUNTRY_MAP[ACTIVE_COUNTRY]];
      const xs = [], ys = [];
      const datasets = countriesToShow.filter(Boolean).map(c => ({
        label: c.name,
        data: filteredCitiesFor(c.code).filter(d => d[coordKey] != null && mCfg.get(d) != null).map(d => {
          xs.push(d[coordKey]); ys.push(mCfg.get(d));
          return { x: d[coordKey], y: mCfg.get(d), city: d };
        }),
        backgroundColor: c.color + '88',
        pointRadius: 3,
        pointHoverRadius: 6
      })).filter(ds => ds.data.length > 0);
      const rho = spearmanCorr(xs, ys, false);
      destroyChart(chartKey);
      CHARTS[chartKey] = new Chart(document.getElementById(canvasId), {
        type: 'scatter',
        data: { datasets },
        options: {
          responsive: true, maintainAspectRatio: false,
          onClick: (_, els) => {
            if (els && els.length) {
              const pt = CHARTS[chartKey].data.datasets[els[0].datasetIndex].data[els[0].index];
              if (pt?.city) openCityModal(pt.city);
            }
          },
          plugins: {
            legend: { display: false },
            title: { display: true, text: rho != null ? `Spearman ρ = ${rho >= 0 ? '+' : ''}${rho.toFixed(3)} (n=${fmt(xs.length)})` : `n=${fmt(xs.length)}`, color: '#93c5fd', font: { size: 12, weight: '600' } },
            tooltip: { callbacks: { label: ctx => `${ctx.raw.city.name} (${ctx.raw.city.country}): ${coordKey}=${ctx.raw.x.toFixed(2)}°, ${mCfg.get(ctx.raw.city).toFixed(1)}${mCfg.unit}` } }
          },
          scales: {
            x: { title: { display: true, text: xLabel, color: '#8fa1bc' }, ticks: { color: '#8fa1bc', callback: v => v + '°' }, grid: { color: '#243247' } },
            y: { min: mCfg.min, max: mCfg.max, title: { display: true, text: mCfg.label, color: '#8fa1bc' }, ticks: { color: '#8fa1bc', callback: v => v + mCfg.unit }, grid: { color: '#243247' } }
          }
        }
      });
    };

    buildScatter('lat', 'cAtlasLat', 'atlasLat', 'Latitude (South → North, °)');
    buildScatter('lon', 'cAtlasLon', 'atlasLon', 'Longitude (West → East, °)');
  }

  window.focusCityOnAtlas = function (d, scrollToMap = true) {
    if (!d || d.lat == null || d.lon == null) return;
    ATLAS_HIGHLIGHT_STREET = null;
    if (ACTIVE_COUNTRY !== 'ALL' && ACTIVE_COUNTRY !== d.country) {
      ACTIVE_COUNTRY = d.country;
      document.getElementById('global-country').value = d.country;
      markAllTabsDirty();
    }
    if ((d.streets || 0) < MIN_STREETS) {
      MIN_STREETS = 20;
      document.getElementById('global-min-streets').value = '20';
      markAllTabsDirty();
    }
    ATLAS_SELECTED_CITY = d;
    ATLAS_NEEDS_FIT = false;
    switchTab('atlas', { updateHash: true, scrollTop: false });
    updateAtlasMap();
    if (scrollToMap) document.getElementById('atlas-sec-map')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setTimeout(() => {
      if (ATLAS_MAP) {
        ATLAS_MAP.invalidateSize();
        ATLAS_MAP.flyTo([d.lat, d.lon], Math.max(ATLAS_MAP.getZoom(), 10), { duration: 0.65 });
      }
    }, 80);
  };

  window.highlightStreetOnAtlas = async function (cc, match) {
    await ensureCountryLoaded(cc);
    const idx = SEARCH_CACHE[cc];
    const cityNames = new Set(match.cityIdxs.map(i => idx.cities[i]));
    ATLAS_HIGHLIGHT_STREET = { country: cc, key: match.key, name: match.name, cityNames };
    ATLAS_SELECTED_CITY = null;
    if (ACTIVE_COUNTRY !== cc) {
      ACTIVE_COUNTRY = cc;
      document.getElementById('global-country').value = cc;
      markAllTabsDirty();
    }
    ATLAS_NEEDS_FIT = true;
    switchTab('atlas', { updateHash: true, scrollTop: true });
    updateAtlasMap();
    setTimeout(() => {
      if (ATLAS_MAP) {
        ATLAS_MAP.invalidateSize();
        fitAtlasToCountry(cc);
      }
    }, 80);
  };

  TAB_RENDERERS.atlas = {
    mount() {
      const panel = document.getElementById('tab-atlas-panel');
      panel.innerHTML = `
        <section id="atlas-sec-map">
          <h2>
            <span>Multi-Layer Interactive City Atlas</span>
            <div style="display:flex;flex-wrap:wrap;gap:.4rem;align-items:center">
              <span class="pill" id="atlas-count"></span>
              <div class="presets" id="atlas-presets-cam">
                ${CAMERA_PRESETS.map(p => `<button type="button" data-cam="${esc(p.id)}">${esc(p.label)}</button>`).join('')}
              </div>
              <button type="button" class="btn subtle sm" id="atlas-reset">Reset</button>
            </div>
          </h2>
          <div class="map-controls">
            <div class="slider-group">
              <label class="slider-label" for="atlas-min-streets">Min streets: <strong id="atlas-min-streets-val">20+</strong></label>
              <input id="atlas-min-streets" type="range" min="20" max="1000" step="10" value="20">
              <div class="presets" id="atlas-min-presets">
                <button type="button" data-min="20" class="active">20+</button>
                <button type="button" data-min="50">50+</button>
                <button type="button" data-min="100">100+</button>
                <button type="button" data-min="250">250+</button>
                <button type="button" data-min="500">500+</button>
              </div>
            </div>
            <select id="atlas-color-select" aria-label="Color map markers by">
              <optgroup label="Naming &amp; Rarity">
                <option value="rarity">Color: Rarity %</option>
                <option value="exclusive">Color: Pure Exclusive %</option>
                <option value="cliche_gap">Color: Boulevard Cliché Gap</option>
                <option value="numbered">Color: Numbered Grid %</option>
              </optgroup>
              <optgroup label="Street Length &amp; Width">
                <option value="width">Color: Mean Road Width (MS ML)</option>
                <option value="p90">Color: p90 Arterial Width</option>
                <option value="wide_pct">Color: Wide Roads ≥14m %</option>
                <option value="length">Color: Median Street Length</option>
                <option value="lw_ratio">Color: Length / Width Ratio</option>
              </optgroup>
              <optgroup label="Urban Form &amp; History">
                <option value="density">Color: Built-Up Density (/km²)</option>
                <option value="pop_per_st">Color: Residents / Street</option>
                <option value="built_share">Color: Built-Up Share %</option>
                <option value="founded">Color: Founding Year (Wikidata)</option>
                <option value="country">Color: Country</option>
              </optgroup>
            </select>
            <select id="atlas-size-select" aria-label="Size map markers by">
              <option value="streets">Size: Street Count</option>
              <option value="population">Size: Population</option>
              <option value="built_area">Size: Built Area (km²)</option>
              <option value="total_km">Size: Total Street km</option>
              <option value="uniform">Size: Uniform</option>
            </select>
          </div>
          <div class="highlight-banner" id="atlas-highlight-banner">
            <span id="atlas-highlight-text"></span>
            <button type="button" class="btn warn sm" id="atlas-clear-highlight">Clear Highlight</button>
          </div>
          <div class="atlas-layout">
            <div class="map-stage">
              <div id="atlas-map"></div>
              <div class="map-legend" id="atlas-legend"></div>
            </div>
            <aside class="inspector" id="atlas-inspector"></aside>
          </div>
        </section>

        <section id="atlas-sec-geo">
          <h2>
            <span>Latitudinal &amp; Longitudinal Urban Gradients</span>
            <div class="seg-btns" id="atlas-geo-metric">
              <button type="button" data-gm="width" class="active">Road Width (m)</button>
              <button type="button" data-gm="rarity">Rarity %</button>
              <button type="button" data-gm="length">Street Length (m)</button>
              <button type="button" data-gm="density">Built Density</button>
            </div>
          </h2>
          <p class="muted">Inspect how latitude (including Microsoft's Z17 7-pixel resolution curve) and West→East longitude correlate with street geometry and naming. Click any dot for city details.</p>
          <div class="grid-2">
            <div class="chart-wrap med" style="height:360px"><canvas id="cAtlasLat"></canvas></div>
            <div class="chart-wrap med" style="height:360px"><canvas id="cAtlasLon"></canvas></div>
          </div>
        </section>`;

      initAtlasMap();

      const sl = document.getElementById('atlas-min-streets');
      sl.oninput = () => setMinStreets(Number(sl.value));
      document.querySelectorAll('#atlas-min-presets button').forEach(b => {
        b.onclick = () => setMinStreets(Number(b.dataset.min));
      });
      document.getElementById('atlas-color-select').onchange = function () {
        ATLAS_COLOR_MODE = this.value;
        updateAtlasMap();
      };
      document.getElementById('atlas-size-select').onchange = function () {
        ATLAS_SIZE_MODE = this.value;
        updateAtlasMap();
      };
      document.getElementById('atlas-clear-highlight').onclick = () => {
        ATLAS_HIGHLIGHT_STREET = null;
        updateAtlasMap();
      };
      document.querySelectorAll('#atlas-presets-cam button').forEach(b => {
        b.onclick = () => {
          const p = CAMERA_PRESETS.find(x => x.id === b.dataset.cam);
          if (p && ATLAS_MAP) ATLAS_MAP.setView(p.center, p.zoom);
        };
      });
      document.getElementById('atlas-reset').onclick = () => {
        ATLAS_HIGHLIGHT_STREET = null;
        ATLAS_SELECTED_CITY = null;
        setMinStreets(20);
        fitAtlasToCountry(ACTIVE_COUNTRY);
      };
      document.querySelectorAll('#atlas-geo-metric button').forEach(b => {
        b.onclick = () => {
          ATLAS_GEO_METRIC = b.dataset.gm;
          document.querySelectorAll('#atlas-geo-metric button').forEach(x => x.classList.toggle('active', x === b));
          renderGeoGradients();
        };
      });
    },
    render() {
      initAtlasMap();
      const sel = document.getElementById('atlas-color-select');
      if (sel) sel.value = ATLAS_COLOR_MODE;
      const sl = document.getElementById('atlas-min-streets');
      if (sl) sl.value = String(Math.min(1000, MIN_STREETS));
      updateAtlasMap();
      if (ATLAS_NEEDS_FIT) {
        fitAtlasToCountry(ACTIVE_COUNTRY);
        ATLAS_NEEDS_FIT = false;
      }
      renderGeoGradients();
    },
    onCountryChange(code) {
      ATLAS_HIGHLIGHT_STREET = null;
      ATLAS_SELECTED_CITY = null;
      ATLAS_NEEDS_FIT = true;
      if (ACTIVE_TAB === 'atlas') {
        fitAtlasToCountry(code);
        ATLAS_NEEDS_FIT = false;
      }
    },
    setLayer(layerKey) {
      ATLAS_COLOR_MODE = layerKey;
      ATLAS_HIGHLIGHT_STREET = null;
      const sel = document.getElementById('atlas-color-select');
      if (sel) sel.value = layerKey;
      TAB_DIRTY.atlas = true;
    },
    onShow() {
      if (ATLAS_MAP) {
        ATLAS_MAP.invalidateSize();
        if (ATLAS_NEEDS_FIT) {
          fitAtlasToCountry(ACTIVE_COUNTRY);
          ATLAS_NEEDS_FIT = false;
        }
      }
    }
  };
})();
