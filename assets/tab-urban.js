/* Tab 5: Urban Form & Scaling — Active Built-Up Grid, Municipal vs Built Density & All 5 Scaling Laws */

(function () {
  let URB_SCALE_MODE = 'area_streets';          // 'area_streets' | 'km_built' | 'area_pop' | 'pop_streets' | 'muni_streets' | 'area_rarity'
  let URB_EXP_MODE = 'streets_vs_built_area';   // 'streets_vs_built_area' | 'street_km_vs_built_area' | 'pop_vs_built_area' | 'streets_vs_pop' | 'streets_vs_muni_area'
  let URB_DENS_MODE = 'pop_density';            // 'pop_density' | 'street_km_per_km2' | 'built_share_pct'
  let URB_RATIO_MODE = 'pop_per_street_hi';     // 'pop_per_street_hi' | 'pop_per_street_lo' | 'pop_per_street_km'

  function renderUrbKpis() {
    const el = document.getElementById('urb-kpi-cards');
    if (!el) return;
    const pool = activeCities();
    const built = pool.map(d => d.built_area_km2).filter(v => v > 0);
    const bshr = pool.map(d => d.built_share_pct).filter(v => v != null);
    const bden = pool.map(d => d.pop_density).filter(v => v > 0);
    const mden = pool.map(d => d.muni_pop_density).filter(v => v > 0);
    const skm2 = pool.map(d => d.street_km_per_km2).filter(v => v > 0);
    const pps = pool.map(d => d.pop_per_street).filter(v => v > 0);
    const ppk = pool.map(d => d.pop_per_street_km).filter(v => v > 0);

    el.innerHTML = `
      <div class="card"><div class="num">${built.length ? median(built).toFixed(1) + ' km²' : '—'}</div><div class="label">Median Active Built-Up Area (250m grid)</div></div>
      <div class="card"><div class="num cyan">${bshr.length ? median(bshr).toFixed(1) + '%' : '—'}</div><div class="label">Median Built-Up Share of Muni Borders</div></div>
      <div class="card"><div class="num green">${bden.length ? fmt(Math.round(median(bden))) + '/km²' : '—'}</div><div class="label">Median Built-Up Pop Density</div></div>
      <div class="card"><div class="num amber">${mden.length ? fmt(Math.round(median(mden))) + '/km²' : '—'}</div><div class="label">Median Raw Municipal Density</div></div>
      <div class="card"><div class="num purple">${skm2.length ? median(skm2).toFixed(2) + ' km/km²' : '—'}</div><div class="label">Median Street Network Density</div></div>
      <div class="card"><div class="num">${pps.length ? Math.round(median(pps)) : '—'} <span style="font-size:.9rem;color:var(--muted)">(${ppk.length ? Math.round(median(ppk)) + '/km' : '—'})</span></div><div class="label">Median Residents / Street (and / km)</div></div>`;
  }

  function renderFootprintCharts(dynCountries) {
    // Left: Built-Up Share % by country (or top 20 cities when single country)
    destroyChart('urbBuiltShare');
    const wrap = document.getElementById('cUrbBuiltShareWrap');
    if (ACTIVE_COUNTRY === 'ALL') {
      const sorted = [...dynCountries].filter(c => c.median_built_share_pct != null).sort((a, b) => b.median_built_share_pct - a.median_built_share_pct);
      if (wrap) wrap.style.height = `${Math.max(400, sorted.length * 21)}px`;
      CHARTS.urbBuiltShare = new Chart(document.getElementById('cUrbBuiltShare'), {
        type: 'bar',
        data: {
          labels: sorted.map(c => c.name),
          datasets: [{ label: 'Built-Up Share of Municipal Area (%)', data: sorted.map(c => c.median_built_share_pct), backgroundColor: sorted.map(c => c.color + 'cc'), borderRadius: 4 }]
        },
        options: {
          indexAxis: 'y', responsive: true, maintainAspectRatio: false,
          onClick: (_, els) => { if (els && els.length) selectGlobalCountry(sorted[els[0].index].code); },
          plugins: { legend: { display: false }, tooltip: { callbacks: { label: ctx => { const c = sorted[ctx.dataIndex]; return ` ${c.median_built_share_pct.toFixed(1)}% built (${c.median_built_area_km2} of ${c.median_muni_area_km2} km²)`; } } } },
          scales: {
            x: { min: 0, max: 100, ticks: { color: '#8fa1bc', callback: v => v + '%' }, grid: { color: '#243247' } },
            y: { ticks: { color: '#e8eef6', font: { size: 11 } }, grid: { display: false } }
          }
        }
      });
    } else {
      const cities = activeCities().filter(d => d.built_share_pct != null).sort((a, b) => (b.population || 0) - (a.population || 0)).slice(0, 20).sort((a, b) => b.built_share_pct - a.built_share_pct);
      if (wrap) wrap.style.height = '400px';
      CHARTS.urbBuiltShare = new Chart(document.getElementById('cUrbBuiltShare'), {
        type: 'bar',
        data: {
          labels: cities.map(d => d.name),
          datasets: [{ label: 'Built-Up Share %', data: cities.map(d => d.built_share_pct), backgroundColor: 'rgba(6,182,212,.8)', borderRadius: 4 }]
        },
        options: {
          indexAxis: 'y', responsive: true, maintainAspectRatio: false,
          onClick: (_, els) => { if (els && els.length) openCityModal(cities[els[0].index]); },
          plugins: { legend: { display: false }, tooltip: { callbacks: { label: ctx => { const d = cities[ctx.dataIndex]; return ` ${d.built_share_pct.toFixed(1)}% (${d.built_area_km2} / ${d.muni_area_km2} km²)`; } } } },
          scales: {
            x: { min: 0, max: 100, ticks: { color: '#8fa1bc', callback: v => v + '%' }, grid: { color: '#243247' } },
            y: { ticks: { color: '#e8eef6', font: { size: 11 } }, grid: { display: false } }
          }
        }
      });
    }

    // Right: Built-Up vs Municipal Pop Density
    destroyChart('urbDensCompare');
    const items = (ACTIVE_COUNTRY === 'ALL'
      ? [...dynCountries].filter(c => c.median_pop_density > 0).sort((a, b) => b.median_pop_density - a.median_pop_density).slice(0, 18)
          .map(c => ({ label: c.name, built: c.median_pop_density, muni: c.median_muni_pop_density || 0, code: c.code, city: null }))
      : activeCities().filter(d => d.pop_density > 0).sort((a, b) => (b.population || 0) - (a.population || 0)).slice(0, 18)
          .map(d => ({ label: d.name, built: d.pop_density, muni: d.muni_pop_density || 0, code: d.country, city: d })));
    CHARTS.urbDensCompare = new Chart(document.getElementById('cUrbDensityCompare'), {
      type: 'bar',
      data: {
        labels: items.map(x => x.label),
        datasets: [
          { label: 'Active Built-Up Density (/km²)', data: items.map(x => x.built), backgroundColor: 'rgba(16,185,129,.82)', borderRadius: 4 },
          { label: 'Municipal Border Density (/km²)', data: items.map(x => x.muni), backgroundColor: 'rgba(148,163,184,.45)', borderRadius: 4 }
        ]
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        onClick: (_, els) => {
          if (els && els.length) {
            const x = items[els[0].index];
            if (x.city) openCityModal(x.city);
            else selectGlobalCountry(x.code);
          }
        },
        plugins: { legend: { labels: { color: '#e8eef6', boxWidth: 11 } } },
        scales: {
          x: { ticks: { color: '#e8eef6', font: { size: 11 } }, grid: { color: '#243247' } },
          y: { beginAtZero: true, ticks: { color: '#8fa1bc', callback: v => fmt(v) }, grid: { color: '#243247' } }
        }
      }
    });
  }

  function renderScalingSection(dynCountries) {
    const countriesToShow = ACTIVE_COUNTRY === 'ALL' ? nonBenchmarkCountries() : [COUNTRY_MAP[ACTIVE_COUNTRY]];
    const modeCfg = {
      area_streets: { xKey: 'built_area_km2', yKey: 'streets', xLabel: 'Active Built-Up Area (km², log)', yLabel: 'Normalized Streets (log)', xLog: true, yLog: true, desc: 'streets ~ BuiltArea^α (vs ideal 2D square-root grid α = 0.50)' },
      km_built: { xKey: 'built_area_km2', yKey: 'total_street_km', xLabel: 'Active Built-Up Area (km², log)', yLabel: 'Total Urban Street Length (km, log)', xLog: true, yLog: true, desc: 'street_km ~ BuiltArea^κ (close to 1.0 confirms uniform urban road density)' },
      area_pop: { xKey: 'built_area_km2', yKey: 'population', xLabel: 'Active Built-Up Area (km², log)', yLabel: 'Population (log)', xLog: true, yLog: true, desc: 'population ~ BuiltArea^γ' },
      pop_streets: { xKey: 'population', yKey: 'streets', xLabel: 'Population (log)', yLabel: 'Normalized Streets (log)', xLog: true, yLog: true, desc: 'streets ~ Population^β (sublinear infrastructure scaling)' },
      muni_streets: { xKey: 'muni_area_km2', yKey: 'streets', xLabel: 'Raw Municipal Border Area (km², log)', yLabel: 'Normalized Streets (log)', xLog: true, yLog: true, desc: 'Raw municipal borders add noise from farmland/desert compared to the 250m grid.' },
      area_rarity: { xKey: 'built_area_km2', yKey: meanKey(), xLabel: 'Active Built-Up Area (km², log)', yLabel: `Mean Rarity % (${metricLabel()})`, xLog: true, yLog: false, desc: 'How active built-up urban footprint correlates with street-name uniqueness.' }
    }[URB_SCALE_MODE];

    const allX = [], allY = [];
    const datasets = countriesToShow.filter(Boolean).map(c => ({
      label: c.name,
      data: filteredCitiesFor(c.code).filter(d => {
        const xv = d[modeCfg.xKey], yv = d[modeCfg.yKey];
        const ok = xv != null && yv != null && (modeCfg.xLog ? xv > 0 : isFinite(xv)) && (modeCfg.yLog ? yv > 0 : isFinite(yv));
        if (ok) { allX.push(xv); allY.push(yv); }
        return ok;
      }).map(d => ({ x: d[modeCfg.xKey], y: d[modeCfg.yKey], city: d })),
      backgroundColor: c.color + '90',
      pointRadius: 3.3,
      pointHoverRadius: 6.5
    })).filter(ds => ds.data.length > 0);

    let fitInfo = '';
    if (modeCfg.xLog && modeCfg.yLog) {
      const fit = powerLawFit(allX, allY);
      if (fit) {
        fitInfo = ` · OLS fit: exponent = ${fit.exponent.toFixed(3)}, r = ${fit.r.toFixed(3)} (n=${fmt(allX.length)})`;
        const minX = Math.min(...allX), maxX = Math.max(...allX);
        if (minX > 0 && maxX > minX) {
          const y1 = Math.pow(10, fit.intercept + fit.exponent * Math.log10(minX));
          const y2 = Math.pow(10, fit.intercept + fit.exponent * Math.log10(maxX));
          datasets.push({
            type: 'line',
            label: `OLS Fit (exp=${fit.exponent.toFixed(2)})`,
            data: [{ x: minX, y: y1 }, { x: maxX, y: y2 }],
            borderColor: '#f8fafc',
            borderDash: [6, 4],
            borderWidth: 2,
            pointRadius: 0,
            fill: false
          });
        }
      }
    } else {
      const rho = spearmanCorr(allX, allY);
      if (rho != null) fitInfo = ` · Spearman ρ = ${rho >= 0 ? '+' : ''}${rho.toFixed(3)} (n=${fmt(allX.length)})`;
    }

    document.getElementById('urb-scale-sub').textContent = modeCfg.desc + fitInfo;
    destroyChart('urbScale');
    CHARTS.urbScale = new Chart(document.getElementById('cUrbScale'), {
      type: 'scatter',
      data: { datasets },
      options: {
        responsive: true, maintainAspectRatio: false,
        onClick: (_, els) => {
          if (els && els.length) {
            const pt = CHARTS.urbScale.data.datasets[els[0].datasetIndex].data[els[0].index];
            if (pt?.city) openCityModal(pt.city);
          }
        },
        plugins: {
          legend: { display: datasets.length <= 15, labels: { color: '#e8eef6', boxWidth: 10 } },
          tooltip: {
            callbacks: {
              label: ctx => {
                const d = ctx.raw.city;
                if (!d) return ctx.dataset.label;
                return `${d.name} (${d.country}): built ${d.built_area_km2} km², pop ${fmt(d.population)}, ${fmt(d.streets)} sts, ${fmt(d.total_street_km)} km`;
              }
            }
          }
        },
        scales: {
          x: { type: modeCfg.xLog ? 'logarithmic' : 'linear', title: { display: true, text: modeCfg.xLabel, color: '#8fa1bc' }, ticks: { color: '#8fa1bc' }, grid: { color: '#243247' } },
          y: { type: modeCfg.yLog ? 'logarithmic' : 'linear', min: modeCfg.yLog ? undefined : 0, max: modeCfg.yLog ? undefined : 100, title: { display: true, text: modeCfg.yLabel, color: '#8fa1bc' }, ticks: { color: '#8fa1bc' }, grid: { color: '#243247' } }
        }
      }
    });

    // Cross-country Scaling Exponents Bar Chart
    const expRows = [...dynCountries]
      .filter(c => c.scaling && c.scaling[URB_EXP_MODE])
      .sort((a, b) => b.scaling[URB_EXP_MODE].exponent - a.scaling[URB_EXP_MODE].exponent);
    const eWrap = document.getElementById('cUrbExponentsWrap');
    if (eWrap) eWrap.style.height = `${Math.max(420, expRows.length * 22)}px`;
    destroyChart('urbExponents');
    CHARTS.urbExponents = new Chart(document.getElementById('cUrbExponents'), {
      type: 'bar',
      data: {
        labels: expRows.map(c => c.name),
        datasets: [{
          label: 'Power-Law Exponent',
          data: expRows.map(c => c.scaling[URB_EXP_MODE].exponent),
          backgroundColor: expRows.map(c => c.color + 'cc'),
          borderRadius: 4
        }]
      },
      options: {
        indexAxis: 'y', responsive: true, maintainAspectRatio: false,
        onClick: (_, els) => { if (els && els.length) selectGlobalCountry(expRows[els[0].index].code); },
        plugins: {
          legend: { display: false },
          tooltip: { callbacks: { label: ctx => { const s = expRows[ctx.dataIndex].scaling[URB_EXP_MODE]; return ` Exponent ${s.exponent.toFixed(3)} (r = ${s.r.toFixed(3)})`; } } }
        },
        scales: {
          x: { beginAtZero: true, ticks: { color: '#8fa1bc' }, grid: { color: '#243247' } },
          y: { ticks: { color: '#e8eef6', font: { size: 11 } }, grid: { display: false } }
        }
      }
    });

    // Full Country Scaling Table
    const tb = document.getElementById('urb-scaling-table-body');
    if (tb) {
      tb.innerHTML = dynCountries.map(c => {
        const s = c.scaling || {};
        const fmtExp = k => s[k] ? `<strong>${s[k].exponent.toFixed(2)}</strong> <span class="muted">(${s[k].r.toFixed(2)})</span>` : '—';
        const rho = c.spearman_built_area_rarity;
        return `<tr data-urb-cc="${esc(c.code)}" style="${ACTIVE_COUNTRY === c.code ? 'background:rgba(59,130,246,.14)' : ''}">
          <td>${countryBadge(c.code)}</td>
          <td class="num-col">${c.median_built_area_km2 ?? '—'} <span class="muted">/ ${c.median_muni_area_km2 ?? '—'}</span></td>
          <td class="num-col">${c.median_built_share_pct != null ? c.median_built_share_pct.toFixed(1) + '%' : '—'}</td>
          <td class="num-col">${c.median_pop_density != null ? fmt(Math.round(c.median_pop_density)) : '—'}</td>
          <td class="num-col">${c.median_muni_pop_density != null ? fmt(Math.round(c.median_muni_pop_density)) : '—'}</td>
          <td class="num-col">${c.median_street_km_per_km2 != null ? c.median_street_km_per_km2.toFixed(2) : '—'}</td>
          <td class="num-col">${c.median_pop_per_street != null ? Math.round(c.median_pop_per_street) : '—'}</td>
          <td class="num-col">${c.median_pop_per_street_km != null ? Math.round(c.median_pop_per_street_km) : '—'}</td>
          <td class="num-col">${fmtExp('streets_vs_built_area')}</td>
          <td class="num-col">${fmtExp('street_km_vs_built_area')}</td>
          <td class="num-col">${fmtExp('pop_vs_built_area')}</td>
          <td class="num-col">${fmtExp('streets_vs_pop')}</td>
          <td class="num-col">${fmtExp('streets_vs_muni_area')}</td>
          <td class="num-col ${rho > 0 ? 'pos' : ''}">${rho != null ? (rho >= 0 ? '+' : '') + rho.toFixed(2) : '—'}</td>
        </tr>`;
      }).join('');
      tb.querySelectorAll('tr[data-urb-cc]').forEach(tr => {
        tr.onclick = () => selectGlobalCountry(tr.dataset.urbCc);
      });
    }
  }

  function renderUrbanRankings() {
    const pool = activeCities();
    const scope = ACTIVE_COUNTRY === 'ALL' ? 'All Countries' : (COUNTRY_MAP[ACTIVE_COUNTRY]?.name || ACTIVE_COUNTRY);

    const dCfg = {
      pop_density: {
        rows: [...pool].filter(d => d.pop_density > 0).sort((a, b) => b.pop_density - a.pop_density).slice(0, 25),
        val: d => d.pop_density, unit: '/km²',
        title: `Highest Built-Up Pop Density — Top 25 in ${scope}`
      },
      street_km_per_km2: {
        rows: [...pool].filter(d => d.street_km_per_km2 > 0).sort((a, b) => b.street_km_per_km2 - a.street_km_per_km2).slice(0, 25),
        val: d => d.street_km_per_km2, unit: ' km/km²',
        title: `Densest Street Networks — Top 25 in ${scope}`
      },
      built_share_pct: {
        rows: [...pool].filter(d => d.built_share_pct != null).sort((a, b) => b.built_share_pct - a.built_share_pct || (b.population || 0) - (a.population || 0)).slice(0, 25),
        val: d => d.built_share_pct, unit: '%',
        title: `Most Compact Urban Footprints (Built Share %) — Top 25 in ${scope}`
      }
    }[URB_DENS_MODE];

    document.getElementById('urb-rd-title').textContent = dCfg.title;
    destroyChart('urbRankDens');
    CHARTS.urbRankDens = new Chart(document.getElementById('cUrbRankDens'), {
      type: 'bar',
      data: {
        labels: dCfg.rows.map(d => ACTIVE_COUNTRY === 'ALL' ? `${d.name} (${d.country})` : d.name),
        datasets: [{ data: dCfg.rows.map(dCfg.val), backgroundColor: dCfg.rows.map(d => (COUNTRY_MAP[d.country]?.color || '#10b981') + 'cc'), borderRadius: 4 }]
      },
      options: {
        indexAxis: 'y', responsive: true, maintainAspectRatio: false,
        onClick: (_, els) => { if (els && els.length) openCityModal(dCfg.rows[els[0].index]); },
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: ctx => ` ${fmt(Math.round(dCfg.val(dCfg.rows[ctx.dataIndex]) * 10) / 10)}${dCfg.unit}` } } },
        scales: {
          x: { beginAtZero: true, ticks: { color: '#8fa1bc', callback: v => fmt(v) }, grid: { color: '#243247' } },
          y: { ticks: { color: '#e8eef6', font: { size: 11 } }, grid: { display: false } }
        }
      }
    });

    const rCfg = {
      pop_per_street_hi: {
        rows: [...pool].filter(d => d.pop_per_street > 0).sort((a, b) => b.pop_per_street - a.pop_per_street).slice(0, 25),
        val: d => d.pop_per_street, unit: ' pop/st',
        title: `Most Residents per Street — Top 25 in ${scope}`
      },
      pop_per_street_lo: {
        rows: [...pool].filter(d => d.pop_per_street > 0).sort((a, b) => a.pop_per_street - b.pop_per_street).slice(0, 25),
        val: d => d.pop_per_street, unit: ' pop/st',
        title: `Fewest Residents per Street — Bottom 25 in ${scope}`
      },
      pop_per_street_km: {
        rows: [...pool].filter(d => d.pop_per_street_km > 0).sort((a, b) => b.pop_per_street_km - a.pop_per_street_km).slice(0, 25),
        val: d => d.pop_per_street_km, unit: ' pop/km',
        title: `Most Residents per Street km — Top 25 in ${scope}`
      }
    }[URB_RATIO_MODE];

    document.getElementById('urb-rr-title').textContent = rCfg.title;
    destroyChart('urbRankRatio');
    CHARTS.urbRankRatio = new Chart(document.getElementById('cUrbRankRatio'), {
      type: 'bar',
      data: {
        labels: rCfg.rows.map(d => ACTIVE_COUNTRY === 'ALL' ? `${d.name} (${d.country})` : d.name),
        datasets: [{ data: rCfg.rows.map(rCfg.val), backgroundColor: rCfg.rows.map(d => (COUNTRY_MAP[d.country]?.color || '#3b82f6') + 'cc'), borderRadius: 4 }]
      },
      options: {
        indexAxis: 'y', responsive: true, maintainAspectRatio: false,
        onClick: (_, els) => { if (els && els.length) openCityModal(rCfg.rows[els[0].index]); },
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: ctx => ` ${fmt(Math.round(rCfg.val(rCfg.rows[ctx.dataIndex])))}${rCfg.unit}` } } },
        scales: {
          x: { beginAtZero: true, ticks: { color: '#8fa1bc', callback: v => fmt(v) }, grid: { color: '#243247' } },
          y: { ticks: { color: '#e8eef6', font: { size: 11 } }, grid: { display: false } }
        }
      }
    });
  }

  TAB_RENDERERS.urban = {
    mount() {
      const panel = document.getElementById('tab-urban-panel');
      panel.innerHTML = `
        <div class="cards" id="urb-kpi-cards"></div>

        <div class="grid-2" id="urb-sec-footprint">
          <section>
            <h2>Active Built-Up Share of Municipal Area (%)</h2>
            <p class="muted">250m grid cells with ≥2 named streets or ≥300m road, separating true built footprints from rural municipal boundaries.</p>
            <div style="max-height:420px;overflow-y:auto;padding-right:.25rem"><div class="chart-wrap med" id="cUrbBuiltShareWrap" style="height:400px"><canvas id="cUrbBuiltShare"></canvas></div></div>
          </section>

          <section>
            <h2>Built-Up vs. Municipal Pop Density (/km²)</h2>
            <p class="muted">True built-up population density vs. raw municipal-border density (top 18 by built density).</p>
            <div class="chart-wrap med" style="height:400px"><canvas id="cUrbDensityCompare"></canvas></div>
          </section>
        </div>

        <section id="urb-sec-scaling">
          <h2>Empirical Urban Power-Law Scaling Laws</h2>
          <div class="grid-2">
            <section style="background:var(--surface2)">
              <h2 style="font-size:1.02rem">
                <span>Scaling Scatter + OLS Fit</span>
                <div class="seg-btns" id="urb-scale-toggle">
                  <button type="button" data-us="area_streets" class="active">Built × Streets</button>
                  <button type="button" data-us="km_built">Built × St km</button>
                  <button type="button" data-us="area_pop">Built × Pop</button>
                  <button type="button" data-us="pop_streets">Pop × Streets</button>
                  <button type="button" data-us="muni_streets">Muni × Streets</button>
                  <button type="button" data-us="area_rarity">Built × Rarity</button>
                </div>
              </h2>
              <p class="muted" id="urb-scale-sub"></p>
              <div class="chart-wrap med" style="height:430px"><canvas id="cUrbScale"></canvas></div>
            </section>

            <section style="background:var(--surface2)">
              <h2 style="font-size:1.02rem">
                <span>Scaling Exponents by Country</span>
                <div class="seg-btns" id="urb-exp-toggle">
                  <button type="button" data-ue="streets_vs_built_area" class="active">St ~ B^α</button>
                  <button type="button" data-ue="street_km_vs_built_area">km ~ B^κ</button>
                  <button type="button" data-ue="pop_vs_built_area">Pop ~ B^γ</button>
                  <button type="button" data-ue="streets_vs_pop">St ~ P^β</button>
                  <button type="button" data-ue="streets_vs_muni_area">St ~ Muni</button>
                </div>
              </h2>
              <p class="muted">Click any bar to isolate that country.</p>
              <div style="max-height:430px;overflow-y:auto;padding-right:.25rem"><div class="chart-wrap med" id="cUrbExponentsWrap" style="height:430px"><canvas id="cUrbExponents"></canvas></div></div>
            </section>
          </div>
        </section>

        <div class="grid-2" id="urb-sec-rank">
          <section>
            <h2>
              <span id="urb-rd-title">Highest Built-Up Pop Density</span>
              <div class="seg-btns" id="urb-rd-toggle">
                <button type="button" data-ud="pop_density" class="active">Pop/km²</button>
                <button type="button" data-ud="street_km_per_km2">km/km²</button>
                <button type="button" data-ud="built_share_pct">Built %</button>
              </div>
            </h2>
            <div class="chart-wrap tall"><canvas id="cUrbRankDens"></canvas></div>
          </section>

          <section>
            <h2>
              <span id="urb-rr-title">Most Residents per Street</span>
              <div class="seg-btns" id="urb-rr-toggle">
                <button type="button" data-ur="pop_per_street_hi" class="active">Highest Pop/St</button>
                <button type="button" data-ur="pop_per_street_lo">Lowest Pop/St</button>
                <button type="button" data-ur="pop_per_street_km">Pop / St km</button>
              </div>
            </h2>
            <div class="chart-wrap tall"><canvas id="cUrbRankRatio"></canvas></div>
          </section>
        </div>

        <section id="urb-sec-table">
          <h2>Complete Country Scaling Exponents &amp; Urban Form Table <span class="muted" style="font-weight:400">(click any row to focus)</span></h2>
          <div class="table-wrap" style="max-height:420px">
            <table>
              <thead><tr>
                <th>Country</th>
                <th class="num-col">Built / Muni km²</th>
                <th class="num-col">Built %</th>
                <th class="num-col">Built Pop/km²</th>
                <th class="num-col">Muni Pop/km²</th>
                <th class="num-col">km/km²</th>
                <th class="num-col">Pop/St</th>
                <th class="num-col">Pop/km</th>
                <th class="num-col">St ~ B^α</th>
                <th class="num-col">km ~ B^κ</th>
                <th class="num-col">Pop ~ B^γ</th>
                <th class="num-col">St ~ P^β</th>
                <th class="num-col">St ~ Muni</th>
                <th class="num-col">ρ(Built, Rarity)</th>
              </tr></thead>
              <tbody id="urb-scaling-table-body"></tbody>
            </table>
          </div>
        </section>`;

      document.querySelectorAll('#urb-scale-toggle button').forEach(b => {
        b.onclick = () => {
          URB_SCALE_MODE = b.dataset.us;
          document.querySelectorAll('#urb-scale-toggle button').forEach(x => x.classList.toggle('active', x === b));
          renderScalingSection(activeCountrySummaries());
        };
      });
      document.querySelectorAll('#urb-exp-toggle button').forEach(b => {
        b.onclick = () => {
          URB_EXP_MODE = b.dataset.ue;
          document.querySelectorAll('#urb-exp-toggle button').forEach(x => x.classList.toggle('active', x === b));
          renderScalingSection(activeCountrySummaries());
        };
      });
      document.querySelectorAll('#urb-rd-toggle button').forEach(b => {
        b.onclick = () => {
          URB_DENS_MODE = b.dataset.ud;
          document.querySelectorAll('#urb-rd-toggle button').forEach(x => x.classList.toggle('active', x === b));
          renderUrbanRankings();
        };
      });
      document.querySelectorAll('#urb-rr-toggle button').forEach(b => {
        b.onclick = () => {
          URB_RATIO_MODE = b.dataset.ur;
          document.querySelectorAll('#urb-rr-toggle button').forEach(x => x.classList.toggle('active', x === b));
          renderUrbanRankings();
        };
      });
    },
    render() {
      const dyn = activeCountrySummaries();
      renderUrbKpis();
      renderFootprintCharts(dyn);
      renderScalingSection(dyn);
      renderUrbanRankings();
    }
  };
})();
