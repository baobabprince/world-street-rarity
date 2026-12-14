/* Tab 4: Street Length & Width — Overture Lengths vs Microsoft Bing Maps ML Road Detections */

(function () {
  let DIM_COUNTRY_METRIC = 'width';   // 'width' | 'length' | 'p90' | 'wide' | 'ratio' | 'footprint'
  let DIM_SCATTER_MODE = 'len_width'; // 'len_width' | 'width_rarity' | 'width_founded' | 'width_density' | 'width_lat'
  let DIM_RW_MODE = 'widest';         // 'widest' | 'narrowest' | 'p90' | 'wide_pct'
  let DIM_RL_MODE = 'longest';        // 'longest' | 'shortest' | 'lw_ratio' | 'footprint'

  function renderDimKpis() {
    const el = document.getElementById('dim-kpi-cards');
    if (!el) return;
    const pool = activeCities();
    const withW = pool.filter(d => d.mean_width_m != null);
    const lens = pool.map(d => d.median_street_m).filter(v => v > 0);
    const meanLens = pool.map(d => d.mean_street_m).filter(v => v > 0);
    const ws = withW.map(d => d.mean_width_m);
    const p25s = withW.map(d => d.p25_width_m).filter(v => v != null);
    const p90s = withW.map(d => d.p90_width_m).filter(v => v != null);
    const fps = withW.map(footprintOf).filter(v => v != null);
    const cov = pool.length ? (withW.length / pool.length * 100) : 0;
    const rho = withW.length >= 5 ? spearmanCorr(withW.map(d => d.median_street_m), ws) : null;

    let leaderVal = '—', leaderLbl = 'Widest & Longest';
    if (ACTIVE_COUNTRY === 'ALL') {
      const csW = activeCountrySummaries().filter(c => c.median_mean_width_m != null);
      const csL = activeCountrySummaries().filter(c => c.median_street_m != null);
      const topW = [...csW].sort((a, b) => b.median_mean_width_m - a.median_mean_width_m)[0];
      const topL = [...csL].sort((a, b) => b.median_street_m - a.median_street_m)[0];
      if (topW || topL) {
        leaderVal = `${topW ? esc(topW.code) + ' ' + topW.median_mean_width_m.toFixed(1) + 'm' : '—'} · ${topL ? esc(topL.code) + ' ' + Math.round(topL.median_street_m) + 'm' : '—'}`;
        leaderLbl = 'Widest Country · Longest-St Country';
      }
    } else {
      const topW = [...withW].sort((a, b) => b.mean_width_m - a.mean_width_m)[0];
      const topL = [...pool].filter(d => d.median_street_m > 0).sort((a, b) => b.median_street_m - a.median_street_m)[0];
      if (topW || topL) {
        leaderVal = `${topW ? esc(topW.name) + ' (' + topW.mean_width_m.toFixed(1) + 'm)' : '—'}`;
        leaderLbl = `Widest City${topL ? ' · Longest: ' + esc(topL.name) + ' (' + Math.round(topL.median_street_m) + 'm)' : ''}`;
      }
    }

    el.innerHTML = `
      <div class="card"><div class="num">${fmt(withW.length)} <span style="font-size:.95rem;color:var(--muted)">/ ${fmt(pool.length)}</span></div><div class="label">Cities with Width Data (${cov.toFixed(1)}% MS ML cov)</div></div>
      <div class="card"><div class="num green">${lens.length ? Math.round(median(lens)) + ' m' : '—'}</div><div class="label">Median Street Length (Overture · mean ${meanLens.length ? Math.round(median(meanLens)) + 'm' : '—'})</div></div>
      <div class="card"><div class="num amber">${ws.length ? median(ws).toFixed(2) + ' m' : '—'}</div><div class="label">Median Mean Width (MS ML · p25 ${p25s.length ? median(p25s).toFixed(1) : '—'}–p90 ${p90s.length ? median(p90s).toFixed(1) : '—'}m)</div></div>
      <div class="card"><div class="num" style="font-size:1.12rem">${leaderVal}</div><div class="label">${leaderLbl}</div></div>
      <div class="card"><div class="num">${rho != null ? (rho >= 0 ? '+' : '') + rho.toFixed(3) : '—'}</div><div class="label">Spearman ρ(Street Length, Road Width)</div></div>
      <div class="card"><div class="num cyan">${fps.length ? fmt(Math.round(median(fps))) + ' m²' : '—'}</div><div class="label">Est. Median Street Footprint (L × W)</div></div>`;
  }

  function renderDimCountrySection() {
    const dyn = activeCountrySummaries();
    const metricCfg = {
      width: {
        title: 'Mean Road Width by Country (Microsoft ML)',
        sub: 'Length-weighted mean road width across cities inside 250m active urban-core cells. Click any bar to focus.',
        val: c => c.median_mean_width_m,
        fmtTick: v => v + 'm',
        tip: c => ` Mean width: ${c.median_mean_width_m.toFixed(2)}m (p25 ${c.median_p25_width_m ?? '—'}m – p90 ${c.median_p90_width_m ?? '—'}m, ${c.width_coverage_pct}% cov)`
      },
      length: {
        title: 'Median Street Length by Country (Overture Maps)',
        sub: 'Dual-carriageway-corrected city median street length (0.5× one-way arterials). Click any bar to focus.',
        val: c => c.median_street_m,
        fmtTick: v => v + 'm',
        tip: c => ` Median street: ${Math.round(c.median_street_m)}m (mean ${Math.round(c.mean_street_m || 0)}m)`
      },
      p90: {
        title: 'p90 Arterial Road Width by Country (Microsoft ML)',
        sub: '90th-percentile road segment width — captures wide boulevards and multi-lane arterials.',
        val: c => c.median_p90_width_m,
        fmtTick: v => v + 'm',
        tip: c => ` p90 width: ${c.median_p90_width_m.toFixed(2)}m (mean ${c.median_mean_width_m?.toFixed(2) ?? '—'}m)`
      },
      wide: {
        title: 'Wide Arterials ≥14m Share by Country (%)',
        sub: 'Median city percentage of Microsoft-detected urban road length at least 14 meters wide.',
        val: c => c.median_wide_road_pct,
        fmtTick: v => v + '%',
        tip: c => ` Wide ≥14m: ${c.median_wide_road_pct.toFixed(1)}% (p90 width ${c.median_p90_width_m ?? '—'}m)`
      },
      ratio: {
        title: 'Street Length / Width Ratio by Country',
        sub: 'Median street length ÷ mean road width — higher values reflect long unbroken avenues relative to street width.',
        val: countryLwRatioOf,
        fmtTick: v => v.toFixed(0) + '×',
        tip: c => ` L/W ratio: ${countryLwRatioOf(c).toFixed(1)}× (${Math.round(c.median_street_m)}m / ${c.median_mean_width_m.toFixed(2)}m)`
      },
      footprint: {
        title: 'Estimated Median Street Footprint (Length × Width, m²)',
        sub: 'Product of city median street length (Overture) and mean road width (Microsoft ML).',
        val: countryFootprintOf,
        fmtTick: v => fmt(Math.round(v)) + 'm²',
        tip: c => ` Footprint: ${fmt(Math.round(countryFootprintOf(c)))} m² (${Math.round(c.median_street_m)}m × ${c.median_mean_width_m.toFixed(2)}m)`
      }
    }[DIM_COUNTRY_METRIC];

    const sorted = [...dyn].filter(c => metricCfg.val(c) != null).sort((a, b) => metricCfg.val(b) - metricCfg.val(a));
    document.getElementById('dim-cbar-title').textContent = metricCfg.title + (MIN_STREETS > 20 ? ` (≥${fmt(MIN_STREETS)} sts)` : '');
    document.getElementById('dim-cbar-sub').textContent = metricCfg.sub;

    destroyChart('dimCountries');
    const cWrap = document.getElementById('cDimCountriesWrap');
    if (cWrap) cWrap.style.height = `${Math.max(460, sorted.length * 22)}px`;
    CHARTS.dimCountries = new Chart(document.getElementById('cDimCountries'), {
      type: 'bar',
      data: {
        labels: sorted.map(c => `${c.name} (${c.cities_count})`),
        datasets: [{
          label: metricCfg.title,
          data: sorted.map(c => metricCfg.val(c)),
          backgroundColor: sorted.map(c => ACTIVE_COUNTRY === c.code ? c.color : (c.color + 'cc')),
          borderColor: sorted.map(c => ACTIVE_COUNTRY === c.code ? '#ffffff' : 'transparent'),
          borderWidth: sorted.map(c => ACTIVE_COUNTRY === c.code ? 1.5 : 0),
          borderRadius: 4
        }]
      },
      options: {
        indexAxis: 'y', responsive: true, maintainAspectRatio: false,
        onClick: (_, els) => { if (els && els.length) selectGlobalCountry(sorted[els[0].index].code); },
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: ctx => metricCfg.tip(sorted[ctx.dataIndex]) } } },
        scales: {
          x: { beginAtZero: true, ticks: { color: '#8fa1bc', callback: metricCfg.fmtTick }, grid: { color: '#243247' } },
          y: { ticks: { color: '#e8eef6', font: { size: 11 } }, grid: { display: false } }
        }
      }
    });

    // Country Fingerprint Scatter
    const pts = dyn.filter(c => c.median_street_m > 0 && c.median_mean_width_m > 0).map(c => ({
      x: c.median_street_m,
      y: c.median_mean_width_m,
      code: c.code,
      c
    }));
    const mx = pts.length ? median(pts.map(p => p.x)) : null;
    const my = pts.length ? median(pts.map(p => p.y)) : null;

    destroyChart('dimCountryScatter');
    CHARTS.dimCountryScatter = new Chart(document.getElementById('cDimCountryScatter'), {
      type: 'scatter',
      data: {
        datasets: [{
          label: 'Countries',
          data: pts,
          backgroundColor: pts.map(p => p.c.color + 'cc'),
          borderColor: pts.map(p => ACTIVE_COUNTRY === p.code ? '#ffffff' : '#0b111b'),
          borderWidth: pts.map(p => ACTIVE_COUNTRY === p.code ? 2.5 : 1),
          pointRadius: pts.map(p => ACTIVE_COUNTRY === p.code ? 8 : 5.5),
          pointHoverRadius: 8.5
        }]
      },
      plugins: [COUNTRY_LABEL_PLUGIN],
      options: {
        responsive: true, maintainAspectRatio: false,
        _quadMedians: (mx != null && my != null) ? { mx, my } : null,
        onClick: (_, els) => { if (els && els.length) selectGlobalCountry(pts[els[0].index].code); },
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: ctx => {
                const c = ctx.raw.c;
                return `${c.name}: med length ${Math.round(c.median_street_m)}m, mean width ${c.median_mean_width_m.toFixed(2)}m, wide ≥14m ${c.median_wide_road_pct ?? '—'}%`;
              }
            }
          }
        },
        scales: {
          x: { title: { display: true, text: 'Overture Median Street Length (m)', color: '#8fa1bc' }, ticks: { color: '#8fa1bc', callback: v => v + 'm' }, grid: { color: '#243247' } },
          y: { title: { display: true, text: 'Microsoft ML Mean Road Width (m)', color: '#8fa1bc' }, ticks: { color: '#8fa1bc', callback: v => v + 'm' }, grid: { color: '#243247' } }
        }
      }
    });

    // Country Comparison Table (with Narrowest & Longest-St city)
    const tb = document.getElementById('dim-country-table-body');
    if (tb) {
      const longestByCc = {};
      for (const c of dyn) {
        const cl = filteredCitiesFor(c.code).filter(d => d.median_street_m > 0);
        if (cl.length) longestByCc[c.code] = cl.reduce((a, b) => b.median_street_m > a.median_street_m ? b : a);
      }
      const ordered = [...dyn].sort((a, b) => (b.median_mean_width_m || 0) - (a.median_mean_width_m || 0));
      tb.innerHTML = ordered.map(c => {
        const ratio = countryLwRatioOf(c);
        const fp = countryFootprintOf(c);
        const rho = c.spearman_len_width;
        const spread = (c.median_p25_width_m != null && c.median_p90_width_m != null)
          ? `${c.median_p25_width_m.toFixed(1)}–${c.median_p90_width_m.toFixed(1)}m` : '—';
        const lCity = longestByCc[c.code];
        return `<tr data-dim-cc="${esc(c.code)}" style="${ACTIVE_COUNTRY === c.code ? 'background:rgba(59,130,246,.14)' : ''}">
          <td>${countryBadge(c.code)}</td>
          <td class="num-col">${fmt(c.cities_count)} <span class="muted">(${c.width_coverage_pct != null ? c.width_coverage_pct.toFixed(0) + '%' : '—'})</span></td>
          <td class="num-col"><strong>${c.median_street_m != null ? Math.round(c.median_street_m) + ' m' : '—'}</strong></td>
          <td class="num-col">${c.mean_street_m != null ? Math.round(c.mean_street_m) + ' m' : '—'}</td>
          <td class="num-col"><strong>${c.median_mean_width_m != null ? c.median_mean_width_m.toFixed(2) + ' m' : '—'}</strong></td>
          <td class="num-col">${spread}</td>
          <td class="num-col">${c.median_wide_road_pct != null ? c.median_wide_road_pct.toFixed(1) + '%' : '—'}</td>
          <td class="num-col">${ratio != null ? ratio.toFixed(1) + '×' : '—'}</td>
          <td class="num-col">${fp != null ? fmt(Math.round(fp)) + ' m²' : '—'}</td>
          <td class="num-col ${rho > 0.15 ? 'pos' : rho < -0.15 ? 'neg' : ''}">${rho != null ? (rho >= 0 ? '+' : '') + rho.toFixed(2) : '—'}</td>
          <td>${c.widest_city ? `${esc(c.widest_city.name)} <span class="muted">(${c.widest_city.mean_width_m.toFixed(1)}m)</span>` : '—'}</td>
          <td>${c.narrowest_city ? `${esc(c.narrowest_city.name)} <span class="muted">(${c.narrowest_city.mean_width_m.toFixed(1)}m)</span>` : '—'}</td>
          <td>${lCity ? `${esc(lCity.name)} <span class="muted">(${Math.round(lCity.median_street_m)}m)</span>` : '—'}</td>
        </tr>`;
      }).join('');
      tb.querySelectorAll('tr[data-dim-cc]').forEach(tr => {
        tr.onclick = () => selectGlobalCountry(tr.dataset.dimCc);
      });
    }
  }

  function renderDimExploreSection() {
    const countriesToShow = ACTIVE_COUNTRY === 'ALL' ? nonBenchmarkCountries() : [COUNTRY_MAP[ACTIVE_COUNTRY]];
    const cfg = {
      len_width: {
        xVal: d => d.median_street_m > 0 ? d.median_street_m : null,
        yVal: d => d.mean_width_m,
        xLabel: 'Overture Median Street Length (m)',
        yLabel: 'Microsoft ML Mean Road Width (m)',
        xLog: false, yLog: false, posX: true,
        desc: 'City-level comparison of street length vs Microsoft ML road width.'
      },
      width_rarity: {
        xVal: d => d.mean_width_m,
        yVal: d => meanOf(d),
        xLabel: 'Microsoft ML Mean Road Width (m)',
        yLabel: `Mean Rarity % (${metricLabel()})`,
        xLog: false, yLog: false, posX: true,
        desc: 'Does wider arterial/grid layout predict more unique or more generic street names?'
      },
      width_founded: {
        xVal: d => d.founded_year,
        yVal: d => d.mean_width_m,
        xLabel: 'Founding / Earliest Record Year (Wikidata)',
        yLabel: 'Microsoft ML Mean Road Width (m)',
        xLog: false, yLog: false, posX: false,
        desc: 'Historic city age vs modern road width (negative = BCE; Wikidata P571/P1249).'
      },
      width_density: {
        xVal: d => d.pop_density > 0 ? d.pop_density : null,
        yVal: d => d.mean_width_m,
        xLabel: 'Active Built-Up Population Density (/km², log)',
        yLabel: 'Microsoft ML Mean Road Width (m)',
        xLog: true, yLog: false, posX: true,
        desc: 'Urban population density vs road width across cities.'
      },
      width_lat: {
        xVal: d => d.lat != null ? Math.abs(d.lat) : null,
        yVal: d => d.mean_width_m,
        xLabel: 'Absolute Latitude |lat| (°)',
        yLabel: 'Microsoft ML Mean Road Width (m)',
        xLog: false, yLog: false, posX: true,
        desc: 'Inspects the Bing Maps Z17 ~7px resolution floor as imagery scale shrinks toward the equator.'
      }
    }[DIM_SCATTER_MODE];

    const allX = [], allY = [];
    const datasets = countriesToShow.filter(Boolean).map(c => ({
      label: c.name,
      data: filteredCitiesFor(c.code).filter(d => {
        const xv = cfg.xVal(d), yv = cfg.yVal(d);
        const ok = xv != null && yv != null && isFinite(xv) && isFinite(yv) && (cfg.xLog ? xv > 0 : true) && (cfg.yLog ? yv > 0 : true);
        if (ok) { allX.push(xv); allY.push(yv); }
        return ok;
      }).map(d => ({ x: cfg.xVal(d), y: cfg.yVal(d), city: d })),
      backgroundColor: c.color + '95',
      pointRadius: 3.3,
      pointHoverRadius: 6.5
    })).filter(ds => ds.data.length > 0);

    const rho = spearmanCorr(allX, allY, cfg.posX);
    document.getElementById('dim-scatter-sub').textContent =
      `${cfg.desc}${rho != null ? ` (Spearman ρ = ${rho >= 0 ? '+' : ''}${rho.toFixed(3)}, n = ${fmt(allX.length)})` : ''}`;

    destroyChart('dimScatter');
    CHARTS.dimScatter = new Chart(document.getElementById('cDimScatter'), {
      type: 'scatter',
      data: { datasets },
      options: {
        responsive: true, maintainAspectRatio: false,
        onClick: (_, els) => {
          if (els && els.length) {
            const pt = CHARTS.dimScatter.data.datasets[els[0].datasetIndex].data[els[0].index];
            if (pt?.city) openCityModal(pt.city);
          }
        },
        plugins: {
          legend: { display: datasets.length <= 14, labels: { color: '#e8eef6', boxWidth: 10 } },
          tooltip: { callbacks: { label: ctx => { const d = ctx.raw.city; return `${d.name} (${d.country}): width ${d.mean_width_m?.toFixed(2) ?? '—'}m, med len ${Math.round(d.median_street_m || 0)}m, wide ${d.wide_road_pct ?? '—'}%`; } } }
        },
        scales: {
          x: { type: cfg.xLog ? 'logarithmic' : 'linear', title: { display: true, text: cfg.xLabel, color: '#8fa1bc' }, ticks: { color: '#8fa1bc' }, grid: { color: '#243247' } },
          y: { type: cfg.yLog ? 'logarithmic' : 'linear', min: DIM_SCATTER_MODE === 'width_rarity' ? 0 : undefined, max: DIM_SCATTER_MODE === 'width_rarity' ? 100 : undefined, title: { display: true, text: cfg.yLabel, color: '#8fa1bc' }, ticks: { color: '#8fa1bc' }, grid: { color: '#243247' } }
        }
      }
    });

    // p25 -> Mean -> p90 Width Spread
    const distTitle = document.getElementById('dim-dist-title');
    const distSub = document.getElementById('dim-dist-sub');
    const distWrap = document.getElementById('cDimDistWrap');
    let distItems = [];
    if (ACTIVE_COUNTRY === 'ALL') {
      distTitle.textContent = 'Width Distribution by Country (p25 → Mean → p90)';
      distSub.textContent = 'Floating bars show median p25–p90 width spread; amber dots show length-weighted mean width.';
      distItems = activeCountrySummaries()
        .filter(c => c.median_p25_width_m != null && c.median_p90_width_m != null && c.median_mean_width_m != null)
        .sort((a, b) => b.median_mean_width_m - a.median_mean_width_m)
        .map(c => ({ label: c.name, p25: c.median_p25_width_m, mean: c.median_mean_width_m, p90: c.median_p90_width_m, code: c.code, city: null }));
    } else {
      const cname = COUNTRY_MAP[ACTIVE_COUNTRY]?.name || ACTIVE_COUNTRY;
      distTitle.textContent = `Largest Cities Width Spread — ${cname}`;
      distSub.textContent = 'Top 22 cities by street count showing p25–p90 road width spread (bars) and length-weighted mean (dots).';
      distItems = activeCities()
        .filter(d => d.p25_width_m != null && d.p90_width_m != null && d.mean_width_m != null)
        .sort((a, b) => (b.streets || 0) - (a.streets || 0))
        .slice(0, 22)
        .sort((a, b) => b.mean_width_m - a.mean_width_m)
        .map(d => ({ label: d.name, p25: d.p25_width_m, mean: d.mean_width_m, p90: d.p90_width_m, code: d.country, city: d }));
    }

    if (distWrap) distWrap.style.height = `${Math.max(420, distItems.length * 22)}px`;
    destroyChart('dimDist');
    CHARTS.dimDist = new Chart(document.getElementById('cDimDist'), {
      type: 'bar',
      data: {
        labels: distItems.map(x => x.label),
        datasets: [
          {
            type: 'line',
            label: 'Mean Width (m)',
            data: distItems.map(x => ({ x: x.mean, y: x.label })),
            showLine: false, pointRadius: 5, pointHoverRadius: 7,
            pointBackgroundColor: '#f59e0b', pointBorderColor: '#0b111b', pointBorderWidth: 1.4, order: 1
          },
          {
            type: 'bar',
            label: 'p25–p90 Range (m)',
            data: distItems.map(x => [x.p25, x.p90]),
            backgroundColor: 'rgba(59,130,246,.52)', borderColor: 'rgba(147,197,253,.85)',
            borderWidth: 1, borderRadius: 4, barPercentage: 0.65, order: 2
          }
        ]
      },
      options: {
        indexAxis: 'y', responsive: true, maintainAspectRatio: false,
        onClick: (_, els) => {
          if (els && els.length) {
            const item = distItems[els[0].index];
            if (item?.city) openCityModal(item.city);
            else if (item?.code) selectGlobalCountry(item.code);
          }
        },
        plugins: {
          legend: { labels: { color: '#e8eef6', boxWidth: 11 } },
          tooltip: { callbacks: { label: ctx => { const x = distItems[ctx.dataIndex]; return ` p25 ${x.p25.toFixed(1)}m · Mean ${x.mean.toFixed(2)}m · p90 ${x.p90.toFixed(1)}m`; } } }
        },
        scales: {
          x: { type: 'linear', min: 0, title: { display: true, text: 'Road Width (meters)', color: '#8fa1bc' }, ticks: { color: '#8fa1bc', callback: v => v + 'm' }, grid: { color: '#243247' } },
          y: { type: 'category', ticks: { color: '#e8eef6', font: { size: 11 } }, grid: { display: false } }
        }
      }
    });
  }

  function renderDimRankCharts() {
    const pool = activeCities();
    const scope = ACTIVE_COUNTRY === 'ALL' ? 'All Countries' : (COUNTRY_MAP[ACTIVE_COUNTRY]?.name || ACTIVE_COUNTRY);

    const withW = pool.filter(d => d.mean_width_m != null);
    const wCfg = {
      widest: {
        rows: [...withW].sort((a, b) => b.mean_width_m - a.mean_width_m).slice(0, 25),
        val: d => d.mean_width_m,
        title: `Widest Streets (Mean Width) — Top 25 in ${scope}`,
        sub: 'Highest length-weighted mean road width inside active urban-core cells.',
        tip: d => ` Mean ${d.mean_width_m.toFixed(2)}m (p90 ${d.p90_width_m?.toFixed(1) ?? '—'}m) · med len ${Math.round(d.median_street_m || 0)}m`,
        unit: 'm'
      },
      narrowest: {
        rows: [...withW].sort((a, b) => a.mean_width_m - b.mean_width_m).slice(0, 25),
        val: d => d.mean_width_m,
        title: `Narrowest Streets (Mean Width) — Bottom 25 in ${scope}`,
        sub: 'Lowest length-weighted mean road width (note Z17 pixel floor varies with latitude).',
        tip: d => ` Mean ${d.mean_width_m.toFixed(2)}m (p25 ${d.p25_width_m?.toFixed(1) ?? '—'}m) · med len ${Math.round(d.median_street_m || 0)}m`,
        unit: 'm'
      },
      p90: {
        rows: [...withW].filter(d => d.p90_width_m != null).sort((a, b) => b.p90_width_m - a.p90_width_m).slice(0, 25),
        val: d => d.p90_width_m,
        title: `Widest Arterials (p90 Width) — Top 25 in ${scope}`,
        sub: '90th-percentile detected road width — captures grand boulevards and multi-lane arterials.',
        tip: d => ` p90 ${d.p90_width_m.toFixed(2)}m (mean ${d.mean_width_m.toFixed(2)}m) · wide ≥14m ${d.wide_road_pct ?? '—'}%`,
        unit: 'm'
      },
      wide_pct: {
        rows: [...withW].filter(d => d.wide_road_pct != null).sort((a, b) => b.wide_road_pct - a.wide_road_pct).slice(0, 25),
        val: d => d.wide_road_pct,
        title: `Most Wide Roads (≥14m Share) — Top 25 in ${scope}`,
        sub: 'Percentage of urban road length ≥14 meters wide.',
        tip: d => ` ${d.wide_road_pct.toFixed(1)}% wide roads · mean width ${d.mean_width_m.toFixed(2)}m`,
        unit: '%'
      }
    }[DIM_RW_MODE];

    document.getElementById('dim-rw-title').textContent = wCfg.title;
    document.getElementById('dim-rw-sub').textContent = wCfg.sub;
    destroyChart('dimRankWidth');
    CHARTS.dimRankWidth = new Chart(document.getElementById('cDimRankWidth'), {
      type: 'bar',
      data: {
        labels: wCfg.rows.map(d => ACTIVE_COUNTRY === 'ALL' ? `${d.name} (${d.country})` : d.name),
        datasets: [{ data: wCfg.rows.map(wCfg.val), backgroundColor: wCfg.rows.map(d => (COUNTRY_MAP[d.country]?.color || '#3b82f6') + 'cc'), borderRadius: 4 }]
      },
      options: {
        indexAxis: 'y', responsive: true, maintainAspectRatio: false,
        onClick: (_, els) => { if (els && els.length) openCityModal(wCfg.rows[els[0].index]); },
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: ctx => wCfg.tip(wCfg.rows[ctx.dataIndex]) } } },
        scales: {
          x: { beginAtZero: true, ticks: { color: '#8fa1bc', callback: v => v + wCfg.unit }, grid: { color: '#243247' } },
          y: { ticks: { color: '#e8eef6', font: { size: 11 } }, grid: { display: false } }
        }
      }
    });

    const lCfg = {
      longest: {
        rows: [...pool].filter(d => d.median_street_m > 0).sort((a, b) => b.median_street_m - a.median_street_m).slice(0, 25),
        val: d => d.median_street_m,
        title: `Longest Streets (Overture Median) — Top 25 in ${scope}`,
        sub: 'Longest dual-carriageway-corrected median street lengths.',
        tip: d => ` Med ${Math.round(d.median_street_m)}m (mean ${Math.round(d.mean_street_m || 0)}m)${d.mean_width_m != null ? ' · width ' + d.mean_width_m.toFixed(1) + 'm' : ''}`,
        unit: 'm'
      },
      shortest: {
        rows: [...pool].filter(d => d.median_street_m > 0).sort((a, b) => a.median_street_m - b.median_street_m).slice(0, 25),
        val: d => d.median_street_m,
        title: `Shortest Streets (Overture Median) — Bottom 25 in ${scope}`,
        sub: 'Compact historic lanes, alleys, or dense short-block grids.',
        tip: d => ` Med ${Math.round(d.median_street_m)}m (mean ${Math.round(d.mean_street_m || 0)}m)${d.mean_width_m != null ? ' · width ' + d.mean_width_m.toFixed(1) + 'm' : ''}`,
        unit: 'm'
      },
      lw_ratio: {
        rows: [...pool].filter(d => lwRatioOf(d) != null).sort((a, b) => lwRatioOf(b) - lwRatioOf(a)).slice(0, 25),
        val: lwRatioOf,
        title: `Highest Length / Width Ratio — Top 25 in ${scope}`,
        sub: 'Longest streets relative to their road width (median length ÷ mean width).',
        tip: d => ` Ratio ${lwRatioOf(d).toFixed(1)}× (${Math.round(d.median_street_m)}m / ${d.mean_width_m.toFixed(1)}m)`,
        unit: '×'
      },
      footprint: {
        rows: [...pool].filter(d => footprintOf(d) != null).sort((a, b) => footprintOf(b) - footprintOf(a)).slice(0, 25),
        val: footprintOf,
        title: `Largest Street Footprint (Length × Width) — Top 25 in ${scope}`,
        sub: 'Estimated typical street area (median length × mean road width, m²).',
        tip: d => ` ${fmt(Math.round(footprintOf(d)))} m² (${Math.round(d.median_street_m)}m × ${d.mean_width_m.toFixed(1)}m)`,
        unit: 'm²'
      }
    }[DIM_RL_MODE];

    document.getElementById('dim-rl-title').textContent = lCfg.title;
    document.getElementById('dim-rl-sub').textContent = lCfg.sub;
    destroyChart('dimRankLength');
    CHARTS.dimRankLength = new Chart(document.getElementById('cDimRankLength'), {
      type: 'bar',
      data: {
        labels: lCfg.rows.map(d => ACTIVE_COUNTRY === 'ALL' ? `${d.name} (${d.country})` : d.name),
        datasets: [{ data: lCfg.rows.map(lCfg.val), backgroundColor: lCfg.rows.map(d => (COUNTRY_MAP[d.country]?.color || '#10b981') + 'cc'), borderRadius: 4 }]
      },
      options: {
        indexAxis: 'y', responsive: true, maintainAspectRatio: false,
        onClick: (_, els) => { if (els && els.length) openCityModal(lCfg.rows[els[0].index]); },
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: ctx => lCfg.tip(lCfg.rows[ctx.dataIndex]) } } },
        scales: {
          x: { beginAtZero: true, ticks: { color: '#8fa1bc', callback: v => fmt(v) + lCfg.unit }, grid: { color: '#243247' } },
          y: { ticks: { color: '#e8eef6', font: { size: 11 } }, grid: { display: false } }
        }
      }
    });
  }

  function renderQuantileProfile() {
    const title = document.getElementById('dim-prof-title');
    destroyChart('dimProfile');
    let items = [];
    if (ACTIVE_COUNTRY === 'ALL') {
      title.textContent = 'Road Width Quantile Profile (Top 16 Widest Countries: p25 vs Mean vs p90)';
      items = activeCountrySummaries()
        .filter(c => c.median_p25_width_m != null && c.median_mean_width_m != null && c.median_p90_width_m != null)
        .sort((a, b) => b.median_mean_width_m - a.median_mean_width_m)
        .slice(0, 16)
        .map(c => ({ label: c.name, p25: c.median_p25_width_m, mean: c.median_mean_width_m, p90: c.median_p90_width_m, med: null }));
    } else {
      const cname = COUNTRY_MAP[ACTIVE_COUNTRY]?.name || ACTIVE_COUNTRY;
      title.textContent = `Road Width Quantile Profile — Largest 16 Cities in ${cname}`;
      items = activeCities()
        .filter(d => d.p25_width_m != null && d.mean_width_m != null && d.p90_width_m != null)
        .sort((a, b) => (b.streets || 0) - (a.streets || 0))
        .slice(0, 16)
        .map(d => ({ label: d.name, p25: d.p25_width_m, med: d.median_width_m, mean: d.mean_width_m, p90: d.p90_width_m }));
    }
    const datasets = [
      { label: 'p25 (Narrow Streets)', data: items.map(x => x.p25), backgroundColor: 'rgba(56,189,248,.78)', borderRadius: 3 },
      ...(items.some(x => x.med != null) ? [{ label: 'Median (p50)', data: items.map(x => x.med), backgroundColor: 'rgba(16,185,129,.78)', borderRadius: 3 }] : []),
      { label: 'Length-Wtd Mean', data: items.map(x => x.mean), backgroundColor: 'rgba(59,130,246,.85)', borderRadius: 3 },
      { label: 'p90 (Wide Arterials)', data: items.map(x => x.p90), backgroundColor: 'rgba(245,158,11,.82)', borderRadius: 3 }
    ];
    CHARTS.dimProfile = new Chart(document.getElementById('cDimProfile'), {
      type: 'bar',
      data: { labels: items.map(x => x.label), datasets },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: { legend: { labels: { color: '#e8eef6', boxWidth: 11 } } },
        scales: {
          x: { ticks: { color: '#e8eef6', font: { size: 11 } }, grid: { color: '#243247' } },
          y: { beginAtZero: true, title: { display: true, text: 'Width (m)', color: '#8fa1bc' }, ticks: { color: '#8fa1bc', callback: v => v + 'm' }, grid: { color: '#243247' } }
        }
      }
    });
  }

  TAB_RENDERERS.dimensions = {
    mount() {
      const panel = document.getElementById('tab-dimensions-panel');
      panel.innerHTML = `
        <div class="insight-banner">
          <div><strong>Street Length (Overture Maps) × Street Width (Microsoft Bing Maps ML Road Detections):</strong> Compare city street lengths against aerial-imagery-derived road widths across ${fmt(SUMMARY.total_with_road_width || 12812)} cities.</div>
          <div style="display:flex;gap:.45rem;flex-wrap:wrap">
            <button type="button" class="btn sm" id="dim-open-atlas-w">Map Road Widths →</button>
            <button type="button" class="btn sm subtle" id="dim-open-atlas-l">Map Street Lengths →</button>
          </div>
        </div>
        <div class="cards" id="dim-kpi-cards"></div>

        <section id="dim-sec-countries">
          <h2>
            <span>Cross-Country Street Length vs. Street Width</span>
            <div class="seg-btns" id="dim-country-metric">
              <button type="button" data-cm="width" class="active">Mean Width (m)</button>
              <button type="button" data-cm="length">Med Length (m)</button>
              <button type="button" data-cm="p90">p90 Arterial (m)</button>
              <button type="button" data-cm="wide">Wide ≥14m (%)</button>
              <button type="button" data-cm="ratio">L/W Ratio</button>
              <button type="button" data-cm="footprint">Footprint (L×W)</button>
            </div>
          </h2>
          <div class="grid-2" style="margin-bottom:1rem">
            <section style="background:var(--surface2)">
              <h2 style="font-size:1.02rem"><span id="dim-cbar-title">Mean Road Width by Country</span></h2>
              <p class="muted" id="dim-cbar-sub"></p>
              <div style="max-height:460px;overflow-y:auto;padding-right:.25rem"><div class="chart-wrap med" id="cDimCountriesWrap" style="height:460px"><canvas id="cDimCountries"></canvas></div></div>
            </section>
            <section style="background:var(--surface2)">
              <h2 style="font-size:1.02rem"><span>Country Fingerprint — Length × Width</span></h2>
              <p class="muted">Overture median street length (X) vs Microsoft ML mean road width (Y). Dashed lines mark cross-country medians.</p>
              <div class="chart-wrap med" style="height:460px"><canvas id="cDimCountryScatter"></canvas></div>
            </section>
          </div>
          <h3>Country Length &amp; Width Comparison Table <span class="muted" style="font-weight:400">(click any country row to focus)</span></h3>
          <div class="table-wrap" style="max-height:380px">
            <table>
              <thead><tr>
                <th>Country</th>
                <th class="num-col" title="Cities (Microsoft ML width coverage %)">Cities (Cov%)</th>
                <th class="num-col">Med Len</th>
                <th class="num-col">Mean Len</th>
                <th class="num-col">Mean Width</th>
                <th class="num-col">p25–p90 Spread</th>
                <th class="num-col">Wide ≥14m %</th>
                <th class="num-col" title="Median street length / mean road width">L/W Ratio</th>
                <th class="num-col" title="Median street length × mean road width">Footprint</th>
                <th class="num-col" title="Spearman correlation between median street length and mean road width">ρ(Len, W)</th>
                <th>Widest City</th>
                <th>Narrowest City</th>
                <th>Longest-St City</th>
              </tr></thead>
              <tbody id="dim-country-table-body"></tbody>
            </table>
          </div>
        </section>

        <section id="dim-sec-explore">
          <h2>City-Level Length × Width Explorer &amp; Width Spread</h2>
          <div class="grid-2">
            <section style="background:var(--surface2)">
              <h2 style="font-size:1.02rem">
                <span>City Scatter Explorer</span>
                <div class="seg-btns" id="dim-scatter-toggle">
                  <button type="button" data-ds="len_width" class="active">Length × Width</button>
                  <button type="button" data-ds="width_rarity">Width × Rarity</button>
                  <button type="button" data-ds="width_founded">Width × Founded</button>
                  <button type="button" data-ds="width_density">Width × Density</button>
                  <button type="button" data-ds="width_lat">Width × |Lat|</button>
                </div>
              </h2>
              <p class="muted" id="dim-scatter-sub"></p>
              <div class="chart-wrap med" style="height:420px"><canvas id="cDimScatter"></canvas></div>
            </section>

            <section style="background:var(--surface2)">
              <h2 style="font-size:1.02rem"><span id="dim-dist-title">Width Distribution (p25 → Mean → p90)</span></h2>
              <p class="muted" id="dim-dist-sub"></p>
              <div style="max-height:420px;overflow-y:auto;padding-right:.25rem"><div class="chart-wrap med" id="cDimDistWrap" style="height:420px"><canvas id="cDimDist"></canvas></div></div>
            </section>
          </div>
        </section>

        <div class="grid-2" id="dim-sec-rank">
          <section>
            <h2>
              <span id="dim-rw-title">Widest Streets (Microsoft ML)</span>
              <div class="seg-btns" id="dim-rw-toggle">
                <button type="button" data-rw="widest" class="active">Widest</button>
                <button type="button" data-rw="narrowest">Narrowest</button>
                <button type="button" data-rw="p90">p90 Arterial</button>
                <button type="button" data-rw="wide_pct">Wide ≥14m %</button>
              </div>
            </h2>
            <p class="muted" id="dim-rw-sub"></p>
            <div class="chart-wrap tall"><canvas id="cDimRankWidth"></canvas></div>
          </section>

          <section>
            <h2>
              <span id="dim-rl-title">Longest Streets (Overture Data)</span>
              <div class="seg-btns" id="dim-rl-toggle">
                <button type="button" data-rl="longest" class="active">Longest</button>
                <button type="button" data-rl="shortest">Shortest</button>
                <button type="button" data-rl="lw_ratio">Highest L/W</button>
                <button type="button" data-rl="footprint">Footprint L×W</button>
              </div>
            </h2>
            <p class="muted" id="dim-rl-sub"></p>
            <div class="chart-wrap tall"><canvas id="cDimRankLength"></canvas></div>
          </section>
        </div>

        <section id="dim-sec-profile">
          <h2><span id="dim-prof-title">Road Width Quantile Profile</span></h2>
          <p class="muted">Side-by-side comparison of narrow residential streets (<code>p25</code>), length-weighted city averages, and wide arterial corridors (<code>p90</code>).</p>
          <div class="chart-wrap med" style="height:350px;margin-bottom:1rem"><canvas id="cDimProfile"></canvas></div>
          <div class="grid-2" style="margin-bottom:0">
            <div class="method-box">
              <h3>Street Length (Overture Maps) &amp; Road Width (Microsoft ML)</h3>
              <ol>
                <li><strong>Street Length (Overture Maps / OSM):</strong> Computed per normalized urban street across urban road classes, applying a <strong>0.5× correction</strong> on one-way divided arterials.</li>
                <li><strong>Street Width (Microsoft ML Road Detections, drop <code>${esc(SUMMARY.ms_road_detections_drop || '2025.04.28')}</code>):</strong> Uses Microsoft's aerial-imagery-estimated <code>WidthMeters</code> attribute, joined inside Overture city boundaries and restricted to active <strong>250m × 250m urban-core cells</strong> (≥300m road or ≥4 segments).</li>
                <li><strong>City Aggregates:</strong> Length-weighted <strong>Mean Width</strong>, segment <strong>Median</strong>, <strong>p25–p90</strong> quantiles, and <strong>Wide Roads ≥14m (%)</strong>.</li>
              </ol>
            </div>
            <div class="method-box">
              <h3>Model Notes, Latitude Floor &amp; ODbL Attribution</h3>
              <ul>
                <li><strong>Zoom-17 Pixel Resolution Floor:</strong> Microsoft's semantic segmentation ran on Bing Maps Z17 imagery (~1.19 m/px at the equator, scaling as <code>cos(lat)</code>) with a ~7-pixel minimum floor — so minimum widths shift smoothly with latitude (~4.2m at 60°N vs ~7.1m at 32°N vs ~8.0m at 15°S). Inspect directly in <em>Width × |Lat|</em> above.</li>
                <li><strong>Coverage Gaps &amp; Road Classes:</strong> Parts of Switzerland (81.5% cov) have upstream Bing imagery gaps; Microsoft's published files omit functional road classes.</li>
                <li><strong>License (ODbL-1.0):</strong> Contains road detections from Microsoft, mined from Bing Maps imagery, licensed under ODbL.</li>
              </ul>
            </div>
          </div>
        </section>`;

      document.getElementById('dim-open-atlas-w').onclick = () => openAtlasWithLayer('width');
      document.getElementById('dim-open-atlas-l').onclick = () => openAtlasWithLayer('length');
      document.querySelectorAll('#dim-country-metric button').forEach(b => {
        b.onclick = () => {
          DIM_COUNTRY_METRIC = b.dataset.cm;
          document.querySelectorAll('#dim-country-metric button').forEach(x => x.classList.toggle('active', x === b));
          renderDimCountrySection();
        };
      });
      document.querySelectorAll('#dim-scatter-toggle button').forEach(b => {
        b.onclick = () => {
          DIM_SCATTER_MODE = b.dataset.ds;
          document.querySelectorAll('#dim-scatter-toggle button').forEach(x => x.classList.toggle('active', x === b));
          renderDimExploreSection();
        };
      });
      document.querySelectorAll('#dim-rw-toggle button').forEach(b => {
        b.onclick = () => {
          DIM_RW_MODE = b.dataset.rw;
          document.querySelectorAll('#dim-rw-toggle button').forEach(x => x.classList.toggle('active', x === b));
          renderDimRankCharts();
        };
      });
      document.querySelectorAll('#dim-rl-toggle button').forEach(b => {
        b.onclick = () => {
          DIM_RL_MODE = b.dataset.rl;
          document.querySelectorAll('#dim-rl-toggle button').forEach(x => x.classList.toggle('active', x === b));
          renderDimRankCharts();
        };
      });
    },
    render() {
      renderDimKpis();
      renderDimCountrySection();
      renderDimExploreSection();
      renderDimRankCharts();
      renderQuantileProfile();
    }
  };
})();
