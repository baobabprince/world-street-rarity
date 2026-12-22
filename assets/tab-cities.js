/* Tab 7: Explorer & Compare — Side-by-Side City Comparator, 5-View Data Explorer, CSV Export & Methodology */

const CMP_PRESETS = [
  { id: 'icons', label: 'Global Icons', picks: ['IL:Tel-Aviv', 'NY:Manhattan', 'IT:Rome', 'NL:Amsterdam'] },
  { id: 'capitals', label: 'European Capitals', picks: ['FR:Paris', 'ES:Madrid', 'PL:Warsaw', 'GR:Athens'] },
  { id: 'planned', label: 'Planned vs Historic', picks: ['BR:Brasília', 'NY:Manhattan', 'IT:Naples', 'PL:Krakow'] },
  { id: 'israel', label: 'Israel Cities', picks: ['IL:Tel-Aviv', 'IL:Haifa', 'IL:Ashdod', 'IL:Rishon LeZion'] },
  { id: 'mega', label: 'Megacities', picks: ['BR:São Paulo', 'RU:Moscow', 'FR:Paris', 'NY:Brooklyn'] },
  { id: 'af_tr', label: 'Africa & Turkey', picks: ['EG:Cairo', 'ZA:Cape Town', 'MA:Casablanca', 'TR:Fatih'] },
  { id: 'middleeast', label: 'Middle East', picks: ['IR:Tehran', 'SA:Riyadh governorate', 'AE:Dubai Emirate', 'IQ:Baghdad'] },
  { id: 'ps_il', label: 'PS & IL', picks: ['PS:Ramallah', 'PS:Gaza', 'IL:Jerusalem', 'IL:Tel-Aviv'] },
  { id: 'india', label: 'India Metros', picks: ['IN:Delhi', 'IN:Bengaluru', 'IN:Chennai', 'IN:Kolkata'] },
  { id: 'southasia', label: 'South Asia', picks: ['PK:Lahore', 'PK:Islamabad', 'BD:Dhaka', 'NP:Kathmandu'] },
  { id: 'seasia', label: 'SE Asia', picks: ['SG:Singapore', 'ID:Jakarta', 'TH:Bangkok', 'VN:Ho Chi Minh City'] },
  { id: 'eastasia', label: 'East Asia', picks: ['JP:Kyoto', 'KR:Seoul', 'TW:Taipei', 'CN:Beijing'] },
  { id: 'centasia', label: 'Central Asia & Caucasus', picks: ['KZ:Almaty', 'UZ:Tashkent', 'GE:Tbilisi', 'AZ:Baku'] },
  { id: 'oceania', label: 'Oceania', picks: ['AU:Sydney', 'AU:Melbourne', 'NZ:Auckland', 'NZ:Wellington'] }
];

function applyComparePreset(presetId) {
  const p = CMP_PRESETS.find(x => x.id === presetId) || CMP_PRESETS[0];
  const found = [];
  for (const spec of p.picks) {
    const [cc, ...rest] = spec.split(':');
    const name = rest.join(':');
    const city = (CITY_CACHE[cc] || []).find(c => c.name === name);
    if (city) found.push(city);
  }
  if (found.length) COMPARE_CITIES = found;
}

