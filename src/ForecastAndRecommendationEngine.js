const { db, PARTNER_1_NAME, PARTNER_2_NAME } = require('./db');

class ForecastAndRecommendationEngine {
  static formatMonthLabel(yyyy, mm) {
    const d = new Date(Number(yyyy), Number(mm) - 1, 1);
    return d.toLocaleString('en-US', { month: 'short', year: '2-digit' });
  }

  static countEffectiveMonths(txGroup) {
    if (!txGroup || txGroup.length === 0) return 1;
    const stmtsByAccount = new Map();
    for (const t of txGroup) {
      if (!t.statement_id) continue;
      const acct = String(t.account_name || 'default').trim().toLowerCase();
      if (!stmtsByAccount.has(acct)) stmtsByAccount.set(acct, new Set());
      stmtsByAccount.get(acct).add(t.statement_id);
    }
    let stmtCount = 0;
    for (const s of stmtsByAccount.values()) stmtCount = Math.max(stmtCount, s.size);
    const uniqueDates = [...new Set(txGroup.map(t => String(t.tx_date || '').slice(0, 10)).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)))].sort();
    let activeDays = 0;
    for (let i = 1; i < uniqueDates.length; i++) {
      const prev = new Date(uniqueDates[i - 1] + 'T00:00:00Z');
      const cur = new Date(uniqueDates[i] + 'T00:00:00Z');
      const diffDays = Math.max(0, (cur - prev) / (1000 * 60 * 60 * 24));
      activeDays += diffDays <= 45 ? diffDays : 28;
    }
    const spanMonths = Math.max(1, Math.round((activeDays + 5) / 30.4375));
    if (stmtCount >= 1 && Math.abs(stmtCount - spanMonths) <= 2) return stmtCount;
    return spanMonths;
  }

  static getMonthsList(minCount = 6) {
    const rows = db.prepare(`
      SELECT substr(tx_date, 1, 7) as m, COUNT(*) as cnt
      FROM transactions
      WHERE length(tx_date) >= 7
      GROUP BY m
      ORDER BY m ASC
    `).all().filter(r => /^\d{4}-\d{2}$/.test(r.m));
    const countMap = new Map(rows.map(r => [r.m, r.cnt]));
    const now = new Date();
    let endYear = now.getFullYear();
    let endMonth = now.getMonth() + 1;
    if (rows.length > 0) {
      const lastKey = rows[rows.length - 1].m;
      const [ly, lm] = lastKey.split('-').map(Number);
      endYear = ly;
      endMonth = lm;
    }
    let span = minCount;
    if (rows.length > 0) {
      const [fy, fm] = rows[0].m.split('-').map(Number);
      const diff = (endYear - fy) * 12 + (endMonth - fm) + 1;
      span = Math.max(minCount, Math.min(24, diff));
    }
    const months = [];
    for (let i = span - 1; i >= 0; i--) {
      const d = new Date(endYear, endMonth - 1 - i, 1);
      const yyyy = d.getFullYear();
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const key = `${yyyy}-${mm}`;
      const label = d.toLocaleString('en-US', { month: 'short', year: '2-digit' });
      months.push({ key, label, txCount: countMap.get(key) || 0 });
    }
    return months;
  }

  static getFutureMonthsList(count = 3, lastMonthKey = null) {
    const months = [];
    const now = new Date();
    let baseY = now.getFullYear();
    let baseM = now.getMonth() + 1;
    if (lastMonthKey && /^\d{4}-\d{2}$/.test(lastMonthKey)) {
      const parts = lastMonthKey.split('-').map(Number);
      baseY = parts[0];
      baseM = parts[1];
    }
    for (let i = 1; i <= count; i++) {
      const d = new Date(baseY, baseM - 1 + i, 1);
      const yyyy = d.getFullYear();
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const label = d.toLocaleString('en-US', { month: 'short', year: '2-digit' });
      months.push({ key: `${yyyy}-${mm}`, label });
    }
    return months;
  }

  static computeLinearSlope(values) {
    const n = values.length;
    if (n < 2) return 0;
    let sumX = 0, sumY = 0, sumXY = 0, sumXX = 0;
    for (let i = 0; i < n; i++) {
      sumX += i;
      sumY += values[i];
      sumXY += i * values[i];
      sumXX += i * i;
    }
    const denom = n * sumXX - sumX * sumX;
    if (denom === 0) return 0;
    return (n * sumXY - sumX * sumY) / denom;
  }

  static getEffectiveTxAmount(t, monthKey) {
    if (monthKey === 'all') return t.amount;
    const spread = Math.max(1, Number(t.spread_months || 1));
    const txMonth = String(t.tx_date || '').slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(txMonth) || !/^\d{4}-\d{2}$/.test(monthKey)) return 0;
    if (spread === 1) return txMonth === monthKey ? t.amount : 0;
    const [ty, tm] = txMonth.split('-').map(Number);
    const [my, mm] = monthKey.split('-').map(Number);
    const diff = (my - ty) * 12 + (mm - tm);
    return (diff >= 0 && diff < spread) ? (t.amount / spread) : 0;
  }

  static ensureNetWorthAccounts() {
    db.exec(`
      CREATE TABLE IF NOT EXISTS financial_accounts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        slug TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        institution TEXT NOT NULL,
        account_type TEXT NOT NULL,
        category_group TEXT NOT NULL,
        owner TEXT NOT NULL DEFAULT 'Joint',
        icon TEXT NOT NULL DEFAULT '🏦',
        baseline_balance REAL NOT NULL DEFAULT 0,
        baseline_date TEXT NOT NULL DEFAULT '2026-10-01',
        interest_rate REAL NOT NULL DEFAULT 0,
        monthly_payment REAL NOT NULL DEFAULT 0,
        escrow_monthly REAL NOT NULL DEFAULT 0,
        total_payments INTEGER NOT NULL DEFAULT 0,
        payment_start_date TEXT DEFAULT NULL,
        maturity_date TEXT DEFAULT NULL,
        auto_rule_type TEXT NOT NULL DEFAULT 'manual',
        auto_rule_desc TEXT NOT NULL DEFAULT '',
        display_order INTEGER NOT NULL DEFAULT 10
      );
    `);

    const seedAccounts = [
      {
        slug: 'primary_checking',
        name: 'Primary Checking (...1001)',
        institution: 'First National Bank',
        account_type: 'asset',
        category_group: 'cash',
        owner: 'Joint',
        icon: '🏦',
        baseline_balance: 8500.00,
        baseline_date: '2026-10-01',
        interest_rate: 0.05,
        monthly_payment: 0,
        escrow_monthly: 0,
        total_payments: 0,
        payment_start_date: null,
        maturity_date: null,
        auto_rule_type: 'checking_net_cashflow',
        auto_rule_desc: 'Auto-adjusts by net checking deposits minus payments & transfers after snapshot date',
        display_order: 1
      },
      {
        slug: 'high_yield_savings',
        name: 'High-Yield Savings',
        institution: 'Summit Savings Bank',
        account_type: 'asset',
        category_group: 'cash',
        owner: 'Joint',
        icon: '💰',
        baseline_balance: 24000.00,
        baseline_date: '2026-10-01',
        interest_rate: 4.00,
        monthly_payment: 0,
        escrow_monthly: 0,
        total_payments: 0,
        payment_start_date: null,
        maturity_date: null,
        auto_rule_type: 'hysa_transfers',
        auto_rule_desc: 'Auto-adds monthly savings transfers after snapshot date',
        display_order: 2
      },
      {
        slug: 'mortgage_escrow',
        name: 'Mortgage Escrow Reserve',
        institution: 'HomeLend Mortgage',
        account_type: 'asset',
        category_group: 'escrow',
        owner: 'Joint',
        icon: '🛡️',
        baseline_balance: 3200.00,
        baseline_date: '2026-10-01',
        interest_rate: 0,
        monthly_payment: 0,
        escrow_monthly: 650.00,
        total_payments: 0,
        payment_start_date: '2026-10-01',
        maturity_date: '2055-08',
        auto_rule_type: 'mortgage_escrow_accrual',
        auto_rule_desc: 'Auto-adds +$650.00/mo escrow portion from each mortgage payment after snapshot date',
        display_order: 3
      },
      {
        slug: 'kids_college_fund',
        name: 'Kids 529 / Custodial Fund',
        institution: 'Vanguard Brokerage',
        account_type: 'asset',
        category_group: 'investment',
        owner: 'Kids',
        icon: '🎓',
        baseline_balance: 9500.00,
        baseline_date: '2026-10-01',
        interest_rate: 7.0,
        monthly_payment: 0,
        escrow_monthly: 0,
        total_payments: 0,
        payment_start_date: null,
        maturity_date: null,
        auto_rule_type: 'kids_brokerage_transfers',
        auto_rule_desc: 'Destination for monthly custodial / 529 savings transfers',
        display_order: 4
      },
      {
        slug: 'brokerage_equity_1',
        name: 'Taxable Brokerage Account',
        institution: 'Fidelity Investments',
        account_type: 'asset',
        category_group: 'investment',
        owner: PARTNER_1_NAME,
        icon: '📦',
        baseline_balance: 14200.00,
        baseline_date: '2026-10-01',
        interest_rate: 7.0,
        monthly_payment: 0,
        escrow_monthly: 0,
        total_payments: 0,
        payment_start_date: null,
        maturity_date: null,
        auto_rule_type: 'vested_equity_hold',
        auto_rule_desc: 'Taxable investment account (1-click true-up anytime)',
        display_order: 5
      },
      {
        slug: 'brokerage_rsu',
        name: 'Employer RSU Brokerage',
        institution: 'Charles Schwab',
        account_type: 'asset',
        category_group: 'investment',
        owner: PARTNER_1_NAME,
        icon: '📈',
        baseline_balance: 18500.00,
        baseline_date: '2026-10-01',
        interest_rate: 7.0,
        monthly_payment: 0,
        escrow_monthly: 0,
        total_payments: 0,
        payment_start_date: null,
        maturity_date: null,
        auto_rule_type: 'employer_rsu_vests',
        auto_rule_desc: 'Auto-adds monthly net RSU vests per vest month after snapshot date',
        display_order: 6
      },
      {
        slug: 'rollover_401k',
        name: 'Rollover 401(k)',
        institution: 'Charles Schwab',
        account_type: 'asset',
        category_group: 'retirement',
        owner: PARTNER_1_NAME,
        icon: '🏛️',
        baseline_balance: 94000.00,
        baseline_date: '2026-10-01',
        interest_rate: 7.0,
        monthly_payment: 0,
        escrow_monthly: 0,
        total_payments: 0,
        payment_start_date: null,
        maturity_date: null,
        auto_rule_type: 'rollover_401k_hold',
        auto_rule_desc: 'Rollover retirement balance (1-click true-up anytime)',
        display_order: 7
      },
      {
        slug: 'employer_401k',
        name: `Employer 401(k) Plan — ${PARTNER_1_NAME}`,
        institution: 'Employer 401(k)',
        account_type: 'asset',
        category_group: 'retirement',
        owner: PARTNER_1_NAME,
        icon: '🚀',
        baseline_balance: 28500.00,
        baseline_date: '2026-10-01',
        interest_rate: 7.0,
        monthly_payment: 0,
        escrow_monthly: 0,
        total_payments: 0,
        payment_start_date: null,
        maturity_date: null,
        auto_rule_type: 'employer_401k_paystub',
        auto_rule_desc: 'Auto-adds monthly 401(k) deferrals + employer match from paychecks',
        display_order: 8
      },
      {
        slug: 'home_mortgage_debt',
        name: 'Home Mortgage Loan (6.25% • Mat. 08/2055)',
        institution: 'HomeLend Mortgage',
        account_type: 'liability',
        category_group: 'liability',
        owner: 'Joint',
        icon: '🏠',
        baseline_balance: 265000.00,
        baseline_date: '2026-10-01',
        interest_rate: 6.25,
        monthly_payment: 2150.00,
        escrow_monthly: 650.00,
        total_payments: 346,
        payment_start_date: '2026-10-01',
        maturity_date: '2055-08',
        auto_rule_type: 'mortgage_amortization',
        auto_rule_desc: '6.25% APR • $2,150.00/mo ($1,500.00 P&I + $650.00/mo Escrow)',
        display_order: 9
      },
      {
        slug: 'auto_loan_debt',
        name: 'Family SUV Auto Loan (60 × $465.00)',
        institution: 'Auto Credit Union',
        account_type: 'liability',
        category_group: 'liability',
        owner: 'Joint',
        icon: '🚗',
        baseline_balance: 21400.00,
        baseline_date: '2026-10-01',
        interest_rate: 5.49,
        monthly_payment: 465.00,
        escrow_monthly: 0,
        total_payments: 60,
        payment_start_date: '2026-12-15',
        maturity_date: '2031-11',
        auto_rule_type: 'auto_loan_amortization',
        auto_rule_desc: '60 monthly payments of $465.00 @ 5.49% APR',
        display_order: 10
      }
    ];

    const upsert = db.prepare(`
      INSERT INTO financial_accounts
      (slug, name, institution, account_type, category_group, owner, icon, baseline_balance, baseline_date, interest_rate, monthly_payment, escrow_monthly, total_payments, payment_start_date, maturity_date, auto_rule_type, auto_rule_desc, display_order)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(slug) DO NOTHING
    `);
    for (const a of seedAccounts) {
      upsert.run(
        a.slug, a.name, a.institution, a.account_type, a.category_group, a.owner, a.icon,
        a.baseline_balance, a.baseline_date, a.interest_rate, a.monthly_payment, a.escrow_monthly,
        a.total_payments, a.payment_start_date, a.maturity_date, a.auto_rule_type, a.auto_rule_desc, a.display_order
      );
    }
  }

  static updateNetWorthAccount(slug, newBalance, newDate = null) {
    this.ensureNetWorthAccounts();
    const cleanSlug = String(slug || '').trim();
    const bal = Number(newBalance);
    if (!cleanSlug || !Number.isFinite(bal) || bal < 0) return null;
    const dateVal = (newDate && /^\d{4}-\d{2}-\d{2}$/.test(String(newDate).trim()))
      ? String(newDate).trim()
      : new Date().toISOString().slice(0, 10);
    db.prepare('UPDATE financial_accounts SET baseline_balance = ?, baseline_date = ? WHERE slug = ?').run(bal, dateVal, cleanSlug);
    return db.prepare('SELECT * FROM financial_accounts WHERE slug = ?').get(cleanSlug);
  }

  static amortizeLoan(principal, annualRatePct, monthlyPAndI, paymentsCount) {
    let bal = Math.max(0, Number(principal || 0));
    const r = (Number(annualRatePct || 0) / 100) / 12;
    const pmt = Number(monthlyPAndI || 0);
    let totalPrincipalPaid = 0;
    let totalInterestPaid = 0;
    let lastPrincipal = 0;
    let lastInterest = 0;
    const count = Math.max(0, Math.floor(Number(paymentsCount || 0)));
    for (let i = 0; i < count && bal > 0.01; i++) {
      const interest = bal * r;
      const princ = Math.min(bal, Math.max(0, pmt - interest));
      bal = Math.max(0, bal - princ);
      totalPrincipalPaid += princ;
      totalInterestPaid += interest;
      lastPrincipal = princ;
      lastInterest = interest;
    }
    const nextInterest = bal * r;
    const nextPrincipal = Math.min(bal, Math.max(0, pmt - nextInterest));
    return {
      endingBalance: Number(bal.toFixed(2)),
      totalPrincipalPaid: Number(totalPrincipalPaid.toFixed(2)),
      totalInterestPaid: Number(totalInterestPaid.toFixed(2)),
      nextMonthPrincipal: Number(nextPrincipal.toFixed(2)),
      nextMonthInterest: Number(nextInterest.toFixed(2)),
      lastPrincipal: Number(lastPrincipal.toFixed(2)),
      lastInterest: Number(lastInterest.toFixed(2))
    };
  }

  static getNetWorthSummary(allTxs, checkingTxs, monthlyRates) {
    this.ensureNetWorthAccounts();
    const rows = db.prepare('SELECT * FROM financial_accounts ORDER BY display_order ASC, id ASC').all();
    const p1Total401kMo = Number(monthlyRates?.partner1Total401kWithMatchMonthly ?? 2475.00);
    const p1PerCheck401k = Number(monthlyRates?.partner1PerCheck401k ?? Number((p1Total401kMo / 2).toFixed(2)));
    const p1RsuNetMo = Number(monthlyRates?.partner1RsuNetMonthly ?? 1820.00);
    const avgKidsBrokerageMo = Number(monthlyRates?.avgBrokerageMonthly ?? 0);
    const avgHysaMo = Number(monthlyRates?.avgHysaMonthly ?? 0);

    const accounts = rows.map(acc => {
      const baseBal = Number(acc.baseline_balance || 0);
      const baseDate = String(acc.baseline_date || '2026-10-01');
      const postTxs = allTxs.filter(t => String(t.tx_date || '') > baseDate);
      let autoDelta = 0;
      let currentBalance = baseBal;
      let monthlyVelocity = 0;
      let projected6Mo = baseBal;
      let projected12Mo = baseBal;
      let autoActivityCount = 0;
      let autoStatusText = 'Synced to baseline snapshot';
      let loanDetails = null;

      if (acc.slug === 'primary_checking') {
        const postChk = checkingTxs.filter(t => String(t.tx_date || '') > baseDate);
        const inc = postChk.filter(t => t.type === 'income' || t.is_income).reduce((s, t) => s + t.amount, 0);
        const out = postChk.filter(t => !(t.type === 'income' || t.is_income)).reduce((s, t) => s + t.amount, 0);
        autoDelta = Number((inc - out).toFixed(2));
        currentBalance = Number(Math.max(0, baseBal + autoDelta).toFixed(2));
        monthlyVelocity = 0;
        projected6Mo = currentBalance;
        projected12Mo = currentBalance;
        autoActivityCount = postChk.length;
        autoStatusText = postChk.length > 0
          ? `Auto-adjusted by ${postChk.length} post-${baseDate} checking tx(s) (${autoDelta >= 0 ? '+' : ''}$${autoDelta.toFixed(2)})`
          : `Snapshot as of ${baseDate} • Auto-updates when newer checking statements are uploaded`;
      } else if (acc.slug === 'high_yield_savings') {
        const hysaTxs = postTxs.filter(t => t.category_slug === 'savings_transfer' && !/VANGUARD|CUSTODIAL|FIDELITY|FID BKG|MONEYLINE/i.test(`${t.merchant} ${t.raw_description}`));
        autoDelta = Number(hysaTxs.reduce((s, t) => s + t.amount, 0).toFixed(2));
        currentBalance = Number((baseBal + autoDelta).toFixed(2));
        monthlyVelocity = avgHysaMo;
        projected6Mo = Number((currentBalance + monthlyVelocity * 6).toFixed(2));
        projected12Mo = Number((currentBalance + monthlyVelocity * 12).toFixed(2));
        autoActivityCount = hysaTxs.length;
        autoStatusText = hysaTxs.length > 0
          ? `+${hysaTxs.length} transfer(s) after ${baseDate} (+$${autoDelta.toFixed(2)})`
          : `Snapshot as of ${baseDate} • Auto-adds each HYSA transfer (~+$${monthlyVelocity.toFixed(0)}/mo avg)`;
      } else if (acc.slug === 'kids_college_fund') {
        const fidTxs = postTxs.filter(t => /VANGUARD|CUSTODIAL|FIDELITY|FID BKG|MONEYLINE/i.test(`${t.merchant} ${t.raw_description}`));
        autoDelta = Number(fidTxs.reduce((s, t) => s + t.amount, 0).toFixed(2));
        currentBalance = Number((baseBal + autoDelta).toFixed(2));
        monthlyVelocity = avgKidsBrokerageMo;
        projected6Mo = Number((currentBalance + monthlyVelocity * 6).toFixed(2));
        projected12Mo = Number((currentBalance + monthlyVelocity * 12).toFixed(2));
        autoActivityCount = fidTxs.length;
        autoStatusText = fidTxs.length > 0
          ? `+${fidTxs.length} custodial transfer(s) after ${baseDate} (+$${autoDelta.toFixed(2)})`
          : `Snapshot as of ${baseDate} • Auto-adds monthly custodial / 529 transfers (~+$${monthlyVelocity.toFixed(0)}/mo)`;
      } else if (acc.slug === 'brokerage_equity_1') {
        currentBalance = baseBal;
        autoStatusText = `Snapshot as of ${baseDate} • Taxable brokerage account`;
      } else if (acc.slug === 'brokerage_rsu') {
        const postVestMonths = new Set(
          postTxs
            .filter(t => (t.type === 'income' || t.is_income) && (t.member === 'Partner 1' || /ACME TECH/i.test(`${t.merchant} ${t.raw_description}`)))
            .map(t => String(t.tx_date || '').slice(0, 7))
            .filter(m => m > baseDate.slice(0, 7))
        );
        const vestMonthsElapsed = postVestMonths.size;
        autoDelta = Number((vestMonthsElapsed * p1RsuNetMo).toFixed(2));
        currentBalance = Number((baseBal + autoDelta).toFixed(2));
        monthlyVelocity = p1RsuNetMo;
        projected6Mo = Number((currentBalance + monthlyVelocity * 6).toFixed(2));
        projected12Mo = Number((currentBalance + monthlyVelocity * 12).toFixed(2));
        autoActivityCount = vestMonthsElapsed;
        autoStatusText = vestMonthsElapsed > 0
          ? `+${vestMonthsElapsed} post-${baseDate.slice(0, 7)} RSU vest month(s) (+$${autoDelta.toFixed(2)} net)`
          : `Snapshot as of ${baseDate} • Auto-accrues +$${p1RsuNetMo.toFixed(2)}/mo net RSU vests`;
      } else if (acc.slug === 'rollover_401k') {
        currentBalance = baseBal;
        autoStatusText = `Snapshot as of ${baseDate} • Rollover 401(k)`;
      } else if (acc.slug === 'employer_401k') {
        const postChecks = postTxs.filter(t => (t.type === 'income' || t.is_income) && (t.member === 'Partner 1' || /ACME TECH/i.test(`${t.merchant} ${t.raw_description}`)) && t.amount >= 1500);
        autoDelta = Number((postChecks.length * p1PerCheck401k).toFixed(2));
        currentBalance = Number((baseBal + autoDelta).toFixed(2));
        monthlyVelocity = p1Total401kMo;
        projected6Mo = Number((currentBalance + monthlyVelocity * 6).toFixed(2));
        projected12Mo = Number((currentBalance + monthlyVelocity * 12).toFixed(2));
        autoActivityCount = postChecks.length;
        autoStatusText = postChecks.length > 0
          ? `+${postChecks.length} paycheck(s) after ${baseDate} (+$${autoDelta.toFixed(2)} 401k + Match)`
          : `Snapshot as of ${baseDate} • Auto-adds +$${p1Total401kMo.toFixed(2)}/mo (401k + Employer Match)`;
      } else if (acc.slug === 'mortgage_escrow') {
        const postMortgageTxs = allTxs.filter(t => !t.is_demo && String(t.tx_date || '') > baseDate && Number(t.amount || 0) >= 1500 && (t.category_slug === 'mortgage' || /MORTGAGE/i.test(`${t.merchant} ${t.raw_description}`)));
        const escrowPerPmt = Number(acc.escrow_monthly || 650.00);
        autoDelta = Number((postMortgageTxs.length * escrowPerPmt).toFixed(2));
        currentBalance = Number((baseBal + autoDelta).toFixed(2));
        monthlyVelocity = escrowPerPmt;
        projected6Mo = currentBalance;
        projected12Mo = currentBalance;
        autoActivityCount = postMortgageTxs.length;
        autoStatusText = postMortgageTxs.length > 0
          ? `+${postMortgageTxs.length} mortgage payment(s) after ${baseDate} (+$${autoDelta.toFixed(2)} to Escrow)`
          : `Snapshot as of ${baseDate} • Escrow accrues +$${escrowPerPmt.toFixed(2)}/mo (disbursed semi-annually for taxes/insurance)`;
      } else if (acc.slug === 'home_mortgage_debt') {
        const postMortgageTxs = allTxs.filter(t => !t.is_demo && String(t.tx_date || '') > baseDate && Number(t.amount || 0) >= 1500 && (t.category_slug === 'mortgage' || /MORTGAGE/i.test(`${t.merchant} ${t.raw_description}`)));
        const totalPmt = Number(acc.monthly_payment || 2150.00);
        const escrowPmt = Number(acc.escrow_monthly || 650.00);
        const pAndI = Number((totalPmt - escrowPmt).toFixed(2));
        const amortNow = this.amortizeLoan(baseBal, acc.interest_rate || 6.25, pAndI, postMortgageTxs.length);
        const amort6 = this.amortizeLoan(amortNow.endingBalance, acc.interest_rate || 6.25, pAndI, 6);
        const amort12 = this.amortizeLoan(amortNow.endingBalance, acc.interest_rate || 6.25, pAndI, 12);
        autoDelta = Number((-amortNow.totalPrincipalPaid).toFixed(2));
        currentBalance = amortNow.endingBalance;
        monthlyVelocity = amortNow.nextMonthPrincipal;
        projected6Mo = amort6.endingBalance;
        projected12Mo = amort12.endingBalance;
        autoActivityCount = postMortgageTxs.length;
        const remMos = Math.max(0, Number(acc.total_payments || 346) - postMortgageTxs.length);
        loanDetails = {
          interest_rate: Number(acc.interest_rate || 6.25),
          maturity_date: acc.maturity_date || '08/2055',
          last_payment_date: postMortgageTxs[0]?.tx_date || baseDate,
          total_monthly_payment: totalPmt,
          p_and_i_monthly: pAndI,
          escrow_monthly: escrowPmt,
          next_principal: amortNow.nextMonthPrincipal,
          next_interest: amortNow.nextMonthInterest,
          remaining_payments: remMos,
          principal_paid_12mo: amort12.totalPrincipalPaid
        };
        autoStatusText = postMortgageTxs.length > 0
          ? `${postMortgageTxs.length} payment(s) since ${baseDate} (-$${amortNow.totalPrincipalPaid.toFixed(2)} principal paid down)`
          : `${Number(acc.interest_rate || 6.25).toFixed(2)}% APR • $${totalPmt.toFixed(2)}/mo ($${amortNow.nextMonthPrincipal.toFixed(2)} principal + $${amortNow.nextMonthInterest.toFixed(2)} interest + $${escrowPmt.toFixed(2)} escrow)`;
      } else if (acc.slug === 'auto_loan_debt') {
        const startDate = acc.payment_start_date || '2026-12-15';
        const pmt = Number(acc.monthly_payment || 465.00);
        const postAutoTxs = allTxs.filter(t => !t.is_demo && String(t.tx_date || '') >= startDate && Math.abs(Number(t.amount || 0) - pmt) <= 50 && (
          t.category_slug === 'car_payment' ||
          /AUTO LOAN|AUTO CREDIT|ALLY|HONDA|TOYOTA|CAPITAL ONE AUTO|CHASE AUTO/i.test(`${t.merchant} ${t.raw_description}`)
        ));
        const rate = Number(acc.interest_rate || 5.49);
        const amortNow = this.amortizeLoan(baseBal, rate, pmt, postAutoTxs.length);
        const amort6 = this.amortizeLoan(amortNow.endingBalance, rate, pmt, 6);
        const amort12 = this.amortizeLoan(amortNow.endingBalance, rate, pmt, 12);
        autoDelta = Number((-amortNow.totalPrincipalPaid).toFixed(2));
        currentBalance = amortNow.endingBalance;
        monthlyVelocity = amortNow.nextMonthPrincipal;
        projected6Mo = amort6.endingBalance;
        projected12Mo = amort12.endingBalance;
        autoActivityCount = postAutoTxs.length;
        const remPmts = Math.max(0, Number(acc.total_payments || 60) - postAutoTxs.length);
        loanDetails = {
          interest_rate: Number(rate.toFixed(2)),
          maturity_date: acc.maturity_date || '11/2031',
          payment_start_date: startDate,
          total_monthly_payment: pmt,
          p_and_i_monthly: pmt,
          escrow_monthly: 0,
          next_principal: amortNow.nextMonthPrincipal,
          next_interest: amortNow.nextMonthInterest,
          remaining_payments: remPmts,
          total_scheduled_payments: Number(acc.total_payments || 60),
          principal_paid_12mo: amort12.totalPrincipalPaid
        };
        autoStatusText = postAutoTxs.length > 0
          ? `${postAutoTxs.length}/${acc.total_payments || 60} payments made (-$${amortNow.totalPrincipalPaid.toFixed(2)} principal • ${remPmts} left)`
          : `${acc.total_payments || 60} × $${pmt.toFixed(2)}/mo (~$${amortNow.nextMonthPrincipal.toFixed(2)}/mo principal + ~$${amortNow.nextMonthInterest.toFixed(2)}/mo interest @ ${rate.toFixed(2)}% APR)`;
      }

      return {
        ...acc,
        baseline_balance: Number(baseBal.toFixed(2)),
        auto_delta: Number(autoDelta.toFixed(2)),
        current_balance: Number(currentBalance.toFixed(2)),
        monthly_velocity: Number(monthlyVelocity.toFixed(2)),
        projected_6mo_balance: Number(projected6Mo.toFixed(2)),
        projected_12mo_balance: Number(projected12Mo.toFixed(2)),
        auto_activity_count: autoActivityCount,
        auto_status_text: autoStatusText,
        loan_details: loanDetails
      };
    });

    const cashAccounts = accounts.filter(a => a.category_group === 'cash');
    const escrowAccounts = accounts.filter(a => a.category_group === 'escrow');
    const investmentAccounts = accounts.filter(a => a.category_group === 'investment');
    const retirementAccounts = accounts.filter(a => a.category_group === 'retirement');
    const liabilityAccounts = accounts.filter(a => a.account_type === 'liability');
    const sumBal = (list, field = 'current_balance') => Number(list.reduce((s, a) => s + Number(a[field] || 0), 0).toFixed(2));
    const liquidCashTotal = sumBal(cashAccounts);
    const escrowTotal = sumBal(escrowAccounts);
    const investmentsTotal = sumBal(investmentAccounts);
    const retirementTotal = sumBal(retirementAccounts);
    const totalAssetsExclEscrow = Number((liquidCashTotal + investmentsTotal + retirementTotal).toFixed(2));
    const totalAssetsInclEscrow = Number((totalAssetsExclEscrow + escrowTotal).toFixed(2));
    const totalLiabilities = sumBal(liabilityAccounts);
    const netWorthExclEscrow = Number((totalAssetsExclEscrow - totalLiabilities).toFixed(2));
    const netWorthInclEscrow = Number((totalAssetsInclEscrow - totalLiabilities).toFixed(2));
    const projected6MoAssets = sumBal(accounts.filter(a => a.account_type === 'asset'), 'projected_6mo_balance');
    const projected6MoLiabilities = sumBal(liabilityAccounts, 'projected_6mo_balance');
    const projected6MoNetWorth = Number((projected6MoAssets - projected6MoLiabilities).toFixed(2));
    const projected12MoAssets = sumBal(accounts.filter(a => a.account_type === 'asset'), 'projected_12mo_balance');
    const projected12MoLiabilities = sumBal(liabilityAccounts, 'projected_12mo_balance');
    const projected12MoNetWorth = Number((projected12MoAssets - projected12MoLiabilities).toFixed(2));
    const monthlyAssetBuild = sumBal(accounts.filter(a => a.account_type === 'asset' && a.category_group !== 'escrow'), 'monthly_velocity');
    const monthlyPrincipalPaydown = sumBal(liabilityAccounts, 'monthly_velocity');
    const monthlyEscrowBuild = sumBal(escrowAccounts, 'monthly_velocity');
    const monthlyNetWorthVelocity = Number((monthlyAssetBuild + monthlyPrincipalPaydown).toFixed(2));
    const latestSnapshotDate = accounts
      .map(a => String(a.baseline_date || ''))
      .filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d))
      .sort()
      .pop() || new Date().toISOString().slice(0, 10);

    return {
      snapshotDate: latestSnapshotDate,
      accounts,
      groups: {
        cash: cashAccounts,
        escrow: escrowAccounts,
        investment: investmentAccounts,
        retirement: retirementAccounts,
        liability: liabilityAccounts
      },
      totals: {
        liquidCashTotal,
        escrowTotal,
        cashPlusEscrowTotal: Number((liquidCashTotal + escrowTotal).toFixed(2)),
        investmentsTotal,
        retirementTotal,
        totalAssetsExclEscrow,
        totalAssetsInclEscrow,
        totalLiabilities,
        netWorthExclEscrow,
        netWorthInclEscrow,
        monthlyAssetBuild,
        monthlyPrincipalPaydown,
        monthlyEscrowBuild,
        monthlyNetWorthVelocity,
        monthlyNetWorthVelocityInclEscrow: Number((monthlyNetWorthVelocity + monthlyEscrowBuild).toFixed(2)),
        projected6MoAssets,
        projected6MoLiabilities,
        projected6MoNetWorth,
        projected12MoAssets,
        projected12MoLiabilities,
        projected12MoNetWorth
      }
    };
  }

  static getDashboardAnalytics(selectedMonth = null) {
    this.ensureNetWorthAccounts();
    const months = this.getMonthsList(6);
    const monthsWithData = months.filter(m => m.txCount > 0);
    const categories = db.prepare('SELECT * FROM categories ORDER BY is_income ASC, is_transfer ASC, is_fixed DESC, monthly_budget DESC').all();
    const allTxs = db.prepare(`
      SELECT t.*, c.name as category_name, c.slug as category_slug, c.icon as category_icon, c.color as category_color, c.is_fixed, c.is_income, c.is_transfer, c.flexibility_score
      FROM transactions t
      JOIN categories c ON c.id = t.category_id
      ORDER BY t.tx_date DESC, t.id DESC
    `).all();

    const isTrueExpense = (t) => !t.is_income && !t.is_transfer && t.type !== 'income' && t.type !== 'transfer';
    const isRegularExpense = (t) => isTrueExpense(t) && !t.is_one_time;
    const isOneTimeExpense = (t) => isTrueExpense(t) && Boolean(t.is_one_time);
    const isCardTx = (t) => /Card|Capital One|Quicksilver|Sapphire|Visa|Mastercard|Amex|Discover|Freedom|Credit/i.test(t.account_name || '') && !/Checking/i.test(t.account_name || '') && t.type !== 'income' && !t.is_income;
    const isCheckingTx = (t) => !isCardTx(t);
    const checkingTxs = allTxs.filter(isCheckingTx);
    const cardTxs = allTxs.filter(isCardTx);
    const checkingMonths = this.countEffectiveMonths(checkingTxs);
    const cardMonths = this.countEffectiveMonths(cardTxs);

    const settingsMap = {};
    for (const r of db.prepare('SELECT key, value FROM settings').all()) {
      settingsMap[r.key] = r.value;
    }
    const daycareRateYear1 = Math.max(0, Number(settingsMap.daycare_monthly_rate_year1 ?? 2200));
    const daycareRateYear2 = Math.max(0, Number(settingsMap.daycare_monthly_rate_year2 ?? 2350));

    const monthlyTimeline = months.map(m => {
      const mTxs = allTxs.filter(t => t.tx_date.startsWith(m.key));
      const income = mTxs.filter(t => t.type === 'income' || t.is_income).reduce((s, t) => s + t.amount, 0);
      const regularExpenses = allTxs.filter(isRegularExpense).reduce((s, t) => s + this.getEffectiveTxAmount(t, m.key), 0);
      const oneTimeExpenses = allTxs.filter(isOneTimeExpense).reduce((s, t) => s + this.getEffectiveTxAmount(t, m.key), 0);
      const expenses = regularExpenses;
      const fixedExpenses = allTxs.filter(t => isRegularExpense(t) && t.is_fixed).reduce((s, t) => s + this.getEffectiveTxAmount(t, m.key), 0);
      const variableExpenses = Math.max(0, expenses - fixedExpenses);
      const ccPayoffs = mTxs.filter(t => t.category_slug === 'cc_payment').reduce((s, t) => s + t.amount, 0);
      const savingsTransfers = mTxs.filter(t => t.category_slug === 'savings_transfer').reduce((s, t) => s + t.amount, 0);
      return {
        month: m.key,
        label: m.label,
        txCount: mTxs.length,
        income: Number(income.toFixed(2)),
        expenses: Number(expenses.toFixed(2)),
        oneTimeExpenses: Number(oneTimeExpenses.toFixed(2)),
        totalExpensesWithOneTime: Number((expenses + oneTimeExpenses).toFixed(2)),
        fixedExpenses: Number(fixedExpenses.toFixed(2)),
        variableExpenses: Number(variableExpenses.toFixed(2)),
        ccPayoffs: Number(ccPayoffs.toFixed(2)),
        savingsTransfers: Number(savingsTransfers.toFixed(2)),
        netSavings: Number((income - expenses).toFixed(2)),
        savingsRate: income > 0 ? Number((((income - expenses) / income) * 100).toFixed(1)) : 0,
        isPartialStub: false
      };
    });

    const hasAnyIncome = monthlyTimeline.some(m => m.income > 0);
    const nonZeroExpenseTotals = monthlyTimeline.filter(m => m.expenses > 0).map(m => m.expenses).sort((a, b) => a - b);
    const medianMonthlyExpense = nonZeroExpenseTotals.length > 0 ? nonZeroExpenseTotals[Math.floor(nonZeroExpenseTotals.length / 2)] : 0;
    for (let i = 0; i < monthlyTimeline.length; i++) {
      const m = monthlyTimeline[i];
      if (m.txCount === 0) continue;
      const isBoundary = (i === 0 || i === monthlyTimeline.length - 1 || m.txCount === monthsWithData[0]?.txCount || m.month === monthsWithData[monthsWithData.length - 1]?.key);
      if (hasAnyIncome && m.income === 0 && (m.fixedExpenses < 1000 || m.expenses < Math.max(2500, medianMonthlyExpense * 0.6))) {
        m.isPartialStub = true;
      } else if (isBoundary && medianMonthlyExpense > 2000 && m.expenses < medianMonthlyExpense * 0.35) {
        m.isPartialStub = true;
      }
    }
    for (const m of months) {
      const tl = monthlyTimeline.find(x => x.month === m.key);
      m.isPartialStub = Boolean(tl?.isPartialStub);
      m.income = tl?.income || 0;
      m.expenses = tl?.expenses || 0;
    }

    const completeMonths = monthlyTimeline.filter(m => m.txCount > 0 && !m.isPartialStub);
    const latestCompleteMonthKey = completeMonths.length > 0
      ? completeMonths[completeMonths.length - 1].month
      : (monthsWithData.length > 0 ? monthsWithData[monthsWithData.length - 1].key : months[months.length - 1].key);

    let activeMonth = 'avg';
    if (selectedMonth === 'all') activeMonth = 'all';
    else if (selectedMonth === 'steady') activeMonth = 'steady';
    else if (selectedMonth === 'avg') activeMonth = 'avg';
    else if (selectedMonth && months.some(m => m.key === selectedMonth && m.txCount > 0)) activeMonth = selectedMonth;

    const steadyStartMonth = settingsMap.steady_state_start_month || '2027-01';
    const steadyDirectTxs = allTxs.filter(t => String(t.tx_date || '').slice(0, 7) >= steadyStartMonth);
    const steadyFallbackKeys = (completeMonths.length > 0 ? completeMonths : monthlyTimeline.filter(m => m.txCount > 0)).slice(-3).map(m => m.month);
    const steadyIsFallback = steadyDirectTxs.length === 0;
    const steadyTxs = steadyIsFallback
      ? allTxs.filter(t => steadyFallbackKeys.includes(String(t.tx_date || '').slice(0, 7)))
      : steadyDirectTxs;
    const steadyCheckingMonths = Math.max(1, this.countEffectiveMonths(steadyTxs.filter(isCheckingTx)));
    const steadyCardMonths = Math.max(1, this.countEffectiveMonths(steadyTxs.filter(isCardTx)));
    const steadyStateMeta = {
      startMonth: steadyStartMonth,
      txCount: steadyDirectTxs.length,
      windowTxCount: steadyTxs.length,
      isFallback: steadyIsFallback,
      windowLabel: steadyIsFallback
        ? `Last ${steadyFallbackKeys.length || 1} mos (auto-locks to ${steadyStartMonth}+ once uploaded)`
        : `Steady-State (${steadyStartMonth}+ · ${steadyDirectTxs.length} txs)`
    };

    const completeIdxList = monthlyTimeline.map((m, idx) => (!m.isPartialStub && m.txCount > 0 ? idx : -1)).filter(idx => idx >= 0);

    const buildCatStat = (cat) => {
      const catTxs = allTxs.filter(t => t.category_id === cat.id);
      const regularCatTxs = cat.is_transfer ? catTxs : catTxs.filter(t => !t.is_one_time);
      const oneTimeCatTxs = cat.is_transfer ? [] : catTxs.filter(t => Boolean(t.is_one_time));
      const monthlyValues = months.map(m => Number(regularCatTxs.reduce((s, t) => s + this.getEffectiveTxAmount(t, m.key), 0).toFixed(2)));
      const activeBillingMonthsSet = new Set(regularCatTxs.map(t => String(t.tx_date || '').slice(0, 7)).filter(k => /^\d{4}-\d{2}$/.test(k)));
      const activeBillingMonths = Math.max(1, activeBillingMonthsSet.size);

      let normalizedMonthlyAvg = 0;
      let daycareBreakdown = null;
      if (cat.slug === 'daycare' && regularCatTxs.length > 0) {
        const baseTuitionTxs = regularCatTxs.filter(t => t.amount >= 600);
        const extraDaysTxs = regularCatTxs.filter(t => t.amount > 0 && t.amount < 600);
        const baseByMonth = {};
        for (const t of baseTuitionTxs) {
          const mk = String(t.tx_date || '').slice(0, 7);
          baseByMonth[mk] = (baseByMonth[mk] || 0) + t.amount;
        }
        const recentFullBaseMonths = Object.entries(baseByMonth)
          .filter(([, amt]) => amt >= 1200)
          .sort((a, b) => a[0].localeCompare(b[0]))
          .slice(-3)
          .map(([, amt]) => amt);
        const currentBaseRate = recentFullBaseMonths.length > 0
          ? (recentFullBaseMonths.reduce((a, b) => a + b, 0) / recentFullBaseMonths.length)
          : (baseTuitionTxs.reduce((s, t) => s + t.amount, 0) / activeBillingMonths);
        const extraDaysTotal = extraDaysTxs.reduce((s, t) => s + t.amount, 0);
        const extraDaysMonthlyAvg = extraDaysTotal / activeBillingMonths;
        normalizedMonthlyAvg = currentBaseRate;
        daycareBreakdown = {
          base_monthly_rate: Number(currentBaseRate.toFixed(2)),
          extra_days_total: Number(extraDaysTotal.toFixed(2)),
          extra_days_count: extraDaysTxs.length,
          extra_days_monthly_avg: Number(extraDaysMonthlyAvg.toFixed(2)),
          avg_with_extra_days: Number((currentBaseRate + extraDaysMonthlyAvg).toFixed(2)),
          active_months: activeBillingMonths,
          year1_rate: daycareRateYear1,
          year2_rate: daycareRateYear2
        };
      } else if (cat.is_fixed && regularCatTxs.length > 0) {
        const spreadTxs = regularCatTxs.filter(t => Number(t.spread_months || 1) > 1);
        const nonSpreadTxs = regularCatTxs.filter(t => Number(t.spread_months || 1) <= 1);
        const spreadMonthly = spreadTxs.reduce((s, t) => s + (t.amount / Math.max(1, Number(t.spread_months), checkingMonths)), 0);
        const nonSpreadMonths = Math.max(1, new Set(nonSpreadTxs.map(t => String(t.tx_date || '').slice(0, 7)).filter(k => /^\d{4}-\d{2}$/.test(k))).size);
        const nonSpreadMonthly = nonSpreadTxs.length > 0 ? (nonSpreadTxs.reduce((s, t) => s + t.amount, 0) / nonSpreadMonths) : 0;
        normalizedMonthlyAvg = spreadMonthly + nonSpreadMonthly;
      } else {
        normalizedMonthlyAvg = regularCatTxs.reduce((sum, t) => {
          const baseDiv = isCardTx(t) ? cardMonths : checkingMonths;
          const div = Math.max(1, baseDiv, Number(t.spread_months || 1));
          return sum + (t.amount / div);
        }, 0);
      }

      const oneTimeTotal = oneTimeCatTxs.reduce((s, t) => s + t.amount, 0);
      const oneTimeForActiveMonth = activeMonth === 'all'
        ? oneTimeTotal
        : (activeMonth === 'avg'
          ? (oneTimeTotal / Math.max(1, Math.max(checkingMonths, cardMonths)))
          : (activeMonth === 'steady'
            ? (steadyTxs.filter(t => t.category_id === cat.id && isOneTimeExpense(t)).reduce((s, t) => s + t.amount, 0) / Math.max(1, Math.max(steadyCheckingMonths, steadyCardMonths)))
            : oneTimeCatTxs.reduce((s, t) => s + this.getEffectiveTxAmount(t, activeMonth), 0)));

      let currentSpend = 0;
      if (activeMonth === 'avg') {
        currentSpend = normalizedMonthlyAvg;
      } else if (activeMonth === 'steady') {
        const steadyRegCatTxs = steadyTxs.filter(t => t.category_id === cat.id && (cat.is_transfer || !t.is_one_time));
        if (cat.slug === 'daycare' && daycareBreakdown) {
          currentSpend = daycareBreakdown.base_monthly_rate;
        } else if (cat.is_fixed && steadyRegCatTxs.length > 0) {
          const sSpread = steadyRegCatTxs.filter(t => Number(t.spread_months || 1) > 1);
          const sPlain = steadyRegCatTxs.filter(t => Number(t.spread_months || 1) <= 1);
          const sPlainMos = Math.max(1, new Set(sPlain.map(t => String(t.tx_date || '').slice(0, 7)).filter(k => /^\d{4}-\d{2}$/.test(k))).size);
          currentSpend = sSpread.reduce((s, t) => s + (t.amount / Math.max(1, Number(t.spread_months), steadyCheckingMonths)), 0)
            + (sPlain.length > 0 ? sPlain.reduce((s, t) => s + t.amount, 0) / sPlainMos : 0);
        } else {
          currentSpend = steadyRegCatTxs.reduce((s, t) => s + (t.amount / Math.max(1, isCardTx(t) ? steadyCardMonths : steadyCheckingMonths, Number(t.spread_months || 1))), 0);
        }
      } else {
        currentSpend = regularCatTxs.reduce((s, t) => s + this.getEffectiveTxAmount(t, activeMonth), 0);
      }

      const hasAmortized = regularCatTxs.some(t => (t.spread_months || 1) > 1);
      const completeSeries = completeIdxList.length > 0 ? completeIdxList.map(idx => monthlyValues[idx]) : monthlyValues;
      let prevSpend = 0;
      if (activeMonth === 'avg') {
        prevSpend = completeSeries.length >= 2 ? completeSeries[completeSeries.length - 2] : (completeSeries[0] || normalizedMonthlyAvg);
      } else {
        const prevIdx = months.findIndex(m => m.key === activeMonth) - 1;
        prevSpend = prevIdx >= 0 ? monthlyValues[prevIdx] : (completeSeries[completeSeries.length - 2] || 0);
      }

      const nonZeroComplete = completeSeries.filter(v => v > 0);
      const nonZeroAll = monthlyValues.filter(v => v > 0);
      const avgSpend = normalizedMonthlyAvg > 0
        ? normalizedMonthlyAvg
        : (nonZeroComplete.length > 0 ? nonZeroComplete.reduce((a, b) => a + b, 0) / nonZeroComplete.length : 0);
      const sortedNonZero = [...(nonZeroComplete.length > 0 ? nonZeroComplete : nonZeroAll)].sort((a, b) => a - b);
      const rawMedian = sortedNonZero.length > 0 ? sortedNonZero[Math.floor(sortedNonZero.length / 2)] : avgSpend;
      const medianSpend = avgSpend > 0 && rawMedian < avgSpend * 0.65 ? avgSpend : (rawMedian || avgSpend);
      const activeNonZeroSeries = nonZeroAll.length >= 2 ? nonZeroAll : [avgSpend, avgSpend];
      const slope = this.computeLinearSlope(activeNonZeroSeries);
      const prevActiveVal = nonZeroAll.length >= 2 ? nonZeroAll[nonZeroAll.length - 2] : avgSpend;
      const lastActiveVal = nonZeroAll.length >= 1 ? nonZeroAll[nonZeroAll.length - 1] : avgSpend;
      const momChangePct = prevActiveVal > 0 ? ((lastActiveVal - prevActiveVal) / prevActiveVal) * 100 : 0;

      const vendorTotalsMap = new Map();
      for (const t of regularCatTxs) {
        const mName = String(t.merchant || 'Other').trim();
        vendorTotalsMap.set(mName, (vendorTotalsMap.get(mName) || 0) + (t.amount || 0));
      }
      const topMerchants = [...vendorTotalsMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([mName]) => mName);
      const effectiveSpanMonths = Math.max(checkingMonths, cardMonths);
      const budgetMult = activeMonth === 'all' ? Math.max(1, (cat.is_fixed ? activeBillingMonths : effectiveSpanMonths)) : 1;

      let baseBudget = Number(cat.monthly_budget || 0);
      if (!cat.is_transfer && !cat.is_income && settingsMap.auto_sync_historical_budgets !== '0') {
        if (baseBudget <= 0 && avgSpend >= 25) {
          baseBudget = Math.max(25, Math.round(avgSpend / 10) * 10);
          db.prepare('UPDATE categories SET monthly_budget = ? WHERE id = ?').run(baseBudget, cat.id);
        }
      }
      const effectiveBudget = baseBudget * budgetMult;
      const budgetUtilization = effectiveBudget > 0 ? (currentSpend / effectiveBudget) * 100 : 0;

      return {
        id: cat.id,
        name: cat.name,
        slug: cat.slug,
        icon: cat.icon,
        color: cat.color,
        is_fixed: Boolean(cat.is_fixed),
        is_transfer: Boolean(cat.is_transfer),
        has_amortized: hasAmortized,
        flexibility_score: Number(cat.flexibility_score || 0.5),
        monthly_budget: effectiveBudget,
        base_monthly_budget: baseBudget,
        recommended_historical_budget: avgSpend > 0 ? Math.max(25, Math.round(avgSpend / 5) * 5) : baseBudget,
        current_spend: Number(currentSpend.toFixed(2)),
        previous_spend: Number(prevSpend.toFixed(2)),
        six_month_avg: Number(avgSpend.toFixed(2)),
        median_spend: Number(medianSpend.toFixed(2)),
        one_time_spend: Number(oneTimeForActiveMonth.toFixed(2)),
        one_time_total: Number(oneTimeTotal.toFixed(2)),
        one_time_count: oneTimeCatTxs.length,
        active_months_count: activeBillingMonths,
        top_merchants: topMerchants,
        daycare_breakdown: daycareBreakdown,
        auto_loan_schedule: cat.slug === 'car_payment' ? {
          loan_balance: 21400.00,
          monthly_payment: 465.00,
          total_payments: 60,
          start_date: '2026-12-15',
          apr_pct: 5.49,
          historical_fuel_and_auto_avg: Number(avgSpend.toFixed(2))
        } : null,
        monthly_series: monthlyValues,
        complete_series: completeSeries,
        slope: Number(slope.toFixed(2)),
        mom_change_pct: Number(momChangePct.toFixed(1)),
        budget_utilization_pct: Number(budgetUtilization.toFixed(1)),
        over_budget_amount: Number(Math.max(0, currentSpend - effectiveBudget).toFixed(2))
      };
    };

    const categoryAnalytics = categories.filter(c => !c.is_income && !c.is_transfer).map(buildCatStat);
    const transferAnalytics = categories.filter(c => Boolean(c.is_transfer)).map(buildCatStat);

    const allOneTimeTxs = allTxs.filter(isOneTimeExpense);
    const oneTimeTotalAmount = allOneTimeTxs.reduce((s, t) => s + t.amount, 0);
    const oneTimeMonthlyEquivalent = oneTimeTotalAmount / Math.max(1, Math.max(checkingMonths, cardMonths));
    const oneTimeByVendorMap = new Map();
    for (const t of allOneTimeTxs) {
      const vKey = (t.merchant || 'Unknown').trim();
      if (!oneTimeByVendorMap.has(vKey)) {
        oneTimeByVendorMap.set(vKey, {
          merchant: vKey,
          category_name: t.category_name,
          category_icon: t.category_icon,
          count: 0,
          total: 0,
          last_date: t.tx_date
        });
      }
      const entry = oneTimeByVendorMap.get(vKey);
      entry.count += 1;
      entry.total = Number((entry.total + t.amount).toFixed(2));
    }
    const oneTimeSummary = {
      totalAmount: Number(oneTimeTotalAmount.toFixed(2)),
      monthlyAvgEquivalent: Number(oneTimeMonthlyEquivalent.toFixed(2)),
      txCount: allOneTimeTxs.length,
      byVendor: [...oneTimeByVendorMap.values()].sort((a, b) => b.total - a.total),
      transactions: allOneTimeTxs.slice(0, 60).map(t => ({
        id: t.id,
        tx_date: t.tx_date,
        merchant: t.merchant,
        raw_description: t.raw_description,
        amount: t.amount,
        category_id: t.category_id,
        category_name: t.category_name,
        category_icon: t.category_icon,
        account_name: t.account_name,
        member: t.member,
        is_one_time: 1
      }))
    };

    const optServTxs = allTxs.filter(t => /BRIGHTCLEAN|HOUSE\s*CLEANING|MAID\s*SERVICE/i.test(`${t.merchant || ''} ${t.raw_description || ''}`));
    const optServTotal = optServTxs.reduce((s, t) => s + t.amount, 0);
    const optServMonthlyAvg = optServTxs.length > 0 ? (optServTotal / Math.max(1, checkingMonths)) : 220;
    const householdCatStat = categoryAnalytics.find(c => c.slug === 'household');
    if (householdCatStat) {
      householdCatStat.savings_lever = {
        name: 'House Cleaning Service',
        monthly_avg: Number(optServMonthlyAvg.toFixed(2)),
        tx_count: optServTxs.length,
        label: `Optional Savings Lever: House Cleaning ($${optServMonthlyAvg.toFixed(0)}/mo)`
      };
    }

    const studentLoanCatStat = categoryAnalytics.find(c => c.slug === 'student_loans');
    const studentLoanMonthlyAvg = studentLoanCatStat ? (studentLoanCatStat.six_month_avg ?? studentLoanCatStat.current_spend ?? 0) : 0;

    const memberSplit = { Joint: 0, 'Partner 1': 0, 'Partner 2': 0 };
    if (activeMonth === 'avg') {
      for (const tx of allTxs.filter(isRegularExpense)) {
        const baseDiv = isCardTx(tx) ? cardMonths : checkingMonths;
        const divisor = Math.max(1, baseDiv, Number(tx.spread_months || 1));
        const eff = tx.amount / divisor;
        const mKey = memberSplit[tx.member] !== undefined ? tx.member : 'Joint';
        memberSplit[mKey] = Number((memberSplit[mKey] + eff).toFixed(2));
      }
    } else if (activeMonth === 'steady') {
      for (const tx of steadyTxs.filter(isRegularExpense)) {
        const baseDiv = isCardTx(tx) ? steadyCardMonths : steadyCheckingMonths;
        const divisor = Math.max(1, baseDiv, Number(tx.spread_months || 1));
        const eff = tx.amount / divisor;
        const mKey = memberSplit[tx.member] !== undefined ? tx.member : 'Joint';
        memberSplit[mKey] = Number((memberSplit[mKey] + eff).toFixed(2));
      }
    } else {
      const activeExpenseTxs = allTxs.filter(t => isRegularExpense(t) && this.getEffectiveTxAmount(t, activeMonth) > 0);
      for (const tx of activeExpenseTxs) {
        const eff = this.getEffectiveTxAmount(tx, activeMonth);
        const mKey = memberSplit[tx.member] !== undefined ? tx.member : 'Joint';
        memberSplit[mKey] = Number((memberSplit[mKey] + eff).toFixed(2));
      }
    }

    const totalIncome = allTxs.filter(t => t.type === 'income' || t.is_income).reduce((s, t) => s + t.amount, 0);
    const avgMonthlyIncome = checkingTxs.length > 0 ? (totalIncome / checkingMonths) : 0;
    const avgMonthlyExpenses = categoryAnalytics.reduce((s, c) => s + c.six_month_avg, 0);
    const avgFixedExpenses = categoryAnalytics.filter(c => c.is_fixed).reduce((s, c) => s + c.six_month_avg, 0);
    const avgVariableExpenses = avgMonthlyExpenses - avgFixedExpenses;
    const totalCcPayoffs = allTxs.filter(t => t.category_slug === 'cc_payment').reduce((s, t) => s + t.amount, 0);
    const totalSavingsTransfers = allTxs.filter(t => t.category_slug === 'savings_transfer').reduce((s, t) => s + t.amount, 0);
    const brokerageTotal = allTxs.filter(t => t.category_slug === 'savings_transfer' && /VANGUARD|CUSTODIAL|FIDELITY|FID BKG|MONEYLINE/i.test(`${t.merchant} ${t.raw_description}`)).reduce((s, t) => s + t.amount, 0);
    const hysaTotal = Math.max(0, totalSavingsTransfers - brokerageTotal);
    const avgCcPayoffs = totalCcPayoffs / Math.max(1, checkingMonths);
    const avgSavingsTransfers = totalSavingsTransfers / Math.max(1, checkingMonths);
    const avgBrokerageMonthly = brokerageTotal / Math.max(1, checkingMonths);
    const avgHysaMonthly = hysaTotal / Math.max(1, checkingMonths);

    const p2IncomeTotal = allTxs.filter(t => (t.type === 'income' || t.is_income) && (t.member === 'Partner 2' || /METRO HEALTH/i.test(`${t.merchant} ${t.raw_description}`))).reduce((s, t) => s + t.amount, 0);
    const p1IncomeTotal = allTxs.filter(t => (t.type === 'income' || t.is_income) && (t.member === 'Partner 1' || /ACME TECH/i.test(`${t.merchant} ${t.raw_description}`))).reduce((s, t) => s + t.amount, 0);
    const partner2NetMonthly = p2IncomeTotal > 0 ? (p2IncomeTotal / Math.max(1, checkingMonths)) : 3800;
    const partner1NetMonthly = p1IncomeTotal > 0 ? (p1IncomeTotal / Math.max(1, checkingMonths)) : 5300;

    const p1401kAnnual = Math.max(0, Number(settingsMap.partner1_401k_annual ?? 18000));
    const p1401kMonthly = Number((p1401kAnnual / 12).toFixed(2));
    const p1AfterTaxBiweekly = Math.max(0, Number(settingsMap.partner1_aftertax_401k_biweekly ?? 100.00));
    const p1AfterTaxMonthly = Number(((p1AfterTaxBiweekly * 26) / 12).toFixed(2));
    const p1EmployerMatchBiweekly = Math.max(0, Number(settingsMap.partner1_employer_match_biweekly ?? 350.00));
    const p1EmployerMatchMonthly = Number(((p1EmployerMatchBiweekly * 26) / 12).toFixed(2));
    const p1PerCheck401kWithMatch = Number(((p1401kAnnual / 26) + p1AfterTaxBiweekly + p1EmployerMatchBiweekly).toFixed(2));
    const p1BaseSalaryAnnual = Math.max(0, Number(settingsMap.partner1_base_salary_annual ?? 120000));
    const p1BiweeklyGross = Math.max(0, Number(settingsMap.partner1_biweekly_gross ?? 4615.38));
    const p1BiweeklyNet = Math.max(0, Number(settingsMap.partner1_biweekly_net ?? 2650.00));
    const p1Stipend = Math.max(0, Number(settingsMap.partner1_stipend_monthly ?? 50.00));
    const p1TwoCheckNetMonthly = Number(((p1BiweeklyNet * 2) + p1Stipend * 0.65).toFixed(2));
    const p126CheckAvgMonthly = Number((((p1BiweeklyNet * 26) + (p1Stipend * 12 * 0.65)) / 12).toFixed(2));
    const p1BenefitsBiweekly = Math.max(0, Number(settingsMap.partner1_benefits_biweekly ?? 150.00));
    const p1BenefitsMonthly = Number((p1BenefitsBiweekly * 2).toFixed(2));
    const p1TaxesBiweekly = Math.max(0, Number(settingsMap.partner1_taxes_biweekly ?? 1050.00));
    const p1TaxesMonthly = Number((p1TaxesBiweekly * 2).toFixed(2));
    const p1RsuGrossMonthly = Math.max(0, Number(settingsMap.partner1_rsu_gross_monthly ?? 2800.00));
    const p1RsuNetMonthly = Math.max(0, Number(settingsMap.partner1_rsu_net_monthly ?? 1820.00));

    const rsuSellPct = Math.max(0, Math.min(100, Number(settingsMap.rsu_sell_pct_transition ?? 50)));
    const pauseAfterTax401k = settingsMap.pause_aftertax_401k_transition === '1';
    const adjustW4Mfj = settingsMap.adjust_w4_mfj_transition === '1';
    const partner2401kPct = Math.max(0, Number(settingsMap.partner2_401k_pct ?? 6));
    const partner2EstGrossMonthly = partner2NetMonthly / 0.74;
    const partner2401kMonthly = Number((partner2EstGrossMonthly * (partner2401kPct / 100)).toFixed(2));
    const p1Employee401kMonthly = Number((p1401kMonthly + p1AfterTaxMonthly).toFixed(2));
    const p1Total401kMonthly = Number((p1Employee401kMonthly + p1EmployerMatchMonthly).toFixed(2));
    const preTaxRetirementMonthly = Number((p1Employee401kMonthly + partner2401kMonthly).toFixed(2));
    const deferStudentLoans = settingsMap.defer_student_loans_transition === '1';
    const partner2TransitionMode = settingsMap.partner2_transition_mode || 'full_time_no_work';
    const pauseOptionalServices = settingsMap.pause_optional_services === '1';
    const daycareKidsCount = Number(settingsMap.daycare_kids_count ?? 2) === 1 ? 1 : 2;
    const equityStressPct = Math.max(-30, Math.min(20, Number(settingsMap.equity_stress_pct ?? 0)));
    const checkingFloorTarget = Math.max(0, Number(settingsMap.checking_floor_target ?? 8000));
    const hysaCapTarget = Math.max(0, Number(settingsMap.hysa_cap_target ?? 25000));

    const scenarioConfig = {
      deferStudentLoans,
      partner2TransitionMode,
      pauseOptionalServices,
      rsuSellPct,
      pauseAfterTax401k,
      adjustW4Mfj,
      daycareRateYear1,
      daycareRateYear2,
      daycareKidsCount,
      equityStressPct,
      checkingFloorTarget,
      hysaCapTarget,
      partner1TwoCheckNetMonthly: p1TwoCheckNetMonthly,
      partner126CheckAvgMonthly: p126CheckAvgMonthly,
      partner1RsuGrossMonthly: p1RsuGrossMonthly,
      partner1RsuNetMonthly: p1RsuNetMonthly,
      partner1AfterTaxMonthly: p1AfterTaxMonthly,
      studentLoanMonthlyAvg: Number(studentLoanMonthlyAvg.toFixed(2)),
      optionalServicesMonthlyAvg: Number(optServMonthlyAvg.toFixed(2)),
      partner2NetMonthly: Number(partner2NetMonthly.toFixed(2)),
      partner1NetMonthly: Number(partner1NetMonthly.toFixed(2))
    };

    const forecast = this.generateForecast(months, monthlyTimeline, categoryAnalytics, avgMonthlyIncome, scenarioConfig);

    let currentSummary;
    if (activeMonth === 'steady') {
      const sIncomeTotal = steadyTxs.filter(t => t.type === 'income' || t.is_income).reduce((s, t) => s + t.amount, 0);
      const sIncome = sIncomeTotal / steadyCheckingMonths;
      const sRegExpenses = categoryAnalytics.reduce((s, c) => s + c.current_spend, 0);
      const sFixedExpenses = categoryAnalytics.filter(c => c.is_fixed).reduce((s, c) => s + c.current_spend, 0);
      const sVarExpenses = Math.max(0, sRegExpenses - sFixedExpenses);
      const sOneTimeTotal = steadyTxs.filter(isOneTimeExpense).reduce((s, t) => s + t.amount, 0);
      const sOneTimeMonthly = sOneTimeTotal / Math.max(1, Math.max(steadyCheckingMonths, steadyCardMonths));
      const sCcPayoffs = steadyTxs.filter(t => t.category_slug === 'cc_payment').reduce((s, t) => s + t.amount, 0) / steadyCheckingMonths;
      const sSavingsTransfers = steadyTxs.filter(t => t.category_slug === 'savings_transfer').reduce((s, t) => s + t.amount, 0) / steadyCheckingMonths;
      currentSummary = {
        month: 'steady',
        label: steadyStateMeta.windowLabel,
        txCount: steadyTxs.length,
        checkingMonths: steadyCheckingMonths,
        cardMonths: steadyCardMonths,
        latestCompleteMonthKey,
        income: Number(sIncome.toFixed(2)),
        expenses: Number(sRegExpenses.toFixed(2)),
        oneTimeExpenses: Number(sOneTimeMonthly.toFixed(2)),
        oneTimeTotal: Number(sOneTimeTotal.toFixed(2)),
        fixedExpenses: Number(sFixedExpenses.toFixed(2)),
        variableExpenses: Number(sVarExpenses.toFixed(2)),
        ccPayoffs: Number(sCcPayoffs.toFixed(2)),
        savingsTransfers: Number(sSavingsTransfers.toFixed(2)),
        netSavings: Number((sIncome - sRegExpenses).toFixed(2)),
        savingsRate: sIncome > 0 ? Number((((sIncome - sRegExpenses) / sIncome) * 100).toFixed(1)) : 0
      };
    } else if (activeMonth === 'avg') {
      currentSummary = {
        month: 'avg',
        label: `Monthly Average (${checkingMonths} Checking / ${cardMonths} Card Stmts)`,
        txCount: allTxs.length,
        checkingMonths,
        cardMonths,
        latestCompleteMonthKey,
        income: Number(avgMonthlyIncome.toFixed(2)),
        expenses: Number(avgMonthlyExpenses.toFixed(2)),
        oneTimeExpenses: Number(oneTimeSummary.monthlyAvgEquivalent.toFixed(2)),
        oneTimeTotal: Number(oneTimeSummary.totalAmount.toFixed(2)),
        fixedExpenses: Number(avgFixedExpenses.toFixed(2)),
        variableExpenses: Number(avgVariableExpenses.toFixed(2)),
        ccPayoffs: Number(avgCcPayoffs.toFixed(2)),
        savingsTransfers: Number(avgSavingsTransfers.toFixed(2)),
        netSavings: Number((avgMonthlyIncome - avgMonthlyExpenses).toFixed(2)),
        savingsRate: avgMonthlyIncome > 0 ? Number((((avgMonthlyIncome - avgMonthlyExpenses) / avgMonthlyIncome) * 100).toFixed(1)) : 0
      };
    } else if (activeMonth === 'all') {
      const income = totalIncome;
      const expenses = allTxs.filter(isRegularExpense).reduce((s, t) => s + t.amount, 0);
      const fixedExpenses = allTxs.filter(t => isRegularExpense(t) && t.is_fixed).reduce((s, t) => s + t.amount, 0);
      const variableExpenses = Math.max(0, expenses - fixedExpenses);
      currentSummary = {
        month: 'all',
        label: 'All Uploaded Statements (Cumulative Total)',
        txCount: allTxs.length,
        checkingMonths,
        cardMonths,
        latestCompleteMonthKey,
        income: Number(income.toFixed(2)),
        expenses: Number(expenses.toFixed(2)),
        oneTimeExpenses: Number(oneTimeSummary.totalAmount.toFixed(2)),
        oneTimeTotal: Number(oneTimeSummary.totalAmount.toFixed(2)),
        fixedExpenses: Number(fixedExpenses.toFixed(2)),
        variableExpenses: Number(variableExpenses.toFixed(2)),
        ccPayoffs: Number(totalCcPayoffs.toFixed(2)),
        savingsTransfers: Number(totalSavingsTransfers.toFixed(2)),
        netSavings: Number((income - expenses).toFixed(2)),
        savingsRate: income > 0 ? Number((((income - expenses) / income) * 100).toFixed(1)) : 0
      };
    } else {
      currentSummary = monthlyTimeline.find(m => m.month === activeMonth) || monthlyTimeline[monthlyTimeline.length - 1];
    }

    const mult = activeMonth === 'all' ? Math.max(1, checkingMonths) : 1;
    const viewPreTax401k = Number((preTaxRetirementMonthly * mult).toFixed(2));
    const viewP1401k = Number((p1401kMonthly * mult).toFixed(2));
    const viewP1AfterTax401k = Number((p1AfterTaxMonthly * mult).toFixed(2));
    const viewP1EmployerMatch = Number((p1EmployerMatchMonthly * mult).toFixed(2));
    const viewP1Employee401k = Number((p1Employee401kMonthly * mult).toFixed(2));
    const viewP1Total401k = Number((p1Total401kMonthly * mult).toFixed(2));
    const viewP1RsuGross = Number((p1RsuGrossMonthly * mult).toFixed(2));
    const viewP1RsuNet = Number((p1RsuNetMonthly * mult).toFixed(2));
    const viewP2401k = Number((partner2401kMonthly * mult).toFixed(2));

    const steadyBrokerageMonthly = steadyTxs.filter(t => t.category_slug === 'savings_transfer' && /VANGUARD|CUSTODIAL|FIDELITY|FID BKG|MONEYLINE/i.test(`${t.merchant} ${t.raw_description}`)).reduce((s, t) => s + t.amount, 0) / steadyCheckingMonths;
    const viewBrokerage = activeMonth === 'all'
      ? Number(brokerageTotal.toFixed(2))
      : (activeMonth === 'avg'
        ? Number(avgBrokerageMonthly.toFixed(2))
        : (activeMonth === 'steady'
          ? Number(steadyBrokerageMonthly.toFixed(2))
          : Number(allTxs.filter(t => t.tx_date.startsWith(activeMonth) && t.category_slug === 'savings_transfer' && /VANGUARD|CUSTODIAL|FIDELITY|FID BKG|MONEYLINE/i.test(`${t.merchant} ${t.raw_description}`)).reduce((s, t) => s + t.amount, 0).toFixed(2))));
    const viewHysa = Number(Math.max(0, (currentSummary?.savingsTransfers || 0) - viewBrokerage).toFixed(2));

    const netCashflow = Number(currentSummary?.netSavings || 0);
    const postTaxSavedOrSurplus = netCashflow < 0 ? Math.max(0, netCashflow) : Math.max(currentSummary?.savingsTransfers || 0, netCashflow);
    const totalWealthBuilt = Number((viewPreTax401k + viewP1RsuNet + postTaxSavedOrSurplus).toFixed(2));
    const effectiveIncomePlus401k = (currentSummary?.income || 0) + viewPreTax401k + viewP1RsuNet;
    const trueTotalSavingsRate = effectiveIncomePlus401k > 0 ? Number(((totalWealthBuilt / effectiveIncomePlus401k) * 100).toFixed(1)) : 0;

    const wealthSummary = {
      partner1BaseSalaryAnnual: p1BaseSalaryAnnual,
      partner1BiweeklyGross: p1BiweeklyGross,
      partner1BiweeklyNet: p1BiweeklyNet,
      partner1TwoCheckNetMonthly: p1TwoCheckNetMonthly,
      partner126CheckAvgMonthly: p126CheckAvgMonthly,
      partner1BenefitsBiweekly: p1BenefitsBiweekly,
      partner1BenefitsMonthly: p1BenefitsMonthly,
      partner1TaxesBiweekly: p1TaxesBiweekly,
      partner1TaxesMonthly: p1TaxesMonthly,
      partner1401kAnnual: p1401kAnnual,
      partner1401kMonthly: viewP1401k,
      partner1AfterTaxMonthly: viewP1AfterTax401k,
      partner1AfterTax401kMonthly: viewP1AfterTax401k,
      partner1EmployerMatchMonthly: viewP1EmployerMatch,
      partner1Employee401kMonthly: viewP1Employee401k,
      partner1Total401kMonthly: viewP1Employee401k,
      partner1Total401kWithMatchMonthly: viewP1Total401k,
      partner1RsuGrossMonthly: viewP1RsuGross,
      partner1RsuNetMonthly: viewP1RsuNet,
      partner1RsuNetAnnual: Number((p1RsuNetMonthly * 12).toFixed(2)),
      partner2401kPct,
      partner2401kMonthly: viewP2401k,
      partner2NetMonthly: Number(partner2NetMonthly.toFixed(2)),
      preTaxRetirementTotal: viewPreTax401k,
      brokerageTransfers: viewBrokerage,
      hysaTransfers: viewHysa,
      postTaxTransfersTotal: Number((currentSummary?.savingsTransfers || 0).toFixed(2)),
      unallocatedCheckingSurplus: Number(Math.max(0, (currentSummary?.netSavings || 0) - (currentSummary?.savingsTransfers || 0)).toFixed(2)),
      totalWealthBuilt,
      trueTotalSavingsRate
    };

    const unscaledMonthlyRates = {
      partner1Total401kWithMatchMonthly: p1Total401kMonthly,
      partner1PerCheck401k: p1PerCheck401kWithMatch,
      partner1RsuNetMonthly: p1RsuNetMonthly,
      avgBrokerageMonthly: Number(avgBrokerageMonthly.toFixed(2)),
      avgHysaMonthly: Number(avgHysaMonthly.toFixed(2))
    };
    const netWorthSummary = this.getNetWorthSummary(allTxs, checkingTxs, unscaledMonthlyRates);

    const ts = forecast?.transitionScenario || {};
    const nwAccounts = netWorthSummary?.accounts || [];
    const chkAcc = nwAccounts.find(a => a.slug === 'primary_checking') || nwAccounts.find(a => /checking/i.test(a.name || ''));
    const hysaAcc = nwAccounts.find(a => a.slug === 'high_yield_savings') || nwAccounts.find(a => /savings|hysa/i.test(a.name || ''));
    const checkingBalance = Number(chkAcc?.current_balance ?? chkAcc?.baseline_balance ?? 0);
    const hysaBalance = Number(hysaAcc?.current_balance ?? hysaAcc?.baseline_balance ?? 0);
    const vestedStockBalance = Number(
      nwAccounts
        .filter(a => a.category_group === 'investment' && a.slug !== 'kids_college_fund' && !/kids|child|529|custodial/i.test(`${a.name || ''} ${a.owner || ''}`))
        .reduce((s, a) => s + Number(a.current_balance || 0), 0)
        .toFixed(2)
    );
    const rsuTrueUpNeeded = Number(ts.cashflowDeficitBeforeRsu || 0);
    const stressedRsuNet = Number(ts.stressedRsuNetMonthly ?? p1RsuNetMonthly);
    const overflowToStocks = Number(Math.max(0, stressedRsuNet - rsuTrueUpNeeded + Math.max(0, Number(ts.transitionGapBeforeRsu || 0))).toFixed(2));
    const shortfallAfterFullRsu = Number(Math.max(0, rsuTrueUpNeeded - stressedRsuNet).toFixed(2));
    const cashWaterfall = {
      checkingBalance: Number(checkingBalance.toFixed(2)),
      checkingFloor: checkingFloorTarget,
      checkingDelta: Number((checkingBalance - checkingFloorTarget).toFixed(2)),
      hysaBalance: Number(hysaBalance.toFixed(2)),
      hysaCap: hysaCapTarget,
      hysaDelta: Number((hysaBalance - hysaCapTarget).toFixed(2)),
      hysaFundedPct: hysaCapTarget > 0 ? Math.min(100, Math.round((hysaBalance / hysaCapTarget) * 100)) : 100,
      vestedStockBalance: Number(vestedStockBalance.toFixed(2)),
      stressedRsuNetMonthly: stressedRsuNet,
      rsuTrueUpNeededMonthly: rsuTrueUpNeeded,
      rsuTrueUpPct: Number(ts.rsuPctNeededForBreakeven || 0),
      overflowToStocksMonthly: overflowToStocks,
      shortfallAfterFullRsu,
      bridgeCushionMonths: shortfallAfterFullRsu > 0 ? Math.floor((hysaBalance + vestedStockBalance) / shortfallAfterFullRsu) : null,
      twoExtraPaychecksAnnual: Number((p1BiweeklyNet * 2).toFixed(2))
    };

    const allocIncome = Math.max(0, Number(currentSummary?.income || 0));
    const allocFixed = Math.max(0, Number(currentSummary?.fixedExpenses || 0));
    const allocVariable = Math.max(0, Number(currentSummary?.variableExpenses || 0));
    const allocSurplus = Number((allocIncome - allocFixed - allocVariable).toFixed(2));
    const topDownAllocation = {
      incomeBase: Number(allocIncome.toFixed(2)),
      fixedExpenses: Number(allocFixed.toFixed(2)),
      variableExpenses: Number(allocVariable.toFixed(2)),
      surplusOrSinking: allocSurplus,
      fixedPct: allocIncome > 0 ? Number(((allocFixed / allocIncome) * 100).toFixed(1)) : 0,
      variablePct: allocIncome > 0 ? Number(((allocVariable / allocIncome) * 100).toFixed(1)) : 0,
      surplusPct: allocIncome > 0 ? Number(((Math.max(0, allocSurplus) / allocIncome) * 100).toFixed(1)) : 0
    };

    const chartTimeline = completeMonths.length >= 2 ? completeMonths : monthlyTimeline.filter(m => m.txCount > 0 || monthsWithData.length === 0);
    return {
      activeMonth,
      latestCompleteMonthKey,
      checkingMonths,
      cardMonths,
      totalTransactions: allTxs.length,
      months,
      steadyStateMeta,
      currentSummary,
      oneTimeSummary,
      wealthSummary,
      netWorthSummary,
      cashWaterfall,
      topDownAllocation,
      scenarioConfig,
      monthlyTimeline: chartTimeline.length > 0 ? chartTimeline : monthlyTimeline,
      rawMonthlyTimeline: monthlyTimeline,
      categoryAnalytics,
      transferAnalytics,
      memberSplit,
      forecast
    };
  }

  static syncBudgetsToHistoricals() {
    const analytics = this.getDashboardAnalytics('avg');
    const updateStmt = db.prepare('UPDATE categories SET monthly_budget = ? WHERE id = ?');
    const updated = [];
    db.exec('BEGIN');
    try {
      for (const cat of analytics.categoryAnalytics) {
        if (cat.is_transfer) continue;
        const avg = Number(cat.six_month_avg || 0);
        if (avg <= 0) continue;
        const newBudget = cat.is_fixed
          ? Math.max(25, Math.round(avg / 5) * 5)
          : Math.max(25, Math.round((avg * 1.03) / 10) * 10);
        updateStmt.run(newBudget, cat.id);
        updated.push({ id: cat.id, slug: cat.slug, name: cat.name, old_budget: cat.base_monthly_budget, new_budget: newBudget, historical_avg: avg });
      }
      db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run('auto_sync_historical_budgets', '1');
      db.exec('COMMIT');
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch {}
      throw err;
    }
    return updated;
  }

  static generateForecast(months, monthlyTimeline, categoryAnalytics, normalizedAvgIncome = 0, scenarioConfig = {}) {
    const completeMonths = monthlyTimeline.filter(m => m.txCount > 0 && !m.isPartialStub);
    const latestDataMonth = months.filter(m => m.txCount > 0).slice(-1)[0]?.key || null;
    const lastCompleteKey = completeMonths.length > 0
      ? completeMonths[completeMonths.length - 1].month
      : (months.length > 0 ? months[months.length - 1].key : null);
    const lastKey = (latestDataMonth && lastCompleteKey && latestDataMonth > lastCompleteKey)
      ? latestDataMonth
      : lastCompleteKey;
    const futureMonths = this.getFutureMonthsList(3, lastKey);

    const deferLoans = Boolean(scenarioConfig.deferStudentLoans);
    const pauseOptional = Boolean(scenarioConfig.pauseOptionalServices);
    const transitionMode = scenarioConfig.partner2TransitionMode || 'full_time_no_work';
    const studentLoanAvg = Number(scenarioConfig.studentLoanMonthlyAvg ?? 245);
    const optServicesAvg = Number(scenarioConfig.optionalServicesMonthlyAvg ?? 220);
    const p2Net = Number(scenarioConfig.partner2NetMonthly ?? 3800);
    const p1TwoCheckNet = Number(scenarioConfig.partner1TwoCheckNetMonthly ?? 5332.50);
    const p126CheckAvg = Number(scenarioConfig.partner126CheckAvgMonthly ?? 5774.17);
    const rsuGrossMonthly = Number(scenarioConfig.partner1RsuGrossMonthly ?? 2800);
    const rsuNetMonthly = Number(scenarioConfig.partner1RsuNetMonthly ?? 1820);
    const rsuSellPct = Math.max(0, Math.min(100, Number(scenarioConfig.rsuSellPct ?? 50)));
    const pauseAfterTax401k = Boolean(scenarioConfig.pauseAfterTax401k);
    const adjustW4Mfj = Boolean(scenarioConfig.adjustW4Mfj);
    const afterTax401kRelief = Number(scenarioConfig.partner1AfterTaxMonthly ?? 216.67);
    const w4MfjRelief = 320;
    const daycareRateYear1 = Number(scenarioConfig.daycareRateYear1 ?? 2200);
    const daycareRateYear2 = Number(scenarioConfig.daycareRateYear2 ?? 2350);
    const daycareKidsCount = Number(scenarioConfig.daycareKidsCount ?? 2) === 1 ? 1 : 2;
    const effectiveDaycareRate = daycareKidsCount === 1
      ? Math.round((daycareRateYear2 * 0.53) / 25) * 25
      : daycareRateYear2;
    const equityStressPct = Math.max(-30, Math.min(20, Number(scenarioConfig.equityStressPct ?? 0)));
    const stressedRsuNetMonthly = Number((rsuNetMonthly * (1 + equityStressPct / 100)).toFixed(2));

    const categoryForecasts = categoryAnalytics.map(cat => {
      const historicalBase = Number((cat.six_month_avg || 0).toFixed(2));
      const topMerchants = Array.isArray(cat.top_merchants) && cat.top_merchants.length > 0 ? cat.top_merchants : [cat.name];
      const defaultBasis = cat.is_fixed
        ? `Fixed Recurring Bill • Averaged across ${cat.active_months_count || 1} active billing month(s) (${topMerchants.slice(0, 2).join(', ')})`
        : `Multi-Statement Historical Avg across ${cat.active_months_count || 1} active month(s) (excl. 1-time capital spend • ${topMerchants.slice(0, 3).join(', ')})`;

      const projections = futureMonths.map((fm) => {
        const [fy, fmo] = String(fm.key || '').split('-').map(Number);
        const isTransitionPhase = (fy > 2027) || (fy === 2027 && fmo >= 6);
        const isEarly2027 = (fy === 2027 && fmo >= 1 && fmo <= 5);
        let projected = historicalBase;
        let basisNote = defaultBasis;
        if (cat.slug === 'daycare') {
          if (isTransitionPhase && effectiveDaycareRate > 0) {
            projected = effectiveDaycareRate;
            basisNote = `Scheduled Transition Daycare Rate (${daycareKidsCount} ${daycareKidsCount === 1 ? 'child' : 'children'} · $${effectiveDaycareRate}/mo)`;
          } else if (isEarly2027 && daycareRateYear1 > 0) {
            projected = daycareRateYear1;
            basisNote = `Scheduled Year-1 Tuition Rate ($${(historicalBase || 2100).toFixed(0)} → $${daycareRateYear1}/mo)`;
          }
        } else if (cat.slug === 'student_loans' && deferLoans && isTransitionPhase) {
          projected = 0;
          basisNote = 'Deferred in Transition Scenario ($0/mo)';
        } else if (cat.slug === 'household' && pauseOptional && isTransitionPhase) {
          projected = Math.max(0, historicalBase - optServicesAvg);
          basisNote = `Historical Avg minus paused optional services (-$${optServicesAvg.toFixed(0)}/mo)`;
        }
        return {
          month: fm.key,
          label: fm.label,
          projected: Number(projected.toFixed(2)),
          basis_note: basisNote
        };
      });

      const hasStep = cat.slug === 'daycare' && projections.some(p => p.projected !== historicalBase);
      return {
        category_id: cat.id,
        name: cat.name,
        slug: cat.slug,
        icon: cat.icon,
        color: cat.color,
        is_fixed: cat.is_fixed,
        is_deferred: cat.slug === 'student_loans' && deferLoans,
        lever_active: cat.slug === 'household' && pauseOptional,
        daycare_year1_rate: cat.slug === 'daycare' ? daycareRateYear1 : null,
        daycare_year2_rate: cat.slug === 'daycare' ? daycareRateYear2 : null,
        daycare_breakdown: cat.daycare_breakdown || null,
        auto_loan_schedule: cat.auto_loan_schedule || null,
        historical_avg: historicalBase,
        monthly_budget: Number((cat.base_monthly_budget || cat.monthly_budget || 0).toFixed(2)),
        active_months_count: cat.active_months_count || 1,
        top_merchants: topMerchants,
        forecast_basis: defaultBasis,
        current_spend: historicalBase,
        next_month_forecast: projections[0]?.projected || historicalBase,
        trend_direction: hasStep ? 'rising' : 'stable',
        projections
      };
    });

    const p2Contrib = transitionMode === 'full_time_no_work'
      ? 0
      : (transitionMode === 'prn_25'
        ? (p2Net * 0.25)
        : (transitionMode === 'part_time' ? (p2Net * 0.5) : p2Net));
    const rsuMonthlyCashSold = Number((stressedRsuNetMonthly * (rsuSellPct / 100)).toFixed(2));
    const rsuMonthlyKeptSaved = Number(Math.max(0, stressedRsuNetMonthly - rsuMonthlyCashSold).toFixed(2));
    const paycheckLeversBoost = (pauseAfterTax401k ? afterTax401kRelief : 0) + (adjustW4Mfj ? w4MfjRelief : 0);
    const scenarioAvgIncome = Number((p1TwoCheckNet + p2Contrib + rsuMonthlyCashSold + paycheckLeversBoost).toFixed(2));
    const preTransitionBaselineIncome = Number(Math.max(normalizedAvgIncome || 0, p1TwoCheckNet + p2Net).toFixed(2));

    const timelineForecast = futureMonths.map((fm, idx) => {
      const [fy, fmo] = String(fm.key || '').split('-').map(Number);
      const isTransitionPhase = (fy > 2027) || (fy === 2027 && fmo >= 6);
      const monthProjectedIncome = isTransitionPhase ? scenarioAvgIncome : preTransitionBaselineIncome;
      const totalProjectedExpense = categoryForecasts.reduce((s, cf) => s + cf.projections[idx].projected, 0);
      return {
        key: fm.key,
        month: fm.key,
        label: fm.label,
        projectedIncome: Number(monthProjectedIncome.toFixed(2)),
        projectedExpenses: Number(totalProjectedExpense.toFixed(2)),
        optimisticExpenses: Number((totalProjectedExpense * 0.94).toFixed(2)),
        highSpendExpenses: Number((totalProjectedExpense * 1.06).toFixed(2)),
        projectedSavings: Number((monthProjectedIncome - totalProjectedExpense).toFixed(2))
      };
    });

    const daycareCat = categoryAnalytics.find(c => c.slug === 'daycare');
    const daycareCurrentBase = daycareCat ? daycareCat.six_month_avg : 2100;
    const daycareDeltaYear1 = daycareCat && daycareRateYear1 > 0 ? (daycareRateYear1 - daycareCurrentBase) : 0;
    const daycareDelta = daycareCat && effectiveDaycareRate > 0 ? (effectiveDaycareRate - daycareCurrentBase) : 0;
    const baselineMonthlyExpense = Math.max(0, categoryAnalytics.reduce((s, c) => s + c.six_month_avg, 0) + daycareDelta);
    const loanRelief = deferLoans ? studentLoanAvg : 0;
    const optRelief = pauseOptional ? optServicesAvg : 0;
    const transitionProjectedExpense = Math.max(0, baselineMonthlyExpense - loanRelief - optRelief);
    const transitionBasePaycheckOnly = Number((p1TwoCheckNet + p2Contrib + paycheckLeversBoost).toFixed(2));
    const transitionGapBeforeRsu = Number((transitionBasePaycheckOnly - transitionProjectedExpense).toFixed(2));
    const rsuPctNeededForBreakeven = transitionGapBeforeRsu < 0
      ? (stressedRsuNetMonthly > 0 ? Math.ceil((Math.abs(transitionGapBeforeRsu) / stressedRsuNetMonthly) * 100) : null)
      : 0;
    const transitionProjectedNet = Number((scenarioAvgIncome - transitionProjectedExpense).toFixed(2));

    const transitionScenario = {
      deferStudentLoans: deferLoans,
      pauseOptionalServices: pauseOptional,
      partner2TransitionMode: transitionMode,
      rsuSellPct,
      pauseAfterTax401k,
      adjustW4Mfj,
      daycareKidsCount,
      equityStressPct,
      stressedRsuNetMonthly,
      effectiveDaycareRate: Number(effectiveDaycareRate.toFixed(2)),
      daycareCurrentBase: Number(daycareCurrentBase.toFixed(2)),
      daycareRateYear1: Number(daycareRateYear1.toFixed(2)),
      daycareYear1Increase: Number(Math.max(0, daycareDeltaYear1).toFixed(2)),
      daycareRateYear2: Number(daycareRateYear2.toFixed(2)),
      daycareMonthlyIncrease: Number(daycareDelta.toFixed(2)),
      autoLoanMonthlyPayment: 465.00,
      autoLoanStartDate: '2026-12-15',
      autoLoanTotalPayments: 60,
      autoLoanDebtBalance: 21400.00,
      partner1TwoCheckNetMonthly: Number(p1TwoCheckNet.toFixed(2)),
      partner126CheckAvgMonthly: Number(p126CheckAvg.toFixed(2)),
      rsuGrossMonthly: Number(rsuGrossMonthly.toFixed(2)),
      partner1RsuGrossMonthly: Number(rsuGrossMonthly.toFixed(2)),
      rsuNetMonthly: Number(rsuNetMonthly.toFixed(2)),
      partner1RsuNetMonthly: Number(rsuNetMonthly.toFixed(2)),
      rsuMonthlyCashSold,
      rsuMonthlyCashUsed: rsuMonthlyCashSold,
      rsuMonthlyKeptSaved,
      rsuMonthlyRetainedSavings: rsuMonthlyKeptSaved,
      rsuPctNeededForBreakeven,
      afterTax401kMonthlyRelief: Number(afterTax401kRelief.toFixed(2)),
      afterTax401kMonthlyBoost: Number(afterTax401kRelief.toFixed(2)),
      w4MfjMonthlyRelief: w4MfjRelief,
      w4MonthlyBoost: w4MfjRelief,
      baselineIncome: Number((p1TwoCheckNet + p2Net).toFixed(2)),
      baselineExpenses: Number(baselineMonthlyExpense.toFixed(2)),
      baselineNetCashflow: Number(((p1TwoCheckNet + p2Net) - baselineMonthlyExpense).toFixed(2)),
      studentLoanMonthlyRelief: Number(studentLoanAvg.toFixed(2)),
      optionalServicesMonthlyRelief: Number(optServicesAvg.toFixed(2)),
      partner2NetMonthly: Number(p2Net.toFixed(2)),
      transitionBasePaycheckOnly,
      transitionProjectedIncomeBeforeRsu: transitionBasePaycheckOnly,
      transitionProjectedIncome26CheckAvg: Number((p126CheckAvg + p2Contrib + rsuMonthlyCashSold + paycheckLeversBoost).toFixed(2)),
      transitionGapBeforeRsu,
      cashflowDeficitBeforeRsu: Number(Math.abs(Math.min(0, transitionGapBeforeRsu)).toFixed(2)),
      transitionProjectedIncome: Number(scenarioAvgIncome.toFixed(2)),
      transitionProjectedExpenses: Number(transitionProjectedExpense.toFixed(2)),
      transitionProjectedNetCashflow: transitionProjectedNet,
      totalLeversMonthlyRelief: Number((loanRelief + optRelief + rsuMonthlyCashSold + paycheckLeversBoost).toFixed(2))
    };

    return {
      futureMonths,
      timelineForecast,
      categoryForecasts,
      transitionScenario
    };
  }

  static getLearnedPreferences() {
    const prefs = db.prepare(`
      SELECT p.*, c.name as category_name, c.slug as category_slug
      FROM preference_memory p
      LEFT JOIN categories c ON c.id = p.category_id
      ORDER BY p.id DESC
    `).all();
    const categoryWeights = {};
    for (const p of prefs) {
      if (p.category_slug) {
        categoryWeights[p.category_slug] = (categoryWeights[p.category_slug] || 1.0) + p.weight_delta;
      }
    }
    return { prefs, categoryWeights };
  }

  static async generateRecommendations(forceRefresh = false) {
    const analytics = this.getDashboardAnalytics();
    const { prefs, categoryWeights } = this.getLearnedPreferences();
    const existingPending = db.prepare("SELECT COUNT(*) as cnt FROM recommendations WHERE status = 'pending'").get().cnt;
    if (existingPending > 0 && !forceRefresh) return this.getAllRecommendations();
    if (forceRefresh) db.prepare("DELETE FROM recommendations WHERE status = 'pending'").run();

    const catBySlug = {};
    for (const c of analytics.categoryAnalytics) catBySlug[c.slug] = c;

    const apiKeyRow = db.prepare("SELECT value FROM settings WHERE key = 'gemini_api_key'").get();
    const apiKey = (apiKeyRow && apiKeyRow.value) || process.env.GEMINI_API_KEY || '';
    let generatedRecs = [];
    if (apiKey && apiKey.trim().length > 10) {
      try {
        generatedRecs = await this.generateGeminiRecommendations(apiKey.trim(), analytics, prefs);
      } catch (err) {
        console.warn('Gemini API fallback to hybrid statistical engine:', err.message);
      }
    }
    if (!generatedRecs || generatedRecs.length === 0) {
      generatedRecs = this.generateStatisticalRecommendations(analytics, catBySlug, prefs, categoryWeights);
    }

    const historicalTitles = new Set(
      db.prepare("SELECT LOWER(title) as t FROM recommendations WHERE status != 'pending'").all().map(r => r.t)
    );
    const insertRec = db.prepare(`
      INSERT INTO recommendations
      (category_id, title, rationale, action_steps, estimated_monthly_savings, confidence, difficulty, recommendation_type, status, source_engine)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
    `);
    for (const rec of generatedRecs) {
      if (historicalTitles.has(rec.title.toLowerCase())) continue;
      insertRec.run(
        rec.category_id,
        rec.title,
        rec.rationale,
        rec.action_steps,
        rec.estimated_monthly_savings,
        rec.confidence || 0.85,
        rec.difficulty || 'Easy',
        rec.recommendation_type || 'cost_cut',
        rec.source_engine || 'statistical_learner'
      );
    }
    return this.getAllRecommendations();
  }

  static generateStatisticalRecommendations(analytics, catBySlug, prefs, categoryWeights) {
    const candidates = [];

    const amzn = catBySlug['amazon'];
    if (amzn && (amzn.current_spend > 0 || amzn.six_month_avg > 0) && (categoryWeights['amazon'] ?? 1.0) > 0.25) {
      const amznSpend = amzn.current_spend || amzn.six_month_avg;
      const savings = Math.max(40, Math.round((amznSpend * 0.22) / 5) * 5);
      candidates.push({
        category_id: amzn.id,
        slug: 'amazon',
        priority: 0.95 * (categoryWeights['amazon'] ?? 1.0) + (amzn.slope > 10 ? 0.25 : 0),
        title: 'Consolidate Amazon Orders into a Weekly "Friday Cart" & Audit Subscribe & Save',
        rationale: `Amazon spending reached $${amznSpend.toFixed(0)}/mo (vs. your $${amzn.monthly_budget} budget). Multiple mid-week orders under $75 drive impulse creep.`,
        action_steps: '1. Move impulse items to "Save for Later" for 48 hours and checkout once every Friday.\n2. Audit Amazon Subscribe & Save items for price creep vs. warehouse club pricing.\n3. Route household Amazon purchases to a 5% cashback card.',
        estimated_monthly_savings: savings,
        confidence: 0.91,
        difficulty: 'Easy',
        recommendation_type: 'habit_shift',
        source_engine: 'Adaptive Pattern Engine'
      });
    }

    const kroger = catBySlug['kroger'];
    const costco = catBySlug['costco'];
    if (kroger && costco && (kroger.current_spend + costco.current_spend > 0) && ((categoryWeights['kroger'] ?? 1.0) > 0.3 || (categoryWeights['costco'] ?? 1.0) > 0.3)) {
      const combinedGrocery = kroger.current_spend + costco.current_spend;
      const savings = Math.round(((kroger.current_spend || combinedGrocery * 0.5) * 0.14) / 5) * 5;
      candidates.push({
        category_id: kroger.id,
        slug: 'kroger',
        priority: 0.90 * (categoryWeights['kroger'] ?? 1.0),
        title: 'Shift Non-Perishables & Household Staples from Weekly Groceries to Bulk Warehouse Runs',
        rationale: `Combined warehouse ($${costco.current_spend.toFixed(0)}) and supermarket ($${kroger.current_spend.toFixed(0)}) spending is $${combinedGrocery.toFixed(0)}/mo, often overlapping with items that cost 25–35% less per unit in bulk.`,
        action_steps: '1. Use curbside grocery pickup for weekly produce/dairy to avoid aisle impulse buys and auto-clip digital coupons.\n2. Move snacks, detergent, and paper goods strictly to your bi-weekly warehouse list.',
        estimated_monthly_savings: Math.max(55, savings),
        confidence: 0.88,
        difficulty: 'Easy',
        recommendation_type: 'merchant_arbitrage',
        source_engine: 'Adaptive Pattern Engine'
      });
    }

    const daycare = catBySlug['daycare'];
    if (daycare && (daycare.current_spend > 0 || daycare.six_month_avg > 0) && (categoryWeights['daycare'] ?? 1.0) > 0.2) {
      const dcSpend = daycare.current_spend || daycare.six_month_avg;
      candidates.push({
        category_id: daycare.id,
        slug: 'daycare',
        priority: 0.94 * (categoryWeights['daycare'] ?? 1.0),
        title: 'Maximize Pre-Tax Dependent Care FSA ($5,000/yr) for Childcare Tuition',
        rationale: `Childcare averages $${dcSpend.toFixed(0)}/mo ($${(dcSpend * 12).toFixed(0)}/yr). Routing the maximum $5,000/yr through an employer pre-tax Dependent Care FSA saves federal, state, and FICA taxes (~$1,500+/yr).`,
        action_steps: '1. Enroll in the $5,000 Dependent Care FSA during employer open enrollment.\n2. Submit monthly childcare statements for tax-free reimbursement.',
        estimated_monthly_savings: 130,
        confidence: 0.95,
        difficulty: 'Easy',
        recommendation_type: 'tax_optimization',
        source_engine: 'Adaptive Pattern Engine'
      });
    }

    const utils = catBySlug['utilities'];
    if (utils && (utils.current_spend > 0 || utils.six_month_avg > 0) && (categoryWeights['utilities'] ?? 1.0) > 0.25) {
      const utilSpend = utils.current_spend || utils.six_month_avg;
      candidates.push({
        category_id: utils.id,
        slug: 'utilities',
        priority: 0.86 * (categoryWeights['utilities'] ?? 1.0),
        title: 'Audit Internet & Wireless Plans for Employer Discounts & AutoPay Credits',
        rationale: `Recurring utilities & connectivity bills average $${utilSpend.toFixed(0)}/mo. Many wireless/fiber carriers offer $10/line checking AutoPay credits and corporate affiliation discounts.`,
        action_steps: '1. Check employer perks portals for wireless/internet signature discounts.\n2. Verify AutoPay is configured on checking/debit where required to capture full monthly credits.',
        estimated_monthly_savings: 30,
        confidence: 0.88,
        difficulty: 'Easy',
        recommendation_type: 'bill_negotiation',
        source_engine: 'Adaptive Pattern Engine'
      });
    }

    const insurance = catBySlug['insurance'];
    if (insurance && (insurance.current_spend > 0 || insurance.six_month_avg > 0) && (categoryWeights['insurance'] ?? 1.0) > 0.3) {
      const insSpend = insurance.current_spend || insurance.six_month_avg;
      candidates.push({
        category_id: insurance.id,
        slug: 'insurance',
        priority: 0.82 * (categoryWeights['insurance'] ?? 1.0),
        title: 'Shop Multi-Policy Auto & Home Insurance Quotes & Raise Deductible to $1,000',
        rationale: `Recurring insurance averages $${insSpend.toFixed(0)}/mo ($${(insSpend * 12).toFixed(0)}/yr). Comparing an independent broker quote or raising deductibles from $500 to $1,000 typically saves 15–20%.`,
        action_steps: '1. Request a bundled Home + Auto quote from an independent broker.\n2. Ask about low-mileage and safe-driver discounts.',
        estimated_monthly_savings: 55,
        confidence: 0.82,
        difficulty: 'Medium',
        recommendation_type: 'bill_negotiation',
        source_engine: 'Adaptive Pattern Engine'
      });
    }

    const dining = catBySlug['dining'];
    if (dining && (dining.current_spend > 0 || dining.six_month_avg > 0) && (categoryWeights['dining'] ?? 1.0) > 0.3) {
      const dinSpend = dining.current_spend || dining.six_month_avg;
      candidates.push({
        category_id: dining.id,
        slug: 'dining',
        priority: 0.88 * (categoryWeights['dining'] ?? 1.0),
        title: 'Swap 2 Monthly Delivery App Orders for Quick Ready-Made Meals + Direct Pickup',
        rationale: `Dining & coffee reached $${dinSpend.toFixed(0)}/mo, with delivery app orders averaging 35%+ more than direct restaurant pickup after fees and tips.`,
        action_steps: '1. Keep 2 easy heat-and-serve meals in the fridge/freezer for busy weeknights.\n2. Order takeout directly from restaurants for pickup instead of delivery apps.',
        estimated_monthly_savings: 60,
        confidence: 0.89,
        difficulty: 'Easy',
        recommendation_type: 'habit_shift',
        source_engine: 'Adaptive Pattern Engine'
      });
    }

    const impulseStats = db.prepare(`
      SELECT COUNT(*) as cnt, COALESCE(SUM(total_price), 0) as impulse_total
      FROM receipt_items
      WHERE is_impulse = 1
    `).get();
    if (impulseStats && impulseStats.cnt > 0 && impulseStats.impulse_total > 15 && costco) {
      const estMonthly = Math.max(35, Math.round(impulseStats.impulse_total * 0.75));
      candidates.push({
        category_id: costco.id,
        slug: 'costco',
        priority: 0.96,
        title: 'Trim Non-List Impulse Items Identified on Uploaded Itemized Receipts',
        rationale: `Your itemized receipts show $${impulseStats.impulse_total.toFixed(2)} across ${impulseStats.cnt} discretionary/impulse items. Skipping half of non-list aisle additions cuts warehouse trips by ~15%.`,
        action_steps: '1. Review expanded itemized receipts in Transactions to spot non-list items.\n2. Set a 1-impulse-item cap per warehouse run.',
        estimated_monthly_savings: estMonthly,
        confidence: 0.93,
        difficulty: 'Easy',
        recommendation_type: 'receipt_insight',
        source_engine: 'Receipt Line-Item Analyzer'
      });
    }

    const household = catBySlug['household'];
    if (household) {
      const rsuNet = Math.round(analytics.wealthSummary?.partner1RsuNetMonthly ?? 1820);
      const rawGap = analytics.forecast?.transitionScenario?.transitionGapBeforeRsu ?? 0;
      const gapNeed = Math.round(Math.abs(Math.min(0, rawGap)));
      const pctNeed = analytics.forecast?.transitionScenario?.rsuPctNeededForBreakeven ?? 50;
      if (gapNeed > 0 && rsuNet > 0) {
        candidates.push({
          category_id: household.id,
          slug: 'household',
          priority: 0.97,
          title: `Model Selling ~${pctNeed}% of Monthly Vested RSUs & Adjusting W-4 During Single-Income Transition`,
          rationale: `In your Bridge Plan simulator, selling ~${pctNeed}% of monthly vested equity ($${gapNeed}/mo of $${rsuNet}/mo net vest) plus updating W-4 withholding for single-income Married Filing Jointly covers the modeled cashflow gap while keeping retirement savings intact.`,
          action_steps: '1. Open Budget → Bridge Plan to adjust the RSU True-Up slider and test equity stress scenarios.\n2. Enable Auto-Sell on vest for the target percentage to avoid short-term capital gains.\n3. Update W-4 withholding if household income temporarily drops to one earner.',
          estimated_monthly_savings: 320,
          confidence: 0.94,
          difficulty: 'Easy',
          recommendation_type: 'single_income_bridge',
          source_engine: 'Bridge Plan Analyzer'
        });
      }
    }

    candidates.sort((a, b) => b.priority - a.priority);
    return candidates.slice(0, 6);
  }

  static calculateSmartBudgets(mode = 'smart_trim', sixMonthInsurance = 0) {
    const analytics = this.getDashboardAnalytics('avg');
    const { categoryWeights } = this.getLearnedPreferences();
    const incomeRow = db.prepare("SELECT value FROM settings WHERE key = 'monthly_take_home_income'").get();
    const savingsRow = db.prepare("SELECT value FROM settings WHERE key = 'savings_goal_monthly'").get();
    const monthlyIncome = Number((analytics.currentSummary?.income > 0 ? analytics.currentSummary.income : incomeRow?.value) || 10400);
    const savingsGoal = Number(savingsRow?.value || 2200);

    const suggestions = analytics.categoryAnalytics.map(c => {
      const histBase = c.median_spend > 0
        ? (0.6 * c.median_spend + 0.4 * c.six_month_avg)
        : (c.six_month_avg > 0 ? c.six_month_avg : (c.current_spend > 0 ? c.current_spend : c.base_monthly_budget));
      let recBudget = Math.round(histBase / 5) * 5;
      let rationale = '';
      if (c.slug === 'insurance' && sixMonthInsurance > 0) {
        recBudget = Math.ceil(Number(sixMonthInsurance) / 6 / 5) * 5;
        rationale = `6-month policy ($${Number(sixMonthInsurance).toFixed(0)}) amortized over 6 months ($${(Number(sixMonthInsurance) / 6).toFixed(2)}/mo sinking fund).`;
      } else if (c.slug === 'insurance' && c.has_amortized) {
        recBudget = Math.max(50, Math.ceil(histBase / 5) * 5);
        rationale = 'Amortized 1/6th monthly sinking fund from your 6-month insurance policy.';
      } else if (c.is_fixed) {
        recBudget = Math.max(25, Math.ceil(histBase / 5) * 5);
        rationale = `Locked to your actual recurring ${c.name} bills ($${histBase.toFixed(0)}/mo historical run-rate).`;
      } else if (mode === 'historical') {
        recBudget = Math.max(25, Math.round(histBase / 5) * 5);
        rationale = `Matched to your historical median/average spend ($${histBase.toFixed(0)}/mo) with 0% cut.`;
      } else {
        const w = categoryWeights[c.slug] ?? 1.0;
        const trimFactor = mode === 'max_savings'
          ? Math.min(0.25, c.flexibility_score * 0.24 * Math.max(0.5, w))
          : Math.min(0.15, c.flexibility_score * 0.14 * Math.max(0.5, w));
        recBudget = Math.max(25, Math.round((histBase * (1 - trimFactor)) / 5) * 5);
        const cutPct = Math.round(trimFactor * 100);
        rationale = cutPct > 2
          ? `Historical baseline $${histBase.toFixed(0)}/mo trimmed by ${cutPct}% (${mode === 'max_savings' ? 'Max Savings' : 'Smart Trim'} based on ${Math.round(c.flexibility_score * 100)}% category flexibility).`
          : `Protected priority category kept at historical baseline ($${histBase.toFixed(0)}/mo).`;
      }
      return {
        category_id: c.id,
        name: c.name,
        slug: c.slug,
        icon: c.icon,
        is_fixed: c.is_fixed,
        current_budget: c.base_monthly_budget,
        historical_avg: c.six_month_avg,
        historical_median: c.median_spend,
        recommended_budget: recBudget,
        delta: Number((recBudget - c.base_monthly_budget).toFixed(2)),
        rationale
      };
    });

    const currentTotal = suggestions.reduce((s, x) => s + x.current_budget, 0);
    const recTotal = suggestions.reduce((s, x) => s + x.recommended_budget, 0);
    const histTotal = suggestions.reduce((s, x) => s + (x.historical_avg || x.current_budget), 0);
    const vsHistorySavings = Math.max(0, histTotal - recTotal);
    return {
      mode,
      suggestions,
      summary: {
        monthlyIncome,
        savingsGoal,
        currentTotalBudget: Number(currentTotal.toFixed(2)),
        historicalTotalSpend: Number(histTotal.toFixed(2)),
        recommendedTotalBudget: Number(recTotal.toFixed(2)),
        monthlySavingsVsHistory: Number(vsHistorySavings.toFixed(2)),
        annualSavingsVsHistory: Number((vsHistorySavings * 12).toFixed(2)),
        projectedMonthlySavings: Number((monthlyIncome - recTotal).toFixed(2))
      }
    };
  }

  static async generateGeminiRecommendations(apiKey, analytics, prefs) {
    const modelRow = db.prepare("SELECT value FROM settings WHERE key = 'gemini_model'").get();
    const rawModel = (modelRow && modelRow.value) || 'gemini-3.8-flash';
    const model = rawModel.startsWith('gemini-2.') ? 'gemini-3.8-flash' : rawModel;
    const categorySummary = analytics.categoryAnalytics.map(c => ({
      id: c.id,
      name: c.name,
      slug: c.slug,
      budget: c.monthly_budget,
      current_month_spend: c.current_spend,
      six_month_avg: c.six_month_avg,
      mom_change_pct: c.mom_change_pct,
      trend_slope: c.slope
    }));
    const learnedPreferencesSummary = prefs.map(p => ({
      category: p.category_name || 'General',
      type: p.preference_type,
      rule: p.rule_summary,
      user_feedback: p.user_quote
    }));
    const prompt = `You are a holistic, self-improving family financial advisor for a household.
Analyze their actual household spending across categories and generate 4 highly specific, actionable cost-cutting or tax/cashflow optimization recommendations.
CRITICAL SELF-IMPROVEMENT INSTRUCTIONS:
Below is the household's Learned Preference Memory from past recommendations they accepted or dismissed. You MUST respect their preferences, avoid repeating rejected ideas, and tailor your tone and focus accordingly:
${JSON.stringify(learnedPreferencesSummary, null, 2)}
Current Category Spending & 6-Month Trends:
${JSON.stringify(categorySummary, null, 2)}
3-Month Forecast Summary:
${JSON.stringify(analytics.forecast.timelineForecast, null, 2)}`;

    const url = 'https://generativelanguage.googleapis.com/v1beta/interactions';
    const response = await fetch(url, {
      method: 'POST',
      signal: AbortSignal.timeout(25000),
      headers: {
        'Content-Type': 'application/json',
        'Api-Revision': '2026-05-20',
        'x-goog-api-key': apiKey
      },
      body: JSON.stringify({
        model,
        input: prompt,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                category_id: { type: 'integer' },
                title: { type: 'string' },
                rationale: { type: 'string' },
                action_steps: { type: 'string' },
                estimated_monthly_savings: { type: 'number' },
                confidence: { type: 'number' },
                difficulty: { type: 'string' },
                recommendation_type: { type: 'string' }
              },
              required: ['category_id', 'title', 'rationale', 'action_steps', 'estimated_monthly_savings', 'confidence', 'difficulty', 'recommendation_type']
            }
          }
        }
      })
    });
    if (!response.ok) throw new Error(`Gemini Interactions API HTTP ${response.status}`);
    const data = await response.json();
    const modelStep = (data?.steps || []).filter(s => s.type === 'model_output').pop();
    const rawText = data?.output_text || modelStep?.content?.find(c => c.type === 'text')?.text;
    if (!rawText) throw new Error('Empty Gemini response');
    const parsed = JSON.parse(rawText);
    if (!Array.isArray(parsed)) throw new Error('Expected JSON array from Gemini');
    return parsed.map(item => ({ ...item, source_engine: `Gemini AI (${model})` }));
  }

  static recordFeedback(recommendationId, action, reason, notes = '') {
    const rec = db.prepare(`
      SELECT r.*, c.name as category_name, c.slug as category_slug
      FROM recommendations r
      LEFT JOIN categories c ON c.id = r.category_id
      WHERE r.id = ?
    `).get(recommendationId);
    if (!rec) throw new Error('Recommendation not found');
    const status = action === 'accept' ? 'accepted' : (action === 'dismiss' ? 'dismissed' : 'snoozed');
    const sentiment = action === 'accept' ? 'positive' : (action === 'dismiss' ? 'negative' : 'neutral');
    db.prepare(`
      UPDATE recommendations
      SET status = ?, feedback_sentiment = ?, feedback_reason = ?, feedback_notes = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(status, sentiment, reason || '', notes || '', recommendationId);

    let weightDelta = 0;
    let prefType = 'neutral';
    let ruleSummary = '';
    if (action === 'accept') {
      weightDelta = 0.20;
      prefType = 'accepted_strategy';
      ruleSummary = `Household liked & adopted "${rec.title}" in ${rec.category_name || 'Household'} (${rec.recommendation_type}). Prioritize similar actionable optimizations.`;
    } else if (action === 'dismiss') {
      if (reason === 'non_negotiable') {
        weightDelta = -0.60;
        prefType = 'protected_category';
        ruleSummary = `Do NOT suggest cutting ${rec.category_name}: marked as a non-negotiable family priority ("${rec.title}"). Only suggest tax or payment-method perks if relevant.`;
      } else if (reason === 'already_optimized') {
        weightDelta = -0.25;
        prefType = 'already_done';
        ruleSummary = `Skip "${rec.title}" in ${rec.category_name}: household already does this optimization.`;
      } else if (reason === 'too_much_hassle') {
        weightDelta = -0.20;
        prefType = 'low_effort_preferred';
        ruleSummary = `Avoid high-friction changes in ${rec.category_name} like "${rec.title}"; prioritize automated or 1-step savings instead.`;
      } else {
        weightDelta = -0.30;
        prefType = 'dismissed_topic';
        ruleSummary = `Household dismissed "${rec.title}" in ${rec.category_name}${notes ? `: "${notes}"` : '.'}`;
      }
    }
    if (ruleSummary) {
      db.prepare(`
        INSERT INTO preference_memory (category_id, preference_type, rule_summary, weight_delta, user_quote)
        VALUES (?, ?, ?, ?, ?)
      `).run(rec.category_id, prefType, ruleSummary, weightDelta, notes || reason || '');
    }
    return { updatedRecommendation: rec, learnedRule: ruleSummary, weightDelta };
  }

  static getAllRecommendations() {
    const recs = db.prepare(`
      SELECT r.*, c.name as category_name, c.slug as category_slug, c.icon as category_icon, c.color as category_color
      FROM recommendations r
      LEFT JOIN categories c ON c.id = r.category_id
      ORDER BY
        CASE r.status WHEN 'pending' THEN 0 WHEN 'accepted' THEN 1 ELSE 2 END,
        r.estimated_monthly_savings DESC
    `).all();
    const { prefs, categoryWeights } = this.getLearnedPreferences();
    const acceptedSavings = recs.filter(r => r.status === 'accepted').reduce((s, r) => s + r.estimated_monthly_savings, 0);
    const pendingPotentialSavings = recs.filter(r => r.status === 'pending').reduce((s, r) => s + r.estimated_monthly_savings, 0);
    return {
      recommendations: recs,
      learnedPreferences: prefs,
      categoryWeights,
      summary: {
        acceptedMonthlySavings: Number(acceptedSavings.toFixed(2)),
        acceptedAnnualSavings: Number((acceptedSavings * 12).toFixed(2)),
        pendingMonthlySavings: Number(pendingPotentialSavings.toFixed(2)),
        pendingAnnualSavings: Number((pendingPotentialSavings * 12).toFixed(2)),
        totalFeedbackCount: prefs.length
      }
    };
  }
}

module.exports = { ForecastAndRecommendationEngine };
