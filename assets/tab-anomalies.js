/* Tab 8: Anomalies & Commemoration Prestige — Street Length × Microsoft ML Road Width, Structural Divides, City Outliers & ML Audit */

(function () {
  let ANOM_CC = 'IL';              // 'IL' | 'IT' | 'BY'
  let ANOM_ACTIVE_CATS = null;     // Set<string> initialized per country
  let ANOM_SPOT_MODE = 'long_narrow'; // 'long_narrow' | 'short_wide' | 'high_variance' | 'long_wide'
  let ANOM_CAT_METRIC = 'len';     // 'len' | 'width' | 'art'
  let ANOM_STRUCT_MODE = 'boulevard'; // 'boulevard' | 'size_rarity' | 'width_dev' | 'lw_paradox' | 'borders' | 'numbered'
  let ANOM_CROSS_MODE = 'wikidata'; // 'wikidata' | 'raw'

  const PRESTIGE_OVERLAY_PLUGIN = {
    id: 'prestigeOverlay',
    beforeDatasetsDraw(chart) {
      const { ctx, chartArea, scales: { x, y } } = chart;
      const ref = chart.config.options._prestigeRef;
      if (!ref || !x || !y || !chartArea) return;
      const mx = x.getPixelForValue(ref.medLen);
      const my = y.getPixelForValue(ref.medW);
      if (!isFinite(mx) || !isFinite(my)) return;

      ctx.save();
      // Subtle tint for bottom-left "Symbolic / Short & Narrow" anomaly quadrant
      if (mx > chartArea.left && chartArea.bottom > my) {
        ctx.fillStyle = 'rgba(244, 63, 94, 0.08)';
        ctx.fillRect(chartArea.left, my, Math.max(0, mx - chartArea.left), Math.max(0, chartArea.bottom - my));
      }
      // Subtle tint for top-right "Grand State Boulevard" quadrant
      if (chartArea.right > mx && my > chartArea.top) {
        ctx.fillStyle = 'rgba(59, 130, 246, 0.06)';
        ctx.fillRect(mx, chartArea.top, Math.max(0, chartArea.right - mx), Math.max(0, my - chartArea.top));
      }
      // Dashed median lines
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.42)';
      ctx.lineWidth = 1.1;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(mx, chartArea.top); ctx.lineTo(mx, chartArea.bottom);
      ctx.moveTo(chartArea.left, my); ctx.lineTo(chartArea.right, my);
      ctx.stroke();
      ctx.setLineDash([]);

      // Quadrant titles
      ctx.font = '600 10.5px system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillStyle = 'rgba(251, 113, 133, 0.9)';
      ctx.fillText(`Symbolic / Short & Narrow (<${ref.medLen}m, <${ref.medW}m)`, chartArea.left + 8, chartArea.bottom - 10);
      ctx.fillStyle = 'rgba(143, 161, 188, 0.78)';
      ctx.fillText('Short & Wide (Squares / Hubs)', chartArea.left + 8, chartArea.top + 14);
      ctx.textAlign = 'right';
      ctx.fillStyle = 'rgba(147, 197, 253, 0.88)';
      ctx.fillText('Grand State Corridors (Long & Wide)', chartArea.right - 8, chartArea.top + 14);
      ctx.fillStyle = 'rgba(143, 161, 188, 0.78)';
      ctx.fillText('Long & Narrow (Older Quarters)', chartArea.right - 8, chartArea.bottom - 10);
      ctx.restore();
    },
    afterDatasetsDraw(chart) {
      const { ctx, chartArea } = chart;
      if (!chartArea) return;
      ctx.save();
      ctx.font = '600 10.5px system-ui, sans-serif';
      ctx.textBaseline = 'middle';

      const placed = [];
      const pad = 4;
      const tryPlace = (text, x0, y0, align, color) => {
        const w = ctx.measureText(text).width;
        const h = 12;
        const bx = align === 'right' ? x0 - w : x0;
        const by = y0 - h / 2;
        if (bx < chartArea.left + 2 || bx + w > chartArea.right - 2 || by < chartArea.top + 14 || by + h > chartArea.bottom - 14) {
          return false;
        }
        for (const p of placed) {
          if (bx < p.x1 + pad && bx + w + pad > p.x0 && by < p.y1 + pad && by + h + pad > p.y0) {
            return false;
          }
        }
        placed.push({ x0: bx, y0: by, x1: bx + w, y1: by + h });
        ctx.textAlign = align;
        ctx.fillStyle = '#0b111b';
        ctx.fillText(text, x0 + 1, y0 + 1);
        ctx.fillStyle = color;
        ctx.fillText(text, x0, y0);
        return true;
      };

      const candidates = [];
      chart.data.datasets.forEach((ds, dsIdx) => {
        const meta = chart.getDatasetMeta(dsIdx);
        if (!meta || meta.hidden) return;
        meta.data.forEach((pt, i) => {
          const raw = ds.data[i];
          if (raw && raw.item && raw.item.highlight) {
            candidates.push({ pt, raw, r: pt.options?.radius || 6 });
          }
        });
      });

      // Draw largest/highest-priority icons first with collision-free offsets
      candidates.sort((a, b) => Math.abs(b.raw.item.width_delta_m) + Math.log10(b.raw.item.len_m) - (Math.abs(a.raw.item.width_delta_m) + Math.log10(a.raw.item.len_m)));
      const midX = (chartArea.left + chartArea.right) / 2;
      for (const { pt, raw, r } of candidates) {
        const lbl = raw.shortLabel || raw.item.en_name || raw.item.name;
        const preferRightSide = pt.x < midX;
        const offsets = preferRightSide
          ? [[r + 5, 0, 'left'], [-r - 5, 0, 'right'], [r + 5, -12, 'left'], [r + 5, 12, 'left']]
          : [[-r - 5, 0, 'right'], [r + 5, 0, 'left'], [-r - 5, -12, 'right'], [-r - 5, 12, 'right']];
        for (const [dx, dy, align] of offsets) {
          if (tryPlace(lbl, pt.x + dx, pt.y + dy, align, '#e8eef6')) break;
        }
      }
      ctx.restore();
    }
  };

  const REF_ONE_PLUGIN = {
    id: 'refOneLine',
    afterDatasetsDraw(chart) {
      const { ctx, chartArea, scales: { x } } = chart;
      if (!x || !chartArea) return;
      const px = x.getPixelForValue(1.0);
      if (!isFinite(px) || px < chartArea.left || px > chartArea.right) return;
      ctx.save();
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.5)';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(px, chartArea.top);
      ctx.lineTo(px, chartArea.bottom);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(226, 232, 240, 0.78)';
      ctx.font = '600 10px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('1.0× City Median', px, chartArea.top + 11);
      ctx.restore();
    }
  };

  async function ensureAnomaliesLoaded() {
    if (ANOMALIES_DATA) return ANOMALIES_DATA;
    try {
      const r = await fetch('data/anomalies.json?t=' + Date.now());
      if (r.ok) ANOMALIES_DATA = await r.json();
    } catch (_) {
      ANOMALIES_DATA = null;
    }
    return ANOMALIES_DATA;
  }

  function renderAnomKpis() {
    const el = document.getElementById('anom-kpi-cards');
    if (!el) return;
    const ilCats = ANOMALIES_DATA?.il_category_summary || [];
    const pms = ilCats.find(c => c.label.includes('PMs'));
    const women = ilCats.find(c => c.label.includes('Women'));
    const ratio = (pms && women && women.med_len_m > 0) ? (pms.med_len_m / women.med_len_m).toFixed(1) : '3.6';
    const ilDiv = (ANOMALIES_DATA?.international_divide || []).find(d => d.code === 'IL');
    const byDiv = (ANOMALIES_DATA?.international_divide || []).find(d => d.code === 'BY');
    const totMatchedSegs = Object.values(ANOMALIES_DATA?.prestige_countries || {}).reduce((s, o) => s + (o.total_segments || 0), 0);
    const topUni = (THEMES_DATA?.universal_concepts || [])[0];
    const topRaw = (ANOMALIES_DATA?.cross_border_cliches || [])[0];
    const crossNum = topUni ? `${topUni.n_countries} Countries` : `${topRaw?.n_countries || 17} Countries`;
    const crossLbl = topUni
      ? `Top Wikidata Concept (${topUni.label} · ${fmt(topUni.total_cities)} cities)`
      : 'Top Pan-International Street Cliché (Flora · Nova · Iris)';

    el.innerHTML = `
      <div class="card"><div class="num amber">${ratio}×</div><div class="label">IL PMs vs Women Median Length (${pms?.med_len_m || 693}m vs ${women?.med_len_m || 193}m)</div></div>
      <div class="card"><div class="num" style="color:#f43f5e">${women?.med_width_m?.toFixed(2) || '12.45'}m</div><div class="label">IL Women Road Width (-0.26m below city; ${women?.art_pct ?? 8}% arterial)</div></div>
      <div class="card"><div class="num">${ilDiv ? ilDiv.ratio_gap.toFixed(1) + '×' : '8.6×'}</div><div class="label">IL Extreme Split (Ben-Gurion 4.65× vs NILI 0.54×)</div></div>
      <div class="card"><div class="num cyan">${byDiv ? byDiv.ratio_gap.toFixed(1) + '×' : '5.8×'}</div><div class="label">Belarus Ideology Chasm (Soviet St 1.8km vs Chekhov 338m)</div></div>
      <div class="card"><div class="num green">${fmt(totMatchedSegs || 1723651)}</div><div class="label">Overture × MS ML Segments Matched (IL · IT · BY)</div></div>
      <div class="card"><div class="num purple">${crossNum}</div><div class="label">${crossLbl}</div></div>`;
  }

  function renderPrestigeSection() {
    const data = ANOMALIES_DATA?.prestige_countries?.[ANOM_CC];
    if (!data) return;

    if (!ANOM_ACTIVE_CATS || !data.categories_meta.some(c => ANOM_ACTIVE_CATS.has(c.id))) {
      ANOM_ACTIVE_CATS = new Set(data.categories_meta.map(c => c.id));
    }

    document.getElementById('anom-prestige-desc').textContent =
      `${data.description} (${fmt(data.total_segments)} segments, ${data.match_pct}% Microsoft ML match · country street median ${data.med_len_m}m × ${data.med_width_m}m)`;

    // Category filter pills
    const pillsEl = document.getElementById('anom-cat-pills');
    pillsEl.innerHTML = data.categories_meta.map(c => {
      const on = ANOM_ACTIVE_CATS.has(c.id);
      return `<button type="button" class="chip btn-chip ${on ? '' : 'common'}" data-cat="${esc(c.id)}" style="background:${on ? c.color + '28' : 'rgba(148,163,184,0.1)'};color:${on ? c.color : '#64748b'};border:1px solid ${on ? c.color + '66' : 'var(--border)'}">● ${esc(c.label)}</button>`;
    }).join('');
    pillsEl.querySelectorAll('[data-cat]').forEach(b => {
      b.onclick = () => {
        const cid = b.dataset.cat;
        if (ANOM_ACTIVE_CATS.has(cid)) {
          if (ANOM_ACTIVE_CATS.size > 1) ANOM_ACTIVE_CATS.delete(cid);
        } else {
          ANOM_ACTIVE_CATS.add(cid);
        }
        renderPrestigeSection();
      };
    });

    // Build Chart.js bubble datasets by category
    const rScale = ANOM_CC === 'IT' ? 0.38 : 1.05;
    const catMap = Object.fromEntries(data.categories_meta.map(c => [c.id, c]));
    const datasets = data.categories_meta
      .filter(c => ANOM_ACTIVE_CATS.has(c.id))
      .map(c => {
        const pts = data.items
          .filter(it => it.cat === c.id)
          .map(it => ({
            x: it.len_m,
            y: it.width_m,
            r: Math.max(4.5, Math.min(18, 3.2 + Math.sqrt(it.n) * rScale)),
            item: it,
            shortLabel: ANOM_CC === 'IL' ? it.name : (ANOM_CC === 'BY' ? it.en_name.replace(/ St$/, '') : it.en_name.replace(/^Via |^Corso |^Viale /, ''))
          }));
        return {
          label: c.label,
          data: pts,
          backgroundColor: c.color + 'bb',
          borderColor: ctx => ctx.raw?.item?.highlight ? '#e8eef6' : c.color,
          borderWidth: ctx => ctx.raw?.item?.highlight ? 1.4 : 0.9,
          hoverBorderColor: '#ffffff',
          hoverBorderWidth: 2
        };
      });

    destroyChart('anomPrestige');
    CHARTS.anomPrestige = new Chart(document.getElementById('cAnomPrestige'), {
      type: 'bubble',
      data: { datasets },
      plugins: [PRESTIGE_OVERLAY_PLUGIN],
      options: {
        responsive: true,
        maintainAspectRatio: false,
        _prestigeRef: { medLen: data.med_len_m, medW: data.med_width_m },
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: ctx => {
                const it = ctx.raw.item;
                const dSign = it.width_delta_m >= 0 ? `+${it.width_delta_m.toFixed(2)}` : it.width_delta_m.toFixed(2);
                const lbl = it.en_name && it.en_name !== it.name ? `${it.name} (${it.en_name})` : it.name;
                const lines = [
                  `${lbl} · ${it.n}/${data.cities_count} cities`,
                  `Length: ${fmt(it.len_m)}m (${it.rel_len}× city median) · Width: ${it.width_m.toFixed(2)}m (${dSign}m vs city)`,
                  `Arterial class: ${it.art_pct}% (${catMap[it.cat]?.label || it.cat})`
                ];
                if (it.note) lines.push(`Note: ${it.note}`);
                return lines;
              }
            }
          }
        },
        scales: {
          x: {
            type: 'logarithmic',
            min: ANOM_CC === 'BY' ? 140 : 60,
            max: ANOM_CC === 'BY' ? 2800 : 1800,
            title: { display: true, text: 'Overture Median Street Length (m, log scale)', color: '#8fa1bc' },
            ticks: {
              color: '#8fa1bc',
              callback: v => [70, 100, 150, 200, 300, 500, 750, 1000, 1500, 2000].includes(v) ? (v >= 1000 ? (v / 1000).toFixed(1) + 'km' : v + 'm') : ''
            },
            grid: { color: '#243247' }
          },
          y: {
            title: { display: true, text: 'Microsoft ML Mean Width on Street Segments (m)', color: '#8fa1bc' },
            ticks: { color: '#8fa1bc', callback: v => v + 'm' },
            grid: { color: '#243247' }
          }
        }
      }
    });

    // Left table: Short & Narrow widely commemorated names
    const snEl = document.getElementById('anom-short-narrow-body');
    const snRows = data.asymmetric?.short_narrow || [];
    snEl.innerHTML = snRows.map(r => `
      <tr>
        <td><strong>${esc(r.name)}</strong></td>
        <td class="num-col">${fmt(r.n)}</td>
        <td class="num-col"><span class="badge red">${fmt(r.len_m)}m</span> <span class="muted">(${r.rel_len}×)</span></td>
        <td class="num-col">${r.width_m.toFixed(2)}m <span class="${r.width_delta_m < 0 ? 'neg' : 'muted'}">(${r.width_delta_m >= 0 ? '+' : ''}${r.width_delta_m.toFixed(2)}m)</span></td>
        <td class="num-col">${r.art_pct}%</td>
      </tr>`).join('');

    // Right table: Asymmetric paradoxes
    renderSpotRightTable(data);
  }

  function renderSpotRightTable(data) {
    const btnsWrap = document.getElementById('anom-spot-toggle');
    const isIL = ANOM_CC === 'IL';
    if (!isIL && !['short_narrow', 'long_wide'].includes(ANOM_SPOT_MODE)) {
      ANOM_SPOT_MODE = 'long_wide';
    }
    const opts = isIL
      ? [
          ['long_narrow', 'Long & Narrow'],
          ['short_wide', 'Short & Wide'],
          ['high_variance', 'Extreme Variance'],
          ['long_wide', 'Grand Boulevards']
        ]
      : [
          ['long_wide', 'Grand Boulevards'],
          ['short_narrow', 'Shortest & Narrowest']
        ];
    if (!opts.some(o => o[0] === ANOM_SPOT_MODE)) ANOM_SPOT_MODE = opts[0][0];

    btnsWrap.innerHTML = opts.map(([id, lbl]) =>
      `<button type="button" data-spot="${id}" class="${ANOM_SPOT_MODE === id ? 'active' : ''}">${lbl}</button>`
    ).join('');
    btnsWrap.querySelectorAll('[data-spot]').forEach(b => {
      b.onclick = () => {
        ANOM_SPOT_MODE = b.dataset.spot;
        renderSpotRightTable(ANOMALIES_DATA.prestige_countries[ANOM_CC]);
      };
    });

    const thead = document.getElementById('anom-spot-head');
    const tbody = document.getElementById('anom-spot-body');
    const rows = data.asymmetric?.[ANOM_SPOT_MODE] || [];

    if (ANOM_SPOT_MODE === 'high_variance') {
      thead.innerHTML = `<tr><th>Street</th><th class="num-col">Cities</th><th class="num-col">Min → Max</th><th class="num-col">CV</th><th>Shortest / Longest City</th></tr>`;
      tbody.innerHTML = rows.map(r => `
        <tr>
          <td><strong>${esc(r.name)}</strong></td>
          <td class="num-col">${r.n}</td>
          <td class="num-col">${fmt(r.min_m)}m → <strong>${fmt(r.max_m)}m</strong></td>
          <td class="num-col"><span class="badge purple">${r.cv.toFixed(2)}</span></td>
          <td class="muted">${esc(r.min_city)} vs ${esc(r.max_city)}</td>
        </tr>`).join('');
    } else {
      thead.innerHTML = `<tr><th>Street / Theme</th><th class="num-col">Cities</th><th class="num-col">Med Length</th><th class="num-col">MS Width</th><th class="num-col">Art %</th></tr>`;
      tbody.innerHTML = rows.map(r => {
        const lbl = r.en_name && r.en_name !== r.name ? `${esc(r.name)} <span class="muted">(${esc(r.en_name)})</span>` : esc(r.name);
        return `<tr>
          <td><strong>${lbl}</strong></td>
          <td class="num-col">${fmt(r.n)}</td>
          <td class="num-col">${fmt(r.len_m)}m <span class="muted">(${r.rel_len}×)</span></td>
          <td class="num-col">${r.width_m.toFixed(2)}m <span class="${r.width_delta_m >= 0 ? 'pos' : 'neg'}">(${r.width_delta_m >= 0 ? '+' : ''}${r.width_delta_m.toFixed(2)}m)</span></td>
          <td class="num-col">${r.art_pct}%</td>
        </tr>`;
      }).join('');
    }
  }

  function renderCategoriesSection() {
    const ilCats = ANOMALIES_DATA?.il_category_summary || [];
    const metricCfg = {
      len: { title: 'Median Street Length (m)', val: r => r.med_len_m, tick: v => v + 'm', fmtV: r => `${fmt(r.med_len_m)}m (width ${r.med_width_m}m, ${r.art_pct}% arterial)` },
      width: { title: 'Median Road Width (m, MS ML)', val: r => r.med_width_m, tick: v => v + 'm', fmtV: r => `${r.med_width_m.toFixed(2)}m (${r.med_width_delta_m >= 0 ? '+' : ''}${r.med_width_delta_m.toFixed(2)}m vs city, len ${r.med_len_m}m)` },
      art: { title: 'Arterial Road Share (%)', val: r => r.art_pct, tick: v => v + '%', fmtV: r => `${r.art_pct}% primary/secondary/tertiary` }
    }[ANOM_CAT_METRIC];

    destroyChart('anomCats');
    CHARTS.anomCats = new Chart(document.getElementById('cAnomCats'), {
      type: 'bar',
      data: {
        labels: ilCats.map(r => `${r.label} (${r.sample_names})`),
        datasets: [{
          label: metricCfg.title,
          data: ilCats.map(metricCfg.val),
          backgroundColor: ilCats.map(r => r.color + 'd0'),
          borderRadius: 5
        }]
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: { callbacks: { label: ctx => ' ' + metricCfg.fmtV(ilCats[ctx.dataIndex]) } }
        },
        scales: {
          x: {
            beginAtZero: ANOM_CAT_METRIC !== 'width',
            min: ANOM_CAT_METRIC === 'width' ? 11.5 : 0,
            ticks: { color: '#8fa1bc', callback: metricCfg.tick },
            grid: { color: '#243247' }
          },
          y: { ticks: { color: '#e8eef6', font: { size: 11.5 } }, grid: { display: false } }
        }
      }
    });

    const intl = ANOMALIES_DATA?.international_divide || [];
    destroyChart('anomIntl');
    CHARTS.anomIntl = new Chart(document.getElementById('cAnomIntl'), {
      type: 'bar',
      data: {
        labels: intl.map(d => `${d.country} (${d.cities})`),
        datasets: [
          { label: 'Cultural / Women / Short Icons (× city med)', data: intl.map(d => d.low_rel), backgroundColor: 'rgba(244, 63, 94, 0.85)', borderRadius: 4 },
          { label: 'State / Political / Royal Corridors (× city med)', data: intl.map(d => d.high_rel), backgroundColor: 'rgba(59, 130, 246, 0.85)', borderRadius: 4 }
        ]
      },
      plugins: [REF_ONE_PLUGIN],
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { labels: { color: '#e8eef6', boxWidth: 11 } },
          tooltip: {
            callbacks: {
              label: ctx => {
                const d = intl[ctx.dataIndex];
                return ctx.datasetIndex === 0
                  ? ` Short icons: ${d.low_rel}× city med — ${d.low_label}`
                  : ` Grand corridors: ${d.high_rel}× city med — ${d.high_label} (${d.ratio_gap}× gap)`;
              }
            }
          }
        },
        scales: {
          x: { beginAtZero: true, max: 5.2, ticks: { color: '#8fa1bc', callback: v => v + '×' }, grid: { color: '#243247' } },
          y: { ticks: { color: '#e8eef6', font: { size: 11.5 } }, grid: { display: false } }
        }
      }
    });
  }

  function renderStructuralOutliers() {
    const pool = activeCities();
    const ctryMedW = {};
    for (const c of SUMMARY.countries) {
      if (c.median_mean_width_m != null) ctryMedW[c.code] = c.median_mean_width_m;
    }

    const renderListTable = (targetEl, title, sub, headers, rowsHtml) => {
      targetEl.innerHTML = `
        <h3 style="margin-top:0">${title}</h3>
        <p class="muted" style="margin-bottom:.65rem">${sub}</p>
        <div class="table-wrap" style="max-height:380px">
          <table>
            <thead><tr>${headers.map(h => `<th class="${h[1] ? 'num-col' : ''}">${h[0]}</th>`).join('')}</tr></thead>
            <tbody>${rowsHtml || '<tr><td colspan="4" class="muted">No cities match the current global filter.</td></tr>'}</tbody>
          </table>
        </div>`;
      targetEl.querySelectorAll('tr[data-city-id]').forEach(tr => {
        tr.onclick = () => {
          const city = ALL_CITIES_FLAT.find(c => c.id === tr.dataset.cityId) || (CITY_CACHE[ACTIVE_COUNTRY] || []).find(c => c.id === tr.dataset.cityId);
          if (city) openCityModal(city);
        };
      });
    };

    const leftEl = document.getElementById('anom-struct-left');
    const rightEl = document.getElementById('anom-struct-right');

    if (ANOM_STRUCT_MODE === 'boulevard') {
      const g = pool.filter(d => d.cliche_gap != null && d.streets >= Math.max(100, MIN_STREETS));
      const neg = [...g].sort((a, b) => a.cliche_gap - b.cliche_gap).slice(0, 12);
      const pos = [...g].sort((a, b) => b.cliche_gap - a.cliche_gap).slice(0, 12);
      const makeRows = list => list.map(d => `<tr data-city-id="${esc(d.id)}">
        <td><strong>${esc(d.name)}</strong> ${countryBadge(d.country)}</td>
        <td class="num-col ${d.cliche_gap < 0 ? 'neg' : 'pos'}">${d.cliche_gap >= 0 ? '+' : ''}${d.cliche_gap.toFixed(1)}%</td>
        <td class="num-col">${d.rarity_mean_sqrt.toFixed(1)}% → ${d.rarity_len_sqrt.toFixed(1)}%</td>
        <td class="num-col">${fmt(d.streets)}</td>
      </tr>`).join('');
      renderListTable(leftEl, 'Inverted Boulevard Cities (Long Roads More Unique)', 'Mountain & coastal hubs whose short core uses national heroes while long rural arterials carry unique local toponyms.', [['City', 0], ['Gap', 1], ['Count → Len', 1], ['Streets', 1]], makeRows(neg));
      renderListTable(rightEl, 'Extreme Boulevard-Cliché Cities (Long Roads Hyper-Generic)', 'Cities where major corridors repeat common national names while side streets retain exclusive names.', [['City', 0], ['Gap', 1], ['Count → Len', 1], ['Streets', 1]], makeRows(pos));
    } else if (ANOM_STRUCT_MODE === 'size_rarity') {
      const big = pool.filter(d => d.streets >= 800).sort((a, b) => a.exclusive_pct - b.exclusive_pct).slice(0, 12);
      const small = pool.filter(d => d.streets >= MIN_STREETS && d.streets <= 300).sort((a, b) => b.exclusive_pct - a.exclusive_pct).slice(0, 12);
      renderListTable(leftEl, 'Giant Cities with Shockingly Generic Names (≥800 sts)', 'Large cities & boroughs with 1,000+ streets yet fewer than 15% exclusive street names.', [['City', 0], ['Excl %', 1], ['Streets', 1], ['Rarity', 1]],
        big.map(d => `<tr data-city-id="${esc(d.id)}"><td><strong>${esc(d.name)}</strong> ${countryBadge(d.country)}</td><td class="num-col"><span class="badge red">${d.exclusive_pct.toFixed(1)}%</span></td><td class="num-col">${fmt(d.streets)}</td><td class="num-col">${meanOf(d).toFixed(1)}%</td></tr>`).join(''));
      renderListTable(rightEl, 'Small Towns with Hyper-Original Names (≤300 sts)', 'Compact municipalities preserving 83–90% exclusive hyper-local street names.', [['City', 0], ['Excl %', 1], ['Streets', 1], ['Rarity', 1]],
        small.map(d => `<tr data-city-id="${esc(d.id)}"><td><strong>${esc(d.name)}</strong> ${countryBadge(d.country)}</td><td class="num-col"><span class="badge green">${d.exclusive_pct.toFixed(1)}%</span></td><td class="num-col">${fmt(d.streets)}</td><td class="num-col">${meanOf(d).toFixed(1)}%</td></tr>`).join(''));
    } else if (ANOM_STRUCT_MODE === 'width_dev') {
      const w = pool.filter(d => d.mean_width_m != null && ctryMedW[d.country] != null && d.streets >= Math.max(80, MIN_STREETS))
        .map(d => ({ d, dev: d.mean_width_m - ctryMedW[d.country], cm: ctryMedW[d.country] }));
      const hi = [...w].sort((a, b) => b.dev - a.dev).slice(0, 12);
      const lo = [...w].sort((a, b) => a.dev - b.dev).slice(0, 12);
      renderListTable(leftEl, 'Widest Relative to Own Country Median', 'Controls for the Z17 latitude floor (~7px) by measuring deviation vs each city\'s national baseline.', [['City', 0], ['Width', 1], ['vs Country', 1], ['Wide ≥14m', 1]],
        hi.map(({ d, dev, cm }) => `<tr data-city-id="${esc(d.id)}"><td><strong>${esc(d.name)}</strong> ${countryBadge(d.country)}</td><td class="num-col"><strong>${d.mean_width_m.toFixed(2)}m</strong></td><td class="num-col pos">+${dev.toFixed(2)}m <span class="muted">(${cm.toFixed(1)}m)</span></td><td class="num-col">${d.wide_road_pct?.toFixed(1) ?? '—'}%</td></tr>`).join(''));
      renderListTable(rightEl, 'Narrowest Relative to Own Country Median', 'Arctic, historic & tight-grid cities dramatically narrower than national road peers.', [['City', 0], ['Width', 1], ['vs Country', 1], ['Wide ≥14m', 1]],
        lo.map(({ d, dev, cm }) => `<tr data-city-id="${esc(d.id)}"><td><strong>${esc(d.name)}</strong> ${countryBadge(d.country)}</td><td class="num-col"><strong>${d.mean_width_m.toFixed(2)}m</strong></td><td class="num-col neg">${dev.toFixed(2)}m <span class="muted">(${cm.toFixed(1)}m)</span></td><td class="num-col">${d.wide_road_pct?.toFixed(1) ?? '—'}%</td></tr>`).join(''));
    } else if (ANOM_STRUCT_MODE === 'lw_paradox') {
      const w = pool.filter(d => lwRatioOf(d) != null && d.streets >= Math.max(150, MIN_STREETS));
      const stubby = [...w].sort((a, b) => lwRatioOf(a) - lwRatioOf(b)).slice(0, 12);
      const narrowLong = [...w].sort((a, b) => lwRatioOf(b) - lwRatioOf(a)).slice(0, 12);
      renderListTable(leftEl, 'Short Yet Broad (Lowest L/W Ratio)', 'Dense Mediterranean/walled towns packing wide avenues or plazas into short street segments.', [['City', 0], ['Med Len', 1], ['Width', 1], ['L/W Ratio', 1]],
        stubby.map(d => `<tr data-city-id="${esc(d.id)}"><td><strong>${esc(d.name)}</strong> ${countryBadge(d.country)}</td><td class="num-col">${Math.round(d.median_street_m)}m</td><td class="num-col">${d.mean_width_m.toFixed(2)}m</td><td class="num-col"><span class="badge blue">${lwRatioOf(d).toFixed(1)}×</span></td></tr>`).join(''));
      renderListTable(rightEl, 'Long Yet Narrow (Highest L/W Ratio)', 'Sprawling Nordic lake/forest & Balkan municipalities with 1–4.5km streets at narrow cross-sections.', [['City', 0], ['Med Len', 1], ['Width', 1], ['L/W Ratio', 1]],
        narrowLong.map(d => `<tr data-city-id="${esc(d.id)}"><td><strong>${esc(d.name)}</strong> ${countryBadge(d.country)}</td><td class="num-col">${fmt(Math.round(d.median_street_m))}m</td><td class="num-col">${d.mean_width_m.toFixed(2)}m</td><td class="num-col"><span class="badge amber">${lwRatioOf(d).toFixed(0)}×</span></td></tr>`).join(''));
    } else if (ANOM_STRUCT_MODE === 'borders') {
      const b = pool.filter(d => d.built_share_pct != null && d.streets >= Math.max(150, MIN_STREETS));
      const lowB = [...b].sort((a, b2) => a.built_share_pct - b2.built_share_pct).slice(0, 12);
      const hiB = [...b].sort((a, b2) => b2.built_share_pct - a.built_share_pct).slice(0, 12);
      renderListTable(leftEl, 'Extreme Municipal Border Illusions (Lowest Built Share)', 'Amazonian, Arctic & rural municipalities whose administrative border spans 100×–2,000× their real built-up footprint.', [['City', 0], ['Built %', 1], ['Built km²', 1], ['Muni km²', 1]],
        lowB.map(d => `<tr data-city-id="${esc(d.id)}"><td><strong>${esc(d.name)}</strong> ${countryBadge(d.country)}</td><td class="num-col"><span class="badge amber">${d.built_share_pct.toFixed(1)}%</span></td><td class="num-col">${d.built_area_km2.toFixed(1)}</td><td class="num-col">${fmt(Math.round(d.muni_area_km2))}</td></tr>`).join(''));
      renderListTable(rightEl, 'Tightly Bounded Cities (Highest Built Share)', 'Dense urban municipalities filling nearly 100% of their administrative boundary.', [['City', 0], ['Built %', 1], ['Built km²', 1], ['Muni km²', 1]],
        hiB.map(d => `<tr data-city-id="${esc(d.id)}"><td><strong>${esc(d.name)}</strong> ${countryBadge(d.country)}</td><td class="num-col"><span class="badge green">${d.built_share_pct.toFixed(1)}%</span></td><td class="num-col">${d.built_area_km2.toFixed(1)}</td><td class="num-col">${fmt(Math.round(d.muni_area_km2))}</td></tr>`).join(''));
    } else {
      const nAll = pool.filter(d => (d.numbered_pct || 0) > 0 && d.streets >= Math.max(80, MIN_STREETS));
      const americasCodes = new Set(['US', 'CA', 'MX', 'NY', 'BZ', 'GT', 'HN', 'SV', 'NI', 'CR', 'PA', 'CU', 'DO', 'HT', 'PR', 'GP', 'MQ', 'JM', 'TT', 'BS', 'LC', 'KY', 'BR', 'AR', 'CO', 'PE', 'VE', 'CL', 'EC', 'BO', 'PY', 'UY', 'GY', 'SR', 'GF']);
      const nonAm = nAll.filter(d => !americasCodes.has(d.country)).sort((a, b) => b.numbered_pct - a.numbered_pct).slice(0, 12);
      const topAll = [...nAll].sort((a, b) => b.numbered_pct - a.numbered_pct).slice(0, 12);
      renderListTable(leftEl, 'Numbered Street Anomalies Outside the Americas', 'Cameroonian sector grids (Yaoundé), Iraqi/Bahraini numbered street grids (Sulaymaniyah, Baghdad, Erbil), and Turkish metropolitan districts (Bağcılar, Bornova, Adıyaman, Çukurova) relying heavily on numbered street systems.', [['City', 0], ['Num %', 1], ['Streets', 1], ['Excl %', 1]],
        nonAm.map(d => `<tr data-city-id="${esc(d.id)}"><td><strong>${esc(d.name)}</strong> ${countryBadge(d.country)}</td><td class="num-col"><span class="badge purple">${d.numbered_pct.toFixed(1)}%</span></td><td class="num-col">${fmt(d.streets)}</td><td class="num-col">${d.exclusive_pct.toFixed(1)}%</td></tr>`).join(''));
      renderListTable(rightEl, 'Global Numbered Grid Record Holders', 'Cities and planned estates with the highest share of numbered streets worldwide.', [['City', 0], ['Num %', 1], ['Streets', 1], ['Excl %', 1]],
        topAll.map(d => `<tr data-city-id="${esc(d.id)}"><td><strong>${esc(d.name)}</strong> ${countryBadge(d.country)}</td><td class="num-col"><strong>${d.numbered_pct.toFixed(1)}%</strong></td><td class="num-col">${fmt(d.streets)}</td><td class="num-col">${d.exclusive_pct.toFixed(1)}%</td></tr>`).join(''));
    }
  }

  function renderCrossBorderAndAudit() {
    const uni = THEMES_DATA?.universal_concepts || [];
    const useWiki = ANOM_CROSS_MODE === 'wikidata' && uni.length > 0;
    const themeColorMap = Object.fromEntries((THEMES_DATA?.themes_meta || []).map(t => [t.id, t.color]));
    const subEl = document.getElementById('anom-cross-sub');
    if (subEl) {
      subEl.textContent = useWiki
        ? `Cross-language universal concepts unified via Wikidata QIDs & morphological stems across all ${SUMMARY.total_countries} countries.`
        : `Top exact normalized street keys sharing identical orthography across countries (all ${SUMMARY.total_countries} search indices).`;
    }

    const cross = useWiki ? uni.slice(0, 16) : (ANOMALIES_DATA?.cross_border_cliches || []).slice(0, 16);
    destroyChart('anomCross');
    CHARTS.anomCross = new Chart(document.getElementById('cAnomCross'), {
      type: 'bar',
      data: {
        labels: cross.map(c => useWiki ? `${c.label} (${c.qid})` : c.label),
        datasets: [{
          label: useWiki ? 'Countries (Wikidata Unified)' : 'Countries Sharing Normalized Key',
          data: cross.map(c => c.n_countries),
          backgroundColor: cross.map((c, i) => useWiki
            ? (themeColorMap[c.theme] || '#3b82f6') + 'd8'
            : (i < 4 ? 'rgba(16, 185, 129, 0.85)' : 'rgba(59, 130, 246, 0.8)')),
          borderRadius: 4
        }]
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        onClick: (_, els) => {
          if (useWiki && els && els.length && typeof window.searchUniversalConcept === 'function') {
            window.searchUniversalConcept(cross[els[0].index].label);
          }
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: ctx => {
                const c = cross[ctx.dataIndex];
                if (useWiki) {
                  const ex = Object.entries(c.by_country || {}).slice(0, 5).map(([cc, v]) => `${cc}: ${v[0]}`).join(', ');
                  return ` ${c.n_countries} countries · ${fmt(c.total_cities)} cities (${ex})`;
                }
                return ` ${c.n_countries} countries · ${fmt(c.total_cities)} cities (${c.countries.slice(0, 10).join(', ')}${c.countries.length > 10 ? '…' : ''})`;
              }
            }
          }
        },
        scales: {
          x: { beginAtZero: true, max: useWiki ? SUMMARY.total_countries : 20, ticks: { color: '#8fa1bc', stepSize: useWiki ? 5 : 2 }, grid: { color: '#243247' } },
          y: { ticks: { color: '#e8eef6', font: { size: 11 } }, grid: { display: false } }
        }
      }
    });

    const audit = ANOMALIES_DATA?.ml_artifact_audit || [];
    const tb = document.getElementById('anom-audit-body');
    tb.innerHTML = audit.map(r => `
      <tr>
        <td><strong>${esc(r.name)}</strong> ${countryBadge(r.country)}</td>
        <td><span class="badge ${r.is_control ? 'green' : 'amber'}">${r.is_control ? 'Clean Control' : 'CNN Cleaned'}</span></td>
        <td class="num-col">${r.before_mean_w.toFixed(2)}m <span class="muted">(med ${r.before_med_w.toFixed(2)}m)</span></td>
        <td class="num-col"><strong>${r.after_mean_w != null ? r.after_mean_w.toFixed(2) + 'm' : '—'}</strong> <span class="muted">(med ${r.after_med_w != null ? r.after_med_w.toFixed(2) + 'm' : '—'})</span></td>
        <td class="num-col">${r.before_wide_pct.toFixed(1)}% → ${r.after_wide_pct != null ? r.after_wide_pct.toFixed(1) + '%' : '—'}</td>
        <td class="num-col">${fmt(r.before_segs)} → ${fmt(r.after_segs)}</td>
      </tr>`).join('');
  }

  TAB_RENDERERS.anomalies = {
    mount() {
      const panel = document.getElementById('tab-anomalies-panel');
      panel.innerHTML = `
        <div class="insight-banner">
          <span><strong>Commemoration Prestige &amp; Global Anomalies:</strong> Segment-level spatial joins between Overture street lengths and Microsoft Bing Maps ML road widths (<code>${esc(SUMMARY.ms_road_detections_drop || '2025.04.28')}</code>) reveal who gets grand boulevards vs short residential lanes—alongside structural city outliers and ML QA checks.</span>
          <div style="display:flex;gap:.45rem;flex-wrap:wrap">
            <button type="button" class="btn sm" id="anom-go-names">Search Streets →</button>
            <button type="button" class="btn sm subtle" id="anom-go-dim">Length × Width →</button>
          </div>
        </div>
        <div class="cards" id="anom-kpi-cards"></div>

        <section id="anom-sec-prestige">
          <h2>
            <span>Commemoration Prestige Matrix — Street Length × Microsoft ML Road Width</span>
            <div class="seg-btns" id="anom-prestige-cc">
              <button type="button" data-cc="IL" class="active">Israel (66 cities)</button>
              <button type="button" data-cc="IT">Italy (1,211 cities)</button>
              <button type="button" data-cc="BY">Belarus (83 cities)</button>
            </div>
          </h2>
          <p class="muted" id="anom-prestige-desc"></p>
          <div id="anom-cat-pills" style="display:flex;flex-wrap:wrap;gap:.35rem;margin:.55rem 0 .4rem"></div>
          <div class="chart-wrap" style="height:440px"><canvas id="cAnomPrestige"></canvas></div>

          <div class="grid-2" style="margin-top:1.1rem;margin-bottom:0">
            <section style="background:var(--surface2)">
              <h2 style="font-size:1.02rem"><span>Symbolic Commemoration: Widely Used, Yet Short &amp; Narrow</span></h2>
              <p class="muted">Recurring normalized names scoring lowest on composite relative length + road-width delta vs their own cities.</p>
              <div class="table-wrap" style="max-height:360px">
                <table>
                  <thead><tr><th>Street / Name</th><th class="num-col">Cities</th><th class="num-col">Med Length</th><th class="num-col">MS Width</th><th class="num-col">Art %</th></tr></thead>
                  <tbody id="anom-short-narrow-body"></tbody>
                </table>
              </div>
            </section>
            <section style="background:var(--surface2)">
              <h2 style="font-size:1.02rem">
                <span>Asymmetric Geometry &amp; Paradoxes</span>
                <div class="seg-btns" id="anom-spot-toggle"></div>
              </h2>
              <p class="muted">Switch views to inspect long-but-narrow historical quarters, wide roundabout plazas, or extreme city-to-city variance.</p>
              <div class="table-wrap" style="max-height:360px">
                <table>
                  <thead id="anom-spot-head"></thead>
                  <tbody id="anom-spot-body"></tbody>
                </table>
              </div>
            </section>
          </div>
        </section>

        <div class="grid-2" id="anom-sec-categories">
          <section>
            <h2>
              <span>Israel: Structural Divide by Category &amp; Gender</span>
              <div class="seg-btns" id="anom-cat-metric">
                <button type="button" data-cm="len" class="active">Med Length (m)</button>
                <button type="button" data-cm="width">MS Width (m)</button>
                <button type="button" data-cm="art">Arterial %</button>
              </div>
            </h2>
            <p class="muted">Commemorated women in Israel receive shorter &amp; narrower roads (<strong>193m · 12.45m · 8% art</strong>) than even flowers &amp; trees in road width, plus an <strong>era effect</strong> where pre-1970 planners gave wide corridors to founders while post-2000 figures (Rabbi Ovadia Yosef, Ilan Ramon, Naomi Shemer) inherit wider suburban arteries.</p>
            <div class="chart-wrap med" style="height:330px"><canvas id="cAnomCats"></canvas></div>
          </section>

          <section>
            <h2><span>The Universal Power vs. Culture / Women Chasm (6 Countries)</span></h2>
            <p class="muted">Relative street length (<code>street_len ÷ city_median</code>) comparing national political/religious corridors (blue) against literary, cultural, mythological &amp; women's streets (rose).</p>
            <div class="chart-wrap med" style="height:330px"><canvas id="cAnomIntl"></canvas></div>
          </section>
        </div>

        <section id="anom-sec-structural">
          <h2>
            <span>Global City &amp; Form Anomalies (${SUMMARY.total_countries} Countries · Filter-Responsive)</span>
            <div class="seg-btns" id="anom-struct-mode">
              <button type="button" data-sm="boulevard" class="active">Boulevard Gap</button>
              <button type="button" data-sm="size_rarity">Size vs Rarity</button>
              <button type="button" data-sm="width_dev">Width vs Country</button>
              <button type="button" data-sm="lw_paradox">L/W Paradoxes</button>
              <button type="button" data-sm="borders">Border Illusions</button>
              <button type="button" data-sm="numbered">Numbered Grids</button>
            </div>
          </h2>
          <p class="muted">Click any city row below to open its full radar &amp; street profile modal. Respects the sticky bar country, minimum-streets, and rarity-metric filters.</p>
          <div class="grid-2" style="margin-top:.7rem;margin-bottom:0">
            <div id="anom-struct-left"></div>
            <div id="anom-struct-right"></div>
          </div>
        </section>

        <div class="grid-2" id="anom-sec-crossborder">
          <section>
            <h2>
              <span>Global &amp; Cross-Border Street Clichés</span>
              <div class="seg-btns" id="anom-cross-mode">
                <button type="button" data-acm="wikidata" class="active">Wikidata Concepts</button>
                <button type="button" data-acm="raw">Raw Strings</button>
              </div>
            </h2>
            <p class="muted" id="anom-cross-sub">Cross-language universal concepts unified via Wikidata QIDs across all ${SUMMARY.total_countries} search indices.</p>
            <div class="chart-wrap med" style="height:400px"><canvas id="cAnomCross"></canvas></div>
          </section>

          <section>
            <h2><span>Microsoft ML Satellite-CNN Hallucination Audit</span></h2>
            <p class="muted">Scanning all ${fmt(SUMMARY.total_cities)} cities exposed 250m cells in central/northern Finland (<strong>Kajaani</strong>, <strong>Muurame</strong>, <strong>Jyväskylä</strong>) where Bing Maps CNN segmentation emitted dense 11m micro-segments saturated at 20–27m width over snow/forest. Our surgical filter excludes anomalous cells (<code>≥15 segs, med_w≥20m, med_len≤25m</code>) while touching <strong>0%</strong> of clean cities like Tampere or Hadera.</p>
            <div class="table-wrap" style="max-height:360px">
              <table>
                <thead><tr><th>City</th><th>Status</th><th class="num-col">Raw Mean (Med)</th><th class="num-col">Clean Mean (Med)</th><th class="num-col">Wide ≥14m</th><th class="num-col">Segments</th></tr></thead>
                <tbody id="anom-audit-body"></tbody>
              </table>
            </div>
          </section>
        </div>`;

      document.getElementById('anom-go-names').onclick = () => switchTab('names', { updateHash: true, scrollTop: true });
      document.getElementById('anom-go-dim').onclick = () => switchTab('dimensions', { updateHash: true, scrollTop: true });

      document.querySelectorAll('#anom-prestige-cc button').forEach(b => {
        b.onclick = () => {
          ANOM_CC = b.dataset.cc;
          ANOM_ACTIVE_CATS = null;
          document.querySelectorAll('#anom-prestige-cc button').forEach(x => x.classList.toggle('active', x === b));
          renderPrestigeSection();
        };
      });
      document.querySelectorAll('#anom-cat-metric button').forEach(b => {
        b.onclick = () => {
          ANOM_CAT_METRIC = b.dataset.cm;
          document.querySelectorAll('#anom-cat-metric button').forEach(x => x.classList.toggle('active', x === b));
          renderCategoriesSection();
        };
      });
      document.querySelectorAll('#anom-struct-mode button').forEach(b => {
        b.onclick = () => {
          ANOM_STRUCT_MODE = b.dataset.sm;
          document.querySelectorAll('#anom-struct-mode button').forEach(x => x.classList.toggle('active', x === b));
          renderStructuralOutliers();
        };
      });
      document.querySelectorAll('#anom-cross-mode button').forEach(b => {
        b.onclick = () => {
          ANOM_CROSS_MODE = b.dataset.acm;
          document.querySelectorAll('#anom-cross-mode button').forEach(x => x.classList.toggle('active', x === b));
          renderCrossBorderAndAudit();
        };
      });
    },
    async render() {
      await ensureAnomaliesLoaded();
      if (!THEMES_DATA) {
        try {
          const rt = await fetch('data/themes.json?t=' + Date.now());
          if (rt.ok) THEMES_DATA = await rt.json();
        } catch (_) {}
      }
      renderAnomKpis();
      renderPrestigeSection();
      renderCategoriesSection();
      renderStructuralOutliers();
      renderCrossBorderAndAudit();
    }
  };
})();