(function () {
  let COL_PRESET = 'overview'; // 'overview' | 'naming' | 'dimensions' | 'urban' | 'history'
  let CITIES_SORT_COL = 'rarity_mean_sqrt';
  let CITIES_SORT_DIR = -1;
  let CITIES_SHOW_ALL = false;

  const CMP_COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ec4899'];

  const COL_DEFS = {
    rank: { label: '#', num: true, sort: 'rank', get: (d, rm) => rm.get(d.id), cell: (d, rm) => `<td class="muted num-col">${rm.get(d.id)}</td>`, csv: (d, rm) => rm.get(d.id) },
    name: { label: 'City', num: false, sort: 'name', get: d => d.name, cell: d => { const sg = d.settlement_group ? settlementGroupMeta(d.settlement_group) : null; return `<td><strong>${esc(d.name)}</strong>${sg ? ` <span class="badge ${sg.cls}" style="font-size:.66rem;padding:.08rem .35rem">${esc(sg.short)}</span>` : ''}</td>`; }, csv: d => d.name },
    country: { label: 'Country', num: false, sort: 'country', get: d => d.country, cell: d => `<td>${countryBadge(d.country)}</td>`, csv: d => d.country },
    region: { label: 'Region', num: false, sort: 'region', get: d => d.region || '', cell: d => `<td>${esc(d.region || '—')}</td>`, csv: d => d.region || '' },
    streets: { label: 'Streets', num: true, sort: 'streets', get: d => d.streets, cell: d => `<td class="num-col">${fmt(d.streets)}</td>`, csv: d => d.streets },
    pure_exclusive: { label: 'Pure Excl', num: true, sort: 'pure_exclusive', get: d => d.pure_exclusive, cell: d => `<td class="num-col">${fmt(d.pure_exclusive)}</td>`, csv: d => d.pure_exclusive },
    exclusive_pct: { label: 'Excl %', num: true, sort: 'exclusive_pct', get: d => d.exclusive_pct, cell: d => `<td class="num-col">${d.exclusive_pct.toFixed(1)}%</td>`, csv: d => d.exclusive_pct },
    numbered_pct: { label: 'Num %', num: true, sort: 'numbered_pct', get: d => d.numbered_pct, cell: d => `<td class="num-col">${(d.numbered_pct || 0).toFixed(1)}%</td>`, csv: d => d.numbered_pct ?? 0 },
    mean_rarity: { label: 'Mean %', num: true, sort: 'rarity_mean_sqrt', get: d => meanOf(d), cell: d => `<td class="num-col"><strong>${meanOf(d).toFixed(1)}%</strong></td>`, csv: d => meanOf(d) },
    rarity_sqrt: { label: 'Sqrt %', num: true, sort: 'rarity_mean_sqrt', get: d => d.rarity_mean_sqrt, cell: d => `<td class="num-col"><strong>${d.rarity_mean_sqrt.toFixed(1)}%</strong></td>`, csv: d => d.rarity_mean_sqrt },
    rarity_idf: { label: 'Norm-IDF %', num: true, sort: 'rarity_mean_idf', get: d => d.rarity_mean_idf, cell: d => `<td class="num-col">${d.rarity_mean_idf.toFixed(1)}%</td>`, csv: d => d.rarity_mean_idf },
    rarity_log: { label: 'Log %', num: true, sort: 'rarity_mean_log', get: d => d.rarity_mean_log, cell: d => `<td class="num-col">${d.rarity_mean_log.toFixed(1)}%</td>`, csv: d => d.rarity_mean_log },
    rarity_len: { label: 'Len-Wtd %', num: true, sort: 'rarity_len_sqrt', get: d => d.rarity_len_sqrt, cell: d => `<td class="num-col">${d.rarity_len_sqrt != null ? d.rarity_len_sqrt.toFixed(1) + '%' : '—'}</td>`, csv: d => d.rarity_len_sqrt ?? '' },
    cliche_gap: { label: 'Blvd Gap', num: true, sort: 'cliche_gap', get: d => d.cliche_gap, cell: d => `<td class="num-col ${d.cliche_gap >= 0 ? 'pos' : 'neg'}">${d.cliche_gap != null ? (d.cliche_gap >= 0 ? '+' : '') + d.cliche_gap.toFixed(1) + '%' : '—'}</td>`, csv: d => d.cliche_gap ?? '' },
    rarity_sum: { label: 'Rarity Sum', num: true, sort: 'rarity_sum_sqrt', get: d => sumOf(d), cell: d => `<td class="num-col">${sumOf(d).toFixed(1)}</td>`, csv: d => sumOf(d) },
    median_street_m: { label: 'Med Len', num: true, sort: 'median_street_m', get: d => d.median_street_m, cell: d => `<td class="num-col">${d.median_street_m != null ? Math.round(d.median_street_m) + 'm' : '—'}</td>`, csv: d => d.median_street_m ?? '' },
    mean_street_m: { label: 'Mean Len', num: true, sort: 'mean_street_m', get: d => d.mean_street_m, cell: d => `<td class="num-col">${d.mean_street_m != null ? Math.round(d.mean_street_m) + 'm' : '—'}</td>`, csv: d => d.mean_street_m ?? '' },
    total_street_km: { label: 'Total km', num: true, sort: 'total_street_km', get: d => d.total_street_km, cell: d => `<td class="num-col">${d.total_street_km != null ? fmt(d.total_street_km) : '—'}</td>`, csv: d => d.total_street_km ?? '' },
    street_km_per_km2: { label: 'km/km²', num: true, sort: 'street_km_per_km2', get: d => d.street_km_per_km2, cell: d => `<td class="num-col">${d.street_km_per_km2 != null ? d.street_km_per_km2.toFixed(2) : '—'}</td>`, csv: d => d.street_km_per_km2 ?? '' },
    mean_width_m: { label: 'Mean W', num: true, sort: 'mean_width_m', get: d => d.mean_width_m, cell: d => `<td class="num-col"><strong>${d.mean_width_m != null ? d.mean_width_m.toFixed(2) + 'm' : '—'}</strong></td>`, csv: d => d.mean_width_m ?? '' },
    median_width_m: { label: 'Med W', num: true, sort: 'median_width_m', get: d => d.median_width_m, cell: d => `<td class="num-col">${d.median_width_m != null ? d.median_width_m.toFixed(2) + 'm' : '—'}</td>`, csv: d => d.median_width_m ?? '' },
    w_spread: { label: 'p25–p90', num: true, sort: null, get: () => null, cell: d => `<td class="num-col">${d.p25_width_m != null && d.p90_width_m != null ? d.p25_width_m.toFixed(1) + '–' + d.p90_width_m.toFixed(1) + 'm' : '—'}</td>`, csv: d => d.p25_width_m != null ? `${d.p25_width_m}-${d.p90_width_m}` : '' },
    wide_road_pct: { label: 'Wide ≥14m', num: true, sort: 'wide_road_pct', get: d => d.wide_road_pct, cell: d => `<td class="num-col">${d.wide_road_pct != null ? d.wide_road_pct.toFixed(1) + '%' : '—'}</td>`, csv: d => d.wide_road_pct ?? '' },
    lw_ratio: { label: 'L/W', num: true, sort: 'lw_ratio', get: lwRatioOf, cell: d => { const r = lwRatioOf(d); return `<td class="num-col">${r != null ? r.toFixed(1) + '×' : '—'}</td>`; }, csv: d => { const r = lwRatioOf(d); return r != null ? r.toFixed(2) : ''; } },
    footprint: { label: 'Footprint', num: true, sort: 'footprint', get: footprintOf, cell: d => { const fp = footprintOf(d); return `<td class="num-col">${fp != null ? fmt(Math.round(fp)) + ' m²' : '—'}</td>`; }, csv: d => { const fp = footprintOf(d); return fp != null ? Math.round(fp) : ''; } },
    ms_road_segs: { label: 'MS Segs', num: true, sort: 'ms_road_segs', get: d => d.ms_road_segs, cell: d => `<td class="num-col">${d.ms_road_segs != null ? fmt(d.ms_road_segs) : '—'}</td>`, csv: d => d.ms_road_segs ?? '' },
    built_area_km2: { label: 'Built km²', num: true, sort: 'built_area_km2', get: d => d.built_area_km2, cell: d => `<td class="num-col">${d.built_area_km2 != null ? fmt(d.built_area_km2) : '—'}</td>`, csv: d => d.built_area_km2 ?? '' },
    muni_area_km2: { label: 'Muni km²', num: true, sort: 'muni_area_km2', get: d => d.muni_area_km2, cell: d => `<td class="num-col">${d.muni_area_km2 != null ? fmt(d.muni_area_km2) : '—'}</td>`, csv: d => d.muni_area_km2 ?? '' },
    built_share_pct: { label: 'Built %', num: true, sort: 'built_share_pct', get: d => d.built_share_pct, cell: d => `<td class="num-col">${d.built_share_pct != null ? d.built_share_pct.toFixed(1) + '%' : '—'}</td>`, csv: d => d.built_share_pct ?? '' },
    pop_density: { label: 'Built Pop/km²', num: true, sort: 'pop_density', get: d => d.pop_density, cell: d => `<td class="num-col">${d.pop_density != null ? fmt(Math.round(d.pop_density)) : '—'}</td>`, csv: d => d.pop_density ?? '' },
    muni_pop_density: { label: 'Muni Pop/km²', num: true, sort: 'muni_pop_density', get: d => d.muni_pop_density, cell: d => `<td class="num-col">${d.muni_pop_density != null ? fmt(Math.round(d.muni_pop_density)) : '—'}</td>`, csv: d => d.muni_pop_density ?? '' },
    pop_per_street: { label: 'Pop/St', num: true, sort: 'pop_per_street', get: d => d.pop_per_street, cell: d => `<td class="num-col">${d.pop_per_street != null ? Math.round(d.pop_per_street) : '—'}</td>`, csv: d => d.pop_per_street ?? '' },
    pop_per_street_km: { label: 'Pop/km', num: true, sort: 'pop_per_street_km', get: d => d.pop_per_street_km, cell: d => `<td class="num-col">${d.pop_per_street_km != null ? Math.round(d.pop_per_street_km) : '—'}</td>`, csv: d => d.pop_per_street_km ?? '' },
    founded_year: { label: 'Founded', num: true, sort: 'founded_year', get: d => d.founded_year, cell: d => `<td class="num-col">${esc(fmtYear(d.founded_year, true))}</td>`, csv: d => d.founded_year ?? '' },
    founded_type: { label: 'Source Type', num: false, sort: 'founded_type', get: d => d.founded_type || '', cell: d => `<td class="muted">${d.founded_type === 'earliest_record' ? 'Earliest Record' : d.founded_type === 'founded' ? 'Founded' : '—'}</td>`, csv: d => d.founded_type || '' },
    era: { label: 'Era', num: false, sort: 'founded_year', get: d => d.founded_year, cell: d => { const er = eraOfYear(d.founded_year); return `<td class="muted">${er ? esc(er.short) : '—'}</td>`; }, csv: d => eraOfYear(d.founded_year)?.label || '' },
    population: { label: 'Population', num: true, sort: 'population', get: d => d.population, cell: d => `<td class="num-col">${fmt(d.population)}</td>`, csv: d => d.population }
  };

  const PRESET_COLS = {
    overview: ['rank', 'name', 'country', 'region', 'streets', 'mean_rarity', 'exclusive_pct', 'median_street_m', 'mean_width_m', 'built_area_km2', 'pop_density', 'founded_year', 'population'],
    naming: ['rank', 'name', 'country', 'streets', 'pure_exclusive', 'exclusive_pct', 'numbered_pct', 'rarity_sqrt', 'rarity_idf', 'rarity_log', 'rarity_len', 'cliche_gap', 'rarity_sum'],
    dimensions: ['rank', 'name', 'country', 'median_street_m', 'mean_street_m', 'total_street_km', 'street_km_per_km2', 'mean_width_m', 'median_width_m', 'w_spread', 'wide_road_pct', 'lw_ratio', 'footprint', 'ms_road_segs'],
    urban: ['rank', 'name', 'country', 'population', 'built_area_km2', 'muni_area_km2', 'built_share_pct', 'pop_density', 'muni_pop_density', 'pop_per_street', 'pop_per_street_km', 'street_km_per_km2'],
    history: ['rank', 'name', 'country', 'region', 'founded_year', 'founded_type', 'era', 'mean_rarity', 'median_street_m', 'mean_width_m', 'pop_density', 'population']
  };

  /* ==================== CITY COMPARATOR ==================== */
  function renderComparator() {
    const chipsEl = document.getElementById('cmp-chips');
    if (chipsEl) {
      chipsEl.innerHTML = COMPARE_CITIES.map((c, idx) => `
        <span class="cmp-chip" style="border-color:${CMP_COLORS[idx % CMP_COLORS.length]}">
          <span class="cc-dot" style="background:${CMP_COLORS[idx % CMP_COLORS.length]}"></span>
          ${esc(c.name)} (${esc(c.country)})
          <button type="button" data-rm-cmp="${esc(c.id)}" aria-label="Remove ${esc(c.name)}">×</button>
        </span>`).join('') + (COMPARE_CITIES.length < 2 ? '<span class="muted">Select 2–4 cities to compare</span>' : '');
      chipsEl.querySelectorAll('[data-rm-cmp]').forEach(b => {
        b.onclick = () => removeFromCompare(b.dataset.rmCmp);
      });
    }

    // 6-Axis Normalized Percentile Radar Chart
    destroyChart('cmpRadar');
    const rarPool = GLOBAL_PCT_POOLS[METRIC === 'idf' ? 'rarity_idf' : METRIC === 'log' ? 'rarity_log' : 'rarity_sqrt'] || GLOBAL_PCT_POOLS.rarity;
    const axes = [
      { label: `Rarity (${metricLabel()})`, get: d => meanOf(d), pool: rarPool },
      { label: 'Exclusivity %', get: d => d.exclusive_pct, pool: GLOBAL_PCT_POOLS.exclusive },
      { label: 'Street Length', get: d => d.median_street_m, pool: GLOBAL_PCT_POOLS.length },
      { label: 'Road Width (MS)', get: d => d.mean_width_m, pool: GLOBAL_PCT_POOLS.width },
      { label: 'Built Pop Density', get: d => d.pop_density, pool: GLOBAL_PCT_POOLS.density },
      { label: 'Network km/km²', get: d => d.street_km_per_km2, pool: GLOBAL_PCT_POOLS.net_dens }
    ];
    CHARTS.cmpRadar = new Chart(document.getElementById('cCmpRadar'), {
      type: 'radar',
      data: {
        labels: axes.map(a => a.label),
        datasets: COMPARE_CITIES.map((c, idx) => {
          const col = CMP_COLORS[idx % CMP_COLORS.length];
          return {
            label: `${c.name} (${c.country})`,
            data: axes.map(a => percentileRank(a.get(c), a.pool) ?? 0),
            borderColor: col,
            backgroundColor: col + '28',
            borderWidth: 2,
            pointRadius: 3.5,
            pointBackgroundColor: col
          };
        })
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: {
          legend: { labels: { color: '#e8eef6', boxWidth: 11 } },
          tooltip: { callbacks: { label: ctx => ` ${ctx.dataset.label}: ${ctx.raw}th percentile` } }
        },
        scales: {
          r: {
            min: 0, max: 100,
            ticks: { stepSize: 25, color: '#8fa1bc', backdropColor: 'transparent', callback: v => v + '%' },
            grid: { color: '#243247' },
            angleLines: { color: '#243247' },
            pointLabels: { color: '#e8eef6', font: { size: 11 } }
          }
        }
      }
    });

    // Side-by-Side 18-Metric Matrix
    const matEl = document.getElementById('cmp-matrix');
    if (!matEl) return;
    if (!COMPARE_CITIES.length) {
      matEl.innerHTML = '<p class="muted">No cities selected for comparison.</p>';
      return;
    }

    const rowsSpec = [
      { label: 'Country / Region', val: c => `${countryBadge(c.country)} <span class="muted">${esc(c.region || '')}</span>` },
      { label: 'Population', num: c => c.population, fmt: c => fmt(c.population) },
      { label: 'Active Built Area', num: c => c.built_area_km2, fmt: c => c.built_area_km2 != null ? `${fmt(c.built_area_km2)} km² (${c.built_share_pct ?? '—'}%)` : '—' },
      { label: 'Built Pop Density', num: c => c.pop_density, fmt: c => c.pop_density != null ? fmt(Math.round(c.pop_density)) + '/km²' : '—' },
      { label: 'Named Streets', num: c => c.streets, fmt: c => `${fmt(c.streets)}${c.numbered_pct > 0 ? ` (${c.numbered_pct.toFixed(1)}% num)` : ''}` },
      { label: 'Pure Exclusive', num: c => c.exclusive_pct, fmt: c => `${fmt(c.pure_exclusive)} (${c.exclusive_pct.toFixed(1)}%)` },
      { label: `Mean Rarity (${metricLabel()})`, num: c => meanOf(c), fmt: c => meanOf(c).toFixed(1) + '%' },
      { label: 'Norm-IDF / Log %', val: c => `${c.rarity_mean_idf.toFixed(1)}% / ${c.rarity_mean_log.toFixed(1)}%` },
      { label: 'Length-Wtd Rarity (Gap)', val: c => c.rarity_len_sqrt != null ? `${c.rarity_len_sqrt.toFixed(1)}% (${c.cliche_gap >= 0 ? '+' : ''}${c.cliche_gap.toFixed(1)}%)` : '—' },
      { label: 'Median Street Length', num: c => c.median_street_m, fmt: c => c.median_street_m != null ? Math.round(c.median_street_m) + ' m' : '—' },
      { label: 'Mean Street Length', num: c => c.mean_street_m, fmt: c => c.mean_street_m != null ? Math.round(c.mean_street_m) + ' m' : '—' },
      { label: 'Mean Road Width (MS ML)', num: c => c.mean_width_m, fmt: c => c.mean_width_m != null ? c.mean_width_m.toFixed(2) + ' m' : '—' },
      { label: 'Width Spread (p25–p90)', val: c => c.p25_width_m != null ? `${c.p25_width_m.toFixed(1)} – ${c.p90_width_m.toFixed(1)} m` : '—' },
      { label: 'Wide Roads ≥14m Share', num: c => c.wide_road_pct, fmt: c => c.wide_road_pct != null ? c.wide_road_pct.toFixed(1) + '%' : '—' },
      { label: 'Length / Width Ratio', num: c => lwRatioOf(c), fmt: c => { const r = lwRatioOf(c); return r != null ? r.toFixed(1) + '×' : '—'; } },
      { label: 'Total Network / Density', num: c => c.street_km_per_km2, fmt: c => `${fmt(c.total_street_km)} km (${c.street_km_per_km2?.toFixed(1) ?? '—'}/km²)` },
      { label: 'Residents / Street', num: c => c.pop_per_street, fmt: c => c.pop_per_street != null ? Math.round(c.pop_per_street) : '—' },
      { label: 'Founded Year (Wikidata)', val: c => c.founded_year != null ? esc(fmtYear(c.founded_year)) : '—' },
      { label: 'Sample Unique Streets', val: c => (c.sample_unique || []).slice(0, 3).map(s => `<span class="chip uniq">${esc(s)}</span>`).join('') || '—' },
      { label: 'Top Shared Streets', val: c => (c.sample_common || []).slice(0, 3).map(s => `<span class="chip common">${esc(s.name)}</span>`).join('') || '—' }
    ];

    matEl.innerHTML = `
      <div class="table-wrap" style="max-height:460px">
        <table class="compare-table">
          <thead><tr>
            <th>Metric</th>
            ${COMPARE_CITIES.map((c, idx) => `<th><span class="cc-dot" style="background:${CMP_COLORS[idx % CMP_COLORS.length]};margin-right:5px"></span><a href="#" data-open-cmp="${esc(c.id)}" data-open-cc="${esc(c.country)}">${esc(c.name)}</a></th>`).join('')}
          </tr></thead>
          <tbody>
            ${rowsSpec.map(r => {
              let maxVal = -Infinity;
              if (r.num && COMPARE_CITIES.length > 1) {
                for (const c of COMPARE_CITIES) {
                  const v = r.num(c);
                  if (v != null && isFinite(v) && v > maxVal) maxVal = v;
                }
              }
              return `<tr>
                <td class="muted">${esc(r.label)}</td>
                ${COMPARE_CITIES.map(c => {
                  if (r.val) return `<td style="white-space:normal">${r.val(c)}</td>`;
                  const v = r.num(c);
                  const isBest = COMPARE_CITIES.length > 1 && v != null && isFinite(v) && v === maxVal && maxVal > -Infinity;
                  return `<td class="num-col ${isBest ? 'best-val' : ''}">${r.fmt(c)}</td>`;
                }).join('')}
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>`;
    matEl.querySelectorAll('[data-open-cmp]').forEach(a => {
      a.onclick = e => {
        e.preventDefault();
        const city = (CITY_CACHE[a.dataset.openCc] || []).find(x => x.id === a.dataset.openCmp);
        if (city) openCityModal(city);
      };
    });
  }

  /* ==================== FULL-WIDTH EXPLORER TABLE ==================== */
  function populateCitiesFilters() {
    const sel = document.getElementById('cities-f-region');
    if (!sel) return;
    const prev = sel.value;
    const regions = [...new Set(activeCities().map(d => d.region).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    sel.innerHTML = `<option value="all">All Regions (${regions.length})</option>` + regions.map(r => `<option value="${esc(r)}">${esc(r)}</option>`).join('');
    if ([...sel.options].some(o => o.value === prev)) sel.value = prev;
  }

  function filteredSortedExplorerRows() {
    const reg = document.getElementById('cities-f-region')?.value || 'all';
    const eraId = document.getElementById('cities-f-era')?.value || 'all';
    const hasW = document.getElementById('cities-f-hasw')?.checked;
    const q = foldQuery(document.getElementById('cities-f-q')?.value || '');

    let rows = [...activeCities()];
    const rankMap = new Map();
    [...rows].sort((a, b) => meanOf(b) - meanOf(a)).forEach((d, i) => rankMap.set(d.id, i + 1));

    if (reg !== 'all') rows = rows.filter(d => (d.region || '') === reg);
    if (eraId !== 'all') {
      const era = HISTORICAL_ERAS.find(e => e.id === eraId);
      if (era) rows = rows.filter(d => d.founded_year != null && era.test(d.founded_year));
    }
    if (hasW) rows = rows.filter(d => d.mean_width_m != null);
    if (q) rows = rows.filter(d => foldQuery(d.name).includes(q) || foldQuery(d.local_name || '').includes(q) || foldQuery(d.region || '').includes(q));

    rows.sort((a, b) => {
      if (CITIES_SORT_COL === 'name' || CITIES_SORT_COL === 'region' || CITIES_SORT_COL === 'country' || CITIES_SORT_COL === 'founded_type') {
        return CITIES_SORT_DIR * String(a[CITIES_SORT_COL] || '').localeCompare(String(b[CITIES_SORT_COL] || ''));
      }
      const getVal = d => {
        if (CITIES_SORT_COL === 'rank') return rankMap.get(d.id);
        if (CITIES_SORT_COL === 'rarity_mean_sqrt') return meanOf(d);
        if (CITIES_SORT_COL === 'rarity_sum_sqrt') return sumOf(d);
        if (CITIES_SORT_COL === 'lw_ratio') return lwRatioOf(d);
        if (CITIES_SORT_COL === 'footprint') return footprintOf(d);
        return d[CITIES_SORT_COL];
      };
      const va = getVal(a), vb = getVal(b);
      const na = va == null || isNaN(va), nb = vb == null || isNaN(vb);
      if (na && nb) return 0;
      if (na) return 1;
      if (nb) return -1;
      return CITIES_SORT_DIR * (va - vb);
    });
    return { rows, rankMap };
  }

  function renderCitiesTable() {
    const colKeys = PRESET_COLS[COL_PRESET] || PRESET_COLS.overview;
    const thead = document.getElementById('cities-thead');
    if (thead) {
      thead.innerHTML = `<tr>${colKeys.map(k => {
        const c = COL_DEFS[k];
        const isSorted = c.sort && c.sort === CITIES_SORT_COL;
        const arrow = isSorted ? (CITIES_SORT_DIR === -1 ? ' ▼' : ' ▲') : '';
        return `<th class="${c.sort ? 'sortable' : ''} ${c.num ? 'num-col' : ''} ${isSorted ? 'sorted' : ''}" ${c.sort ? `data-col="${esc(c.sort)}"` : ''}>${esc(c.label)}${arrow}</th>`;
      }).join('')}<th>Compare</th></tr>`;
      thead.querySelectorAll('th.sortable').forEach(th => {
        th.onclick = () => {
          const col = th.dataset.col;
          if (CITIES_SORT_COL === col) CITIES_SORT_DIR = -CITIES_SORT_DIR;
          else {
            CITIES_SORT_COL = col;
            CITIES_SORT_DIR = (col === 'name' || col === 'region' || col === 'country' || col === 'rank' || col === 'founded_year' || col === 'founded_type') ? 1 : -1;
          }
          renderCitiesTable();
        };
      });
    }

    const { rows, rankMap } = filteredSortedExplorerRows();
    const limit = CITIES_SHOW_ALL ? rows.length : 250;
    const shown = rows.slice(0, limit);
    document.getElementById('cities-table-count').textContent = `Showing ${fmt(shown.length)} of ${fmt(rows.length)} cities · click row for modal`;

    const tb = document.getElementById('cities-tb');
    if (tb) {
      tb.innerHTML = shown.map(d => {
        const inCmp = isInCompare(d.id);
        return `<tr data-cid="${esc(d.id)}" data-cc="${esc(d.country)}">
          ${colKeys.map(k => COL_DEFS[k].cell(d, rankMap)).join('')}
          <td><button type="button" class="btn sm ${inCmp ? 'active-btn' : 'subtle'}" data-add-cmp="${esc(d.id)}" data-add-cc="${esc(d.country)}">${inCmp ? 'Added ✓' : '+ Compare'}</button></td>
        </tr>`;
      }).join('');
      tb.querySelectorAll('[data-add-cmp]').forEach(btn => {
        btn.onclick = e => {
          e.stopPropagation();
          const city = (CITY_CACHE[btn.dataset.addCc] || []).find(x => x.id === btn.dataset.addCmp);
          if (city) {
            if (isInCompare(city.id)) removeFromCompare(city.id);
            else addToCompare(city, false);
            renderCitiesTable();
          }
        };
      });
    }

    const moreBtn = document.getElementById('cities-show-more');
    if (moreBtn) {
      moreBtn.style.display = rows.length > limit ? 'inline-block' : 'none';
      moreBtn.textContent = `Show all ${fmt(rows.length)} cities`;
    }
  }

  function exportFilteredCsv() {
    const colKeys = PRESET_COLS[COL_PRESET] || PRESET_COLS.overview;
    const { rows, rankMap } = filteredSortedExplorerRows();
    const csvEsc = v => {
      const s = String(v ?? '');
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const header = colKeys.map(k => csvEsc(COL_DEFS[k].label)).join(',') + (ACTIVE_COUNTRY === 'PS' ? ',Settlement Group,Settlement Group Source,He Script %,Ar Script %,IL Overlap %,IL-Pool Rarity %' : '');
    const lines = rows.map(d => colKeys.map(k => csvEsc(COL_DEFS[k].csv(d, rankMap))).join(',') + (ACTIVE_COUNTRY === 'PS' ? `,${csvEsc(d.settlement_group ?? '')},${csvEsc(d.settlement_group_source ?? '')},${csvEsc(d.he_script_pct ?? '')},${csvEsc(d.ar_script_pct ?? '')},${csvEsc(d.il_overlap_pct ?? '')},${csvEsc(d.il_pool_rarity_sqrt ?? '')}` : ''));
    const blob = new Blob([[header, ...lines].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `world-street-rarity_${ACTIVE_COUNTRY}_${COL_PRESET}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function renderPsIlGroupComparison() {
    const el = document.getElementById('ps-il-group-compare');
    if (!el) return;
    const ilCities = (CITY_CACHE.IL || []).filter(d => d.streets >= MIN_STREETS);
    const psCities = (CITY_CACHE.PS || []).filter(d => d.streets >= MIN_STREETS);
    if (!ilCities.length || !psCities.length) {
      el.innerHTML = '';
      return;
    }
    const psJewish = psCities.filter(d => d.settlement_group === 'jewish');
    const psArab = psCities.filter(d => d.settlement_group === 'arab');
    const psMixed = psCities.filter(d => d.settlement_group === 'mixed');

    const summarize = (list, isIl) => {
      const withW = list.filter(d => d.mean_width_m != null);
      const lens = list.map(d => d.median_street_m).filter(v => v != null && v > 0);
      const dens = list.map(d => d.pop_density).filter(v => v != null && v > 0);
      const yrs = list.map(d => d.founded_year).filter(v => v != null);
      const wide = withW.map(d => d.wide_road_pct).filter(v => v != null);
      const wgR = list.map(d => d.within_group_rarity_sqrt).filter(v => v != null);
      const wgE = list.map(d => d.within_group_exclusive_pct).filter(v => v != null);
      const ilO = list.map(d => d.il_overlap_pct).filter(v => v != null);
      const ilR = list.map(d => d.il_pool_rarity_sqrt).filter(v => v != null);
      return {
        n: list.length,
        streets: list.reduce((s, d) => s + (d.streets || 0), 0),
        nativeRar: list.length ? avg(list.map(meanOf)) : null,
        wgRar: isIl ? (list.length ? avg(list.map(d => d.rarity_mean_sqrt)) : null) : (wgR.length ? avg(wgR) : null),
        wgExcl: isIl ? (list.length ? avg(list.map(d => d.exclusive_pct)) : null) : (wgE.length ? avg(wgE) : null),
        ilOverlap: isIl ? null : (ilO.length ? avg(ilO) : null),
        ilPoolRar: isIl ? null : (ilR.length ? avg(ilR) : null),
        medLen: lens.length ? median(lens) : null,
        medW: withW.length ? median(withW.map(d => d.mean_width_m)) : null,
        medWide: wide.length ? median(wide) : null,
        medDens: dens.length ? median(dens) : null,
        medYr: yrs.length ? Math.round(median(yrs)) : null,
        list
      };
    };

    const cols = [
      { title: 'Israel (IL)', sub: 'IL cities incl. Hebrew-script majority from XW', color: '#06b6d4', st: summarize(ilCities, true), isIl: true },
      ...(psJewish.length ? [{ title: 'PS — Jewish Localities', sub: 'Hebrew-script majority', color: '#38bdf8', st: summarize(psJewish, false), isIl: false }] : []),
      { title: 'Palestine (PS)', sub: 'Palestinian Arab-script localities', color: '#10b981', st: summarize(psArab, false), isIl: false }
    ];
    const fmtVal = (v, sfx = '', dec = 1) => v == null || isNaN(v) ? '—' : Number(v).toFixed(dec) + sfx;
    const chipList = list => list.map(c => `<button type="button" class="chip btn-chip" data-ps-city-id="${esc(c.id)}" data-ps-cc="${esc(c.country)}">${esc(c.name)}</button>`).join('');

    const rows = [
      ['Qualifying Localities (≥' + fmt(MIN_STREETS) + ' sts)', c => fmt(c.st.n)],
      ['Total Named Streets', c => fmt(c.st.streets)],
      [`Native Country Rarity (${metricLabel()})`, c => fmtVal(c.st.nativeRar, '%')],
      ['Within-Group Rarity (Sqrt %)', c => fmtVal(c.st.wgRar, '%')],
      ['Within-Group Exclusive %', c => fmtVal(c.st.wgExcl, '%')],
      ['Shared-Street Overlap with IL (n≥2)', c => c.isIl ? '<span class="muted">Reference pool</span>' : fmtVal(c.st.ilOverlap, '%')],
      ['Rarity Scored vs. IL City Pool', c => c.isIl ? fmtVal(c.st.wgRar, '%') : fmtVal(c.st.ilPoolRar, '%')],
      ['Median Street Length (Overture)', c => c.st.medLen != null ? Math.round(c.st.medLen) + ' m' : '—'],
      ['Median Road Width (MS ML)', c => fmtVal(c.st.medW, ' m', 2)],
      ['Wide Roads ≥14m (Median %)', c => fmtVal(c.st.medWide, '%')],
      ['Built-Up Pop Density (Median)', c => c.st.medDens != null ? fmt(Math.round(c.st.medDens)) + '/km²' : '—'],
      ['Median Founded Year (Wikidata)', c => c.st.medYr != null ? esc(fmtYear(c.st.medYr, true)) : '—']
    ];

    el.innerHTML = `
      <section style="background:var(--surface2);margin-top:.5rem">
        <h2 style="font-size:1.05rem;margin-bottom:.25rem">
          <span>Palestine (PS) Settlement Groups vs. Israel (IL)</span>
          <span class="badge other">Street-script proxy comparison</span>
        </h2>
        <p class="muted" style="margin:.15rem 0 .75rem">Comparison of street-naming and urban-geometry patterns under identical filters (≥${fmt(MIN_STREETS)} streets). <code>IL</code> includes Hebrew-script-majority localities from Overture <code>XW</code>; <code>PS</code> contains Palestinian Arab-script localities from <code>XW</code>/<code>XG</code>. <code>IL</code> overlap is measured against <code>data/search/IL.json</code> (shared Israeli streets appearing in ≥2 IL cities).</p>
        <div class="table-wrap">
          <table class="compare-table">
            <thead><tr>
              <th>Metric</th>
              ${cols.map(c => `<th class="num-col"><span class="cc-dot" style="background:${c.color};margin-right:5px"></span>${esc(c.title)}<div class="muted" style="font-weight:400;font-size:.72rem">${esc(c.sub)}</div></th>`).join('')}
            </tr></thead>
            <tbody>
              ${rows.map(([label, fn]) => `<tr><td class="muted">${esc(label)}</td>${cols.map(c => `<td class="num-col">${fn(c)}</td>`).join('')}</tr>`).join('')}
              <tr>
                <td class="muted">Included Localities</td>
                ${cols.map(c => `<td style="white-space:normal;max-width:280px">${c.isIl ? `<span class="muted">${fmt(c.st.n)} cities (select IL filter above to browse)</span>` : (chipList(c.st.list) || '—')}</td>`).join('')}
              </tr>
            </tbody>
          </table>
        </div>
        ${psMixed.length ? `<div class="muted" style="margin-top:.6rem;font-size:.82rem"><span class="badge amber">Mixed / Disputed</span> Excluded from both comparative groups: ${chipList(psMixed)} (Overture <code>XW</code> polygon 70.3 km² · <code>disputed_status_override</code> — shared city, distinct from single-script localities).</div>` : ''}
        <p class="muted" style="margin:.55rem 0 0;font-size:.78rem"><strong>Classification rule:</strong> Localities from Overture <code>XW</code>/<code>XG</code> with &gt;50% Hebrew-script street names (and more Hebrew than Arabic) are routed to <code>IL</code>; Palestinian Arab cities remain in <code>PS</code>. Arab and Druze cities inside <code>IL</code> stay in <code>IL</code>.</p>
      </section>`;
    el.querySelectorAll('[data-ps-city-id]').forEach(btn => {
      btn.onclick = () => {
        const city = (CITY_CACHE[btn.dataset.psCc] || []).find(x => x.id === btn.dataset.psCityId);
        if (city) openCityModal(city);
      };
    });
  }

  function renderMetaTable() {
    const tb = document.getElementById('meta-table-body');
    if (!tb) return;
    tb.innerHTML = SUMMARY.countries.map(c => `<tr>
      <td>${countryBadge(c.code)}</td>
      <td class="num-col">${fmt(c.cities_count)}</td>
      <td class="num-col">${fmt(c.unique_norm_streets)}</td>
      <td class="num-col">${c.median_built_area_km2 ?? '—'}</td>
      <td class="num-col">${c.median_street_m != null ? Math.round(c.median_street_m) + ' m' : '—'}</td>
      <td class="num-col">${c.median_mean_width_m != null ? c.median_mean_width_m.toFixed(2) + ' m' : '—'} <span class="muted">(${c.width_coverage_pct != null ? c.width_coverage_pct.toFixed(0) + '%' : '—'})</span></td>
      <td class="num-col">${c.founded_coverage_pct != null ? c.founded_coverage_pct.toFixed(1) + '%' : '—'}</td>
      <td class="num-col"><strong>${c.mean_rarity_sqrt.toFixed(1)}%</strong></td>
      <td class="num-col">${c.mean_rarity_idf.toFixed(1)}%</td>
      <td><a href="data/countries/${esc(c.code)}.json" target="_blank" rel="noopener">${esc(c.code)}.json</a></td>
    </tr>`).join('');
  }

  TAB_RENDERERS.cities = {
    mount() {
      const panel = document.getElementById('tab-cities-panel');
      panel.innerHTML = `
        <section id="cities-sec-compare">
          <h2>
            <span>Side-by-Side City Comparator (2–4 Cities)</span>
            <div class="presets" id="cmp-presets">
              ${CMP_PRESETS.map(p => `<button type="button" data-cp="${esc(p.id)}">${esc(p.label)}</button>`).join('')}
            </div>
          </h2>
          <div class="compare-picker">
            <div class="ac-wrap">
              <input id="cmp-search" type="search" placeholder="Add any city from all ${fmt(SUMMARY.total_cities)} cities…">
              <div class="ac-list" id="cmp-ac-list"></div>
            </div>
            <div class="compare-chips" id="cmp-chips"></div>
          </div>
          <div class="grid-2-wide">
            <section style="background:var(--surface2)">
              <h2 style="font-size:1.02rem"><span>6-Axis Global Percentile Profile</span></h2>
              <p class="muted">Each axis plots the city's percentile rank (0–100%) across all ${fmt(SUMMARY.total_cities)} cities.</p>
              <div class="chart-wrap radar"><canvas id="cCmpRadar"></canvas></div>
            </section>
            <div id="cmp-matrix"></div>
          </div>
          <div id="ps-il-group-compare" style="margin-top:1.15rem"></div>
        </section>

        <section id="cities-sec-table">
          <h2>
            <span>Full-Width Cities Data Explorer</span>
            <div class="seg-btns" id="cities-col-preset">
              <button type="button" data-cp="overview" class="active">Overview</button>
              <button type="button" data-cp="naming">Naming &amp; Rarity</button>
              <button type="button" data-cp="dimensions">Length &amp; Width</button>
              <button type="button" data-cp="urban">Urban Form</button>
              <button type="button" data-cp="history">History</button>
            </div>
          </h2>
          <div class="filters">
            <select id="cities-f-region"><option value="all">All Regions</option></select>
            <select id="cities-f-era">
              <option value="all">All Historical Eras</option>
              ${HISTORICAL_ERAS.map(e => `<option value="${esc(e.id)}">${esc(e.label)}</option>`).join('')}
            </select>
            <input id="cities-f-q" type="search" placeholder="Filter by city or region name…">
            <label class="chk-label"><input type="checkbox" id="cities-f-hasw"> Width data only</label>
            <button type="button" class="btn sm subtle" id="cities-export-csv">Export CSV</button>
            <span class="table-count" id="cities-table-count"></span>
          </div>
          <div class="table-wrap">
            <table>
              <thead id="cities-thead"></thead>
              <tbody id="cities-tb"></tbody>
            </table>
          </div>
          <div style="text-align:center;margin-top:.7rem">
            <button type="button" class="btn subtle" id="cities-show-more" style="display:none"></button>
          </div>
        </section>

        <section id="cities-sec-method">
          <h2>Methodology, Open Data &amp; Attribution</h2>
          <div class="method-grid">
            <div class="method-box">
              <h3>1. Overture Maps, 250m Grid &amp; Lengths</h3>
              <ol>
                <li><strong>Active Built-Up Urban Area (<code>built_area_km2</code>):</strong> Urban roads are projected onto an equal-area <strong>250m × 250m grid</strong>; cells with ≥2 distinct named streets or ≥300m of roads form the built-up footprint.</li>
                <li><strong>Dual-Carriageway Length Correction:</strong> Restricted to urban road classes (<code>primary</code>–<code>pedestrian</code>), weighting one-way arterials at <strong>0.5×</strong> so divided boulevards aren't double-counted.</li>
                <li><strong>Standardized Inclusion:</strong> Localities with pop ≥10,000 and ≥20 total streets (≥5 named), removing nested overlapping sub-district polygons (≥88% containment).</li>
              </ol>
            </div>
            <div class="method-box">
              <h3>2. Rarity Formulas &amp; Scaling Laws</h3>
              <ul>
                <li><strong>Sqrt (Default):</strong> <code>1 / √n</code> (0–100% city mean). Unique street = 100%, 4 cities = 50%, 100 cities = 10%.</li>
                <li><strong>Normalized IDF:</strong> <code>1 - log(n) / log(C)</code>, adjusting for city count <code>C</code> per country.</li>
                <li><strong>Log:</strong> <code>1 / log₂(1 + n)</code> — gentler penalty.</li>
                <li><strong>Boulevard Cliché Gap:</strong> <code>count − length</code> rarity; positive means longer avenues carry more generic names.</li>
                <li><strong>Power-Law Scaling:</strong> Log-log OLS fits on active built-up area and population.</li>
              </ul>
            </div>
            <div class="method-box">
              <h3>3. Microsoft Road Widths &amp; Wikidata</h3>
              <ul>
                <li><strong>Microsoft ML Road Detections (drop <code>${esc(SUMMARY.ms_road_detections_drop || '2025.04.28')}</code>):</strong> <code>WidthMeters</code> attributes spatially joined inside 250m urban-core cells.</li>
                <li><strong>Z17 Pixel Floor &amp; Gaps:</strong> Bing imagery resolution scales as <code>cos(lat)</code> (~7px minimum floor); upstream gaps exist in parts of Switzerland.</li>
                <li><strong>ODbL-1.0 Notice:</strong> Contains road detections from Microsoft, mined from Bing Maps imagery, licensed under ODbL.</li>
                <li><strong>Wikidata Founding Years:</strong> Enriched via <code>P571</code> (inception) and <code>P1249</code> (earliest written record).</li>
              </ul>
            </div>
          </div>

          <details>
            <summary>Per-country dataset statistics &amp; open JSON files (${SUMMARY.total_countries} countries)</summary>
            <div class="table-wrap" style="margin-top:.75rem;max-height:360px">
              <table>
                <thead><tr>
                  <th>Country</th><th class="num-col">Cities</th><th class="num-col">Unique Streets</th>
                  <th class="num-col">Med Built km²</th><th class="num-col">Med Street m</th>
                  <th class="num-col">Mean Width (Cov)</th><th class="num-col">Founded Cov</th>
                  <th class="num-col">Mean Sqrt %</th><th class="num-col">Mean Norm-IDF %</th><th>Data</th>
                </tr></thead>
                <tbody id="meta-table-body"></tbody>
              </table>
            </div>
          </details>
        </section>`;

      // Autocomplete comparator picker
      const inp = document.getElementById('cmp-search');
      const acList = document.getElementById('cmp-ac-list');
      const updateAc = () => {
        const q = foldQuery(inp.value);
        if (!q || q.length < 2) { acList.classList.remove('open'); return; }
        const matches = ALL_CITIES_FLAT.filter(c => c._fold.includes(q))
          .sort((a, b) => (b._fold.startsWith(q) - a._fold.startsWith(q)) || (b.population - a.population))
          .slice(0, 14);
        if (!matches.length) {
          acList.innerHTML = '<div class="ac-item muted">No matching city found</div>';
        } else {
          acList.innerHTML = matches.map(c => `
            <button type="button" class="ac-item" data-pick-cmp="${esc(c.id)}" data-pick-cc="${esc(c.country)}">
              <span><strong>${esc(c.name)}</strong> <span class="muted">(${esc(c.country)})</span></span>
              <span class="muted">${fmt(c.population)} pop · ${c.mean_width_m != null ? c.mean_width_m.toFixed(1) + 'm W' : ''}</span>
            </button>`).join('');
          acList.querySelectorAll('[data-pick-cmp]').forEach(btn => {
            btn.onclick = () => {
              const city = (CITY_CACHE[btn.dataset.pickCc] || []).find(x => x.id === btn.dataset.pickCmp);
              if (city) addToCompare(city, false);
              inp.value = '';
              acList.classList.remove('open');
              renderCitiesTable();
            };
          });
        }
        acList.classList.add('open');
      };
      inp.oninput = updateAc;
      inp.onfocus = updateAc;
      document.addEventListener('click', e => {
        if (!e.target.closest('.ac-wrap')) acList.classList.remove('open');
      });

      document.querySelectorAll('#cmp-presets button').forEach(b => {
        b.onclick = () => {
          applyComparePreset(b.dataset.cp);
          renderComparator();
          renderCitiesTable();
        };
      });

      document.querySelectorAll('#cities-col-preset button').forEach(b => {
        b.onclick = () => {
          COL_PRESET = b.dataset.cp;
          document.querySelectorAll('#cities-col-preset button').forEach(x => x.classList.toggle('active', x === b));
          renderCitiesTable();
        };
      });
      document.getElementById('cities-f-region').onchange = () => { CITIES_SHOW_ALL = false; renderCitiesTable(); };
      document.getElementById('cities-f-era').onchange = () => { CITIES_SHOW_ALL = false; renderCitiesTable(); };
      document.getElementById('cities-f-hasw').onchange = () => { CITIES_SHOW_ALL = false; renderCitiesTable(); };
      document.getElementById('cities-f-q').oninput = () => { CITIES_SHOW_ALL = false; renderCitiesTable(); };
      document.getElementById('cities-export-csv').onclick = exportFilteredCsv;
      document.getElementById('cities-show-more').onclick = () => { CITIES_SHOW_ALL = true; renderCitiesTable(); };
      document.getElementById('cities-tb').onclick = e => {
        const tr = e.target.closest('tr[data-cid]');
        if (!tr) return;
        const city = (CITY_CACHE[tr.dataset.cc] || []).find(x => x.id === tr.dataset.cid);
        if (city) openCityModal(city);
      };

      renderMetaTable();
    },
    render() {
      populateCitiesFilters();
      renderComparator();
      renderPsIlGroupComparison();
      renderCitiesTable();
    },
    renderComparator() {
      renderComparator();
      updateModalCompareBtn();
    }
  };
})();
