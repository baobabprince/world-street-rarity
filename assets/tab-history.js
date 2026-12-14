/* Tab 6: History & City Age — 6 Historical Eras, Timeline, Oldest vs Newest & Wikidata P571/P1249 */

(function () {
  let HIST_ERA_METRIC = 'rarity';      // 'rarity' | 'width' | 'length' | 'density' | 'cliche_gap'
  let HIST_SCATTER_Y = 'rarity';       // 'rarity' | 'width' | 'length' | 'density' | 'population'
  let HIST_COUNTRY_MODE = 'median_yr'; // 'median_yr' | 'spearman' | 'coverage'
  let HIST_SHOW_ALL = false;

  function renderHistKpis() {
    const el = document.getElementById('hist-kpi-cards');
    if (!el) return;
    const pool = activeCities();
    const dated = pool.filter(d => d.founded_year != null);
    const bce = dated.filter(d => d.founded_year < 0);
    const yrs = dated.map(d => d.founded_year);
    const oldest = dated.length ? dated.reduce((a, b) => a.founded_year < b.founded_year ? a : b) : null;
    const rhoR = dated.length >= 5 ? spearmanCorr(yrs, dated.map(meanOf), false) : null;
    const datedW = dated.filter(d => d.mean_width_m != null);
    const rhoW = datedW.length >= 5 ? spearmanCorr(datedW.map(d => d.founded_year), datedW.map(d => d.mean_width_m), false) : null;

    el.innerHTML = `
      <div class="card"><div class="num">${fmt(dated.length)} <span style="font-size:.9rem;color:var(--muted)">/ ${fmt(pool.length)}</span></div><div class="label">Cities with Founding Date (${pool.length ? (dated.length / pool.length * 100).toFixed(1) : 0}% cov)</div></div>
      <div class="card"><div class="num amber">${fmt(bce.length)}</div><div class="label">Ancient Cities Founded BCE</div></div>
      <div class="card"><div class="num cyan">${yrs.length ? esc(fmtYear(Math.round(median(yrs)))) : '—'}</div><div class="label">Median Founding / Record Year</div></div>
      <div class="card"><div class="num green" style="font-size:1.15rem">${oldest ? `${esc(oldest.name)} (${esc(fmtYear(oldest.founded_year, true))})` : '—'}</div><div class="label">Oldest City in Current Scope</div></div>
      <div class="card"><div class="num">${rhoR != null ? (rhoR >= 0 ? '+' : '') + rhoR.toFixed(3) : '—'}</div><div class="label">ρ(Founding Year, Rarity %)</div></div>
      <div class="card"><div class="num purple">${rhoW != null ? (rhoW >= 0 ? '+' : '') + rhoW.toFixed(3) : '—'}</div><div class="label">ρ(Founding Year, Road Width)</div></div>`;
  }

  function renderErasSection() {
    const pool = activeCities();
    const dated = pool.filter(d => d.founded_year != null);
    const eraStats = HISTORICAL_ERAS.map(era => {
      const sub = dated.filter(d => era.test(d.founded_year));
      const withW = sub.filter(d => d.mean_width_m != null);
      const lens = sub.map(d => d.median_street_m).filter(v => v > 0);
      const dens = sub.map(d => d.pop_density).filter(v => v > 0);
      const gaps = sub.map(d => d.cliche_gap).filter(v => v != null);
      return {
        ...era,
        n: sub.length,
        nFounded: sub.filter(d => d.founded_type === 'founded').length,
        nRecord: sub.filter(d => d.founded_type === 'earliest_record').length,
        rarity: sub.length ? avg(sub.map(meanOf)) : null,
        width: withW.length ? avg(withW.map(d => d.mean_width_m)) : null,
        length: lens.length ? median(lens) : null,
        density: dens.length ? median(dens) : null,
        cliche_gap: gaps.length ? median(gaps) : null
      };
    });

    const mCfg = {
      rarity: { label: `Mean Rarity % (${metricLabel()})`, get: e => e.rarity, unit: '%', color: '#3b82f6' },
      width: { label: 'Mean Road Width (m, MS ML)', get: e => e.width, unit: 'm', color: '#f59e0b' },
      length: { label: 'Median Street Length (m, Overture)', get: e => e.length, unit: 'm', color: '#10b981' },
      density: { label: 'Median Built-Up Density (/km²)', get: e => e.density, unit: '/km²', color: '#06b6d4' },
      cliche_gap: { label: 'Median Boulevard Cliché Gap (%)', get: e => e.cliche_gap, unit: '%', color: '#a855f7' }
    }[HIST_ERA_METRIC];

    destroyChart('histEras');
    CHARTS.histEras = new Chart(document.getElementById('cHistEras'), {
      type: 'bar',
      data: {
        labels: eraStats.map(e => `${e.short} (${fmt(e.n)})`),
        datasets: [{
          label: mCfg.label,
          data: eraStats.map(e => mCfg.get(e) ?? 0),
          backgroundColor: mCfg.color + 'cc',
          borderRadius: 5
        }]
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: ctx => { const v = mCfg.get(eraStats[ctx.dataIndex]); return v != null ? ` ${v.toFixed(1)}${mCfg.unit} (${fmt(eraStats[ctx.dataIndex].n)} cities)` : '—'; } } } },
        scales: {
          x: { ticks: { color: '#e8eef6', font: { size: 11 } }, grid: { color: '#243247' } },
          y: { beginAtZero: HIST_ERA_METRIC !== 'cliche_gap', ticks: { color: '#8fa1bc', callback: v => fmt(v) + (mCfg.unit === '/km²' ? '' : mCfg.unit) }, grid: { color: '#243247' } }
        }
      }
    });

    destroyChart('histEraCounts');
    CHARTS.histEraCounts = new Chart(document.getElementById('cHistEraCounts'), {
      type: 'bar',
      data: {
        labels: eraStats.map(e => e.short),
        datasets: [
          { label: 'Founded (Wikidata P571)', data: eraStats.map(e => e.nFounded), backgroundColor: 'rgba(59,130,246,.82)', borderRadius: 4 },
          { label: 'Earliest Written Record (P1249)', data: eraStats.map(e => e.nRecord), backgroundColor: 'rgba(16,185,129,.8)', borderRadius: 4 }
        ]
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: { legend: { labels: { color: '#e8eef6', boxWidth: 11 } } },
        scales: {
          x: { stacked: true, ticks: { color: '#e8eef6', font: { size: 11 } }, grid: { color: '#243247' } },
          y: { stacked: true, beginAtZero: true, ticks: { color: '#8fa1bc', callback: v => fmt(v) }, grid: { color: '#243247' } }
        }
      }
    });

    const tb = document.getElementById('hist-era-table-body');
    if (tb) {
      tb.innerHTML = eraStats.map(e => `<tr>
        <td><strong>${esc(e.label)}</strong></td>
        <td class="num-col">${fmt(e.n)}</td>
        <td class="num-col">${fmt(e.nFounded)} / ${fmt(e.nRecord)}</td>
        <td class="num-col"><strong>${e.rarity != null ? e.rarity.toFixed(1) + '%' : '—'}</strong></td>
        <td class="num-col">${e.width != null ? e.width.toFixed(2) + ' m' : '—'}</td>
        <td class="num-col">${e.length != null ? Math.round(e.length) + ' m' : '—'}</td>
        <td class="num-col">${e.density != null ? fmt(Math.round(e.density)) + '/km²' : '—'}</td>
        <td class="num-col ${e.cliche_gap > 0 ? 'pos' : 'neg'}">${e.cliche_gap != null ? (e.cliche_gap >= 0 ? '+' : '') + e.cliche_gap.toFixed(1) + '%' : '—'}</td>
      </tr>`).join('');
    }
  }

  function renderTimelineAndCountries(dynCountries) {
    const countriesToShow = ACTIVE_COUNTRY === 'ALL' ? nonBenchmarkCountries() : [COUNTRY_MAP[ACTIVE_COUNTRY]];
    const yCfg = {
      rarity: { label: `Mean Rarity % (${metricLabel()})`, get: d => meanOf(d), yLog: false, unit: '%', min: 0, max: 100 },
      width: { label: 'Microsoft ML Mean Road Width (m)', get: d => d.mean_width_m, yLog: false, unit: 'm' },
      length: { label: 'Overture Median Street Length (m)', get: d => d.median_street_m > 0 ? d.median_street_m : null, yLog: false, unit: 'm', min: 0 },
      density: { label: 'Built-Up Pop Density (/km², log)', get: d => d.pop_density > 0 ? d.pop_density : null, yLog: true, unit: '/km²' },
      population: { label: 'Population (log)', get: d => d.population > 0 ? d.population : null, yLog: true, unit: '' }
    }[HIST_SCATTER_Y];

    const allX = [], allY = [];
    const datasets = countriesToShow.filter(Boolean).map(c => ({
      label: c.name,
      data: filteredCitiesFor(c.code).filter(d => d.founded_year != null && yCfg.get(d) != null).map(d => {
        const yv = yCfg.get(d);
        allX.push(d.founded_year); allY.push(yv);
        return { x: d.founded_year, y: yv, city: d };
      }),
      backgroundColor: c.color + '95',
      pointRadius: 3.4,
      pointHoverRadius: 6.5
    })).filter(ds => ds.data.length > 0);

    const rho = spearmanCorr(allX, allY, false);
    document.getElementById('hist-scatter-sub').textContent =
      `Negative years = BCE (Wikidata P571/P1249)${rho != null ? ` · Spearman ρ = ${rho >= 0 ? '+' : ''}${rho.toFixed(3)} (n=${fmt(allX.length)})` : ''}`;

    destroyChart('histScatter');
    CHARTS.histScatter = new Chart(document.getElementById('cHistScatter'), {
      type: 'scatter',
      data: { datasets },
      options: {
        responsive: true, maintainAspectRatio: false,
        onClick: (_, els) => {
          if (els && els.length) {
            const pt = CHARTS.histScatter.data.datasets[els[0].datasetIndex].data[els[0].index];
            if (pt?.city) openCityModal(pt.city);
          }
        },
        plugins: {
          legend: { display: datasets.length <= 12, labels: { color: '#e8eef6', boxWidth: 10 } },
          tooltip: { callbacks: { label: ctx => { const d = ctx.raw.city; return `${d.name} (${d.country}): ${fmtYear(d.founded_year)}, val ${fmt(Math.round(yCfg.get(d) * 10) / 10)}${yCfg.unit}`; } } }
        },
        scales: {
          x: { title: { display: true, text: 'Founding / Earliest Record Year', color: '#8fa1bc' }, ticks: { color: '#8fa1bc', callback: v => fmtYear(v, true) }, grid: { color: '#243247' } },
          y: { type: yCfg.yLog ? 'logarithmic' : 'linear', min: yCfg.min, max: yCfg.max, title: { display: true, text: yCfg.label, color: '#8fa1bc' }, ticks: { color: '#8fa1bc' }, grid: { color: '#243247' } }
        }
      }
    });

    // Country Historical Profile
    const cCfg = {
      median_yr: {
        rows: [...dynCountries].filter(c => c.median_founded_year != null).sort((a, b) => a.median_founded_year - b.median_founded_year),
        val: c => c.median_founded_year,
        fmtTick: v => fmtYear(v, true),
        tip: c => ` Median year: ${fmtYear(c.median_founded_year)} (${c.founded_coverage_pct}% cov)`
      },
      spearman: {
        rows: [...dynCountries].filter(c => c.spearman_founded_rarity != null).sort((a, b) => a.spearman_founded_rarity - b.spearman_founded_rarity),
        val: c => c.spearman_founded_rarity,
        fmtTick: v => v.toFixed(2),
        tip: c => ` ρ(Founded, Rarity) = ${c.spearman_founded_rarity >= 0 ? '+' : ''}${c.spearman_founded_rarity.toFixed(3)}`
      },
      coverage: {
        rows: [...dynCountries].filter(c => (c.founded_coverage_pct || 0) > 0).sort((a, b) => b.founded_coverage_pct - a.founded_coverage_pct),
        val: c => c.founded_coverage_pct,
        fmtTick: v => v + '%',
        tip: c => ` ${c.founded_coverage_pct.toFixed(1)}% of cities dated (median ${fmtYear(c.median_founded_year, true)})`
      }
    }[HIST_COUNTRY_MODE];

    const cWrap = document.getElementById('cHistCountriesWrap');
    if (cWrap) cWrap.style.height = `${Math.max(420, cCfg.rows.length * 22)}px`;
    destroyChart('histCountries');
    CHARTS.histCountries = new Chart(document.getElementById('cHistCountries'), {
      type: 'bar',
      data: {
        labels: cCfg.rows.map(c => c.name),
        datasets: [{ data: cCfg.rows.map(cCfg.val), backgroundColor: cCfg.rows.map(c => c.color + 'cc'), borderRadius: 4 }]
      },
      options: {
        indexAxis: 'y', responsive: true, maintainAspectRatio: false,
        onClick: (_, els) => { if (els && els.length) selectGlobalCountry(cCfg.rows[els[0].index].code); },
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: ctx => cCfg.tip(cCfg.rows[ctx.dataIndex]) } } },
        scales: {
          x: { ticks: { color: '#8fa1bc', callback: cCfg.fmtTick }, grid: { color: '#243247' } },
          y: { ticks: { color: '#e8eef6', font: { size: 11 } }, grid: { display: false } }
        }
      }
    });
  }

  function renderOldestNewest() {
    const dated = activeCities().filter(d => d.founded_year != null);
    const oldest = [...dated].sort((a, b) => a.founded_year - b.founded_year).slice(0, 25);
    const newest = [...dated].sort((a, b) => b.founded_year - a.founded_year).slice(0, 25);

    const mkBar = (id, key, rows, colorFallback) => {
      destroyChart(key);
      CHARTS[key] = new Chart(document.getElementById(id), {
        type: 'bar',
        data: {
          labels: rows.map(d => ACTIVE_COUNTRY === 'ALL' ? `${d.name} (${d.country})` : d.name),
          datasets: [{ data: rows.map(d => d.founded_year), backgroundColor: rows.map(d => (COUNTRY_MAP[d.country]?.color || colorFallback) + 'cc'), borderRadius: 4 }]
        },
        options: {
          indexAxis: 'y', responsive: true, maintainAspectRatio: false,
          onClick: (_, els) => { if (els && els.length) openCityModal(rows[els[0].index]); },
          plugins: {
            legend: { display: false },
            tooltip: { callbacks: { label: ctx => { const d = rows[ctx.dataIndex]; return ` ${fmtYear(d.founded_year)} (${d.founded_type === 'earliest_record' ? 'earliest record' : 'founded'}) · rarity ${meanOf(d).toFixed(1)}%`; } } }
          },
          scales: {
            x: { ticks: { color: '#8fa1bc', callback: v => fmtYear(v, true) }, grid: { color: '#243247' } },
            y: { ticks: { color: '#e8eef6', font: { size: 11 } }, grid: { display: false } }
          }
        }
      });
    };

    mkBar('cHistOldest', 'histOldest', oldest, '#f59e0b');
    mkBar('cHistNewest', 'histNewest', newest, '#38bdf8');
  }

  function renderHistTable() {
    const eraId = document.getElementById('hist-f-era')?.value || 'all';
    const ftype = document.getElementById('hist-f-type')?.value || 'all';
    const q = foldQuery(document.getElementById('hist-f-q')?.value || '');

    let rows = activeCities().filter(d => d.founded_year != null);
    if (eraId !== 'all') {
      const era = HISTORICAL_ERAS.find(e => e.id === eraId);
      if (era) rows = rows.filter(d => era.test(d.founded_year));
    }
    if (ftype !== 'all') rows = rows.filter(d => d.founded_type === ftype);
    if (q) rows = rows.filter(d => foldQuery(d.name).includes(q) || foldQuery(d.local_name || '').includes(q) || foldQuery(d.region || '').includes(q));

    rows.sort((a, b) => a.founded_year - b.founded_year);
    const limit = HIST_SHOW_ALL ? rows.length : 250;
    const shown = rows.slice(0, limit);
    document.getElementById('hist-table-count').textContent = `Showing ${fmt(shown.length)} of ${fmt(rows.length)} dated cities · sorted oldest first`;

    document.getElementById('hist-tb').innerHTML = shown.map(d => {
      const era = eraOfYear(d.founded_year);
      return `<tr data-hcid="${esc(d.id)}" data-hcc="${esc(d.country)}">
        <td class="num-col"><strong>${esc(fmtYear(d.founded_year))}</strong></td>
        <td class="muted">${d.founded_type === 'earliest_record' ? 'Earliest Record' : 'Founded'}</td>
        <td class="muted">${era ? esc(era.short) : '—'}</td>
        <td><strong>${esc(d.name)}</strong></td>
        <td>${countryBadge(d.country)}</td>
        <td class="num-col">${meanOf(d).toFixed(1)}%</td>
        <td class="num-col">${d.median_street_m != null ? Math.round(d.median_street_m) + 'm' : '—'}</td>
        <td class="num-col">${d.mean_width_m != null ? d.mean_width_m.toFixed(2) + 'm' : '—'}</td>
        <td class="num-col">${d.pop_density != null ? fmt(Math.round(d.pop_density)) : '—'}</td>
        <td class="num-col">${fmt(d.streets)}</td>
        <td class="num-col">${fmt(d.population)}</td>
      </tr>`;
    }).join('');

    const btn = document.getElementById('hist-show-more');
    if (btn) {
      btn.style.display = rows.length > limit ? 'inline-block' : 'none';
      btn.textContent = `Show all ${fmt(rows.length)} dated cities`;
    }
  }

  TAB_RENDERERS.history = {
    mount() {
      const panel = document.getElementById('tab-history-panel');
      panel.innerHTML = `
        <div class="cards" id="hist-kpi-cards"></div>

        <section id="hist-sec-eras">
          <h2>
            <span>Urban Form Across 6 Historical Eras</span>
            <div class="seg-btns" id="hist-era-metric">
              <button type="button" data-hm="rarity" class="active">Mean Rarity %</button>
              <button type="button" data-hm="width">Mean Width (m)</button>
              <button type="button" data-hm="length">Med Length (m)</button>
              <button type="button" data-hm="density">Built Density</button>
              <button type="button" data-hm="cliche_gap">Boulevard Gap</button>
            </div>
          </h2>
          <div class="grid-2" style="margin-bottom:1rem">
            <div class="chart-wrap med" style="height:330px"><canvas id="cHistEras"></canvas></div>
            <div class="chart-wrap med" style="height:330px"><canvas id="cHistEraCounts"></canvas></div>
          </div>
          <div class="table-wrap" style="max-height:280px">
            <table>
              <thead><tr>
                <th>Historical Era</th>
                <th class="num-col">Cities</th>
                <th class="num-col">Founded / Record</th>
                <th class="num-col">Mean Rarity %</th>
                <th class="num-col">Mean Road Width</th>
                <th class="num-col">Med Street Len</th>
                <th class="num-col">Built Density</th>
                <th class="num-col">Boulevard Gap</th>
              </tr></thead>
              <tbody id="hist-era-table-body"></tbody>
            </table>
          </div>
        </section>

        <div class="grid-2" id="hist-sec-timeline">
          <section>
            <h2>
              <span>Historical Timeline Explorer</span>
              <div class="seg-btns" id="hist-scatter-y">
                <button type="button" data-hy="rarity" class="active">Rarity %</button>
                <button type="button" data-hy="width">Road Width</button>
                <button type="button" data-hy="length">Street Len</button>
                <button type="button" data-hy="density">Density</button>
                <button type="button" data-hy="population">Population</button>
              </div>
            </h2>
            <p class="muted" id="hist-scatter-sub"></p>
            <div class="chart-wrap med" style="height:430px"><canvas id="cHistScatter"></canvas></div>
          </section>

          <section>
            <h2>
              <span>Country Historical Age Profile</span>
              <div class="seg-btns" id="hist-country-mode">
                <button type="button" data-hcm="median_yr" class="active">Median Year</button>
                <button type="button" data-hcm="spearman">ρ(Age, Rarity)</button>
                <button type="button" data-hcm="coverage">Coverage %</button>
              </div>
            </h2>
            <p class="muted">Click any bar to focus that country.</p>
            <div style="max-height:430px;overflow-y:auto;padding-right:.25rem"><div class="chart-wrap med" id="cHistCountriesWrap" style="height:430px"><canvas id="cHistCountries"></canvas></div></div>
          </section>
        </div>

        <div class="grid-2" id="hist-sec-rank">
          <section>
            <h2>Oldest Cities (Antiquity &amp; Early Medieval)</h2>
            <p class="muted">Earliest recorded or founded municipalities in current scope. Click any bar for city details.</p>
            <div class="chart-wrap tall"><canvas id="cHistOldest"></canvas></div>
          </section>
          <section>
            <h2>Newest Cities (20th–21st Century)</h2>
            <p class="muted">Most recently founded municipalities &amp; planned towns in current scope.</p>
            <div class="chart-wrap tall"><canvas id="cHistNewest"></canvas></div>
          </section>
        </div>

        <section id="hist-sec-table">
          <h2>Historical Cities Table (Wikidata P571 &amp; P1249)</h2>
          <div class="filters">
            <select id="hist-f-era">
              <option value="all">All Historical Eras</option>
              ${HISTORICAL_ERAS.map(e => `<option value="${esc(e.id)}">${esc(e.label)}</option>`).join('')}
            </select>
            <select id="hist-f-type">
              <option value="all">All Record Types</option>
              <option value="founded">Founded (P571)</option>
              <option value="earliest_record">Earliest Written Record (P1249)</option>
            </select>
            <input id="hist-f-q" type="search" placeholder="Filter historical city or region…">
            <span class="table-count" id="hist-table-count"></span>
          </div>
          <div class="table-wrap">
            <table>
              <thead><tr>
                <th class="num-col">Year</th>
                <th>Record Type</th>
                <th>Era</th>
                <th>City</th>
                <th>Country</th>
                <th class="num-col">Rarity %</th>
                <th class="num-col">Med Len</th>
                <th class="num-col">Mean W</th>
                <th class="num-col">Pop/km²</th>
                <th class="num-col">Streets</th>
                <th class="num-col">Population</th>
              </tr></thead>
              <tbody id="hist-tb"></tbody>
            </table>
          </div>
          <div style="text-align:center;margin-top:.7rem">
            <button type="button" class="btn subtle" id="hist-show-more" style="display:none"></button>
          </div>
        </section>`;

      document.querySelectorAll('#hist-era-metric button').forEach(b => {
        b.onclick = () => {
          HIST_ERA_METRIC = b.dataset.hm;
          document.querySelectorAll('#hist-era-metric button').forEach(x => x.classList.toggle('active', x === b));
          renderErasSection();
        };
      });
      document.querySelectorAll('#hist-scatter-y button').forEach(b => {
        b.onclick = () => {
          HIST_SCATTER_Y = b.dataset.hy;
          document.querySelectorAll('#hist-scatter-y button').forEach(x => x.classList.toggle('active', x === b));
          renderTimelineAndCountries(activeCountrySummaries());
        };
      });
      document.querySelectorAll('#hist-country-mode button').forEach(b => {
        b.onclick = () => {
          HIST_COUNTRY_MODE = b.dataset.hcm;
          document.querySelectorAll('#hist-country-mode button').forEach(x => x.classList.toggle('active', x === b));
          renderTimelineAndCountries(activeCountrySummaries());
        };
      });
      document.getElementById('hist-f-era').onchange = () => { HIST_SHOW_ALL = false; renderHistTable(); };
      document.getElementById('hist-f-type').onchange = () => { HIST_SHOW_ALL = false; renderHistTable(); };
      document.getElementById('hist-f-q').oninput = () => { HIST_SHOW_ALL = false; renderHistTable(); };
      document.getElementById('hist-show-more').onclick = () => { HIST_SHOW_ALL = true; renderHistTable(); };
      document.getElementById('hist-tb').onclick = e => {
        const tr = e.target.closest('tr[data-hcid]');
        if (!tr) return;
        const city = (CITY_CACHE[tr.dataset.hcc] || []).find(x => x.id === tr.dataset.hcid);
        if (city) openCityModal(city);
      };
    },
    render() {
      const dyn = activeCountrySummaries();
      renderHistKpis();
      renderErasSection();
      renderTimelineAndCountries(dyn);
      renderOldestNewest();
      renderHistTable();
    }
  };
})();
