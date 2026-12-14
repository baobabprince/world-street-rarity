/* Tab 1: Overview — Macro-Regions, Cross-Country Rarity, Formula Sensitivity & Master Scorecard */

(function () {
  let OV_MACRO_METRIC = 'rarity';   // 'rarity' | 'length' | 'width' | 'density'
  let OV_COUNTRY_METRIC = 'mean';   // 'mean' | 'lenwtd' | 'diversity' | 'formulas'
  let OV_SC_SORT_COL = 'mean_rarity_sqrt';
  let OV_SC_SORT_DIR = -1;

  function computeMacroStats(dynCountries) {
    const byCode = Object.fromEntries(dynCountries.map(c => [c.code, c]));
    return MACRO_REGIONS.map(mr => {
      const ccs = mr.codes.map(code => byCode[code]).filter(Boolean);
      const cities = mr.codes.flatMap(code => filteredCitiesFor(code));
      if (!cities.length) return null;
      const withW = cities.filter(d => d.mean_width_m != null);
      const lens = cities.map(d => d.median_street_m).filter(v => v > 0);
      const dens = cities.map(d => d.pop_density).filter(v => v > 0);
      const yrs = cities.map(d => d.founded_year).filter(v => v != null);
      const p25s = withW.map(d => d.p25_width_m).filter(v => v != null);
      const p90s = withW.map(d => d.p90_width_m).filter(v => v != null);
      return {
        ...mr,
        countriesCount: ccs.length,
        citiesCount: cities.length,
        meanRarity: avg(cities.map(meanOf)),
        meanExcl: avg(cities.map(d => d.exclusive_pct)),
        medLen: lens.length ? median(lens) : null,
        meanWidth: withW.length ? median(withW.map(d => d.mean_width_m)) : null,
        p25Width: p25s.length ? median(p25s) : null,
        p90Width: p90s.length ? median(p90s) : null,
        medDensity: dens.length ? median(dens) : null,
        medFounded: yrs.length ? Math.round(median(yrs)) : null,
        codesPresent: ccs.map(c => c.code)
      };
    }).filter(Boolean);
  }

  function renderOvKpisAndInsight(dynCountries) {
    const scopeCountries = ACTIVE_COUNTRY === 'ALL'
      ? dynCountries.filter(c => !c.is_benchmark)
      : dynCountries.filter(c => c.code === ACTIVE_COUNTRY);
    const pool = activeCities();
    const withW = pool.filter(d => d.mean_width_m != null);
    const lens = pool.map(d => d.median_street_m).filter(v => v > 0);
    const ws = withW.map(d => d.mean_width_m);
    const totalNorm = scopeCountries.reduce((s, c) => s + (c.unique_norm_streets || 0), 0);
    const meanR = pool.length ? avg(pool.map(meanOf)) : 0;
    const rhoLW = withW.length >= 5 ? spearmanCorr(withW.map(d => d.median_street_m), ws) : null;

    const kpi = document.getElementById('ov-kpi-cards');
    if (kpi) {
      kpi.innerHTML = `
        <div class="card"><div class="num">${fmt(pool.length)}</div><div class="label">${ACTIVE_COUNTRY === 'ALL' ? `Cities across ${scopeCountries.length} Countries` : `Cities in ${esc(COUNTRY_MAP[ACTIVE_COUNTRY]?.name || ACTIVE_COUNTRY)}`} (≥${fmt(MIN_STREETS)} sts)</div></div>
        <div class="card"><div class="num cyan">${fmt(totalNorm)}</div><div class="label">Normalized Street Names</div></div>
        <div class="card"><div class="num green">${meanR.toFixed(1)}%</div><div class="label">Mean City Rarity (${metricLabel()})</div></div>
        <div class="card"><div class="num">${lens.length ? Math.round(median(lens)) + ' m' : '—'}</div><div class="label">Median Street Length (Overture)</div></div>
        <div class="card"><div class="num amber">${ws.length ? median(ws).toFixed(2) + ' m' : '—'}</div><div class="label">Median Mean Road Width (MS ML · ${fmt(withW.length)} cities)</div></div>
        <div class="card"><div class="num purple">${rhoLW != null ? (rhoLW >= 0 ? '+' : '') + rhoLW.toFixed(3) : '—'}</div><div class="label">Correlation ρ(Street Len, Width)</div></div>`;
    }

    const ins = document.getElementById('ov-insight');
    if (ins) {
      const sortedR = [...scopeCountries].sort((a, b) => countryMeanOf(b) - countryMeanOf(a));
      const sortedW = [...scopeCountries].filter(c => c.median_mean_width_m != null).sort((a, b) => b.median_mean_width_m - a.median_mean_width_m);
      const sortedL = [...scopeCountries].filter(c => c.median_street_m != null).sort((a, b) => b.median_street_m - a.median_street_m);
      if (ACTIVE_COUNTRY === 'ALL' && sortedR.length >= 2) {
        const topR = sortedR[0], botR = sortedR[sortedR.length - 1];
        const topW = sortedW[0], botW = sortedW[sortedW.length - 1];
        const topL = sortedL[0], botL = sortedL[sortedL.length - 1];
        ins.innerHTML = `
          <div><strong>Key Global Snapshot:</strong> Across <strong>${fmt(pool.length)}</strong> cities in <strong>${scopeCountries.length}</strong> countries,
          <strong>${esc(topR.name)}</strong> (${countryMeanOf(topR).toFixed(1)}%) has the most locally original street names vs. <strong>${esc(botR.name)}</strong> (${countryMeanOf(botR).toFixed(1)}%).
          ${topW && botW ? `Microsoft ML road widths span from <strong>${esc(botW.name)}</strong> (${botW.median_mean_width_m.toFixed(2)}m) to <strong>${esc(topW.name)}</strong> (${topW.median_mean_width_m.toFixed(2)}m), ` : ''}
          ${topL && botL ? `while Overture median street lengths span from <strong>${esc(botL.name)}</strong> (${Math.round(botL.median_street_m)}m) to <strong>${esc(topL.name)}</strong> (${Math.round(topL.median_street_m)}m).` : ''}</div>
          <div style="display:flex;gap:.45rem;flex-wrap:wrap">
            <button type="button" class="btn sm" onclick="switchTab('dimensions')">Length × Width Tab →</button>
            <button type="button" class="btn sm subtle" onclick="switchTab('atlas')">Open Atlas →</button>
          </div>`;
      } else {
        const c = scopeCountries[0];
        ins.innerHTML = c
          ? `<div><strong>${esc(c.name)} Deep-Dive:</strong> <strong>${fmt(c.cities_count)}</strong> cities · Mean ${metricLabel()} rarity <strong>${countryMeanOf(c).toFixed(1)}%</strong> (${c.mean_exclusive_pct.toFixed(1)}% exclusive) · Median street <strong>${c.median_street_m ? Math.round(c.median_street_m) + 'm' : '—'}</strong> · Mean road width <strong>${c.median_mean_width_m ? c.median_mean_width_m.toFixed(2) + 'm' : '—'}</strong>${c.most_unique_city ? ` · Most unique: <strong>${esc(c.most_unique_city.name)}</strong> (${c.most_unique_city.score_sqrt.toFixed(1)}%)` : ''}.</div>
             <button type="button" class="btn sm" onclick="selectGlobalCountry('ALL')">Reset to All Countries</button>`
          : '<div>No cities match the current street threshold.</div>';
      }
    }
  }

  function renderMacroSection(dynCountries) {
    const macros = computeMacroStats(dynCountries);
    const cardsEl = document.getElementById('ov-macro-cards');
    if (cardsEl) {
      cardsEl.innerHTML = macros.map(m => `
        <div class="macro-card" style="border-top:3px solid ${m.color}">
          <div class="macro-head">
            <div class="macro-title"><span class="cc-dot" style="background:${m.color}"></span>${esc(m.name)}</div>
            <span class="badge other">${fmt(m.citiesCount)} cities</span>
          </div>
          <div class="macro-stats">
            <div class="macro-stat"><div class="v">${m.meanRarity.toFixed(1)}%</div><div class="k">${metricLabel()} Rarity</div></div>
            <div class="macro-stat"><div class="v">${m.medLen ? Math.round(m.medLen) + 'm' : '—'}</div><div class="k">Med St Len</div></div>
            <div class="macro-stat"><div class="v">${m.meanWidth ? m.meanWidth.toFixed(2) + 'm' : '—'}</div><div class="k">Mean Width</div></div>
            <div class="macro-stat"><div class="v">${m.meanExcl.toFixed(1)}%</div><div class="k">Exclusive %</div></div>
            <div class="macro-stat"><div class="v">${m.medDensity ? fmt(Math.round(m.medDensity)) : '—'}</div><div class="k">Built Pop/km²</div></div>
            <div class="macro-stat"><div class="v">${m.medFounded != null ? esc(fmtYear(m.medFounded, true)) : '—'}</div><div class="k">Med Founded</div></div>
          </div>
          <div class="macro-ccs">
            ${m.codesPresent.map(cc => `<button type="button" class="chip btn-chip" data-pick-country="${esc(cc)}">${esc(cc)}</button>`).join('')}
          </div>
        </div>`).join('');
      cardsEl.querySelectorAll('[data-pick-country]').forEach(b => {
        b.onclick = () => selectGlobalCountry(b.dataset.pickCountry);
      });
    }

    destroyChart('ovRegions');
    const ctx = document.getElementById('cOvRegions');
    if (!ctx || !macros.length) return;
    let datasets, tickFmt;
    if (OV_MACRO_METRIC === 'length') {
      tickFmt = v => v + 'm';
      datasets = [{ label: 'Median Street Length (m)', data: macros.map(m => m.medLen || 0), backgroundColor: macros.map(m => m.color + 'cc'), borderRadius: 5 }];
    } else if (OV_MACRO_METRIC === 'width') {
      tickFmt = v => v + 'm';
      datasets = [
        { label: 'p25 Width (m)', data: macros.map(m => m.p25Width || 0), backgroundColor: 'rgba(56,189,248,.75)', borderRadius: 4 },
        { label: 'Mean Width (m)', data: macros.map(m => m.meanWidth || 0), backgroundColor: 'rgba(59,130,246,.85)', borderRadius: 4 },
        { label: 'p90 Width (m)', data: macros.map(m => m.p90Width || 0), backgroundColor: 'rgba(245,158,11,.82)', borderRadius: 4 }
      ];
    } else if (OV_MACRO_METRIC === 'density') {
      tickFmt = v => fmt(v);
      datasets = [{ label: 'Median Built-Up Density (/km²)', data: macros.map(m => m.medDensity || 0), backgroundColor: macros.map(m => m.color + 'cc'), borderRadius: 5 }];
    } else {
      tickFmt = v => v + '%';
      datasets = [
        { label: `Mean Rarity % (${metricLabel()})`, data: macros.map(m => m.meanRarity), backgroundColor: 'rgba(59,130,246,.85)', borderRadius: 4 },
        { label: 'Avg Pure Exclusive %', data: macros.map(m => m.meanExcl), backgroundColor: 'rgba(245,158,11,.8)', borderRadius: 4 }
      ];
    }
    CHARTS.ovRegions = new Chart(ctx, {
      type: 'bar',
      data: { labels: macros.map(m => m.name), datasets },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: { legend: { labels: { color: '#e8eef6', boxWidth: 11 } } },
        scales: {
          x: { ticks: { color: '#e8eef6', font: { size: 11 } }, grid: { color: '#243247' } },
          y: { beginAtZero: true, ticks: { color: '#8fa1bc', callback: tickFmt }, grid: { color: '#243247' } }
        }
      }
    });
  }

  function renderCountryBars(dynCountries) {
    let sorted, datasets, xMax;
    if (OV_COUNTRY_METRIC === 'lenwtd') {
      sorted = [...dynCountries].sort((a, b) => (b.median_rarity_sqrt || 0) - (a.median_rarity_sqrt || 0));
      xMax = 100;
      datasets = [
        { label: 'Median Count-Wtd Rarity %', data: sorted.map(c => c.median_rarity_sqrt), backgroundColor: 'rgba(59,130,246,.85)', borderRadius: 4 },
        { label: 'Median Length-Wtd Rarity %', data: sorted.map(c => c.median_rarity_len_sqrt ?? c.median_rarity_sqrt), backgroundColor: 'rgba(16,185,129,.8)', borderRadius: 4 }
      ];
    } else if (OV_COUNTRY_METRIC === 'diversity') {
      const divPct = c => c.total_city_streets ? (c.unique_norm_streets / c.total_city_streets * 100) : 0;
      sorted = [...dynCountries].sort((a, b) => divPct(b) - divPct(a));
      xMax = 100;
      datasets = [{ label: 'National Lexical Diversity (Unique Names / Total City-Streets %)', data: sorted.map(divPct), backgroundColor: sorted.map(c => c.color + 'cc'), borderRadius: 4 }];
    } else if (OV_COUNTRY_METRIC === 'formulas') {
      sorted = [...dynCountries].sort((a, b) => b.mean_rarity_sqrt - a.mean_rarity_sqrt);
      xMax = 100;
      datasets = [
        { label: 'Sqrt %', data: sorted.map(c => c.mean_rarity_sqrt), backgroundColor: 'rgba(59,130,246,.85)', borderRadius: 3 },
        { label: 'Norm-IDF %', data: sorted.map(c => c.mean_rarity_idf), backgroundColor: 'rgba(16,185,129,.8)', borderRadius: 3 },
        { label: 'Log %', data: sorted.map(c => c.mean_rarity_log), backgroundColor: 'rgba(168,85,247,.75)', borderRadius: 3 }
      ];
    } else {
      sorted = [...dynCountries].sort((a, b) => countryMeanOf(b) - countryMeanOf(a));
      xMax = 100;
      datasets = [
        { label: `Mean Rarity % (${metricLabel()})`, data: sorted.map(c => countryMeanOf(c)), backgroundColor: 'rgba(59,130,246,.85)', borderRadius: 4 },
        { label: 'Avg Pure Exclusive %', data: sorted.map(c => c.mean_exclusive_pct), backgroundColor: 'rgba(245,158,11,.78)', borderRadius: 4 }
      ];
    }

    destroyChart('ovCountries');
    const cWrap = document.getElementById('cOvCountriesWrap');
    if (cWrap) cWrap.style.height = `${Math.max(460, sorted.length * 24)}px`;
    CHARTS.ovCountries = new Chart(document.getElementById('cOvCountries'), {
      type: 'bar',
      data: { labels: sorted.map(c => `${c.name} (${c.cities_count})`), datasets },
      options: {
        indexAxis: 'y', responsive: true, maintainAspectRatio: false,
        onClick: (_, els) => { if (els && els.length) selectGlobalCountry(sorted[els[0].index].code); },
        plugins: { legend: { labels: { color: '#e8eef6', boxWidth: 11 } } },
        scales: {
          x: { min: 0, max: xMax, ticks: { color: '#8fa1bc', callback: v => v + '%' }, grid: { color: '#243247' } },
          y: { ticks: { color: '#e8eef6', font: { size: 11 } }, grid: { display: false } }
        }
      }
    });
  }

  function renderFormulaAndShowcase(dynCountries) {
    destroyChart('ovFormula');
    const pts = dynCountries.map(c => ({ x: c.mean_rarity_sqrt, y: c.mean_rarity_idf, code: c.code, c }));
    CHARTS.ovFormula = new Chart(document.getElementById('cOvFormula'), {
      type: 'scatter',
      data: {
        datasets: [{
          label: 'Countries',
          data: pts,
          backgroundColor: pts.map(p => p.c.color + 'cc'),
          borderColor: pts.map(p => ACTIVE_COUNTRY === p.code ? '#ffffff' : '#0b111b'),
          borderWidth: pts.map(p => ACTIVE_COUNTRY === p.code ? 2.5 : 1),
          pointRadius: pts.map(p => ACTIVE_COUNTRY === p.code ? 8 : 5.5),
          pointHoverRadius: 8
        }]
      },
      plugins: [COUNTRY_LABEL_PLUGIN],
      options: {
        responsive: true, maintainAspectRatio: false,
        _diagLine: true,
        onClick: (_, els) => { if (els && els.length) selectGlobalCountry(pts[els[0].index].code); },
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: ctx => {
                const c = ctx.raw.c;
                const diff = c.mean_rarity_idf - c.mean_rarity_sqrt;
                return `${c.name} (${c.cities_count} cities): Sqrt ${c.mean_rarity_sqrt.toFixed(1)}% · Norm-IDF ${c.mean_rarity_idf.toFixed(1)}% (${diff >= 0 ? '+' : ''}${diff.toFixed(1)}%)`;
              }
            }
          }
        },
        scales: {
          x: { min: 20, max: 90, title: { display: true, text: 'Mean Sqrt Rarity % (1/√n)', color: '#8fa1bc' }, ticks: { color: '#8fa1bc', callback: v => v + '%' }, grid: { color: '#243247' } },
          y: { min: 20, max: 90, title: { display: true, text: 'Mean Norm-IDF Rarity % (1 − log(n)/log(C))', color: '#8fa1bc' }, ticks: { color: '#8fa1bc', callback: v => v + '%' }, grid: { color: '#243247' } }
        }
      }
    });

    renderShowcaseCards(dynCountries);
  }

  function renderShowcaseCards(dynCountries) {
    const q = foldQuery(document.getElementById('ov-cc-filter')?.value || '');
    const sorted = [...dynCountries]
      .filter(c => !q || foldQuery(c.name).includes(q) || foldQuery(c.code).includes(q))
      .sort((a, b) => countryMeanOf(b) - countryMeanOf(a));
    const grid = document.getElementById('ov-country-cards');
    if (!grid) return;
    grid.innerHTML = sorted.map(c => `
      <div class="cc-card" style="${ACTIVE_COUNTRY === c.code ? 'border-color:' + c.color : ''}">
        <div class="cc-head">
          <div class="cc-title" data-pick-country="${esc(c.code)}"><span class="cc-dot" style="background:${c.color}"></span>${esc(c.name)}</div>
          <strong>${countryMeanOf(c).toFixed(1)}%</strong>
        </div>
        <div class="cc-meta">${fmt(c.cities_count)} cities · ${c.mean_exclusive_pct.toFixed(1)}% excl · ${Math.round(c.median_street_m || 0)}m len · ${c.median_mean_width_m != null ? c.median_mean_width_m.toFixed(1) + 'm W' : '—'}</div>
        <div class="cc-streets">
          ${(c.top_shared || []).slice(0, 5).map(s => `<button type="button" class="chip btn-chip" data-query-street="${esc(s.key)}" data-query-cc="${esc(c.code)}" title="In ${s.n_cities} cities (${s.pct_cities}%)">${esc(s.name)} (${s.pct_cities}%)</button>`).join('')}
        </div>
      </div>`).join('');

    grid.querySelectorAll('[data-pick-country]').forEach(el => {
      el.onclick = () => selectGlobalCountry(el.dataset.pickCountry);
    });
    wireStreetChipClicks(grid);
  }

  function renderScorecardTable(dynCountries) {
    const rows = [...dynCountries].sort((a, b) => {
      if (OV_SC_SORT_COL === 'name') return OV_SC_SORT_DIR * a.name.localeCompare(b.name);
      if (OV_SC_SORT_COL === 'macro') return OV_SC_SORT_DIR * (macroRegionOf(a.code)?.name || '').localeCompare(macroRegionOf(b.code)?.name || '');
      const getVal = c => {
        if (OV_SC_SORT_COL === 'mean_rarity') return countryMeanOf(c);
        return c[OV_SC_SORT_COL];
      };
      const va = getVal(a), vb = getVal(b);
      const na = va == null || isNaN(va), nb = vb == null || isNaN(vb);
      if (na && nb) return 0;
      if (na) return 1;
      if (nb) return -1;
      return OV_SC_SORT_DIR * (va - vb);
    });

    document.querySelectorAll('#ov-sec-scorecard thead th.sortable').forEach(th => {
      const col = th.dataset.col, base = th.dataset.label;
      if (col === OV_SC_SORT_COL) {
        th.classList.add('sorted');
        th.textContent = `${base} ${OV_SC_SORT_DIR === -1 ? '▼' : '▲'}`;
      } else {
        th.classList.remove('sorted');
        th.textContent = base;
      }
    });

    const tb = document.getElementById('ov-scorecard-body');
    if (!tb) return;
    tb.innerHTML = rows.map(c => {
      const mr = macroRegionOf(c.code);
      return `<tr data-sc-cc="${esc(c.code)}" style="${ACTIVE_COUNTRY === c.code ? 'background:rgba(59,130,246,.14)' : ''}">
        <td>${countryBadge(c.code)}</td>
        <td class="muted">${esc(mr ? mr.name : '—')}</td>
        <td class="num-col">${fmt(c.cities_count)}</td>
        <td class="num-col"><strong>${countryMeanOf(c).toFixed(1)}%</strong></td>
        <td class="num-col">${c.mean_exclusive_pct.toFixed(1)}%</td>
        <td class="num-col">${c.median_street_m != null ? Math.round(c.median_street_m) + 'm' : '—'}</td>
        <td class="num-col">${c.median_mean_width_m != null ? c.median_mean_width_m.toFixed(2) + 'm' : '—'}</td>
        <td class="num-col">${c.median_wide_road_pct != null ? c.median_wide_road_pct.toFixed(1) + '%' : '—'}</td>
        <td class="num-col">${c.median_built_share_pct != null ? c.median_built_share_pct.toFixed(1) + '%' : '—'}</td>
        <td class="num-col">${c.median_pop_density != null ? fmt(Math.round(c.median_pop_density)) : '—'}</td>
        <td class="num-col">${c.median_founded_year != null ? esc(fmtYear(c.median_founded_year, true)) : '—'}</td>
        <td>${c.most_unique_city ? `${esc(c.most_unique_city.name)} <span class="muted">(${c.most_unique_city.score_sqrt.toFixed(1)}%)</span>` : '—'}</td>
        <td>${c.most_generic_city ? `${esc(c.most_generic_city.name)} <span class="muted">(${c.most_generic_city.score_sqrt.toFixed(1)}%)</span>` : '—'}</td>
      </tr>`;
    }).join('');
    tb.querySelectorAll('tr[data-sc-cc]').forEach(tr => {
      tr.onclick = () => selectGlobalCountry(tr.dataset.scCc);
    });
  }

  TAB_RENDERERS.overview = {
    mount() {
      const panel = document.getElementById('tab-overview-panel');
      const crossHtml = (SUMMARY.cross_country_shared && SUMMARY.cross_country_shared.length) ? `
        <div style="margin-top:.85rem;padding-top:.7rem;border-top:1px solid var(--border)">
          <div class="muted" style="margin-bottom:.35rem"><strong>Shared across 3+ countries:</strong></div>
          <div id="ov-cross-chips">${SUMMARY.cross_country_shared.slice(0, 18).map(x => {
            const ccs = Object.keys(x.by_country).join(', ');
            return `<span class="chip" title="Found in ${x.total_cities} cities across: ${ccs}">${esc(x.name)} · ${x.countries_count} countries (${fmt(x.total_cities)})</span>`;
          }).join('')}</div>
        </div>` : '';

      panel.innerHTML = `
        <div class="insight-banner" id="ov-insight"></div>
        <div class="cards" id="ov-kpi-cards"></div>

        <section id="ov-sec-regions">
          <h2>
            <span>Macro-Regional Comparison (${MACRO_REGIONS.length} Regions · ${SUMMARY.total_countries} Countries)</span>
            <div class="seg-btns" id="ov-macro-metric">
              <button type="button" data-mm="rarity" class="active">Rarity &amp; Excl %</button>
              <button type="button" data-mm="length">Med Length (m)</button>
              <button type="button" data-mm="width">Road Width (m)</button>
              <button type="button" data-mm="density">Built Density</button>
            </div>
          </h2>
          <div class="grid-3" id="ov-macro-cards"></div>
          <div class="chart-wrap med" style="height:310px"><canvas id="cOvRegions"></canvas></div>
        </section>

        <section id="ov-sec-countries">
          <h2>
            <span>Cross-Country Rarity &amp; Diversity</span>
            <div class="seg-btns" id="ov-country-metric">
              <button type="button" data-cm="mean" class="active">Mean &amp; Exclusive %</button>
              <button type="button" data-cm="lenwtd">Count vs Length-Wtd</button>
              <button type="button" data-cm="diversity">Lexical Diversity %</button>
              <button type="button" data-cm="formulas">Sqrt vs IDF vs Log</button>
            </div>
          </h2>
          <p class="muted">Click any bar to isolate that country across all 7 tabs.</p>
          <div style="max-height:560px;overflow-y:auto;padding-right:.25rem"><div class="chart-wrap med" id="cOvCountriesWrap" style="height:480px"><canvas id="cOvCountries"></canvas></div></div>
        </section>

        <div class="grid-2" id="ov-sec-formula">
          <section>
            <h2>Sqrt vs. Norm-IDF Formula Sensitivity</h2>
            <p class="muted">Countries above the dashed diagonal gain score when normalizing by total cities <code>C</code>; smaller countries sit below.</p>
            <div class="chart-wrap tall" style="height:440px"><canvas id="cOvFormula"></canvas></div>
          </section>

          <section>
            <h2>
              <span>Most Shared Streets by Country</span>
              <input id="ov-cc-filter" type="search" placeholder="Filter country…" style="background:var(--bg);color:var(--text);border:1px solid var(--border);border-radius:8px;padding:.28rem .58rem;font-family:inherit;font-size:.82rem">
            </h2>
            <p class="muted">Click a country name to focus, or click any street chip to search &amp; highlight it on the Atlas.</p>
            <div class="country-grid" id="ov-country-cards"></div>
            ${crossHtml}
          </section>
        </div>

        <section id="ov-sec-scorecard">
          <h2>Master All-Metric Country Scorecard <span class="muted" style="font-weight:400;font-size:.84rem">(click headers to sort, or click any row to focus)</span></h2>
          <div class="table-wrap" style="max-height:520px">
            <table>
              <thead><tr>
                <th class="sortable" data-col="name" data-label="Country">Country</th>
                <th class="sortable" data-col="macro" data-label="Region">Region</th>
                <th class="sortable num-col" data-col="cities_count" data-label="Cities">Cities</th>
                <th class="sortable num-col" data-col="mean_rarity" data-label="Mean %">Mean %</th>
                <th class="sortable num-col" data-col="mean_exclusive_pct" data-label="Excl %">Excl %</th>
                <th class="sortable num-col" data-col="median_street_m" data-label="Med Len">Med Len</th>
                <th class="sortable num-col" data-col="median_mean_width_m" data-label="Mean W">Mean W</th>
                <th class="sortable num-col" data-col="median_wide_road_pct" data-label="Wide ≥14m">Wide ≥14m</th>
                <th class="sortable num-col" data-col="median_built_share_pct" data-label="Built %">Built %</th>
                <th class="sortable num-col" data-col="median_pop_density" data-label="Pop/km²">Pop/km²</th>
                <th class="sortable num-col" data-col="median_founded_year" data-label="Med Yr">Med Yr</th>
                <th>Most Unique City</th>
                <th>Most Generic City</th>
              </tr></thead>
              <tbody id="ov-scorecard-body"></tbody>
            </table>
          </div>
        </section>`;

      document.querySelectorAll('#ov-macro-metric button').forEach(b => {
        b.onclick = () => {
          OV_MACRO_METRIC = b.dataset.mm;
          document.querySelectorAll('#ov-macro-metric button').forEach(x => x.classList.toggle('active', x === b));
          renderMacroSection(activeCountrySummaries());
        };
      });
      document.querySelectorAll('#ov-country-metric button').forEach(b => {
        b.onclick = () => {
          OV_COUNTRY_METRIC = b.dataset.cm;
          document.querySelectorAll('#ov-country-metric button').forEach(x => x.classList.toggle('active', x === b));
          renderCountryBars(activeCountrySummaries());
        };
      });
      document.getElementById('ov-cc-filter').oninput = () => renderShowcaseCards(activeCountrySummaries());
      document.querySelectorAll('#ov-sec-scorecard thead th.sortable').forEach(th => {
        th.onclick = () => {
          const col = th.dataset.col;
          if (OV_SC_SORT_COL === col) OV_SC_SORT_DIR = -OV_SC_SORT_DIR;
          else { OV_SC_SORT_COL = col; OV_SC_SORT_DIR = (col === 'name' || col === 'macro') ? 1 : -1; }
          renderScorecardTable(activeCountrySummaries());
        };
      });
    },
    render() {
      const dyn = activeCountrySummaries();
      renderOvKpisAndInsight(dyn);
      renderMacroSection(dyn);
      renderCountryBars(dyn);
      renderFormulaAndShowcase(dyn);
      renderScorecardTable(dyn);
    }
  };
})();
