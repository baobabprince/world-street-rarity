/* Tab 3: Street Names & Clichés — Street Search, National Icons, Boulevard Gap & Numbered Grids */

(function () {
  let NAMES_RANK_MODE = 'top';     // 'top' | 'bottom' | 'sum' | 'excl'
  let NAMES_BLVD_MODE = 'default'; // 'default' | 'pos_cities' | 'neg_cities'
  let NAMES_NUM_MODE = 'countries';// 'countries' | 'scatter'
  let DEEP_SEARCH_LOADED = false;

  function renderNamesKpis(dynCountries) {
    const el = document.getElementById('names-kpi-cards');
    if (!el) return;
    const pool = activeCities();
    const totalOcc = dynCountries.reduce((s, c) => s + (c.total_city_streets || 0), 0);
    const totalUniq = dynCountries.reduce((s, c) => s + (c.unique_norm_streets || 0), 0);
    const totalExcl = dynCountries.reduce((s, c) => s + (c.pure_exclusive_streets || 0), 0);
    const totalShared = dynCountries.reduce((s, c) => s + (c.searchable_shared_streets || 0), 0);
    const avgNum = pool.length ? avg(pool.map(d => d.numbered_pct || 0)) : 0;
    const crossN = (SUMMARY.cross_country_shared || []).length;

    el.innerHTML = `
      <div class="card"><div class="num">${fmt(totalOcc)}</div><div class="label">Total City-Street Occurrences</div></div>
      <div class="card"><div class="num cyan">${fmt(totalUniq)}</div><div class="label">Distinct Normalized Names</div></div>
      <div class="card"><div class="num green">${fmt(totalExcl)}</div><div class="label">Pure Exclusive Names (1 city)</div></div>
      <div class="card"><div class="num amber">${fmt(totalShared)}</div><div class="label">Shared Cliché Names (≥2 cities)</div></div>
      <div class="card"><div class="num purple">${avgNum.toFixed(2)}%</div><div class="label">Mean Numbered Streets Share</div></div>
      <div class="card"><div class="num">${fmt(crossN)}</div><div class="label">Pan-International Clichés (3+ countries)</div></div>`;
  }

  function renderSearchSuggestions() {
    const cc = document.getElementById('search-country')?.value || 'ALL_TOP';
    const el = document.getElementById('search-suggestions');
    if (!el) return;
    if (cc === 'ALL_TOP') {
      const items = (SUMMARY.cross_country_shared || []).slice(0, 8);
      el.innerHTML = `<span>Try pan-international streets:</span>` + items.map(s =>
        `<button type="button" class="chip btn-chip" data-try="${esc(s.key)}">${esc(s.name)} (${s.countries_count}c)</button>`
      ).join('');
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
      for (const x of (SUMMARY.cross_country_shared || [])) {
        const countries = Object.entries(x.by_country || {}).sort((a, b) => b[1] - a[1]);
        if (x.key.includes(q) || foldQuery(x.name).includes(q)) {
          pool.push({ kind: 'cross', name: x.name, key: x.key, total: x.total_cities, countries });
        }
      }
      for (const c of SUMMARY.countries) {
        for (const s of (c.top_shared || [])) {
          if (s.key.includes(q) || foldQuery(s.name).includes(q)) {
            pool.push({ kind: 'top', cc: c.code, cname: c.name, name: s.name, key: s.key, n: s.n_cities, pct: s.pct_cities });
          }
        }
      }
      if (!pool.length) {
        out.innerHTML = `<p class="muted">No top/cross-border street matching "<strong>${esc(rawQ)}</strong>". Pick a specific country above or click <strong>Deep Search All 44 Countries</strong> to scan all ${fmt(SUMMARY.countries.reduce((s, c) => s + c.searchable_shared_streets, 0))} shared names.</p>`;
        return [];
      }
      out.innerHTML = pool.slice(0, 16).map(item => {
        if (item.kind === 'cross') {
          return `<div class="sr-card">
            <div class="sr-head"><div class="sr-name">${esc(item.name)}</div><span class="badge green">${item.countries.length} countries</span></div>
            <div class="sr-meta">Found in <strong>${fmt(item.total)}</strong> cities internationally</div>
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
      out.innerHTML = '<p class="muted">Type at least 2 characters before running deep search across all 44 countries.</p>';
      return;
    }
    if (btn) { btn.disabled = true; btn.textContent = DEEP_SEARCH_LOADED ? 'Searching…' : 'Loading 44 indexes…'; }
    out.innerHTML = '<p class="muted">Loading search indexes across all 44 countries…</p>';
    try {
      await Promise.all(SUMMARY.countries.map(c => ensureSearchLoaded(c.code)));
      DEEP_SEARCH_LOADED = true;
      if (btn) { btn.disabled = false; btn.textContent = 'Deep Search All 44 Countries'; }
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
        out.innerHTML = `<p class="muted">No shared street matching "<strong>${esc(rawQ)}</strong>" found across all 44 countries.</p>`;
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
      if (btn) { btn.disabled = false; btn.textContent = 'Deep Search All 44 Countries'; }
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

    const cross = (SUMMARY.cross_country_shared || []).slice(0, 20);
    destroyChart('namesCross');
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
            <button type="button" class="btn subtle sm" id="search-deep-btn" title="Loads all 44 country search indexes (~28 MB) for exhaustive worldwide search">Deep Search All 44 Countries</button>
          </h2>
          <div class="search-bar">
            <select id="search-country" aria-label="Country to search">
              <option value="ALL_TOP">All 44 Countries (Top &amp; Cross-Border)</option>
              ${SUMMARY.countries.map(c => `<option value="${esc(c.code)}">${esc(c.name)}</option>`).join('')}
            </select>
            <input id="street-query" type="search" placeholder="Search street name (e.g. Garibaldi, Goethe, Broadway, Main, Roma, Herzl)…">
            <button type="button" class="btn" id="search-go">Search</button>
          </div>
          <div class="search-suggestions" id="search-suggestions"></div>
          <div class="search-results" id="search-results">
            <p class="muted">Pick a suggested street above or type any street name to see which cities share it and highlight them on the Atlas.</p>
          </div>
        </section>

        <div class="grid-2" id="names-sec-cliches">
          <section>
            <h2><span id="names-top-title">#1 Most Ubiquitous Street per Country</span></h2>
            <p class="muted">Share of cities containing each country's most repeated street name. Click any bar to highlight on the Atlas.</p>
            <div style="max-height:480px;overflow-y:auto;padding-right:.25rem"><div class="chart-wrap med" id="cNamesTopSharedWrap" style="height:460px"><canvas id="cNamesTopShared"></canvas></div></div>
          </section>

          <section>
            <h2>Pan-International Shared Streets (3+ Countries)</h2>
            <p class="muted">Normalized names recurring across multiple European &amp; benchmark countries (click a bar to inspect).</p>
            <div class="chart-wrap tall" style="height:460px"><canvas id="cNamesCrossCountry"></canvas></div>
          </section>
        </div>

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
    render() {
      const dyn = activeCountrySummaries();
      const sc = document.getElementById('search-country');
      if (sc && ACTIVE_COUNTRY !== 'ALL') sc.value = ACTIVE_COUNTRY;
      else if (sc && ACTIVE_COUNTRY === 'ALL') sc.value = 'ALL_TOP';
      renderNamesKpis(dyn);
      renderSearchSuggestions();
      renderClichesCharts(dyn);
      renderRankingsAndBoulevard(dyn);
      renderNumberedGrids(dyn);
      if (document.getElementById('street-query')?.value.trim().length >= 2) executeStreetSearch();
    }
  };
})();
