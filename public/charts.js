/* ==========================================================================
   HEARTH CHARTS — Crisp Monarch-Style SVG Visualizations
   Net Worth Area Chart, Account Sparklines, Cash Flow Sankey,
   Spending Donut, and Monthly Cash Flow Bars.
   ========================================================================== */

window.HearthCharts = (() => {
  const PALETTE = [
    '#0E8FA8', // Teal
    '#EE632C', // Coral
    '#2B9E68', // Emerald
    '#7C5CFA', // Violet
    '#E6A817', // Gold
    '#D9468F', // Magenta
    '#3B74E0', // Cobalt
    '#14A39A', // Mint
    '#8B5CF6', // Purple
    '#EA7E3C', // Tangerine
    '#52A84B', // Leaf
    '#6E747B'  // Slate
  ];

  function esc(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmtK(val) {
    const abs = Math.abs(val);
    const sign = val < 0 ? '-' : '';
    if (abs >= 1000000) return `${sign}$${(abs / 1000000).toFixed(1)}M`;
    if (abs >= 1000) {
      const k = abs / 1000;
      return `${sign}$${k >= 100 ? Math.round(k) : Number(k.toFixed(1))}K`;
    }
    return `${sign}$${Math.round(abs)}`;
  }

  function fmtDollar(val, exact = false) {
    const n = Number(val || 0);
    return n.toLocaleString('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: exact ? 2 : 0,
      maximumFractionDigits: exact ? 2 : 0
    });
  }

  /* ------------------------------------------------------------------------
     1. NET WORTH TEAL AREA / LINE CHART (Monarch Img 1 & 10)
     ------------------------------------------------------------------------ */
  function renderNetWorthChart(container, points, opts = {}) {
    if (!container) return;
    if (!points || points.length < 2) {
      container.innerHTML = `<div style="padding:2rem; text-align:center; color:var(--text-muted); font-size:0.84rem;">Not enough balance history to chart yet.</div>`;
      return;
    }

    const width = opts.width || 860;
    const height = opts.height || 235;
    const padL = 58;
    const padR = 18;
    const padT = 18;
    const padB = 34;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;

    const vals = points.map(p => Number(p.value || 0));
    const rawMin = Math.min(...vals);
    const rawMax = Math.max(...vals);
    const span = Math.max(1000, rawMax - rawMin);
    const minVal = rawMin - span * 0.14;
    const maxVal = rawMax + span * 0.10;
    const range = Math.max(1, maxVal - minVal);

    const getX = (i) => padL + (plotW * i) / Math.max(1, points.length - 1);
    const getY = (v) => padT + plotH - ((v - minVal) / range) * plotH;
    const baseY = padT + plotH;

    const coords = points.map((p, i) => ({ x: getX(i), y: getY(Number(p.value || 0)), raw: p }));

    // Split solid actual path vs optional dashed projected tail
    const firstProjIdx = points.findIndex(p => p.isProjected);
    const solidCoords = firstProjIdx > 0 ? coords.slice(0, firstProjIdx + 1) : coords;
    const projCoords = firstProjIdx > 0 ? coords.slice(firstProjIdx) : [];

    const toLine = (arr) => arr.map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ');
    const fullLine = toLine(coords);
    const fullArea = `${fullLine} L ${coords[coords.length - 1].x.toFixed(1)} ${baseY.toFixed(1)} L ${coords[0].x.toFixed(1)} ${baseY.toFixed(1)} Z`;

    const isDark = document.body.classList.contains('dark-theme');
    const stroke = isDark ? '#33B5CF' : '#0E8FA8';
    const gradId = `nwGrad_${Math.random().toString(36).slice(2, 8)}`;

    // 4 clean horizontal gridlines
    let gridSvg = '';
    const steps = 4;
    for (let s = 0; s <= steps; s++) {
      const val = minVal + (range * s) / steps;
      const y = getY(val);
      gridSvg += `
        <line x1="${padL}" y1="${y.toFixed(1)}" x2="${width - padR}" y2="${y.toFixed(1)}" stroke="var(--grid-line)" stroke-width="1" />
        <text x="${padL - 10}" y="${(y + 4).toFixed(1)}" fill="var(--text-muted)" font-size="11" font-weight="500" text-anchor="end">${esc(fmtK(val))}</text>
      `;
    }

    // X-axis date labels (evenly spaced, max ~8 labels so they never collide)
    const maxLabels = opts.compact ? 5 : 8;
    const stride = Math.max(1, Math.ceil(points.length / maxLabels));
    let xLabelsSvg = '';
    coords.forEach((c, i) => {
      const isLast = i === coords.length - 1;
      if (i % stride === 0 || (isLast && i % stride > stride * 0.45)) {
        xLabelsSvg += `<text x="${c.x.toFixed(1)}" y="${height - 8}" fill="var(--text-muted)" font-size="11" font-weight="500" text-anchor="${i === 0 ? 'start' : (isLast ? 'end' : 'middle')}">${esc(c.raw.label)}</text>`;
      }
    });

    // Interactive hover columns
    const colW = plotW / Math.max(1, points.length - 1);
    const hoverTargets = coords.map((c, i) => `
      <rect class="nw-hover-col" data-idx="${i}" x="${(c.x - colW / 2).toFixed(1)}" y="${padT}" width="${colW.toFixed(1)}" height="${plotH}" fill="transparent" style="cursor:crosshair;" />
    `).join('');

    container.innerHTML = `
      <div class="nw-svg-host" style="position:relative; width:100%; height:100%;">
        <svg viewBox="0 0 ${width} ${height}" style="width:100%; height:100%; display:block; overflow:visible;">
          <defs>
            <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="${stroke}" stop-opacity="${isDark ? '0.26' : '0.20'}" />
              <stop offset="100%" stop-color="${stroke}" stop-opacity="0.01" />
            </linearGradient>
          </defs>
          ${gridSvg}
          <path d="${fullArea}" fill="url(#${gradId})" />
          ${solidCoords.length >= 2 ? `<path d="${toLine(solidCoords)}" fill="none" stroke="${stroke}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" />` : ''}
          ${projCoords.length >= 2 ? `<path d="${toLine(projCoords)}" fill="none" stroke="${stroke}" stroke-width="2.2" stroke-dasharray="5 4" stroke-linecap="round" stroke-linejoin="round" opacity="0.85" />` : ''}
          <line class="nw-crosshair" x1="0" y1="${padT}" x2="0" y2="${baseY}" stroke="var(--border-strong)" stroke-width="1" stroke-dasharray="3 3" style="display:none; pointer-events:none;" />
          <circle class="nw-dot" cx="0" cy="0" r="4.5" fill="${stroke}" stroke="var(--bg-card)" stroke-width="2.2" style="display:none; pointer-events:none;" />
          ${xLabelsSvg}
          ${hoverTargets}
        </svg>
        <div class="donut-tooltip nw-tooltip" style="top:12px; left:50%; transform:translateX(-50%);"></div>
      </div>
    `;

    const host = container.querySelector('.nw-svg-host');
    const crosshair = host.querySelector('.nw-crosshair');
    const dot = host.querySelector('.nw-dot');
    const tip = host.querySelector('.nw-tooltip');

    const showPoint = (rect) => {
      const idx = Number(rect.dataset.idx);
      const c = coords[idx];
      if (!c) return;
      crosshair.setAttribute('x1', c.x.toFixed(1));
      crosshair.setAttribute('x2', c.x.toFixed(1));
      crosshair.style.display = 'block';
      dot.setAttribute('cx', c.x.toFixed(1));
      dot.setAttribute('cy', c.y.toFixed(1));
      dot.style.display = 'block';
      const pctLeft = Math.max(12, Math.min(88, (c.x / width) * 100));
      tip.style.left = `${pctLeft}%`;
      tip.innerHTML = `
        <div style="font-weight:600;">${esc(c.raw.fullLabel || c.raw.label)}${c.raw.isProjected ? ' (Projected)' : ''}</div>
        <div class="num" style="font-size:0.84rem; font-weight:700; margin-top:2px;">${fmtDollar(c.raw.value, true)}</div>
      `;
      tip.classList.add('visible');
    };

    host.querySelectorAll('.nw-hover-col').forEach(rect => {
      rect.addEventListener('mouseenter', () => showPoint(rect));
      rect.addEventListener('pointerdown', () => showPoint(rect));
    });

    host.addEventListener('mouseleave', () => {
      crosshair.style.display = 'none';
      dot.style.display = 'none';
      tip.classList.remove('visible');
    });
  }

  /* ------------------------------------------------------------------------
     2. MINI ACCOUNT SPARKLINE (Monarch Img 1)
     ------------------------------------------------------------------------ */
  function renderMiniSparkline(values, strokeColor = '#6E747B') {
    if (!Array.isArray(values) || values.length < 2) return '';
    const w = 96;
    const h = 26;
    const pad = 3;
    const min = Math.min(...values);
    const max = Math.max(...values);
    const rng = Math.max(1, max - min);
    const pts = values.map((v, i) => {
      const x = pad + ((w - pad * 2) * i) / (values.length - 1);
      const y = pad + (h - pad * 2) - ((v - min) / rng) * (h - pad * 2);
      return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
    }).join(' ');
    const baseY = pad + (h - pad * 2) - ((values[0] - min) / rng) * (h - pad * 2);
    return `
      <svg class="acct-sparkline" viewBox="0 0 ${w} ${h}" aria-hidden="true">
        <line x1="${pad}" y1="${baseY.toFixed(1)}" x2="${w - pad}" y2="${baseY.toFixed(1)}" stroke="var(--border-strong)" stroke-width="1" stroke-dasharray="2.5 2.5" opacity="0.65" />
        <path d="${pts}" fill="none" stroke="${strokeColor}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
    `;
  }

  /* ------------------------------------------------------------------------
     3. CASH FLOW SANKEY DIAGRAM (Monarch Img 3)
     Columns: Income Sources -> Total Income -> [Savings + Expense Groups] -> Top Categories
     ------------------------------------------------------------------------ */
  function renderCashflowSankey(container, model, opts = {}) {
    if (!container) return;
    const totalIncome = Math.max(0, Number(model.totalIncome || 0));
    const totalExpenses = Math.max(0, Number(model.totalExpenses || 0));
    const totalBase = Math.max(totalIncome, totalExpenses, 1);

    if (totalIncome <= 0 && totalExpenses <= 0) {
      container.innerHTML = `<div style="padding:2.5rem; text-align:center; color:var(--text-muted); font-size:0.86rem;">No cash flow data available for this period.</div>`;
      return;
    }

    const width = 940;
    const catCount = (model.expenseGroups || []).reduce((s, g) => s + (g.categories || []).filter(c => c.value > 0).length, 0);
    const height = Math.max(430, catCount * 32 + 56);
    const topPad = 14;
    const botPad = 18;
    const usableH = height - topPad - botPad;
    const barW = 11;

    const xCols = [16, 224, 520, 906];

    // Normalize sources (Col 0)
    const sources = (model.incomeSources || []).filter(s => s.value > 0);
    if (sources.length === 0) {
      sources.push({ name: 'Income', value: totalBase, color: '#0E8FA8' });
    }
    const sourceSum = sources.reduce((s, x) => s + x.value, 0) || totalBase;

    // Col 2: Savings (if positive) + Expense Groups
    const savingsVal = Math.max(0, totalIncome - totalExpenses);
    const groups = (model.expenseGroups || []).filter(g => g.value > 0);
    const col2Nodes = [];
    if (savingsVal > 0.5) {
      col2Nodes.push({
        id: 'savings',
        name: 'Savings',
        value: savingsVal,
        color: '#2B9E68',
        isSavings: true,
        categories: []
      });
    }
    groups.forEach((g, idx) => {
      col2Nodes.push({
        id: `grp_${idx}`,
        name: g.name,
        value: g.value,
        color: g.color || PALETTE[(idx + 4) % PALETTE.length],
        isSavings: false,
        categories: (g.categories || []).filter(c => c.value > 0)
      });
    });

    const col2Sum = col2Nodes.reduce((s, n) => s + n.value, 0) || totalBase;

    // Layout helper for vertical stacked bars with gap
    function layoutStack(items, totalH, gap) {
      const sum = items.reduce((s, x) => s + x.value, 0) || 1;
      const avail = Math.max(40, totalH - gap * Math.max(0, items.length - 1));
      let y = topPad;
      return items.map(item => {
        const h = Math.max(6, (item.value / sum) * avail);
        const node = { ...item, y, h };
        y += h + gap;
        return node;
      });
    }

    const col0 = layoutStack(sources, usableH, 10);
    const hubH = Math.max(40, usableH * 0.94);
    const col1 = {
      name: 'Income',
      value: totalIncome > 0 ? totalIncome : totalExpenses,
      x: xCols[1],
      y: topPad,
      h: hubH,
      color: '#1C8A56'
    };

    const col2Gap = 14;
    const col2 = layoutStack(col2Nodes, usableH, col2Gap);

    // Col 3: individual categories stacked aligned under their parent groups
    const allCats = [];
    col2.forEach(g => {
      if (g.isSavings) return;
      g.categories.forEach(c => {
        allCats.push({ ...c, parentId: g.id, color: g.color });
      });
    });

    const col3Gap = 8;
    const col3StartY = col2.find(n => !n.isSavings)?.y ?? topPad;
    const col3Avail = Math.max(60, (height - botPad) - col3StartY - col3Gap * Math.max(0, allCats.length - 1));
    const catSum = allCats.reduce((s, c) => s + c.value, 0) || 1;
    let cy = col3StartY;
    const col3 = allCats.map(c => {
      const h = Math.max(5, (c.value / catSum) * col3Avail);
      const node = { ...c, y: cy, h };
      cy += h + col3Gap;
      return node;
    });

    function ribbonPath(x0, y0Top, y0Bot, x1, y1Top, y1Bot) {
      const mx = (x0 + x1) / 2;
      return `M ${x0.toFixed(1)} ${y0Top.toFixed(1)} ` +
             `C ${mx.toFixed(1)} ${y0Top.toFixed(1)}, ${mx.toFixed(1)} ${y1Top.toFixed(1)}, ${x1.toFixed(1)} ${y1Top.toFixed(1)} ` +
             `L ${x1.toFixed(1)} ${y1Bot.toFixed(1)} ` +
             `C ${mx.toFixed(1)} ${y1Bot.toFixed(1)}, ${mx.toFixed(1)} ${y0Bot.toFixed(1)}, ${x0.toFixed(1)} ${y0Bot.toFixed(1)} Z`;
    }

    let defsSvg = '';
    let linksSvg = '';
    let nodesSvg = '';
    let labelsSvg = '';
    let gCounter = 0;

    function addGradient(c1, c2) {
      const id = `skg_${++gCounter}_${Math.random().toString(36).slice(2, 6)}`;
      defsSvg += `
        <linearGradient id="${id}" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="${c1}" stop-opacity="0.34" />
          <stop offset="100%" stop-color="${c2}" stop-opacity="0.28" />
        </linearGradient>
      `;
      return id;
    }

    // Links Col 0 -> Col 1
    let hubInY = col1.y;
    col0.forEach(src => {
      const sliceH = (src.value / sourceSum) * col1.h;
      const gid = addGradient(src.color || '#0E8FA8', col1.color);
      linksSvg += `
        <path class="sankey-link" d="${ribbonPath(xCols[0] + barW, src.y, src.y + src.h, col1.x, hubInY, hubInY + sliceH)}" fill="url(#${gid})">
          <title>${esc(src.name)}: ${fmtDollar(src.value, true)}</title>
        </path>
      `;
      hubInY += sliceH;
    });

    // Links Col 1 -> Col 2
    let hubOutY = col1.y;
    col2.forEach(grp => {
      const sliceH = (grp.value / col2Sum) * col1.h;
      const gid = addGradient(col1.color, grp.color);
      linksSvg += `
        <path class="sankey-link" d="${ribbonPath(col1.x + barW, hubOutY, hubOutY + sliceH, xCols[2], grp.y, grp.y + grp.h)}" fill="url(#${gid})">
          <title>${esc(grp.name)}: ${fmtDollar(grp.value, true)} (${((grp.value / totalBase) * 100).toFixed(1)}%)</title>
        </path>
      `;
      hubOutY += sliceH;
    });

    // Links Col 2 -> Col 3
    const grpOffsets = {};
    col2.forEach(g => { grpOffsets[g.id] = g.y; });
    col3.forEach(cat => {
      const parent = col2.find(g => g.id === cat.parentId);
      if (!parent) return;
      const pSum = parent.categories.reduce((s, x) => s + x.value, 0) || parent.value || 1;
      const sliceH = (cat.value / pSum) * parent.h;
      const py = grpOffsets[parent.id];
      const gid = addGradient(parent.color, cat.color);
      const clickAttr = cat.id ? `onclick="openDrilldown('category', ${cat.id})"` : '';
      linksSvg += `
        <path class="sankey-link" ${clickAttr} d="${ribbonPath(xCols[2] + barW, py, py + sliceH, xCols[3], cat.y, cat.y + cat.h)}" fill="url(#${gid})">
          <title>${esc(cat.name)}: ${fmtDollar(cat.value, true)} (${((cat.value / totalBase) * 100).toFixed(1)}%)</title>
        </path>
      `;
      grpOffsets[parent.id] += sliceH;
    });

    // Draw Nodes & Labels
    // Col 0 nodes + right-side labels
    col0.forEach(src => {
      const pct = ((src.value / totalBase) * 100).toFixed(1);
      nodesSvg += `<rect x="${xCols[0]}" y="${src.y.toFixed(1)}" width="${barW}" height="${src.h.toFixed(1)}" rx="2" fill="${src.color || '#0E8FA8'}" />`;
      if (src.h >= 24) {
        const midY = src.y + src.h / 2;
        labelsSvg += `
          <text x="${xCols[0] + barW + 8}" y="${(midY - 3).toFixed(1)}" fill="var(--text)" font-size="11.5" font-weight="600">${esc(src.name)}</text>
          <text x="${xCols[0] + barW + 8}" y="${(midY + 12).toFixed(1)}" fill="var(--text-secondary)" font-size="11" font-weight="600">${fmtDollar(src.value)} (${pct}%)</text>
        `;
      }
    });

    // Col 1 hub
    nodesSvg += `<rect x="${col1.x}" y="${col1.y.toFixed(1)}" width="${barW}" height="${col1.h.toFixed(1)}" rx="2" fill="${col1.color}" />`;
    const hubMidY = col1.y + col1.h / 2;
    labelsSvg += `
      <text x="${col1.x + barW + 8}" y="${(hubMidY - 3).toFixed(1)}" fill="var(--text)" font-size="12" font-weight="700">${esc(col1.name)}</text>
      <text x="${col1.x + barW + 8}" y="${(hubMidY + 12).toFixed(1)}" fill="var(--text-secondary)" font-size="11" font-weight="600">${fmtDollar(col1.value)} (100%)</text>
    `;

    // Col 2 nodes + left-side labels (Monarch Img 3 puts Group labels to the LEFT of the Col 2 bar!)
    col2.forEach(grp => {
      const pct = ((grp.value / totalBase) * 100).toFixed(1);
      nodesSvg += `<rect x="${xCols[2]}" y="${grp.y.toFixed(1)}" width="${barW}" height="${grp.h.toFixed(1)}" rx="2" fill="${grp.color}" />`;
      if (grp.h >= 22) {
        const midY = grp.y + grp.h / 2;
        labelsSvg += `
          <text x="${xCols[2] - 8}" y="${(midY - 3).toFixed(1)}" fill="var(--text)" font-size="11.5" font-weight="600" text-anchor="end">${esc(grp.name)}</text>
          <text x="${xCols[2] - 8}" y="${(midY + 12).toFixed(1)}" fill="var(--text-secondary)" font-size="11" font-weight="600" text-anchor="end">${fmtDollar(grp.value)} (${pct}%)</text>
        `;
      }
    });

    // Col 3 nodes + left-side labels (right-aligned next to rightmost bar, matching Img 3!)
    col3.forEach(cat => {
      const pct = ((cat.value / totalBase) * 100).toFixed(1);
      const clickAttr = cat.id
        ? `tabindex="0" role="button" aria-label="Inspect ${esc(cat.name)} (${fmtDollar(cat.value)})" style="cursor:pointer;" onclick="openDrilldown('category', ${Number(cat.id)})" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();openDrilldown('category', ${Number(cat.id)});}"`
        : '';
      nodesSvg += `<rect ${clickAttr} x="${xCols[3]}" y="${cat.y.toFixed(1)}" width="${barW}" height="${cat.h.toFixed(1)}" rx="2" fill="${cat.color}" />`;
      if (cat.h >= 20) {
        const midY = cat.y + cat.h / 2;
        labelsSvg += `
          <text ${cat.id ? `style="cursor:pointer;" onclick="openDrilldown('category', ${Number(cat.id)})"` : ''} x="${xCols[3] - 8}" y="${(midY - 2).toFixed(1)}" fill="var(--text)" font-size="11.5" font-weight="600" text-anchor="end">${esc(cat.name)}</text>
          <text ${cat.id ? `style="cursor:pointer;" onclick="openDrilldown('category', ${Number(cat.id)})"` : ''} x="${xCols[3] - 8}" y="${(midY + 12).toFixed(1)}" fill="var(--text-secondary)" font-size="10.5" font-weight="600" text-anchor="end">${fmtDollar(cat.value)} (${pct}%)</text>
        `;
      } else if (cat.h >= 12) {
        const midY = cat.y + cat.h / 2 + 4;
        labelsSvg += `<text ${cat.id ? `style="cursor:pointer;" onclick="openDrilldown('category', ${Number(cat.id)})"` : ''} x="${xCols[3] - 8}" y="${midY.toFixed(1)}" fill="var(--text)" font-size="10.5" font-weight="600" text-anchor="end">${esc(cat.name)} · ${fmtDollar(cat.value)}</text>`;
      }
    });

    container.innerHTML = `
      <div class="sankey-wrap">
        <svg viewBox="0 0 ${width} ${height}" style="width:100%; min-width:700px; height:auto; display:block;">
          <defs>${defsSvg}</defs>
          ${linksSvg}
          ${nodesSvg}
          ${labelsSvg}
        </svg>
      </div>
    `;
  }

  /* ------------------------------------------------------------------------
     4. INTERACTIVE SPENDING DONUT CHART (Monarch Img 4)
     ------------------------------------------------------------------------ */
  function renderSpendingDonut(stageEl, items, totalAmount, opts = {}) {
    if (!stageEl) return;
    const size = 224;
    const cx = size / 2;
    const cy = size / 2;
    const outerR = 96;
    const innerR = 66;
    const sum = items.reduce((s, x) => s + x.value, 0) || 1;

    function polar(r, angleDeg) {
      const rad = ((angleDeg - 90) * Math.PI) / 180;
      return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
    }

    function arcPath(startAngle, endAngle, rOut, rIn) {
      const span = Math.min(359.6, Math.max(0.5, endAngle - startAngle));
      const p1 = polar(rOut, startAngle);
      const p2 = polar(rOut, startAngle + span);
      const p3 = polar(rIn, startAngle + span);
      const p4 = polar(rIn, startAngle);
      const large = span > 180 ? 1 : 0;
      return `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)} A ${rOut} ${rOut} 0 ${large} 1 ${p2.x.toFixed(2)} ${p2.y.toFixed(2)} ` +
             `L ${p3.x.toFixed(2)} ${p3.y.toFixed(2)} A ${rIn} ${rIn} 0 ${large} 0 ${p4.x.toFixed(2)} ${p4.y.toFixed(2)} Z`;
    }

    let cursor = 0;
    const slices = items.map((item, idx) => {
      const angle = (item.value / sum) * 360;
      const start = cursor;
      const end = cursor + angle;
      cursor = end;
      const mid = (start + end) / 2;
      const tipPos = polar((outerR + innerR) / 2, mid);
      const pct = ((item.value / sum) * 100).toFixed(1);
      return {
        ...item,
        idx,
        color: item.color || PALETTE[idx % PALETTE.length],
        start,
        end,
        mid,
        tipPos,
        pct
      };
    });

    const isSelectedId = opts.selectedId;
    const slicesSvg = slices.map(s => {
      const isSelected = isSelectedId && String(s.id) === String(isSelectedId);
      const rOut = isSelected ? outerR + 4 : outerR;
      return `
        <path class="donut-slice" data-idx="${s.idx}" data-id="${esc(s.id)}"
              tabindex="0" role="button" aria-label="${esc(s.name)}: ${fmtDollar(s.value, true)} (${s.pct}%)"
              d="${arcPath(s.start, s.end, rOut, innerR)}"
              fill="${s.color}" stroke="var(--bg-card)" stroke-width="2"
              style="cursor:pointer; transition:opacity 0.14s ease, transform 0.14s ease; opacity:${isSelectedId && !isSelected ? '0.45' : '1'};" />
      `;
    }).join('');

    stageEl.innerHTML = `
      <svg viewBox="0 0 ${size} ${size}" style="width:100%; height:100%; display:block; overflow:visible;">
        ${slicesSvg}
        <text x="${cx}" y="${cy - 4}" text-anchor="middle" fill="var(--text)" font-size="18" font-weight="700" class="num">${esc(fmtDollar(totalAmount, true))}</text>
        <text x="${cx}" y="${cy + 15}" text-anchor="middle" fill="var(--text-muted)" font-size="12" font-weight="500">${esc(opts.centerLabel || 'Total')}</text>
      </svg>
      <div class="donut-tooltip" id="donutHoverTooltip"></div>
    `;

    const tip = stageEl.querySelector('#donutHoverTooltip');
    const showTip = (s) => {
      if (!tip || !s) return;
      tip.style.left = `${(s.tipPos.x / size) * 100}%`;
      tip.style.top = `${(s.tipPos.y / size) * 100}%`;
      tip.innerHTML = `
        <div style="display:flex; align-items:center; gap:6px; font-weight:600;">
          <span class="dot" style="background:${s.color};"></span>
          <span>${esc(s.name)}</span>
        </div>
        <div class="num" style="margin-top:2px; font-weight:500; opacity:0.92;">${fmtDollar(s.value, true)} (${s.pct}%)</div>
      `;
      tip.classList.add('visible');
    };
    const hideTip = () => tip?.classList.remove('visible');

    stageEl.querySelectorAll('.donut-slice').forEach(path => {
      const idx = Number(path.dataset.idx);
      const s = slices[idx];
      path.addEventListener('mouseenter', () => {
        showTip(s);
        if (typeof opts.onHover === 'function') opts.onHover(s.id);
      });
      path.addEventListener('mouseleave', () => {
        hideTip();
        if (typeof opts.onHover === 'function') opts.onHover(null);
      });
      path.addEventListener('click', () => {
        if (typeof opts.onSelect === 'function') opts.onSelect(s.id);
      });
      path.addEventListener('focus', () => showTip(s));
      path.addEventListener('blur', hideTip);
      path.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          if (typeof opts.onSelect === 'function') opts.onSelect(s.id);
        }
      });
    });

    return { slices, showTip, hideTip };
  }

  /* ------------------------------------------------------------------------
     5. MONTHLY CASH FLOW GROUPED BARS (Dashboard & Reports Bar Mode)
     ------------------------------------------------------------------------ */
  function renderMonthlyCashflowBars(container, points, opts = {}) {
    if (!container) return;
    if (!points || points.length === 0) {
      container.innerHTML = `<div style="padding:1.75rem; text-align:center; color:var(--text-muted); font-size:0.84rem;">No monthly cash flow data yet.</div>`;
      return;
    }

    const width = opts.width || 680;
    const height = opts.height || 220;
    const padL = 52;
    const padR = 14;
    const padT = 16;
    const padB = 34;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;

    const maxVal = Math.max(2000, ...points.map(p => Math.max(p.income || 0, p.expenses || 0))) * 1.12;
    const getY = (v) => padT + plotH - (Math.max(0, v) / maxVal) * plotH;
    const baseY = padT + plotH;

    let gridSvg = '';
    for (let i = 0; i <= 3; i++) {
      const v = (maxVal * i) / 3;
      const y = getY(v);
      gridSvg += `
        <line x1="${padL}" y1="${y.toFixed(1)}" x2="${width - padR}" y2="${y.toFixed(1)}" stroke="var(--grid-line)" stroke-width="1" />
        <text x="${padL - 8}" y="${(y + 4).toFixed(1)}" fill="var(--text-muted)" font-size="11" text-anchor="end">${esc(fmtK(v))}</text>
      `;
    }

    const groupW = plotW / points.length;
    const barW = Math.min(20, Math.max(8, groupW * 0.28));
    const gap = 4;

    const barsSvg = points.map((p, i) => {
      const cx = padL + groupW * i + groupW / 2;
      const incH = Math.max(1, baseY - getY(p.income || 0));
      const expH = Math.max(1, baseY - getY(p.expenses || 0));
      const opacity = p.isForecast ? '0.58' : '1';
      return `
        <g class="cf-bar-group" tabindex="0" role="button" aria-label="${esc(p.label)}: Income ${fmtDollar(p.income)}, Spending ${fmtDollar(p.expenses)}"
           data-key="${esc(p.key)}" data-label="${esc(p.label)}" data-forecast="${p.isForecast ? '1' : '0'}" style="cursor:pointer;">
          <title>${esc(p.label)} — Income: ${fmtDollar(p.income)} | Spending: ${fmtDollar(p.expenses)} | Net: ${fmtDollar((p.income || 0) - (p.expenses || 0))}</title>
          <rect x="${(cx - barW - gap / 2).toFixed(1)}" y="${(baseY - incH).toFixed(1)}" width="${barW.toFixed(1)}" height="${incH.toFixed(1)}" rx="3" fill="var(--positive)" opacity="${opacity}" />
          <rect x="${(cx + gap / 2).toFixed(1)}" y="${(baseY - expH).toFixed(1)}" width="${barW.toFixed(1)}" height="${expH.toFixed(1)}" rx="3" fill="var(--accent)" opacity="${opacity}" />
          <text x="${cx.toFixed(1)}" y="${height - 8}" text-anchor="middle" fill="${p.isForecast ? 'var(--teal-text)' : 'var(--text-muted)'}" font-size="11" font-weight="${p.isForecast ? '600' : '500'}">${esc(p.label)}</text>
        </g>
      `;
    }).join('');

    container.innerHTML = `
      <svg viewBox="0 0 ${width} ${height}" style="width:100%; height:100%; display:block; overflow:visible;">
        ${gridSvg}
        ${barsSvg}
      </svg>
    `;

    container.querySelectorAll('.cf-bar-group').forEach(g => {
      const trigger = () => {
        if (window.openChartPointDrilldown) {
          window.openChartPointDrilldown(g.dataset.key, g.dataset.label, 'all', g.dataset.forecast === '1');
        }
      };
      g.addEventListener('click', trigger);
      g.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); trigger(); }
      });
    });
  }

  /* ------------------------------------------------------------------------
     6. MULTI-YEAR TAX RETURN & INCOME HISTORY CHART (2013–Present)
     Modes: 'income_taxes' (stacked bars), 'tax_rate' (effective % lines),
            'partner_split' (Partner 1 vs Partner 2 vs Other AGI bars)
     ------------------------------------------------------------------------ */
  function renderTaxHistoryChart(container, timeline, mode = 'income_taxes', opts = {}) {
    const p1Label = opts.partner1Name || 'Partner 1';
    const p2Label = opts.partner2Name || 'Partner 2';
    if (!container) return;
    if (!Array.isArray(timeline) || timeline.length === 0) {
      container.innerHTML = `<div style="padding:2rem; text-align:center; color:var(--text-muted); font-size:0.84rem;">Add your first tax year to chart multi-year income and effective tax trends.</div>`;
      return;
    }

    const width = Math.max(640, Math.min(1100, Math.max(900, timeline.length * 68)));
    const minChartPx = Math.max(520, timeline.length * 62);
    const height = 270;
    const padL = 56;
    const padR = 20;
    const padT = 20;
    const padB = 36;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;
    const baseY = padT + plotH;

    if (mode === 'tax_rate') {
      const maxPct = Math.max(30, ...timeline.map(r => Math.max(r.effective_total_rate || 0, r.effective_fed_rate || 0))) * 1.15;
      const getX = (i) => timeline.length === 1 ? padL + plotW / 2 : padL + (plotW * i) / (timeline.length - 1);
      const getY = (p) => padT + plotH - (Math.max(0, p) / maxPct) * plotH;

      let gridSvg = '';
      for (let i = 0; i <= 4; i++) {
        const v = (maxPct * i) / 4;
        const y = getY(v);
        gridSvg += `
          <line x1="${padL}" y1="${y.toFixed(1)}" x2="${width - padR}" y2="${y.toFixed(1)}" stroke="var(--grid-line)" stroke-width="1" />
          <text x="${padL - 10}" y="${(y + 4).toFixed(1)}" fill="var(--text-muted)" font-size="11" text-anchor="end">${v.toFixed(0)}%</text>
        `;
      }

      const totPts = timeline.map((r, i) => ({ x: getX(i), y: getY(r.effective_total_rate || 0), r }));
      const fedPts = timeline.map((r, i) => ({ x: getX(i), y: getY(r.effective_fed_rate || 0), r }));
      const toPath = (arr) => arr.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');

      const dotsSvg = timeline.map((r, i) => {
        const tx = totPts[i].x.toFixed(1);
        const ty = totPts[i].y.toFixed(1);
        const fy = fedPts[i].y.toFixed(1);
        return `
          <g tabindex="0" role="button" aria-label="Edit ${Number(r.tax_year)} tax return: total effective tax ${r.effective_total_rate}%"
             style="cursor:pointer;" onclick="openTaxReturnModal(${Number(r.tax_year)})"
             onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();openTaxReturnModal(${Number(r.tax_year)});}">
            <title>${Number(r.tax_year)} (${esc(r.filing_status)}): Total Eff. Tax ${r.effective_total_rate}% · Federal Eff. Tax ${r.effective_fed_rate}%${r.notes ? ' · ' + esc(r.notes) : ''}</title>
            <circle cx="${tx}" cy="${ty}" r="4.5" fill="var(--accent)" stroke="var(--bg-card)" stroke-width="2" />
            <circle cx="${tx}" cy="${fy}" r="4.5" fill="var(--teal)" stroke="var(--bg-card)" stroke-width="2" />
            <text x="${tx}" y="${height - 10}" text-anchor="middle" fill="var(--text-muted)" font-size="11" font-weight="500">${Number(r.tax_year)}</text>
          </g>
        `;
      }).join('');

      container.innerHTML = `
        <div class="tax-chart-scroll">
          <svg viewBox="0 0 ${width} ${height}" style="width:100%; min-width:${minChartPx}px; height:auto; display:block; overflow:visible;">
            ${gridSvg}
            ${totPts.length >= 2 ? `<path d="${toPath(totPts)}" fill="none" stroke="var(--accent)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" />` : ''}
            ${fedPts.length >= 2 ? `<path d="${toPath(fedPts)}" fill="none" stroke="var(--teal)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" />` : ''}
            ${dotsSvg}
          </svg>
        </div>
        <div style="display:flex; justify-content:center; gap:1.25rem; flex-wrap:wrap; font-size:0.78rem; color:var(--text-secondary); margin-top:0.35rem;">
          <span style="display:inline-flex; align-items:center; gap:0.4rem;"><span class="dot" style="background:var(--accent);"></span>Total Effective Tax Rate (Fed + State + FICA)</span>
          <span style="display:inline-flex; align-items:center; gap:0.4rem;"><span class="dot" style="background:var(--teal);"></span>Federal Effective Tax Rate (Line 24 ÷ AGI)</span>
        </div>
      `;
      return;
    }

    // Stacked Bars: 'income_taxes' or 'partner_split'
    const isSplit = mode === 'partner_split';
    const maxVal = Math.max(25000, ...timeline.map(r => isSplit
      ? Math.max(r.reported_income || 0, (r.partner1_wages || 0) + (r.partner2_wages || 0))
      : (r.true_gross_income || 0)
    )) * 1.12;
    const getY = (v) => padT + plotH - (Math.max(0, v) / maxVal) * plotH;

    let gridSvg = '';
    for (let i = 0; i <= 4; i++) {
      const v = (maxVal * i) / 4;
      const y = getY(v);
      gridSvg += `
        <line x1="${padL}" y1="${y.toFixed(1)}" x2="${width - padR}" y2="${y.toFixed(1)}" stroke="var(--grid-line)" stroke-width="1" />
        <text x="${padL - 10}" y="${(y + 4).toFixed(1)}" fill="var(--text-muted)" font-size="11" text-anchor="end">${esc(fmtK(v))}</text>
      `;
    }

    const slotW = plotW / Math.max(1, timeline.length);
    const barW = Math.min(48, Math.max(18, slotW * 0.52));

    const barsSvg = timeline.map((r, i) => {
      const cx = padL + slotW * i + slotW / 2;
      const x = cx - barW / 2;
      let segs = [];
      if (isSplit) {
        const p1 = Number(r.partner1_wages || 0);
        const p2 = Number(r.partner2_wages || 0);
        const other = Math.max(0, Number(r.reported_income || 0) - p1 - p2);
        segs = [
          { val: p1, color: '#0E8FA8', label: `${p1Label} W-2` },
          { val: p2, color: '#7C5CFA', label: `${p2Label} W-2` },
          { val: other, color: '#2B9E68', label: 'Combined / Other AGI' }
        ].filter(s => s.val > 0);
      } else {
        segs = [
          { val: Number(r.after_tax_cash || 0), color: '#1C8A56', label: 'After-Tax Cash' },
          { val: Number(r.personal_retirement_total || 0), color: '#0E8FA8', label: 'Employee 401(k) & HSA' },
          { val: Number(r.total_tax || 0), color: '#EE632C', label: 'Total Taxes' }
        ].filter(s => s.val > 0);
      }

      let curY = baseY;
      const rects = segs.map((s, sIdx) => {
        const h = Math.max(2, (s.val / maxVal) * plotH);
        curY -= h;
        const rx = sIdx === segs.length - 1 ? 3 : 0;
        return `<rect x="${x.toFixed(1)}" y="${curY.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="${rx}" fill="${s.color}" opacity="${s.color === '#EE632C' ? '0.82' : '0.92'}" />`;
      }).join('');

      const topTotal = isSplit ? (r.reported_income || 0) : (r.true_gross_income || 0);
      const yoyStr = r.yoy_growth_pct !== null && r.yoy_growth_pct !== undefined
        ? ` (${r.yoy_growth_pct >= 0 ? '+' : ''}${r.yoy_growth_pct}% YoY)`
        : (r.annualized_growth_pct !== null && r.annualized_growth_pct !== undefined && (r.year_gap || 0) > 1
          ? ` (~${r.annualized_growth_pct >= 0 ? '+' : ''}${r.annualized_growth_pct}%/yr)`
          : '');
      return `
        <g tabindex="0" role="button" aria-label="Edit ${Number(r.tax_year)} tax return: ${fmtDollar(topTotal)}"
           style="cursor:pointer;" onclick="openTaxReturnModal(${Number(r.tax_year)})"
           onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();openTaxReturnModal(${Number(r.tax_year)});}">
          <title>${Number(r.tax_year)} (${esc(r.filing_status)})${yoyStr}&#10;Gross: ${fmtDollar(r.true_gross_income)} | AGI: ${fmtDollar(r.agi)}&#10;After-Tax: ${fmtDollar(r.after_tax_cash)} | Emp 401k/HSA: ${fmtDollar(r.personal_retirement_total)} | Total Tax: ${fmtDollar(r.total_tax)} (${r.effective_total_rate}%)${r.notes ? '&#10;' + esc(r.notes) : ''}</title>
          ${rects}
          <text x="${cx.toFixed(1)}" y="${(curY - 6).toFixed(1)}" text-anchor="middle" fill="var(--text-secondary)" font-size="10.5" font-weight="600">${esc(fmtK(topTotal))}</text>
          <text x="${cx.toFixed(1)}" y="${height - 10}" text-anchor="middle" fill="var(--text-muted)" font-size="11" font-weight="500">${Number(r.tax_year)}</text>
        </g>
      `;
    }).join('');

    const legendHtml = isSplit
      ? `
        <span style="display:inline-flex; align-items:center; gap:0.4rem;"><span class="dot" style="background:#0E8FA8;"></span>${esc(p1Label)} W-2</span>
        <span style="display:inline-flex; align-items:center; gap:0.4rem;"><span class="dot" style="background:#7C5CFA;"></span>${esc(p2Label)} W-2</span>
        <span style="display:inline-flex; align-items:center; gap:0.4rem;"><span class="dot" style="background:#2B9E68;"></span>Combined / Other AGI</span>
      `
      : `
        <span style="display:inline-flex; align-items:center; gap:0.4rem;"><span class="dot" style="background:#1C8A56;"></span>After-Tax Cash</span>
        <span style="display:inline-flex; align-items:center; gap:0.4rem;"><span class="dot" style="background:#0E8FA8;"></span>Employee 401(k) &amp; HSA</span>
        <span style="display:inline-flex; align-items:center; gap:0.4rem;"><span class="dot" style="background:#EE632C;"></span>Total Taxes (Fed + State + FICA)</span>
      `;

    container.innerHTML = `
      <div class="tax-chart-scroll">
        <svg viewBox="0 0 ${width} ${height}" style="width:100%; min-width:${minChartPx}px; height:auto; display:block; overflow:visible;">
          ${gridSvg}
          ${barsSvg}
        </svg>
      </div>
      <div style="display:flex; justify-content:center; gap:1.25rem; flex-wrap:wrap; font-size:0.78rem; color:var(--text-secondary); margin-top:0.35rem;">
        ${legendHtml}
      </div>
    `;
  }

  return {
    PALETTE,
    renderNetWorthChart,
    renderMiniSparkline,
    renderCashflowSankey,
    renderSpendingDonut,
    renderMonthlyCashflowBars,
    renderTaxHistoryChart
  };
})();
