/* ==========================================================================
   HEARTH VIEWS — Monarch-Style View Renderers
   Dashboard, Accounts, Goals, Reports (Cash Flow Sankey, Spending Donut,
   Income), Budget & Forecast Matrix, and Bridge Plan.
   ========================================================================== */

window.HearthViews = (() => {
  const esc = (s) => window.escapeHtml ? window.escapeHtml(s) : String(s || '');
  const fmt = (v) => window.fmtCurrency ? window.fmtCurrency(v) : `$${Math.round(Number(v || 0)).toLocaleString()}`;
  const fmtExact = (v) => window.fmtCurrencyExact ? window.fmtCurrencyExact(v) : `$${Number(v || 0).toFixed(2)}`;

  const SVG_CHEVRON_RIGHT = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>`;
  const SVG_CHEVRON_DOWN = `<svg class="acct-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>`;

  function getPartnerNames(data) {
    const p1 = (data?.settings?.partner_1_name || 'Jordan').trim() || 'Jordan';
    const p2 = (data?.settings?.partner_2_name || 'Taylor').trim() || 'Taylor';
    return { p1, p2 };
  }

  function getInstitutionStyle(institution = '', name = '') {
    const s = `${institution} ${name}`.toLowerCase();
    if (s.includes('first national') || s.includes('checking')) return { code: 'FN', bg: 'var(--inst-chase-bg)', fg: 'var(--inst-chase-fg)' };
    if (s.includes('chase')) return { code: 'CH', bg: 'var(--inst-chase-bg)', fg: 'var(--inst-chase-fg)' };
    if (s.includes('summit') || s.includes('savings')) return { code: 'SS', bg: 'var(--inst-capone-bg)', fg: 'var(--inst-capone-fg)' };
    if (s.includes('capital one') || s.includes('360')) return { code: 'C1', bg: 'var(--inst-capone-bg)', fg: 'var(--inst-capone-fg)' };
    if (s.includes('vanguard')) return { code: 'VG', bg: 'var(--inst-fid-bg)', fg: 'var(--inst-fid-fg)' };
    if (s.includes('fidelity')) return { code: 'FI', bg: 'var(--inst-fid-bg)', fg: 'var(--inst-fid-fg)' };
    if (s.includes('schwab')) return { code: 'CS', bg: 'var(--inst-schwab-bg)', fg: 'var(--inst-schwab-fg)' };
    if (s.includes('employer') || s.includes('401')) return { code: 'EM', bg: 'var(--inst-employer-bg)', fg: 'var(--inst-employer-fg)' };
    if (s.includes('homelend') || s.includes('mortgage')) return { code: 'HM', bg: 'var(--inst-mort-bg)', fg: 'var(--inst-mort-fg)' };
    if (s.includes('auto')) return { code: 'AU', bg: 'var(--inst-auto-bg)', fg: 'var(--inst-auto-fg)' };
    const clean = (institution || name || 'AC').replace(/[^A-Za-z]/g, '').slice(0, 2).toUpperCase() || 'AC';
    return { code: clean, bg: 'var(--bg-subtle)', fg: 'var(--text-secondary)' };
  }

  function getCategoryColor(cat, idx = 0) {
    if (cat && cat.color && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(cat.color)) {
      return cat.color;
    }
    return window.HearthCharts.PALETTE[idx % window.HearthCharts.PALETTE.length];
  }

  function getPeriodDisplayLabel(data) {
    if (!data) return '';
    if (data.activeMonth === 'avg') return 'Monthly Average';
    if (data.activeMonth === 'steady') return data.steadyStateMeta?.windowLabel || 'Steady-State Baseline';
    if (data.activeMonth === 'all') return 'All Statements';
    const found = (data.months || []).find(m => m.key === data.activeMonth);
    if (found) return found.label;
    return data.activeMonth || 'Current Period';
  }

  function buildNetWorthSeries(data, timeframe = '6m', includeEscrow = true) {
    const nw = data.netWorthSummary;
    if (!nw || !nw.totals) return [];
    const totals = nw.totals;
    const currentNw = Number(includeEscrow ? totals.netWorthInclEscrow : totals.netWorthExclEscrow) || 0;
    const velocity = Number(includeEscrow
      ? (totals.monthlyNetWorthVelocityInclEscrow ?? totals.monthlyNetWorthVelocity ?? 0)
      : (totals.monthlyNetWorthVelocity ?? 0));
    const hist = data.monthlyTimeline || [];

    // Reconstruct clean historical monthly trajectory working backward from live Net Worth
    const backMonths = timeframe === '1y' ? 11 : 5;
    const now = new Date();
    const points = [];

    if (timeframe === 'proj12') {
      // 3 historical months + current + 12 projected months
      for (let i = -3; i <= 12; i++) {
        const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
        const label = d.toLocaleString('en-US', { month: 'short', year: '2-digit' });
        const fullLabel = d.toLocaleString('en-US', { month: 'long', year: 'numeric' });
        const histItem = hist.length > 0 && i < 0 ? hist[Math.max(0, hist.length + i)] : null;
        const delta = histItem && i < 0
          ? (velocity * 0.72 + (Number(histItem.netSavings || 0) * 0.28)) * i
          : velocity * i;
        points.push({
          label,
          fullLabel,
          value: Number((currentNw + delta).toFixed(2)),
          isProjected: i > 0
        });
      }
      return points;
    }

    // Historical 6M or 1Y ending at live current balance
    const monthlyDeltas = [];
    for (let i = 0; i < backMonths; i++) {
      const h = hist[hist.length - 1 - i];
      const stepDelta = h
        ? Math.max(velocity * 0.45, Math.min(velocity * 1.45, velocity * 0.75 + Number(h.netSavings || 0) * 0.25))
        : velocity;
      monthlyDeltas.push(stepDelta);
    }

    let running = currentNw;
    const rev = [{
      label: now.toLocaleString('en-US', { month: 'short', day: 'numeric' }),
      fullLabel: 'Current Snapshot',
      value: Number(currentNw.toFixed(2)),
      isProjected: false
    }];

    for (let i = 0; i < backMonths; i++) {
      running -= monthlyDeltas[i];
      const d = new Date(now.getFullYear(), now.getMonth() - (i + 1), 1);
      rev.push({
        label: d.toLocaleString('en-US', { month: 'short', year: '2-digit' }),
        fullLabel: d.toLocaleString('en-US', { month: 'long', year: 'numeric' }),
        value: Number(running.toFixed(2)),
        isProjected: false
      });
    }

    return rev.reverse();
  }

  function buildAccountSparklineValues(acc) {
    const cur = Math.abs(Number(acc.current_balance || 0));
    const proj = Math.abs(Number(acc.projected_12mo_balance ?? cur));
    const base = Math.abs(Number(acc.baseline_balance ?? cur));
    const pts = [];
    for (let i = 0; i < 6; i++) {
      const t = i / 5;
      const val = i < 2
        ? base + (cur - base) * (i / 2)
        : cur + (proj - cur) * ((i - 2) / 3);
      pts.push(val);
    }
    return pts;
  }

  /* ========================================================================
     1. DASHBOARD VIEW (Clean Monarch Overview + Img 11 Budget Pace & Recent)
     ======================================================================== */
  function renderDashboard(data, state) {
    if (!data) return;
    const cur = data.currentSummary || {};
    const nw = data.netWorthSummary || {};
    const totals = nw.totals || {};
    const cats = (data.categoryAnalytics || []).filter(c => !c.is_transfer);
    const periodLabel = getPeriodDisplayLabel(data);

    // A. Optional compact coral review banner (only when action is genuinely needed)
    const bannerEl = document.getElementById('dashboardReviewBanner');
    if (bannerEl) {
      const insCat = cats.find(c => c.slug === 'insurance');
      const needsHygiene = insCat && Number(insCat.current_spend || 0) === 0;
      const otCount = data.oneTimeSummary?.txCount || 0;
      if (needsHygiene) {
        bannerEl.innerHTML = `
          <button type="button" class="review-banner" onclick="switchTab('vendors')">
            <div class="review-banner-left">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="20" height="14" rx="2"/><line x1="2" y1="10" x2="22" y2="10"/></svg>
              <div>
                <div class="review-banner-title">Review uncategorized insurance &amp; transfer rules</div>
                <div class="review-banner-sub">Insurance shows $0/mo — run a 1-click cleanup in Merchants &amp; Rules</div>
              </div>
            </div>
            ${SVG_CHEVRON_RIGHT}
          </button>
        `;
      } else if (otCount > 0 && !state.dismissedOneTimeNotice) {
        bannerEl.innerHTML = `
          <button type="button" class="review-banner" onclick="openDrilldown('one_time')">
            <div class="review-banner-left">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>
              <div>
                <div class="review-banner-title">${otCount} one-time purchase${otCount === 1 ? '' : 's'} isolated from monthly budget</div>
                <div class="review-banner-sub">${fmt(data.oneTimeSummary.totalAmount)} excluded from recurring forecasts · Click to review</div>
              </div>
            </div>
            ${SVG_CHEVRON_RIGHT}
          </button>
        `;
      } else {
        bannerEl.innerHTML = '';
      }
    }

    // B. Net Worth Snapshot Card
    const nwCard = document.getElementById('dashNetWorthCard');
    if (nwCard) {
      const nwVal = Number(totals.netWorthInclEscrow || 0);
      const vel = Number(totals.monthlyNetWorthVelocityInclEscrow || totals.monthlyNetWorthVelocity || 0);
      const velPct = nwVal > 0 ? ((vel / nwVal) * 100).toFixed(1) : '0.0';
      nwCard.innerHTML = `
        <div style="margin-bottom:0.75rem;">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:0.5rem; margin-bottom:0.25rem;">
            <div class="nw-label" style="margin-bottom:0;">Net Worth</div>
            <button type="button" class="card-action-link" onclick="switchTab('accounts')">Accounts ${SVG_CHEVRON_RIGHT}</button>
          </div>
          <div class="nw-figure-row">
            <div class="nw-figure num">${fmtExact(nwVal)}</div>
            <div class="nw-delta num ${vel < 0 ? 'is-neg' : ''}">
              ${vel >= 0 ? '↑' : '↓'} ${fmtExact(Math.abs(vel))} (${velPct}%)<span class="nw-delta-sub">monthly velocity</span>
            </div>
          </div>
        </div>
        <div id="dashNetWorthChartHost" style="height:175px;"></div>
      `;
      const series = buildNetWorthSeries(data, '6m', true);
      window.HearthCharts.renderNetWorthChart(
        document.getElementById('dashNetWorthChartHost'),
        series,
        { width: 620, height: 175, compact: true }
      );
    }

    // C. Recent Transactions Card
    renderDashboardRecentCard(state);

    // D. Monthly Cash Flow Card
    const cfCard = document.getElementById('dashCashflowCard');
    if (cfCard) {
      const inc = Number(cur.income || 0);
      const exp = Number(cur.expenses || 0);
      const net = Number(cur.netSavings ?? (inc - exp));
      const hist = (data.monthlyTimeline || []).slice(-6).map(m => ({
        key: m.month,
        label: m.label,
        income: m.income,
        expenses: m.expenses,
        isForecast: false
      }));
      const fcast = (data.forecast?.timelineForecast || []).slice(0, 2).map(f => ({
        key: f.key || f.month,
        label: `${f.label}*`,
        income: f.projectedIncome,
        expenses: f.projectedExpenses,
        isForecast: true
      }));
      cfCard.innerHTML = `
        <div class="card-header" style="margin-bottom:0.75rem;">
          <div>
            <div class="card-title">Cash Flow</div>
            <div class="card-subtitle">${esc(periodLabel)} · Click any month to inspect</div>
          </div>
          <button type="button" class="card-action-link" onclick="switchTab('reports')">Reports ${SVG_CHEVRON_RIGHT}</button>
        </div>
        <div style="display:grid; grid-template-columns:repeat(3, 1fr); gap:0.75rem; margin-bottom:0.85rem; padding-bottom:0.85rem; border-bottom:1px solid var(--border-subtle);">
          <div>
            <div style="font-size:0.74rem; color:var(--text-muted); font-weight:500;">Income</div>
            <div class="num" style="font-size:1.08rem; font-weight:700; color:var(--positive-text);">${fmt(inc)}</div>
          </div>
          <div>
            <div style="font-size:0.74rem; color:var(--text-muted); font-weight:500;">Expenses</div>
            <div class="num" style="font-size:1.08rem; font-weight:700; color:var(--text);">${fmt(exp)}</div>
          </div>
          <div>
            <div style="font-size:0.74rem; color:var(--text-muted); font-weight:500;">Net Cash Flow</div>
            <div class="num" style="font-size:1.08rem; font-weight:700; color:${net >= 0 ? 'var(--positive-text)' : 'var(--negative-text)'};">${net >= 0 ? '+' : '-'}${fmt(Math.abs(net))}</div>
          </div>
        </div>
        <div id="dashCashflowBarsHost" style="height:200px;"></div>
      `;
      window.HearthCharts.renderMonthlyCashflowBars(
        document.getElementById('dashCashflowBarsHost'),
        [...hist, ...fcast],
        { width: 620, height: 200 }
      );
    }

    // E. Budget Pace Card (Monarch Img 11 Exact Anatomy!)
    const budgetCard = document.getElementById('dashBudgetCard');
    if (budgetCard) {
      const incomeBudget = Number(data.settings?.monthly_take_home_income || 10400);
      const incomeActual = Number(cur.income || 0);
      const fixedCats = cats.filter(c => c.is_fixed);
      const flexCats = cats.filter(c => !c.is_fixed);
      const fixedBudget = fixedCats.reduce((s, c) => s + Number(c.monthly_budget || 0), 0);
      const fixedActual = fixedCats.reduce((s, c) => s + Number(c.current_spend || 0), 0);
      const flexBudget = flexCats.reduce((s, c) => s + Number(c.monthly_budget || 0), 0);
      const flexActual = flexCats.reduce((s, c) => s + Number(c.current_spend || 0), 0);

      // Day-of-month pace marker (only meaningful for single month; show 100% or today's day %)
      const today = new Date();
      const daysInMo = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();
      const pacePct = Math.min(96, Math.max(6, Math.round((today.getDate() / daysInMo) * 100)));

      const makePaceRow = (label, planned, actual, verb, isIncome = false) => {
        const pct = planned > 0 ? Math.min(100, Math.round((actual / planned) * 100)) : 0;
        const rem = planned - actual;
        const isOver = !isIncome && rem < 0;
        const remText = isOver
          ? `${fmt(Math.abs(rem))} <span class="pace-remaining-label">over</span>`
          : `${fmt(Math.max(0, rem))} <span class="pace-remaining-label">remaining</span>`;
        return `
          <div class="pace-row">
            <div class="pace-top">
              <span class="pace-name">${esc(label)}</span>
              <span class="pace-planned num">${fmt(planned)} planned</span>
            </div>
            <div class="pace-track">
              <div class="pace-fill ${isOver ? 'is-over' : ''}" style="width:${pct}%;"></div>
              <div class="pace-tick" style="left:${pacePct}%;" title="Month pace (${pacePct}%)"></div>
            </div>
            <div class="pace-bottom">
              <span class="pace-actual num">${fmt(actual)} ${verb}</span>
              <span class="pace-remaining num ${isOver ? 'is-over' : ''}">${remText}</span>
            </div>
          </div>
        `;
      };

      budgetCard.innerHTML = `
        <div class="card-header" style="margin-bottom:0.8rem;">
          <div>
            <div class="card-title">Budget</div>
            <div class="card-subtitle">${esc(periodLabel)}</div>
          </div>
          <button type="button" class="card-action-link" onclick="switchTab('budget')">Open budget ${SVG_CHEVRON_RIGHT}</button>
        </div>
        ${makePaceRow('Income', incomeBudget, incomeActual, 'earned', true)}
        ${makePaceRow('Fixed Expenses', fixedBudget, fixedActual, 'spent', false)}
        ${makePaceRow('Flexible Expenses', flexBudget, flexActual, 'spent', false)}
      `;
    }

    // F. Top Categories Card
    const topCatCard = document.getElementById('dashTopCategoriesCard');
    if (topCatCard) {
      const sorted = [...cats].filter(c => (c.current_spend || 0) > 0).sort((a, b) => b.current_spend - a.current_spend);
      const totalSpend = sorted.reduce((s, c) => s + c.current_spend, 0) || 1;
      const top5 = sorted.slice(0, 6);
      topCatCard.innerHTML = `
        <div class="card-header" style="margin-bottom:0.7rem;">
          <div class="card-title">Top Spending</div>
          <button type="button" class="card-action-link" onclick="openReportsSpending()">Spending report ${SVG_CHEVRON_RIGHT}</button>
        </div>
        ${top5.length === 0
          ? `<div style="color:var(--text-muted); font-size:0.84rem; padding:0.75rem 0;">No expenses recorded for this period.</div>`
          : top5.map((c, idx) => {
              const pct = Math.round((c.current_spend / totalSpend) * 100);
              const color = getCategoryColor(c, idx);
              return `
                <button type="button" onclick="openReportsSpendingCategory(${c.id})" style="width:100%; background:transparent; border:none; padding:0.46rem 0; cursor:pointer; font-family:inherit; text-align:left; display:block;">
                  <div style="display:flex; justify-content:space-between; align-items:center; font-size:0.84rem; margin-bottom:0.28rem;">
                    <span style="display:inline-flex; align-items:center; gap:0.45rem; color:var(--text); font-weight:500;">
                      <span class="dot" style="background:${color};"></span>
                      <span>${esc(c.name)}</span>
                    </span>
                    <span class="num" style="color:var(--text); font-weight:600;">${fmt(c.current_spend)} <span style="color:var(--text-muted); font-weight:400; font-size:0.76rem; margin-left:4px;">${pct}%</span></span>
                  </div>
                  <div class="budget-thin-bar" style="margin-top:0;">
                    <div class="budget-thin-fill" style="width:${Math.max(2, pct)}%; background:${color};"></div>
                  </div>
                </button>
              `;
            }).join('')
        }
      `;
    }

    // G. Goals & Bridge Snapshot Card
    const goalsSnap = document.getElementById('dashGoalsSnapshotCard');
    if (goalsSnap) {
      const wf = data.cashWaterfall || {};
      const ts = data.forecast?.transitionScenario || {};
      const isBalanced = Number(ts.transitionProjectedNetCashflow || 0) >= 0;
      const hysaPct = Math.min(100, Number(wf.hysaFundedPct || 0));
      const checkingPct = wf.checkingFloor > 0 ? Math.min(100, Math.round((wf.checkingBalance / wf.checkingFloor) * 100)) : 100;
      goalsSnap.innerHTML = `
        <div class="card-header" style="margin-bottom:0.7rem;">
          <div class="card-title">Household Targets &amp; Bridge</div>
          <button type="button" class="card-action-link" onclick="switchTab('goals')">All goals ${SVG_CHEVRON_RIGHT}</button>
        </div>
        <div class="pace-row" style="padding-top:0;">
          <div class="pace-top">
            <span class="pace-name">High-Yield Savings</span>
            <span class="pace-planned num">${fmt(wf.hysaCap || 25000)} target</span>
          </div>
          <div class="pace-track"><div class="pace-fill is-teal" style="width:${hysaPct}%;"></div></div>
          <div class="pace-bottom">
            <span class="pace-actual num">${fmtExact(wf.hysaBalance || 0)}</span>
            <span class="pace-remaining num">${hysaPct}% funded</span>
          </div>
        </div>
        <div class="pace-row">
          <div class="pace-top">
            <span class="pace-name">Primary Checking Floor</span>
            <span class="pace-planned num">${fmt(wf.checkingFloor || 8000)} target</span>
          </div>
          <div class="pace-track"><div class="pace-fill" style="width:${checkingPct}%;"></div></div>
          <div class="pace-bottom">
            <span class="pace-actual num">${fmtExact(wf.checkingBalance || 0)}</span>
            <span class="pace-remaining num">${wf.checkingDelta >= 0 ? `+${fmt(wf.checkingDelta)} above floor` : `${fmt(Math.abs(wf.checkingDelta))} below`}</span>
          </div>
        </div>
        <div style="display:flex; justify-content:space-between; align-items:center; padding-top:0.75rem; margin-top:0.25rem; border-top:1px solid var(--border-subtle); gap:0.5rem;">
          <div>
            <div style="font-size:0.82rem; font-weight:600; color:var(--text);">Transition Bridge Plan</div>
            <div style="font-size:0.75rem; color:var(--text-muted);">${isBalanced ? `Balanced (+${fmt(ts.transitionProjectedNetCashflow)}/mo) at ${ts.rsuSellPct ?? 50}% RSU` : `${fmt(Math.abs(ts.transitionProjectedNetCashflow))}/mo gap modeled`}</div>
          </div>
          <button type="button" class="btn btn-secondary btn-sm" onclick="openBudgetSubtab('bridge')">Simulate</button>
        </div>
      `;
    }
  }

  function renderDashboardRecentCard(state) {
    const el = document.getElementById('dashRecentTxCard');
    if (!el) return;
    const rows = (state.periodTransactions || state.transactions || []).slice(0, 7);
    const catColorMap = new Map((state.categories || []).map((c, i) => [Number(c.id), getCategoryColor(c, i)]));
    el.innerHTML = `
      <div class="ledger-card-top">
        <div class="card-title">Recent Transactions</div>
        <button type="button" class="card-action-link" onclick="switchTab('transactions')">View all ${SVG_CHEVRON_RIGHT}</button>
      </div>
      ${rows.length === 0
        ? `<div style="padding:1.5rem; text-align:center; color:var(--text-muted); font-size:0.84rem;">No transactions recorded in this period.</div>`
        : rows.map(t => {
            const isIncome = t.type === 'income';
            const isTransfer = t.type === 'transfer';
            const hasRec = Boolean(t.receipt?.items?.length);
            const catColor = catColorMap.get(Number(t.category_id)) || '#6E747B';
            const initials = (t.merchant || 'TX').replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toUpperCase() || 'TX';
            const prettyDate = esc(window.fmtPrettyDate ? window.fmtPrettyDate(t.tx_date) : t.tx_date);
            return `
              <button type="button" class="tx-row" data-tx-id="${Number(t.id)}" style="grid-template-columns:minmax(0, 1.4fr) minmax(0, 0.9fr) auto 14px;" onclick="openTransactionSlideover(${Number(t.id)})">
                <div class="tx-merchant-cell">
                  <span class="tx-merchant-avatar">${esc(initials)}</span>
                  <div style="min-width:0;">
                    <div class="tx-merchant-name">${esc(t.merchant)}</div>
                    <div style="font-size:0.73rem; color:var(--text-muted);">${prettyDate}${hasRec ? ' · Receipt linked' : ''}</div>
                  </div>
                </div>
                <div class="tx-cat-cell">
                  <span class="dot" style="background:${catColor};"></span>
                  <span>${esc(t.category_name || 'Uncategorized')}</span>
                </div>
                <div class="tx-amount num ${isIncome ? 'is-income' : (isTransfer ? 'is-transfer' : '')}">
                  ${isIncome ? '+' : (isTransfer ? '⇄ ' : '')}${fmtExact(t.amount)}
                </div>
                <span class="tx-chevron">${SVG_CHEVRON_RIGHT}</span>
              </button>
            `;
          }).join('')
      }
    `;
  }

  /* ========================================================================
     2. ACCOUNTS VIEW (Monarch Img 1 & 10)
     ======================================================================== */
  function renderAccounts(data, state) {
    const heroEl = document.getElementById('accountsNetWorthHero');
    const groupsEl = document.getElementById('accountsGroupsList');
    const railEl = document.getElementById('accountsSummaryRail');
    if (!heroEl || !groupsEl || !railEl) return;

    const nw = data?.netWorthSummary;
    if (!nw || !nw.totals) {
      heroEl.innerHTML = `<div style="padding:1.5rem; color:var(--text-muted);">No account balances configured yet.</div>`;
      groupsEl.innerHTML = '';
      railEl.innerHTML = '';
      return;
    }

    const totals = nw.totals;
    const includeEscrow = state.accountsIncludeEscrow !== false;
    const timeframe = state.accountsTimeframe || '6m';
    const summaryMode = state.accountsSummaryMode || 'totals';

    const displayNw = includeEscrow ? totals.netWorthInclEscrow : totals.netWorthExclEscrow;
    const displayAssets = includeEscrow ? totals.totalAssetsInclEscrow : (totals.totalAssetsInclEscrow - totals.escrowTotal);
    const displayVel = includeEscrow
      ? (totals.monthlyNetWorthVelocityInclEscrow ?? totals.monthlyNetWorthVelocity ?? 0)
      : (totals.monthlyNetWorthVelocity ?? 0);
    const velPct = displayNw > 0 ? ((displayVel / displayNw) * 100).toFixed(1) : '0.0';

    heroEl.innerHTML = `
      <div class="nw-hero-header" style="align-items:center;">
        <div>
          <div class="nw-label">Net Worth</div>
          <div class="nw-figure-row">
            <div class="nw-figure num">${fmtExact(displayNw)}</div>
            <div class="nw-delta num ${displayVel < 0 ? 'is-neg' : ''}">
              ${displayVel >= 0 ? '↑' : '↓'} ${fmtExact(Math.abs(displayVel))} (${velPct}%)<span class="nw-delta-sub">projected monthly growth</span>
            </div>
          </div>
        </div>
        <div style="display:flex; align-items:center; gap:0.45rem; flex-wrap:wrap; margin-left:auto;">
          <div class="pill-toggle" role="group" aria-label="Escrow toggle">
            <button type="button" class="pill-toggle-btn ${includeEscrow ? 'active' : ''}" onclick="setAccountsEscrow(true)">Incl. Escrow</button>
            <button type="button" class="pill-toggle-btn ${!includeEscrow ? 'active' : ''}" onclick="setAccountsEscrow(false)">Excl. Escrow</button>
          </div>
          <div class="pill-toggle" role="group" aria-label="Timeframe">
            <button type="button" class="pill-toggle-btn ${timeframe === '6m' ? 'active' : ''}" onclick="setAccountsTimeframe('6m')">6M</button>
            <button type="button" class="pill-toggle-btn ${timeframe === '1y' ? 'active' : ''}" onclick="setAccountsTimeframe('1y')">1Y</button>
            <button type="button" class="pill-toggle-btn ${timeframe === 'proj12' ? 'active' : ''}" onclick="setAccountsTimeframe('proj12')">12M Proj</button>
          </div>
        </div>
      </div>
      <div class="nw-chart-wrap" id="accountsNetWorthChartHost"></div>
    `;

    const series = buildNetWorthSeries(data, timeframe, includeEscrow);
    window.HearthCharts.renderNetWorthChart(
      document.getElementById('accountsNetWorthChartHost'),
      series,
      { width: 920, height: 240 }
    );

    // Collapsible Account Group Cards (Img 1)
    const g = nw.groups || {};
    const groupDefs = [
      {
        key: 'cash',
        title: 'Cash',
        accounts: includeEscrow ? [...(g.cash || []), ...(g.escrow || [])] : [...(g.cash || [])],
        total: includeEscrow ? totals.cashPlusEscrowTotal : (totals.cashPlusEscrowTotal - totals.escrowTotal),
        isDebt: false
      },
      {
        key: 'investments',
        title: 'Investments',
        accounts: g.investment || [],
        total: totals.investmentsTotal,
        isDebt: false
      },
      {
        key: 'retirement',
        title: 'Retirement',
        accounts: g.retirement || [],
        total: totals.retirementTotal,
        isDebt: false
      },
      {
        key: 'liabilities',
        title: 'Loans',
        accounts: g.liability || [],
        total: totals.totalLiabilities,
        isDebt: true
      }
    ];

    const collapsed = state.collapsedAccountGroups || {};
    groupsEl.innerHTML = groupDefs.map(grp => {
      const isCollapsed = Boolean(collapsed[grp.key]);
      const groupVel = grp.accounts.reduce((s, a) => s + Number(a.monthly_velocity || 0), 0);
      const deltaText = groupVel > 0
        ? (grp.isDebt ? `↓ ${fmt(groupVel)}/mo principal paydown` : `↑ ${fmt(groupVel)}/mo monthly flow`)
        : `${grp.accounts.length} account${grp.accounts.length === 1 ? '' : 's'}`;
      return `
        <div class="acct-group-card ${isCollapsed ? 'collapsed' : ''}">
          <button type="button" class="acct-group-header" onclick="toggleAccountGroup('${grp.key}')" aria-expanded="${!isCollapsed}">
            <span class="acct-group-left">
              ${SVG_CHEVRON_DOWN}
              <span class="acct-group-name">${esc(grp.title)}</span>
              <span class="acct-group-delta num ${grp.isDebt && groupVel === 0 ? 'is-neg' : ''}">${esc(deltaText)}</span>
            </span>
            <span class="acct-group-total num">${fmtExact(grp.total)}</span>
          </button>
          <div class="acct-group-body">
            ${grp.accounts.map(a => {
              const st = getInstitutionStyle(a.institution, a.name);
              const sparkVals = buildAccountSparklineValues(a);
              const sparkColor = grp.isDebt ? '#D13838' : '#0E8FA8';
              return `
                <button type="button" class="acct-row" data-account-slug="${esc(a.slug)}" onclick="openAccountSlideover(this.dataset.accountSlug)">
                  <div class="acct-row-info">
                    <span class="inst-badge" style="background:${st.bg}; color:${st.fg};">${esc(st.code)}</span>
                    <div style="min-width:0;">
                      <div class="acct-row-name">${esc(a.name)}</div>
                      <div class="acct-row-sub">${esc(a.institution)} · ${esc(a.owner)}</div>
                    </div>
                  </div>
                  ${window.HearthCharts.renderMiniSparkline(sparkVals, sparkColor)}
                  <div class="acct-row-balance">
                    <div class="acct-row-amt num">${fmtExact(a.current_balance)}</div>
                    <div class="acct-row-time">Snapshot ${esc(a.baseline_date || '')}</div>
                  </div>
                </button>
              `;
            }).join('')}
          </div>
        </div>
      `;
    }).join('');

    // Right Summary Rail (Assets & Liabilities Stacked Bars + Totals/Percent Toggle — Img 1)
    const cashPure = Math.max(0, Number(totals.cashPlusEscrowTotal || 0) - Number(totals.escrowTotal || 0));
    const assetSlices = [
      { label: 'Retirement', value: Number(totals.retirementTotal || 0), color: '#0E8FA8' },
      { label: 'Investments', value: Number(totals.investmentsTotal || 0), color: '#7C5CFA' },
      { label: 'Cash', value: cashPure, color: '#2B9E68' },
      ...(includeEscrow && Number(totals.escrowTotal || 0) > 0
        ? [{ label: 'Escrow', value: Number(totals.escrowTotal || 0), color: '#EE632C' }]
        : [])
    ].filter(x => x.value > 0);
    const assetSum = assetSlices.reduce((s, x) => s + x.value, 0) || 1;

    const liabAccounts = g.liability || [];
    const liabColors = ['#E6A817', '#D13838', '#EE632C'];
    const liabSlices = liabAccounts.map((a, idx) => ({
      label: a.name.split('(')[0].trim(),
      value: Number(a.current_balance || 0),
      color: liabColors[idx % liabColors.length]
    })).filter(x => x.value > 0);
    const liabSum = liabSlices.reduce((s, x) => s + x.value, 0) || 1;

    const fmtSummaryVal = (v, sum) => summaryMode === 'percent'
      ? `${((v / sum) * 100).toFixed(1)}%`
      : fmtExact(v);

    railEl.innerHTML = `
      <div class="card-header" style="margin-bottom:0.65rem;">
        <div class="card-title">Summary</div>
        <div class="pill-toggle" role="group" aria-label="Summary display mode">
          <button type="button" class="pill-toggle-btn ${summaryMode === 'totals' ? 'active' : ''}" onclick="setAccountsSummaryMode('totals')">Totals</button>
          <button type="button" class="pill-toggle-btn ${summaryMode === 'percent' ? 'active' : ''}" onclick="setAccountsSummaryMode('percent')">Percent</button>
        </div>
      </div>

      <div class="stacked-section">
        <div class="stacked-header">
          <span class="stacked-title">Assets</span>
          <span class="stacked-total num">${fmtExact(displayAssets)}</span>
        </div>
        <div class="stacked-bar">
          ${assetSlices.map(s => `<div style="width:${((s.value / assetSum) * 100).toFixed(2)}%; background:${s.color};" title="${esc(s.label)}: ${fmtExact(s.value)}"></div>`).join('')}
        </div>
        <div class="stacked-legend">
          ${assetSlices.map(s => `
            <div class="stacked-legend-row">
              <span class="stacked-legend-left"><span class="dot" style="background:${s.color};"></span>${esc(s.label)}</span>
              <span class="num" style="font-weight:600; color:var(--text);">${fmtSummaryVal(s.value, assetSum)}</span>
            </div>
          `).join('')}
        </div>
      </div>

      <div class="stacked-section">
        <div class="stacked-header">
          <span class="stacked-title">Liabilities</span>
          <span class="stacked-total num">${fmtExact(totals.totalLiabilities)}</span>
        </div>
        <div class="stacked-bar">
          ${liabSlices.map(s => `<div style="width:${((s.value / liabSum) * 100).toFixed(2)}%; background:${s.color};" title="${esc(s.label)}: ${fmtExact(s.value)}"></div>`).join('')}
        </div>
        <div class="stacked-legend">
          ${liabSlices.map(s => `
            <div class="stacked-legend-row">
              <span class="stacked-legend-left"><span class="dot" style="background:${s.color};"></span>${esc(s.label)}</span>
              <span class="num" style="font-weight:600; color:var(--text);">${fmtSummaryVal(s.value, liabSum)}</span>
            </div>
          `).join('')}
        </div>
      </div>

      <div style="padding-top:0.85rem; margin-top:0.4rem; border-top:1px solid var(--border-subtle); display:flex; justify-content:space-between; font-size:0.83rem;">
        <span style="color:var(--text-muted);">12-Month Projected</span>
        <strong class="num" style="color:var(--positive-text);">${fmtExact(totals.projected12MoNetWorth)}</strong>
      </div>
    `;
  }

  /* ========================================================================
     3. REPORTS VIEW (Monarch Img 3 Cash Flow Sankey + Img 4 Spending Donut)
     ======================================================================== */
  function buildMacroExpenseGroups(cats) {
    const groupsDef = [
      { key: 'housing', name: 'Housing & Childcare', color: '#E6A817', slugs: ['mortgage', 'daycare', 'utilities'] },
      { key: 'food', name: 'Food & Groceries', color: '#2B9E68', slugs: ['kroger', 'costco', 'dining'] },
      { key: 'auto', name: 'Financial & Auto', color: '#D9468F', slugs: ['car_payment', 'student_loans', 'insurance'] },
      { key: 'living', name: 'Shopping & Living', color: '#3B74E0', slugs: ['amazon', 'household', 'subscriptions', 'healthcare', 'pets'] }
    ];

    const used = new Set();
    const result = groupsDef.map(gd => {
      const matched = cats
        .filter(c => gd.slugs.includes(c.slug) && (c.current_spend || 0) > 0)
        .sort((a, b) => b.current_spend - a.current_spend);
      matched.forEach(m => used.add(m.id));
      return {
        name: gd.name,
        color: gd.color,
        value: matched.reduce((s, c) => s + Number(c.current_spend || 0), 0),
        categories: matched.map(c => ({ id: c.id, name: c.name, value: Number(c.current_spend || 0) }))
      };
    });

    // Any custom/unmatched categories go into Shopping & Living
    const extras = cats.filter(c => !used.has(c.id) && (c.current_spend || 0) > 0);
    if (extras.length > 0) {
      const target = result[result.length - 1];
      extras.forEach(c => {
        target.value += Number(c.current_spend || 0);
        target.categories.push({ id: c.id, name: c.name, value: Number(c.current_spend || 0) });
      });
    }

    return result.filter(g => g.value > 0).sort((a, b) => b.value - a.value);
  }

  function renderReports(data, state) {
    if (!data) return;
    const sub = state.reportsSubtab || 'cashflow';
    const cur = data.currentSummary || {};
    const periodLabel = getPeriodDisplayLabel(data);
    const cats = (data.categoryAnalytics || []).filter(c => !c.is_transfer);

    // Subview A: Cash Flow (Img 3)
    if (sub === 'cashflow') {
      const kpiEl = document.getElementById('reportsCashflowKpis');
      const cardEl = document.getElementById('reportsSankeyCard');
      const inc = Number(cur.income || 0);
      const exp = Number(cur.expenses || 0);
      const net = Number(cur.netSavings ?? (inc - exp));
      const sr = inc > 0 ? ((net / inc) * 100).toFixed(1) : '0.0';

      if (kpiEl) {
        kpiEl.innerHTML = `
          <div class="report-kpi-card">
            <div class="report-kpi-val num is-income">${fmtExact(inc)}</div>
            <div class="report-kpi-label">Total Income</div>
          </div>
          <div class="report-kpi-card">
            <div class="report-kpi-val num is-expense">${fmtExact(exp)}</div>
            <div class="report-kpi-label">Total Expenses</div>
          </div>
          <div class="report-kpi-card">
            <div class="report-kpi-val num">${net < 0 ? '-' : ''}${fmtExact(Math.abs(net))}</div>
            <div class="report-kpi-label">Total Net Income</div>
          </div>
          <div class="report-kpi-card">
            <div class="report-kpi-val num">${sr}%</div>
            <div class="report-kpi-label">Savings Rate</div>
          </div>
        `;
      }

      if (cardEl) {
        const mode = state.reportsCashflowChartMode || 'sankey';
        cardEl.innerHTML = `
          <div class="card-header">
            <div>
              <div class="nw-label" style="margin-bottom:0.15rem;">Cash Flow</div>
              <div class="card-title">${esc(periodLabel)}</div>
            </div>
            <div class="pill-toggle" role="group" aria-label="Cash flow chart style">
              <button type="button" class="pill-toggle-btn ${mode === 'sankey' ? 'active' : ''}" onclick="setReportsCashflowMode('sankey')">Sankey Flow</button>
              <button type="button" class="pill-toggle-btn ${mode === 'bars' ? 'active' : ''}" onclick="setReportsCashflowMode('bars')">Monthly Trend</button>
            </div>
          </div>
          <div id="reportsCashflowChartHost"></div>
        `;

        const host = document.getElementById('reportsCashflowChartHost');
        if (mode === 'bars') {
          const hist = (data.monthlyTimeline || []).map(m => ({ key: m.month, label: m.label, income: m.income, expenses: m.expenses, isForecast: false }));
          const fcast = (data.forecast?.timelineForecast || []).map(f => ({ key: f.key || f.month, label: `${f.label}*`, income: f.projectedIncome, expenses: f.projectedExpenses, isForecast: true }));
          host.style.height = '310px';
          window.HearthCharts.renderMonthlyCashflowBars(host, [...hist, ...fcast], { width: 880, height: 300 });
        } else {
          host.style.height = 'auto';
          const w = data.wealthSummary || {};
          const { p1, p2 } = getPartnerNames(data);
          const p1Est = Number(w.partner1TwoCheckNetMonthly || 5300);
          const p2Est = Number(w.partner2NetMonthly || 3800);
          const ratioSum = Math.max(1, p1Est + p2Est);
          const incomeSources = inc > 0
            ? [
                { name: `${p1} Paychecks`, value: Number((inc * (p1Est / ratioSum)).toFixed(2)), color: '#0E8FA8' },
                { name: `${p2} Paychecks`, value: Number((inc * (p2Est / ratioSum)).toFixed(2)), color: '#3B74E0' }
              ]
            : [{ name: 'Paychecks', value: exp, color: '#0E8FA8' }];

          window.HearthCharts.renderCashflowSankey(host, {
            totalIncome: inc,
            totalExpenses: exp,
            incomeSources,
            expenseGroups: buildMacroExpenseGroups(cats)
          });
        }
      }
      return;
    }

    // Subview B: Spending (Img 4 — Donut + 3-Column Legend + Filtered Date-Grouped Transactions + Summary)
    if (sub === 'spending') {
      const cardEl = document.getElementById('reportsSpendingCard');
      const txEl = document.getElementById('reportsSpendingTxCard');
      const railEl = document.getElementById('reportsSpendingSummaryRail');

      const sorted = [...cats].filter(c => (c.current_spend || 0) > 0).sort((a, b) => b.current_spend - a.current_spend);
      const totalSpend = sorted.reduce((s, c) => s + Number(c.current_spend || 0), 0);
      const selectedCatId = state.reportsSpendingCategoryId || null;
      const showAll = Boolean(state.reportsShowAllCategories);
      const chartMode = state.reportsSpendingMode || 'donut';

      const displayLimit = showAll ? sorted.length : 11;
      const otherCatIds = new Set(sorted.slice(displayLimit).map(c => String(c.id)));
      const topItems = sorted.slice(0, displayLimit).map((c, idx) => ({
        id: c.id,
        name: c.name,
        value: Number(c.current_spend || 0),
        color: getCategoryColor(c, idx)
      }));
      if (!showAll && sorted.length > displayLimit) {
        const rest = sorted.slice(displayLimit).reduce((s, c) => s + Number(c.current_spend || 0), 0);
        if (rest > 0) {
          topItems.push({ id: 'other', name: 'Everything else', value: rest, color: '#A1A6AE' });
        }
      }

      if (cardEl) {
        const activeCatObj = selectedCatId === 'other'
          ? { id: 'other', name: 'Everything else' }
          : (selectedCatId ? sorted.find(c => String(c.id) === String(selectedCatId)) : null);
        cardEl.innerHTML = `
          <div class="card-header">
            <div>
              <div class="nw-label" style="margin-bottom:0.15rem;">Spending by Category</div>
              <div style="display:flex; align-items:center; gap:0.65rem; flex-wrap:wrap;">
                <div class="card-title">${esc(periodLabel)}</div>
                ${activeCatObj ? `<button type="button" class="badge badge-fixed" style="border:none; cursor:pointer;" onclick="selectReportsSpendingCategory(null)">Filtered: ${esc(activeCatObj.name)} ×</button>` : ''}
              </div>
            </div>
            <div class="pill-toggle" role="group" aria-label="Spending chart view">
              <button type="button" class="pill-toggle-btn ${chartMode === 'donut' ? 'active' : ''}" onclick="setReportsSpendingMode('donut')">Donut</button>
              <button type="button" class="pill-toggle-btn ${chartMode === 'bars' ? 'active' : ''}" onclick="setReportsSpendingMode('bars')">Ranked Bars</button>
            </div>
          </div>
          ${sorted.length === 0
            ? `<div style="padding:2rem; text-align:center; color:var(--text-muted);">No spending recorded for this period.</div>`
            : (chartMode === 'donut'
              ? `
                <div class="spending-donut-layout">
                  <div class="donut-stage" id="reportsDonutStage"></div>
                  <div>
                    <div class="spending-legend-grid" id="reportsDonutLegend">
                      ${topItems.map(item => {
                        const pct = totalSpend > 0 ? ((item.value / totalSpend) * 100).toFixed(1) : '0.0';
                        const isAct = selectedCatId && String(selectedCatId) === String(item.id);
                        return `
                          <button type="button" class="spending-legend-item ${isAct ? 'is-active' : ''}" data-cat-id="${esc(item.id)}" onclick="selectReportsSpendingCategory(this.dataset.catId)">
                            <span class="dot" style="background:${item.color}; margin-top:5px;"></span>
                            <div>
                              <div class="spending-legend-name">${esc(item.name)}</div>
                              <div class="spending-legend-val num">${fmtExact(item.value)} (${pct}%)</div>
                            </div>
                          </button>
                        `;
                      }).join('')}
                    </div>
                    ${sorted.length > 11 ? `
                      <div style="text-align:center; margin-top:0.85rem;">
                        <button type="button" class="btn-link-teal" onclick="toggleReportsShowAllCategories()">
                          ${showAll ? 'Show top categories' : `Show all ${sorted.length} categories`}
                        </button>
                      </div>
                    ` : ''}
                  </div>
                </div>
              `
              : `
                <div style="display:flex; flex-direction:column; gap:0.55rem;">
                  ${sorted.map((c, idx) => {
                    const pct = totalSpend > 0 ? ((c.current_spend / totalSpend) * 100).toFixed(1) : '0.0';
                    const color = getCategoryColor(c, idx);
                    const isAct = selectedCatId && String(selectedCatId) === String(c.id);
                    return `
                      <button type="button" class="spending-legend-item ${isAct ? 'is-active' : ''}" style="display:block; width:100%;" data-cat-id="${Number(c.id)}" onclick="selectReportsSpendingCategory(this.dataset.catId)">
                        <div style="display:flex; justify-content:space-between; font-size:0.84rem; margin-bottom:0.3rem;">
                          <span style="display:inline-flex; align-items:center; gap:0.45rem; font-weight:600; color:var(--text);"><span class="dot" style="background:${color};"></span>${esc(c.name)}</span>
                          <span class="num" style="font-weight:600;">${fmtExact(c.current_spend)} <span style="color:var(--text-muted); font-weight:400;">(${pct}%)</span></span>
                        </div>
                        <div class="budget-thin-bar" style="margin-top:0;"><div class="budget-thin-fill" style="width:${Math.max(1.5, Number(pct))}%; background:${color};"></div></div>
                      </button>
                    `;
                  }).join('')}
                </div>
              `)
          }
        `;

        if (chartMode === 'donut' && sorted.length > 0) {
          const donutCtrl = window.HearthCharts.renderSpendingDonut(
            document.getElementById('reportsDonutStage'),
            topItems,
            totalSpend,
            {
              selectedId: selectedCatId,
              onHover: (id) => {
                document.querySelectorAll('#reportsDonutLegend .spending-legend-item').forEach(btn => {
                  btn.classList.toggle('is-active', id !== null && String(btn.dataset.catId) === String(id));
                });
              },
              onSelect: (id) => window.selectReportsSpendingCategory(id)
            }
          );
          document.querySelectorAll('#reportsDonutLegend .spending-legend-item').forEach(btn => {
            btn.addEventListener('mouseenter', () => {
              const found = donutCtrl?.slices?.find(s => String(s.id) === String(btn.dataset.catId));
              if (found) donutCtrl.showTip(found);
            });
            btn.addEventListener('mouseleave', () => donutCtrl?.hideTip());
          });
        }
      }

      // Filtered transactions & Summary below the Spending chart (Img 4 bottom half)
      const periodTxs = (state.periodTransactions || state.transactions || []).filter(t => t.type === 'expense');
      const filteredTxs = selectedCatId === 'other'
        ? periodTxs.filter(t => otherCatIds.has(String(t.category_id)))
        : (selectedCatId
          ? periodTxs.filter(t => String(t.category_id) === String(selectedCatId))
          : periodTxs);

      if (txEl && window.renderDateGroupedLedgerHtml) {
        txEl.innerHTML = `
          <div class="ledger-card-top">
            <div class="card-title">Transactions${selectedCatId ? ` (${filteredTxs.length})` : ''}</div>
            <button type="button" class="card-action-link" onclick="switchTab('transactions')">Full ledger ${SVG_CHEVRON_RIGHT}</button>
          </div>
          ${window.renderDateGroupedLedgerHtml(filteredTxs.slice(0, 60))}
        `;
      }
      if (railEl && window.renderTransactionsSummaryHtml) {
        railEl.innerHTML = window.renderTransactionsSummaryHtml(filteredTxs, { compact: true, exportSource: 'summary' });
      }
      return;
    }

    // Subview C: Income
    if (sub === 'income') {
      const kpiEl = document.getElementById('reportsIncomeKpis');
      const txEl = document.getElementById('reportsIncomeTxCard');
      const railEl = document.getElementById('reportsIncomeSummaryRail');
      const incTxs = (state.periodTransactions || state.transactions || []).filter(t => t.type === 'income');
      const w = data.wealthSummary || {};
      const { p1, p2 } = getPartnerNames(data);
      const p1Sum = incTxs.filter(t => t.member === 'Partner 1' || /ACME TECH/i.test(`${t.merchant} ${t.raw_description}`)).reduce((s, t) => s + t.amount, 0);
      const p2Sum = incTxs.filter(t => t.member === 'Partner 2' || /METRO HEALTH/i.test(`${t.merchant} ${t.raw_description}`)).reduce((s, t) => s + t.amount, 0);

      if (kpiEl) {
        kpiEl.innerHTML = `
          <div class="report-kpi-card">
            <div class="report-kpi-val num is-income">${fmtExact(cur.income || 0)}</div>
            <div class="report-kpi-label">Net Paycheck Income</div>
          </div>
          <div class="report-kpi-card">
            <div class="report-kpi-val num">${fmtExact(p1Sum)}</div>
            <div class="report-kpi-label">${esc(p1)} Deposits (Shown)</div>
          </div>
          <div class="report-kpi-card">
            <div class="report-kpi-val num">${fmtExact(p2Sum)}</div>
            <div class="report-kpi-label">${esc(p2)} Deposits (Shown)</div>
          </div>
          <div class="report-kpi-card">
            <div class="report-kpi-val num is-income">${fmtExact((w.preTaxRetirementTotal || 0) + (w.partner1RsuNetMonthly || 0))}</div>
            <div class="report-kpi-label">401(k) + Net RSU Vest</div>
          </div>
        `;
      }
      if (txEl && window.renderDateGroupedLedgerHtml) {
        txEl.innerHTML = `
          <div class="ledger-card-top">
            <div class="card-title">Deposits &amp; Paychecks (${incTxs.length})</div>
          </div>
          ${window.renderDateGroupedLedgerHtml(incTxs)}
        `;
      }
      if (railEl && window.renderTransactionsSummaryHtml) {
        railEl.innerHTML = window.renderTransactionsSummaryHtml(incTxs, { compact: true, exportSource: 'summary' }) + `
          <div style="margin-top:0.75rem; padding-top:0.75rem; border-top:1px solid var(--border-subtle); text-align:center;">
            <button type="button" class="btn-link-teal" onclick="switchReportsSubtab('taxes')">Multi-year Tax Returns (2013+) ›</button>
          </div>
        `;
      }
      return;
    }

    // Subview D: Tax Returns (Annual Form 1040 & W-2 History 2013–Present)
    if (sub === 'taxes') {
      renderTaxReturnsView(state);
    }
  }

  function renderTaxReturnsView(state) {
    const emptyEl = document.getElementById('reportsTaxEmptyState');
    const popEl = document.getElementById('reportsTaxPopulated');
    const kpiEl = document.getElementById('reportsTaxKpis');
    const chartCard = document.getElementById('reportsTaxChartCard');
    const tableCard = document.getElementById('reportsTaxTableCard');
    if (!emptyEl || !popEl) return;

    const taxData = state.taxReturnsData || { returns: [], timeline: [], summary: {} };
    const rows = taxData.returns || [];
    const timeline = taxData.timeline || [];
    const s = taxData.summary || {};

    if (rows.length === 0) {
      emptyEl.style.display = 'block';
      popEl.style.display = 'none';
      emptyEl.innerHTML = `
        <div class="card" style="max-width:660px; margin:1.5rem auto; padding:2rem 1.75rem; text-align:center;">
          <div style="width:44px; height:44px; margin:0 auto 0.9rem; border-radius:10px; background:var(--teal-soft); color:var(--teal); display:flex; align-items:center; justify-content:center;">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>
          </div>
          <div style="font-size:1.08rem; font-weight:700; color:var(--text); margin-bottom:0.35rem;">Track year-over-year tax returns &amp; W-2 income</div>
          <p style="font-size:0.85rem; color:var(--text-secondary); max-width:500px; margin:0 auto 1.25rem; line-height:1.55;">
            Add annual Form 1040 and W-2 box totals going back to 2013—drop a folder of PDFs, snap photos of paper returns, or enter boxes manually. Only numeric totals are stored; SSNs, PDFs, and photos are never saved.
          </p>
          <div style="display:flex; justify-content:center; gap:0.6rem; flex-wrap:wrap;">
            <button type="button" class="btn" onclick="openTaxBulkModal()">Bulk import PDFs / photos</button>
            <button type="button" class="btn btn-secondary" onclick="openTaxReturnModal()">+ Add single year</button>
          </div>
        </div>
      `;
      return;
    }

    emptyEl.style.display = 'none';
    popEl.style.display = 'block';

    const yoyBadge = s.latestYoyGrowthPct !== null && s.latestYoyGrowthPct !== undefined
      ? `${s.latestYoyGrowthPct >= 0 ? '+' : ''}${s.latestYoyGrowthPct}% YoY`
      : (s.latestAnnualizedGrowthPct !== null && s.latestAnnualizedGrowthPct !== undefined
        ? `~${s.latestAnnualizedGrowthPct >= 0 ? '+' : ''}${s.latestAnnualizedGrowthPct}%/yr`
        : `${s.yearsCount} ${s.yearsCount === 1 ? 'year' : 'years'} logged`);

    if (kpiEl) {
      kpiEl.innerHTML = `
        <div class="report-kpi-card">
          <div class="report-kpi-val num is-income">${fmt(s.latestTrueGross)}</div>
          <div class="report-kpi-label">${s.latestYear} Gross Income (${esc(yoyBadge)})</div>
        </div>
        <div class="report-kpi-card">
          <div class="report-kpi-val num">${s.latestEffectiveTotalRate}%</div>
          <div class="report-kpi-label">${s.latestYear} Total Eff. Tax (Fed ${s.latestEffectiveFedRate}%)</div>
        </div>
        <div class="report-kpi-card">
          <div class="report-kpi-val num">${fmt(s.latestAfterTaxCash)}</div>
          <div class="report-kpi-label">${s.latestYear} After-Tax Cash</div>
        </div>
        <div class="report-kpi-card">
          <div class="report-kpi-val num">${fmt(s.totalCareerIncome)}</div>
          <div class="report-kpi-label">Cumulative (${s.earliestYear}–${s.latestYear})</div>
        </div>
      `;
    }

    const mode = state.taxChartMode || 'income_taxes';
    if (chartCard) {
      chartCard.innerHTML = `
        <div class="card-header">
          <div>
            <div class="nw-label" style="margin-bottom:0.15rem;">Multi-Year Income &amp; Tax History</div>
            <div class="card-title">${s.earliestYear === s.latestYear ? s.latestYear : `${s.earliestYear} – ${s.latestYear}`} (${s.yearsCount} ${s.yearsCount === 1 ? 'year' : 'years'}) · Click any year to edit</div>
          </div>
          <div class="pill-toggle" role="group" aria-label="Tax chart view">
            <button type="button" class="pill-toggle-btn ${mode === 'income_taxes' ? 'active' : ''}" onclick="setTaxChartMode('income_taxes')">Income &amp; Taxes</button>
            <button type="button" class="pill-toggle-btn ${mode === 'tax_rate' ? 'active' : ''}" onclick="setTaxChartMode('tax_rate')">Effective Tax %</button>
            <button type="button" class="pill-toggle-btn ${mode === 'partner_split' ? 'active' : ''}" onclick="setTaxChartMode('partner_split')">Partner Split</button>
          </div>
        </div>
        <div id="reportsTaxChartHost" style="min-height:285px;"></div>
      `;
      const { p1, p2 } = getPartnerNames(state.dashboard);
      window.HearthCharts.renderTaxHistoryChart(
        document.getElementById('reportsTaxChartHost'),
        timeline,
        mode,
        { partner1Name: p1, partner2Name: p2 }
      );
    }

    if (tableCard) {
      tableCard.innerHTML = `
        <div class="ledger-card-top">
          <div>
            <div class="card-title">Annual Tax Returns</div>
            <div class="card-subtitle">Employee-only 401(k) &amp; HSA deferrals (excludes employer match) · Click any row to edit</div>
          </div>
          <div style="display:flex; gap:0.5rem; flex-wrap:wrap;">
            <button type="button" class="btn btn-secondary btn-sm" onclick="exportTaxReturnsCsv()">Download CSV</button>
            <button type="button" class="btn btn-secondary btn-sm" onclick="openTaxBulkModal()">Bulk import PDFs / photos</button>
            <button type="button" class="btn btn-sm" onclick="openTaxReturnModal()">+ Add tax return data</button>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Year</th>
                <th>Status</th>
                <th style="text-align:right;">Gross / AGI</th>
                <th style="text-align:right;">YoY</th>
                <th style="text-align:right;">Federal Tax</th>
                <th style="text-align:right;">State + FICA</th>
                <th style="text-align:right;">Eff. Tax</th>
                <th style="text-align:right;">Emp. 401(k)/HSA</th>
                <th style="text-align:right;">After-Tax Cash</th>
              </tr>
            </thead>
            <tbody>
              ${rows.map(r => {
                let yoyHtml = '<span style="color:var(--text-muted);">—</span>';
                if (r.yoy_growth_pct !== null && r.yoy_growth_pct !== undefined) {
                  yoyHtml = `<span class="num" style="font-weight:600; color:${r.yoy_growth_pct >= 0 ? 'var(--positive-text)' : 'var(--negative-text)'};">${r.yoy_growth_pct >= 0 ? '+' : ''}${r.yoy_growth_pct}%</span>`;
                } else if (r.annualized_growth_pct !== null && r.annualized_growth_pct !== undefined && (r.year_gap || 0) > 1) {
                  yoyHtml = `<span class="num" title="${Number(r.year_gap)}-year annualized rate" style="font-weight:500; font-size:0.78rem; color:var(--text-muted);">~${r.annualized_growth_pct >= 0 ? '+' : ''}${r.annualized_growth_pct}%/yr</span>`;
                }
                return `
                  <tr style="cursor:pointer;" onclick="openTaxReturnModal(${Number(r.tax_year)})" title="Edit ${Number(r.tax_year)} tax return">
                    <td>
                      <button type="button" class="table-row-link" style="font-weight:700;" onclick="event.stopPropagation(); openTaxReturnModal(${Number(r.tax_year)})">${Number(r.tax_year)}</button>
                      ${r.notes ? `<div style="font-size:0.72rem; color:var(--text-muted);">${esc(r.notes)}</div>` : ''}
                    </td>
                    <td><span class="badge badge-neutral">${esc(r.filing_status)}</span></td>
                    <td class="num" style="text-align:right;">
                      <div style="font-weight:600;">${fmt(r.true_gross_income)}</div>
                      <div style="font-size:0.72rem; color:var(--text-muted);">AGI ${fmt(r.agi)}</div>
                    </td>
                    <td style="text-align:right;">${yoyHtml}</td>
                    <td class="num" style="text-align:right;">${fmt(r.federal_tax)}</td>
                    <td class="num" style="text-align:right; color:var(--text-secondary);">${fmt(Number(r.state_local_tax || 0) + Number(r.fica_tax || 0))}</td>
                    <td class="num" style="text-align:right;">
                      <div style="font-weight:600;">${r.effective_total_rate}%</div>
                      <div style="font-size:0.71rem; color:var(--text-muted);">Fed ${r.effective_fed_rate}%</div>
                    </td>
                    <td class="num" style="text-align:right; color:var(--teal-text); font-weight:600;">
                      ${fmt(r.personal_retirement_total)}
                      ${r.personal_retirement_rate > 0 ? `<div style="font-size:0.71rem; color:var(--text-muted); font-weight:500;">${r.personal_retirement_rate}% of gross</div>` : ''}
                    </td>
                    <td class="num" style="text-align:right; font-weight:600; color:var(--positive-text);">${fmt(r.after_tax_cash)}</td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      `;
    }
  }

  /* ========================================================================
     4. BUDGET & FORECAST VIEW (Monarch Img 6, 7, 8, 9 + Bridge Plan)
     ======================================================================== */
  function renderBudget(data, state) {
    if (!data) return;
    const sub = state.budgetSubtab || 'budget';
    const cur = data.currentSummary || {};
    const cats = data.categoryAnalytics || [];
    const transfers = data.transferAnalytics || [];
    const w = data.wealthSummary || {};

    if (sub === 'budget') {
      const noticeEl = document.getElementById('budgetOneTimeNotice');
      const tableEl = document.getElementById('budgetTableContainer');
      const railEl = document.getElementById('budgetSummaryRail');

      if (noticeEl) {
        const ot = data.oneTimeSummary;
        noticeEl.innerHTML = (ot && ot.txCount > 0)
          ? `<div style="display:flex; justify-content:space-between; align-items:center; gap:0.75rem; flex-wrap:wrap; background:var(--bg-card); border:1px solid var(--border); border-radius:var(--radius-sm); padding:0.65rem 1rem; margin-bottom:1rem; font-size:0.82rem; color:var(--text-secondary);">
               <span><strong>${ot.txCount} one-time purchases</strong> (${fmt(ot.totalAmount)} total) are isolated so recurring monthly budgets stay accurate.</span>
               <button type="button" class="btn-link-teal" onclick="openDrilldown('one_time')">Review one-time items</button>
             </div>`
          : '';
      }

      const incomePlanned = Number(data.settings?.monthly_take_home_income || 10400);
      const incomeActual = Number(cur.income || 0);
      const incomeRem = incomePlanned - incomeActual;
      const incomePct = incomePlanned > 0 ? Math.min(100, Math.round((incomeActual / incomePlanned) * 100)) : 0;

      const fixedCats = cats.filter(c => c.is_fixed);
      const flexCats = cats.filter(c => !c.is_fixed);

      const renderBudgetRow = (c, idx, isTransfer = false) => {
        const budget = Number(c.monthly_budget || 0);
        const actual = Number(c.current_spend || 0);
        const remRounded = Math.round(budget - actual);
        const pct = budget > 0 ? Math.min(100, Math.round((actual / budget) * 100)) : (actual > 0 ? 100 : 0);
        const isOver = !isTransfer && budget > 0 && remRounded < 0;
        const pillClass = isOver ? 'rem-pill-neg' : (remRounded === 0 ? 'rem-pill-zero' : 'rem-pill-pos');
        const remLabel = remRounded < 0 ? `-${fmt(Math.abs(remRounded))}` : fmt(remRounded);
        const color = getCategoryColor(c, idx);
        return `
          <div class="budget-row-wrap">
            <div class="budget-row-main">
              <button type="button" class="budget-cat-btn" onclick="openDrilldown('category', ${c.id})" title="Inspect ${esc(c.name)} transactions">
                <span class="dot" style="background:${color};"></span>
                <span style="white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${esc(c.name)}</span>
              </button>
              <div class="budget-input-wrap">
                <div class="budget-input-box">
                  <span class="budget-input-prefix">$</span>
                  <input type="number" class="budget-input num" value="${Math.round(budget)}" aria-label="${esc(c.name)} monthly budget" onchange="updateCategoryBudget(${c.id}, this.value)" />
                </div>
              </div>
              <div class="budget-actual num">${fmt(actual)}</div>
              <div class="budget-rem-wrap">
                <span class="rem-pill num ${pillClass}">${remLabel}</span>
              </div>
            </div>
            <div class="budget-thin-bar">
              <div class="budget-thin-fill ${isOver ? 'is-over' : ''}" style="width:${pct}%;"></div>
            </div>
          </div>
        `;
      };

      const renderGroupCard = (key, sectionLabel, list, isTransfer = false) => {
        const totBudget = list.reduce((s, c) => s + Number(c.monthly_budget || 0), 0);
        const totActual = list.reduce((s, c) => s + Number(c.current_spend || 0), 0);
        const totRem = totBudget - totActual;
        const isCollapsed = Boolean(state.collapsedBudgetGroups?.[key]);
        return `
          <div class="budget-group-card">
            <div class="budget-group-bar">
              <button type="button" onclick="toggleBudgetGroup('${key}')" style="background:transparent; border:none; display:inline-flex; align-items:center; gap:0.4rem; font:inherit; color:inherit; cursor:pointer; padding:0;">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="transform:${isCollapsed ? 'rotate(-90deg)' : 'none'}; transition:transform 0.14s ease;"><polyline points="6 9 12 15 18 9"/></svg>
                <span>${esc(sectionLabel)}</span>
              </button>
              <span>Budget</span>
              <span>Actual</span>
              <span>Remaining</span>
            </div>
            <div class="budget-section-summary">
              <span>${esc(sectionLabel)}</span>
              <span class="num">${fmt(totBudget)}</span>
              <span class="num">${fmt(totActual)}</span>
              <span class="num" style="color:${totRem < 0 ? 'var(--negative-text)' : 'var(--positive-text)'};">${totRem < 0 ? `-${fmt(Math.abs(totRem))}` : fmt(totRem)}</span>
            </div>
            ${isCollapsed ? '' : list.map((c, idx) => renderBudgetRow(c, idx, isTransfer)).join('')}
          </div>
        `;
      };

      if (tableEl) {
        tableEl.innerHTML = `
          <div class="budget-group-card">
            <div class="budget-group-bar">
              <span>Income</span>
              <span>Budget</span>
              <span>Actual</span>
              <span>Remaining</span>
            </div>
            <div class="budget-row-wrap">
              <div class="budget-row-main">
                <button type="button" class="budget-cat-btn" onclick="openDrilldown('income')">
                  <span class="dot" style="background:var(--positive);"></span>
                  <span>Household Paychecks</span>
                </button>
                <div class="budget-input-wrap">
                  <div class="budget-input-box">
                    <span class="budget-input-prefix">$</span>
                    <input type="number" class="budget-input num" value="${Math.round(incomePlanned)}" aria-label="Planned monthly net income" onchange="quickUpdateMonthlyIncome(this.value)" />
                  </div>
                </div>
                <div class="budget-actual num">${fmt(incomeActual)}</div>
                <div class="budget-rem-wrap">
                  <span class="rem-pill num ${incomeRem <= 0 ? 'rem-pill-zero' : 'rem-pill-pos'}">${fmt(Math.max(0, incomeRem))}</span>
                </div>
              </div>
              <div class="budget-thin-bar">
                <div class="budget-thin-fill" style="width:${incomePct}%;"></div>
              </div>
            </div>
          </div>

          ${renderGroupCard('fixed', 'Fixed Expenses', fixedCats, false)}
          ${renderGroupCard('flexible', 'Flexible Expenses', flexCats, false)}
          ${transfers.length > 0 ? renderGroupCard('transfers', 'Internal Transfers & Savings', transfers, true) : ''}
        `;
      }

      if (railEl) {
        const fixedBudget = fixedCats.reduce((s, c) => s + Number(c.monthly_budget || 0), 0);
        const fixedActual = fixedCats.reduce((s, c) => s + Number(c.current_spend || 0), 0);
        const flexBudget = flexCats.reduce((s, c) => s + Number(c.monthly_budget || 0), 0);
        const flexActual = flexCats.reduce((s, c) => s + Number(c.current_spend || 0), 0);
        const totalExpBudget = fixedBudget + flexBudget;
        const totalExpActual = fixedActual + flexActual;
        const leftToBudget = incomePlanned - totalExpBudget;
        const railTab = state.budgetSummaryTab || 'summary';
        const savingsGoal = Number(data.settings?.savings_goal_monthly || 2200);
        const wealthActual = Number(w.totalWealthBuilt || Math.max(0, incomeActual - totalExpActual));

        const makeRailBar = (name, planned, actual, verb, tintClass = '') => {
          const pct = planned > 0 ? Math.min(100, Math.round((actual / planned) * 100)) : 0;
          const rem = planned - actual;
          const isOver = tintClass === '' && name !== 'Income' && rem < 0;
          return `
            <div class="pace-row">
              <div class="pace-top">
                <span class="pace-name">${esc(name)}</span>
                <span class="pace-planned num">${fmt(planned)} budget</span>
              </div>
              <div class="pace-track">
                <div class="pace-fill ${isOver ? 'is-over' : tintClass}" style="width:${pct}%;"></div>
              </div>
              <div class="pace-bottom">
                <span class="pace-actual num">${fmt(actual)} ${verb}</span>
                <span class="pace-remaining num ${isOver ? 'is-over' : ''}">${isOver ? `${fmt(Math.abs(rem))} over` : `${fmt(Math.max(0, rem))} remaining`}</span>
              </div>
            </div>
          `;
        };

        railEl.innerHTML = `
          <div class="ltb-callout ${leftToBudget < 0 ? 'is-over' : ''}">
            <div class="ltb-amount num">${leftToBudget < 0 ? `-${fmt(Math.abs(leftToBudget))}` : fmt(leftToBudget)}</div>
            <div class="ltb-label">${leftToBudget < 0 ? 'Over-allocated vs net income' : 'Left to budget'}</div>
          </div>

          <div style="display:flex; justify-content:center; margin-bottom:0.9rem;">
            <div class="pill-toggle" role="group" aria-label="Budget summary view">
              <button type="button" class="pill-toggle-btn ${railTab === 'summary' ? 'active' : ''}" onclick="setBudgetSummaryTab('summary')">Summary</button>
              <button type="button" class="pill-toggle-btn ${railTab === 'expenses' ? 'active' : ''}" onclick="setBudgetSummaryTab('expenses')">Expenses</button>
            </div>
          </div>

          ${railTab === 'summary'
            ? `
              ${makeRailBar('Income', incomePlanned, incomeActual, 'earned')}
              ${makeRailBar('Expenses', totalExpBudget, totalExpActual, 'spent')}
              ${makeRailBar('Wealth Goal', savingsGoal, wealthActual, 'built', 'is-teal')}
            `
            : `
              ${makeRailBar('Fixed', fixedBudget, fixedActual, 'spent')}
              ${makeRailBar('Flexible', flexBudget, flexActual, 'spent')}
            `
          }

          <div class="summary-kv-footer">
            <button type="button" class="btn-link-teal" onclick="switchTab('settings')">Open Smart Budget Builder</button>
          </div>
        `;
      }
      return;
    }

    // Subview B: Forecast Multi-Month Matrix (Monarch Img 8!)
    if (sub === 'forecast') {
      const kpiEl = document.getElementById('forecastKpis');
      const cardEl = document.getElementById('forecastMatrixCard');
      const tf = data.forecast?.timelineForecast || [];
      const cf = data.forecast?.categoryForecasts || [];
      const fmList = data.forecast?.futureMonths || [];
      const pastMonths = (data.monthlyTimeline || []).slice(-3);

      if (kpiEl) {
        kpiEl.innerHTML = tf.map(m => `
          <button type="button" class="card" style="margin-bottom:0; text-align:left; cursor:pointer; font-family:inherit;" onclick="openChartPointDrilldown('${esc(m.key || m.month)}', '${esc(m.label)}*', 'expense', true)">
            <div class="nw-label">${esc(m.label)} Projected Spend</div>
            <div class="metric-val num" style="margin:0.2rem 0;">${fmt(m.projectedExpenses)}</div>
            <div class="metric-sub num">Range ${fmt(m.optimisticExpenses)} – ${fmt(m.highSpendExpenses)}</div>
          </button>
        `).join('');
      }

      if (cardEl) {
        const catMap = new Map(cats.map(c => [Number(c.id), c]));
        const allTxs = state.allTransactions && state.allTransactions.length > 0 ? state.allTransactions : (state.periodTransactions || state.transactions || []);

        // Compute per-category actuals for each past month (amortizing spread_months > 1 bills)
        const actualLookup = {};
        pastMonths.forEach(pm => {
          actualLookup[pm.month] = {};
        });
        allTxs.forEach(t => {
          if (t.type !== 'expense' || t.is_one_time) return;
          const mKey = String(t.tx_date || '').slice(0, 7);
          const spread = Math.max(1, Number(t.spread_months || 1));
          const monthlyShare = Number(t.amount || 0) / spread;
          if (spread === 1) {
            if (actualLookup[mKey]) {
              actualLookup[mKey][t.category_id] = (actualLookup[mKey][t.category_id] || 0) + monthlyShare;
            }
          } else {
            const [ty, tm] = mKey.split('-').map(Number);
            if (!Number.isFinite(ty) || !Number.isFinite(tm)) return;
            pastMonths.forEach(pm => {
              const [my, mm] = String(pm.month).split('-').map(Number);
              const diff = (my - ty) * 12 + (mm - tm);
              if (diff >= 0 && diff < spread) {
                actualLookup[pm.month][t.category_id] = (actualLookup[pm.month][t.category_id] || 0) + monthlyShare;
              }
            });
          }
        });

        const incomePastCells = pastMonths.map(pm => `<td class="num" style="text-align:right; font-weight:600; color:var(--positive-text);">${fmt(pm.income)}</td>`).join('');
        const incomeProjCells = tf.map((fm, i) => `<td class="num is-projected ${i === 0 ? 'forecast-split' : ''}" style="text-align:right; font-weight:600; color:var(--positive-text);">${fmt(fm.projectedIncome)}</td>`).join('');

        const totalExpPastCells = pastMonths.map(pm => `<td class="num" style="text-align:right; font-weight:700;">${fmt(pm.expenses)}</td>`).join('');
        const totalExpProjCells = tf.map((fm, i) => `<td class="num ${i === 0 ? 'forecast-split' : ''}" style="text-align:right; font-weight:700;">${fmt(fm.projectedExpenses)}</td>`).join('');

        cardEl.innerHTML = `
          <div class="forecast-matrix-head">
            <div class="card-title">Forecast Schedule</div>
            <div class="forecast-direction">
              <span>← Actual</span>
              <span style="color:var(--border-strong);">|</span>
              <span>Projected →</span>
            </div>
          </div>
          <div class="table-wrap">
            <table class="forecast-table">
              <thead>
                <tr>
                  <th>Category</th>
                  ${pastMonths.map(pm => `<th style="text-align:right;">${esc(pm.label)}</th>`).join('')}
                  ${fmList.map((fm, i) => `<th class="${i === 0 ? 'forecast-split' : ''}" style="text-align:right;">${esc(fm.label)}</th>`).join('')}
                  <th style="text-align:right;">Budget</th>
                </tr>
              </thead>
              <tbody>
                <tr style="background:var(--bg-hover);">
                  <td style="font-weight:700;"><span class="dot" style="background:var(--positive); margin-right:8px;"></span>Income</td>
                  ${incomePastCells}
                  ${incomeProjCells}
                  <td class="num" style="text-align:right; color:var(--text-muted);">${fmt(data.settings?.monthly_take_home_income || 10400)}</td>
                </tr>
                ${cf.map((f, idx) => {
                  const ca = catMap.get(Number(f.category_id)) || {};
                  const color = getCategoryColor(ca, idx);
                  const p0 = f.projections?.[0]?.projected ?? f.next_month_forecast ?? 0;
                  const p1 = f.projections?.[1]?.projected ?? p0;
                  const p2 = f.projections?.[2]?.projected ?? p1;
                  const projVals = [p0, p1, p2];
                  const pastCells = pastMonths.map(pm => {
                    const v = actualLookup[pm.month]?.[f.category_id] ?? 0;
                    return `<td class="num" style="text-align:right;">${fmt(v)}</td>`;
                  }).join('');
                  const projCells = projVals.map((val, i) => {
                    const changed = i > 0 && Math.abs(val - projVals[i - 1]) >= 25;
                    return `<td class="num is-projected ${i === 0 ? 'forecast-split' : ''} ${changed ? 'is-changed' : ''}" style="text-align:right;">${fmt(val)}</td>`;
                  }).join('');
                  const note = f.slug === 'daycare'
                    ? `Yr 1 ${fmt(f.daycare_year1_rate || 2200)} → Yr 2 ${fmt(f.daycare_year2_rate || 2350)}`
                    : (f.slug === 'car_payment' ? 'Includes auto loan payment' : '');
                  return `
                    <tr style="cursor:pointer;" onclick="openDrilldown('category', ${Number(f.category_id)})">
                      <td>
                        <button type="button" class="table-row-link" style="display:flex; align-items:center; gap:0.5rem; font-weight:500;" onclick="event.stopPropagation(); openDrilldown('category', ${Number(f.category_id)})">
                          <span class="dot" style="background:${color};"></span>
                          <span>${esc(f.name)}</span>
                        </button>
                        ${note ? `<div style="font-size:0.72rem; color:var(--text-muted); padding-left:1rem;">${esc(note)}</div>` : ''}
                      </td>
                      ${pastCells}
                      ${projCells}
                      <td class="num" style="text-align:right; color:var(--text-muted);">${fmt(ca.monthly_budget || 0)}</td>
                    </tr>
                  `;
                }).join('')}
                <tr style="border-top:2px solid var(--border); background:var(--bg-subtle);">
                  <td style="font-weight:700;">Total Expenses</td>
                  ${totalExpPastCells}
                  ${totalExpProjCells}
                  <td class="num" style="text-align:right; font-weight:700;">${fmt(cats.reduce((s, c) => s + Number(c.monthly_budget || 0), 0))}</td>
                </tr>
              </tbody>
            </table>
          </div>
        `;
      }
      return;
    }

    // Subview C: Bridge Plan (Hearth Custom Family Planning Tools — Cleanly Restyled)
    if (sub === 'bridge') {
      renderBridgePlan(data);
    }
  }

  function renderBridgePlan(data) {
    const { p1, p2 } = getPartnerNames(data);
    // 1. Cash Waterfall
    const wfEl = document.getElementById('cashWaterfallContainer');
    const wf = data.cashWaterfall;
    const ts = data.forecast?.transitionScenario;
    if (wfEl && wf) {
      const checkingHealthy = wf.checkingDelta >= 0;
      const hysaFunded = wf.hysaDelta >= 0;
      const over100Rsu = wf.rsuTrueUpPct > 100;
      wfEl.innerHTML = `
        <div class="card card-flush" style="margin-bottom:0;">
          <div class="ledger-card-top">
            <div>
              <div class="card-title">Cash Waterfall &amp; RSU True-Up</div>
              <div class="card-subtitle">Hold ${fmt(wf.checkingFloor)} in Primary Checking → fill ${fmt(wf.hysaCap)} in High-Yield Savings → overflow to investments</div>
            </div>
            <span class="badge ${over100Rsu ? 'badge-up' : 'badge-down'} num">
              ${over100Rsu
                ? `Shortfall: ${fmt(wf.shortfallAfterFullRsu)}/mo (${wf.bridgeCushionMonths || 0} mos cushion)`
                : (wf.rsuTrueUpNeededMonthly > 0
                  ? `True-up: ${fmt(wf.rsuTrueUpNeededMonthly)}/mo (${wf.rsuTrueUpPct}% of vest)`
                  : 'Covered by paychecks')}
            </span>
          </div>
          <div class="waterfall-grid">
            <div class="waterfall-cell">
              <div class="metric-kicker">
                <span>1. Checking floor (${fmt(wf.checkingFloor)})</span>
                <span class="badge ${checkingHealthy ? 'badge-down' : 'badge-up'} num">${checkingHealthy ? `+${fmt(wf.checkingDelta)}` : `-${fmt(Math.abs(wf.checkingDelta))}`}</span>
              </div>
              <div class="metric-val num">${fmt(wf.checkingBalance)}</div>
              <div class="metric-sub">${checkingHealthy ? 'Above operating floor' : 'Needs refill to floor'}</div>
            </div>
            <div class="waterfall-cell">
              <div class="metric-kicker">
                <span>2. High-Yield Savings (${fmt(wf.hysaCap)})</span>
                <span class="badge ${hysaFunded ? 'badge-down' : 'badge-neutral'} num">${hysaFunded ? 'Funded' : `${wf.hysaFundedPct}%`}</span>
              </div>
              <div class="metric-val num">${fmt(wf.hysaBalance)}</div>
              <div class="budget-thin-bar" style="margin-top:0.5rem;"><div class="budget-thin-fill" style="width:${wf.hysaFundedPct}%;"></div></div>
            </div>
            <div class="waterfall-cell">
              <div class="metric-kicker">
                <span>3. Monthly RSU true-up</span>
                <span class="badge ${over100Rsu ? 'badge-up' : 'badge-neutral'} num">${wf.rsuTrueUpPct}% of vest</span>
              </div>
              <div class="metric-val num" style="color:${over100Rsu ? 'var(--negative-text)' : 'var(--text)'};">${fmt(wf.rsuTrueUpNeededMonthly)}<span style="font-size:0.8rem; font-weight:500; color:var(--text-muted);">/mo</span></div>
              <div class="metric-sub num">At ${ts?.equityStressPct || 0}% equity shock (${fmt(wf.stressedRsuNetMonthly)}/mo vest)</div>
            </div>
            <div class="waterfall-cell">
              <div class="metric-kicker"><span>4. Overflow to stocks</span></div>
              <div class="metric-val num" style="color:var(--positive-text);">${fmt(wf.overflowToStocksMonthly)}<span style="font-size:0.8rem; font-weight:500; color:var(--text-muted);">/mo</span></div>
              <div class="metric-sub num">+${fmt(wf.twoExtraPaychecksAnnual)}/yr from two 3-check months</div>
            </div>
          </div>
        </div>
      `;
    }

    // 2. Transition Bridge & Daycare Runway Simulator
    const scEl = document.getElementById('dashboardScenarioContainer');
    if (scEl && ts) {
      const totalIn = Math.max(1, Number(ts.transitionProjectedIncome || 0));
      const totalOut = Math.max(1, Number(ts.transitionProjectedExpenses || 0));
      const scaleMax = Math.max(totalIn, totalOut) * 1.06;
      const paycheckPct = Math.min(100, Math.round((Math.max(0, ts.transitionProjectedIncomeBeforeRsu || 0) / scaleMax) * 100));
      const rsuPct = Math.min(100 - paycheckPct, Math.round((Math.max(0, ts.rsuMonthlyCashUsed || 0) / scaleMax) * 100));
      const breakevenPct = Math.min(98, Math.round((totalOut / scaleMax) * 100));
      const isBalanced = Number(ts.transitionProjectedNetCashflow || 0) >= 0;
      const kidsCount = Number(ts.daycareKidsCount ?? 2) === 1 ? 1 : 2;
      const oneKidRate = Math.round(((ts.daycareRateYear2 || 2350) * 0.53) / 25) * 25;
      const effectiveDaycare = Number(ts.effectiveDaycareRate ?? (kidsCount === 1 ? oneKidRate : (ts.daycareRateYear2 || 2350)));
      const stressPct = Number(ts.equityStressPct || 0);
      const stressedRsuNet = Number(ts.stressedRsuNetMonthly ?? ts.partner1RsuNetMonthly ?? 1820);
      const exactBreakevenVal = Math.min(100, Number(ts.rsuPctNeededForBreakeven || 0));

      scEl.innerHTML = `
        <div class="card-header">
          <div>
            <div class="card-title">Transition Bridge &amp; Daycare Runway Simulator</div>
            <div class="card-subtitle">Model ${esc(p2)}'s work hours, Year-2 daycare relief, equity stock stress, and monthly RSU true-up</div>
          </div>
          <span class="badge ${isBalanced ? 'badge-down' : 'badge-up'} num">${isBalanced ? `Balanced (+${fmt(ts.transitionProjectedNetCashflow)}/mo)` : `${fmt(Math.abs(ts.transitionProjectedNetCashflow))}/mo gap`}</span>
        </div>

        <div class="runway-bridge">
          <div class="runway-bridge-top">
            <div style="display:flex; align-items:center; gap:1rem; flex-wrap:wrap;">
              <span style="display:inline-flex; align-items:center; gap:0.35rem;"><span class="dot" style="background:var(--positive);"></span>Paychecks <strong class="num">${fmt(ts.transitionProjectedIncomeBeforeRsu)}</strong></span>
              <span style="display:inline-flex; align-items:center; gap:0.35rem;"><span class="dot" style="background:var(--teal);"></span>RSU True-Up (${ts.rsuSellPct}%) <strong class="num">+${fmt(ts.rsuMonthlyCashUsed)}</strong></span>
            </div>
            <div class="num">Projected monthly spend: <strong>${fmt(ts.transitionProjectedExpenses)}/mo</strong></div>
          </div>
          <div class="runway-bar-track">
            <div class="runway-seg-paycheck" style="width:${paycheckPct}%;"></div>
            <div class="runway-seg-rsu" style="width:${rsuPct}%;"></div>
            <div class="runway-breakeven-marker" style="left:${breakevenPct}%;">
              <span class="runway-marker-label num ${breakevenPct > 78 ? 'is-right' : (breakevenPct < 22 ? 'is-left' : '')}">Breakeven ${fmt(ts.transitionProjectedExpenses)}</span>
            </div>
          </div>
        </div>

        <div class="bridge-controls-grid">
          <div class="bridge-box">
            <div class="bridge-label">${esc(p2)}'s work hours</div>
            <div class="segmented-control segmented-4">
              <button type="button" class="segmented-btn ${ts.partner2TransitionMode === 'keep_income' ? 'active' : ''}" onclick="updateScenarioSetting('partner2_transition_mode', 'keep_income')">100%</button>
              <button type="button" class="segmented-btn ${ts.partner2TransitionMode === 'part_time' ? 'active' : ''}" onclick="updateScenarioSetting('partner2_transition_mode', 'part_time')">50%</button>
              <button type="button" class="segmented-btn ${ts.partner2TransitionMode === 'prn_25' ? 'active' : ''}" onclick="updateScenarioSetting('partner2_transition_mode', 'prn_25')">25%</button>
              <button type="button" class="segmented-btn ${ts.partner2TransitionMode === 'full_time_no_work' ? 'active' : ''}" onclick="updateScenarioSetting('partner2_transition_mode', 'full_time_no_work')">0%</button>
            </div>
          </div>
          <div class="bridge-box">
            <div class="bridge-label">Daycare load (Year 1 vs Year 2 school age)</div>
            <div class="segmented-control segmented-2">
              <button type="button" class="segmented-btn ${kidsCount === 2 ? 'active' : ''}" onclick="updateScenarioSetting('daycare_kids_count', '2')">2 kids (${fmt(ts.daycareRateYear2 || 2350)})</button>
              <button type="button" class="segmented-btn ${kidsCount === 1 ? 'active' : ''}" onclick="updateScenarioSetting('daycare_kids_count', '1')">1 kid · Yr 2 (${fmt(oneKidRate)})</button>
            </div>
          </div>
        </div>

        <div class="stress-panel-grid">
          <div class="bridge-box">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:0.4rem; margin-bottom:0.4rem;">
              <span style="font-size:0.82rem; font-weight:600;">RSU True-Up Sold: <span class="num">${ts.rsuSellPct}% (+${fmt(ts.rsuMonthlyCashUsed)}/mo)</span></span>
              <button type="button" class="btn btn-secondary btn-sm" onclick="updateScenarioSetting('rsu_sell_pct_transition', '${exactBreakevenVal}')">Set breakeven (${ts.rsuPctNeededForBreakeven}%)</button>
            </div>
            <input type="range" aria-label="RSU true-up percentage sold" min="0" max="100" step="5" value="${ts.rsuSellPct}" onchange="updateScenarioSetting('rsu_sell_pct_transition', this.value)" style="width:100%; accent-color:var(--teal); cursor:pointer;" />
            <div style="display:flex; justify-content:space-between; font-size:0.75rem; color:var(--text-muted); margin-top:0.25rem;">
              <span class="num">Selling ${ts.rsuSellPct}% of ${fmt(stressedRsuNet)}/mo</span>
              <span class="num">Kept invested: <strong style="color:var(--positive-text);">${fmt(ts.rsuMonthlyRetainedSavings)}/mo</strong></span>
            </div>
          </div>
          <div class="bridge-box">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:0.4rem; margin-bottom:0.4rem;">
              <span style="font-size:0.82rem; font-weight:600;">Equity Stock Stress: <span class="num">${stressPct > 0 ? '+' : ''}${stressPct}%</span></span>
              ${stressPct !== 0 ? `<button type="button" class="btn btn-secondary btn-sm" onclick="updateScenarioSetting('equity_stress_pct', '0')">Reset 0%</button>` : `<span class="num" style="font-size:0.75rem; color:var(--text-muted);">${fmt(stressedRsuNet)}/mo net vest</span>`}
            </div>
            <input type="range" aria-label="Equity stock stress percentage" min="-30" max="20" step="5" value="${stressPct}" onchange="updateScenarioSetting('equity_stress_pct', this.value)" style="width:100%; accent-color:var(--accent); cursor:pointer;" />
            <div style="display:flex; justify-content:space-between; font-size:0.75rem; color:var(--text-muted); margin-top:0.25rem;">
              <span>Range: -30% to +20%</span>
              <span class="num">Stressed vest: <strong>${fmt(stressedRsuNet)}/mo</strong></span>
            </div>
          </div>
        </div>

        <div style="display:flex; flex-direction:column; gap:0.45rem; margin-bottom:1rem;">
          <label class="scenario-lever-row">
            <span style="display:flex; align-items:center; gap:0.55rem;">
              <input type="checkbox" ${ts.deferStudentLoans ? 'checked' : ''} onchange="updateScenarioSetting('defer_student_loans_transition', this.checked ? '1' : '0')" style="width:auto;" />
              <span><strong>Defer student loans during transition</strong> (pause while enrolled)</span>
            </span>
            <strong class="num" style="color:var(--positive-text);">+${fmt(ts.studentLoanMonthlyRelief)}/mo</strong>
          </label>
          <label class="scenario-lever-row">
            <span style="display:flex; align-items:center; gap:0.55rem;">
              <input type="checkbox" ${ts.adjustW4Mfj ? 'checked' : ''} onchange="updateScenarioSetting('adjust_w4_mfj_transition', this.checked ? '1' : '0')" style="width:auto;" />
              <span><strong>Update W-4 withholding</strong> for single-income Married Filing Jointly</span>
            </span>
            <strong class="num" style="color:var(--positive-text);">+${fmt(ts.w4MonthlyBoost || 320)}/mo</strong>
          </label>
          <label class="scenario-lever-row">
            <span style="display:flex; align-items:center; gap:0.55rem;">
              <input type="checkbox" ${ts.pauseAfterTax401k ? 'checked' : ''} onchange="updateScenarioSetting('pause_aftertax_401k_transition', this.checked ? '1' : '0')" style="width:auto;" />
              <span><strong>Pause after-tax 401(k) contributions</strong> (keeps full pre-tax max + match)</span>
            </span>
            <strong class="num" style="color:var(--positive-text);">+${fmt(ts.afterTax401kMonthlyBoost || 217)}/mo</strong>
          </label>
          <label class="scenario-lever-row">
            <span style="display:flex; align-items:center; gap:0.55rem;">
              <input type="checkbox" ${ts.pauseOptionalServices ? 'checked' : ''} onchange="updateScenarioSetting('pause_optional_services', this.checked ? '1' : '0')" style="width:auto;" />
              <span><strong>Pause optional household services</strong> (e.g. house cleaning)</span>
            </span>
            <strong class="num" style="color:var(--text-secondary);">+${fmt(ts.optionalServicesMonthlyRelief)}/mo</strong>
          </label>
        </div>

        <div class="grid-4" style="padding-top:0.85rem; border-top:1px solid var(--border-subtle);">
          <div>
            <div style="font-size:0.74rem; color:var(--text-muted);">Paycheck take-home</div>
            <div class="num" style="font-size:1.05rem; font-weight:700;">${fmt(ts.transitionProjectedIncomeBeforeRsu)}/mo</div>
            <div style="font-size:0.72rem; color:var(--text-muted);">26-chk avg: ${fmt(ts.transitionProjectedIncome26CheckAvg - ts.rsuMonthlyCashUsed)}/mo</div>
          </div>
          <div>
            <div style="font-size:0.74rem; color:var(--text-muted);">RSU true-up (${ts.rsuSellPct}%)</div>
            <div class="num" style="font-size:1.05rem; font-weight:700; color:var(--teal);">+${fmt(ts.rsuMonthlyCashUsed)}/mo</div>
            <div style="font-size:0.72rem; color:var(--text-muted);">Total cash in: ${fmt(ts.transitionProjectedIncome)}/mo</div>
          </div>
          <div>
            <div style="font-size:0.74rem; color:var(--text-muted);">Projected spend</div>
            <div class="num" style="font-size:1.05rem; font-weight:700;">${fmt(ts.transitionProjectedExpenses)}/mo</div>
            <div style="font-size:0.72rem; color:var(--text-muted);">Daycare: ${fmt(effectiveDaycare)}/mo (${kidsCount} ${kidsCount === 1 ? 'kid' : 'kids'})</div>
          </div>
          <div>
            <div style="font-size:0.74rem; color:var(--text-muted);">Monthly net cashflow</div>
            <div class="num" style="font-size:1.05rem; font-weight:700; color:${isBalanced ? 'var(--positive-text)' : 'var(--negative-text)'};">${isBalanced ? '+' : ''}${fmt(ts.transitionProjectedNetCashflow)}/mo</div>
            <div style="font-size:0.72rem; color:var(--text-muted);">Saving ${fmt((data.wealthSummary?.partner1Employee401kMonthly || 1717) + ts.rsuMonthlyRetainedSavings)}/mo in personal 401k + RSU</div>
          </div>
        </div>
      `;
    }

    // 3. Paystub, 401(k) & RSU Wealth Tracker
    const wbEl = document.getElementById('wealthBreakdownContainer');
    const w = data.wealthSummary || {};
    if (wbEl) {
      const suffix = data.activeMonth === 'all' ? ' total' : '/mo';
      wbEl.innerHTML = `
        <div class="card-header">
          <div>
            <div class="card-title">Paystub, 401(k) &amp; RSU Savings Contributions</div>
            <div class="card-subtitle">Your employee retirement deferrals, net RSU vests, and post-tax transfers (excludes employer match)</div>
          </div>
          <span class="badge badge-down num">${w.trueTotalSavingsRate || 0}% Personal Savings Rate</span>
        </div>
        <div class="grid-4" style="margin-bottom:0.85rem;">
          <div class="bridge-box">
            <div class="bridge-label">${esc(p1)} 401(k) (Employee)</div>
            <div class="metric-val num" style="color:var(--positive-text);">${fmt(w.partner1Employee401kMonthly || ((w.partner1401kMonthly || 1500) + (w.partner1AfterTax401kMonthly || 217)))}${suffix}</div>
            <div class="metric-sub">Pre-tax ${fmt(w.partner1401kMonthly || 1500)} · After-tax ${fmt(w.partner1AfterTax401kMonthly || 217)} (excl. match)</div>
          </div>
          <div class="bridge-box">
            <div class="bridge-label">${esc(p1)} Net RSU Vest</div>
            <div class="metric-val num" style="color:var(--teal);">${fmt(w.partner1RsuNetMonthly || 1820)}${suffix}</div>
            <div class="metric-sub">Gross ${fmt(w.partner1RsuGrossMonthly || 2800)}/mo after tax withholding</div>
          </div>
          <div class="bridge-box">
            <div class="bridge-label">${esc(p2)} 401(k)</div>
            <div class="metric-val num" style="color:var(--positive-text);">${fmt(w.partner2401kMonthly || 308)}${suffix}</div>
            <div class="metric-sub" style="display:flex; align-items:center; gap:0.35rem;">
              <span>Rate:</span>
              <select aria-label="${esc(p2)} 401(k) contribution percentage" onchange="quickUpdate401k(${Number(w.partner1401kAnnual ?? 18000)}, this.value)" style="padding:0.12rem 0.35rem; font-size:0.74rem; width:66px;">
                ${[4, 5, 5.5, 6, 7, 8, 10].map(p => `<option value="${p}" ${Number(w.partner2401kPct ?? 6) === p ? 'selected' : ''}>${p}%</option>`).join('')}
              </select>
            </div>
          </div>
          <div class="bridge-box">
            <div class="bridge-label">Brokerage &amp; HYSA Transfers</div>
            <div class="metric-val num">${fmt(w.postTaxTransfersTotal || 0)}${suffix}</div>
            <div class="metric-sub">Brokerage ${fmt(w.brokerageTransfers || 0)} · HYSA ${fmt(w.hysaTransfers || 0)}</div>
          </div>
        </div>
        <div style="display:flex; justify-content:space-between; align-items:center; padding-top:0.75rem; border-top:1px solid var(--border-subtle); font-size:0.86rem;">
          <span style="color:var(--text-secondary); font-weight:600;">Total Monthly Personal Savings (Employee 401k + Net RSUs + Transfers + Surplus)</span>
          <strong class="num" style="font-size:1.05rem; color:var(--positive-text);">+${fmt(w.totalWealthBuilt || 0)}${suffix}</strong>
        </div>
      `;
    }
  }

  /* ========================================================================
     5. GOALS VIEW (Monarch Img 5 & 10 Clean Progress Cards)
     ======================================================================== */
  function renderGoals(data) {
    const el = document.getElementById('goalsContainer');
    if (!el || !data) return;
    const nw = data.netWorthSummary || {};
    const accs = nw.accounts || [];
    const totals = nw.totals || {};
    const wf = data.cashWaterfall || {};
    const w = data.wealthSummary || {};

    const findAcc = (slug) => accs.find(a => a.slug === slug);
    const hysa = findAcc('high_yield_savings');
    const checking = findAcc('primary_checking');
    const kids = accs.find(a => a.slug === 'kids_college_fund' || a.auto_rule_type === 'kids_brokerage_transfers' || /kids/i.test(a.owner || ''));
    const autoLoan = accs.find(a => a.slug === 'auto_loan_debt' || a.auto_rule_type === 'auto_loan_amortization');
    const kidsSlug = kids?.slug || 'kids_college_fund';
    const autoBase = Number(autoLoan?.baseline_balance || 0);
    const autoCur = Number(autoLoan?.current_balance ?? autoBase);
    const autoTarget = Math.max(autoBase, autoCur, 1);

    const goals = [
      {
        title: 'High-Yield Savings Reserve',
        sub: 'High-yield emergency & bridge cushion',
        current: Number(hysa?.current_balance ?? wf.hysaBalance ?? 0),
        target: Number(wf.hysaCap || 25000),
        color: '#1C8A56',
        bg: 'var(--positive-soft)',
        icon: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>`,
        onClick: `openAccountSlideover('high_yield_savings')`
      },
      {
        title: 'Primary Checking Operating Floor',
        sub: 'Minimum working cash buffer before transfers',
        current: Number(checking?.current_balance ?? wf.checkingBalance ?? 0),
        target: Number(wf.checkingFloor || 8000),
        color: '#0E8FA8',
        bg: 'var(--teal-soft)',
        icon: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="20" height="14" rx="2"/><line x1="2" y1="10" x2="22" y2="10"/></svg>`,
        onClick: `openAccountSlideover('primary_checking')`
      },
      {
        title: kids?.name || "Kids' 529 / Custodial Fund",
        sub: `Kids' investing · +${fmt(kids?.monthly_velocity || 400)}/mo auto-transfers`,
        current: Number(kids?.current_balance || 0),
        target: Math.max(20000, Math.ceil((Number(kids?.projected_12mo_balance || 15000)) / 5000) * 5000),
        color: '#7C5CFA',
        bg: 'rgba(124, 92, 250, 0.12)',
        icon: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M22 10v6M2 10l10-5 10 5-10 5z"/><path d="M6 12v5c3 3 9 3 12 0v-5"/></svg>`,
        onClick: `openAccountSlideover('${esc(kidsSlug)}')`
      },
      {
        title: 'Monthly Personal Savings Target',
        sub: 'Employee 401(k) + Net RSU + Cash Surplus (excl. employer match)',
        current: Number(w.totalWealthBuilt || 0),
        target: Number(data.settings?.savings_goal_monthly || 2200),
        color: '#1C8A56',
        bg: 'var(--positive-soft)',
        icon: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/><polyline points="17 6 23 6 23 12"/></svg>`,
        onClick: `openBudgetSubtab('bridge')`
      },
      {
        title: 'Retirement 401(k) Milestone',
        sub: 'Rollover + Employer 401(k)',
        current: Number(totals.retirementTotal || 0),
        target: 250000,
        color: '#0E8FA8',
        bg: 'var(--teal-soft)',
        icon: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 15"/></svg>`,
        onClick: `openAccountSlideover('employer_401k')`
      },
      {
        title: 'Auto Loan Paydown',
        sub: autoLoan ? `Mat. ${autoLoan.maturity_date || '—'} · $${Number(autoLoan.monthly_payment || 0).toFixed(2)}/mo` : 'Auto loan principal progress',
        current: Math.max(0, autoBase - autoCur),
        target: autoTarget,
        color: '#EE632C',
        bg: 'var(--accent-soft)',
        icon: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="1" y="3" width="15" height="13" rx="2"/><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/></svg>`,
        onClick: `openAccountSlideover('${esc(autoLoan?.slug || 'auto_loan_debt')}')`,
        isDebtPayoff: true
      }
    ];

    el.innerHTML = `
      <div class="goals-list">
        ${goals.map(g => {
          const pct = g.target > 0 ? Math.min(100, Math.max(2, Math.round((g.current / g.target) * 100))) : 0;
          return `
            <div class="goal-card" role="button" tabindex="0" onclick="${g.onClick}" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();${g.onClick};}">
              <div class="goal-icon-tile" style="background:${g.bg}; color:${g.color};">${g.icon}</div>
              <div class="goal-body">
                <div class="goal-top">
                  <div>
                    <div class="goal-title">${esc(g.title)}</div>
                    <div class="goal-sub">${esc(g.sub)}</div>
                  </div>
                  <div class="goal-amounts">
                    <div class="goal-current num">${fmtExact(g.current)}</div>
                    <div class="goal-target num">${fmt(g.target)} ${g.isDebtPayoff ? 'paid off target' : 'target'}</div>
                  </div>
                </div>
                <div class="goal-track">
                  <div class="goal-fill" style="width:${pct}%; background:${g.color};"></div>
                </div>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  return {
    getInstitutionStyle,
    getCategoryColor,
    getPeriodDisplayLabel,
    renderDashboard,
    renderDashboardRecentCard,
    renderAccounts,
    renderReports,
    renderBudget,
    renderBridgePlan,
    renderGoals
  };
})();
