/* Tab 3: Street Names & Clichés — Street Search, National Icons, Boulevard Gap & Numbered Grids */

(function () {
  let NAMES_RANK_MODE = 'top';     // 'top' | 'bottom' | 'sum' | 'excl'
  let NAMES_BLVD_MODE = 'default'; // 'default' | 'pos_cities' | 'neg_cities'
  let NAMES_NUM_MODE = 'countries';// 'countries' | 'scatter'
  let NAMES_CROSS_MODE = 'wikidata'; // 'wikidata' | 'raw'
  let NAMES_THEME_SORT = 'flora';  // theme_id | 'classified'
  let NAMES_CONCEPT_FILTER = 'ALL'; // 'ALL' | theme_id
  let NAMES_GENDER_MODE = 'distinct'; // 'distinct' | 'weighted'
  let DEEP_SEARCH_LOADED = false;

  async function ensureThemesLoaded() {
    if (THEMES_DATA) return THEMES_DATA;
    try {
      const r = await fetch('data/themes.json?t=' + Date.now());
      if (r.ok) THEMES_DATA = await r.json();
    } catch (_) {
      THEMES_DATA = null;
    }
    return THEMES_DATA;
  }

  function renderNamesKpis(dynCountries) {
    const el = document.getElementById('names-kpi-cards');
    if (!el) return;
    const scopeCountries = ACTIVE_COUNTRY === 'ALL'
      ? dynCountries.filter(c => !c.is_benchmark)
      : dynCountries.filter(c => c.code === ACTIVE_COUNTRY);
    const pool = activeCities();
    const totalOcc = scopeCountries.reduce((s, c) => s + (c.total_city_streets || 0), 0);
    const totalUniq = scopeCountries.reduce((s, c) => s + (c.unique_norm_streets || 0), 0);
    const totalExcl = scopeCountries.reduce((s, c) => s + (c.pure_exclusive_streets || 0), 0);
    const totalShared = scopeCountries.reduce((s, c) => s + (c.searchable_shared_streets || 0), 0);
    const avgNum = pool.length ? avg(pool.map(d => d.numbered_pct || 0)) : 0;
    const crossN = (SUMMARY.cross_country_shared || []).length;
    const uniList = THEMES_DATA?.universal_concepts || [];
    const covStats = THEMES_DATA?.coverage_stats;
    const card6Num = uniList.length ? fmt(uniList.length) : fmt(crossN);
    const card6Lbl = uniList.length
      ? `Wikidata Universal Concepts (${uniList[0].label}: ${uniList[0].n_countries}c · ${covStats?.classified_pct || 0}% top linked)`
      : 'Pan-International Clichés (3+ countries)';

    el.innerHTML = `
      <div class="card"><div class="num">${fmt(totalOcc)}</div><div class="label">Total City-Street Occurrences</div></div>
      <div class="card"><div class="num cyan">${fmt(totalUniq)}</div><div class="label">Distinct Normalized Names</div></div>
      <div class="card"><div class="num green">${fmt(totalExcl)}</div><div class="label">Pure Exclusive Names (1 city)</div></div>
      <div class="card"><div class="num amber">${fmt(totalShared)}</div><div class="label">Shared Cliché Names (≥2 cities)</div></div>
      <div class="card"><div class="num purple">${avgNum.toFixed(2)}%</div><div class="label">Mean Numbered Streets Share</div></div>
      <div class="card"><div class="num">${card6Num}</div><div class="label">${card6Lbl}</div></div>`;
  }

  function renderSearchSuggestions() {
    const cc = document.getElementById('search-country')?.value || 'ALL_TOP';
    const el = document.getElementById('search-suggestions');
    if (!el) return;
    if (cc === 'ALL_TOP') {
      const uni = THEMES_DATA?.universal_concepts || [];
      if (uni.length) {
        const pickIds = ['church', 'school', 'meadow', 'railway_station', 'rose', 'peace', 'marie_curie', 'mozart'];
        const chosen = pickIds.map(id => uni.find(u => u.id === id)).filter(Boolean);
        const list = chosen.length >= 5 ? chosen : uni.slice(0, 8);
        el.innerHTML = `<span>Try universal Wikidata concepts:</span>` + list.map(u =>
          `<button type="button" class="chip btn-chip" data-try="${esc(u.label)}">${esc(u.label)} (${u.n_countries}c)</button>`
        ).join('');
      } else {
        const items = (SUMMARY.cross_country_shared || []).slice(0, 8);
        el.innerHTML = `<span>Try pan-international streets:</span>` + items.map(s =>
          `<button type="button" class="chip btn-chip" data-try="${esc(s.key)}">${esc(s.name)} (${s.countries_count}c)</button>`
        ).join('');
      }
    } else {
      const c = COUNTRY_MAP[cc];
      if (!c) return;
      el.innerHTML = `<span>Try in ${esc(c.name)}:</span>` + (c.top_shared || []).slice(0, 8).map(s =>
        `<button type="button" class="chip btn-chip" data-try="${esc(s.key)}">${esc(s.name)}</button>`
      ).join('');
    }
    el.querySelectorAll('[data-try]').forEach(btn => {
      btn.onclick = () => {
        document.getElementById('street-query').value = btn.dataset.try;
        executeStreetSearch();
      };
    });
  }

  async function executeStreetSearch() {
    const cc = document.getElementById('search-country')?.value || 'ALL_TOP';
    const rawQ = document.getElementById('street-query')?.value || '';
    const q = foldQuery(rawQ);
    const out = document.getElementById('search-results');
    if (!out) return [];
    if (!q || q.length < 2) {
      out.innerHTML = '<p class="muted">Type at least 2 characters to search shared street names across cities.</p>';
      return [];
    }

    if (cc === 'ALL_TOP') {
      const pool = [];
      const tMetaMap = Object.fromEntries((THEMES_DATA?.themes_meta || []).map(t => [t.id, t]));
      for (const u of (THEMES_DATA?.universal_concepts || [])) {
        const byEntries = Object.entries(u.by_country || {});
        const hitLabel = foldQuery(u.label).includes(q) || u.qid.toLowerCase() === q;
        const hitNative = byEntries.some(([_, v]) => foldQuery(v[0]).includes(q) || (v[1] && v[1].includes(q)));
        if (hitLabel || hitNative) {
          pool.push({ kind: 'concept', concept: u, byEntries, exact: foldQuery(u.label) === q });
        }
      }
      pool.sort((a, b) => (b.exact - a.exact) || (b.concept.n_countries - a.concept.n_countries));
      const rawPool = [];
      for (const x of (SUMMARY.cross_country_shared || [])) {
        const countries = Object.entries(x.by_country || {}).sort((a, b) => b[1] - a[1]);
        if (x.key.includes(q) || foldQuery(x.name).includes(q)) {
          rawPool.push({ kind: 'cross', name: x.name, key: x.key, total: x.total_cities, countries });
        }
      }
      for (const c of SUMMARY.countries) {
        for (const s of (c.top_shared || [])) {
          if (s.key.includes(q) || foldQuery(s.name).includes(q)) {
            rawPool.push({ kind: 'top', cc: c.code, cname: c.name, name: s.name, key: s.key, n: s.n_cities, pct: s.pct_cities });
          }
        }
      }
      const combined = [...pool, ...rawPool];
      if (!combined.length) {
        out.innerHTML = `<p class="muted">No universal concept or top street matching "<strong>${esc(rawQ)}</strong>". Pick a specific country above or click <strong>Deep Search All ${SUMMARY.total_countries} Countries</strong> to scan all ${fmt(nonBenchmarkCountries().reduce((s, c) => s + c.searchable_shared_streets, 0))} shared names.</p>`;
        return [];
      }
      out.innerHTML = combined.slice(0, 18).map(item => {
        if (item.kind === 'concept') {
          const u = item.concept;
          const tm = tMetaMap[u.theme] || { label: u.theme, color: '#3b82f6' };
          return `<div class="sr-card">
            <div class="sr-head">
              <div class="sr-name">${esc(u.label)}${u.gender === 'female' ? ' <span class="badge" style="background:rgba(244,63,94,.18);color:#fda4af">♀</span>' : ''}</div>
              <div style="display:flex;gap:.3rem;align-items:center;flex-wrap:wrap">
                <a class="badge blue" href="https://www.wikidata.org/wiki/${esc(u.qid)}" target="_blank" rel="noopener" title="Open Wikidata entity">${esc(u.qid)} ↗</a>
                <span class="badge green">${u.n_countries} countries</span>
              </div>
            </div>
            <div class="sr-meta">
              <span class="badge" style="background:${tm.color}25;color:${tm.color}">${esc(tm.label)}</span>
              · Unified in <strong>${fmt(u.total_cities)}</strong> cities across languages
            </div>
            <div>${item.byEntries.slice(0, 12).map(([cCode, v]) =>
              `<button type="button" class="chip btn-chip" data-jump-cc="${esc(cCode)}" data-jump-q="${esc(v[1])}" title="Inspect ${esc(v[0])} on Atlas">${esc(cCode)}: ${esc(v[0])} · ${fmt(v[2])}</button>`
            ).join('')}${item.byEntries.length > 12 ? `<span class="chip" style="background:rgba(148,163,184,.18);color:#cbd5e1">+${item.byEntries.length - 12} countries</span>` : ''}</div>
          </div>`;
        }
        if (item.kind === 'cross') {
          return `<div class="sr-card">
            <div class="sr-head"><div class="sr-name">${esc(item.name)}</div><span class="badge blue">${item.countries.length} countries (exact)</span></div>
            <div class="sr-meta">Exact cognate in <strong>${fmt(item.total)}</strong> cities internationally</div>
            <div>${item.countries.slice(0, 10).map(([cCode, cnt]) =>
              `<button type="button" class="chip btn-chip" data-jump-cc="${esc(cCode)}" data-jump-q="${esc(item.key)}">${esc(cCode)}: ${fmt(cnt)}</button>`
            ).join('')}</div>
          </div>`;
        }
        return `<div class="sr-card">
          <div class="sr-head">
            <div class="sr-name">${esc(item.name)}</div>
            <button type="button" class="btn sm" data-jump-cc="${esc(item.cc)}" data-jump-q="${esc(item.key)}">Inspect in ${esc(item.cc)}</button>
          </div>
          <div class="sr-meta">${countryBadge(item.cc)} · In <strong>${fmt(item.n)}</strong> cities (${item.pct}%)</div>
        </div>`;
      }).join('');
      out.querySelectorAll('[data-jump-cc]').forEach(b => {
        b.onclick = () => runStreetSearchAndHighlight(b.dataset.jumpCc, b.dataset.jumpQ, true);
      });
      return [];
    }

    out.innerHTML = '<p class="muted">Searching…</p>';
    try {
      const idx = await ensureSearchLoaded(cc);
      const totalCities = idx.cities_count;
      const logC = Math.log(Math.max(2, totalCities));
      const entries = Object.entries(idx.streets);
      const exact = [], prefix = [], contains = [];
      for (const [k, val] of entries) {
        const aliases = Array.isArray(val[3]) ? val[3] : [];
        const dispFold = foldQuery(val[0]);
        if (k === q || aliases.includes(q)) exact.push({ key: k, name: val[0], n: val[1], cityIdxs: val[2] });
        else if (k.startsWith(q) || aliases.some(a => a.startsWith(q))) prefix.push({ key: k, name: val[0], n: val[1], cityIdxs: val[2] });
        else if (k.includes(q) || aliases.some(a => a.includes(q)) || dispFold.includes(q)) contains.push({ key: k, name: val[0], n: val[1], cityIdxs: val[2] });
      }
      prefix.sort((a, b) => b.n - a.n);
      contains.sort((a, b) => b.n - a.n);
      const matches = [...exact, ...prefix, ...contains].slice(0, 12);

      if (!matches.length) {
        out.innerHTML = `<p class="muted">No shared street matching "<strong>${esc(rawQ)}</strong>" found in ${esc(COUNTRY_MAP[cc]?.name || cc)}.</p>`;
        return [];
      }

      out.innerHTML = matches.map((m, mi) => {
        const pct = (m.n / totalCities * 100).toFixed(1);
        const w = METRIC === 'idf' ? (1 - Math.log(m.n) / logC) : METRIC === 'log' ? (1 / Math.log2(1 + m.n)) : (1 / Math.sqrt(m.n));
        const shown = m.cityIdxs.slice(0, 10).map(i => idx.cities[i]);
        const extra = m.cityIdxs.length - shown.length;
        return `<div class="sr-card">
          <div class="sr-head">
            <div class="sr-name">${esc(m.name)}</div>
            <button type="button" class="btn sm" data-hl-idx="${mi}">Highlight on Atlas</button>
          </div>
          <div class="sr-meta">In <strong>${fmt(m.n)}</strong> of ${fmt(totalCities)} cities (${pct}%) · ${metricLabel()} weight <strong>${w.toFixed(3)}</strong></div>
          <div>
            ${shown.map(cn => `<button type="button" class="chip btn-chip" data-fly-city="${esc(cn)}" data-fly-cc="${esc(cc)}">${esc(cn)}</button>`).join('')}
            ${extra > 0 ? `<span class="chip" style="background:rgba(148,163,184,.18);color:#cbd5e1">+${fmt(extra)} more</span>` : ''}
          </div>
        </div>`;
      }).join('');

      out.querySelectorAll('[data-hl-idx]').forEach(btn => {
        btn.onclick = () => highlightStreetOnAtlas(cc, matches[Number(btn.dataset.hlIdx)]);
      });
      out.querySelectorAll('[data-fly-city]').forEach(btn => {
        btn.onclick = async () => {
          await ensureCountryLoaded(btn.dataset.flyCc);
          const city = (CITY_CACHE[btn.dataset.flyCc] || []).find(x => x.name === btn.dataset.flyCity);
          if (city) focusCityOnAtlas(city, true);
        };
      });
      return matches;
    } catch (e) {
      out.innerHTML = '<p class="error">Could not load search index for this country.</p>';
      return [];
    }
  }

  async function executeDeepGlobalSearch() {
    const rawQ = document.getElementById('street-query')?.value || '';
    const q = foldQuery(rawQ);
    const out = document.getElementById('search-results');
    const btn = document.getElementById('search-deep-btn');
    if (!q || q.length < 2) {
      out.innerHTML = `<p class="muted">Type at least 2 characters before running deep search across all ${SUMMARY.countries.length} countries.</p>`;
      return;
    }
    if (btn) { btn.disabled = true; btn.textContent = DEEP_SEARCH_LOADED ? 'Searching…' : `Loading ${SUMMARY.countries.length} indexes…`; }
    out.innerHTML = `<p class="muted">Loading search indexes across all ${SUMMARY.countries.length} countries…</p>`;
    try {
      await Promise.all(SUMMARY.countries.map(c => ensureSearchLoaded(c.code)));
      DEEP_SEARCH_LOADED = true;
      if (btn) { btn.disabled = false; btn.textContent = `Deep Search All ${SUMMARY.countries.length} Countries`; }
      const hits = [];
      for (const c of SUMMARY.countries) {
        const idx = SEARCH_CACHE[c.code];
        if (!idx) continue;
        for (const [k, val] of Object.entries(idx.streets)) {
          const aliases = Array.isArray(val[3]) ? val[3] : [];
          if (k === q || aliases.includes(q) || k.startsWith(q) || aliases.some(a => a.startsWith(q)) || foldQuery(val[0]).includes(q)) {
            hits.push({ cc: c.code, cname: c.name, key: k, name: val[0], n: val[1], total: idx.cities_count, pct: (val[1] / idx.cities_count * 100), exact: k === q || aliases.includes(q) });
          }
        }
      }
      hits.sort((a, b) => (b.exact - a.exact) || (b.n - a.n));
      if (!hits.length) {
        out.innerHTML = `<p class="muted">No shared street matching "<strong>${esc(rawQ)}</strong>" found across all ${SUMMARY.countries.length} countries.</p>`;
        return;
      }
      out.innerHTML = hits.slice(0, 18).map(h => `
        <div class="sr-card">
          <div class="sr-head">
            <div class="sr-name">${esc(h.name)}</div>
            <button type="button" class="btn sm" data-jump-cc="${esc(h.cc)}" data-jump-q="${esc(h.key)}">Highlight in ${esc(h.cc)}</button>
          </div>
          <div class="sr-meta">${countryBadge(h.cc)} · In <strong>${fmt(h.n)}</strong> of ${fmt(h.total)} cities (${h.pct.toFixed(1)}%)</div>
        </div>`).join('');
      out.querySelectorAll('[data-jump-cc]').forEach(b => {
        b.onclick = () => runStreetSearchAndHighlight(b.dataset.jumpCc, b.dataset.jumpQ, true);
      });
    } catch (e) {
      if (btn) { btn.disabled = false; btn.textContent = `Deep Search All ${SUMMARY.countries.length} Countries`; }
      out.innerHTML = '<p class="error">Failed loading one or more search indexes.</p>';
    }
  }

  window.runStreetSearchAndHighlight = async function (cc, queryText, highlightFirst = false) {
    switchTab('names', { updateHash: true, scrollTop: false });
    const sc = document.getElementById('search-country');
    if (sc) sc.value = cc;
    renderSearchSuggestions();
    const inp = document.getElementById('street-query');
    if (inp) inp.value = queryText;
    const matches = await executeStreetSearch();
    if (highlightFirst && matches && matches.length) await highlightStreetOnAtlas(cc, matches[0]);
  };

  window.searchUniversalConcept = async function (queryText) {
    switchTab('names', { updateHash: true, scrollTop: false });
    const sc = document.getElementById('search-country');
    if (sc) sc.value = 'ALL_TOP';
    renderSearchSuggestions();
    const inp = document.getElementById('street-query');
    if (inp) inp.value = queryText;
    await executeStreetSearch();
    document.getElementById('names-sec-search')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  function renderClichesCharts(dynCountries) {
    const titleEl = document.getElementById('names-top-title');
    const wrap = document.getElementById('cNamesTopSharedWrap');
    destroyChart('namesTopShared');

    if (ACTIVE_COUNTRY !== 'ALL') {
      const c = COUNTRY_MAP[ACTIVE_COUNTRY];
      const items = (c?.top_shared || []).slice(0, 15);
      if (titleEl) titleEl.textContent = `Top 15 Most Shared Streets — ${c?.name || ACTIVE_COUNTRY}`;
      if (wrap) wrap.style.height = '420px';
      CHARTS.namesTopShared = new Chart(document.getElementById('cNamesTopShared'), {
        type: 'bar',
        data: {
          labels: items.map(s => s.name),
          datasets: [{ label: '% of Cities', data: items.map(s => s.pct_cities), backgroundColor: (c?.color || '#3b82f6') + 'cc', borderRadius: 4 }]
        },
        options: {
          indexAxis: 'y', responsive: true, maintainAspectRatio: false,
          onClick: (_, els) => { if (els && els.length) runStreetSearchAndHighlight(ACTIVE_COUNTRY, items[els[0].index].key, true); },
          plugins: { legend: { display: false }, tooltip: { callbacks: { label: ctx => ` ${items[ctx.dataIndex].n_cities} cities (${items[ctx.dataIndex].pct_cities}%)` } } },
          scales: {
            x: { min: 0, max: 100, ticks: { color: '#8fa1bc', callback: v => v + '%' }, grid: { color: '#243247' } },
            y: { ticks: { color: '#e8eef6', font: { size: 11 } }, grid: { display: false } }
          }
        }
      });
    } else {
      const items = dynCountries.filter(c => c.top_shared && c.top_shared.length)
        .map(c => ({ cc: c.code, cname: c.name, color: c.color, ...c.top_shared[0] }))
        .sort((a, b) => b.pct_cities - a.pct_cities);
      if (titleEl) titleEl.textContent = '#1 Most Ubiquitous Street in Each Country (% of Cities)';
      if (wrap) wrap.style.height = `${Math.max(460, items.length * 22)}px`;
      CHARTS.namesTopShared = new Chart(document.getElementById('cNamesTopShared'), {
        type: 'bar',
        data: {
          labels: items.map(x => `${x.name} (${x.cc})`),
          datasets: [{ label: '% of Country Cities', data: items.map(x => x.pct_cities), backgroundColor: items.map(x => x.color + 'cc'), borderRadius: 4 }]
        },
        options: {
          indexAxis: 'y', responsive: true, maintainAspectRatio: false,
          onClick: (_, els) => { if (els && els.length) { const it = items[els[0].index]; runStreetSearchAndHighlight(it.cc, it.key, true); } },
          plugins: { legend: { display: false }, tooltip: { callbacks: { label: ctx => { const x = items[ctx.dataIndex]; return ` ${x.cname}: ${x.n_cities} cities (${x.pct_cities}%)`; } } } },
          scales: {
            x: { min: 0, max: 100, ticks: { color: '#8fa1bc', callback: v => v + '%' }, grid: { color: '#243247' } },
            y: { ticks: { color: '#e8eef6', font: { size: 11 } }, grid: { display: false } }
          }
        }
      });
    }

    const crossTitle = document.getElementById('names-cross-title');
    const crossSub = document.getElementById('names-cross-sub');
    const uni = THEMES_DATA?.universal_concepts || [];
    const useWiki = NAMES_CROSS_MODE === 'wikidata' && uni.length > 0;
    const tMetaMap = Object.fromEntries((THEMES_DATA?.themes_meta || []).map(t => [t.id, t]));

    destroyChart('namesCross');
    if (useWiki) {
      if (crossTitle) crossTitle.textContent = `Top Universal Street Concepts Across ${SUMMARY.countries.length} Countries (Wikidata)`;
      if (crossSub) crossSub.textContent = 'Unifies equivalent meanings & morphological stems across languages via Wikidata QIDs (click a bar to explore).';
      const items = uni.slice(0, 20);
      CHARTS.namesCross = new Chart(document.getElementById('cNamesCrossCountry'), {
        type: 'bar',
        data: {
          labels: items.map(u => `${u.label} (${u.qid})`),
          datasets: [{
            label: 'Countries Reaching Concept',
            data: items.map(u => u.n_countries),
            backgroundColor: items.map(u => (tMetaMap[u.theme]?.color || '#3b82f6') + 'd8'),
            borderRadius: 4
          }]
        },
        options: {
          indexAxis: 'y', responsive: true, maintainAspectRatio: false,
          onClick: (_, els) => { if (els && els.length) window.searchUniversalConcept(items[els[0].index].label); },
          plugins: {
            legend: { display: false },
            tooltip: {
              callbacks: {
                label: ctx => {
                  const u = items[ctx.dataIndex];
                  const ex = Object.entries(u.by_country || {}).slice(0, 6).map(([cc, v]) => `${cc}: ${v[0]}`).join(', ');
                  return [
                    ` ${u.n_countries} countries · ${fmt(u.total_cities)} cities · ${tMetaMap[u.theme]?.label || u.theme}`,
                    ` Examples: ${ex}`
                  ];
                }
              }
            }
          },
          scales: {
            x: { beginAtZero: true, max: SUMMARY.countries.length, ticks: { color: '#8fa1bc' }, grid: { color: '#243247' } },
            y: { ticks: { color: '#e8eef6', font: { size: 11 } }, grid: { display: false } }
          }
        }
      });
    } else {
      if (crossTitle) crossTitle.textContent = 'Pan-International Exact String Clichés (3+ Countries)';
      if (crossSub) crossSub.textContent = 'Raw normalized strings sharing identical Latin orthography (click a bar to inspect).';
      const cross = (SUMMARY.cross_country_shared || []).slice(0, 20);
      CHARTS.namesCross = new Chart(document.getElementById('cNamesCrossCountry'), {
        type: 'bar',
        data: {
          labels: cross.map(x => x.name),
          datasets: [{ label: 'Countries Count', data: cross.map(x => x.countries_count), backgroundColor: 'rgba(168,85,247,.82)', borderRadius: 4 }]
        },
        options: {
          indexAxis: 'y', responsive: true, maintainAspectRatio: false,
          onClick: (_, els) => {
            if (els && els.length) {
              const x = cross[els[0].index];
              document.getElementById('search-country').value = 'ALL_TOP';
              document.getElementById('street-query').value = x.key;
              executeStreetSearch();
              document.getElementById('names-sec-search')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
          },
          plugins: {
            legend: { display: false },
            tooltip: {
              callbacks: {
                label: ctx => {
                  const x = cross[ctx.dataIndex];
                  return ` ${x.countries_count} countries · ${fmt(x.total_cities)} cities (${Object.keys(x.by_country || {}).join(', ')})`;
                }
              }
            }
          },
          scales: {
            x: { beginAtZero: true, ticks: { color: '#8fa1bc' }, grid: { color: '#243247' } },
            y: { ticks: { color: '#e8eef6', font: { size: 11 } }, grid: { display: false } }
          }
        }
      });
    }
  }

  function renderUniversalConceptTable() {
    if (!THEMES_DATA) return;
    const tMeta = THEMES_DATA.themes_meta || [];
    const tMap = Object.fromEntries(tMeta.map(t => [t.id, t]));
    const pillsEl = document.getElementById('names-concept-pills');
    const tbody = document.getElementById('names-concept-body');
    if (!pillsEl || !tbody) return;

    const btnList = [{ id: 'ALL', label: 'All Themes', color: '#3b82f6' }, ...tMeta];
    pillsEl.innerHTML = btnList.map(t => {
      const on = NAMES_CONCEPT_FILTER === t.id;
      return `<button type="button" class="chip btn-chip" data-tfilter="${esc(t.id)}" style="background:${on ? t.color + '30' : 'rgba(148,163,184,0.1)'};color:${on ? t.color : '#94a3b8'};border:1px solid ${on ? t.color + '66' : 'var(--border)'}">${t.id === 'ALL' ? '' : '● '}${esc(t.label)}</button>`;
    }).join('');
    pillsEl.querySelectorAll('[data-tfilter]').forEach(b => {
      b.onclick = () => {
        NAMES_CONCEPT_FILTER = b.dataset.tfilter;
        renderUniversalConceptTable();
      };
    });

    const rows = (THEMES_DATA.universal_concepts || []).filter(u =>
      NAMES_CONCEPT_FILTER === 'ALL' || u.theme === NAMES_CONCEPT_FILTER
    );
    tbody.innerHTML = rows.slice(0, 80).map(u => {
      const tm = tMap[u.theme] || { label: u.theme, color: '#3b82f6' };
      const byArr = Object.entries(u.by_country || {});
      const exStr = byArr.slice(0, 4).map(([cc, v]) => `${cc}: ${v[0]}`).join(' · ');
      return `<tr data-concept-search="${esc(u.label)}" title="Click to search all ${u.n_countries} countries for ${esc(u.label)}">
        <td>
          <strong>${esc(u.label)}</strong>${u.gender === 'female' ? ' <span style="color:#fda4af">♀</span>' : ''}
          <a class="badge blue" style="margin-left:.3rem" href="https://www.wikidata.org/wiki/${esc(u.qid)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">${esc(u.qid)}</a>
        </td>
        <td><span class="badge" style="background:${tm.color}24;color:${tm.color}">${esc(tm.label.split(',')[0])}</span></td>
        <td class="num-col"><strong>${u.n_countries}</strong></td>
        <td class="num-col">${fmt(u.total_cities)}</td>
        <td class="muted" style="max-width:260px;overflow:hidden;text-overflow:ellipsis">${esc(exStr)}</td>
      </tr>`;
    }).join('') || '<tr><td colspan="5" class="muted">No concepts match this theme filter.</td></tr>';

    tbody.querySelectorAll('tr[data-concept-search]').forEach(tr => {
      tr.onclick = () => window.searchUniversalConcept(tr.dataset.conceptSearch);
    });
  }

  function renderUniversalThemesSection() {
    const sec = document.getElementById('names-sec-themes');
    if (!sec) return;
    if (!THEMES_DATA) {
      sec.style.display = 'none';
      return;
    }
    sec.style.display = '';

    const cov = THEMES_DATA.coverage_stats || {};
    const statsEl = document.getElementById('names-themes-stats');
    if (statsEl) {
      statsEl.textContent = `${cov.concepts_matched_2plus || 0} universal concepts · ${fmt(cov.top_streets_classified || 0)}/${fmt(cov.top_streets_evaluated || 0)} (${cov.classified_pct || 0}%) top streets classified via Wikidata · ${fmt(cov.distinct_people_linked || 0)} distinct humans`;
    }

    const tMeta = THEMES_DATA.themes_meta || [];
    const tMap = Object.fromEntries(tMeta.map(t => [t.id, t]));
    const profiles = THEMES_DATA.country_profiles || [];
    const gList = THEMES_DATA.gender_balance || [];

    // Populate sort select once
    const sortSel = document.getElementById('names-theme-sort');
    if (sortSel && !sortSel.options.length) {
      sortSel.innerHTML = tMeta.map(t => `<option value="${esc(t.id)}">Sort: ${esc(t.label)}</option>`).join('') +
        `<option value="classified">Sort: Classified %</option>`;
      sortSel.value = NAMES_THEME_SORT;
    }

    // Focused active country card
    const focusEl = document.getElementById('names-theme-focus');
    if (focusEl) {
      if (ACTIVE_COUNTRY !== 'ALL') {
        const cp = profiles.find(p => p.code === ACTIVE_COUNTRY);
        const gb = gList.find(g => g.code === ACTIVE_COUNTRY);
        if (cp) {
          const domTm = tMap[cp.dominant_theme] || { label: cp.dominant_theme, color: '#3b82f6' };
          const topShares = tMeta
            .filter(t => (cp.theme_shares[t.id] || 0) > 0)
            .sort((a, b) => (cp.theme_shares[b.id] || 0) - (cp.theme_shares[a.id] || 0));
          const gStr = gb && gb.n_humans > 0
            ? ` · <strong>Wikidata P21 Gender:</strong> ${gb.n_female}/${gb.n_humans} women (${gb.female_pct}% distinct, ${gb.weighted_female_pct}% city-weighted)`
            : '';
          const exButtons = topShares.slice(0, 5).map(t => {
            const rows = (cp.top_by_theme?.[t.id] || []).slice(0, 3);
            if (!rows.length) return '';
            return `<div style="margin-top:.32rem;font-size:.81rem"><span class="badge" style="background:${t.color}25;color:${t.color};margin-right:.35rem">${esc(t.label.split(',')[0])} (${cp.theme_shares[t.id]}%)</span>` +
              rows.map(r => `<button type="button" class="chip btn-chip" data-tf-cc="${esc(cp.code)}" data-tf-q="${esc(r[1])}">${esc(r[0])} (${r[2]})</button>`).join('') + `</div>`;
          }).join('');
          focusEl.style.display = 'block';
          focusEl.innerHTML = `
            <div><strong>${esc(cp.name)} Thematic DNA:</strong> Dominant theme is <span class="badge" style="background:${domTm.color}28;color:${domTm.color}">${esc(domTm.label)} (${cp.theme_shares[cp.dominant_theme]}%)</span> · ${cp.classified_count}/${cp.top_n_evaluated} top streets classified (${cp.classified_pct}%)${gStr}</div>
            ${exButtons}`;
          focusEl.querySelectorAll('[data-tf-cc]').forEach(b => {
            b.onclick = () => runStreetSearchAndHighlight(b.dataset.tfCc, b.dataset.tfQ, true);
          });
        } else {
          focusEl.style.display = 'none';
        }
      } else {
        focusEl.style.display = 'none';
      }
    }

    // Chart A: 44-Country Thematic DNA 100% stacked horizontal bar
    const sortedProfiles = [...profiles].sort((a, b) => {
      if (NAMES_THEME_SORT === 'classified') return (b.classified_pct || 0) - (a.classified_pct || 0);
      return (b.theme_shares?.[NAMES_THEME_SORT] || 0) - (a.theme_shares?.[NAMES_THEME_SORT] || 0);
    });
    const dnaWrap = document.getElementById('cNamesThemeDnaWrap');
    if (dnaWrap) dnaWrap.style.height = `${Math.max(520, sortedProfiles.length * 20)}px`;
    destroyChart('namesThemeDna');
    CHARTS.namesThemeDna = new Chart(document.getElementById('cNamesThemeDna'), {
      type: 'bar',
      data: {
        labels: sortedProfiles.map(p => `${p.name} (${p.code})`),
        datasets: tMeta.map(t => ({
          label: t.label.split(',')[0],
          data: sortedProfiles.map(p => p.theme_shares?.[t.id] || 0),
          backgroundColor: t.color + 'd8',
          borderWidth: 0
        }))
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        onClick: (_, els) => {
          if (els && els.length) selectGlobalCountry(sortedProfiles[els[0].index].code);
        },
        plugins: {
          legend: { labels: { color: '#e8eef6', boxWidth: 10, font: { size: 10.5 } } },
          tooltip: {
            callbacks: {
              label: ctx => {
                const p = sortedProfiles[ctx.dataIndex];
                const t = tMeta[ctx.datasetIndex];
                const ex = (p.top_by_theme?.[t.id] || []).slice(0, 2).map(r => r[0]).join(', ');
                return ` ${t.label}: ${ctx.raw}% (${p.theme_counts?.[t.id] || 0} top sts${ex ? ' — ' + ex : ''})`;
              }
            }
          }
        },
        scales: {
          x: { stacked: true, min: 0, max: 100, ticks: { color: '#8fa1bc', callback: v => v + '%' }, grid: { color: '#243247' } },
          y: { stacked: true, ticks: { color: '#e8eef6', font: { size: 10.5 } }, grid: { display: false } }
        }
      }
    });

    // Concept Explorer Table
    renderUniversalConceptTable();

    // Chart B: Automatic Wikidata P21 Gender Balance across countries
    const gMetric = NAMES_GENDER_MODE === 'weighted' ? 'weighted_female_pct' : 'female_pct';
    const gValid = gList
      .filter(g => g.n_humans >= 5 && g[gMetric] != null)
      .sort((a, b) => (b[gMetric] - a[gMetric]) || (b.n_female - a.n_female));
    const gWrap = document.getElementById('cNamesGenderWrap');
    if (gWrap) gWrap.style.height = `${Math.max(400, gValid.length * 21)}px`;
    destroyChart('namesGender');
    CHARTS.namesGender = new Chart(document.getElementById('cNamesGender'), {
      type: 'bar',
      data: {
        labels: gValid.map(g => `${g.name} (${g.n_female}/${g.n_humans})`),
        datasets: [{
          label: 'Female Share (%)',
          data: gValid.map(g => g[gMetric]),
          backgroundColor: gValid.map(g => g.code === ACTIVE_COUNTRY ? 'rgba(244,63,94,.95)' : (g[gMetric] >= 12 ? 'rgba(236,72,153,.82)' : 'rgba(59,130,246,.75)')),
          borderRadius: 4
        }]
      },
      options: {
        indexAxis: 'y', responsive: true, maintainAspectRatio: false,
        onClick: (_, els) => { if (els && els.length) selectGlobalCountry(gValid[els[0].index].code); },
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: ctx => {
                const g = gValid[ctx.dataIndex];
                const wEx = (g.top_women || []).slice(0, 3).map(w => `${w.label} (${w.n})`).join(', ');
                const mEx = (g.top_men || []).slice(0, 2).map(m => `${m.label} (${m.n})`).join(', ');
                const lines = [` ${g.n_female} women / ${g.n_humans} Wikidata humans (${g.female_pct}% distinct · ${g.weighted_female_pct}% city-wtd)`];
                if (wEx) lines.push(` Top women: ${wEx}`);
                if (mEx) lines.push(` Top men: ${mEx}`);
                return lines;
              }
            }
          }
        },
        scales: {
          x: { beginAtZero: true, max: Math.max(30, Math.ceil(Math.max(10, ...gValid.map(x => x[gMetric])) / 5) * 5), ticks: { color: '#8fa1bc', callback: v => v + '%' }, grid: { color: '#243247' } },
          y: { ticks: { color: '#e8eef6', font: { size: 10.5 } }, grid: { display: false } }
        }
      }
    });

    // Chart C: Global People Leaderboard (Stage 1 + Stage 2 merged by QID)
    const people = (THEMES_DATA.global_people || []).slice(0, 22);
    destroyChart('namesGlobalPeople');
    CHARTS.namesGlobalPeople = new Chart(document.getElementById('cNamesGlobalPeople'), {
      type: 'bar',
      data: {
        labels: people.map(p => `${p.gender === 'female' ? '♀ ' : ''}${p.label}`),
        datasets: [{
          label: 'Countries Commemorating',
          data: people.map(p => p.n_countries),
          backgroundColor: people.map(p => (tMap[p.theme]?.color || '#3b82f6') + 'd8'),
          borderRadius: 4
        }]
      },
      options: {
        indexAxis: 'y', responsive: true, maintainAspectRatio: false,
        onClick: (_, els) => {
          if (els && els.length) {
            const p = people[els[0].index];
            if (p.top_countries && p.top_countries.length) {
              runStreetSearchAndHighlight(p.top_countries[0][0], p.top_countries[0][2], true);
            }
          }
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: ctx => {
                const p = people[ctx.dataIndex];
                const topC = (p.top_countries || []).slice(0, 5).map(r => `${r[0]}:${r[3]}`).join(', ');
                return [
                  ` ${p.n_countries} countries · ${fmt(p.total_cities)} cities (${p.qid})`,
                  ` Theme: ${tMap[p.theme]?.label || p.theme}${p.gender ? ' · ' + p.gender : ''}`,
                  ` Leaders: ${topC}`
                ];
              }
            }
          }
        },
        scales: {
          x: { beginAtZero: true, ticks: { color: '#8fa1bc' }, grid: { color: '#243247' } },
          y: { ticks: { color: '#e8eef6', font: { size: 11 } }, grid: { display: false } }
        }
      }
    });
  }

  function renderRankingsAndBoulevard(dynCountries) {
    const pool = activeCities();
    const scope = ACTIVE_COUNTRY === 'ALL' ? 'All Countries' : (COUNTRY_MAP[ACTIVE_COUNTRY]?.name || ACTIVE_COUNTRY);
    let ranked, vals, xMax, tipFn, title, sub;

    if (NAMES_RANK_MODE === 'sum') {
      ranked = [...pool].sort((a, b) => sumOf(b) - sumOf(a)).slice(0, 25);
      vals = ranked.map(sumOf); xMax = undefined;
      title = `Highest Rarity Sum (${metricLabel()}) — Top 25 in ${scope}`;
      sub = 'Combines street count and originality — large historic capitals lead.';
      tipFn = d => ` Sum ${sumOf(d).toFixed(1)} · ${d.country} · ${fmt(d.streets)} sts`;
    } else if (NAMES_RANK_MODE === 'bottom') {
      ranked = [...pool].sort((a, b) => meanOf(a) - meanOf(b)).slice(0, 25);
      vals = ranked.map(meanOf); xMax = 100;
      title = `Most Generic Cities (${metricLabel()}) — Bottom 25 in ${scope}`;
      sub = 'Cities relying most heavily on nationwide recurring street names.';
      tipFn = d => ` ${meanOf(d).toFixed(1)}% · ${d.country} · ${fmt(d.pure_exclusive)}/${fmt(d.streets)} excl`;
    } else if (NAMES_RANK_MODE === 'excl') {
      ranked = [...pool].sort((a, b) => b.exclusive_pct - a.exclusive_pct).slice(0, 25);
      vals = ranked.map(d => d.exclusive_pct); xMax = 100;
      title = `Highest Pure Exclusive Share (%) — Top 25 in ${scope}`;
      sub = 'Share of street names appearing in no other city inside the same country.';
      tipFn = d => ` ${d.exclusive_pct.toFixed(1)}% excl (${fmt(d.pure_exclusive)}/${fmt(d.streets)})`;
    } else {
      ranked = [...pool].sort((a, b) => meanOf(b) - meanOf(a)).slice(0, 25);
      vals = ranked.map(meanOf); xMax = 100;
      title = `Most Unique Cities (${metricLabel()}) — Top 25 in ${scope}`;
      sub = 'Highest mean originality across all normalized street names.';
      tipFn = d => ` ${meanOf(d).toFixed(1)}% · ${d.country} · ${fmt(d.pure_exclusive)}/${fmt(d.streets)} excl`;
    }
    document.getElementById('names-rank-title').textContent = title;
    document.getElementById('names-rank-sub').textContent = sub;
    destroyChart('namesRank');
    CHARTS.namesRank = new Chart(document.getElementById('cNamesRank'), {
      type: 'bar',
      data: {
        labels: ranked.map(d => ACTIVE_COUNTRY === 'ALL' ? `${d.name} (${d.country})` : d.name),
        datasets: [{ data: vals, backgroundColor: ranked.map(d => (COUNTRY_MAP[d.country]?.color || '#3b82f6') + 'cc'), borderRadius: 4 }]
      },
      options: {
        indexAxis: 'y', responsive: true, maintainAspectRatio: false,
        onClick: (_, els) => { if (els && els.length) openCityModal(ranked[els[0].index]); },
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: ctx => tipFn(ranked[ctx.dataIndex]) } } },
        scales: {
          x: { min: 0, max: xMax, ticks: { color: '#8fa1bc' }, grid: { color: '#243247' } },
          y: { ticks: { color: '#e8eef6', font: { size: 11 } }, grid: { display: false } }
        }
      }
    });

    // Boulevard Gap / Length by Rarity Tier
    const bTitle = document.getElementById('names-blvd-title');
    const bIns = document.getElementById('names-blvd-insight');
    const bWrap = document.getElementById('cNamesBoulevardWrap');
    destroyChart('namesBlvd');

    if (NAMES_BLVD_MODE === 'pos_cities' || NAMES_BLVD_MODE === 'neg_cities') {
      const isPos = NAMES_BLVD_MODE === 'pos_cities';
      const rows = [...pool].filter(d => d.cliche_gap != null)
        .sort((a, b) => isPos ? (b.cliche_gap - a.cliche_gap) : (a.cliche_gap - b.cliche_gap))
        .slice(0, 25);
      bTitle.textContent = isPos ? `Positive Boulevard Gap (Long = Generic) — Top 25 in ${scope}` : `Negative Boulevard Gap (Long = Unique) — Top 25 in ${scope}`;
      bIns.innerHTML = isPos ? 'Cities where main avenues/boulevards carry heavily recycled national names (<code>count% − length% &gt; 0</code>).' : 'Cities where long outlying roads carry unique local names while short center lanes repeat.';
      if (bWrap) bWrap.style.height = '490px';
      CHARTS.namesBlvd = new Chart(document.getElementById('cNamesBoulevard'), {
        type: 'bar',
        data: {
          labels: rows.map(d => ACTIVE_COUNTRY === 'ALL' ? `${d.name} (${d.country})` : d.name),
          datasets: [{ data: rows.map(d => d.cliche_gap), backgroundColor: isPos ? 'rgba(16,185,129,.82)' : 'rgba(56,189,248,.82)', borderRadius: 4 }]
        },
        options: {
          indexAxis: 'y', responsive: true, maintainAspectRatio: false,
          onClick: (_, els) => { if (els && els.length) openCityModal(rows[els[0].index]); },
          plugins: { legend: { display: false }, tooltip: { callbacks: { label: ctx => { const d = rows[ctx.dataIndex]; return ` Gap ${d.cliche_gap >= 0 ? '+' : ''}${d.cliche_gap.toFixed(1)}% (Count ${d.rarity_mean_sqrt.toFixed(1)}% vs Len ${d.rarity_len_sqrt.toFixed(1)}%)`; } } } },
          scales: {
            x: { ticks: { color: '#8fa1bc', callback: v => (v > 0 ? '+' : '') + v + '%' }, grid: { color: '#243247' } },
            y: { ticks: { color: '#e8eef6', font: { size: 11 } }, grid: { display: false } }
          }
        }
      });
    } else if (ACTIVE_COUNTRY === 'ALL') {
      const list = [...dynCountries].sort((a, b) => (b.median_cliche_gap || 0) - (a.median_cliche_gap || 0));
      bTitle.textContent = 'Boulevard Cliché Gap by Country';
      bIns.innerHTML = '<strong>Positive (+):</strong> longer avenues are more generic. <strong>Negative (−):</strong> longer roads are more unique.';
      if (bWrap) bWrap.style.height = `${Math.max(460, list.length * 22)}px`;
      CHARTS.namesBlvd = new Chart(document.getElementById('cNamesBoulevard'), {
        type: 'bar',
        data: {
          labels: list.map(c => c.name),
          datasets: [{ data: list.map(c => c.median_cliche_gap || 0), backgroundColor: list.map(c => (c.median_cliche_gap || 0) >= 0 ? 'rgba(16,185,129,.82)' : 'rgba(56,189,248,.82)'), borderRadius: 4 }]
        },
        options: {
          indexAxis: 'y', responsive: true, maintainAspectRatio: false,
          onClick: (_, els) => { if (els && els.length) selectGlobalCountry(list[els[0].index].code); },
          plugins: { legend: { display: false }, tooltip: { callbacks: { label: ctx => { const c = list[ctx.dataIndex]; return ` Gap ${c.median_cliche_gap >= 0 ? '+' : ''}${c.median_cliche_gap}% (${c.pct_longer_more_generic}% cities >0)`; } } } },
          scales: {
            x: { ticks: { color: '#8fa1bc', callback: v => (v > 0 ? '+' : '') + v + '%' }, grid: { color: '#243247' } },
            y: { ticks: { color: '#e8eef6', font: { size: 11 } }, grid: { display: false } }
          }
        }
      });
    } else {
      const c = COUNTRY_MAP[ACTIVE_COUNTRY];
      const tiers = c?.length_by_tier || [];
      bTitle.textContent = `Street Length by Rarity Tier — ${c?.name || ACTIVE_COUNTRY}`;
      const gap = c?.median_cliche_gap || 0;
      bIns.innerHTML = `In <strong>${esc(c?.name)}</strong>, <strong>${c?.pct_longer_more_generic}%</strong> of cities have longer streets that are more generic (median Boulevard Gap: <strong>${gap >= 0 ? '+' : ''}${gap}%</strong>).`;
      if (bWrap) bWrap.style.height = '420px';
      CHARTS.namesBlvd = new Chart(document.getElementById('cNamesBoulevard'), {
        type: 'bar',
        data: {
          labels: tiers.map(t => t.tier),
          datasets: [
            { label: 'Mean Length (m)', data: tiers.map(t => t.mean_m), backgroundColor: 'rgba(59,130,246,.82)', borderRadius: 5 },
            { label: 'Median Length (m)', data: tiers.map(t => t.median_m), backgroundColor: 'rgba(16,185,129,.82)', borderRadius: 5 }
          ]
        },
        options: {
          responsive: true, maintainAspectRatio: false,
          plugins: { legend: { labels: { color: '#e8eef6', boxWidth: 11 } } },
          scales: {
            x: { ticks: { color: '#e8eef6', font: { size: 11 } }, grid: { color: '#243247' } },
            y: { ticks: { color: '#8fa1bc', callback: v => v + 'm' }, grid: { color: '#243247' } }
          }
        }
      });
    }
  }

  function renderNumberedGrids(dynCountries) {
    const pool = activeCities();
    const topNum = [...pool].filter(d => (d.numbered_pct || 0) > 0).sort((a, b) => b.numbered_pct - a.numbered_pct).slice(0, 25);
    destroyChart('namesNumCities');
    CHARTS.namesNumCities = new Chart(document.getElementById('cNamesNumberedCities'), {
      type: 'bar',
      data: {
        labels: topNum.map(d => ACTIVE_COUNTRY === 'ALL' ? `${d.name} (${d.country})` : d.name),
        datasets: [{ label: 'Numbered Streets %', data: topNum.map(d => d.numbered_pct), backgroundColor: topNum.map(d => (COUNTRY_MAP[d.country]?.color || '#6366f1') + 'cc'), borderRadius: 4 }]
      },
      options: {
        indexAxis: 'y', responsive: true, maintainAspectRatio: false,
        onClick: (_, els) => { if (els && els.length) openCityModal(topNum[els[0].index]); },
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: ctx => { const d = topNum[ctx.dataIndex]; return ` ${d.numbered_pct.toFixed(1)}% numbered · ${fmt(d.streets)} named streets · rarity ${meanOf(d).toFixed(1)}%`; } } } },
        scales: {
          x: { min: 0, ticks: { color: '#8fa1bc', callback: v => v + '%' }, grid: { color: '#243247' } },
          y: { ticks: { color: '#e8eef6', font: { size: 11 } }, grid: { display: false } }
        }
      }
    });

    destroyChart('namesNumCountries');
    if (NAMES_NUM_MODE === 'scatter') {
      const countriesToShow = ACTIVE_COUNTRY === 'ALL' ? SUMMARY.countries : [COUNTRY_MAP[ACTIVE_COUNTRY]];
      const datasets = countriesToShow.filter(Boolean).map(c => ({
        label: c.name,
        data: filteredCitiesFor(c.code).filter(d => (d.numbered_pct || 0) > 0).map(d => ({ x: d.numbered_pct, y: meanOf(d), city: d })),
        backgroundColor: c.color + '99',
        pointRadius: 3.5,
        pointHoverRadius: 6
      })).filter(ds => ds.data.length > 0);
      CHARTS.namesNumCountries = new Chart(document.getElementById('cNamesNumberedCountries'), {
        type: 'scatter',
        data: { datasets },
        options: {
          responsive: true, maintainAspectRatio: false,
          onClick: (_, els) => {
            if (els && els.length) {
              const pt = CHARTS.namesNumCountries.data.datasets[els[0].datasetIndex].data[els[0].index];
              if (pt?.city) openCityModal(pt.city);
            }
          },
          plugins: {
            legend: { display: datasets.length <= 12, labels: { color: '#e8eef6', boxWidth: 10 } },
            tooltip: { callbacks: { label: ctx => { const d = ctx.raw.city; return `${d.name} (${d.country}): ${d.numbered_pct.toFixed(1)}% numbered, rarity ${meanOf(d).toFixed(1)}%`; } } }
          },
          scales: {
            x: { min: 0, title: { display: true, text: 'Numbered Streets %', color: '#8fa1bc' }, ticks: { color: '#8fa1bc', callback: v => v + '%' }, grid: { color: '#243247' } },
            y: { min: 0, max: 100, title: { display: true, text: `Mean Rarity % (${metricLabel()})`, color: '#8fa1bc' }, ticks: { color: '#8fa1bc', callback: v => v + '%' }, grid: { color: '#243247' } }
          }
        }
      });
    } else {
      const cNum = [...dynCountries].filter(c => (c.mean_numbered_pct || 0) > 0).sort((a, b) => b.mean_numbered_pct - a.mean_numbered_pct).slice(0, 20);
      CHARTS.namesNumCountries = new Chart(document.getElementById('cNamesNumberedCountries'), {
        type: 'bar',
        data: {
          labels: cNum.map(c => c.name),
          datasets: [{ label: 'Mean Numbered Streets %', data: cNum.map(c => c.mean_numbered_pct), backgroundColor: cNum.map(c => c.color + 'cc'), borderRadius: 4 }]
        },
        options: {
          indexAxis: 'y', responsive: true, maintainAspectRatio: false,
          onClick: (_, els) => { if (els && els.length) selectGlobalCountry(cNum[els[0].index].code); },
          plugins: { legend: { display: false }, tooltip: { callbacks: { label: ctx => ` ${cNum[ctx.dataIndex].mean_numbered_pct.toFixed(2)}% numbered streets` } } },
          scales: {
            x: { beginAtZero: true, ticks: { color: '#8fa1bc', callback: v => v + '%' }, grid: { color: '#243247' } },
            y: { ticks: { color: '#e8eef6', font: { size: 11 } }, grid: { display: false } }
          }
        }
      });
    }
  }

  TAB_RENDERERS.names = {
    mount() {
      const panel = document.getElementById('tab-names-panel');
      panel.innerHTML = `
        <div class="cards" id="names-kpi-cards"></div>

        <section id="names-sec-search">
          <h2>
            <span>Street Name Query Explorer</span>
            <button type="button" class="btn subtle sm" id="search-deep-btn" title="Loads all country search indexes for exhaustive worldwide search">Deep Search All ${SUMMARY.countries.length} Countries</button>
          </h2>
          <div class="search-bar">
            <select id="search-country" aria-label="Country to search">
              <option value="ALL_TOP">All ${SUMMARY.countries.length} Countries (Top &amp; Cross-Border)</option>
              ${SUMMARY.countries.map(c => `<option value="${esc(c.code)}">${esc(c.name)}</option>`).join('')}
            </select>
            <input id="street-query" type="search" placeholder="Search any universal concept or street (e.g. Church, School, Peace, Marie Curie, Garibaldi, הרצל)…">
            <button type="button" class="btn" id="search-go">Search</button>
          </div>
          <div class="search-suggestions" id="search-suggestions"></div>
          <div class="search-results" id="search-results">
            <p class="muted">Pick a suggested concept above or type any concept/street name in English or native script to see which countries &amp; cities share it.</p>
          </div>
        </section>

        <div class="grid-2" id="names-sec-cliches">
          <section>
            <h2><span id="names-top-title">#1 Most Ubiquitous Street per Country</span></h2>
            <p class="muted">Share of cities containing each country's most repeated street name. Click any bar to highlight on the Atlas.</p>
            <div style="max-height:480px;overflow-y:auto;padding-right:.25rem"><div class="chart-wrap med" id="cNamesTopSharedWrap" style="height:460px"><canvas id="cNamesTopShared"></canvas></div></div>
          </section>

          <section>
            <h2>
              <span id="names-cross-title">Top Universal Street Concepts Across ${SUMMARY.total_countries} Countries (Wikidata)</span>
              <div class="seg-btns" id="names-cross-mode">
                <button type="button" data-ncm="wikidata" class="active">Wikidata Concepts</button>
                <button type="button" data-ncm="raw">Exact Cognates</button>
              </div>
            </h2>
            <p class="muted" id="names-cross-sub">Unifies equivalent meanings &amp; morphological stems across languages via Wikidata QIDs (click a bar to explore).</p>
            <div class="chart-wrap tall" style="height:460px"><canvas id="cNamesCrossCountry"></canvas></div>
          </section>
        </div>

        <section id="names-sec-themes">
          <h2>
            <span>Universal Themes, ${SUMMARY.total_countries}-Country Thematic DNA &amp; Wikidata Gender Balance</span>
            <span class="muted" id="names-themes-stats"></span>
          </h2>
          <div class="insight" id="names-theme-focus" style="display:none"></div>
          <div class="grid-2" style="margin-top:.75rem;margin-bottom:1.1rem">
            <section style="background:var(--surface2)">
              <h2 style="font-size:1.02rem">
                <span>${SUMMARY.total_countries}-Country Thematic DNA (Top-100 Classified Streets)</span>
                <select id="names-theme-sort" aria-label="Sort countries by theme" style="background:var(--bg);color:var(--text);border:1px solid var(--border);border-radius:7px;padding:.24rem .5rem;font-size:.78rem"></select>
              </h2>
              <p class="muted">100% stacked share of classified top recurring streets by macro-theme (occurrence-weighted). Click any bar to focus that country.</p>
              <div style="max-height:500px;overflow-y:auto;padding-right:.25rem"><div class="chart-wrap" id="cNamesThemeDnaWrap" style="height:880px"><canvas id="cNamesThemeDna"></canvas></div></div>
            </section>

            <section style="background:var(--surface2)">
              <h2 style="font-size:1.02rem"><span>Universal Concept Lexicon (Wikidata QIDs)</span></h2>
              <p class="muted">Filter by macro-theme and click any row to inspect native realizations across all matching countries.</p>
              <div id="names-concept-pills" style="display:flex;flex-wrap:wrap;gap:.3rem;margin:.45rem 0 .65rem"></div>
              <div class="table-wrap" style="max-height:430px">
                <table>
                  <thead><tr><th>Concept &amp; Wikidata QID</th><th>Theme</th><th class="num-col">Countries</th><th class="num-col">Cities</th><th>Sample Native Names</th></tr></thead>
                  <tbody id="names-concept-body"></tbody>
                </table>
              </div>
            </section>
          </div>

          <div class="grid-2" style="margin-bottom:0">
            <section style="background:var(--surface2)">
              <h2 style="font-size:1.02rem">
                <span>Wikidata Gender Balance (<code>P21</code>) in Top National Streets</span>
                <div class="seg-btns" id="names-gender-mode">
                  <button type="button" data-ngm="distinct" class="active">Distinct People %</button>
                  <button type="button" data-ngm="weighted">City-Weighted %</button>
                </div>
              </h2>
              <p class="muted">Share of women (<code>P21=female</code>) among Wikidata-verified humans in each country's top 100 recurring streets (countries with ≥5 linked people).</p>
              <div style="max-height:460px;overflow-y:auto;padding-right:.25rem"><div class="chart-wrap" id="cNamesGenderWrap" style="height:560px"><canvas id="cNamesGender"></canvas></div></div>
            </section>

            <section style="background:var(--surface2)">
              <h2 style="font-size:1.02rem"><span>Most Globally Commemorated People (${SUMMARY.total_countries} Countries)</span></h2>
              <p class="muted">International historical, scientific, cultural &amp; political icons linked to the highest number of countries (♀ marks women).</p>
              <div class="chart-wrap" style="height:460px"><canvas id="cNamesGlobalPeople"></canvas></div>
            </section>
          </div>
        </section>

        <div class="grid-2" id="names-sec-rankings">
          <section>
            <h2>
              <span id="names-rank-title">Most Unique Cities</span>
              <div class="seg-btns" id="names-rank-toggle">
                <button type="button" data-nr="top" class="active">Most Unique</button>
                <button type="button" data-nr="bottom">Most Generic</button>
                <button type="button" data-nr="sum">Rarity Sum</button>
                <button type="button" data-nr="excl">Exclusive %</button>
              </div>
            </h2>
            <p class="muted" id="names-rank-sub"></p>
            <div class="chart-wrap tall"><canvas id="cNamesRank"></canvas></div>
          </section>

          <section>
            <h2>
              <span id="names-blvd-title">Boulevard Cliché Gap by Country</span>
              <div class="seg-btns" id="names-blvd-toggle">
                <button type="button" data-nb="default" class="active">Overview / Tiers</button>
                <button type="button" data-nb="pos_cities">+ Generic Boulevards</button>
                <button type="button" data-nb="neg_cities">− Unique Long Roads</button>
              </div>
            </h2>
            <div class="insight" id="names-blvd-insight"></div>
            <div style="max-height:460px;overflow-y:auto;padding-right:.25rem"><div class="chart-wrap med" id="cNamesBoulevardWrap" style="height:440px"><canvas id="cNamesBoulevard"></canvas></div></div>
          </section>
        </div>

        <section id="names-sec-numbered">
          <h2>
            <span>Numbered Street Grids Deep-Dive (Manhattan, Brasília, Urban Grids)</span>
            <div class="seg-btns" id="names-num-mode">
              <button type="button" data-nm="countries" class="active">By Country</button>
              <button type="button" data-nm="scatter">Numbered % × Rarity</button>
            </div>
          </h2>
          <p class="muted">Tracks purely numbered streets (<code>5th Avenue</code>, <code>West 42nd Street</code>, <code>SQSW 105</code>, <code>1-я линия</code>) separately before computing lexical rarity.</p>
          <div class="grid-2">
            <div class="chart-wrap tall"><canvas id="cNamesNumberedCities"></canvas></div>
            <div class="chart-wrap tall"><canvas id="cNamesNumberedCountries"></canvas></div>
          </div>
        </section>`;

      document.getElementById('search-country').onchange = () => { renderSearchSuggestions(); executeStreetSearch(); };
      document.getElementById('search-go').onclick = executeStreetSearch;
      document.getElementById('search-deep-btn').onclick = executeDeepGlobalSearch;
      let timer = null;
      document.getElementById('street-query').oninput = () => {
        clearTimeout(timer);
        timer = setTimeout(executeStreetSearch, 180);
      };

      document.querySelectorAll('#names-cross-mode button').forEach(b => {
        b.onclick = () => {
          NAMES_CROSS_MODE = b.dataset.ncm;
          document.querySelectorAll('#names-cross-mode button').forEach(x => x.classList.toggle('active', x === b));
          renderClichesCharts(activeCountrySummaries());
        };
      });
      const themeSortEl = document.getElementById('names-theme-sort');
      if (themeSortEl) {
        themeSortEl.onchange = () => {
          NAMES_THEME_SORT = themeSortEl.value;
          renderUniversalThemesSection();
        };
      }
      document.querySelectorAll('#names-gender-mode button').forEach(b => {
        b.onclick = () => {
          NAMES_GENDER_MODE = b.dataset.ngm;
          document.querySelectorAll('#names-gender-mode button').forEach(x => x.classList.toggle('active', x === b));
          renderUniversalThemesSection();
        };
      });
      document.querySelectorAll('#names-rank-toggle button').forEach(b => {
        b.onclick = () => {
          NAMES_RANK_MODE = b.dataset.nr;
          document.querySelectorAll('#names-rank-toggle button').forEach(x => x.classList.toggle('active', x === b));
          renderRankingsAndBoulevard(activeCountrySummaries());
        };
      });
      document.querySelectorAll('#names-blvd-toggle button').forEach(b => {
        b.onclick = () => {
          NAMES_BLVD_MODE = b.dataset.nb;
          document.querySelectorAll('#names-blvd-toggle button').forEach(x => x.classList.toggle('active', x === b));
          renderRankingsAndBoulevard(activeCountrySummaries());
        };
      });
      document.querySelectorAll('#names-num-mode button').forEach(b => {
        b.onclick = () => {
          NAMES_NUM_MODE = b.dataset.nm;
          document.querySelectorAll('#names-num-mode button').forEach(x => x.classList.toggle('active', x === b));
          renderNumberedGrids(activeCountrySummaries());
        };
      });
    },
    async render() {
      await ensureThemesLoaded();
      const dyn = activeCountrySummaries();
      const sc = document.getElementById('search-country');
      if (sc && ACTIVE_COUNTRY !== 'ALL') sc.value = ACTIVE_COUNTRY;
      else if (sc && ACTIVE_COUNTRY === 'ALL') sc.value = 'ALL_TOP';
      renderNamesKpis(dyn);
      renderSearchSuggestions();
      renderClichesCharts(dyn);
      renderUniversalThemesSection();
      renderRankingsAndBoulevard(dyn);
      renderNumberedGrids(dyn);
      if (document.getElementById('street-query')?.value.trim().length >= 2) executeStreetSearch();
    }
  };
})();
