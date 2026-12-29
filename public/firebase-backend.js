// Replace these placeholder values with your own Firebase Web App config
// from Firebase Console -> Project Settings -> Your apps (or inject window.HEARTH_FIREBASE_CONFIG).
const FIREBASE_CONFIG = (typeof window !== 'undefined' && window.HEARTH_FIREBASE_CONFIG) || {
  projectId: 'your-firebase-project-id',
  appId: '1:000000000000:web:0000000000000000000000',
  storageBucket: 'your-firebase-project-id.firebasestorage.app',
  apiKey: 'YOUR_FIREBASE_WEB_API_KEY',
  authDomain: 'your-firebase-project-id.firebaseapp.com',
  messagingSenderId: '000000000000'
};

const HOUSEHOLD_ID = 'default';

const IS_FIREBASE_HOST =
  typeof window !== 'undefined' &&
  (/(?:^|\.)(?:firebaseapp\.com|web\.app)$/i.test(window.location.hostname) ||
    /(?:^|[?&])firebase-mode=1(?:&|$)/.test(window.location.search) ||
    window.HEARTH_USE_FIREBASE === true);

if (IS_FIREBASE_HOST) {
  window.HearthFirebaseReadyPromise = (async () => {
    const [
      { initializeApp },
      { getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged },
      { getFirestore, doc, getDoc, setDoc, collection, getDocs, deleteDoc, writeBatch }
    ] = await Promise.all([
      import('https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js'),
      import('https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js'),
      import('https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js')
    ]);

    const app = initializeApp(FIREBASE_CONFIG);
    const auth = getAuth(app);
    const db = getFirestore(app);
    const googleProvider = new GoogleAuthProvider();
    googleProvider.setCustomParameters({ prompt: 'select_account' });

    const nowIso = () => new Date().toISOString();

    const DEFAULT_CATEGORIES = [
      { id: 1, name: 'Mortgage & Housing', slug: 'mortgage', icon: '🏠', color: '#6366f1', monthly_budget: 0, is_fixed: 1, is_income: 0, is_transfer: 0, flexibility_score: 0.05 },
      { id: 2, name: 'Daycare & Childcare', slug: 'daycare', icon: '🧸', color: '#ec4899', monthly_budget: 0, is_fixed: 1, is_income: 0, is_transfer: 0, flexibility_score: 0.10 },
      { id: 3, name: 'Student Loans & Education', slug: 'student_loans', icon: '🎓', color: '#3b82f6', monthly_budget: 0, is_fixed: 1, is_income: 0, is_transfer: 0, flexibility_score: 0.10 },
      { id: 4, name: 'Car Payment & Auto', slug: 'car_payment', icon: '🚗', color: '#0ea5e9', monthly_budget: 0, is_fixed: 1, is_income: 0, is_transfer: 0, flexibility_score: 0.20 },
      { id: 5, name: 'Insurance (Home/Auto/Life)', slug: 'insurance', icon: '🛡️', color: '#14b8a6', monthly_budget: 0, is_fixed: 1, is_income: 0, is_transfer: 0, flexibility_score: 0.45 },
      { id: 6, name: 'Amazon', slug: 'amazon', icon: '📦', color: '#f59e0b', monthly_budget: 0, is_fixed: 0, is_income: 0, is_transfer: 0, flexibility_score: 0.85 },
      { id: 7, name: 'Costco Wholesale', slug: 'costco', icon: '🛒', color: '#ef4444', monthly_budget: 0, is_fixed: 0, is_income: 0, is_transfer: 0, flexibility_score: 0.60 },
      { id: 8, name: 'Groceries & Supermarkets', slug: 'kroger', icon: '🥦', color: '#22c55e', monthly_budget: 0, is_fixed: 0, is_income: 0, is_transfer: 0, flexibility_score: 0.65 },
      { id: 9, name: 'Pets & Veterinary', slug: 'pets', icon: '🐾', color: '#d97706', monthly_budget: 0, is_fixed: 0, is_income: 0, is_transfer: 0, flexibility_score: 0.35 },
      { id: 10, name: 'Utilities & Internet', slug: 'utilities', icon: '⚡', color: '#8b5cf6', monthly_budget: 0, is_fixed: 1, is_income: 0, is_transfer: 0, flexibility_score: 0.30 },
      { id: 11, name: 'Dining & Coffee', slug: 'dining', icon: '🍽️', color: '#f97316', monthly_budget: 0, is_fixed: 0, is_income: 0, is_transfer: 0, flexibility_score: 0.90 },
      { id: 12, name: 'Subscriptions & Streaming', slug: 'subscriptions', icon: '📺', color: '#a855f7', monthly_budget: 0, is_fixed: 0, is_income: 0, is_transfer: 0, flexibility_score: 0.95 },
      { id: 13, name: 'Healthcare & Pharmacy', slug: 'healthcare', icon: '🩺', color: '#06b6d4', monthly_budget: 0, is_fixed: 0, is_income: 0, is_transfer: 0, flexibility_score: 0.20 },
      { id: 14, name: 'Household & Misc', slug: 'household', icon: '🏡', color: '#64748b', monthly_budget: 0, is_fixed: 0, is_income: 0, is_transfer: 0, flexibility_score: 0.70 },
      { id: 15, name: 'Savings & Investments', slug: 'savings_transfer', icon: '🏦', color: '#10b981', monthly_budget: 0, is_fixed: 1, is_income: 0, is_transfer: 1, flexibility_score: 0.10 },
      { id: 16, name: 'Credit Card Payments', slug: 'cc_payment', icon: '💳', color: '#94a3b8', monthly_budget: 0, is_fixed: 0, is_income: 0, is_transfer: 1, flexibility_score: 0.50 },
      { id: 17, name: 'Paycheck & Income', slug: 'income', icon: '💰', color: '#10b981', monthly_budget: 0, is_fixed: 1, is_income: 1, is_transfer: 0, flexibility_score: 0.0 }
    ];

    // Neutral defaults only — real household figures live exclusively inside authenticated Firestore
    const DEFAULT_SETTINGS = {
      household_name: 'Hearth Finances',
      partner_1_name: 'Jordan',
      partner_2_name: 'Taylor',
      monthly_take_home_income: '0',
      savings_goal_monthly: '0',
      partner1_401k_annual: '0',
      partner1_aftertax_401k_biweekly: '0',
      partner1_employer_match_biweekly: '0',
      partner1_base_salary_annual: '0',
      partner1_biweekly_gross: '0',
      partner1_biweekly_net: '0',
      partner1_stipend_monthly: '0',
      partner1_benefits_biweekly: '0',
      partner1_taxes_biweekly: '0',
      partner1_rsu_gross_monthly: '0',
      partner1_rsu_net_monthly: '0',
      rsu_sell_pct_transition: '50',
      pause_aftertax_401k_transition: '0',
      adjust_w4_mfj_transition: '0',
      daycare_monthly_rate_year1: '0',
      daycare_monthly_rate_year2: '0',
      auto_sync_historical_budgets: '1',
      partner2_401k_pct: '0',
      defer_student_loans_transition: '1',
      partner2_transition_mode: 'full_time_no_work',
      pause_optional_services: '0',
      daycare_kids_count: '2',
      equity_stress_pct: '0',
      checking_floor_target: '8000',
      hysa_cap_target: '25000',
      steady_state_start_month: '2027-01',
      gemini_api_key: '',
      gemini_model: 'gemini-3.8-flash'
    };

    const ALLOWED_SETTINGS_KEYS = new Set(Object.keys(DEFAULT_SETTINGS).concat(['google_client_id']));

    // Zeroed generic account shells — live names & balances come strictly from authenticated Firestore / backup import
    const DEFAULT_ACCOUNTS = [
      { id: 1, slug: 'primary_checking', name: 'Primary Checking', institution: 'First National Bank', account_type: 'asset', category_group: 'cash', owner: 'Joint', icon: '🏦', baseline_balance: 0, baseline_date: nowIso().slice(0, 10), interest_rate: 0.05, monthly_payment: 0, escrow_monthly: 0, total_payments: 0, payment_start_date: null, maturity_date: null, auto_rule_type: 'checking_net_cashflow', auto_rule_desc: 'Auto-adjusts by net checking deposits minus payments after snapshot date', display_order: 1 },
      { id: 2, slug: 'high_yield_savings', name: 'High-Yield Savings', institution: 'Summit Savings Bank', account_type: 'asset', category_group: 'cash', owner: 'Joint', icon: '💰', baseline_balance: 0, baseline_date: nowIso().slice(0, 10), interest_rate: 4.0, monthly_payment: 0, escrow_monthly: 0, total_payments: 0, payment_start_date: null, maturity_date: null, auto_rule_type: 'hysa_transfers', auto_rule_desc: 'Auto-adds savings transfers after snapshot date', display_order: 2 },
      { id: 3, slug: 'mortgage_escrow', name: 'Mortgage Escrow Reserve', institution: 'Mortgage Servicer', account_type: 'asset', category_group: 'escrow', owner: 'Joint', icon: '🛡️', baseline_balance: 0, baseline_date: nowIso().slice(0, 10), interest_rate: 0, monthly_payment: 0, escrow_monthly: 0, total_payments: 0, payment_start_date: null, maturity_date: null, auto_rule_type: 'mortgage_escrow_accrual', auto_rule_desc: 'Tracks escrow portion of mortgage payments', display_order: 3 },
      { id: 4, slug: 'kids_college_fund', name: 'Kids 529 / Custodial Fund', institution: 'Brokerage', account_type: 'asset', category_group: 'investment', owner: 'Kids', icon: '🎓', baseline_balance: 0, baseline_date: nowIso().slice(0, 10), interest_rate: 7.0, monthly_payment: 0, escrow_monthly: 0, total_payments: 0, payment_start_date: null, maturity_date: null, auto_rule_type: 'kids_brokerage_transfers', auto_rule_desc: 'Tracks recurring transfers to kids brokerage', display_order: 4 },
      { id: 5, slug: 'brokerage_equity_1', name: 'Taxable Brokerage Account', institution: 'Brokerage', account_type: 'asset', category_group: 'investment', owner: 'Partner 1', icon: '📦', baseline_balance: 0, baseline_date: nowIso().slice(0, 10), interest_rate: 7.0, monthly_payment: 0, escrow_monthly: 0, total_payments: 0, payment_start_date: null, maturity_date: null, auto_rule_type: 'vested_equity_hold', auto_rule_desc: 'Vested stock holdings (true-up anytime)', display_order: 5 },
      { id: 6, slug: 'brokerage_rsu', name: 'Employer RSU Brokerage', institution: 'Brokerage', account_type: 'asset', category_group: 'investment', owner: 'Partner 1', icon: '📈', baseline_balance: 0, baseline_date: nowIso().slice(0, 10), interest_rate: 7.0, monthly_payment: 0, escrow_monthly: 0, total_payments: 0, payment_start_date: null, maturity_date: null, auto_rule_type: 'employer_rsu_vests', auto_rule_desc: 'Tracks monthly net RSU vests after snapshot date', display_order: 6 },
      { id: 7, slug: 'rollover_401k', name: 'Rollover 401(k)', institution: 'Retirement Plan', account_type: 'asset', category_group: 'retirement', owner: 'Partner 1', icon: '🏛️', baseline_balance: 0, baseline_date: nowIso().slice(0, 10), interest_rate: 7.0, monthly_payment: 0, escrow_monthly: 0, total_payments: 0, payment_start_date: null, maturity_date: null, auto_rule_type: 'rollover_401k_hold', auto_rule_desc: 'Rollover 401(k) balance (true-up anytime)', display_order: 7 },
      { id: 8, slug: 'employer_401k', name: 'Employer 401(k)', institution: 'Employer 401(k)', account_type: 'asset', category_group: 'retirement', owner: 'Partner 1', icon: '🚀', baseline_balance: 0, baseline_date: nowIso().slice(0, 10), interest_rate: 7.0, monthly_payment: 0, escrow_monthly: 0, total_payments: 0, payment_start_date: null, maturity_date: null, auto_rule_type: 'employer_401k_paystub', auto_rule_desc: 'Tracks 401(k) contributions + match per paycheck', display_order: 8 },
      { id: 9, slug: 'home_mortgage_debt', name: 'Home Mortgage Loan', institution: 'Mortgage Servicer', account_type: 'liability', category_group: 'liability', owner: 'Joint', icon: '🏠', baseline_balance: 0, baseline_date: nowIso().slice(0, 10), interest_rate: 6.0, monthly_payment: 0, escrow_monthly: 0, total_payments: 360, payment_start_date: null, maturity_date: null, auto_rule_type: 'mortgage_amortization', auto_rule_desc: 'Tracks principal paydown on mortgage payments', display_order: 9 },
      { id: 10, slug: 'auto_loan_debt', name: 'Auto Loan', institution: 'Auto Lender', account_type: 'liability', category_group: 'liability', owner: 'Joint', icon: '🚗', baseline_balance: 0, baseline_date: nowIso().slice(0, 10), interest_rate: 5.5, monthly_payment: 0, escrow_monthly: 0, total_payments: 60, payment_start_date: null, maturity_date: null, auto_rule_type: 'auto_loan_amortization', auto_rule_desc: 'Tracks auto loan amortization', display_order: 10 }
    ];

    const store = {
      loaded: false,
      user: null,
      categories: [],
      settings: { ...DEFAULT_SETTINGS },
      accounts: [],
      rules: [],
      transactions: [],
      receipts: [],
      statements: [],
      recommendations: [],
      preferences: [],
      sync_logs: [],
      tax_returns: []
    };

    function resetStoreData() {
      store.loaded = false;
      store.categories = [];
      store.settings = { ...DEFAULT_SETTINGS };
      store.accounts = [];
      store.rules = [];
      store.transactions = [];
      store.receipts = [];
      store.statements = [];
      store.recommendations = [];
      store.preferences = [];
      store.sync_logs = [];
      store.tax_returns = [];
    }

    function buildUserFromFirebaseAuth(fbUser) {
      if (!fbUser || !fbUser.email || fbUser.emailVerified !== true) return null;
      const email = fbUser.email.toLowerCase();
      const localPart = email.split('@')[0] || 'member';
      const displayName = fbUser.displayName ? fbUser.displayName.split(' ')[0] : (localPart.charAt(0).toUpperCase() + localPart.slice(1));
      const p2Name = String(store.settings?.partner_2_name || '').trim().toLowerCase();
      const isPartner2 = Boolean(p2Name && displayName.toLowerCase() === p2Name);
      return {
        id: isPartner2 ? 2 : 1,
        username: localPart,
        email,
        display_name: displayName,
        role: isPartner2 ? 'Partner 2' : 'Partner 1',
        avatar_color: isPartner2 ? '#ec4899' : '#3b82f6'
      };
    }

    let authResolve;
    const authReadyPromise = new Promise((r) => { authResolve = r; });

    onAuthStateChanged(auth, (fbUser) => {
      const mapped = buildUserFromFirebaseAuth(fbUser);
      if (mapped) {
        store.user = mapped;
      } else {
        store.user = null;
        resetStoreData();
      }
      if (authResolve) {
        authResolve();
        authResolve = null;
      }
    });

    const metaRef = (docId) => doc(db, 'households', HOUSEHOLD_ID, 'meta', docId);
    const monthRef = (mk) => doc(db, 'households', HOUSEHOLD_ID, 'tx_months', mk);

    async function saveMetaList(docId, items) {
      await setDoc(metaRef(docId), { items, updated_at: nowIso() });
    }

    async function saveSettingsDoc() {
      const clean = {};
      for (const [k, v] of Object.entries(store.settings || {})) {
        if (k === 'values' || k === 'updated_at') continue;
        clean[k] = v;
      }
      await setDoc(metaRef('settings'), { ...clean, updated_at: nowIso() });
    }

    async function saveMonthTxs(monthKey) {
      const mk = /^\d{4}-\d{2}$/.test(String(monthKey || '')) ? String(monthKey) : 'unknown';
      const items = store.transactions.filter((t) => {
        const raw = String(t.tx_date || '').slice(0, 7);
        const tmk = /^\d{4}-\d{2}$/.test(raw) ? raw : 'unknown';
        return tmk === mk;
      });
      await setDoc(monthRef(mk), { month: mk, items, updated_at: nowIso() });
    }

    async function saveAllTxMonths(monthKeysSet = null) {
      const normalizedTarget = monthKeysSet
        ? new Set([...monthKeysSet].map((rawMk) => (/^\d{4}-\d{2}$/.test(String(rawMk || '')) ? String(rawMk) : 'unknown')))
        : null;
      const byMonth = new Map();
      for (const t of store.transactions) {
        const raw = String(t.tx_date || '').slice(0, 7);
        const mk = /^\d{4}-\d{2}$/.test(raw) ? raw : 'unknown';
        if (normalizedTarget && !normalizedTarget.has(mk)) continue;
        if (!byMonth.has(mk)) byMonth.set(mk, []);
        byMonth.get(mk).push(t);
      }
      if (normalizedTarget) {
        for (const mk of normalizedTarget) {
          if (!byMonth.has(mk)) byMonth.set(mk, []);
        }
      }
      await Promise.all([...byMonth.entries()].map(([mk, items]) => setDoc(monthRef(mk), { month: mk, items, updated_at: nowIso() })));
    }

    async function loadStoreFromFirestore(force = false) {
      if (store.loaded && !force) return;
      if (!store.user) throw new Error('Please sign in with an authorized Google account.');

      const safeGet = (ref) => getDoc(ref).catch(() => ({ exists: () => false, data: () => ({}) }));
      const [catSnap, setSnap, accSnap, ruleSnap, recSnap, prefSnap, stmtSnap, logSnap, taxSnap, txMonthsSnap, receiptsSnap] = await Promise.all([
        getDoc(metaRef('categories')),
        getDoc(metaRef('settings')),
        getDoc(metaRef('accounts')),
        getDoc(metaRef('rules')),
        getDoc(metaRef('recommendations')),
        getDoc(metaRef('preferences')),
        getDoc(metaRef('statements')),
        getDoc(metaRef('sync_logs')),
        safeGet(metaRef('tax_returns')),
        getDocs(collection(db, 'households', HOUSEHOLD_ID, 'tx_months')),
        getDocs(collection(db, 'households', HOUSEHOLD_ID, 'receipts'))
      ]);

    store.categories = catSnap.exists() && Array.isArray(catSnap.data().items) ? catSnap.data().items : DEFAULT_CATEGORIES.map((c) => ({ ...c }));
    const rawSettings = setSnap.exists() ? (setSnap.data()?.values && typeof setSnap.data().values === 'object' ? setSnap.data().values : setSnap.data()) : {};
    store.settings = { ...DEFAULT_SETTINGS, ...rawSettings };
    delete store.settings.updated_at;
    delete store.settings.values;
    store.accounts = accSnap.exists() && Array.isArray(accSnap.data().items) && accSnap.data().items.length > 0 ? accSnap.data().items : DEFAULT_ACCOUNTS.map((a) => ({ ...a }));
    store.rules = ruleSnap.exists() && Array.isArray(ruleSnap.data().items) ? ruleSnap.data().items : [];
    store.recommendations = recSnap.exists() && Array.isArray(recSnap.data().items) ? recSnap.data().items : [];
    store.preferences = prefSnap.exists() && Array.isArray(prefSnap.data().items) ? prefSnap.data().items : [];
    store.statements = stmtSnap.exists() && Array.isArray(stmtSnap.data().items) ? stmtSnap.data().items : [];
    store.sync_logs = logSnap.exists() && Array.isArray(logSnap.data().items) ? logSnap.data().items : [];
    store.tax_returns = taxSnap.exists() && Array.isArray(taxSnap.data().items) ? taxSnap.data().items : [];

    const allTxs = [];
    txMonthsSnap.forEach((d) => {
      const items = d.data()?.items;
      if (Array.isArray(items)) allTxs.push(...items);
    });
    store.transactions = allTxs.sort((a, b) => String(b.tx_date || '').localeCompare(String(a.tx_date || '')) || (Number(b.id) - Number(a.id)));

    const allReceipts = [];
    receiptsSnap.forEach((d) => allReceipts.push(d.data()));
    store.receipts = allReceipts;

    if (!catSnap.exists()) {
      await Promise.all([
        saveMetaList('categories', store.categories),
        saveSettingsDoc(),
        saveMetaList('accounts', store.accounts),
        saveMetaList('rules', store.rules)
      ]);
    }
    store.loaded = true;
  }

  function nextId(arr) {
    return arr.reduce((m, x) => Math.max(m, Number(x.id || 0)), 0) + 1;
  }

  function canonicalizeVendorName(merchant = '', rawDesc = '') {
    const mRaw = String(merchant || '').trim();
    const u = `${mRaw} ${rawDesc || ''}`.toUpperCase().replace(/\s+/g, ' ').trim();
    if (!u) return 'Unknown Merchant';
    if (/ACME TECH/i.test(u)) return 'Acme Tech Payroll';
    if (/METRO HEALTH/i.test(u)) return 'Metro Health Payroll';
    if (/REMOTE ONLINE DEPOSIT|CHECK\s*\/\s*MOBILE DEPOSIT|\bDEPOSIT\s+\d{4,}/i.test(u)) return 'Remote Online Deposit (Check)';
    if (/CAPITAL ONE\s+(MOBILE|ONLINE|AUTOPAY|CRCARD)\s*(PMT|PYMT|PAYMENT)|CAPITAL ONE CARD PAYMENT/i.test(u)) return 'Capital One Card Payment';
    if (/PAYMENT TO CHASE CARD|CHASE CREDIT CARD PAYMENT|CREDIT CARD AUTOPAY/i.test(u)) return 'Credit Card Payment';
    if (/SUMMIT SAVINGS|360 PERFORMANCE SAVINGS|HIGH-YIELD SAVINGS|SAVINGS TRANSFER/i.test(u)) return 'High-Yield Savings Transfer';
    if (/ACCTVERIFY|ACCOUNT VERIFY/i.test(u)) return 'Bank Account Verify';
    if (/VANGUARD|CUSTODIAL/i.test(u)) return 'Vanguard Custodial Transfer';
    if (/FID BKG SVC|FIDELITY|MONEYLINE/i.test(u)) return 'Fidelity Investments Transfer';
    if (/SUNNY\s*DAYS\s*CHILDCARE/i.test(u)) return 'Sunny Days Childcare';
    if (/HOMELEND|ROCKET\s*MORTGAGE|PENNYMAC|MR\s*COOPER|HOME\s*MORTGAGE/i.test(u)) return 'HomeLend Mortgage';
    if (/\bAMZN\b|\bAMAZON\b|AMAZON\.COM|AMAZON MARKETPLACE|AMAZON PRIME/i.test(u)) return 'Amazon';
    if (/COSTCO\s+GAS/i.test(u)) return 'Costco Gas';
    if (/\bCOSTCO\b|COSTCO\.COM|COSTCO WHSE|COSTCO ONLINE/i.test(u)) return 'Costco Wholesale';
    if (/KROGER\s+FUEL/i.test(u)) return 'Kroger Fuel Center';
    if (/\bKROGER\b/i.test(u)) return 'Kroger';
    if (/\bALDI\b/i.test(u)) return 'ALDI';
    if (/TRADER JOE/i.test(u)) return "Trader Joe's";
    if (/WHOLE FOODS|WHOLEFDS/i.test(u)) return 'Whole Foods Market';
    if (/\bMEIJER\b/i.test(u)) return 'Meijer';
    if (/\bTARGET\b|TARGET\.COM/i.test(u)) return 'Target';
    if (/\bWAL-?MART\b|\bWM SUPERCENTER\b|WALMART\.COM/i.test(u)) return 'Walmart';
    if (/POTTERY\s*BARN|PBTEEN|POTTERYBARN/i.test(u)) return 'Pottery Barn';
    if (/WALT\s*DISNEY|DISNEY\s*RESORT|DISNEY\s*WORLD|DISNEYLAND|\bWDW\b|DISNEY VACATION/i.test(u)) return 'Disney Vacation';
    if (/AMERICAN\s*FAMILY|AMFAM/i.test(u)) return 'American Family Insurance';
    if (/STATE\s*FARM/i.test(u)) return 'State Farm Insurance';
    if (/GEICO/i.test(u)) return 'GEICO Insurance';
    if (/PROGRESSIVE/i.test(u)) return 'Progressive Insurance';
    if (/ALLSTATE/i.test(u)) return 'Allstate Insurance';
    if (/WEBXFR\s*P2P/i.test(u)) return 'Internal P2P / Bank Transfer';
    if (/ITEM\s+RETURNED\s+STOP\s+PAYMENT/i.test(u)) return 'Returned Item / Stop Payment';
    if (/BRIGHTCLEAN|HOUSE\s*CLEANING/i.test(u)) return 'BrightClean House Cleaning';
    if (/DEPT EDUCATION/i.test(u)) return 'Dept of Education Student Loan';
    if (/CITY\s*WATER|MUNICIPAL\s*WATER/i.test(u)) return 'City Water & Utilities';
    if (/METRO\s*ELECTRIC/i.test(u)) return 'Metro Electric';
    if (/FIBER\s*INTERNET|COMCAST|XFINITY|VERIZON\s*FIOS|\bATT\s+PAYMENT|AT&T/i.test(u)) return 'Internet & Wireless';
    if (/SPOTIFY/i.test(u)) return 'Spotify';
    if (/VENMO\s+CASHOUT/i.test(u)) return 'Venmo Cashout';
    if (/VENMO/i.test(u)) return 'Venmo';
    if (/^CHECK\s*#\s*(\d+)/i.test(u)) return `Check #${u.match(/^CHECK\s*#\s*(\d+)/i)[1]}`;
    const fallback = (mRaw || String(rawDesc || '').trim())
      .replace(/^(?:TST\*\s*|SQ\s*\*\s*|SP\s+|PAYPAL\s+PURCHASE\s+|ZELLE\s+PAYMENT\s+TO\s+)/i, '')
      .replace(/\s+(?:PPD|WEB|CCD)\s+ID:.*$/i, '')
      .replace(/\s+\d{5,}.*$/g, '')
      .replace(/\.com\b/gi, '')
      .replace(/\s+#?\d+\s*$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    return fallback ? fallback.slice(0, 64) : 'Unknown Merchant';
  }

  function getCatBySlug(slug) {
    return store.categories.find((c) => c.slug === slug) || store.categories.find((c) => c.slug === 'household') || store.categories[0];
  }

  function getCatById(id) {
    return store.categories.find((c) => Number(c.id) === Number(id)) || getCatBySlug('household');
  }

  function categorizeTx(rawDescription, amount, typeHint = 'expense') {
    const descUpper = String(rawDescription || '').toUpperCase().replace(/\s+/g, ' ').trim();
    const amt = Math.abs(Number(amount || 0));
    for (const rule of store.rules) {
      const pat = String(rule.pattern || '').toUpperCase().replace(/\s+/g, ' ').trim();
      if (pat && descUpper.includes(pat)) {
        const c = getCatById(rule.category_id);
        return {
          merchant: canonicalizeVendorName(rule.normalized_merchant, rawDescription),
          category_id: c.id,
          category_name: c.name,
          is_recurring: rule.is_recurring ? 1 : 0,
          is_one_time: rule.is_one_time ? 1 : 0,
          spread_months: (c.slug === 'insurance' && amt >= 600) ? 6 : 1,
          type: c.is_income ? 'income' : (c.is_transfer ? 'transfer' : typeHint)
        };
      }
    }
    const merchant = canonicalizeVendorName('', rawDescription);
    let slug = 'household';
    let is_recurring = 0;
    let is_one_time = 0;
    if (/ACME TECH|METRO HEALTH|PAYROLL|DIRECT DEP|REMOTE ONLINE DEPOSIT/i.test(descUpper)) { slug = 'income'; is_recurring = 1; }
    else if (/CAPITAL ONE\s+(MOBILE|ONLINE|AUTOPAY|CRCARD)|PAYMENT TO CHASE CARD|CREDIT CARD AUTOPAY/i.test(descUpper)) { slug = 'cc_payment'; }
    else if (/VANGUARD|CUSTODIAL|FID BKG|FIDELITY|MONEYLINE|SUMMIT SAVINGS|360 PERFORMANCE SAVINGS|HIGH-YIELD SAVINGS|ACCTVERIFY|ACCOUNT VERIFY|WEBXFR\s*P2P|ITEM\s+RETURNED\s+STOP\s+PAYMENT/i.test(descUpper)) { slug = 'savings_transfer'; is_recurring = /VANGUARD|FID|SUMMIT|360|HIGH-YIELD/i.test(descUpper) ? 1 : 0; }
    else if (/AMERICAN\s*FAMILY|AMFAM|INSURANCE|GEICO|PROGRESSIVE|STATE FARM|ALLSTATE|MUTUAL/i.test(descUpper)) { slug = 'insurance'; is_recurring = 1; }
    else if (/HOMELEND|ROCKET\s*MORTGAGE|PENNYMAC|MR\s*COOPER|HOME\s*MORTGAGE|MORTGAGE/i.test(descUpper)) { slug = 'mortgage'; is_recurring = 1; }
    else if (/SUNNY\s*DAYS|PRIMROSE|KINDERCAR|BRIGHT\s*HORIZONS|GODDARD\s*SCHOOL|DAYCARE|CHILDCARE/i.test(descUpper)) { slug = 'daycare'; is_recurring = 1; }
    else if (/DEPT EDUCATION|NELNET|MOHELA|AIDVANTAGE|STUDENT LN/i.test(descUpper)) { slug = 'student_loans'; is_recurring = 1; }
    else if (/AMZN|AMAZON/i.test(descUpper)) { slug = 'amazon'; }
    else if (/COSTCO\s+GAS|KROGER\s+FUEL|SHELL|EXXON|CHEVRON|BP\b|MARATHON|AUTO LOAN|AUTO CREDIT|TOYOTA FINANCIAL/i.test(descUpper)) { slug = 'car_payment'; }
    else if (/COSTCO/i.test(descUpper)) { slug = 'costco'; }
    else if (/ALDI|KROGER|TRADER JOE|WHOLE FOODS|MEIJER|PUBLIX|SAFEWAY|WEGMANS/i.test(descUpper)) { slug = 'kroger'; }
    else if (/POTTERY\s*BARN|DISNEY/i.test(descUpper)) { slug = 'household'; is_one_time = 1; }
    else if (/^CHECK\s*#\s*\d+/i.test(descUpper) && amt >= 5000) { slug = 'household'; is_one_time = 1; }
    else if (/CHEWY|PET SUPPLIES|PETSMART|PETCO|VET/i.test(descUpper)) { slug = 'pets'; }
    else if (/ELECTRIC|NATURAL GAS|CITY WATER|UTILITIES|COMCAST|XFINITY|FIBER INTERNET|AT&T|\bATT\s+PAYMENT|VERIZON|WASTE MANAGEMENT/i.test(descUpper)) { slug = 'utilities'; is_recurring = 1; }
    else if (/STARBUCKS|CHIPOTLE|CHICK-FIL-A|PANERA|PIZZA|COFFEE|CAFE|GRILL|RESTAURANT/i.test(descUpper)) { slug = 'dining'; }
    else if (/NETFLIX|SPOTIFY|APPLE\.COM\/BILL|HULU|YOUTUBE/i.test(descUpper)) { slug = 'subscriptions'; is_recurring = 1; }
    else if (/CVS|WALGREENS|HOSPITAL|DENTAL|MEDICAL|PHARMACY|CLINIC/i.test(descUpper)) { slug = 'healthcare'; }
    const c = getCatBySlug(slug);
    return {
      merchant,
      category_id: c.id,
      category_name: c.name,
      is_recurring,
      is_one_time,
      spread_months: (c.slug === 'insurance' && amt >= 600) ? 6 : 1,
      type: c.is_income ? 'income' : (c.is_transfer ? 'transfer' : typeHint)
    };
  }

  function hydrateTx(t) {
    const c = getCatById(t.category_id);
    const rec = store.receipts.find((r) => Number(r.transaction_id) === Number(t.id)) || null;
    return {
      ...t,
      category_name: c.name,
      category_slug: c.slug,
      category_icon: c.icon,
      category_color: c.color,
      is_fixed: Number(c.is_fixed || 0),
      is_income: Number(c.is_income || 0),
      is_transfer: Number(c.is_transfer || 0),
      flexibility_score: Number(c.flexibility_score || 0.5),
      receipt: rec
    };
  }

  function amortizeLoan(principal, annualRatePct, monthlyPAndI, paymentsCount) {
    let bal = Math.max(0, Number(principal || 0));
    const r = (Number(annualRatePct || 0) / 100) / 12;
    const pmt = Number(monthlyPAndI || 0);
    let totalPrincipalPaid = 0;
    let totalInterestPaid = 0;
    const count = Math.max(0, Math.floor(Number(paymentsCount || 0)));
    for (let i = 0; i < count && bal > 0.01; i++) {
      const interest = bal * r;
      const princ = Math.min(bal, Math.max(0, pmt - interest));
      bal = Math.max(0, bal - princ);
      totalPrincipalPaid += princ;
      totalInterestPaid += interest;
    }
    const nextInterest = bal * r;
    const nextPrincipal = Math.min(bal, Math.max(0, pmt - nextInterest));
    return {
      endingBalance: Number(bal.toFixed(2)),
      totalPrincipalPaid: Number(totalPrincipalPaid.toFixed(2)),
      totalInterestPaid: Number(totalInterestPaid.toFixed(2)),
      nextMonthPrincipal: Number(nextPrincipal.toFixed(2)),
      nextMonthInterest: Number(nextInterest.toFixed(2))
    };
  }

  function countEffectiveMonths(txGroup) {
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
    const uniqueDates = [...new Set(txGroup.map((t) => String(t.tx_date || '').slice(0, 10)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)))].sort();
    let activeDays = 0;
    for (let i = 1; i < uniqueDates.length; i++) {
      const diff = Math.max(0, (new Date(uniqueDates[i] + 'T00:00:00Z') - new Date(uniqueDates[i - 1] + 'T00:00:00Z')) / 86400000);
      activeDays += diff <= 45 ? diff : 28;
    }
    const spanMonths = Math.max(1, Math.round((activeDays + 5) / 30.4375));
    if (stmtCount >= 1 && Math.abs(stmtCount - spanMonths) <= 2) return stmtCount;
    return spanMonths;
  }

  function getEffectiveTxAmount(t, monthKey) {
    if (monthKey === 'all') return Number(t.amount || 0);
    const spread = Math.max(1, Number(t.spread_months || 1));
    const txMonth = String(t.tx_date || '').slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(txMonth) || !/^\d{4}-\d{2}$/.test(monthKey)) return 0;
    if (spread === 1) return txMonth === monthKey ? Number(t.amount || 0) : 0;
    const [ty, tm] = txMonth.split('-').map(Number);
    const [my, mm] = monthKey.split('-').map(Number);
    const diff = (my - ty) * 12 + (mm - tm);
    return (diff >= 0 && diff < spread) ? (Number(t.amount || 0) / spread) : 0;
  }

  function buildNetWorthSummary(allTxs, checkingTxs, monthlyRates) {
    const p1Total401kMo = Number(monthlyRates?.partner1Total401kWithMatchMonthly ?? 0);
    const p1PerCheck401k = Number(monthlyRates?.partner1PerCheck401k ?? Number((p1Total401kMo / 2).toFixed(2)));
    const p1RsuNetMo = Number(monthlyRates?.partner1RsuNetMonthly ?? 0);
    const avgBrokerageMo = Number(monthlyRates?.avgBrokerageMonthly ?? 0);
    const avgHysaMo = Number(monthlyRates?.avgHysaMonthly ?? 0);

    const accounts = store.accounts.map((acc) => {
      const baseBal = Number(acc.baseline_balance || 0);
      const baseDate = String(acc.baseline_date || nowIso().slice(0, 10));
      const postTxs = allTxs.filter((t) => String(t.tx_date || '') > baseDate);
      let autoDelta = 0, currentBalance = baseBal, monthlyVelocity = 0, projected6Mo = baseBal, projected12Mo = baseBal, autoActivityCount = 0;
      let autoStatusText = `Snapshot as of ${baseDate}`;
      let loanDetails = null;

      if (acc.slug === 'primary_checking') {
        const postChk = checkingTxs.filter((t) => String(t.tx_date || '') > baseDate);
        const inc = postChk.filter((t) => t.type === 'income' || t.is_income).reduce((s, t) => s + t.amount, 0);
        const out = postChk.filter((t) => !(t.type === 'income' || t.is_income)).reduce((s, t) => s + t.amount, 0);
        autoDelta = Number((inc - out).toFixed(2));
        currentBalance = Number(Math.max(0, baseBal + autoDelta).toFixed(2));
        projected6Mo = currentBalance;
        projected12Mo = currentBalance;
        autoActivityCount = postChk.length;
        autoStatusText = postChk.length > 0
          ? `Auto-adjusted by ${postChk.length} post-${baseDate} checking tx(s) (${autoDelta >= 0 ? '+' : ''}$${autoDelta.toFixed(2)})`
          : `Snapshot as of ${baseDate} • Auto-updates from newer checking statements`;
      } else if (acc.slug === 'high_yield_savings') {
        const hysaTxs = postTxs.filter((t) => t.category_slug === 'savings_transfer' && !/VANGUARD|CUSTODIAL|FIDELITY|FID BKG|MONEYLINE/i.test(`${t.merchant} ${t.raw_description}`));
        autoDelta = Number(hysaTxs.reduce((s, t) => s + t.amount, 0).toFixed(2));
        currentBalance = Number((baseBal + autoDelta).toFixed(2));
        monthlyVelocity = avgHysaMo;
        projected6Mo = Number((currentBalance + monthlyVelocity * 6).toFixed(2));
        projected12Mo = Number((currentBalance + monthlyVelocity * 12).toFixed(2));
        autoActivityCount = hysaTxs.length;
        autoStatusText = hysaTxs.length > 0 ? `+${hysaTxs.length} transfer(s) after ${baseDate} (+$${autoDelta.toFixed(2)})` : `Snapshot as of ${baseDate} • Auto-adds HYSA transfers (~+$${monthlyVelocity.toFixed(0)}/mo)`;
      } else if (acc.slug === 'kids_college_fund' || acc.auto_rule_type === 'kids_brokerage_transfers') {
        const brokTxs = postTxs.filter((t) => /VANGUARD|CUSTODIAL|FIDELITY|FID BKG|MONEYLINE/i.test(`${t.merchant} ${t.raw_description}`));
        autoDelta = Number(brokTxs.reduce((s, t) => s + t.amount, 0).toFixed(2));
        currentBalance = Number((baseBal + autoDelta).toFixed(2));
        monthlyVelocity = avgBrokerageMo;
        projected6Mo = Number((currentBalance + monthlyVelocity * 6).toFixed(2));
        projected12Mo = Number((currentBalance + monthlyVelocity * 12).toFixed(2));
        autoActivityCount = brokTxs.length;
        autoStatusText = brokTxs.length > 0 ? `+${brokTxs.length} custodial transfer(s) after ${baseDate} (+$${autoDelta.toFixed(2)})` : `Snapshot as of ${baseDate} • Auto-adds monthly custodial transfers (~+$${monthlyVelocity.toFixed(0)}/mo)`;
      } else if (acc.slug === 'brokerage_rsu') {
        const vestMonths = new Set(postTxs.filter((t) => (t.type === 'income' || t.is_income) && (t.member === 'Partner 1' || /ACME TECH/i.test(`${t.merchant} ${t.raw_description}`))).map((t) => String(t.tx_date || '').slice(0, 7)).filter((m) => m > baseDate.slice(0, 7))).size;
        autoDelta = Number((vestMonths * p1RsuNetMo).toFixed(2));
        currentBalance = Number((baseBal + autoDelta).toFixed(2));
        monthlyVelocity = p1RsuNetMo;
        projected6Mo = Number((currentBalance + monthlyVelocity * 6).toFixed(2));
        projected12Mo = Number((currentBalance + monthlyVelocity * 12).toFixed(2));
        autoActivityCount = vestMonths;
        autoStatusText = vestMonths > 0 ? `+${vestMonths} post-${baseDate.slice(0, 7)} RSU vest month(s)` : `Snapshot as of ${baseDate} • Auto-accrues +$${p1RsuNetMo.toFixed(2)}/mo net RSU vests`;
      } else if (acc.slug === 'employer_401k') {
        const checks = postTxs.filter((t) => (t.type === 'income' || t.is_income) && (t.member === 'Partner 1' || /ACME TECH/i.test(`${t.merchant} ${t.raw_description}`)) && t.amount >= 1500);
        autoDelta = Number((checks.length * p1PerCheck401k).toFixed(2));
        currentBalance = Number((baseBal + autoDelta).toFixed(2));
        monthlyVelocity = p1Total401kMo;
        projected6Mo = Number((currentBalance + monthlyVelocity * 6).toFixed(2));
        projected12Mo = Number((currentBalance + monthlyVelocity * 12).toFixed(2));
        autoActivityCount = checks.length;
        autoStatusText = checks.length > 0 ? `+${checks.length} paycheck(s) after ${baseDate}` : `Snapshot as of ${baseDate} • Auto-adds +$${p1Total401kMo.toFixed(2)}/mo (401k + Employer Match)`;
      } else if (acc.slug === 'mortgage_escrow') {
        const pmts = allTxs.filter((t) => !t.is_demo && String(t.tx_date || '') > baseDate && Number(t.amount || 0) >= 1500 && (t.category_slug === 'mortgage' || /MORTGAGE/i.test(`${t.merchant} ${t.raw_description}`)));
        const esc = Number(acc.escrow_monthly || 0);
        autoDelta = Number((pmts.length * esc).toFixed(2));
        currentBalance = Number((baseBal + autoDelta).toFixed(2));
        monthlyVelocity = esc;
        projected6Mo = currentBalance;
        projected12Mo = currentBalance;
        autoActivityCount = pmts.length;
        autoStatusText = `Snapshot as of ${baseDate} • Escrow accrues +$${esc.toFixed(2)}/mo (disbursed semi-annually)`;
      } else if (acc.slug === 'home_mortgage_debt') {
        const pmts = allTxs.filter((t) => !t.is_demo && String(t.tx_date || '') > baseDate && Number(t.amount || 0) >= 1500 && (t.category_slug === 'mortgage' || /MORTGAGE/i.test(`${t.merchant} ${t.raw_description}`)));
        const totalPmt = Number(acc.monthly_payment || 0);
        const escPmt = Number(acc.escrow_monthly || 0);
        const pAndI = Number(Math.max(0, totalPmt - escPmt).toFixed(2));
        const aNow = amortizeLoan(baseBal, acc.interest_rate || 6.0, pAndI, pmts.length);
        const a6 = amortizeLoan(aNow.endingBalance, acc.interest_rate || 6.0, pAndI, 6);
        const a12 = amortizeLoan(aNow.endingBalance, acc.interest_rate || 6.0, pAndI, 12);
        autoDelta = Number((-aNow.totalPrincipalPaid).toFixed(2));
        currentBalance = aNow.endingBalance;
        monthlyVelocity = aNow.nextMonthPrincipal;
        projected6Mo = a6.endingBalance;
        projected12Mo = a12.endingBalance;
        autoActivityCount = pmts.length;
        loanDetails = { interest_rate: Number(acc.interest_rate || 6.0), maturity_date: acc.maturity_date || '', total_monthly_payment: totalPmt, p_and_i_monthly: pAndI, escrow_monthly: escPmt, next_principal: aNow.nextMonthPrincipal, next_interest: aNow.nextMonthInterest };
        autoStatusText = `${Number(acc.interest_rate || 6.0).toFixed(2)}% APR • $${totalPmt.toFixed(2)}/mo ($${aNow.nextMonthPrincipal.toFixed(2)} principal + $${aNow.nextMonthInterest.toFixed(2)} interest + $${escPmt.toFixed(2)} escrow)`;
      } else if (acc.slug === 'auto_loan_debt') {
        const autoPmt = Number(acc.monthly_payment || 0);
        const pmts = autoPmt > 0 ? allTxs.filter((t) => !t.is_demo && (!acc.payment_start_date || String(t.tx_date || '') >= acc.payment_start_date) && Math.abs(Number(t.amount || 0) - autoPmt) <= 50 && (t.category_slug === 'car_payment' || /AUTO LOAN|AUTO CREDIT/i.test(`${t.merchant} ${t.raw_description}`))) : [];
        const aNow = amortizeLoan(baseBal, acc.interest_rate || 5.5, autoPmt, pmts.length);
        const a6 = amortizeLoan(aNow.endingBalance, acc.interest_rate || 5.5, autoPmt, 6);
        const a12 = amortizeLoan(aNow.endingBalance, acc.interest_rate || 5.5, autoPmt, 12);
        autoDelta = Number((-aNow.totalPrincipalPaid).toFixed(2));
        currentBalance = aNow.endingBalance;
        monthlyVelocity = aNow.nextMonthPrincipal;
        projected6Mo = a6.endingBalance;
        projected12Mo = a12.endingBalance;
        autoActivityCount = pmts.length;
        loanDetails = { interest_rate: Number((acc.interest_rate || 5.5).toFixed(2)), payment_start_date: acc.payment_start_date || null, total_monthly_payment: autoPmt, remaining_payments: Math.max(0, Number(acc.total_payments || 60) - pmts.length), next_principal: aNow.nextMonthPrincipal, next_interest: aNow.nextMonthInterest };
        autoStatusText = `${acc.total_payments || 60} × $${autoPmt.toFixed(2)}/mo (~$${aNow.nextMonthPrincipal.toFixed(2)}/mo principal + ~$${aNow.nextMonthInterest.toFixed(2)}/mo interest)`;
      }

      return { ...acc, baseline_balance: Number(baseBal.toFixed(2)), auto_delta: autoDelta, current_balance: currentBalance, monthly_velocity: Number(monthlyVelocity.toFixed(2)), projected_6mo_balance: projected6Mo, projected_12mo_balance: projected12Mo, auto_activity_count: autoActivityCount, auto_status_text: autoStatusText, loan_details: loanDetails };
    });

    const cash = accounts.filter((a) => a.category_group === 'cash');
    const escrow = accounts.filter((a) => a.category_group === 'escrow');
    const investment = accounts.filter((a) => a.category_group === 'investment');
    const retirement = accounts.filter((a) => a.category_group === 'retirement');
    const liability = accounts.filter((a) => a.account_type === 'liability');
    const sum = (list, f = 'current_balance') => Number(list.reduce((s, a) => s + Number(a[f] || 0), 0).toFixed(2));
    const liquidCashTotal = sum(cash);
    const escrowTotal = sum(escrow);
    const investmentsTotal = sum(investment);
    const retirementTotal = sum(retirement);
    const totalAssetsExclEscrow = Number((liquidCashTotal + investmentsTotal + retirementTotal).toFixed(2));
    const totalAssetsInclEscrow = Number((totalAssetsExclEscrow + escrowTotal).toFixed(2));
    const totalLiabilities = sum(liability);
    const netWorthExclEscrow = Number((totalAssetsExclEscrow - totalLiabilities).toFixed(2));
    const netWorthInclEscrow = Number((totalAssetsInclEscrow - totalLiabilities).toFixed(2));
    const projected6MoAssets = sum(accounts.filter((a) => a.account_type === 'asset'), 'projected_6mo_balance');
    const projected6MoLiabilities = sum(liability, 'projected_6mo_balance');
    const projected12MoAssets = sum(accounts.filter((a) => a.account_type === 'asset'), 'projected_12mo_balance');
    const projected12MoLiabilities = sum(liability, 'projected_12mo_balance');
    const monthlyAssetBuild = sum(accounts.filter((a) => a.account_type === 'asset' && a.category_group !== 'escrow'), 'monthly_velocity');
    const monthlyPrincipalPaydown = sum(liability, 'monthly_velocity');
    const monthlyEscrowBuild = sum(escrow, 'monthly_velocity');
    const monthlyNetWorthVelocity = Number((monthlyAssetBuild + monthlyPrincipalPaydown).toFixed(2));

    const latestSnapDate = accounts.map((a) => String(a.baseline_date || '')).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().pop() || nowIso().slice(0, 10);
    return {
      snapshotDate: latestSnapDate,
      accounts,
      groups: { cash, escrow, investment, retirement, liability },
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
        projected6MoNetWorth: Number((projected6MoAssets - projected6MoLiabilities).toFixed(2)),
        projected12MoAssets,
        projected12MoLiabilities,
        projected12MoNetWorth: Number((projected12MoAssets - projected12MoLiabilities).toFixed(2))
      }
    };
  }

  function buildDashboardAnalytics(selectedMonth = null) {
    const allTxs = store.transactions.map(hydrateTx);
    const settingsMap = store.settings || {};
    const isTrueExpense = (t) => !t.is_income && !t.is_transfer && t.type !== 'income' && t.type !== 'transfer';
    const isRegularExpense = (t) => isTrueExpense(t) && !t.is_one_time;
    const isOneTimeExpense = (t) => isTrueExpense(t) && Boolean(t.is_one_time);
    const isCardTx = (t) => /Card|Capital One|Quicksilver|Sapphire|Visa|Mastercard|Amex|Discover|Freedom|Credit/i.test(t.account_name || '') && !/Checking/i.test(t.account_name || '') && t.type !== 'income' && !t.is_income;
    const checkingTxs = allTxs.filter((t) => !isCardTx(t));
    const cardTxs = allTxs.filter(isCardTx);
    const checkingMonths = countEffectiveMonths(checkingTxs);
    const cardMonths = countEffectiveMonths(cardTxs);

    const monthCounts = new Map();
    for (const t of allTxs) {
      const mk = String(t.tx_date || '').slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(mk)) monthCounts.set(mk, (monthCounts.get(mk) || 0) + 1);
    }
    const sortedMonthKeys = [...monthCounts.keys()].sort();
    const now = new Date();
    let endY = now.getFullYear(), endM = now.getMonth() + 1;
    if (sortedMonthKeys.length > 0) {
      [endY, endM] = sortedMonthKeys[sortedMonthKeys.length - 1].split('-').map(Number);
    }
    let span = 6;
    if (sortedMonthKeys.length > 0) {
      const [fy, fm] = sortedMonthKeys[0].split('-').map(Number);
      span = Math.max(6, Math.min(24, (endY - fy) * 12 + (endM - fm) + 1));
    }
    const months = [];
    for (let i = span - 1; i >= 0; i--) {
      const d = new Date(endY, endM - 1 - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      months.push({ key, label: d.toLocaleString('en-US', { month: 'short', year: '2-digit' }), txCount: monthCounts.get(key) || 0 });
    }

    const daycareRateYear1 = Math.max(0, Number(settingsMap.daycare_monthly_rate_year1 ?? 2200));
    const daycareRateYear2 = Math.max(0, Number(settingsMap.daycare_monthly_rate_year2 ?? 2350));

    const monthlyTimeline = months.map((m) => {
      const mTxs = allTxs.filter((t) => String(t.tx_date || '').startsWith(m.key));
      const income = mTxs.filter((t) => t.type === 'income' || t.is_income).reduce((s, t) => s + t.amount, 0);
      const regularExpenses = allTxs.filter(isRegularExpense).reduce((s, t) => s + getEffectiveTxAmount(t, m.key), 0);
      const oneTimeExpenses = allTxs.filter(isOneTimeExpense).reduce((s, t) => s + getEffectiveTxAmount(t, m.key), 0);
      const fixedExpenses = allTxs.filter((t) => isRegularExpense(t) && t.is_fixed).reduce((s, t) => s + getEffectiveTxAmount(t, m.key), 0);
      const variableExpenses = Math.max(0, regularExpenses - fixedExpenses);
      const ccPayoffs = mTxs.filter((t) => t.category_slug === 'cc_payment').reduce((s, t) => s + t.amount, 0);
      const savingsTransfers = mTxs.filter((t) => t.category_slug === 'savings_transfer').reduce((s, t) => s + t.amount, 0);
      return {
        month: m.key, label: m.label, txCount: mTxs.length,
        income: Number(income.toFixed(2)), expenses: Number(regularExpenses.toFixed(2)),
        oneTimeExpenses: Number(oneTimeExpenses.toFixed(2)),
        totalExpensesWithOneTime: Number((regularExpenses + oneTimeExpenses).toFixed(2)),
        fixedExpenses: Number(fixedExpenses.toFixed(2)), variableExpenses: Number(variableExpenses.toFixed(2)),
        ccPayoffs: Number(ccPayoffs.toFixed(2)), savingsTransfers: Number(savingsTransfers.toFixed(2)),
        netSavings: Number((income - regularExpenses).toFixed(2)),
        savingsRate: income > 0 ? Number((((income - regularExpenses) / income) * 100).toFixed(1)) : 0,
        isPartialStub: false
      };
    });

    const hasAnyIncome = monthlyTimeline.some((m) => m.income > 0);
    const nonZeroExpenseTotals = monthlyTimeline.filter((m) => m.expenses > 0).map((m) => m.expenses).sort((a, b) => a - b);
    const medianMonthlyExpense = nonZeroExpenseTotals.length > 0 ? nonZeroExpenseTotals[Math.floor(nonZeroExpenseTotals.length / 2)] : 0;
    const monthsWithData = months.filter((m) => m.txCount > 0);
    for (let i = 0; i < monthlyTimeline.length; i++) {
      const m = monthlyTimeline[i];
      if (m.txCount === 0) continue;
      const isBoundary = (i === 0 || i === monthlyTimeline.length - 1 || m.month === monthsWithData[0]?.key || m.month === monthsWithData[monthsWithData.length - 1]?.key);
      if (hasAnyIncome && m.income === 0 && (m.fixedExpenses < 1000 || m.expenses < Math.max(2500, medianMonthlyExpense * 0.6))) {
        m.isPartialStub = true;
      } else if (isBoundary && medianMonthlyExpense > 2000 && m.expenses < medianMonthlyExpense * 0.35) {
        m.isPartialStub = true;
      }
    }
    for (const m of months) {
      const tl = monthlyTimeline.find((x) => x.month === m.key);
      m.isPartialStub = Boolean(tl?.isPartialStub);
      m.income = tl?.income || 0;
      m.expenses = tl?.expenses || 0;
    }

    const completeMonths = monthlyTimeline.filter((m) => m.txCount > 0 && !m.isPartialStub);
    const latestDataMonthKey = monthsWithData.slice(-1)[0]?.key || months[months.length - 1].key;
    const activeMonth = selectedMonth === 'all'
      ? 'all'
      : (selectedMonth === 'steady'
        ? 'steady'
        : (selectedMonth && months.some((m) => m.key === selectedMonth && m.txCount > 0) ? selectedMonth : 'avg'));
    const steadyStartMonth = settingsMap.steady_state_start_month || '2027-01';
    const steadyDirectTxs = allTxs.filter((t) => String(t.tx_date || '').slice(0, 7) >= steadyStartMonth);
    const steadyFallbackKeys = (completeMonths.length > 0 ? completeMonths : monthlyTimeline.filter((m) => m.txCount > 0)).slice(-3).map((m) => m.month);
    const steadyIsFallback = steadyDirectTxs.length === 0;
    const steadyTxs = steadyIsFallback
      ? allTxs.filter((t) => steadyFallbackKeys.includes(String(t.tx_date || '').slice(0, 7)))
      : steadyDirectTxs;
    const steadyCheckingMonths = Math.max(1, countEffectiveMonths(steadyTxs.filter((t) => !isCardTx(t))));
    const steadyCardMonths = Math.max(1, countEffectiveMonths(steadyTxs.filter(isCardTx)));
    const steadyStateMeta = {
      startMonth: steadyStartMonth,
      txCount: steadyDirectTxs.length,
      windowTxCount: steadyTxs.length,
      isFallback: steadyIsFallback,
      windowLabel: steadyIsFallback
        ? `Last ${steadyFallbackKeys.length || 1} mos (auto-locks to ${steadyStartMonth}+ once uploaded)`
        : `Steady-State (${steadyStartMonth}+ · ${steadyDirectTxs.length} txs)`
    };
    const latestCompleteMonthKey = completeMonths.length > 0 ? completeMonths[completeMonths.length - 1].month : latestDataMonthKey;
    const forecastAnchorMonthKey = latestDataMonthKey > latestCompleteMonthKey ? latestDataMonthKey : latestCompleteMonthKey;

    const buildCatStat = (cat) => {
      const catTxs = allTxs.filter((t) => Number(t.category_id) === Number(cat.id));
      const regTxs = cat.is_transfer ? catTxs : catTxs.filter((t) => !t.is_one_time);
      const otTxs = cat.is_transfer ? [] : catTxs.filter((t) => Boolean(t.is_one_time));
      const activeBillingMonths = Math.max(1, new Set(regTxs.map((t) => String(t.tx_date || '').slice(0, 7)).filter((k) => /^\d{4}-\d{2}$/.test(k))).size);
      let avgSpend = 0;
      let daycareBreakdown = null;
      if (cat.slug === 'daycare' && regTxs.length > 0) {
        const baseTuitionTxs = regTxs.filter((t) => t.amount >= 600);
        const extraDaysTxs = regTxs.filter((t) => t.amount > 0 && t.amount < 600);
        const baseByMonth = {};
        for (const t of baseTuitionTxs) {
          const mk = String(t.tx_date || '').slice(0, 7);
          baseByMonth[mk] = (baseByMonth[mk] || 0) + t.amount;
        }
        const recentFullBase = Object.entries(baseByMonth).filter(([, amt]) => amt >= 2000).sort((a, b) => a[0].localeCompare(b[0])).slice(-3).map(([, amt]) => amt);
        const currentBaseRate = recentFullBase.length > 0
          ? recentFullBase.reduce((a, b) => a + b, 0) / recentFullBase.length
          : baseTuitionTxs.reduce((s, t) => s + t.amount, 0) / activeBillingMonths;
        const extraDaysTotal = extraDaysTxs.reduce((s, t) => s + t.amount, 0);
        const extraDaysMonthlyAvg = extraDaysTotal / activeBillingMonths;
        avgSpend = currentBaseRate;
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
      } else if (cat.is_fixed && regTxs.length > 0) {
        const spreadTxs = regTxs.filter((t) => Number(t.spread_months || 1) > 1);
        const plainTxs = regTxs.filter((t) => Number(t.spread_months || 1) <= 1);
        const plainMos = Math.max(1, new Set(plainTxs.map((t) => String(t.tx_date || '').slice(0, 7)).filter((k) => /^\d{4}-\d{2}$/.test(k))).size);
        avgSpend = spreadTxs.reduce((s, t) => s + (t.amount / Math.max(1, Number(t.spread_months), checkingMonths)), 0)
          + (plainTxs.length > 0 ? plainTxs.reduce((s, t) => s + t.amount, 0) / plainMos : 0);
      } else {
        avgSpend = regTxs.reduce((s, t) => s + (t.amount / Math.max(1, isCardTx(t) ? cardMonths : checkingMonths, Number(t.spread_months || 1))), 0);
      }
      const steadyRegTxs = steadyTxs.filter((t) => Number(t.category_id) === Number(cat.id) && (cat.is_transfer || !t.is_one_time));
      let steadySpend = 0;
      if (cat.slug === 'daycare' && daycareBreakdown) {
        steadySpend = daycareBreakdown.base_monthly_rate;
      } else if (cat.is_fixed && steadyRegTxs.length > 0) {
        const sSpread = steadyRegTxs.filter((t) => Number(t.spread_months || 1) > 1);
        const sPlain = steadyRegTxs.filter((t) => Number(t.spread_months || 1) <= 1);
        const sPlainMos = Math.max(1, new Set(sPlain.map((t) => String(t.tx_date || '').slice(0, 7)).filter((k) => /^\d{4}-\d{2}$/.test(k))).size);
        steadySpend = sSpread.reduce((s, t) => s + (t.amount / Math.max(1, Number(t.spread_months), steadyCheckingMonths)), 0)
          + (sPlain.length > 0 ? sPlain.reduce((s, t) => s + t.amount, 0) / sPlainMos : 0);
      } else {
        steadySpend = steadyRegTxs.reduce((s, t) => s + (t.amount / Math.max(1, isCardTx(t) ? steadyCardMonths : steadyCheckingMonths, Number(t.spread_months || 1))), 0);
      }
      const currentSpend = activeMonth === 'avg'
        ? avgSpend
        : (activeMonth === 'steady' ? steadySpend : regTxs.reduce((s, t) => s + getEffectiveTxAmount(t, activeMonth), 0));
      const oneTimeTotal = otTxs.reduce((s, t) => s + t.amount, 0);
      const vMap = new Map();
      for (const t of regTxs) vMap.set(t.merchant || 'Other', (vMap.get(t.merchant || 'Other') || 0) + t.amount);
      const topMerchants = [...vMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k]) => k);
      const baseBudget = Number(cat.monthly_budget || 0);
      const effBudget = activeMonth === 'all' ? baseBudget * Math.max(1, cat.is_fixed ? activeBillingMonths : Math.max(checkingMonths, cardMonths)) : baseBudget;
      const autoAcc = (store.accounts || []).find((a) => a.slug === 'auto_loan_debt' || a.auto_rule_type === 'auto_loan_amortization');
      const autoBase = Number(autoAcc?.baseline_balance || 0);
      return {
        id: cat.id, name: cat.name, slug: cat.slug, icon: cat.icon, color: cat.color,
        is_fixed: Boolean(cat.is_fixed), is_transfer: Boolean(cat.is_transfer),
        monthly_budget: effBudget, base_monthly_budget: baseBudget,
        current_spend: Number(currentSpend.toFixed(2)), six_month_avg: Number(avgSpend.toFixed(2)),
        one_time_total: Number(oneTimeTotal.toFixed(2)), one_time_count: otTxs.length,
        active_months_count: activeBillingMonths, top_merchants: topMerchants,
        daycare_breakdown: daycareBreakdown,
        auto_loan_schedule: cat.slug === 'car_payment' && autoBase > 0 ? { loan_balance: autoBase, monthly_payment: Number(autoAcc.monthly_payment || 0), total_payments: Number(autoAcc.total_payments || 0), start_date: autoAcc.payment_start_date || null, apr_pct: Number(autoAcc.interest_rate || 0) } : null,
        budget_utilization_pct: effBudget > 0 ? Number(((currentSpend / effBudget) * 100).toFixed(1)) : 0,
        mom_change_pct: 0, slope: 0
      };
    };

    const categoryAnalytics = store.categories.filter((c) => !c.is_income && !c.is_transfer).map(buildCatStat);
    const transferAnalytics = store.categories.filter((c) => Boolean(c.is_transfer)).map(buildCatStat);

    const allOneTimeTxs = allTxs.filter(isOneTimeExpense);
    const oneTimeTotalAmount = allOneTimeTxs.reduce((s, t) => s + t.amount, 0);
    const oneTimeByVendorMap = new Map();
    for (const t of allOneTimeTxs) {
      const k = t.merchant || 'Unknown';
      if (!oneTimeByVendorMap.has(k)) oneTimeByVendorMap.set(k, { merchant: k, category_name: t.category_name, category_icon: t.category_icon, count: 0, total: 0 });
      const e = oneTimeByVendorMap.get(k);
      e.count += 1;
      e.total = Number((e.total + t.amount).toFixed(2));
    }
    const oneTimeSummary = {
      totalAmount: Number(oneTimeTotalAmount.toFixed(2)),
      monthlyAvgEquivalent: Number((oneTimeTotalAmount / Math.max(1, checkingMonths, cardMonths)).toFixed(2)),
      txCount: allOneTimeTxs.length,
      byVendor: [...oneTimeByVendorMap.values()].sort((a, b) => b.total - a.total)
    };

    const totalIncome = allTxs.filter((t) => t.type === 'income' || t.is_income).reduce((s, t) => s + t.amount, 0);
    const avgMonthlyIncome = checkingTxs.length > 0 ? totalIncome / checkingMonths : 0;
    const avgMonthlyExpenses = categoryAnalytics.reduce((s, c) => s + c.six_month_avg, 0);
    const avgFixedExpenses = categoryAnalytics.filter((c) => c.is_fixed).reduce((s, c) => s + c.six_month_avg, 0);
    const avgVariableExpenses = Math.max(0, avgMonthlyExpenses - avgFixedExpenses);
    const totalCcPayoffs = allTxs.filter((t) => t.category_slug === 'cc_payment').reduce((s, t) => s + t.amount, 0);
    const totalSavingsTransfers = allTxs.filter((t) => t.category_slug === 'savings_transfer').reduce((s, t) => s + t.amount, 0);
    const brokerageTotal = allTxs.filter((t) => t.category_slug === 'savings_transfer' && /VANGUARD|CUSTODIAL|FIDELITY|FID BKG|MONEYLINE/i.test(`${t.merchant} ${t.raw_description}`)).reduce((s, t) => s + t.amount, 0);

    const sIncomeTotal = steadyTxs.filter((t) => t.type === 'income' || t.is_income).reduce((s, t) => s + t.amount, 0);
    const sIncome = sIncomeTotal / steadyCheckingMonths;
    const sRegExp = categoryAnalytics.reduce((s, c) => s + (activeMonth === 'steady' ? c.current_spend : 0), 0);
    const sFixedExp = categoryAnalytics.filter((c) => c.is_fixed).reduce((s, c) => s + (activeMonth === 'steady' ? c.current_spend : 0), 0);
    const sVarExp = Math.max(0, sRegExp - sFixedExp);
    const sCcPayoffs = steadyTxs.filter((t) => t.category_slug === 'cc_payment').reduce((s, t) => s + t.amount, 0) / steadyCheckingMonths;
    const sSavingsTransfers = steadyTxs.filter((t) => t.category_slug === 'savings_transfer').reduce((s, t) => s + t.amount, 0) / steadyCheckingMonths;

    const currentSummary = activeMonth === 'steady'
      ? {
          month: 'steady', label: steadyStateMeta.windowLabel,
          txCount: steadyTxs.length, checkingMonths: steadyCheckingMonths, cardMonths: steadyCardMonths, latestCompleteMonthKey,
          income: Number(sIncome.toFixed(2)), expenses: Number(sRegExp.toFixed(2)),
          fixedExpenses: Number(sFixedExp.toFixed(2)), variableExpenses: Number(sVarExp.toFixed(2)),
          ccPayoffs: Number(sCcPayoffs.toFixed(2)), savingsTransfers: Number(sSavingsTransfers.toFixed(2)),
          netSavings: Number((sIncome - sRegExp).toFixed(2)),
          savingsRate: sIncome > 0 ? Number((((sIncome - sRegExp) / sIncome) * 100).toFixed(1)) : 0
        }
      : (activeMonth === 'avg'
      ? {
          month: 'avg', label: `Monthly Average (${checkingMonths} Checking / ${cardMonths} Card Stmts)`,
          txCount: allTxs.length, checkingMonths, cardMonths, latestCompleteMonthKey,
          income: Number(avgMonthlyIncome.toFixed(2)), expenses: Number(avgMonthlyExpenses.toFixed(2)),
          fixedExpenses: Number(avgFixedExpenses.toFixed(2)), variableExpenses: Number(avgVariableExpenses.toFixed(2)),
          ccPayoffs: Number((totalCcPayoffs / checkingMonths).toFixed(2)),
          savingsTransfers: Number((totalSavingsTransfers / checkingMonths).toFixed(2)),
          netSavings: Number((avgMonthlyIncome - avgMonthlyExpenses).toFixed(2)),
          savingsRate: avgMonthlyIncome > 0 ? Number((((avgMonthlyIncome - avgMonthlyExpenses) / avgMonthlyIncome) * 100).toFixed(1)) : 0
        }
      : (activeMonth === 'all'
        ? (() => {
            const allExp = allTxs.filter(isRegularExpense).reduce((s, t) => s + t.amount, 0);
            const allFix = allTxs.filter((t) => isRegularExpense(t) && t.is_fixed).reduce((s, t) => s + t.amount, 0);
            const allVar = Math.max(0, allExp - allFix);
            return {
              month: 'all', label: 'All Uploaded Statements (Cumulative)', txCount: allTxs.length, checkingMonths, cardMonths, latestCompleteMonthKey,
              income: Number(totalIncome.toFixed(2)), expenses: Number(allExp.toFixed(2)),
              fixedExpenses: Number(allFix.toFixed(2)), variableExpenses: Number(allVar.toFixed(2)),
              ccPayoffs: Number(totalCcPayoffs.toFixed(2)), savingsTransfers: Number(totalSavingsTransfers.toFixed(2)),
              netSavings: Number((totalIncome - allExp).toFixed(2)),
              savingsRate: totalIncome > 0 ? Number((((totalIncome - allExp) / totalIncome) * 100).toFixed(1)) : 0
            };
          })()
        : (monthlyTimeline.find((m) => m.month === activeMonth) || monthlyTimeline[monthlyTimeline.length - 1])));

    const p1401kAnnual = Math.max(0, Number(settingsMap.partner1_401k_annual ?? 0));
    const p1401kMonthly = Number((p1401kAnnual / 12).toFixed(2));
    const p1AfterTaxBiweekly = Math.max(0, Number(settingsMap.partner1_aftertax_401k_biweekly ?? 0));
    const p1AfterTaxMonthly = Number(((p1AfterTaxBiweekly * 26) / 12).toFixed(2));
    const p1EmployerMatchBiweekly = Math.max(0, Number(settingsMap.partner1_employer_match_biweekly ?? 0));
    const p1EmployerMatchMonthly = Number(((p1EmployerMatchBiweekly * 26) / 12).toFixed(2));
    const p1PerCheck401kWithMatch = Number(((p1401kAnnual / 26) + p1AfterTaxBiweekly + p1EmployerMatchBiweekly).toFixed(2));
    const p1Employee401kMonthly = Number((p1401kMonthly + p1AfterTaxMonthly).toFixed(2));
    const p1Total401k = Number((p1Employee401kMonthly + p1EmployerMatchMonthly).toFixed(2));
    const p1BiweeklyNet = Math.max(0, Number(settingsMap.partner1_biweekly_net ?? 0));
    const p1Stipend = Math.max(0, Number(settingsMap.partner1_stipend_monthly ?? 0));
    const p1TwoCheckNetMonthly = Number(((p1BiweeklyNet * 2) + p1Stipend * 0.65).toFixed(2));
    const p126CheckAvgMonthly = Number((((p1BiweeklyNet * 26) + (p1Stipend * 12 * 0.65)) / 12).toFixed(2));
    const p1RsuGrossMonthly = Math.max(0, Number(settingsMap.partner1_rsu_gross_monthly ?? 0));
    const p1RsuNetMonthly = Math.max(0, Number(settingsMap.partner1_rsu_net_monthly ?? 0));
    const p2401kPct = Math.max(0, Number(settingsMap.partner2_401k_pct ?? 0));
    const p2IncTotal = allTxs.filter((t) => (t.type === 'income' || t.is_income) && (t.member === 'Partner 2' || /METRO HEALTH/i.test(`${t.merchant} ${t.raw_description}`))).reduce((s, t) => s + t.amount, 0);
    const p2NetMonthly = p2IncTotal > 0 ? Number((p2IncTotal / Math.max(1, checkingMonths)).toFixed(2)) : 0;
    const optServTxs = allTxs.filter((t) => /BRIGHTCLEAN|HOUSE\s*CLEANING|MAID\s*SERVICE/i.test(`${t.merchant || ''} ${t.raw_description || ''}`));
    const optServMonthlyAvg = optServTxs.length > 0 ? Number((optServTxs.reduce((s, t) => s + t.amount, 0) / Math.max(1, checkingMonths)).toFixed(2)) : 0;
    const p2401kMonthly = Number(((p2NetMonthly / 0.74) * (p2401kPct / 100)).toFixed(2));
    const preTaxRetirementMonthly = Number((p1Employee401kMonthly + p2401kMonthly).toFixed(2));

    const mult = activeMonth === 'all' ? Math.max(1, checkingMonths) : 1;
    const viewPreTax401k = Number((preTaxRetirementMonthly * mult).toFixed(2));
    const viewP1RsuNet = Number((p1RsuNetMonthly * mult).toFixed(2));
    const netCash = Number(currentSummary?.netSavings || 0);
    const postTaxSavedOrSurplus = netCash < 0 ? 0 : Math.max(currentSummary?.savingsTransfers || 0, netCash);
    const totalWealthBuilt = Number((viewPreTax401k + viewP1RsuNet + postTaxSavedOrSurplus).toFixed(2));
    const effInc = (currentSummary?.income || 0) + viewPreTax401k + viewP1RsuNet;

    const avgBrokerageMonthly = Number((brokerageTotal / Math.max(1, checkingMonths)).toFixed(2));
    const avgHysaMonthly = Number((Math.max(0, totalSavingsTransfers - brokerageTotal) / Math.max(1, checkingMonths)).toFixed(2));

    const wealthSummary = {
      partner1401kAnnual: p1401kAnnual, partner1401kMonthly: Number((p1401kMonthly * mult).toFixed(2)),
      partner1AfterTax401kMonthly: Number((p1AfterTaxMonthly * mult).toFixed(2)),
      partner1EmployerMatchMonthly: Number((p1EmployerMatchMonthly * mult).toFixed(2)),
      partner1Employee401kMonthly: Number((p1Employee401kMonthly * mult).toFixed(2)),
      partner1Total401kMonthly: Number((p1Employee401kMonthly * mult).toFixed(2)),
      partner1Total401kWithMatchMonthly: Number((p1Total401k * mult).toFixed(2)),
      partner1TwoCheckNetMonthly: p1TwoCheckNetMonthly, partner126CheckAvgMonthly: p126CheckAvgMonthly,
      partner1RsuGrossMonthly: Number((p1RsuGrossMonthly * mult).toFixed(2)),
      partner1RsuNetMonthly: viewP1RsuNet,
      partner1RsuNetAnnual: Number((p1RsuNetMonthly * 12).toFixed(2)),
      partner2401kPct: p2401kPct, partner2401kMonthly: Number((p2401kMonthly * mult).toFixed(2)),
      partner2NetMonthly: p2NetMonthly, preTaxRetirementTotal: viewPreTax401k,
      brokerageTransfers: activeMonth === 'all' ? Number(brokerageTotal.toFixed(2)) : avgBrokerageMonthly,
      hysaTransfers: activeMonth === 'all' ? Number(Math.max(0, totalSavingsTransfers - brokerageTotal).toFixed(2)) : avgHysaMonthly,
      postTaxTransfersTotal: Number((currentSummary?.savingsTransfers || 0).toFixed(2)),
      totalWealthBuilt,
      trueTotalSavingsRate: effInc > 0 ? Number(((totalWealthBuilt / effInc) * 100).toFixed(1)) : 0
    };

    const unscaledMonthlyRates = {
      partner1Total401kWithMatchMonthly: p1Total401k,
      partner1PerCheck401k: p1PerCheck401kWithMatch,
      partner1RsuNetMonthly: p1RsuNetMonthly,
      avgBrokerageMonthly,
      avgHysaMonthly
    };
    const netWorthSummary = buildNetWorthSummary(allTxs, checkingTxs, unscaledMonthlyRates);

    // 3-Month Forecast + Transition Bridge Simulator
    const futureMonths = [];
    const [ly, lm] = forecastAnchorMonthKey.split('-').map(Number);
    for (let i = 1; i <= 3; i++) {
      const d = new Date(ly, lm - 1 + i, 1);
      futureMonths.push({ key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, label: d.toLocaleString('en-US', { month: 'short', year: '2-digit' }) });
    }
    const deferLoans = settingsMap.defer_student_loans_transition === '1';
    const pauseOptional = settingsMap.pause_optional_services === '1';
    const transitionMode = settingsMap.partner2_transition_mode || 'full_time_no_work';
    const rsuSellPct = Math.max(0, Math.min(100, Number(settingsMap.rsu_sell_pct_transition ?? 50)));
    const pauseAfterTax = settingsMap.pause_aftertax_401k_transition === '1';
    const adjustW4 = settingsMap.adjust_w4_mfj_transition === '1';
    const daycareKidsCount = Number(settingsMap.daycare_kids_count ?? 2) === 1 ? 1 : 2;
    const effectiveDaycareRate = daycareKidsCount === 1
      ? Math.round((daycareRateYear2 * 0.53) / 25) * 25
      : daycareRateYear2;
    const equityStressPct = Math.max(-30, Math.min(20, Number(settingsMap.equity_stress_pct ?? 0)));
    const stressedRsuNetMonthly = Number((p1RsuNetMonthly * (1 + equityStressPct / 100)).toFixed(2));
    const checkingFloorTarget = Math.max(0, Number(settingsMap.checking_floor_target ?? 8000));
    const hysaCapTarget = Math.max(0, Number(settingsMap.hysa_cap_target ?? 25000));
    const p1TwoCheckNet = p1TwoCheckNetMonthly;
    const p126CheckAvg = p126CheckAvgMonthly;
    const studentLoanAvg = categoryAnalytics.find((c) => c.slug === 'student_loans')?.six_month_avg ?? 0;

    const categoryForecasts = categoryAnalytics.map((cat) => {
      const historicalBase = Number((cat.six_month_avg || 0).toFixed(2));
      const projections = futureMonths.map((fm) => {
        const [fy, fmo] = fm.key.split('-').map(Number);
        const isTransitionPhase = fy > 2027 || (fy === 2027 && fmo >= 6);
        const isEarly2027 = fy === 2027 && fmo >= 1 && fmo <= 5;
        let projected = historicalBase;
        let basis_note = cat.is_fixed ? `Fixed Recurring Bill (${cat.active_months_count} active mos)` : `Multi-Stmt Historical Avg (${cat.active_months_count} mos)`;
        if (cat.slug === 'daycare') {
          if (isTransitionPhase && effectiveDaycareRate > 0) { projected = effectiveDaycareRate; basis_note = `Scheduled Transition Daycare (${daycareKidsCount} ${daycareKidsCount === 1 ? 'child' : 'children'} · $${effectiveDaycareRate}/mo)`; }
          else if (isEarly2027 && daycareRateYear1 > 0) { projected = daycareRateYear1; basis_note = `Scheduled Year-1 Tuition Rate ($${daycareRateYear1}/mo)`; }
        } else if (cat.slug === 'student_loans' && deferLoans && isTransitionPhase) {
          projected = 0;
          basis_note = 'Deferred in Transition Scenario ($0/mo)';
        } else if (cat.slug === 'household' && pauseOptional && isTransitionPhase) {
          projected = Math.max(0, historicalBase - optServMonthlyAvg);
          basis_note = `Historical Avg minus paused optional services (-$${optServMonthlyAvg.toFixed(0)}/mo)`;
        }
        return { month: fm.key, label: fm.label, projected: Number(projected.toFixed(2)), basis_note };
      });
      return {
        category_id: cat.id, name: cat.name, slug: cat.slug, icon: cat.icon, color: cat.color, is_fixed: cat.is_fixed,
        daycare_year1_rate: cat.slug === 'daycare' ? daycareRateYear1 : null,
        daycare_year2_rate: cat.slug === 'daycare' ? daycareRateYear2 : null,
        historical_avg: historicalBase, monthly_budget: cat.base_monthly_budget, active_months_count: cat.active_months_count,
        top_merchants: cat.top_merchants, next_month_forecast: projections[0]?.projected || historicalBase, projections
      };
    });

    const p2Contrib = transitionMode === 'full_time_no_work'
      ? 0
      : (transitionMode === 'prn_25'
        ? p2NetMonthly * 0.25
        : (transitionMode === 'part_time' ? p2NetMonthly * 0.5 : p2NetMonthly));
    const leversBoost = (pauseAfterTax ? p1AfterTaxMonthly : 0) + (adjustW4 ? 320 : 0);
    const transitionBeforeRsu = Number((p1TwoCheckNet + p2Contrib + leversBoost).toFixed(2));
    const rsuCash = Number((stressedRsuNetMonthly * (rsuSellPct / 100)).toFixed(2));
    const rsuRetained = Number(Math.max(0, stressedRsuNetMonthly - rsuCash).toFixed(2));
    const scenarioAvgIncome = Number((transitionBeforeRsu + rsuCash).toFixed(2));

    const timelineForecast = futureMonths.map((fm, idx) => {
      const [fy, fmo] = fm.key.split('-').map(Number);
      const isTransitionPhase = fy > 2027 || (fy === 2027 && fmo >= 6);
      const exp = categoryForecasts.reduce((s, cf) => s + cf.projections[idx].projected, 0);
      const inc = isTransitionPhase ? scenarioAvgIncome : Math.max(avgMonthlyIncome, p1TwoCheckNet + p2NetMonthly);
      return {
        key: fm.key, month: fm.key, label: fm.label,
        projectedIncome: Number(inc.toFixed(2)), projectedExpenses: Number(exp.toFixed(2)),
        optimisticExpenses: Number((exp * 0.94).toFixed(2)), highSpendExpenses: Number((exp * 1.06).toFixed(2)),
        projectedSavings: Number((inc - exp).toFixed(2))
      };
    });

    const daycareBase = categoryAnalytics.find((c) => c.slug === 'daycare')?.six_month_avg ?? 0;
    const daycareDelta = effectiveDaycareRate > 0 ? (effectiveDaycareRate - daycareBase) : 0;
    const baselineExp = Math.max(0, avgMonthlyExpenses + daycareDelta);
    const transitionExp = Math.max(0, baselineExp - (deferLoans ? studentLoanAvg : 0) - (pauseOptional ? optServMonthlyAvg : 0));
    const gapBeforeRsu = Number((transitionBeforeRsu - transitionExp).toFixed(2));
    const rsuPctBreakeven = gapBeforeRsu < 0
      ? (stressedRsuNetMonthly > 0 ? Math.ceil((Math.abs(gapBeforeRsu) / stressedRsuNetMonthly) * 100) : null)
      : 0;
    const cashflowDeficitBeforeRsu = Number(Math.abs(Math.min(0, gapBeforeRsu)).toFixed(2));

    const transitionScenario = {
      deferStudentLoans: deferLoans, pauseOptionalServices: pauseOptional, partner2TransitionMode: transitionMode,
      rsuSellPct, pauseAfterTax401k: pauseAfterTax, adjustW4Mfj: adjustW4,
      daycareKidsCount, equityStressPct, stressedRsuNetMonthly,
      effectiveDaycareRate: Number(effectiveDaycareRate.toFixed(2)),
      daycareCurrentBase: Number(daycareBase.toFixed(2)), daycareRateYear1, daycareRateYear2,
      daycareMonthlyIncrease: Number(daycareDelta.toFixed(2)),
      partner1RsuGrossMonthly: p1RsuGrossMonthly, partner1RsuNetMonthly: p1RsuNetMonthly,
      rsuMonthlyCashUsed: rsuCash, rsuMonthlyRetainedSavings: rsuRetained,
      rsuPctNeededForBreakeven: rsuPctBreakeven, cashflowDeficitBeforeRsu,
      transitionGapBeforeRsu: gapBeforeRsu,
      studentLoanMonthlyRelief: Number(studentLoanAvg.toFixed(2)), optionalServicesMonthlyRelief: optServMonthlyAvg,
      afterTax401kMonthlyBoost: p1AfterTaxMonthly, w4MonthlyBoost: 320,
      transitionProjectedIncomeBeforeRsu: transitionBeforeRsu,
      transitionProjectedIncome26CheckAvg: Number((p126CheckAvg + p2Contrib + rsuCash + leversBoost).toFixed(2)),
      transitionProjectedIncome: scenarioAvgIncome,
      transitionProjectedExpenses: Number(transitionExp.toFixed(2)),
      transitionProjectedNetCashflow: Number((scenarioAvgIncome - transitionExp).toFixed(2))
    };

    const nwAccounts = netWorthSummary?.accounts || [];
    const chkAcc = nwAccounts.find((a) => a.slug === 'primary_checking') || nwAccounts.find((a) => /checking/i.test(a.name || ''));
    const hysaAcc = nwAccounts.find((a) => a.slug === 'high_yield_savings') || nwAccounts.find((a) => /savings|hysa/i.test(a.name || ''));
    const checkingBalance = Number(chkAcc?.current_balance ?? chkAcc?.baseline_balance ?? 0);
    const hysaBalance = Number(hysaAcc?.current_balance ?? hysaAcc?.baseline_balance ?? 0);
    const vestedStockBalance = Number(
      nwAccounts
        .filter((a) => a.category_group === 'investment' && a.slug !== 'kids_college_fund' && a.auto_rule_type !== 'kids_brokerage_transfers' && !/kids|child|529|custodial/i.test(`${a.name || ''} ${a.owner || ''}`))
        .reduce((s, a) => s + Number(a.current_balance || 0), 0)
        .toFixed(2)
    );
    const overflowToStocks = Number(Math.max(0, stressedRsuNetMonthly - cashflowDeficitBeforeRsu + Math.max(0, gapBeforeRsu)).toFixed(2));
    const shortfallAfterFullRsu = Number(Math.max(0, cashflowDeficitBeforeRsu - stressedRsuNetMonthly).toFixed(2));
    const cashWaterfall = {
      checkingBalance: Number(checkingBalance.toFixed(2)),
      checkingFloor: checkingFloorTarget,
      checkingDelta: Number((checkingBalance - checkingFloorTarget).toFixed(2)),
      hysaBalance: Number(hysaBalance.toFixed(2)),
      hysaCap: hysaCapTarget,
      hysaDelta: Number((hysaBalance - hysaCapTarget).toFixed(2)),
      hysaFundedPct: hysaCapTarget > 0 ? Math.min(100, Math.round((hysaBalance / hysaCapTarget) * 100)) : 100,
      vestedStockBalance: Number(vestedStockBalance.toFixed(2)),
      stressedRsuNetMonthly,
      rsuTrueUpNeededMonthly: cashflowDeficitBeforeRsu,
      rsuTrueUpPct: Number(rsuPctBreakeven || 0),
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

    const memberSplit = { Joint: 0, 'Partner 1': 0, 'Partner 2': 0 };
    const splitPool = activeMonth === 'steady' ? steadyTxs.filter(isRegularExpense) : allTxs.filter(isRegularExpense);
    for (const tx of splitPool) {
      const eff = activeMonth === 'avg'
        ? tx.amount / Math.max(1, isCardTx(tx) ? cardMonths : checkingMonths)
        : (activeMonth === 'steady'
          ? tx.amount / Math.max(1, isCardTx(tx) ? steadyCardMonths : steadyCheckingMonths)
          : getEffectiveTxAmount(tx, activeMonth));
      const mKey = memberSplit[tx.member] !== undefined ? tx.member : 'Joint';
      memberSplit[mKey] = Number(((memberSplit[mKey] || 0) + eff).toFixed(2));
    }

    const chartTimeline = completeMonths.length >= 2 ? completeMonths : monthlyTimeline.filter((m) => m.txCount > 0);
    return {
      activeMonth, latestCompleteMonthKey, checkingMonths, cardMonths, totalTransactions: allTxs.length,
      months, steadyStateMeta, currentSummary, oneTimeSummary, wealthSummary, netWorthSummary,
      cashWaterfall, topDownAllocation,
      monthlyTimeline: chartTimeline.length ? chartTimeline : monthlyTimeline,
      rawMonthlyTimeline: monthlyTimeline,
      categoryAnalytics, transferAnalytics, memberSplit,
      forecast: { futureMonths, timelineForecast, categoryForecasts, transitionScenario },
      topRecommendations: store.recommendations.filter((r) => r.status === 'pending').slice(0, 4),
      settings: {
        ...store.settings,
        gemini_api_key: store.settings.gemini_api_key ? '••••••••' + String(store.settings.gemini_api_key).slice(-4) : '',
        has_gemini_key: Boolean(store.settings.gemini_api_key && String(store.settings.gemini_api_key).length > 10)
      }
    };
  }

  function buildVendorDirectory() {
    const vMap = new Map();
    for (const rawTx of store.transactions) {
      const tx = hydrateTx(rawTx);
      const canon = canonicalizeVendorName(tx.merchant, tx.raw_description);
      const key = canon.toUpperCase();
      if (!vMap.has(key)) {
        vMap.set(key, {
          vendor_key: key, merchant: canon, pattern: key.slice(0, 24), rule_pattern: key.slice(0, 24),
          category_id: tx.category_id, category_name: tx.category_name, category_slug: tx.category_slug,
          category_icon: tx.category_icon, type: tx.type,
          is_recurring: Boolean(tx.is_recurring), is_one_time: Boolean(tx.is_one_time),
          tx_count: 0, total_spend: 0, last_tx_date: tx.tx_date, months_active: new Set(), sample_raw: tx.raw_description || canon
        });
      }
      const v = vMap.get(key);
      v.tx_count += 1;
      v.total_spend += Number(tx.amount || 0);
      if (tx.tx_date > v.last_tx_date) v.last_tx_date = tx.tx_date;
      if (tx.tx_date && tx.tx_date.length >= 7) v.months_active.add(tx.tx_date.slice(0, 7));
      if (tx.is_one_time) v.is_one_time = true;
      if (tx.is_recurring) v.is_recurring = true;
    }
    return [...vMap.values()].map((v) => {
      const activeMos = Math.max(1, v.months_active.size);
      const totalAmt = Number(v.total_spend.toFixed(2));
      return { ...v, months_active_count: activeMos, months_active: undefined, total_spend: totalAmt, total_amount: totalAmt, monthly_avg: Number((totalAmt / activeMos).toFixed(2)), last_date: v.last_tx_date };
    }).sort((a, b) => b.total_spend - a.total_spend);
  }

  function normalizeStatementDate(raw) {
    const s = String(raw || '').trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    const m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
    if (!m) return null;
    const mo = Number(m[1]);
    const dy = Number(m[2]);
    let yr = Number(m[3]);
    if (yr < 100) yr += 2000;
    if (mo < 1 || mo > 12 || dy < 1 || dy > 31) return null;
    return `${yr}-${String(mo).padStart(2, '0')}-${String(dy).padStart(2, '0')}`;
  }

  function parseCsvLineSimple(line) {
    const out = [];
    let cur = '';
    let inQ = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQ && line[i + 1] === '"') { cur += '"'; i++; }
        else inQ = !inQ;
      } else if (ch === ',' && !inQ) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  }

  function isCreditCardPayoffDesc(desc) {
    return /PAYMENT\s*[-,]?\s*THANK YOU|THANK YOU FOR YOUR PAYMENT|AUTOMATIC PAYMENT|AUTOPAY\s*(PAYMENT|PYMT)|ONLINE PAYMENT\s*[-,]?\s*THANK YOU/i.test(String(desc || ''));
  }

  function parseCsvOrTextLines(rawText, filename = '') {
    const text = String(rawText || '').trim();
    if (!text) return [];
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length === 0) return [];

    // 1. Structured CSV path
    const firstCols = parseCsvLineSimple(lines[0]);
    const secondCols = lines.length > 1 ? parseCsvLineSimple(lines[1]) : [];
    const looksLikeCSV = firstCols.length >= 3 && secondCols.length >= 3 && !/\bthrough\b/i.test(lines[0]) && !text.includes('TRANSACTION DETAIL') && !text.includes('Billing Cycle');
    if (looksLikeCSV) {
      const headerCols = firstCols.map((c) => c.toLowerCase().replace(/[^a-z0-9]/g, ''));
      let dateIdx = headerCols.findIndex((c) => c.includes('date') || c.includes('posted'));
      let descIdx = headerCols.findIndex((c) => c.includes('desc') || c.includes('merchant') || c.includes('payee') || c.includes('memo') || c.includes('name'));
      let amountIdx = headerCols.findIndex((c) => c === 'amount' || c.includes('amount'));
      let debitIdx = headerCols.findIndex((c) => c.includes('debit') || c.includes('withdrawal') || c.includes('charge'));
      let creditIdx = headerCols.findIndex((c) => c.includes('credit') || c.includes('deposit') || c.includes('payment'));
      let typeIdx = headerCols.findIndex((c) => c === 'type' || c.includes('transactiontype'));
      let startRow = 1;
      if (dateIdx === -1 && normalizeStatementDate(firstCols[0])) {
        startRow = 0; dateIdx = 0; descIdx = 1; amountIdx = 2;
      } else {
        if (dateIdx === -1) dateIdx = 0;
        if (descIdx === -1) descIdx = 1;
        if (amountIdx === -1 && debitIdx === -1) amountIdx = 2;
      }
      const csvRows = [];
      for (let i = startRow; i < lines.length; i++) {
        const cols = parseCsvLineSimple(lines[i]);
        if (cols.length < 2) continue;
        const txDate = normalizeStatementDate(cols[dateIdx]);
        if (!txDate) continue;
        const rawDesc = (cols[descIdx] || '').replace(/^["']|["']$/g, '').trim();
        if (!rawDesc || isCreditCardPayoffDesc(rawDesc)) continue;
        let rawAmt = 0;
        let typeHint = 'expense';
        if (debitIdx !== -1 && creditIdx !== -1) {
          const dVal = parseFloat((cols[debitIdx] || '').replace(/[$,\s]/g, ''));
          const cVal = parseFloat((cols[creditIdx] || '').replace(/[$,\s]/g, ''));
          if (!Number.isNaN(dVal) && Math.abs(dVal) > 0) { rawAmt = Math.abs(dVal); typeHint = 'expense'; }
          else if (!Number.isNaN(cVal) && Math.abs(cVal) > 0) { rawAmt = Math.abs(cVal); typeHint = 'income'; }
        } else if (amountIdx !== -1 && cols[amountIdx] !== undefined) {
          let amtStr = cols[amountIdx].replace(/[$,\s]/g, '');
          if (/^\(.*\)$/.test(amtStr)) amtStr = '-' + amtStr.replace(/[()]/g, '');
          const val = parseFloat(amtStr);
          if (Number.isNaN(val) || val === 0) continue;
          rawAmt = Math.abs(val);
          if (typeIdx !== -1 && cols[typeIdx]) {
            const tv = cols[typeIdx].toLowerCase();
            if (tv.includes('credit') || tv.includes('deposit') || tv.includes('income')) typeHint = 'income';
          } else if (val > 0 && /PAYROLL|DEPOSIT|ACME TECH|METRO HEALTH/i.test(rawDesc)) {
            typeHint = 'income';
          }
        }
        if (rawAmt <= 0) continue;
        const cat = categorizeTx(rawDesc, rawAmt, typeHint);
        csvRows.push({ tx_date: txDate, raw_description: rawDesc, amount: Number(rawAmt.toFixed(2)), member: 'Joint', ...cat });
      }
      if (csvRows.length > 0) return csvRows;
    }

    // 2. Bank & Credit Card PDF / Raw Text Statement path (Chase Checking, Capital One, Chase Card)
    const parsed = [];
    const headerSlice = text.slice(0, 3500);
    const isCreditCardStmt = /CAPITAL ONE|QUICKSILVER|VENTURE|SAVOR|CHASE CARD|SAPPHIRE|FREEDOM UNLIMITED/i.test(`${filename}\n${headerSlice}`) && !/CHECKING SUMMARY/i.test(headerSlice);
    let statementYear = new Date().getFullYear();
    let statementEndMonth = null;
    const fnMatch = String(filename || '').match(/(202\d)(\d{2})\d{2}/) || String(filename || '').match(/(?:^|\D)(0?[1-9]|1[0-2])(202\d)(?:\D|$)/);
    const rangeMatch = text.match(/(?:through|thru|-|–|to)\s*([A-Za-z]+)\s+\d{1,2},?\s*(202\d)/i);
    const yearMatch = headerSlice.match(/\b(202\d)\b/);
    const monthNames = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
    if (rangeMatch) {
      statementYear = Number(rangeMatch[2]);
      const mKey = rangeMatch[1].slice(0, 3).toLowerCase();
      if (monthNames[mKey]) statementEndMonth = monthNames[mKey];
    } else if (fnMatch) {
      if (fnMatch[1].length === 4) { statementYear = Number(fnMatch[1]); statementEndMonth = Number(fnMatch[2]); }
      else { statementEndMonth = Number(fnMatch[1]); statementYear = Number(fnMatch[2]); }
    } else if (yearMatch) {
      statementYear = Number(yearMatch[1]);
    }

    let runningBalance = null;
    const begBalMatch = text.match(/Beginning Balance\s+\$?([\d,]+\.\d{2})/i);
    if (begBalMatch) runningBalance = parseFloat(begBalMatch[1].replace(/,/g, ''));

    const normalizedLines = lines.map((l) => {
      if (/\bthrough\b|\bBilling Cycle\b/i.test(l)) return l;
      const mNameMatch = l.match(/^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{1,2})(?:\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2})?\s+(.+)$/i);
      if (mNameMatch) {
        const mm = String(monthNames[mNameMatch[1].toLowerCase()]).padStart(2, '0');
        const dd = String(mNameMatch[2]).padStart(2, '0');
        return `${mm}/${dd} ${mNameMatch[3]}`;
      }
      return l;
    });

    const mergedLines = [];
    for (let i = 0; i < normalizedLines.length; i++) {
      const l = normalizedLines[i];
      if (/\bthrough\b|\bBilling Cycle\b/i.test(l)) continue;
      const startsWithDate = /^(\d{4}-\d{2}-\d{2}|\d{1,2}[\/\-]\d{1,2}(?:[\/\-]\d{2,4})?)\s+/.test(l);
      const endsWithMoney = /(-?\$?\d[\d,]*\.\d{2})\s*$/.test(l);
      if (startsWithDate && !endsWithMoney && i + 1 < normalizedLines.length) {
        let combined = l;
        while (i + 1 < normalizedLines.length && !/^(\d{4}-\d{2}-\d{2}|\d{1,2}[\/\-]\d{1,2})\s+/.test(normalizedLines[i + 1])) {
          i++;
          combined += ' ' + normalizedLines[i];
          if (/(-?\$?\d[\d,]*\.\d{2})\s*$/.test(normalizedLines[i])) break;
        }
        mergedLines.push(combined);
      } else {
        mergedLines.push(l);
      }
    }

    for (const rawLine of mergedLines) {
      const line = rawLine.replace(/[-–`]\s*\$?(\d[\d,]*\.\d{2})/g, '-$1');
      const twoNumMatch = line.match(/^(\d{4}-\d{2}-\d{2}|\d{1,2}[\/\-]\d{1,2}(?:[\/\-]\d{2,4})?)\s+(.+?)\s+(-?\$?\d[\d,]*\.\d{2})\s+(-?\$?\d[\d,]*\.\d{2})$/);
      const oneNumMatch = !twoNumMatch && line.match(/^(\d{4}-\d{2}-\d{2}|\d{1,2}[\/\-]\d{1,2}(?:[\/\-]\d{2,4})?)\s+(.+?)\s+(-?\$?\d[\d,]*\.\d{2})$/);
      const m = twoNumMatch || oneNumMatch;
      if (!m) continue;
      let dateToken = m[1];
      if (/^\d{1,2}[\/\-]\d{1,2}$/.test(dateToken)) {
        const txMonth = Number(dateToken.split(/[\/\-]/)[0]);
        const inferredYear = (statementEndMonth !== null && txMonth > statementEndMonth) ? (statementYear - 1) : statementYear;
        dateToken = `${dateToken}/${inferredYear}`;
      }
      const txDate = normalizeStatementDate(dateToken);
      if (!txDate) continue;
      const rawDesc = m[2].replace(/^\d{1,2}[\/\-]\d{1,2}\s+/, '').replace(/\s+/g, ' ').trim();
      if (!rawDesc || isCreditCardPayoffDesc(rawDesc) || /^(Total Transactions|Total Fees|Total Interest|Total Checks|Previous Balance|New Balance|Minimum Payment|Beginning Balance|Ending Balance)/i.test(rawDesc)) {
        continue;
      }
      let signedVal = 0;
      if (twoNumMatch) {
        signedVal = parseFloat(twoNumMatch[3].replace(/[$,]/g, ''));
        const newBal = parseFloat(twoNumMatch[4].replace(/[$,]/g, ''));
        if (!Number.isNaN(newBal)) runningBalance = newBal;
      } else if (oneNumMatch) {
        const parsedNum = parseFloat(oneNumMatch[3].replace(/[$,]/g, ''));
        if (runningBalance !== null && parsedNum > 5000 && Math.abs(parsedNum - runningBalance) < 15000 && /PAYROLL|DEPOSIT/i.test(rawDesc)) {
          signedVal = Number((parsedNum - runningBalance).toFixed(2));
          runningBalance = parsedNum;
        } else {
          signedVal = parsedNum;
        }
      }
      if (Number.isNaN(signedVal) || signedVal === 0) continue;
      if (isCreditCardStmt && signedVal < 0) continue;
      const amt = Math.abs(signedVal);
      const typeHint = signedVal > 0 && (twoNumMatch || /PAYROLL|DEPOSIT|DIRECT DEP/i.test(rawDesc)) ? 'income' : 'expense';
      const cat = categorizeTx(rawDesc, amt, typeHint);
      let memberHint = 'Joint';
      if (/ACME TECH/i.test(rawDesc)) memberHint = 'Partner 1';
      else if (/METRO HEALTH/i.test(rawDesc)) memberHint = 'Partner 2';
      parsed.push({ tx_date: txDate, raw_description: rawDesc, amount: Number(amt.toFixed(2)), member: memberHint, ...cat });
    }

    const hasEarlyMonths = parsed.some((r) => /^\d{4}-(01|02)-/.test(r.tx_date));
    const todayIso = new Date().toISOString().slice(0, 10);
    for (const r of parsed) {
      const m = r.tx_date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (!m) continue;
      const yr = Number(m[1]);
      const mo = Number(m[2]);
      if ((hasEarlyMonths && (mo === 11 || mo === 12) && yr === statementYear) || r.tx_date > todayIso) {
        r.tx_date = `${yr - 1}-${m[2]}-${m[3]}`;
      }
    }
    return parsed;
  }

  function hydrateRule(r) {
    const c = getCatById(r.category_id);
    return { ...r, category_name: c?.name || r.category_name || 'Household & Misc' };
  }

  function computeLocalTxHash(date, desc, amt, occIndex = 0) {
    const base = `${String(date || '').trim()}|${String(desc || '').trim().toLowerCase().replace(/\s+/g, ' ')}|${Number(amt || 0).toFixed(2)}`;
    const str = occIndex > 0 ? `${base}#${occIndex}` : base;
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return `fb_${(h >>> 0).toString(16).padStart(8, '0')}_${str.length}`;
  }

  function detectLocalStatementAccount(text = '', filename = '') {
    const hay = `${filename} ${text.slice(0, 1800)}`.toUpperCase();
    if (/TOTAL CHECKING|CHECKING SUMMARY|PRIMARY CHECKING/i.test(hay)) return 'Primary Checking';
    if (/SAPPHIRE|FREEDOM UNLIMITED|AMAZON PRIME VISA|CHASE.*CARD/i.test(hay)) return 'Secondary Credit Card';
    if (/QUICKSILVER|VENTURE|SAVOR|CAPITAL ONE.*CARD|CREDIT CARD/i.test(hay)) return 'Household Credit Card';
    if (/COSTCO.*VISA|CITI/i.test(hay)) return 'Costco Visa';
    return 'Primary Checking';
  }

  async function signInWithGoogle() {
    const res = await signInWithPopup(auth, googleProvider);
    const mapped = buildUserFromFirebaseAuth(res.user);
    if (!mapped) {
      await signOut(auth);
      throw new Error('Your Google account email must be verified to sign in.');
    }
    store.user = mapped;
    try {
      await loadStoreFromFirestore(true);
    } catch (err) {
      await signOut(auth);
      store.user = null;
      resetStoreData();
      throw new Error('Access Denied: Your Google account is not authorized for this household.');
    }
    return store.user;
  }

  async function handleApi(url, options = {}) {
    await authReadyPromise;
    const method = String(options.method || 'GET').toUpperCase();
    const body = options.body ? JSON.parse(options.body) : {};
    const parsed = new URL(url, window.location.origin);
    const pathname = parsed.pathname;
    const sp = parsed.searchParams;

    if (pathname === '/api/auth/status' && method === 'GET') {
      if (store.user) {
        try {
          await loadStoreFromFirestore();
        } catch {
          await signOut(auth).catch(() => {});
          store.user = null;
          resetStoreData();
        }
      }
      return { authenticated: Boolean(store.user), user: store.user, firebaseMode: true };
    }
    if (pathname === '/api/auth/logout' && method === 'POST') {
      await signOut(auth);
      store.user = null;
      resetStoreData();
      return { message: 'Signed out' };
    }
    if ((pathname === '/api/auth/login' || pathname === '/api/auth/google') && method === 'POST') {
      const user = await signInWithGoogle();
      return { user };
    }

    if (!store.user) throw new Error('Please sign in with an authorized Google account.');
    await loadStoreFromFirestore();

    const accountPutMatch = pathname.match(/^\/api\/accounts\/([a-z0-9_-]+)$/i);
    if (accountPutMatch && method === 'PUT') {
      const slug = accountPutMatch[1];
      const bal = Number(body.baseline_balance);
      if (!Number.isFinite(bal) || bal < 0) throw new Error('Valid non-negative balance is required.');
      const acc = store.accounts.find((a) => a.slug === slug);
      if (!acc) throw new Error('Account not found.');
      acc.baseline_balance = Number(bal.toFixed(2));
      if (body.baseline_date && /^\d{4}-\d{2}-\d{2}$/.test(String(body.baseline_date))) {
        acc.baseline_date = String(body.baseline_date);
      }
      await saveMetaList('accounts', store.accounts);
      return { account: acc, dashboard: buildDashboardAnalytics(body.month || null), message: 'Account balance updated.' };
    }

    if (pathname === '/api/dashboard' && method === 'GET') {
      const month = sp.get('month') || null;
      return buildDashboardAnalytics(month);
    }

    if (pathname === '/api/categories' && method === 'GET') {
      return { categories: store.categories, rules: store.rules.map(hydrateRule) };
    }
    const catPut = pathname.match(/^\/api\/categories\/(\d+)$/);
    if (catPut && method === 'PUT') {
      const cat = store.categories.find((c) => Number(c.id) === Number(catPut[1]));
      if (cat && body.monthly_budget !== undefined) {
        cat.monthly_budget = Math.max(0, Number(body.monthly_budget || 0));
        await saveMetaList('categories', store.categories);
      }
      return { category: cat };
    }

    if (pathname === '/api/transactions' && method === 'GET') {
      let rows = store.transactions.map(hydrateTx);
      const m = sp.get('month');
      const catId = sp.get('category_id');
      const member = sp.get('member');
      const search = (sp.get('search') || '').trim().toUpperCase();
      if (m && m !== 'all' && m !== 'avg') rows = rows.filter((t) => String(t.tx_date || '').startsWith(m));
      if (catId) rows = rows.filter((t) => Number(t.category_id) === Number(catId));
      if (member) rows = rows.filter((t) => t.member === member);
      if (search) rows = rows.filter((t) => `${t.merchant} ${t.raw_description} ${t.category_name} ${t.notes || ''}`.toUpperCase().includes(search));
      return { transactions: rows };
    }

    if (pathname === '/api/transactions' && method === 'POST') {
      const amt = Math.abs(Number(body.amount || 0));
      if (!Number.isFinite(amt) || amt <= 0) throw new Error('Valid positive amount is required.');
      const rawDesc = String(body.raw_description || body.merchant || 'Manual Entry').trim();
      const cat = body.category_id ? getCatById(body.category_id) : getCatById(categorizeTx(rawDesc, amt).category_id);
      const tx = {
        id: nextId(store.transactions),
        tx_date: body.tx_date || nowIso().slice(0, 10),
        merchant: canonicalizeVendorName(body.merchant || rawDesc, rawDesc),
        raw_description: rawDesc,
        amount: Number(amt.toFixed(2)),
        type: body.type || (cat.is_income ? 'income' : (cat.is_transfer ? 'transfer' : 'expense')),
        category_id: cat.id,
        member: body.member || 'Joint',
        account_name: body.account_name || 'Manual Entry',
        is_recurring: body.is_recurring !== undefined ? (body.is_recurring ? 1 : 0) : (cat.is_fixed ? 1 : 0),
        is_one_time: body.is_one_time ? 1 : 0,
        spread_months: Math.max(1, Number(body.spread_months || ((cat.slug === 'insurance' && amt >= 600) ? 6 : 1))),
        notes: String(body.notes || ''),
        source: 'manual',
        created_at: nowIso()
      };
      store.transactions.unshift(tx);
      if (body.learn_rule) {
        const pat = String(tx.merchant || '').toUpperCase().slice(0, 28);
        if (pat.length >= 3) {
          const ex = store.rules.find((r) => String(r.pattern).toUpperCase() === pat);
          if (ex) { ex.category_id = cat.id; ex.normalized_merchant = tx.merchant; ex.is_recurring = tx.is_recurring; ex.is_one_time = tx.is_one_time; }
          else { store.rules.unshift({ id: nextId(store.rules), pattern: pat, normalized_merchant: tx.merchant, category_id: cat.id, is_recurring: tx.is_recurring, is_one_time: tx.is_one_time, learned_from_user: 1 }); }
          await saveMetaList('rules', store.rules);
        }
      }
      await saveMonthTxs(tx.tx_date.slice(0, 7));
      return { id: tx.id, transaction: hydrateTx(tx), message: 'Transaction recorded' };
    }

    const txMatch = pathname.match(/^\/api\/transactions\/(\d+)$/);
    if (txMatch && method === 'PUT') {
      const tx = store.transactions.find((t) => Number(t.id) === Number(txMatch[1]));
      if (!tx) throw new Error('Transaction not found');
      const prevCatId = Number(tx.category_id);
      const prevOneTime = tx.is_one_time ? 1 : 0;
      const affectedMonths = new Set([String(tx.tx_date || '').slice(0, 7)]);
      let learnedRule = null;
      if (body.merchant !== undefined && String(body.merchant).trim()) tx.merchant = String(body.merchant).trim();
      if (body.member !== undefined) tx.member = String(body.member || 'Joint');
      if (body.notes !== undefined) tx.notes = String(body.notes);
      if (body.amount !== undefined) {
        const amt = Math.abs(Number(body.amount));
        if (Number.isFinite(amt) && amt > 0) tx.amount = Number(amt.toFixed(2));
      }
      if (body.is_recurring !== undefined) tx.is_recurring = body.is_recurring ? 1 : 0;
      if (body.is_one_time !== undefined) tx.is_one_time = Number(body.is_one_time) ? 1 : 0;
      if (body.spread_months !== undefined) tx.spread_months = Math.max(1, Number(body.spread_months || 1));
      if (body.category_id !== undefined) {
        const c = getCatById(body.category_id);
        tx.category_id = c.id;
        tx.type = c.is_income ? 'income' : (c.is_transfer ? 'transfer' : 'expense');
      }
      const catOrCadenceChanged = Number(tx.category_id) !== prevCatId || (tx.is_one_time ? 1 : 0) !== prevOneTime;
      if (body.learn_rule !== false && catOrCadenceChanged) {
        const pat = String(tx.merchant || '').toUpperCase().slice(0, 28);
        if (pat.length >= 3) {
          let updatedChanges = 0;
          for (const other of store.transactions) {
            if (String(other.merchant || '').toUpperCase() === String(tx.merchant || '').toUpperCase()) {
              other.category_id = tx.category_id;
              other.type = tx.type;
              other.is_recurring = tx.is_recurring;
              other.is_one_time = tx.is_one_time;
              affectedMonths.add(String(other.tx_date || '').slice(0, 7));
              updatedChanges++;
            }
          }
          const existing = store.rules.find((r) => String(r.pattern).toUpperCase() === pat);
          if (existing) { existing.category_id = tx.category_id; existing.is_recurring = tx.is_recurring; existing.is_one_time = tx.is_one_time; }
          else { store.rules.unshift({ id: nextId(store.rules), pattern: pat, normalized_merchant: tx.merchant, category_id: tx.category_id, is_recurring: tx.is_recurring, is_one_time: tx.is_one_time, learned_from_user: 1 }); }
          await saveMetaList('rules', store.rules);
          learnedRule = { pattern: pat, updatedChanges, retroactively_updated: updatedChanges };
        }
      }
      await saveAllTxMonths(affectedMonths);
      return { transaction: hydrateTx(tx), learnedRule, message: 'Transaction updated' };
    }

    if (txMatch && method === 'DELETE') {
      const delId = Number(txMatch[1]);
      const idx = store.transactions.findIndex((t) => Number(t.id) === delId);
      if (idx >= 0) {
        const mk = String(store.transactions[idx].tx_date || '').slice(0, 7);
        store.transactions.splice(idx, 1);
        const linkedReceipts = store.receipts.filter((r) => Number(r.transaction_id) === delId);
        for (const r of linkedReceipts) {
          r.transaction_id = null;
          r.status = 'pending';
          r.updated_at = nowIso();
          await setDoc(doc(db, 'households', HOUSEHOLD_ID, 'receipts', String(r.id)), r);
        }
        await saveMonthTxs(mk);
      }
      return { message: 'Deleted' };
    }

    if (pathname === '/api/vendors' && method === 'GET') {
      return { vendors: buildVendorDirectory(), categories: store.categories, rules: store.rules.map(hydrateRule) };
    }

    if (pathname === '/api/vendors/assign' && method === 'POST') {
      const c = getCatById(body.category_id);
      const txType = c.is_income ? 'income' : (c.is_transfer ? 'transfer' : 'expense');
      const affected = new Set();
      let cnt = 0;
      for (const t of store.transactions) {
        if (String(t.merchant || '').toUpperCase() === String(body.merchant || '').toUpperCase()) {
          t.category_id = c.id;
          t.type = txType;
          t.is_recurring = body.is_recurring ? 1 : 0;
          t.is_one_time = body.is_one_time ? 1 : 0;
          affected.add(String(t.tx_date || '').slice(0, 7));
          cnt++;
        }
      }
      const pat = String(body.pattern || body.merchant || '').toUpperCase().slice(0, 28).trim();
      if (pat.length >= 3) {
        const ex = store.rules.find((r) => String(r.pattern).toUpperCase() === pat);
        if (ex) { ex.category_id = c.id; ex.normalized_merchant = body.merchant || pat; ex.is_recurring = body.is_recurring ? 1 : 0; ex.is_one_time = body.is_one_time ? 1 : 0; }
        else { store.rules.unshift({ id: nextId(store.rules), pattern: pat, normalized_merchant: body.merchant || pat, category_id: c.id, is_recurring: body.is_recurring ? 1 : 0, is_one_time: body.is_one_time ? 1 : 0, learned_from_user: 1 }); }
      }
      await Promise.all([saveAllTxMonths(affected), saveMetaList('rules', store.rules)]);
      return { updated_transactions: cnt, vendors: buildVendorDirectory(), message: `Updated ${body.merchant} (${cnt} txs)!` };
    }

    if (pathname === '/api/vendors/consolidate-groceries' && method === 'POST') {
      const grocCat = getCatBySlug('kroger');
      const re = body.include_costco !== false ? /ALDI|KROGER|TRADER JOE|WHOLE FOODS|MEIJER|PUBLIX|SAFEWAY|WEGMANS|COSTCO/i : /ALDI|KROGER|TRADER JOE|WHOLE FOODS|MEIJER|PUBLIX|SAFEWAY|WEGMANS/i;
      const affected = new Set();
      let cnt = 0;
      for (const t of store.transactions) {
        if (re.test(t.merchant || '') && !/GAS|FUEL/i.test(t.merchant || '')) {
          t.category_id = grocCat.id;
          t.is_one_time = 0;
          affected.add(String(t.tx_date || '').slice(0, 7));
          cnt++;
        }
      }
      await saveAllTxMonths(affected);
      return { updated_transactions: cnt, vendors: buildVendorDirectory(), message: `Consolidated ${cnt} grocery transactions into Groceries & Supermarkets!` };
    }

    if (pathname === '/api/hygiene/cleanup' && method === 'POST') {
      const insCat = getCatBySlug('insurance');
      const xferCat = getCatBySlug('savings_transfer');
      const insRe = /AMERICAN\s*FAMILY|AMFAM|GEICO|PROGRESSIVE|STATE\s*FARM|ALLSTATE|LIBERTY\s*MUTUAL|USAA/i;
      const xferRe = /WEBXFR\s*P2P|ITEM\s+RETURNED\s+STOP\s+PAYMENT|STOP\s+PAYMENT\s+REVERSAL/i;
      const affected = new Set();
      let insuranceFixed = 0;
      let transfersFixed = 0;
      for (const t of store.transactions) {
        const hay = `${t.merchant || ''} ${t.raw_description || ''}`;
        if (insCat && insRe.test(hay)) {
          if (Number(t.category_id) !== Number(insCat.id) || (Number(t.amount) >= 600 && Number(t.spread_months || 1) === 1)) {
            t.category_id = insCat.id;
            t.type = 'expense';
            t.is_recurring = 1;
            t.is_one_time = 0;
            if (Number(t.amount) >= 600) t.spread_months = 6;
            t.merchant = canonicalizeVendorName(t.merchant, t.raw_description);
            affected.add(String(t.tx_date || '').slice(0, 7));
            insuranceFixed++;
          }
        } else if (xferCat && xferRe.test(hay)) {
          if (Number(t.category_id) !== Number(xferCat.id) || t.type !== 'transfer') {
            t.category_id = xferCat.id;
            t.type = 'transfer';
            t.is_one_time = 0;
            t.merchant = canonicalizeVendorName(t.merchant, t.raw_description);
            affected.add(String(t.tx_date || '').slice(0, 7));
            transfersFixed++;
          }
        }
      }
      const ensureRule = (pattern, normalized_merchant, category_id, is_recurring) => {
        if (!store.rules.some((r) => String(r.pattern || '').toUpperCase() === pattern)) {
          store.rules.push({
            id: nextId(store.rules),
            pattern,
            normalized_merchant,
            category_id,
            is_recurring: is_recurring ? 1 : 0,
            is_one_time: 0,
            learned_from_user: 1
          });
        }
      };
      if (insCat) {
        ensureRule('AMERICAN FAMILY', 'American Family Insurance', insCat.id, true);
        ensureRule('STATE FARM', 'State Farm Insurance', insCat.id, true);
        ensureRule('GEICO', 'GEICO Insurance', insCat.id, true);
      }
      if (xferCat) {
        ensureRule('WEBXFR P2P', 'Internal P2P / Bank Transfer', xferCat.id, false);
        ensureRule('ITEM RETURNED STOP PAYMENT', 'Returned Item / Stop Payment', xferCat.id, false);
      }
      await Promise.all([saveAllTxMonths(affected), saveMetaList('rules', store.rules)]);
      return {
        insurance_fixed: insuranceFixed,
        transfers_fixed: transfersFixed,
        total_updated: insuranceFixed + transfersFixed,
        vendors: buildVendorDirectory(),
        message: `Cleaned up ${insuranceFixed} insurance charge(s) (6-mo spread for bills >= $600) and ${transfersFixed} P2P/reversal transfer(s).`
      };
    }

    if (pathname === '/api/budgets/sync-historicals' && method === 'POST') {
      const d = buildDashboardAnalytics('avg');
      let count = 0;
      for (const ca of d.categoryAnalytics) {
        const cat = store.categories.find((c) => Number(c.id) === Number(ca.id));
        if (cat && ca.six_month_avg > 0) {
          cat.monthly_budget = cat.is_fixed ? Math.max(25, Math.round(ca.six_month_avg / 5) * 5) : Math.max(25, Math.round((ca.six_month_avg * 1.03) / 10) * 10);
          count++;
        }
      }
      await saveMetaList('categories', store.categories);
      return { updated_count: count, message: `Synced ${count} budgets to historical averages!` };
    }

    if (pathname === '/api/budgets/ai-suggest' && method === 'POST') {
      const mode = String(body.mode || 'smart_trim');
      const sixMoIns = Math.max(0, Number(body.six_month_insurance_amount || 0));
      const d = buildDashboardAnalytics('avg');
      const weights = {};
      for (const p of store.preferences) {
        const c = getCatById(p.category_id);
        if (c?.slug) weights[c.slug] = (weights[c.slug] || 1.0) + Number(p.weight_delta || 0);
      }
      const monthlyIncome = Number((d.currentSummary?.income > 0 ? d.currentSummary.income : store.settings.monthly_take_home_income) || 0);
      const suggestions = d.categoryAnalytics.map((c) => {
        const histBase = c.six_month_avg > 0 ? c.six_month_avg : (c.current_spend > 0 ? c.current_spend : c.base_monthly_budget);
        let recBudget = Math.max(25, Math.round(histBase / 5) * 5);
        if (c.slug === 'insurance' && sixMoIns > 0) recBudget = Math.ceil((sixMoIns / 6) / 5) * 5;
        else if (c.is_fixed || mode === 'historical') recBudget = Math.max(25, Math.ceil(histBase / 5) * 5);
        else {
          const w = Math.max(0.5, weights[c.slug] ?? 1.0);
          const trim = mode === 'max_savings' ? Math.min(0.25, (c.flexibility_score || 0.6) * 0.24 * w) : Math.min(0.15, (c.flexibility_score || 0.6) * 0.14 * w);
          recBudget = Math.max(25, Math.round((histBase * (1 - trim)) / 5) * 5);
        }
        return { category_id: c.id, name: c.name, slug: c.slug, current_budget: c.base_monthly_budget, historical_avg: c.six_month_avg, recommended_budget: recBudget };
      });
      if (body.apply) {
        for (const s of suggestions) {
          const cat = store.categories.find((c) => Number(c.id) === Number(s.category_id));
          if (cat) cat.monthly_budget = s.recommended_budget;
        }
        await saveMetaList('categories', store.categories);
      }
      const recTotal = suggestions.reduce((s, x) => s + x.recommended_budget, 0);
      const histTotal = suggestions.reduce((s, x) => s + (x.historical_avg || x.current_budget), 0);
      return {
        mode,
        suggestions,
        summary: {
          monthlyIncome,
          historicalTotalSpend: Number(histTotal.toFixed(2)),
          recommendedTotalBudget: Number(recTotal.toFixed(2)),
          projectedMonthlySavings: Number((monthlyIncome - recTotal).toFixed(2))
        }
      };
    }

    if (pathname === '/api/settings' && method === 'PUT') {
      for (const [k, v] of Object.entries(body)) {
        if (!ALLOWED_SETTINGS_KEYS.has(k)) continue;
        if (v !== undefined && !String(v).startsWith('••••')) store.settings[k] = String(v).trim();
      }
      await saveSettingsDoc();
      return { message: 'Settings saved to Firestore!' };
    }

    if (pathname === '/api/statements' && method === 'GET') {
      const statements = store.statements.map((s) => ({
        ...s,
        active_tx_count: store.transactions.filter((t) => Number(t.statement_id) === Number(s.id)).length
      }));
      return { statements };
    }
    if (pathname === '/api/statements/sample-csv' && method === 'GET') {
      const sample = store.transactions.slice(0, 30).map((t) => `${String(t.tx_date || '').slice(5).replace('-', '/')} ${t.raw_description || t.merchant} ${t.type === 'income' ? '' : '-'}${Number(t.amount || 0).toFixed(2)}`).join('\n');
      return { filename: 'sample_statement.csv', content: sample || '10/01/2026 KROGER #123 -84.25\n10/03/2026 COSTCO WHSE -162.40' };
    }
    if (pathname === '/api/statements/cleanup' && method === 'POST') {
      const before = store.statements.length;
      store.statements = store.statements.filter((s) => store.transactions.some((t) => Number(t.statement_id) === Number(s.id)));
      const removed = before - store.statements.length;
      await saveMetaList('statements', store.statements);
      return { removed_count: removed, message: `Cleaned up ${removed} empty statement log(s).` };
    }
    const buildExistingTxHashSet = () => {
      const set = new Set();
      const descOcc = new Map();
      const merchOcc = new Map();
      for (const t of store.transactions) {
        if (t.tx_hash) set.add(t.tx_hash);
        const dt = String(t.tx_date || '').trim();
        const amt = Math.abs(Number(t.amount || 0));
        const raw = String(t.raw_description || t.merchant || '').trim();
        const dKey = `${dt}|${raw.toLowerCase().replace(/\s+/g, ' ')}|${amt.toFixed(2)}`;
        const dIdx = descOcc.get(dKey) || 0;
        descOcc.set(dKey, dIdx + 1);
        set.add(computeLocalTxHash(dt, raw, amt, dIdx));
        const canon = canonicalizeVendorName(t.merchant, raw);
        const mKey = `${dt}|${canon.toLowerCase()}|${amt.toFixed(2)}`;
        const mIdx = merchOcc.get(mKey) || 0;
        merchOcc.set(mKey, mIdx + 1);
        set.add(computeLocalTxHash(dt, `canon:${canon}`, amt, mIdx));
      }
      return set;
    };

    if (pathname === '/api/statements/preview' && method === 'POST') {
      let text = String(body.content || '');
      if (body.pdf_base64 && text.trim().length < 20 && window.extractPdfTextClientSide) {
        const resPdf = await window.extractPdfTextClientSide(body.pdf_base64, body.filename || 'statement.pdf');
        const extracted = typeof resPdf === 'string' ? resPdf : (resPdf?.text || '');
        if (extracted.trim().length > 0) text = extracted;
      }
      const detected_account = detectLocalStatementAccount(text, body.filename || '');
      const existingHashes = buildExistingTxHashSet();
      const occ = new Map();
      const canonOcc = new Map();
      const rows = parseCsvOrTextLines(text, body.filename || '').map((r) => {
        const baseKey = `${r.tx_date}|${String(r.raw_description).toLowerCase().replace(/\s+/g, ' ')}|${Number(r.amount).toFixed(2)}`;
        const idx = occ.get(baseKey) || 0;
        occ.set(baseKey, idx + 1);
        const hash = computeLocalTxHash(r.tx_date, r.raw_description, r.amount, idx);
        const canon = canonicalizeVendorName(r.merchant, r.raw_description);
        const cKey = `${r.tx_date}|${canon.toLowerCase()}|${Number(r.amount).toFixed(2)}`;
        const cIdx = canonOcc.get(cKey) || 0;
        canonOcc.set(cKey, cIdx + 1);
        const canonHash = computeLocalTxHash(r.tx_date, `canon:${canon}`, r.amount, cIdx);
        return { ...r, source_filename: body.filename || 'statement.csv', detected_account, tx_hash: hash, is_duplicate: existingHashes.has(hash) || existingHashes.has(canonHash) };
      });
      return {
        filename: body.filename || 'statement.csv',
        detected_account,
        extracted_text: text,
        total_parsed: rows.length,
        new_count: rows.filter((r) => !r.is_duplicate).length,
        duplicate_count: rows.filter((r) => r.is_duplicate).length,
        rows
      };
    }
    if (pathname === '/api/statements/import' && method === 'POST') {
      const rows = Array.isArray(body.rows) ? body.rows : [];
      const stmtId = nextId(store.statements);
      const affected = new Set();
      const existingHashes = buildExistingTxHashSet();
      const rawAcct = String(body.account_name || 'auto');
      const resolvedAcct = (rawAcct === 'auto' || !rawAcct) ? (rows[0]?.detected_account || detectLocalStatementAccount('', body.filename || '')) : rawAcct;
      let imported = 0;
      let duplicates = 0;
      const occ = new Map();
      const canonOcc = new Map();
      for (const r of rows) {
        if (r.skip) { duplicates++; continue; }
        const amt = Math.abs(Number(r.amount || 0));
        if (!Number.isFinite(amt) || amt <= 0) continue;
        const baseKey = `${r.tx_date}|${String(r.raw_description || r.merchant).toLowerCase().replace(/\s+/g, ' ')}|${amt.toFixed(2)}`;
        const idx = occ.get(baseKey) || 0;
        occ.set(baseKey, idx + 1);
        const hash = r.tx_hash || computeLocalTxHash(r.tx_date, r.raw_description || r.merchant, amt, idx);
        const canon = canonicalizeVendorName(r.merchant, r.raw_description);
        const cKey = `${r.tx_date}|${canon.toLowerCase()}|${amt.toFixed(2)}`;
        const cIdx = canonOcc.get(cKey) || 0;
        canonOcc.set(cKey, cIdx + 1);
        const canonHash = computeLocalTxHash(r.tx_date, `canon:${canon}`, amt, cIdx);
        if (existingHashes.has(hash) || existingHashes.has(canonHash)) { duplicates++; continue; }
        existingHashes.add(hash);
        existingHashes.add(canonHash);
        const cat = getCatById(r.category_id || getCatBySlug('household').id);
        const tx = {
          id: nextId(store.transactions),
          tx_date: r.tx_date,
          merchant: canonicalizeVendorName(r.merchant, r.raw_description),
          raw_description: r.raw_description || r.merchant,
          amount: Number(amt.toFixed(2)),
          type: cat.is_income ? 'income' : (cat.is_transfer ? 'transfer' : (r.type || 'expense')),
          category_id: cat.id,
          member: r.member || body.member || 'Joint',
          account_name: resolvedAcct,
          is_recurring: r.is_recurring ? 1 : 0,
          is_one_time: r.is_one_time ? 1 : 0,
          spread_months: Math.max(1, Number(r.spread_months || ((cat.slug === 'insurance' && amt >= 600) ? 6 : 1))),
          source: 'statement',
          statement_id: stmtId,
          tx_hash: hash,
          created_at: nowIso()
        };
        store.transactions.unshift(tx);
        affected.add(String(tx.tx_date || '').slice(0, 7));
        imported++;
      }
      store.statements.unshift({ id: stmtId, filename: body.filename || 'statement', account_name: resolvedAcct, member: body.member || 'Joint', total_parsed: rows.length, imported_count: imported, duplicate_count: duplicates, uploaded_at: nowIso() });
      await Promise.all([saveAllTxMonths(affected), saveMetaList('statements', store.statements)]);
      return { imported_count: imported, duplicate_count: duplicates, message: `Imported ${imported} transactions to Firestore!` };
    }

    const buildAdvisorPayload = () => {
      const hydratedRecs = store.recommendations.map((r) => ({ ...r, category_name: getCatById(r.category_id)?.name || 'Household' }));
      const pending = hydratedRecs.filter((r) => r.status === 'pending');
      const accepted = hydratedRecs.filter((r) => r.status === 'accepted');
      const pendingMonthlySavings = Number(pending.reduce((s, r) => s + Number(r.estimated_monthly_savings || 0), 0).toFixed(2));
      const acceptedMonthlySavings = Number(accepted.reduce((s, r) => s + Number(r.estimated_monthly_savings || 0), 0).toFixed(2));
      const categoryWeights = {};
      for (const p of store.preferences) {
        const slug = getCatById(p.category_id)?.slug;
        if (slug) categoryWeights[slug] = (categoryWeights[slug] || 1.0) + Number(p.weight_delta || 0);
      }
      return {
        recommendations: hydratedRecs,
        learnedPreferences: store.preferences,
        preferences: store.preferences,
        categoryWeights,
        summary: {
          pendingMonthlySavings,
          pendingAnnualSavings: Number((pendingMonthlySavings * 12).toFixed(2)),
          acceptedMonthlySavings,
          acceptedAnnualSavings: Number((acceptedMonthlySavings * 12).toFixed(2)),
          totalFeedbackCount: store.preferences.length,
          totalLearnedPreferences: store.preferences.length
        }
      };
    };

    const generateLocalRecs = async (forceRefresh = false) => {
      if (store.recommendations.some((r) => r.status === 'pending') && !forceRefresh) return buildAdvisorPayload();
      if (forceRefresh) store.recommendations = store.recommendations.filter((r) => r.status !== 'pending');
      const d = buildDashboardAnalytics('avg');
      const bySlug = Object.fromEntries(d.categoryAnalytics.map((c) => [c.slug, c]));
      const existingTitles = new Set(store.recommendations.map((r) => String(r.title || '').toLowerCase()));
      const candidates = [];
      if (bySlug.amazon && bySlug.amazon.six_month_avg > 150) {
        candidates.push({
          category_id: bySlug.amazon.id, title: 'Consolidate Amazon Orders into a Weekly "Friday Cart"',
          rationale: `Amazon averages $${bySlug.amazon.six_month_avg.toFixed(0)}/mo. Batching mid-week orders reduces impulse add-ons by 15–22%.`,
          action_steps: '1. Add items to Save for Later for 48 hours.\n2. Checkout once every Friday.\n3. Audit Subscribe & Save vs. Costco unit prices.',
          estimated_monthly_savings: Math.max(40, Math.round((bySlug.amazon.six_month_avg * 0.2) / 5) * 5),
          confidence: 0.9, difficulty: 'Easy', recommendation_type: 'habit_shift', status: 'pending', source_engine: 'Adaptive Pattern Engine'
        });
      }
      if (bySlug.dining && bySlug.dining.six_month_avg > 120) {
        candidates.push({
          category_id: bySlug.dining.id, title: 'Swap 2 Weeknight Takeout Meals for Quick Costco/Kroger Staples',
          rationale: `Dining & Coffee averages $${bySlug.dining.six_month_avg.toFixed(0)}/mo. Keeping weekend dining while trimming 2 weeknight orders saves significantly.`,
          action_steps: '1. Keep 2 easy 15-minute meals on hand from Costco/ALDI.\n2. Protect weekend family dining out.',
          estimated_monthly_savings: Math.max(35, Math.round((bySlug.dining.six_month_avg * 0.25) / 5) * 5),
          confidence: 0.86, difficulty: 'Easy', recommendation_type: 'habit_shift', status: 'pending', source_engine: 'Adaptive Pattern Engine'
        });
      }
      for (const rec of candidates) {
        if (existingTitles.has(rec.title.toLowerCase())) continue;
        store.recommendations.unshift({ id: nextId(store.recommendations), ...rec, created_at: nowIso() });
      }
      await saveMetaList('recommendations', store.recommendations);
      return buildAdvisorPayload();
    };

    if (pathname === '/api/rules' && method === 'POST') {
      const c = getCatById(body.category_id);
      const pat = String(body.pattern || '').trim().toUpperCase();
      if (pat.length < 2) throw new Error('Pattern must be at least 2 characters.');
      const txType = c.is_income ? 'income' : (c.is_transfer ? 'transfer' : 'expense');
      const rule = { id: nextId(store.rules), pattern: pat, normalized_merchant: body.normalized_merchant || pat, category_id: c.id, is_recurring: body.is_recurring ? 1 : 0, is_one_time: body.is_one_time ? 1 : 0, learned_from_user: 1 };
      store.rules = [rule, ...store.rules.filter((r) => String(r.pattern).toUpperCase() !== pat)];
      const affected = new Set();
      for (const t of store.transactions) {
        if (`${t.raw_description || ''} ${t.merchant || ''}`.toUpperCase().includes(pat)) {
          t.category_id = c.id;
          t.merchant = rule.normalized_merchant;
          t.type = txType;
          t.is_recurring = rule.is_recurring;
          t.is_one_time = rule.is_one_time;
          affected.add(String(t.tx_date || '').slice(0, 7));
        }
      }
      await Promise.all([saveMetaList('rules', store.rules), affected.size ? saveAllTxMonths(affected) : Promise.resolve()]);
      return { rule: hydrateRule(rule), rules: store.rules.map(hydrateRule) };
    }
    const ruleDel = pathname.match(/^\/api\/rules\/(\d+)$/);
    if (ruleDel && method === 'DELETE') {
      store.rules = store.rules.filter((r) => Number(r.id) !== Number(ruleDel[1]));
      await saveMetaList('rules', store.rules);
      return { rules: store.rules.map(hydrateRule) };
    }
    const stmtDel = pathname.match(/^\/api\/statements\/(\d+)$/);
    if (stmtDel && method === 'DELETE') {
      const sid = Number(stmtDel[1]);
      const affected = new Set();
      store.transactions = store.transactions.filter((t) => {
        if (Number(t.statement_id) === sid) { affected.add(String(t.tx_date || '').slice(0, 7)); return false; }
        return true;
      });
      store.statements = store.statements.filter((s) => Number(s.id) !== sid);
      await Promise.all([saveAllTxMonths(affected), saveMetaList('statements', store.statements)]);
      return { message: 'Statement and its transactions removed from Firestore.' };
    }
    const recDel = pathname.match(/^\/api\/receipts\/(\d+)$/);
    if (recDel && method === 'DELETE') {
      const rid = String(recDel[1]);
      store.receipts = store.receipts.filter((r) => String(r.id) !== rid);
      await deleteDoc(doc(db, 'households', HOUSEHOLD_ID, 'receipts', rid));
      return { message: 'Itemized receipt removed.' };
    }
    if (pathname === '/api/recommendations' && method === 'GET') {
      return generateLocalRecs(false);
    }
    if (pathname === '/api/recommendations/refresh' && method === 'POST') {
      return generateLocalRecs(true);
    }
    const recFb = pathname.match(/^\/api\/recommendations\/(\d+)\/feedback$/);
    if (recFb && method === 'POST') {
      const rec = store.recommendations.find((r) => Number(r.id) === Number(recFb[1]));
      if (rec) {
        rec.status = body.action === 'accept' ? 'accepted' : 'dismissed';
        rec.feedback_reason = body.reason || '';
        rec.feedback_notes = body.notes || '';
        if (body.action === 'accept') {
          store.preferences.unshift({
            id: nextId(store.preferences), category_id: rec.category_id, preference_type: 'accepted',
            rule_summary: `Adopted: ${rec.title}`, weight_delta: 0.2, user_quote: body.notes || '', created_at: nowIso()
          });
        } else {
          store.preferences.unshift({
            id: nextId(store.preferences), category_id: rec.category_id, preference_type: body.reason || 'dismissed',
            rule_summary: `${body.reason || 'Preference'}: ${body.notes || rec.title}`, weight_delta: -0.35, user_quote: body.notes || '', created_at: nowIso()
          });
        }
        await Promise.all([saveMetaList('recommendations', store.recommendations), saveMetaList('preferences', store.preferences)]);
      }
      return buildAdvisorPayload();
    }
    const prefDel = pathname.match(/^\/api\/preferences\/(\d+)$/);
    if (prefDel && method === 'DELETE') {
      store.preferences = store.preferences.filter((p) => Number(p.id) !== Number(prefDel[1]));
      await saveMetaList('preferences', store.preferences);
      return buildAdvisorPayload();
    }
    const TRACKED_RECEIPT_VENDORS = [
      { slug: 'amazon', name: 'Amazon', portal_url: 'https://www.amazon.com/your-orders/orders', matchRe: /AMAZON|AMZN/i },
      { slug: 'costco', name: 'Costco Wholesale', portal_url: 'https://www.costco.com/OrderStatusCmd', matchRe: /COSTCO/i },
      { slug: 'kroger', name: 'Kroger', portal_url: 'https://www.kroger.com/mypurchases', matchRe: /KROGER/i },
      { slug: 'aldi', name: 'ALDI', portal_url: 'https://www.aldi.us/', matchRe: /ALDI/i }
    ];

    const findMatchingTxForReceipt = (dateStr, amt, merchantStr, vendorSlug = '') => {
      if (!amt || amt <= 0) return null;
      const linkedTxIds = new Set(store.receipts.map((r) => Number(r.transaction_id)).filter(Boolean));
      const targetTs = new Date(String(dateStr || '') + 'T12:00:00Z').getTime();
      const mUpper = String(merchantStr || '').toUpperCase();
      const tracked = TRACKED_RECEIPT_VENDORS.find((v) => v.slug === vendorSlug || v.matchRe.test(mUpper));
      const firstToken = mUpper.replace(/[^A-Z0-9\s]/g, ' ').trim().split(/\s+/)[0] || '';
      return store.transactions
        .filter((t) => t.type === 'expense' && !linkedTxIds.has(Number(t.id)) && Math.abs(Number(t.amount || 0) - amt) <= 1.25)
        .filter((t) => {
          const ts = new Date(String(t.tx_date || '') + 'T12:00:00Z').getTime();
          if (Number.isFinite(targetTs) && Number.isFinite(ts) && Math.abs(ts - targetTs) > 7 * 86400000) return false;
          const hay = `${t.merchant || ''} ${t.raw_description || ''}`.toUpperCase();
          if (tracked) return tracked.matchRe.test(hay);
          return firstToken.length >= 3 && hay.includes(firstToken);
        })[0] || null;
    };

    const reconcilePendingReceipts = async () => {
      let linkedNow = 0;
      for (const r of store.receipts) {
        if (r.transaction_id) continue;
        const amt = Math.abs(Number(r.total_amount || 0));
        if (!amt) continue;
        const hit = findMatchingTxForReceipt(r.receipt_date, amt, r.merchant, r.vendor_slug || '');
        if (hit) {
          r.transaction_id = Number(hit.id);
          r.status = 'matched';
          r.updated_at = nowIso();
          await setDoc(doc(db, 'households', HOUSEHOLD_ID, 'receipts', String(r.id)), r);
          linkedNow++;
        }
      }
      return linkedNow;
    };

    const classifyClientReceiptItem = (itemName = '', vendorHint = '') => {
      const s = String(itemName || '').toUpperCase();
      const v = String(vendorHint || '').toUpperCase();
      const isImpulse = /CANDY|CHOC|COOKIE|ICE CREAM|CHIPS|SODA|WINE|BEER|LIQUOR|TOY|LEGO|PLUSH|DECOR|CANDLE|APPAREL|SHIRT|JACKET|PATIO|TV|GAMING/i.test(s) ? 1 : 0;
      if (/DIAPER|WIPE|PAMPERS|HUGGIES|PULL-UP|FORMULA|BABY|TODDLER|POUCH|ONESIE|STROLLER|CAR SEAT|PACIFIER|BOTTLE/i.test(s)) return { sub_category: 'Baby & Toddler', is_impulse: 0 };
      if (/DOG FOOD|CAT FOOD|PET|KIBBLE|CHEWY|LITTER|FLEA|HEARTWORM|NATURE'S DOMAIN/i.test(s)) return { sub_category: 'Pets & Supplies', is_impulse: 0 };
      if (/UNLEADED|REGULAR GAS|GALLON|FUEL|MOTOR OIL|WIPER|AUTOMOTIVE|CAR WASH|TIRE/i.test(s)) return { sub_category: 'Auto & Gas', is_impulse: 0 };
      if (/PAPER TOWEL|BOUNTY|CHARMIN|TISSUE|TOILET|TRASH BAG|DETERGENT|TIDE|ECOS|CASCADE|DISH|BLEACH|CLEANER|ZIPLOC|FOIL|WRAP|SPONGE|SWIFFER/i.test(s)) return { sub_category: 'Household & Cleaning', is_impulse: 0 };
      if (/VITAMIN|IBUPROFEN|TYLENOL|ALLERGY|ZYRTEC|SHAMPOO|CONDITIONER|LOTION|SOAP|TOOTHPASTE|FLOSS|DEODORANT|PHARMACY|BAND-AID|SKINCARE|SUNSCREEN/i.test(s)) return { sub_category: 'Health & Personal Care', is_impulse: 0 };
      if (/WINE|BEER|SELTZER|SPIRITS|CANDY|COOKIE|CAKE|ICE CREAM|CHIPS|PRETZEL|POPCORN|SODA|DORITOS/i.test(s)) return { sub_category: 'Snacks & Treats', is_impulse: 1 };
      if (/SHIRT|PANTS|SOCKS|SHOES|JACKET|TOY|BOOK|BATTERY|CHARGER|CABLE|USB|ELECTRONIC|LAMP|PILLOW|BLANKET|TOWEL|ORGANIZER|TOOL|KITCHEN|HOME/i.test(s)) return { sub_category: 'Home & Gear', is_impulse: isImpulse };
      if (/AMAZON|AMZN/i.test(v)) return { sub_category: 'Home & Gear', is_impulse: isImpulse };
      return { sub_category: 'Groceries & Food', is_impulse: isImpulse };
    };

    const detectReceiptStoreMeta = (text = '', fname = '', vendorHint = '') => {
      const hay = `${fname} ${text.slice(0, 600)}`.toUpperCase();
      const known = [
        { slug: 'aldi', name: 'ALDI', re: /\bALDI\b/i },
        { slug: 'costco', name: 'Costco Wholesale', re: /\bCOSTCO\b/i },
        { slug: 'kroger', name: 'Kroger', re: /\bKROGER\b/i },
        { slug: 'amazon', name: 'Amazon', re: /\bAMAZON\b|\bAMZN\b/i },
        { slug: 'target', name: 'Target', re: /\bTARGET\b/i },
        { slug: 'walmart', name: 'Walmart', re: /\bWAL-?MART\b|\bWM SUPERCENTER\b/i },
        { slug: 'trader_joes', name: "Trader Joe's", re: /TRADER\s+JOE/i },
        { slug: 'meijer', name: 'Meijer', re: /\bMEIJER\b/i },
        { slug: 'whole_foods', name: 'Whole Foods Market', re: /WHOLE\s*FOODS/i },
        { slug: 'cvs', name: 'CVS Pharmacy', re: /\bCVS\b/i },
        { slug: 'walgreens', name: 'Walgreens', re: /\bWALGREENS\b/i },
        { slug: 'home_depot', name: 'The Home Depot', re: /HOME\s+DEPOT/i },
        { slug: 'lowes', name: "Lowe's", re: /\bLOWE'?S\b/i },
        { slug: 'starbucks', name: 'Starbucks', re: /\bSTARBUCKS\b/i },
        { slug: 'chipotle', name: 'Chipotle', re: /\bCHIPOTLE\b/i },
        { slug: 'chick_fil_a', name: 'Chick-fil-A', re: /CHICK[\s-]*FIL[\s-]*A/i }
      ];
      if (vendorHint && vendorHint !== 'other') {
        const hinted = known.find((k) => k.slug === vendorHint);
        if (hinted) return { slug: hinted.slug, name: hinted.name };
      }
      const detected = known.find((k) => k.re.test(hay));
      if (detected) return { slug: detected.slug, name: detected.name };
      const topLines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 5);
      for (const l of topLines) {
        if (l.length >= 3 && l.length <= 42 && /[A-Za-z]{3,}/.test(l) && !/^\d|\b(ST|AVE|RD|BLVD|DR|WAY|TEL|PHONE|WWW\.|HTTP|STORE\s*#|RECEIPT|WELCOME|THANK)\b/i.test(l)) {
          const clean = l.replace(/[^A-Za-z0-9&'\-\s]/g, '').replace(/\s+/g, ' ').trim();
          if (clean.length >= 3) return { slug: vendorHint || 'other', name: clean };
        }
      }
      return { slug: vendorHint || 'other', name: 'Store Receipt' };
    };

    const parseClientReceipts = (files = [], vendorHint = '') => {
      const out = [];
      for (const f of files) {
        const content = String(f.content || '').trim();
        const fname = String(f.filename || 'receipt.txt');
        if (!content) continue;
        try {
          const j = JSON.parse(content);
          const list = Array.isArray(j) ? j : (Array.isArray(j.receipts) ? j.receipts : [j]);
          for (const rec of list) {
            if (!rec || (!rec.total_amount && !Array.isArray(rec.items))) continue;
            const meta = detectReceiptStoreMeta(String(rec.merchant || ''), fname, rec.vendor_slug || vendorHint);
            const slug = rec.vendor_slug || meta.slug;
            const merchant = String(rec.merchant || meta.name || 'Store Receipt').trim();
            const items = (Array.isArray(rec.items) ? rec.items.slice(0, 500) : []).map((it) => {
              const name = String(it.item_name || it.name || 'Item').trim();
              const qty = Math.max(0.01, Number(it.quantity || 1));
              const totalP = Number(Number(it.total_price ?? it.price ?? it.unit_price ?? 0).toFixed(2));
              const unitP = Number(Number(it.unit_price ?? (totalP / qty)).toFixed(2));
              const cls = classifyClientReceiptItem(name, merchant);
              return {
                item_name: name,
                quantity: qty,
                unit_price: unitP,
                total_price: totalP,
                sub_category: it.sub_category && it.sub_category !== 'General' ? it.sub_category : (totalP < 0 ? 'Discount / Savings' : cls.sub_category),
                is_impulse: it.is_impulse != null ? Number(it.is_impulse) : (totalP < 0 ? 0 : cls.is_impulse)
              };
            });
            out.push({
              vendor_slug: slug,
              merchant,
              order_id: String(rec.order_id || ''),
              receipt_date: String(rec.receipt_date || nowIso().slice(0, 10)).slice(0, 10),
              total_amount: Math.abs(Number(rec.total_amount || 0)),
              tax_amount: Math.max(0, Number(rec.tax_amount || 0)),
              filename: fname,
              raw_text: String(rec.raw_text || ''),
              items
            });
          }
          continue;
        } catch {
          // Plain text / OCR receipt fallback
        }
        const storeMeta = detectReceiptStoreMeta(content, fname, vendorHint);
        const lines = content.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        const items = [];
        let totalAmt = 0;
        let cardPaidAmt = 0;
        let taxAmt = 0;
        let recDate = nowIso().slice(0, 10);
        const monthMap = { jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12' };
        for (const rawLine of lines) {
          const l = rawLine.replace(/\s+/g, ' ').trim();
          const dm = l.match(/\b(\d{4}-\d{2}-\d{2}|\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})\b/);
          if (dm) {
            const norm = normalizeStatementDate(dm[1]);
            if (norm) recDate = norm;
          } else {
            const mnm = l.match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2}),?\s*(20\d{2})\b/i);
            if (mnm) recDate = `${mnm[3]}-${monthMap[mnm[1].toLowerCase().slice(0, 3)]}-${mnm[2].padStart(2, '0')}`;
          }
          const taxM = l.match(/\b(?:SALES\s+|STATE\s+|LOCAL\s+|EST(?:IMATED)?\.?\s+)?TAX(?:\s+\d+(?:\.\d+)?%?)?\b[^0-9$-]{0,14}\$?\s*([0-9,]+[.,]\d{2})\b/i);
          if (taxM) {
            taxAmt = parseFloat(taxM[1].replace(/,/g, '.').replace(/\.(?=.*\.)/g, ''));
            continue;
          }
          const totM = l.match(/\b(?:GRAND\s+|ORDER\s+|NET\s+)?(?:TOTAL|BALANCE\s+DUE|AMOUNT\s+DUE)\b[^0-9$-]{0,16}\$?\s*([0-9,]+[.,]\d{2})\b/i);
          if (totM && !/SUB\s*-?\s*TOTAL|ITEMS?\s+SOLD|SAVINGS|POINTS/i.test(l)) {
            totalAmt = parseFloat(totM[1].replace(/,/g, '.').replace(/\.(?=.*\.)/g, ''));
            continue;
          }
          const cardM = l.match(/\b(?:VISA|MASTERCARD|AMEX|DISCOVER|DEBIT|CREDIT|CONTACTLESS|APPLE\s*PAY|TAP|CARD|EFT)\b[^0-9$]{0,20}\$?\s*([0-9,]+[.,]\d{2})\b/i);
          if (cardM) {
            cardPaidAmt = parseFloat(cardM[1].replace(/,/g, '.').replace(/\.(?=.*\.)/g, ''));
            continue;
          }
          if (/^(?:SUB\s*-?\s*TOTAL|TAX|TOTAL|BALANCE|CHANGE|CASH|TENDER|VISA|MASTERCARD|AMEX|DEBIT|CREDIT|CARD|AUTH|AID|APPROV|MEMBER|THANK|WELCOME|ITEMS?\s+SOLD|STORE\s*#|CASHIER|REGISTER|ACCOUNT|REF\s*#|TRANS\s*#|TERMINAL|CHIP|SWIPE|CONTACTLESS|SAVINGS\s+SUMMARY)/i.test(l)) {
            continue;
          }
          // Thermal receipt item pattern: optional leading SKU, item name, optional qty x price, price (leading or trailing minus), optional tax flag (F, T, N, A, B, E, O, X, *)
          const im = l.match(/^(?:E\s+)?(?:\d{4,14}\s+)?(.{2,64}?)\s+(?:(\d+)\s*[xX@]\s*\$?\s*(\d+[.,]\d{2})\s+)?(-?\$?\s*[0-9,]+[.,]\d{2}-?)\s*(?:[A-Z*]{1,2})?$/);
          if (im) {
            const rawName = im[1].replace(/^\d{4,14}\s+/, '').replace(/[-.:]+$/, '').trim();
            if (rawName.length < 2 || !/[A-Za-z]{2,}/.test(rawName)) continue;
            if (/\b(?:SUB\s*-?\s*TOTAL|SALES\s+TAX|TOTAL|BALANCE|CHANGE|TENDER|CASH|VISA|MASTERCARD|DISCOVER|AMEX|DEBIT|CREDIT|POINTS|REWARDS|PHONE|DATE|TIME)\b/i.test(rawName)) continue;
            let pStr = im[4].replace(/[$\s]/g, '');
            const trailingNeg = pStr.endsWith('-');
            if (trailingNeg) pStr = '-' + pStr.slice(0, -1);
            // Normalize European/OCR comma decimal if ending in ,dd
            if (/,\d{2}$/.test(pStr)) pStr = pStr.replace(/,(\d{2})$/, '.$1');
            pStr = pStr.replace(/,/g, '');
            const price = parseFloat(pStr);
            if (!Number.isFinite(price) || price === 0 || Math.abs(price) > 10000) continue;
            const qty = im[2] ? Math.max(1, parseInt(im[2], 10)) : 1;
            const unitPrice = im[3] ? parseFloat(im[3].replace(',', '.')) : Number((price / qty).toFixed(2));
            const cls = classifyClientReceiptItem(rawName, storeMeta.name);
            items.push({
              item_name: rawName,
              quantity: qty,
              unit_price: Number.isFinite(unitPrice) ? unitPrice : price,
              total_price: Number(price.toFixed(2)),
              sub_category: price < 0 ? 'Discount / Savings' : cls.sub_category,
              is_impulse: price < 0 ? 0 : cls.is_impulse
            });
          }
        }
        const itemsSum = Number(items.reduce((s, it) => s + Number(it.total_price || 0), 0).toFixed(2));
        if (totalAmt <= 0 && cardPaidAmt > 0) totalAmt = cardPaidAmt;
        if (totalAmt <= 0 && itemsSum > 0) totalAmt = Number((itemsSum + taxAmt).toFixed(2));
        if (totalAmt > 0 || items.length > 0) {
          out.push({
            vendor_slug: storeMeta.slug,
            merchant: storeMeta.name,
            order_id: '',
            receipt_date: recDate,
            total_amount: Number(Math.max(0, totalAmt).toFixed(2)),
            tax_amount: Number(Math.max(0, taxAmt).toFixed(2)),
            filename: fname,
            raw_text: content,
            items
          });
        }
      }
      return out;
    };

    if (pathname === '/api/receipts/sync-status' && method === 'GET') {
      await reconcilePendingReceipts();
      const vendors = TRACKED_RECEIPT_VENDORS.map((v) => {
        const ccTxs = store.transactions.filter((t) => t.type === 'expense' && v.matchRe.test(`${t.merchant || ''} ${t.raw_description || ''}`));
        const linkedIds = new Set(store.receipts.map((r) => Number(r.transaction_id)).filter(Boolean));
        const itemized = ccTxs.filter((t) => linkedIds.has(Number(t.id))).length;
        const missing = Math.max(0, ccTxs.length - itemized);
        const savedForVendor = store.receipts.filter((r) => r.vendor_slug === v.slug || v.matchRe.test(String(r.merchant || ''))).length;
        const lastLog = store.sync_logs.find((l) => l.vendor_slug === v.slug);
        const daysSince = lastLog?.last_pull_at ? Math.floor((Date.now() - new Date(lastLog.last_pull_at).getTime()) / 86400000) : null;
        return {
          slug: v.slug, name: v.name, portal_url: v.portal_url,
          total_cc_charges: ccTxs.length, itemized_cc_charges: itemized, missing_cc_count: missing,
          total_receipts_saved: savedForVendor, last_pull_at: lastLog?.last_pull_at || null, days_since_pull: daysSince,
          status: missing === 0 && ccTxs.length > 0 ? 'up_to_date' : (missing > 0 ? 'behind' : 'idle'),
          status_label: missing === 0 && ccTxs.length > 0 ? 'Up to date' : (missing > 0 ? `${missing} missing` : 'Ready')
        };
      });
      return { vendors, total_receipts: store.receipts.length, matched_receipts: store.receipts.filter((r) => r.transaction_id).length, snippets: {} };
    }
    if (pathname === '/api/receipts/bulk-preview' && method === 'POST') {
      const files = Array.isArray(body.files) ? body.files : [body];
      const parsedList = parseClientReceipts(files, String(body.vendor_hint || ''));
      const enriched = parsedList.map((r) => ({ ...r, matched_transaction: findMatchingTxForReceipt(r.receipt_date, r.total_amount, r.merchant, r.vendor_slug || '') }));
      const matched = enriched.filter((r) => r.matched_transaction).length;
      return {
        receipts_count: enriched.length,
        matched_count: matched,
        pending_count: enriched.length - matched,
        total_items_count: enriched.reduce((s, r) => s + (r.items || []).length, 0),
        receipts: enriched
      };
    }
    if (pathname === '/api/receipts/bulk-import' && method === 'POST') {
      const receipts = Array.isArray(body.receipts) ? body.receipts : [];
      const createUnmatched = Boolean(body.create_transactions_if_unmatched);
      let imported = 0;
      let matched = 0;
      let skipped = 0;
      const affectedMonths = new Set();
      const vendorStats = new Map();
      const existingOrderIds = new Set(store.receipts.map((x) => String(x.order_id || '').trim()).filter(Boolean));
      const existingFingerprints = new Set(store.receipts.map((x) => `${String(x.vendor_slug || '').toLowerCase()}|${String(x.receipt_date || '').slice(0, 10)}|${Number(x.total_amount || 0).toFixed(2)}`));
      for (const r of receipts) {
        const amt = Math.abs(Number(r.total_amount || 0));
        const items = Array.isArray(r.items) ? r.items.slice(0, 500) : [];
        if (amt <= 0 && items.length === 0) continue;
        const oid = String(r.order_id || '').trim();
        const rSlug = String(r.vendor_slug || TRACKED_RECEIPT_VENDORS.find((v) => v.matchRe.test(String(r.merchant || '')))?.slug || 'other').toLowerCase();
        const rDate = String(r.receipt_date || nowIso().slice(0, 10)).slice(0, 10);
        const fp = `${rSlug}|${rDate}|${amt.toFixed(2)}`;
        if ((oid && existingOrderIds.has(oid)) || existingFingerprints.has(fp)) {
          skipped++;
          continue;
        }
        let txId = r.transaction_id ? Number(r.transaction_id) : (r.matched_transaction?.id ? Number(r.matched_transaction.id) : null);
        if (!txId) {
          const hit = findMatchingTxForReceipt(rDate, amt, r.merchant, rSlug);
          if (hit) txId = Number(hit.id);
        }
        if (!txId && createUnmatched && amt > 0) {
          const cat = getCatById(categorizeTx(r.merchant, amt).category_id);
          const newTx = {
            id: nextId(store.transactions),
            tx_date: rDate,
            merchant: canonicalizeVendorName(r.merchant, r.merchant),
            raw_description: `${r.merchant} (Itemized Receipt)`,
            amount: Number(amt.toFixed(2)),
            type: 'expense',
            category_id: cat.id,
            member: 'Joint',
            account_name: 'Household Credit Card',
            is_recurring: 0,
            is_one_time: 0,
            spread_months: 1,
            source: 'receipt_upload',
            created_at: nowIso()
          };
          store.transactions.unshift(newTx);
          affectedMonths.add(newTx.tx_date.slice(0, 7));
          txId = newTx.id;
        }
        const recId = nextId(store.receipts);
        const cleanRec = {
          id: recId,
          transaction_id: txId || null,
          merchant: String(r.merchant || 'Store Receipt').trim().slice(0, 200) || 'Store Receipt',
          receipt_date: rDate.slice(0, 32),
          total_amount: Number.isFinite(amt) ? Number(amt.toFixed(2)) : null,
          tax_amount: Number.isFinite(Number(r.tax_amount)) ? Number(Math.max(0, Number(r.tax_amount)).toFixed(2)) : null,
          filename: r.filename ? String(r.filename).slice(0, 255) : 'bulk_receipt.json',
          status: txId ? 'matched' : 'pending',
          vendor_slug: rSlug ? rSlug.slice(0, 64) : null,
          order_id: oid ? oid.slice(0, 128) : null,
          items,
          updated_at: nowIso()
        };
        store.receipts.unshift(cleanRec);
        if (oid) existingOrderIds.add(oid);
        existingFingerprints.add(fp);
        await setDoc(doc(db, 'households', HOUSEHOLD_ID, 'receipts', String(recId)), cleanRec);
        imported++;
        if (txId) matched++;
        const vs = vendorStats.get(rSlug) || { count: 0, items: 0 };
        vs.count += 1;
        vs.items += items.length;
        vendorStats.set(rSlug, vs);
      }
      if (vendorStats.size > 0) {
        const pullTs = nowIso();
        for (const [slug, st] of vendorStats.entries()) {
          const vMeta = TRACKED_RECEIPT_VENDORS.find((v) => v.slug === slug);
          store.sync_logs = [
            {
              id: nextId(store.sync_logs),
              vendor_slug: slug,
              vendor_name: vMeta?.name || slug,
              last_pull_at: pullTs,
              receipts_imported: st.count,
              items_imported: st.items,
              sync_method: String(body.sync_method || 'bulk_import')
            },
            ...store.sync_logs.filter((l) => l.vendor_slug !== slug)
          ];
        }
        await saveMetaList('sync_logs', store.sync_logs);
      }
      if (affectedMonths.size > 0) await saveAllTxMonths(affectedMonths);
      return {
        imported_receipts: imported,
        matched_receipts: matched,
        skipped_duplicates: skipped,
        message: `Imported ${imported} receipt(s) to Firestore (${matched} matched${skipped ? `, ${skipped} duplicate(s) skipped` : ''}).`
      };
    }
    if (pathname === '/api/receipts/sample' && method === 'GET') {
      return { filename: 'sample_costco.txt', content: 'COSTCO WHOLESALE\n2026-10-14\nKIRKLAND PAPER TOWELS 22.99\nORGANIC BERRIES 11.49\nROTISSERIE CHICKEN 4.99\nTOTAL 39.47' };
    }
    if (pathname === '/api/receipts/sample-batch' && method === 'GET') {
      return { filename: 'sample_batch.json', receipts: [{ vendor_slug: 'costco', merchant: 'Costco Wholesale', receipt_date: nowIso().slice(0, 10), total_amount: 39.47, tax_amount: 0, items: [{ item_name: 'Kirkland Paper Towels', quantity: 1, unit_price: 22.99, total_price: 22.99 }] }] };
    }
    if (pathname === '/api/demo/clear' && method === 'POST') {
      const affected = new Set();
      store.transactions = store.transactions.filter((t) => {
        if (t.is_demo) { affected.add(String(t.tx_date || '').slice(0, 7)); return false; }
        return true;
      });
      await saveAllTxMonths(affected);
      return { message: 'Demo transactions cleared from Firestore.' };
    }
    if (pathname === '/api/demo/reset' && method === 'POST') {
      throw new Error('Restore demo data is only available in local SQLite mode. Use Import JSON backup to restore a household snapshot in Firebase.');
    }

    const computeTaxAnalytics = (rows) => {
      const sortedAsc = [...(rows || [])].sort((a, b) => Number(a.tax_year) - Number(b.tax_year));
      const enrichedAsc = sortedAsc.map((r, idx) => {
        const wages = Number(r.wages_total || 0);
        const agi = Number(r.agi || 0);
        const reportedIncome = agi !== 0 ? agi : wages;
        const emp401kPretax = Number(r.retirement_401k_employee || 0);
        const emp401kRoth = Number(r.retirement_401k_roth || 0);
        const hsa = Number(r.hsa_contributions || 0);
        const personalRetirement = Number((emp401kPretax + emp401kRoth + hsa).toFixed(2));
        const trueGross = Number((reportedIncome + emp401kPretax + hsa).toFixed(2));
        const fedTax = Number(r.federal_tax || 0);
        const totalTax = Number((fedTax + Number(r.state_local_tax || 0) + Number(r.fica_tax || 0)).toFixed(2));
        const afterTaxCash = reportedIncome > 0 ? Number((reportedIncome - totalTax - emp401kRoth).toFixed(2)) : 0;
        let yoyGrowthPct = null;
        let annualizedGrowthPct = null;
        let yearGap = null;
        if (idx > 0) {
          const prev = sortedAsc[idx - 1];
          const prevInc = Number(prev.agi || 0) !== 0 ? Number(prev.agi) : Number(prev.wages_total || 0);
          yearGap = Number(r.tax_year) - Number(prev.tax_year);
          if (prevInc > 0 && reportedIncome > 0 && yearGap >= 1) {
            if (yearGap === 1) {
              yoyGrowthPct = Number((((reportedIncome - prevInc) / prevInc) * 100).toFixed(1));
              annualizedGrowthPct = yoyGrowthPct;
            } else {
              annualizedGrowthPct = Number((((Math.pow(reportedIncome / prevInc, 1 / yearGap) - 1)) * 100).toFixed(1));
            }
          }
        }
        return {
          ...r,
          retirement_401k_roth: emp401kRoth,
          reported_income: reportedIncome,
          true_gross_income: trueGross,
          total_tax: totalTax,
          after_tax_cash: afterTaxCash,
          personal_retirement_total: personalRetirement,
          effective_fed_rate: reportedIncome > 0 ? Number(((fedTax / reportedIncome) * 100).toFixed(1)) : 0,
          effective_total_rate: trueGross > 0 ? Number(((totalTax / trueGross) * 100).toFixed(1)) : 0,
          personal_retirement_rate: trueGross > 0 ? Number(((personalRetirement / trueGross) * 100).toFixed(1)) : 0,
          yoy_growth_pct: yoyGrowthPct,
          annualized_growth_pct: annualizedGrowthPct,
          year_gap: yearGap
        };
      });
      const latest = enrichedAsc[enrichedAsc.length - 1] || null;
      const earliest = enrichedAsc[0] || null;
      const totalCareerIncome = Number(enrichedAsc.reduce((s, r) => s + r.true_gross_income, 0).toFixed(2));
      const totalCareerTaxes = Number(enrichedAsc.reduce((s, r) => s + r.total_tax, 0).toFixed(2));
      const totalCareerRetirement = Number(enrichedAsc.reduce((s, r) => s + r.personal_retirement_total, 0).toFixed(2));
      return {
        returns: [...enrichedAsc].reverse(),
        timeline: enrichedAsc,
        summary: {
          yearsCount: enrichedAsc.length,
          earliestYear: earliest?.tax_year || null,
          latestYear: latest?.tax_year || null,
          latestReportedIncome: latest?.reported_income || 0,
          latestTrueGross: latest?.true_gross_income || 0,
          latestYoyGrowthPct: latest?.yoy_growth_pct ?? null,
          latestAnnualizedGrowthPct: latest?.annualized_growth_pct ?? null,
          latestEffectiveFedRate: latest?.effective_fed_rate || 0,
          latestEffectiveTotalRate: latest?.effective_total_rate || 0,
          latestAfterTaxCash: latest?.after_tax_cash || 0,
          latestPersonalRetirement: latest?.personal_retirement_total || 0,
          totalCareerIncome,
          totalCareerTaxes,
          totalCareerRetirement,
          avgEffectiveTotalRate: totalCareerIncome > 0 ? Number(((totalCareerTaxes / totalCareerIncome) * 100).toFixed(1)) : 0
        }
      };
    };

    const sanitizeTaxRow = (raw) => {
      const year = Number(typeof raw.tax_year === 'string' ? raw.tax_year.trim() : raw.tax_year);
      if (!Number.isInteger(year) || year < 2000 || year > 2050) throw new Error('Enter a valid 4-digit integer tax year.');
      const parseNum = (v, signed = false) => {
        if (v === undefined || v === null || v === '') return 0;
        const c = typeof v === 'string' ? v.replace(/[$,\s]/g, '') : v;
        const n = Number(c);
        if (!Number.isFinite(n)) return 0;
        return Number((signed ? n : Math.max(0, n)).toFixed(2));
      };
      const p1W = parseNum(raw.partner1_wages);
      const p2W = parseNum(raw.partner2_wages);
      const wagesTotal = parseNum(raw.wages_total) > 0 ? parseNum(raw.wages_total) : Number((p1W + p2W).toFixed(2));
      const hasAgi = raw.agi !== undefined && raw.agi !== null && String(raw.agi).trim() !== '';
      const parsedAgi = parseNum(raw.agi, true);
      const agi = (hasAgi && parsedAgi !== 0) ? parsedAgi : wagesTotal;
      const stRaw = String(raw.filing_status || '').trim().toUpperCase();
      const filing_status = stRaw === 'SINGLE' ? 'Single' : (stRaw === 'MFS' ? 'MFS' : (stRaw === 'HOH' ? 'HOH' : 'MFJ'));
      return {
        tax_year: year,
        filing_status,
        wages_total: wagesTotal,
        partner1_wages: p1W,
        partner2_wages: p2W,
        agi,
        taxable_income: parseNum(raw.taxable_income),
        federal_tax: parseNum(raw.federal_tax),
        state_local_tax: parseNum(raw.state_local_tax),
        fica_tax: parseNum(raw.fica_tax),
        retirement_401k_employee: parseNum(raw.retirement_401k_employee),
        retirement_401k_roth: parseNum(raw.retirement_401k_roth),
        hsa_contributions: parseNum(raw.hsa_contributions),
        rsu_income: parseNum(raw.rsu_income),
        federal_refund_or_owed: parseNum(raw.federal_refund_or_owed, true),
        notes: String(raw.notes || '').trim().slice(0, 140),
        updated_at: nowIso()
      };
    };

    if (pathname === '/api/tax-returns' && method === 'GET') {
      return computeTaxAnalytics(store.tax_returns);
    }
    if (pathname === '/api/tax-returns' && method === 'POST') {
      const clean = sanitizeTaxRow(body);
      const editId = body.edit_id ? Number(body.edit_id) : null;
      if (editId) {
        const prevRow = store.tax_returns.find((r) => Number(r.id) === editId);
        if (prevRow && Number(prevRow.tax_year) !== clean.tax_year) {
          if (store.tax_returns.some((r) => Number(r.tax_year) === clean.tax_year && Number(r.id) !== editId)) {
            throw new Error(`Tax year ${clean.tax_year} already exists.`);
          }
          store.tax_returns = store.tax_returns.filter((r) => Number(r.id) !== editId);
        }
      }
      const existing = store.tax_returns.find((r) => Number(r.tax_year) === clean.tax_year);
      const rec = { id: existing ? existing.id : nextId(store.tax_returns), ...clean };
      store.tax_returns = [...store.tax_returns.filter((r) => Number(r.tax_year) !== clean.tax_year), rec];
      await saveMetaList('tax_returns', store.tax_returns);
      return { ...computeTaxAnalytics(store.tax_returns), message: `Saved ${clean.tax_year} tax return.` };
    }
    if (pathname === '/api/tax-returns/bulk' && method === 'POST') {
      const rows = Array.isArray(body.rows) ? body.rows : [];
      const staged = [];
      for (const row of rows) {
        if (row.skip) continue;
        staged.push(sanitizeTaxRow(row));
      }
      if (staged.length === 0) throw new Error('No valid tax return rows provided.');
      let nextList = [...store.tax_returns];
      for (const clean of staged) {
        const existing = nextList.find((r) => Number(r.tax_year) === clean.tax_year);
        const rec = { id: existing ? existing.id : nextId(nextList), ...clean };
        nextList = [...nextList.filter((r) => Number(r.tax_year) !== clean.tax_year), rec];
      }
      store.tax_returns = nextList;
      await saveMetaList('tax_returns', store.tax_returns);
      return { ...computeTaxAnalytics(store.tax_returns), saved_count: staged.length, message: `Imported ${staged.length} tax year(s).` };
    }
    const taxDelMatch = pathname.match(/^\/api\/tax-returns\/(\d+)$/);
    if (taxDelMatch && method === 'DELETE') {
      const delId = Number(taxDelMatch[1]);
      store.tax_returns = store.tax_returns.filter((r) => Number(r.id) !== delId);
      await saveMetaList('tax_returns', store.tax_returns);
      return { ...computeTaxAnalytics(store.tax_returns), message: 'Tax return deleted.' };
    }
    if (pathname === '/api/tax-returns/parse-pdf' && method === 'POST') {
      let text = String(body.text || '');
      if (body.pdf_base64 && text.trim().length < 25 && window.extractPdfTextClientSide) {
        const ext = await window.extractPdfTextClientSide(body.pdf_base64, body.filename || 'tax.pdf');
        if (ext?.text) text = ext.text;
      }
      return window.parseTaxTextClientSide ? window.parseTaxTextClientSide(text, body.filename || '') : { fields: {}, detected_fields_count: 0, needs_ocr: true };
    }
    if (pathname === '/api/tax-returns/parse-batch' && method === 'POST') {
      const files = Array.isArray(body.files) ? body.files : [];
      const parsedDocs = files.map((f) => ({
        filename: f.filename || 'Document',
        ...(window.parseTaxTextClientSide ? window.parseTaxTextClientSide(f.text || '', f.filename || '') : { fields: {}, detected_fields_count: 0 })
      }));
      return { rows: window.mergeTaxDocsClientSide ? window.mergeTaxDocsClientSide(parsedDocs) : [], parsed_docs: parsedDocs };
    }

    // Full Backup Export & Atomic Batched Import (Local SQLite -> Firestore migration!)
    if (pathname === '/api/backup/export' && method === 'GET') {
      const safeSettings = { ...store.settings, gemini_api_key: '' };
      return {
        exported_at: nowIso(),
        categories: store.categories,
        settings: safeSettings,
        accounts: store.accounts,
        rules: store.rules,
        statements: store.statements,
        transactions: store.transactions,
        receipts: store.receipts,
        recommendations: store.recommendations,
        preferences: store.preferences,
        sync_logs: store.sync_logs,
        tax_returns: store.tax_returns
      };
    }

    if (pathname === '/api/backup/import' && method === 'POST') {
      const cleanJson = (obj) => JSON.parse(JSON.stringify(obj));
      const nextCategories = Array.isArray(body.categories) && body.categories.length ? cleanJson(body.categories) : store.categories;
      let nextSettings = { ...store.settings };
      if (body.settings && typeof body.settings === 'object') {
        const incoming = cleanJson(body.settings);
        for (const [k, v] of Object.entries(incoming)) {
          if (['values', 'updated_at', 'session_secret', 'session_token_version'].includes(k)) continue;
          if (k === 'gemini_api_key' && (!v || String(v).startsWith('••••'))) continue;
          nextSettings[k] = String(v ?? '');
        }
      }
      const nextAccounts = Array.isArray(body.accounts) && body.accounts.length ? cleanJson(body.accounts) : store.accounts;
      const nextRules = Array.isArray(body.rules) ? cleanJson(body.rules) : store.rules;
      const nextStatements = Array.isArray(body.statements) ? cleanJson(body.statements) : store.statements;
      const nextTransactions = Array.isArray(body.transactions) ? cleanJson(body.transactions) : store.transactions;
      const nextRecommendations = Array.isArray(body.recommendations) ? cleanJson(body.recommendations) : store.recommendations;
      const nextPreferences = Array.isArray(body.preferences) ? cleanJson(body.preferences) : store.preferences;
      const nextSyncLogs = Array.isArray(body.sync_logs) ? cleanJson(body.sync_logs) : store.sync_logs;
      const nextTaxReturns = Array.isArray(body.tax_returns) ? cleanJson(body.tax_returns) : store.tax_returns;

      const sanitizeReceipt = (r, idx) => ({
        id: r.id != null ? r.id : (idx + 1),
        transaction_id: r.transaction_id != null ? r.transaction_id : null,
        merchant: String(r.merchant || 'Store Receipt').trim().slice(0, 200) || 'Store Receipt',
        receipt_date: r.receipt_date != null ? String(r.receipt_date).slice(0, 32) : null,
        total_amount: r.total_amount != null && Number.isFinite(Number(r.total_amount)) ? Number(r.total_amount) : null,
        tax_amount: r.tax_amount != null && Number.isFinite(Number(r.tax_amount)) ? Number(r.tax_amount) : null,
        filename: r.filename != null ? String(r.filename).slice(0, 255) : null,
        status: r.status === 'matched' || r.status === 'pending' ? r.status : (r.transaction_id ? 'matched' : 'pending'),
        vendor_slug: r.vendor_slug != null ? String(r.vendor_slug).slice(0, 64) : null,
        order_id: r.order_id != null ? String(r.order_id).slice(0, 128) : null,
        items: Array.isArray(r.items) ? cleanJson(r.items.slice(0, 500)) : [],
        updated_at: nowIso()
      });
      const sanitizedReceipts = (Array.isArray(body.receipts) ? body.receipts : store.receipts).map(sanitizeReceipt);

      // Prepare chunked atomic Firestore writeBatch operations (including deleting stale tx_months & receipts!)
      const ops = [];
      const ts = nowIso();
      ops.push({ type: 'set', ref: metaRef('categories'), data: { items: nextCategories, updated_at: ts } });
      ops.push({ type: 'set', ref: metaRef('settings'), data: { ...nextSettings, updated_at: ts } });
      ops.push({ type: 'set', ref: metaRef('accounts'), data: { items: nextAccounts, updated_at: ts } });
      ops.push({ type: 'set', ref: metaRef('rules'), data: { items: nextRules, updated_at: ts } });
      ops.push({ type: 'set', ref: metaRef('statements'), data: { items: nextStatements, updated_at: ts } });
      ops.push({ type: 'set', ref: metaRef('recommendations'), data: { items: nextRecommendations, updated_at: ts } });
      ops.push({ type: 'set', ref: metaRef('preferences'), data: { items: nextPreferences, updated_at: ts } });
      ops.push({ type: 'set', ref: metaRef('sync_logs'), data: { items: nextSyncLogs, updated_at: ts } });
      ops.push({ type: 'set', ref: metaRef('tax_returns'), data: { items: nextTaxReturns, updated_at: ts } });

      const byMonth = new Map();
      for (const t of nextTransactions) {
        const raw = String(t.tx_date || '').slice(0, 7);
        const mk = /^\d{4}-\d{2}$/.test(raw) ? raw : 'unknown';
        if (!byMonth.has(mk)) byMonth.set(mk, []);
        byMonth.get(mk).push(t);
      }
      const existingMonthsSnap = await getDocs(collection(db, 'households', HOUSEHOLD_ID, 'tx_months'));
      existingMonthsSnap.forEach((d) => {
        if (!byMonth.has(d.id)) ops.push({ type: 'delete', ref: d.ref });
      });
      for (const [mk, items] of byMonth.entries()) {
        ops.push({ type: 'set', ref: monthRef(mk), data: { month: mk, items, updated_at: ts } });
      }

      const incomingRecIds = new Set();
      for (let i = 0; i < sanitizedReceipts.length; i++) {
        const cleanRec = sanitizedReceipts[i];
        const rid = String(cleanRec.id || (i + 1)).slice(0, 128);
        incomingRecIds.add(rid);
        ops.push({ type: 'set', ref: doc(db, 'households', HOUSEHOLD_ID, 'receipts', rid), data: cleanRec });
      }
      const existingRecsSnap = await getDocs(collection(db, 'households', HOUSEHOLD_ID, 'receipts'));
      existingRecsSnap.forEach((d) => {
        if (!incomingRecIds.has(d.id)) ops.push({ type: 'delete', ref: d.ref });
      });

      for (let i = 0; i < ops.length; i += 400) {
        const batch = writeBatch(db);
        for (const op of ops.slice(i, i + 400)) {
          if (op.type === 'delete') batch.delete(op.ref);
          else batch.set(op.ref, op.data);
        }
        await batch.commit();
      }

      // Commit to in-memory store ONLY after Firestore writeBatch succeeds
      store.categories = nextCategories;
      store.settings = nextSettings;
      store.accounts = nextAccounts;
      store.rules = nextRules;
      store.statements = nextStatements;
      store.transactions = nextTransactions;
      store.recommendations = nextRecommendations;
      store.preferences = nextPreferences;
      store.sync_logs = nextSyncLogs;
      store.tax_returns = nextTaxReturns;
      store.receipts = sanitizedReceipts;
      return { message: `Imported ${nextTransactions.length} transactions, ${sanitizedReceipts.length} receipts, ${nextAccounts.length} accounts, and ${nextTaxReturns.length} tax returns into Firestore!` };
    }

    throw new Error(`Unsupported endpoint in Firebase mode: ${method} ${pathname}`);
  }

  window.HearthFirebaseBackend = {
    isFirebaseMode: true,
    handleApi,
    signInWithGoogle,
    signOut: () => signOut(auth)
  };
  return window.HearthFirebaseBackend;
  })();
}
