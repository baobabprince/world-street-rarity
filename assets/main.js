/* Main entry point: load datasets, build percentile pools, wire global events & route initial tab */

function resolveTabFromHash(h) {
  const hash = String(h || '').toLowerCase();
  if (!hash) return { tab: 'overview', anchor: '' };
  if (hash === '#dimensions' || hash.startsWith('#dim-')) return { tab: 'dimensions', anchor: hash.startsWith('#dim-') ? hash : '' };
  if (hash === '#atlas' || hash === '#sec-map' || hash.startsWith('#atlas-')) return { tab: 'atlas', anchor: hash.startsWith('#atlas-') ? hash : '' };
  if (hash === '#names' || hash === '#sec-search' || hash === '#sec-rank' || hash.startsWith('#names-')) return { tab: 'names', anchor: hash.startsWith('#names-') ? hash : '' };
  if (hash === '#urban' || hash === '#sec-urban' || hash.startsWith('#urb-')) return { tab: 'urban', anchor: hash.startsWith('#urb-') ? hash : '' };
  if (hash === '#history' || hash.startsWith('#hist-')) return { tab: 'history', anchor: hash.startsWith('#hist-') ? hash : '' };
  if (hash === '#anomalies' || hash.startsWith('#anom-')) return { tab: 'anomalies', anchor: hash.startsWith('#anom-') ? hash : '' };
  if (hash === '#cities' || hash === '#sec-table' || hash === '#sec-method' || hash.startsWith('#cities-')) return { tab: 'cities', anchor: hash.startsWith('#cities-') ? hash : '' };
  return { tab: 'overview', anchor: hash.startsWith('#ov-') ? hash : '' };
}

async function main() {
  const loadingEl = document.getElementById('global-loading');
  try {
    const [rs, ra, rt] = await Promise.all([
      fetch('data/summary.json?t=' + Date.now()),
      fetch('data/anomalies.json?t=' + Date.now()).catch(() => null),
      fetch('data/themes.json?t=' + Date.now()).catch(() => null)
    ]);
    if (!rs.ok) throw new Error('summary');
    SUMMARY = await rs.json();
    if (ra && ra.ok) ANOMALIES_DATA = await ra.json();
    if (rt && rt.ok) THEMES_DATA = await rt.json();
    for (const c of SUMMARY.countries) COUNTRY_MAP[c.code] = c;
    await ensureAllCountriesLoaded();
  } catch (e) {
    if (loadingEl) loadingEl.innerHTML = '<p class="error">Failed to load data/summary.json. Run scripts/build_data.py first.</p>';
    return;
  }

  // Build flat city index & global sorted percentile arrays
  ALL_CITIES_FLAT = [];
  const pools = {
    rarity_sqrt: [],
    rarity_idf: [],
    rarity_log: [],
    exclusive: [],
    length: [],
    width: [],
    density: [],
    net_dens: []
  };
  for (const c of SUMMARY.countries) {
    if (c.is_benchmark) continue;
    for (const city of (CITY_CACHE[c.code] || [])) {
      city._fold = foldQuery(`${city.name} ${city.local_name || ''} ${city.country}`);
      ALL_CITIES_FLAT.push(city);
      if (city.rarity_mean_sqrt != null) pools.rarity_sqrt.push(city.rarity_mean_sqrt);
      if (city.rarity_mean_idf != null) pools.rarity_idf.push(city.rarity_mean_idf);
      if (city.rarity_mean_log != null) pools.rarity_log.push(city.rarity_mean_log);
      if (city.exclusive_pct != null) pools.exclusive.push(city.exclusive_pct);
      if (city.median_street_m > 0) pools.length.push(city.median_street_m);
      if (city.mean_width_m != null) pools.width.push(city.mean_width_m);
      if (city.pop_density > 0) pools.density.push(city.pop_density);
      if (city.street_km_per_km2 > 0) pools.net_dens.push(city.street_km_per_km2);
    }
  }
  for (const k of Object.keys(pools)) pools[k].sort((a, b) => a - b);
  GLOBAL_PCT_POOLS = pools;

  applyComparePreset('icons');

  // Header & footer metadata
  document.getElementById('updated-pill').textContent = `Overture Maps ${SUMMARY.overture_release}`;
  const covPill = document.getElementById('coverage-pill');
  if (covPill) covPill.textContent = `${SUMMARY.total_countries} Countries · ${fmt(SUMMARY.total_cities)} Cities`;
  const msPill = document.getElementById('ms-pill');
  if (msPill) msPill.textContent = `Microsoft Road Widths ${SUMMARY.ms_road_detections_drop || '2025.04.28'} (${fmt(SUMMARY.total_with_road_width || 0)} cities)`;

  const fut = document.getElementById('footer-updated');
  if (fut) {
    fut.textContent = `Updated ${SUMMARY.updated_at}`;
    fut.title = `Last data build: ${SUMMARY.updated_at_iso || SUMMARY.updated_at}`;
  }

  // Populate global country selector
  const gcSel = document.getElementById('global-country');
  gcSel.innerHTML = `<option value="ALL">All Countries &amp; Regions (${SUMMARY.total_countries})</option>` +
    SUMMARY.countries.map(c => `<option value="${esc(c.code)}">${esc(c.name)} (${fmt(c.cities_count)})</option>`).join('');

  // Wire global controls & tabs
  gcSel.onchange = function () { selectGlobalCountry(this.value); };
  document.getElementById('global-min-streets').onchange = function () { setMinStreets(Number(this.value)); };
  document.querySelectorAll('#metric-toggle button').forEach(b => { b.onclick = () => setMetric(b.dataset.metric); });
  document.querySelectorAll('#view-tabs button[data-tab]').forEach(b => {
    b.onclick = () => switchTab(b.dataset.tab, { updateHash: true, scrollTop: false });
  });

  // Wire modal controls
  document.getElementById('modal-locate').onclick = () => {
    const c = MODAL_CITY;
    closeCityModal();
    if (c && typeof focusCityOnAtlas === 'function') focusCityOnAtlas(c, true);
  };
  document.getElementById('modal-compare').onclick = () => {
    if (!MODAL_CITY) return;
    const already = isInCompare(MODAL_CITY.id);
    if (already) {
      closeCityModal();
      addToCompare(MODAL_CITY, true);
    } else {
      addToCompare(MODAL_CITY, false);
      updateModalCompareBtn();
    }
  };
  document.getElementById('modal-close').onclick = closeCityModal;
  document.getElementById('city-modal').onclick = e => { if (e.target.id === 'city-modal') closeCityModal(); };
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeCityModal(); });

  window.addEventListener('hashchange', () => {
    const { tab, anchor } = resolveTabFromHash(window.location.hash);
    if (tab !== ACTIVE_TAB) switchTab(tab, { updateHash: false });
    if (anchor) document.querySelector(anchor)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  if (loadingEl) loadingEl.style.display = 'none';

  const initRoute = resolveTabFromHash(window.location.hash);
  switchTab(initRoute.tab, { updateHash: false });
  if (initRoute.anchor) {
    setTimeout(() => document.querySelector(initRoute.anchor)?.scrollIntoView(), 80);
  }
}

main();
