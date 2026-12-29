/* ==========================================================================
   HEARTH APP CONTROLLER
   Core state, auth, navigation/sub-tabs, date-grouped Transactions ledger,
   Summary rail + CSV export, Slide-over Transaction & Account Drawers,
   Import & Receipts, Merchants & Rules, Advice, Settings, and Drilldown.
   ========================================================================== */

const state = {
  authenticated: false,
  firebaseMode: false,
  currentUser: null,
  activeTab: 'dashboard',
  selectedMonth: '',
  activePartner: 'Joint',
  dashboard: null,
  categories: [],
  rules: [],
  transactions: [], // alias for periodTransactions (unfiltered for Dashboard & Reports)
  periodTransactions: [],
  ledgerTransactions: [], // filtered for Transactions view only
  allTransactions: [],
  filteredTransactions: [],
  lastSummaryExportRows: [],
  txDisplayLimit: 120,
  selectedTxId: null,
  selectedAccountSlug: null,

  // View sub-tabs & UI preferences
  reportsSubtab: 'cashflow',
  reportsCashflowChartMode: 'sankey',
  reportsSpendingMode: 'donut',
  reportsSpendingCategoryId: null,
  reportsShowAllCategories: false,
  taxReturnsData: null,
  taxChartMode: 'income_taxes',
  taxBulkRows: [],
  taxBulkQueue: [],
  taxBulkWorkerActive: false,
  taxBulkScanning: false,
  taxEditingMeta: { taxable_income: 0, retirement_401k_roth: 0 },
  taxCamera: { mode: 'single', stream: null, capturedCount: 0, reqId: 0 },
  budgetSubtab: 'budget',
  budgetSummaryTab: 'summary',
  collapsedBudgetGroups: { transfers: true },
  accountsTimeframe: '6m',
  accountsIncludeEscrow: true,
  accountsSummaryMode: 'totals',
  collapsedAccountGroups: {},

  // Secondary modules & modal stack
  vendors: [],
  vendorsFiltered: [],
  vendorSyncList: [],
  previewRows: [],
  previewFilename: '',
  previewPdfBase64: null,
  extractorSnippets: {},
  bulkReceiptFiles: null,
  bulkReceiptPreview: null,
  advisorData: null,
  aiBudgetPlan: null,
  drilldown: null,
  drilldownActiveRows: [],
  dialogStack: []
};

const VIEW_META = {
  dashboard: { title: 'Dashboard', showMonth: true },
  accounts: { title: 'Accounts', showMonth: false },
  transactions: { title: 'Transactions', showMonth: true },
  reports: {
    title: 'Reports',
    showMonth: true,
    subtabs: [
      { id: 'cashflow', label: 'Cash Flow' },
      { id: 'spending', label: 'Spending' },
      { id: 'income', label: 'Income' },
      { id: 'taxes', label: 'Tax Returns' }
    ]
  },
  budget: {
    title: 'Budget',
    showMonth: true,
    subtabs: [
      { id: 'budget', label: 'Budget' },
      { id: 'forecast', label: 'Forecast' },
      { id: 'bridge', label: 'Bridge Plan' }
    ]
  },
  goals: { title: 'Goals', showMonth: false },
  upload: { title: 'Import & Receipts', showMonth: false },
  vendors: { title: 'Merchants & Rules', showMonth: false },
  advisor: { title: 'Advice', showMonth: false },
  settings: { title: 'Settings', showMonth: false }
};

const SVG_MOON = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`;
const SVG_SUN = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>`;
const SVG_CHEVRON = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>`;

/* ==========================================================================
   FORMATTERS & HELPERS
   ========================================================================== */
function fmtCurrency(val) {
  const num = Number(val || 0);
  return num.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
}
window.fmtCurrency = fmtCurrency;

function fmtCurrencyExact(val) {
  const num = Number(val || 0);
  return num.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
window.fmtCurrencyExact = fmtCurrencyExact;

function fmtPrettyDate(isoDate) {
  if (!isoDate) return '';
  const d = new Date(isoDate + 'T12:00:00');
  if (isNaN(d.getTime())) return isoDate;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}
window.fmtPrettyDate = fmtPrettyDate;

function fmtLongDate(isoDate) {
  if (!isoDate) return 'Unknown Date';
  const d = new Date(isoDate + 'T12:00:00');
  if (isNaN(d.getTime())) return isoDate;
  return d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
window.escapeHtml = escapeHtml;

function debounce(fn, ms) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}

function syncThemeButtons(isDark) {
  const svg = isDark ? SVG_SUN : SVG_MOON;
  const label = isDark ? 'Switch to light theme' : 'Switch to dark theme';
  ['themeToggleBtn', 'mobileThemeToggleBtn'].forEach(id => {
    const btn = document.getElementById(id);
    if (btn) {
      btn.innerHTML = svg;
      btn.setAttribute('aria-label', label);
      btn.setAttribute('title', label);
    }
  });
}

window.toggleThemeMode = () => {
  const isDark = document.body.classList.toggle('dark-theme');
  localStorage.setItem('hearth_theme', isDark ? 'dark' : 'light');
  syncThemeButtons(isDark);
  rerenderActiveView();
};

window.toggleSidebarCollapse = () => {
  const collapsed = document.body.classList.toggle('sidebar-collapsed');
  localStorage.setItem('hearth_sidebar_collapsed', collapsed ? '1' : '0');
};

window.focusTransactionSearch = () => {
  switchTab('transactions');
  setTimeout(() => document.getElementById('txSearchInput')?.focus(), 80);
};

window.openAddTransactionModal = (initialMode = 'chooser') => {
  const mode = typeof initialMode === 'string' ? initialMode : 'chooser';
  const errEl = document.getElementById('addTxErrorMsg');
  if (errEl) errEl.style.display = 'none';
  const qrErr = document.getElementById('quickReceiptErrorMsg');
  if (qrErr) qrErr.style.display = 'none';
  const addDate = document.getElementById('addTxDate');
  if (addDate && !addDate.value) addDate.value = new Date().toISOString().slice(0, 10);
  resetQuickReceiptState();
  setAddModalMode(mode);
  const modal = document.getElementById('addTxModal');
  modal?.classList.add('open');
  openDialogLayer('addTxModal', closeAddTransactionModal);
  if (mode === 'manual') document.getElementById('addTxMerchant')?.focus();
};

function setAddModalMode(mode = 'chooser') {
  const chooser = document.getElementById('addChooserPane');
  const switchWrap = document.getElementById('addModeSwitchWrap');
  const manualPane = document.getElementById('addManualPane');
  const receiptPane = document.getElementById('addReceiptPane');
  const titleEl = document.getElementById('addTxModalTitle');
  const isChooser = mode === 'chooser';
  const isManual = mode === 'manual';
  const isReceipt = mode === 'receipt';
  if (chooser) chooser.style.display = isChooser ? 'block' : 'none';
  if (switchWrap) switchWrap.style.display = isChooser ? 'none' : 'block';
  if (manualPane) manualPane.style.display = isManual ? 'block' : 'none';
  if (receiptPane) receiptPane.style.display = isReceipt ? 'block' : 'none';
  if (titleEl) {
    titleEl.textContent = isChooser ? 'Add' : (isManual ? 'Add transaction' : 'Upload receipt');
  }
  document.querySelectorAll('#addModalModeControl .segmented-btn').forEach(btn => {
    const active = btn.dataset.addMode === mode;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
  });
}

function closeAddTransactionModal() {
  document.getElementById('addTxModal')?.classList.remove('open');
  closeDialogLayer('addTxModal');
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function escCsvCell(v) {
  let str = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(str)) str = `'${str}`;
  return `"${str.replace(/"/g, '""')}"`;
}

/* ---------- Layered Dialog Stack & Keyboard Focus Trap ---------- */
function getFocusableIn(container) {
  if (!container) return [];
  return Array.from(container.querySelectorAll(
    'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
  )).filter(el => el.offsetParent !== null || el.getClientRects().length > 0);
}

function openDialogLayer(id, closeFn) {
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  state.dialogStack = state.dialogStack.filter(item => item.id !== id);
  state.dialogStack.push({ id, closeFn, opener });
}

function closeDialogLayer(id) {
  const idx = state.dialogStack.findIndex(item => item.id === id);
  if (idx === -1) return;
  const [entry] = state.dialogStack.splice(idx, 1);
  if (state.dialogStack.length === 0 && entry.opener && document.contains(entry.opener)) {
    try { entry.opener.focus(); } catch { /* ignore */ }
  }
}

function showToast(msg, opts = {}) {
  const container = document.getElementById('toastContainer');
  if (!container) return;
  const el = document.createElement('div');
  const variant = opts.variant || 'info';
  el.className = `toast toast-${variant}`;
  const textSpan = document.createElement('span');
  textSpan.textContent = msg;
  el.appendChild(textSpan);

  let dismissed = false;
  const dismiss = () => {
    if (dismissed) return;
    dismissed = true;
    el.remove();
  };

  if (opts.actionLabel && typeof opts.onAction === 'function') {
    const actionBtn = document.createElement('button');
    actionBtn.type = 'button';
    actionBtn.className = 'toast-action-btn';
    actionBtn.textContent = opts.actionLabel;
    actionBtn.addEventListener('click', async () => {
      actionBtn.disabled = true;
      actionBtn.textContent = 'Restoring...';
      try {
        await opts.onAction();
      } catch (err) {
        showToast(`Undo failed: ${err.message}`, { variant: 'error' });
      } finally {
        dismiss();
      }
    });
    el.appendChild(actionBtn);
  }

  container.appendChild(el);
  setTimeout(dismiss, opts.duration || (opts.actionLabel ? 6200 : 3800));
}

async function withButtonLoading(btnOrId, loadingLabel, fn) {
  const btn = typeof btnOrId === 'string' ? document.getElementById(btnOrId) : btnOrId;
  const prevHtml = btn ? btn.innerHTML : '';
  const prevDisabled = btn ? btn.disabled : false;
  if (btn) {
    btn.disabled = true;
    btn.classList.add('is-loading');
    if (loadingLabel) btn.textContent = loadingLabel;
  }
  try {
    return await fn();
  } finally {
    if (btn) {
      btn.disabled = prevDisabled;
      btn.classList.remove('is-loading');
      btn.innerHTML = prevHtml;
    }
  }
}

function confirmAction({ title = 'Confirm action', message = '', confirmLabel = 'Confirm', danger = true } = {}) {
  const modal = document.getElementById('confirmActionModal');
  if (!modal) return Promise.resolve(window.confirm(message || title));
  return new Promise((resolve) => {
    const titleEl = document.getElementById('confirmActionTitle');
    const msgEl = document.getElementById('confirmActionMessage');
    const okBtn = document.getElementById('confirmActionOkBtn');
    const cancelBtn = document.getElementById('confirmActionCancelBtn');
    const closeBtn = document.getElementById('closeConfirmActionBtn');

    if (titleEl) titleEl.textContent = title;
    if (msgEl) msgEl.textContent = message;
    if (okBtn) {
      okBtn.textContent = confirmLabel;
      okBtn.className = danger ? 'btn btn-danger-solid' : 'btn';
    }

    let settled = false;
    const cleanup = (result) => {
      if (settled) return;
      settled = true;
      modal.classList.remove('open');
      okBtn?.removeEventListener('click', onOk);
      cancelBtn?.removeEventListener('click', onCancel);
      closeBtn?.removeEventListener('click', onCancel);
      modal.removeEventListener('click', onBackdrop);
      closeDialogLayer('confirmActionModal');
      resolve(result);
    };
    const onOk = () => cleanup(true);
    const onCancel = () => cleanup(false);
    const onBackdrop = (e) => { if (e.target === modal) cleanup(false); };

    okBtn?.addEventListener('click', onOk);
    cancelBtn?.addEventListener('click', onCancel);
    closeBtn?.addEventListener('click', onCancel);
    modal.addEventListener('click', onBackdrop);
    modal.classList.add('open');
    openDialogLayer('confirmActionModal', () => cleanup(false));
    okBtn?.focus();
  });
}
window.confirmAction = confirmAction;

/* ==========================================================================
   API CLIENT & AUTH
   ========================================================================== */
function isFirebaseHost() {
  return /(^|\.)(firebaseapp\.com|web\.app)$/i.test(window.location.hostname)
    || /(?:^|[?&])firebase-mode=1(?:&|$)/.test(window.location.search)
    || window.HEARTH_USE_FIREBASE === true;
}

async function waitForFirebaseBackendIfNeeded() {
  if (!isFirebaseHost()) return null;
  if (window.HearthFirebaseBackend) return window.HearthFirebaseBackend;
  if (window.HearthFirebaseReadyPromise) {
    try {
      const fb = await window.HearthFirebaseReadyPromise;
      if (fb) return fb;
    } catch (err) {
      throw new Error(`Could not initialize Firebase services: ${err?.message || 'network unavailable'}.`);
    }
  }
  for (let i = 0; i < 120 && !window.HearthFirebaseBackend; i++) {
    if (window.HearthFirebaseReadyPromise) {
      try {
        const fb = await window.HearthFirebaseReadyPromise;
        if (fb) return fb;
      } catch (err) {
        throw new Error(`Could not initialize Firebase services: ${err?.message || 'network unavailable'}.`);
      }
    }
    await new Promise(r => setTimeout(r, 50));
  }
  if (!window.HearthFirebaseBackend) {
    throw new Error('Firebase backend failed to load. Check your connection and reload the page.');
  }
  return window.HearthFirebaseBackend;
}

async function api(url, options = {}) {
  const fb = await waitForFirebaseBackendIfNeeded();
  if (fb) return fb.handleApi(url, options);
  let res;
  try {
    const mergedHeaders = { 'Content-Type': 'application/json', ...(options.headers || {}) };
    res = await fetch(url, {
      ...options,
      headers: mergedHeaders
    });
  } catch {
    throw new Error('Unable to reach Hearth server. Check your connection.');
  }
  const contentType = res.headers.get('content-type') || '';
  const rawText = await res.text();
  let data = {};
  if (rawText) {
    const looksHtml = /text\/html/i.test(contentType) || /^\s*</.test(rawText);
    if (looksHtml) {
      throw new Error(`Unexpected HTML response from server (${res.status}). Check your connection or sign in again.`);
    }
    try {
      data = JSON.parse(rawText);
    } catch {
      if (!res.ok) throw new Error(`Server error (${res.status}).`);
      throw new Error('Received invalid JSON from server.');
    }
  }
  if (res.status === 401 && !url.startsWith('/api/auth/')) {
    showAuthGate();
    throw new Error(data.error || 'Session expired. Please sign in.');
  }
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function resetAppState() {
  closeTaxCamera();
  closeSlideover();
  closeDrilldown();
  closeTaxBulkModal();
  closeTaxReturnModal();
  closeAddTransactionModal();
  closeFeedbackModal();
  closeMobileMenu();

  state.currentUser = null;
  state.dashboard = null;
  state.categories = [];
  state.rules = [];
  state.transactions = [];
  state.periodTransactions = [];
  state.ledgerTransactions = [];
  state.allTransactions = [];
  state.filteredTransactions = [];
  state.lastSummaryExportRows = [];
  state.taxReturnsData = null;
  state.taxBulkRows = [];
  state.taxBulkQueue = [];
  state.vendors = [];
  state.vendorsFiltered = [];
  state.vendorSyncList = [];
  state.previewRows = [];
  state.bulkReceiptFiles = null;
  state.bulkReceiptPreview = null;
  state.advisorData = null;
  state.aiBudgetPlan = null;
  state.drilldown = null;
  state.drilldownActiveRows = [];
  state.selectedTxId = null;
  state.selectedAccountSlug = null;

  ['dashNetWorthCard', 'dashRecentTxCard', 'dashCashflowCard', 'dashBudgetCard',
   'dashTopCategoriesCard', 'dashGoalsSnapshotCard', 'accountsNetWorthHero',
   'accountsGroupsList', 'accountsSummaryRail', 'transactionsGroupedBody',
   'transactionsSummaryRail', 'vendorsTableBody', 'rulesTableBody',
   'advisorRecsList', 'settingsBudgetsList', 'reportsTaxTableCard'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.innerHTML = '';
  });
}

function showAuthGate(errorText = '') {
  const wasAuthed = state.authenticated;
  state.authenticated = false;
  if (wasAuthed) resetAppState();
  else closeTaxCamera();
  document.getElementById('authGateOverlay').style.display = 'flex';
  document.getElementById('appShell').style.display = 'none';
  const errEl = document.getElementById('loginErrorMsg');
  if (errEl) {
    if (errorText) {
      errEl.textContent = errorText;
      errEl.style.display = 'block';
    } else {
      errEl.style.display = 'none';
    }
  }
}

function unlockAppShell(user) {
  state.authenticated = true;
  state.currentUser = user;
  document.getElementById('authGateOverlay').style.display = 'none';
  document.getElementById('appShell').style.display = 'block';
  const firstName = (user.display_name || 'Member').split(' ')[0];
  const badgeEl = document.getElementById('loggedInUserBadge');
  if (badgeEl) badgeEl.textContent = user.display_name || firstName;
  const avatarEl = document.getElementById('sidebarAvatarInitials');
  if (avatarEl) avatarEl.textContent = firstName.slice(0, 2).toUpperCase();
  if (user.role === 'Partner 1' || user.role === 'Partner 2') {
    state.activePartner = user.role;
    const pSel = document.getElementById('activePartnerSelector');
    if (pSel) pSel.value = user.role;
    const addM = document.getElementById('addTxMember');
    if (addM) addM.value = user.role;
    const impM = document.getElementById('importMember');
    if (impM) impM.value = user.role;
  }
}

let googleGsiLoaded = false;
function initGoogleSignInButton(clientId) {
  if (state.firebaseMode || !clientId || clientId.length < 15) return;
  if (!googleGsiLoaded && !window.google?.accounts?.id) {
    googleGsiLoaded = true;
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.defer = true;
    document.head.appendChild(s);
  }
  let attempts = 0;
  const tryRender = () => {
    if (window.google?.accounts?.id) {
      window.google.accounts.id.initialize({ client_id: clientId, callback: handleGoogleCredentialResponse });
      const wrap = document.getElementById('googleSignInWrap');
      if (wrap) wrap.style.display = 'flex';
      const target = document.getElementById('googleSignInBtn');
      if (target) {
        target.innerHTML = '';
        window.google.accounts.id.renderButton(
          target,
          { theme: 'outline', size: 'large', width: 320, text: 'signin_with' }
        );
      }
    } else if (attempts < 15) {
      attempts += 1;
      setTimeout(tryRender, 400);
    }
  };
  tryRender();
}

async function handleGoogleCredentialResponse(response) {
  try {
    const res = await api('/api/auth/google', { method: 'POST', body: JSON.stringify({ credential: response.credential }) });
    unlockAppShell(res.user);
    showToast(`Signed in as ${res.user.display_name}.`, { variant: 'success' });
    await loadCategoriesAndRules();
    await loadDashboard();
  } catch (err) {
    showAuthGate(err.message);
  }
}

window.handleFirebaseGoogleSignIn = async () => {
  const errEl = document.getElementById('loginErrorMsg');
  if (errEl) errEl.style.display = 'none';
  try {
    const fb = await waitForFirebaseBackendIfNeeded();
    if (!fb) throw new Error('Firebase Auth is still loading.');
    const user = await fb.signInWithGoogle();
    unlockAppShell(user);
    showToast(`Signed in as ${user.display_name}.`, { variant: 'success' });
    await loadCategoriesAndRules();
    await loadDashboard();
  } catch (err) {
    if (errEl) {
      errEl.textContent = err.message || 'Google Sign-In failed.';
      errEl.style.display = 'block';
    }
  }
};

async function handlePasscodeLogin() {
  const email = document.getElementById('loginEmailInput').value.trim();
  const password = document.getElementById('loginPasswordInput').value;
  const errEl = document.getElementById('loginErrorMsg');
  errEl.style.display = 'none';
  try {
    const res = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
    document.getElementById('loginPasswordInput').value = '';
    unlockAppShell(res.user);
    showToast(`Signed in as ${res.user.display_name}.`, { variant: 'success' });
    await loadCategoriesAndRules();
    await loadDashboard();
  } catch (err) {
    errEl.textContent = err.message;
    errEl.style.display = 'block';
  }
}

async function handleLogout() {
  try {
    await api('/api/auth/logout', { method: 'POST' });
    showAuthGate();
    showToast('Signed out.');
  } catch (err) {
    showToast(`Sign-out failed: ${err.message}`, { variant: 'error' });
  }
}

async function handleUpdatePasscode() {
  const curPass = document.getElementById('currentHouseholdPasscode')?.value || '';
  const newPass = document.getElementById('newHouseholdPasscode')?.value.trim() || '';
  if (newPass.length < 8) {
    showToast('Passcode must be at least 8 characters.', { variant: 'error' });
    return;
  }
  try {
    await withButtonLoading('updatePasscodeBtn', 'Updating...', async () => {
      const payload = { new_password: newPass };
      if (curPass) payload.current_password = curPass;
      const res = await api('/api/auth/password', { method: 'PUT', body: JSON.stringify(payload) });
      const curEl = document.getElementById('currentHouseholdPasscode');
      if (curEl) curEl.value = '';
      document.getElementById('newHouseholdPasscode').value = '';
      showToast(res.message || 'Passcode updated.', { variant: 'success' });
    });
  } catch (err) {
    showToast(`Could not update passcode: ${err.message}`, { variant: 'error' });
  }
}

/* ==========================================================================
   NAVIGATION, TOPBAR SUB-TABS & MOBILE SHELL
   ========================================================================== */
function syncTopbarForView(tabName) {
  const meta = VIEW_META[tabName] || { title: 'Dashboard', showMonth: true };
  const titleEl = document.getElementById('topbarTitle');
  const mobileTitleEl = document.getElementById('mobileHeaderViewLabel');
  const subtabsEl = document.getElementById('topbarSubtabs');
  const monthControls = document.getElementById('topbarMonthControls');
  const ctxActions = document.getElementById('topbarContextActions');

  let displayTitle = meta.title;
  if (tabName === 'budget' && state.dashboard) {
    displayTitle = window.HearthViews.getPeriodDisplayLabel(state.dashboard);
  }
  if (titleEl) titleEl.textContent = displayTitle;
  if (mobileTitleEl) mobileTitleEl.textContent = meta.title;
  if (monthControls) {
    const hideMonthOnTaxes = tabName === 'reports' && state.reportsSubtab === 'taxes';
    monthControls.style.display = (meta.showMonth && !hideMonthOnTaxes) ? 'inline-flex' : 'none';
  }

  // Inline sub-tabs (Monarch Reports & Budget pattern)
  if (subtabsEl) {
    if (meta.subtabs && meta.subtabs.length > 0) {
      const activeSub = tabName === 'reports' ? state.reportsSubtab : state.budgetSubtab;
      subtabsEl.style.display = 'inline-flex';
      subtabsEl.innerHTML = meta.subtabs.map(st => `
        <button type="button" role="tab" aria-selected="${st.id === activeSub}"
                class="subtab-btn ${st.id === activeSub ? 'active' : ''}"
                onclick="${tabName === 'reports' ? `switchReportsSubtab('${st.id}')` : `switchBudgetSubtab('${st.id}')`}">
          ${escapeHtml(st.label)}
        </button>
      `).join('');
    } else {
      subtabsEl.style.display = 'none';
      subtabsEl.innerHTML = '';
    }
  }

  // Contextual secondary button per view
  if (ctxActions) {
    if (tabName === 'accounts') {
      ctxActions.innerHTML = `<button type="button" class="btn btn-secondary btn-sm" onclick="openDrilldown('net_worth')">True-up all</button>`;
    } else if (tabName === 'reports' && state.reportsSubtab === 'taxes') {
      ctxActions.innerHTML = `<div style="display:flex; gap:0.45rem; align-items:center;">
        <button type="button" class="btn btn-secondary btn-sm" onclick="openTaxBulkModal()">Bulk import</button>
        <button type="button" class="btn btn-secondary btn-sm" onclick="openTaxReturnModal()">+ Add tax return</button>
      </div>`;
    } else if (tabName === 'reports' && state.reportsSubtab === 'income') {
      ctxActions.innerHTML = `<button type="button" class="btn btn-secondary btn-sm" onclick="openTaxReturnModal()">+ Add tax return data</button>`;
    } else if (tabName === 'budget' && state.budgetSubtab === 'budget') {
      ctxActions.innerHTML = `<button type="button" class="btn btn-secondary btn-sm" onclick="syncBudgetsToHistoricals()">Sync to history</button>`;
    } else if (tabName === 'goals') {
      ctxActions.innerHTML = `<button type="button" class="btn btn-secondary btn-sm" onclick="switchTab('settings')">Edit targets</button>`;
    } else {
      ctxActions.innerHTML = '';
    }
  }
}

function switchTab(tabName) {
  state.activeTab = tabName;
  document.querySelectorAll('.nav-tab[data-tab]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });
  document.querySelectorAll('#mobileBottomNav .mobile-nav-item').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.mobileTab === tabName);
  });
  document.querySelectorAll('.view-section').forEach(sec => {
    sec.classList.toggle('active', sec.id === `view-${tabName}`);
  });
  closeMobileMenu();
  syncTopbarForView(tabName);
  window.scrollTo({ top: 0, behavior: 'instant' });

  if (tabName === 'dashboard') {
    window.HearthViews.renderDashboard(state.dashboard, state);
  } else if (tabName === 'accounts') {
    window.HearthViews.renderAccounts(state.dashboard, state);
  } else if (tabName === 'transactions') {
    loadTransactions();
    loadCategoriesAndRules();
  } else if (tabName === 'reports') {
    switchReportsSubtab(state.reportsSubtab || 'cashflow');
  } else if (tabName === 'budget') {
    switchBudgetSubtab(state.budgetSubtab || 'budget');
  } else if (tabName === 'goals') {
    window.HearthViews.renderGoals(state.dashboard);
  } else if (tabName === 'vendors') {
    loadVendorsData();
    loadCategoriesAndRules();
  } else if (tabName === 'upload') {
    loadStatementsHistory();
    loadVendorSyncStatus();
  } else if (tabName === 'advisor') {
    loadAdvisor();
  } else if (tabName === 'settings') {
    loadCategoriesAndRules();
  }
}
window.switchTab = switchTab;

window.mobileSwitchTab = (tabName) => {
  switchTab(tabName);
  window.scrollTo({ top: 0, behavior: 'smooth' });
};

window.toggleMobileMenu = () => {
  const sb = document.getElementById('appSidebar');
  const bd = document.getElementById('mobileDrawerBackdrop');
  if (!sb) return;
  const open = !sb.classList.contains('mobile-open');
  sb.classList.toggle('mobile-open', open);
  if (bd) bd.classList.toggle('open', open);
  document.body.style.overflow = open ? 'hidden' : '';
};

window.closeMobileMenu = () => {
  document.getElementById('appSidebar')?.classList.remove('mobile-open');
  document.getElementById('mobileDrawerBackdrop')?.classList.remove('open');
  document.body.style.overflow = '';
};

window.switchReportsSubtab = async (subId) => {
  state.reportsSubtab = subId;
  ['cashflow', 'spending', 'income', 'taxes'].forEach(id => {
    document.getElementById(`reports-sub-${id}`)?.classList.toggle('active', id === subId);
  });
  syncTopbarForView('reports');
  window.scrollTo({ top: 0, behavior: 'instant' });
  if (subId === 'spending' || subId === 'income') {
    await ensurePeriodTransactionsLoaded();
  } else if (subId === 'taxes') {
    await loadTaxReturns();
  }
  window.HearthViews.renderReports(state.dashboard, state);
};

window.switchBudgetSubtab = async (subId) => {
  state.budgetSubtab = subId;
  ['budget', 'forecast', 'bridge'].forEach(id => {
    document.getElementById(`budget-sub-${id}`)?.classList.toggle('active', id === subId);
  });
  syncTopbarForView('budget');
  window.scrollTo({ top: 0, behavior: 'instant' });
  if (subId === 'forecast') {
    await ensureAllTransactionsLoaded();
  }
  window.HearthViews.renderBudget(state.dashboard, state);
};

window.openBudgetSubtab = (subId) => {
  state.budgetSubtab = subId;
  switchTab('budget');
};

window.openReportsSpending = () => {
  state.reportsSubtab = 'spending';
  state.reportsSpendingCategoryId = null;
  switchTab('reports');
};

window.openReportsSpendingCategory = (catId) => {
  state.reportsSubtab = 'spending';
  state.reportsSpendingCategoryId = catId;
  switchTab('reports');
};

function syncMonthStepButtons() {
  const sel = document.getElementById('monthSelector');
  const prevBtn = document.getElementById('prevMonthBtn');
  const nextBtn = document.getElementById('nextMonthBtn');
  if (!sel) return;
  if (prevBtn) prevBtn.disabled = sel.selectedIndex <= 0;
  if (nextBtn) nextBtn.disabled = sel.selectedIndex < 0 || sel.selectedIndex >= sel.options.length - 1;
}

window.stepMonth = async (delta) => {
  const sel = document.getElementById('monthSelector');
  if (!sel || sel.options.length === 0) return;
  const nextIdx = Math.max(0, Math.min(sel.options.length - 1, sel.selectedIndex + delta));
  if (nextIdx !== sel.selectedIndex) {
    sel.selectedIndex = nextIdx;
    state.selectedMonth = sel.value;
    syncMonthStepButtons();
    await loadDashboard();
    if (state.activeTab === 'transactions') await loadTransactions();
    else if (state.activeTab === 'budget' && state.budgetSubtab === 'forecast') {
      await ensureAllTransactionsLoaded();
      window.HearthViews.renderBudget(state.dashboard, state);
    }
  }
};

function rerenderActiveView() {
  if (!state.dashboard) return;
  if (state.activeTab === 'dashboard') window.HearthViews.renderDashboard(state.dashboard, state);
  else if (state.activeTab === 'accounts') window.HearthViews.renderAccounts(state.dashboard, state);
  else if (state.activeTab === 'reports') window.HearthViews.renderReports(state.dashboard, state);
  else if (state.activeTab === 'budget') window.HearthViews.renderBudget(state.dashboard, state);
  else if (state.activeTab === 'goals') window.HearthViews.renderGoals(state.dashboard);
  else if (state.activeTab === 'transactions') renderTransactionsView();
}

/* ==========================================================================
   VIEW INTERACTION HANDLERS (Accounts, Reports, Budget)
   ========================================================================== */
window.setAccountsEscrow = (incl) => {
  state.accountsIncludeEscrow = Boolean(incl);
  window.HearthViews.renderAccounts(state.dashboard, state);
};
window.setAccountsTimeframe = (tf) => {
  state.accountsTimeframe = tf;
  window.HearthViews.renderAccounts(state.dashboard, state);
};
window.setAccountsSummaryMode = (mode) => {
  state.accountsSummaryMode = mode;
  window.HearthViews.renderAccounts(state.dashboard, state);
};
window.toggleAccountGroup = (key) => {
  state.collapsedAccountGroups[key] = !state.collapsedAccountGroups[key];
  window.HearthViews.renderAccounts(state.dashboard, state);
};
window.setReportsCashflowMode = (mode) => {
  state.reportsCashflowChartMode = mode;
  window.HearthViews.renderReports(state.dashboard, state);
};
window.setReportsSpendingMode = (mode) => {
  state.reportsSpendingMode = mode;
  window.HearthViews.renderReports(state.dashboard, state);
};
window.selectReportsSpendingCategory = (catId) => {
  state.reportsSpendingCategoryId = (state.reportsSpendingCategoryId && String(state.reportsSpendingCategoryId) === String(catId))
    ? null
    : catId;
  window.HearthViews.renderReports(state.dashboard, state);
};
window.toggleReportsShowAllCategories = () => {
  state.reportsShowAllCategories = !state.reportsShowAllCategories;
  window.HearthViews.renderReports(state.dashboard, state);
};

/* ==========================================================================
   ANNUAL TAX RETURNS (2013–PRESENT) — CRUD, LOCAL PDF PRE-FILL & CSV EXPORT
   ========================================================================== */
async function loadTaxReturns() {
  try {
    state.taxReturnsData = await api('/api/tax-returns');
  } catch (err) {
    showToast(`Could not load tax returns: ${err.message}`, { variant: 'error' });
  }
}

window.setTaxChartMode = (mode) => {
  state.taxChartMode = mode;
  window.HearthViews.renderReports(state.dashboard, state);
};

window.syncTaxSpousalWagesSum = () => {
  const p1 = Number(document.getElementById('taxPartner1WagesInput')?.value || 0);
  const p2 = Number(document.getElementById('taxPartner2WagesInput')?.value || 0);
  const sum = p1 + p2;
  if (sum > 0) {
    const wagesEl = document.getElementById('taxWagesTotalInput');
    if (wagesEl) wagesEl.value = sum.toFixed(2);
  }
};

window.openTaxReturnModal = async (editYear = null, presetYear = null, presetStatus = null) => {
  if (!state.taxReturnsData) await loadTaxReturns();
  const errEl = document.getElementById('taxReturnErrorMsg');
  if (errEl) errEl.style.display = 'none';
  const st = document.getElementById('taxSingleScanStatus');
  if (st) { st.style.display = 'none'; st.textContent = ''; }

  const existing = editYear
    ? (state.taxReturnsData?.returns || []).find(r => Number(r.tax_year) === Number(editYear))
    : null;

  const setV = (id, val) => { const el = document.getElementById(id); if (el) el.value = val ?? ''; };
  const nz = (v) => (v && Number(v) !== 0) ? v : '';

  document.getElementById('taxReturnModalTitle').textContent = existing
    ? `Edit ${existing.tax_year} tax return`
    : 'Add tax return data';
  document.getElementById('deleteTaxReturnBtn').style.display = existing ? 'inline-flex' : 'none';
  setV('taxEditId', existing ? existing.id : '');

  state.taxEditingMeta = {
    taxable_income: Number(existing?.taxable_income || 0),
    retirement_401k_roth: Number(existing?.retirement_401k_roth || 0)
  };

  if (existing) {
    setV('taxYearInput', existing.tax_year);
    setV('taxStatusInput', existing.filing_status || 'MFJ');
    setV('taxWagesTotalInput', nz(existing.wages_total));
    setV('taxAgiInput', nz(existing.agi));
    setV('taxPartner1WagesInput', nz(existing.partner1_wages));
    setV('taxPartner2WagesInput', nz(existing.partner2_wages));
    setV('taxFedInput', nz(existing.federal_tax));
    setV('taxStateInput', nz(existing.state_local_tax));
    setV('taxFicaInput', nz(existing.fica_tax));
    setV('tax401kInput', nz(existing.retirement_401k_employee));
    setV('taxHsaInput', nz(existing.hsa_contributions));
    setV('taxRsuInput', nz(existing.rsu_income));
    setV('taxRefundInput', nz(existing.federal_refund_or_owed));
    setV('taxNotesInput', existing.notes || '');
  } else {
    const defaultYear = presetYear || (new Date().getFullYear() - 1);
    setV('taxYearInput', defaultYear);
    setV('taxStatusInput', presetStatus || 'MFJ');
    ['taxWagesTotalInput', 'taxAgiInput', 'taxPartner1WagesInput', 'taxPartner2WagesInput', 'taxFedInput', 'taxStateInput', 'taxFicaInput', 'tax401kInput', 'taxHsaInput', 'taxRsuInput', 'taxRefundInput', 'taxNotesInput'].forEach(id => setV(id, ''));
  }

  document.getElementById('taxReturnModal')?.classList.add('open');
  openDialogLayer('taxReturnModal', closeTaxReturnModal);
  document.getElementById('taxYearInput')?.focus();
};

window.closeTaxReturnModal = () => {
  closeTaxCamera();
  document.getElementById('taxReturnModal')?.classList.remove('open');
  const st = document.getElementById('taxSingleScanStatus');
  if (st) { st.style.display = 'none'; st.textContent = ''; }
  closeDialogLayer('taxReturnModal');
};

/* ---------- Client-Side 2013–2026 Tax Text Parser & Multi-Doc Merger ---------- */
window.parseTaxTextClientSide = (rawText = '', filename = '') => {
  const text = String(rawText || '').replace(/\r/g, '\n');
  const clean = text
    .replace(/[ \t]+/g, ' ')
    .replace(/\s+\n/g, '\n')
    .replace(/(\d),\s+(\d{3})/g, '$1,$2')
    .replace(/(\d)\.\s+(\d{2})\b/g, '$1.$2');
  const out = {};

  const parseAmt = (str) => {
    if (!str) return null;
    const cleaned = String(str).replace(/[$,\s]/g, '');
    const n = Number(cleaned);
    if (!Number.isFinite(n) || n < 0) return null;
    if (!/[.,$]/.test(str) && ((n >= 2000 && n <= 2035) || n < 100)) return null;
    return Number(n.toFixed(2));
  };

  const pickAmountFromSegment = (seg, { preferFirst = false, stopAtNextBox = false } = {}) => {
    if (!seg) return null;
    let slice = String(seg);
    if (stopAtNextBox) {
      const nextBoxIdx = slice.search(/[ \t]+(?:Box[ \t]*)?(?:2|4|6|18|19|20)\b[ \t]+(?:Federal|Social|Medicare|Local|Locality|State)\b/i);
      if (nextBoxIdx > 0) slice = slice.slice(0, nextBoxIdx);
    }
    slice = slice.replace(/\b(?:Form|Schedule|Line|Box|OMB)\s+[0-9]{1,4}[a-z]?\b/gi, ' ');
    const matches = [...slice.matchAll(/\$?([0-9]{1,3}(?:,[0-9]{3})+(?:\.[0-9]{2})?|[0-9]+\.[0-9]{2}|[0-9]{3,7})/g)];
    if (matches.length === 0) return null;
    if (preferFirst) {
      for (let i = 0; i < matches.length; i++) {
        const val = parseAmt(matches[i][0]);
        if (val !== null) return val;
      }
      return null;
    }
    for (let i = matches.length - 1; i >= 0; i--) {
      const val = parseAmt(matches[i][0]);
      if (val !== null) return val;
    }
    return null;
  };

  const firstMatchAmt = (labelPatterns, opts = {}) => {
    for (const re of labelPatterns) {
      const m = clean.match(re);
      if (!m) continue;
      const afterIdx = m.index + m[0].length;
      const nlIdx = clean.indexOf('\n', afterIdx);
      const sameLineTail = nlIdx === -1 ? clean.slice(afterIdx) : clean.slice(afterIdx, nlIdx);
      const sameLineVal = pickAmountFromSegment(sameLineTail, opts);
      if (sameLineVal !== null) return sameLineVal;
      if (nlIdx !== -1) {
        const nextNl = clean.indexOf('\n', nlIdx + 1);
        const nextLine = (nextNl === -1 ? clean.slice(nlIdx + 1) : clean.slice(nlIdx + 1, nextNl)).trim();
        if (/^\$?[0-9][0-9,]*(?:\.[0-9]{2})?$/.test(nextLine)) {
          const nextVal = parseAmt(nextLine);
          if (nextVal !== null) return nextVal;
        }
      }
    }
    return null;
  };

  const hasExplicit1040Header = /U\.S\.\s+Individual\s+Income\s+Tax\s+Return|Adjusted\s+gross\s+income|This\s+is\s+your\s+total\s+tax/i.test(clean);
  const isW2 = /Wage\s+and\s+Tax\s+Statement|Form\s+W-?2\b|Employer\s+identification\s+number|Social\s+security\s+wages/i.test(clean);
  const is1040 = hasExplicit1040Header || (!isW2 && /Form\s+1040(?:A|EZ|-SR)?\b/i.test(clean));
  const doc_type = is1040 ? '1040' : (isW2 ? 'W-2' : 'tax_doc');
  const allowW2Boxes = doc_type === 'W-2' || /Box\s*12|Box\s*14|Box\s*4|Box\s*6|Box\s*17|Box\s*19/i.test(clean);

  const fnYear = String(filename || '').match(/(?:^|[^0-9])(20(?:1[0-9]|2[0-9]))(?:[^0-9]|$)/);
  const bodyYear = clean.match(/(?:Form\s+1040(?:A|EZ|-SR)?|Wage\s+and\s+Tax\s+Statement|Tax\s+Year|U\.S\.\s+Individual\s+Income\s+Tax\s+Return|Department\s+of\s+the\s+Treasury)[^\n]{0,65}\b(20(?:1[0-9]|2[0-9]))\b/i)
    || clean.match(/\b(20(?:1[0-9]|2[0-9]))\s+(?:Form\s+1040|U\.S\.\s+Individual|Wage\s+and\s+Tax)/i);
  if (bodyYear) out.tax_year = Number(bodyYear[1]);
  else if (fnYear) out.tax_year = Number(fnYear[1]);

  const statusChecks = [
    { code: 'MFJ', marked: /(?:(?:\[?[X✓✔☑]\]?)\s*Married\s+filing\s+jointly|Married\s+filing\s+jointly\s*(?:\[?[X✓✔☑]\]?))/i, bare: /Married\s+filing\s+jointly/i },
    { code: 'MFS', marked: /(?:(?:\[?[X✓✔☑]\]?)\s*Married\s+filing\s+separately|Married\s+filing\s+separately\s*(?:\[?[X✓✔☑]\]?))/i, bare: /Married\s+filing\s+separately/i },
    { code: 'HOH', marked: /(?:(?:\[?[X✓✔☑]\]?)\s*Head\s+of\s+household|Head\s+of\s+household\s*(?:\[?[X✓✔☑]\]?))/i, bare: /Head\s+of\s+household/i },
    { code: 'Single', marked: /(?:(?:\[?[X✓✔☑]\]?)\s*Single\b|\bSingle\s*(?:\[?[X✓✔☑]\]?))/i, bare: /(?:^|\n|\s)Single(?:\s|$)/i }
  ];
  const markedHit = statusChecks.find(sc => sc.marked.test(clean));
  if (markedHit) {
    out.filing_status = markedHit.code;
  } else {
    const bareHits = statusChecks.filter(sc => sc.bare.test(clean));
    if (bareHits.length === 1) out.filing_status = bareHits[0].code;
  }

  const wages1040 = firstMatchAmt([
    /(?:^|\n)[ \t]*(?:Line[ \t]+)?1z\b[^\n]{0,30}(?:Add\s+lines\s+1a|Total\s+amount\s+from\s+Form\(s\)\s+W-2|Wages,\s*salaries,\s*tips)/i,
    /(?:^|\n)[ \t]*(?:Line[ \t]+)?1a\b[^\n]{0,30}(?:Total\s+amount\s+from\s+Form\(s\)\s+W-2|Wages,\s*salaries,\s*tips)/i,
    /(?:^|\n)[ \t]*(?:Line[ \t]+)?(?:1|7)\b[ \t]+Wages,\s*salaries,\s*tips/i,
    /Wages,\s*salaries,\s*tips/i
  ]);
  const wagesW2 = firstMatchAmt([
    /(?:Box\s*1\b|(?:^|\n)[ \t]*1[ \t]+Wages,\s*tips,\s*other\s+comp(?:ensation|\.)?)/i
  ], { preferFirst: true, stopAtNextBox: true });
  if (wages1040 !== null) out.wages_total = wages1040;
  else if (wagesW2 !== null) out.wages_total = wagesW2;

  const agi = firstMatchAmt([
    /This\s+is\s+your\s+adjusted\s+gross\s+income/i,
    /Adjusted\s+gross\s+income/i,
    /Line\s+(?:11|8b|37|21)\b[^\n]{0,25}(?:adjusted\s+gross|AGI)/i
  ]);
  if (agi !== null) out.agi = agi;

  const taxable = firstMatchAmt([
    /This\s+is\s+your\s+taxable\s+income/i,
    /Taxable\s+income/i,
    /Line\s+(?:15|11b|10|43|27)\b[^\n]{0,20}taxable/i
  ]);
  if (taxable !== null) out.taxable_income = taxable;

  const fedTax1040 = firstMatchAmt([
    /This\s+is\s+your\s+total\s+tax/i,
    /Line\s+(?:24|16|15|63|61)\b[^\n]{0,35}total\s+tax/i,
    /(?:^|\n)[ \t]*(?:24|16|63|61)\b[^\n]{0,45}total\s+tax/i
  ]);
  const fedTaxW2 = firstMatchAmt([
    /(?:Box\s*2\b|(?:^|\n|[ \t])2[ \t]+Federal\s+income\s+tax\s+withheld)/i
  ], { preferFirst: true, stopAtNextBox: true });
  if (fedTax1040 !== null) out.federal_tax = fedTax1040;
  else if (fedTaxW2 !== null) out.federal_tax = fedTaxW2;

  if (allowW2Boxes) {
    const ssTax = firstMatchAmt([
      /(?:Box\s*4\b|(?:^|\n|[ \t])4[ \t]+Social\s+security\s+tax\s+withheld)/i
    ], { preferFirst: true, stopAtNextBox: true });
    const medTax = firstMatchAmt([
      /(?:Box\s*6\b|(?:^|\n|[ \t])6[ \t]+Medicare\s+tax\s+withheld)/i
    ], { preferFirst: true, stopAtNextBox: true });
    if (ssTax !== null || medTax !== null) {
      out.fica_tax = Number(((ssTax || 0) + (medTax || 0)).toFixed(2));
    }

    const stateTax = firstMatchAmt([
      /(?:Box\s*17\b|(?:^|\n|[ \t])17[ \t]+State\s+income\s+tax)/i,
      /(?:State\s+income\s+tax|State\s+total\s+tax)/i
    ], { preferFirst: true, stopAtNextBox: true });
    const localTax = firstMatchAmt([
      /(?:Box\s*19\b|(?:^|\n|[ \t])19[ \t]+Local\s+income\s+tax)/i
    ], { preferFirst: true, stopAtNextBox: true });
    if (stateTax !== null || localTax !== null) {
      out.state_local_tax = Number(((stateTax || 0) + (localTax || 0)).toFixed(2));
    }

    let sumD = 0;
    let sumAA = 0;
    let sumW = 0;
    const box12Re = /(?:(?:Box[ \t]*)?12[a-d]?\b[^\n]{0,16})\b(AA|D|W)[ \t]+\$?([0-9][0-9,]*(?:\.[0-9]{2})?)/g;
    for (const m of clean.matchAll(box12Re)) {
      const code = m[1];
      const val = parseAmt(m[2]);
      if (val === null) continue;
      if (code === 'D' && val <= 45000) sumD += val;
      else if (code === 'AA' && val <= 45000) sumAA += val;
      else if (code === 'W' && val <= 15000) sumW += val;
    }
    if (sumD > 0) out.retirement_401k_employee = Number(sumD.toFixed(2));
    if (sumAA > 0) out.retirement_401k_roth = Number(sumAA.toFixed(2));
    if (sumW > 0) out.hsa_contributions = Number(sumW.toFixed(2));

    const rsu = firstMatchAmt([
      /(?:Box\s*14[^\n]{0,20})?\b(?:RSU|GSU|STOCK\s+UNIT)\b/i
    ], { preferFirst: true });
    if (rsu !== null) out.rsu_income = rsu;
  } else {
    const stateOnly = firstMatchAmt([
      /(?:State\s+income\s+tax|State\s+total\s+tax)/i
    ]);
    if (stateOnly !== null) out.state_local_tax = stateOnly;
  }

  const refund = firstMatchAmt([
    /Amount\s+you\s+want\s+refunded/i,
    /Line\s+(?:35a|34|76a|75)\b[^\n]{0,35}refund/i
  ]);
  const owed = firstMatchAmt([
    /Amount\s+you\s+owe/i,
    /Line\s+(?:37|78)\b[^\n]{0,35}owe/i
  ]);
  if (refund !== null && refund > 0) out.federal_refund_or_owed = refund;
  else if (owed !== null && owed > 0) out.federal_refund_or_owed = -owed;

  return {
    doc_type,
    fields: out,
    detected_fields_count: Object.keys(out).length,
    needs_ocr: text.trim().length < 25
  };
};

window.mergeTaxDocsClientSide = (parsedDocs = []) => {
  const groupsByYear = new Map();
  const unkeyed = [];

  for (const doc of parsedDocs) {
    const f = doc.fields || {};
    const year = f.tax_year ? Number(f.tax_year) : null;
    const fn = String(doc.filename || 'Document');
    const dt = doc.doc_type || 'tax_doc';
    if (!year) {
      unkeyed.push({
        tax_year: '',
        filing_status: f.filing_status || 'MFJ',
        wages_total: f.wages_total || 0,
        partner1_wages: f.partner1_wages || 0,
        partner2_wages: f.partner2_wages || 0,
        agi: f.agi || 0,
        taxable_income: f.taxable_income || 0,
        federal_tax: f.federal_tax || 0,
        state_local_tax: f.state_local_tax || 0,
        fica_tax: f.fica_tax || 0,
        retirement_401k_employee: f.retirement_401k_employee || 0,
        retirement_401k_roth: f.retirement_401k_roth || 0,
        hsa_contributions: f.hsa_contributions || 0,
        rsu_income: f.rsu_income || 0,
        federal_refund_or_owed: f.federal_refund_or_owed || 0,
        notes: '',
        sources: [fn],
        detected_fields_count: doc.detected_fields_count || 0,
        doc_types: [dt],
        _detected_status: f.filing_status || null,
        _w2Fingerprints: []
      });
      continue;
    }

    if (!groupsByYear.has(year)) groupsByYear.set(year, []);
    groupsByYear.get(year).push({ ...doc, filename: fn, doc_type: dt, fields: f });
  }

  const merged = [];
  for (const [year, docs] of [...groupsByYear.entries()].sort((a, b) => a[0] - b[0])) {
    const f1040 = {};
    const w2Sum = {
      wages_total: 0, partner1_wages: 0, partner2_wages: 0, federal_tax: 0,
      state_local_tax: 0, fica_tax: 0, retirement_401k_employee: 0,
      retirement_401k_roth: 0, hsa_contributions: 0, rsu_income: 0
    };
    const other = {};
    const seenW2Fingerprints = new Set();
    const sources = [];
    const docTypes = [];
    let maxDetected = 0;

    for (const d of docs) {
      const f = d.fields || {};
      sources.push(d.filename);
      docTypes.push(d.doc_type);
      maxDetected = Math.max(maxDetected, d.detected_fields_count || 0);

      if (d.doc_type === '1040') {
        if (f.filing_status && !f1040.filing_status) f1040.filing_status = f.filing_status;
        ['wages_total', 'partner1_wages', 'partner2_wages', 'agi', 'taxable_income', 'federal_tax', 'state_local_tax', 'fica_tax', 'retirement_401k_employee', 'retirement_401k_roth', 'hsa_contributions', 'rsu_income', 'federal_refund_or_owed'].forEach(k => {
          if (f[k] && Number(f[k]) !== 0 && !f1040[k]) f1040[k] = f[k];
        });
      } else if (d.doc_type === 'W-2') {
        const fp = [
          f.wages_total || 0, f.federal_tax || 0, f.fica_tax || 0,
          f.state_local_tax || 0, f.retirement_401k_employee || 0,
          f.retirement_401k_roth || 0, f.hsa_contributions || 0, f.rsu_income || 0
        ].join('|');
        if (fp !== '0|0|0|0|0|0|0|0' && seenW2Fingerprints.has(fp)) continue;
        seenW2Fingerprints.add(fp);
        Object.keys(w2Sum).forEach(k => {
          if (f[k]) w2Sum[k] = Number((w2Sum[k] + Number(f[k])).toFixed(2));
        });
        if (f.filing_status && !other.filing_status) other.filing_status = f.filing_status;
      } else {
        if (f.filing_status && !other.filing_status) other.filing_status = f.filing_status;
        ['wages_total', 'partner1_wages', 'partner2_wages', 'agi', 'taxable_income', 'federal_tax', 'state_local_tax', 'fica_tax', 'retirement_401k_employee', 'retirement_401k_roth', 'hsa_contributions', 'rsu_income', 'federal_refund_or_owed'].forEach(k => {
          if (f[k] && Number(f[k]) !== 0 && !other[k]) other[k] = f[k];
        });
      }
    }

    const detectedStatus = f1040.filing_status || other.filing_status || null;
    merged.push({
      tax_year: year,
      filing_status: detectedStatus || 'MFJ',
      wages_total: f1040.wages_total || w2Sum.wages_total || other.wages_total || 0,
      partner1_wages: f1040.partner1_wages || w2Sum.partner1_wages || other.partner1_wages || 0,
      partner2_wages: f1040.partner2_wages || w2Sum.partner2_wages || other.partner2_wages || 0,
      agi: f1040.agi || other.agi || 0,
      taxable_income: f1040.taxable_income || other.taxable_income || 0,
      federal_tax: f1040.federal_tax || w2Sum.federal_tax || other.federal_tax || 0,
      state_local_tax: f1040.state_local_tax || w2Sum.state_local_tax || other.state_local_tax || 0,
      fica_tax: w2Sum.fica_tax || f1040.fica_tax || other.fica_tax || 0,
      retirement_401k_employee: w2Sum.retirement_401k_employee || f1040.retirement_401k_employee || other.retirement_401k_employee || 0,
      retirement_401k_roth: w2Sum.retirement_401k_roth || f1040.retirement_401k_roth || other.retirement_401k_roth || 0,
      hsa_contributions: w2Sum.hsa_contributions || f1040.hsa_contributions || other.hsa_contributions || 0,
      rsu_income: w2Sum.rsu_income || f1040.rsu_income || other.rsu_income || 0,
      federal_refund_or_owed: f1040.federal_refund_or_owed || other.federal_refund_or_owed || 0,
      notes: '',
      sources: [...new Set(sources)],
      detected_fields_count: maxDetected,
      doc_types: docTypes,
      _detected_status: detectedStatus,
      _w2Fingerprints: [...seenW2Fingerprints]
    });
  }

  return [...merged, ...unkeyed];
};

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onerror = () => reject(new Error(`Could not read ${file.name}`));
    r.onload = (e) => resolve(e.target.result);
    r.readAsDataURL(file);
  });
}

async function preprocessImageForTaxOcr(imageDataUrl) {
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = imageDataUrl;
    });
    const maxDim = 2200;
    const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
    const w = Math.max(1, Math.round((img.width || 1200) * scale));
    const h = Math.max(1, Math.round((img.height || 1600) * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return imageDataUrl;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, w, h);
    if ('filter' in ctx) ctx.filter = 'grayscale(1) contrast(1.25)';
    ctx.drawImage(img, 0, 0, w, h);
    return canvas.toDataURL('image/jpeg', 0.9);
  } catch {
    return imageDataUrl;
  }
}

let pdfJsLoadPromise = null;
async function ensurePdfJsLoaded() {
  if (window.pdfjsLib) return window.pdfjsLib;
  if (!pdfJsLoadPromise) {
    pdfJsLoadPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
      s.crossOrigin = 'anonymous';
      s.onload = () => {
        if (window.pdfjsLib?.GlobalWorkerOptions) {
          window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
        }
        resolve(window.pdfjsLib);
      };
      s.onerror = () => {
        pdfJsLoadPromise = null;
        reject(new Error('Could not load browser PDF parser (pdf.js). Check your internet connection.'));
      };
      document.head.appendChild(s);
    });
  }
  return pdfJsLoadPromise;
}

function reconstructLinesFromPdfItems(items = []) {
  const rows = [];
  for (const it of items) {
    const str = String(it?.str || '');
    if (!str.trim()) continue;
    const x = Array.isArray(it.transform) ? Number(it.transform[4] || 0) : 0;
    const y = Array.isArray(it.transform) ? Number(it.transform[5] || 0) : 0;
    let bucket = rows.find(r => Math.abs(r.y - y) <= 2.5);
    if (!bucket) {
      bucket = { y, parts: [] };
      rows.push(bucket);
    }
    bucket.parts.push({ x, str });
  }
  rows.sort((a, b) => b.y - a.y);
  return rows.map(r => {
    r.parts.sort((a, b) => a.x - b.x);
    return r.parts.map(p => p.str).join(' ');
  }).join('\n');
}

async function extractPdfTextOrOcrClientSide(pdfDataUrl, filename, onStatus, opts = {}) {
  const pdfjs = await ensurePdfJsLoaded();
  if (!pdfjs) throw new Error('Browser PDF parser unavailable.');
  const cleanB64 = String(pdfDataUrl).replace(/^data:[^;]+;base64,/, '');
  const binStr = atob(cleanB64);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);

  const pdf = await pdfjs.getDocument({ data: bytes }).promise;
  const maxPages = opts.maxPages || (opts.textOnly ? 16 : 4);
  const textPages = Math.min(maxPages, pdf.numPages);
  let combinedText = '';
  for (let p = 1; p <= textPages; p++) {
    const page = await pdf.getPage(p);
    const tc = await page.getTextContent();
    combinedText += reconstructLinesFromPdfItems(tc.items) + '\n';
  }
  if (combinedText.trim().length >= 35 || opts.textOnly) {
    return { text: combinedText, usedOcr: false };
  }

  // Scanned image-only PDF (common for 2013–2017 paper scans): render pages 1–2 and run local OCR
  const ocrPages = Math.min(2, pdf.numPages);
  let ocrCombined = '';
  for (let p = 1; p <= ocrPages; p++) {
    if (onStatus) onStatus(`Scanned PDF detected — running local OCR on ${filename} (page ${p}/${ocrPages})...`);
    const page = await pdf.getPage(p);
    const viewport = page.getViewport({ scale: 2.0 });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext('2d');
    await page.render({ canvasContext: ctx, viewport }).promise;
    const pageDataUrl = canvas.toDataURL('image/jpeg', 0.9);
    const prepped = await preprocessImageForTaxOcr(pageDataUrl);
    const pageText = await runFreeBrowserOcrIfNeeded(prepped, `${filename} p.${p}`, { silent: true, throwOnError: true });
    ocrCombined += '\n' + pageText;
  }
  return { text: ocrCombined, usedOcr: true };
}
window.extractPdfTextClientSide = async (pdfDataUrl, filename = 'document.pdf', opts = {}) => {
  const res = await extractPdfTextOrOcrClientSide(pdfDataUrl, filename, null, { textOnly: true, ...opts });
  return res.text || '';
};

async function scanTaxSourceLocally(source, onStatus = null) {
  const filename = source.name || 'Tax_Form.jpg';
  const lower = filename.toLowerCase();
  const isPdf = lower.endsWith('.pdf') || source.type === 'application/pdf';
  const dataUrl = source.dataUrl || await readFileAsDataUrl(source);

  if (isPdf) {
    // 100% browser-local PDF extraction (raw tax PDFs with SSNs never leave the device)
    if (onStatus) onStatus(`Reading PDF locally in browser: ${filename}...`);
    const extracted = await extractPdfTextOrOcrClientSide(dataUrl, filename, onStatus);
    const parsed = window.parseTaxTextClientSide(extracted.text, filename);
    return { filename, ...parsed, used_ocr: extracted.usedOcr };
  }

  // Photo / image of paper return — 100% browser-local OCR
  if (onStatus) onStatus(`Enhancing & running local OCR on ${filename}...`);
  const prepped = await preprocessImageForTaxOcr(dataUrl);
  const ocrText = await runFreeBrowserOcrIfNeeded(prepped, filename, { silent: true, throwOnError: true });
  const parsed = window.parseTaxTextClientSide(ocrText, filename);
  return { filename, ...parsed, used_ocr: true };
}

function applyParsedTaxToSingleModal(parsedDocs) {
  const merged = window.mergeTaxDocsClientSide(parsedDocs);
  const combined = {};
  for (const row of merged) {
    if (row.tax_year && !combined.tax_year) combined.tax_year = row.tax_year;
    if (row._detected_status && !combined.filing_status) combined.filing_status = row._detected_status;
    ['wages_total', 'agi', 'taxable_income', 'federal_tax', 'state_local_tax', 'fica_tax', 'retirement_401k_employee', 'retirement_401k_roth', 'hsa_contributions', 'rsu_income', 'federal_refund_or_owed'].forEach(k => {
      if (row[k] && Number(row[k]) !== 0 && !combined[k]) combined[k] = row[k];
    });
  }

  if (combined.taxable_income) state.taxEditingMeta.taxable_income = combined.taxable_income;
  if (combined.retirement_401k_roth) state.taxEditingMeta.retirement_401k_roth = combined.retirement_401k_roth;

  let appliedCount = 0;
  const apply = (id, v) => {
    if (v !== undefined && v !== null && v !== '' && Number(v) !== 0) {
      const el = document.getElementById(id);
      if (el) { el.value = v; appliedCount += 1; }
    }
  };
  if (combined.tax_year) apply('taxYearInput', combined.tax_year);
  if (combined.filing_status) {
    const stEl = document.getElementById('taxStatusInput');
    if (stEl) { stEl.value = combined.filing_status; appliedCount += 1; }
  }
  apply('taxWagesTotalInput', combined.wages_total);
  apply('taxAgiInput', combined.agi);
  apply('taxFedInput', combined.federal_tax);
  apply('taxStateInput', combined.state_local_tax);
  apply('taxFicaInput', combined.fica_tax);
  apply('tax401kInput', combined.retirement_401k_employee);
  apply('taxHsaInput', combined.hsa_contributions);
  apply('taxRsuInput', combined.rsu_income);
  apply('taxRefundInput', combined.federal_refund_or_owed);
  return appliedCount;
}

async function processTaxSingleSources(sources) {
  const statusEl = document.getElementById('taxSingleScanStatus');
  const setStatus = (msg) => {
    if (!statusEl) return;
    statusEl.textContent = msg;
    statusEl.style.display = msg ? 'block' : 'none';
  };
  try {
    const docs = [];
    for (let i = 0; i < sources.length; i++) {
      const src = sources[i];
      const prefix = sources.length > 1 ? `(${i + 1}/${sources.length}) ` : '';
      const doc = await scanTaxSourceLocally(src, (m) => setStatus(`${prefix}${m}`));
      docs.push(doc);
    }
    const count = applyParsedTaxToSingleModal(docs);
    if (count > 0) {
      setStatus(`Pre-filled ${count} box(es) locally from ${sources.length} file(s). Review figures before saving.`);
      showToast(`Pre-filled ${count} tax box(es). Review before saving.`, { variant: 'success' });
    } else {
      setStatus('No standard 1040 or W-2 box numbers matched — try a brighter flat photo or enter totals manually.');
      showToast('No tax box numbers detected — enter totals manually below.');
    }
  } catch (err) {
    setStatus('');
    showToast(`Scan failed: ${err.message}`, { variant: 'error' });
  }
}

window.handleTaxSingleScanFiles = async (inputEl) => {
  const files = Array.from(inputEl?.files || []);
  if (files.length === 0) return;
  try {
    await processTaxSingleSources(files);
  } finally {
    inputEl.value = '';
  }
};
window.handleTaxPdfPrefill = window.handleTaxSingleScanFiles;

/* ---------- Live Camera Capture Modal (Paper Tax Forms) ---------- */
window.openTaxCamera = async (mode = 'single') => {
  closeTaxCamera();
  state.taxCamera.mode = mode;
  state.taxCamera.capturedCount = 0;
  state.taxCamera.reqId += 1;
  const myReqId = state.taxCamera.reqId;
  const fallbackId = mode === 'bulk' ? 'taxBulkCameraFallbackInput' : 'taxSingleCameraFallbackInput';

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    document.getElementById(fallbackId)?.click();
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } },
      audio: false
    });
    if (myReqId !== state.taxCamera.reqId) {
      stream.getTracks().forEach(t => t.stop());
      return;
    }
    state.taxCamera.stream = stream;
    const videoEl = document.getElementById('taxCameraVideo');
    if (videoEl) {
      videoEl.srcObject = stream;
      await videoEl.play().catch(() => {});
    }
    const subEl = document.getElementById('taxCameraSubtitle');
    if (subEl) {
      subEl.textContent = mode === 'bulk'
        ? 'Snap each paper Form 1040 or W-2 page — captured pages scan into your bulk table automatically.'
        : 'Hold the Form 1040 or W-2 flat in bright light and tap Capture page.';
    }
    const cntEl = document.getElementById('taxCameraCaptureCount');
    if (cntEl) { cntEl.style.display = 'none'; cntEl.textContent = ''; }
    document.getElementById('taxCameraModal')?.classList.add('open');
    openDialogLayer('taxCameraModal', closeTaxCamera);
    document.getElementById('captureTaxCameraBtn')?.focus();
  } catch {
    if (myReqId !== state.taxCamera.reqId) return;
    showToast('Camera access unavailable — opening photo picker instead.');
    document.getElementById(fallbackId)?.click();
  }
};

window.closeTaxCamera = () => {
  state.taxCamera.reqId += 1;
  if (state.taxCamera.stream) {
    state.taxCamera.stream.getTracks().forEach(t => t.stop());
    state.taxCamera.stream = null;
  }
  const videoEl = document.getElementById('taxCameraVideo');
  if (videoEl) videoEl.srcObject = null;
  document.getElementById('taxCameraModal')?.classList.remove('open');
  closeDialogLayer('taxCameraModal');
};

window.fallbackTaxCameraToFilePicker = () => {
  const mode = state.taxCamera.mode || 'single';
  closeTaxCamera();
  const fallbackId = mode === 'bulk' ? 'taxBulkCameraFallbackInput' : 'taxSingleCameraFallbackInput';
  document.getElementById(fallbackId)?.click();
};

window.captureTaxCameraFrame = async () => {
  const videoEl = document.getElementById('taxCameraVideo');
  if (!videoEl || !videoEl.videoWidth) {
    showToast('Camera is still initializing — try again in a second.');
    return;
  }
  const canvas = document.createElement('canvas');
  canvas.width = videoEl.videoWidth;
  canvas.height = videoEl.videoHeight;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
  const dataUrl = canvas.toDataURL('image/jpeg', 0.92);

  state.taxCamera.capturedCount += 1;
  const captureName = `Paper_Tax_Photo_${state.taxCamera.capturedCount}.jpg`;
  const source = { name: captureName, type: 'image/jpeg', dataUrl };

  if (state.taxCamera.mode === 'single') {
    closeTaxCamera();
    await processTaxSingleSources([source]);
  } else {
    const cntEl = document.getElementById('taxCameraCaptureCount');
    if (cntEl) {
      cntEl.textContent = `Captured ${state.taxCamera.capturedCount} page(s) — queued for local OCR...`;
      cntEl.style.display = 'block';
    }
    showToast(`Captured ${captureName} — queued for local OCR.`, { variant: 'success' });
    enqueueTaxBulkSources([source]);
  }
};

/* ---------- Bulk Tax Return Import Modal (PDFs + Photos) ---------- */
function setupTaxBulkEvents() {
  const dz = document.getElementById('taxBulkDropzone');
  const inp = document.getElementById('taxBulkFileInput');
  if (dz && inp) {
    dz.addEventListener('click', () => inp.click());
    dz.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); inp.click(); }
    });
    dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('dragover'); });
    dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
    dz.addEventListener('drop', (e) => {
      e.preventDefault();
      dz.classList.remove('dragover');
      if (e.dataTransfer.files.length > 0) enqueueTaxBulkSources(Array.from(e.dataTransfer.files));
    });
    inp.addEventListener('change', (e) => {
      if (e.target.files.length > 0) {
        enqueueTaxBulkSources(Array.from(e.target.files));
        inp.value = '';
      }
    });
  }
  document.getElementById('taxBulkModal')?.addEventListener('click', (e) => {
    if (e.target.id === 'taxBulkModal') closeTaxBulkModal();
  });
  document.getElementById('taxCameraModal')?.addEventListener('click', (e) => {
    if (e.target.id === 'taxCameraModal') closeTaxCamera();
  });
}

window.openTaxBulkModal = async () => {
  if (!state.taxReturnsData) await loadTaxReturns();
  const errEl = document.getElementById('taxBulkErrorMsg');
  if (errEl) errEl.style.display = 'none';
  document.getElementById('taxBulkModal')?.classList.add('open');
  openDialogLayer('taxBulkModal', closeTaxBulkModal);
  renderTaxBulkPreviewTable();
};

window.closeTaxBulkModal = () => {
  closeTaxCamera();
  document.getElementById('taxBulkModal')?.classList.remove('open');
  closeDialogLayer('taxBulkModal');
};

window.handleTaxBulkFallbackInput = (inputEl) => {
  const files = Array.from(inputEl?.files || []);
  if (files.length === 0) return;
  enqueueTaxBulkSources(files);
  inputEl.value = '';
};

window.addBlankTaxBulkRow = () => {
  const existingYears = new Set([
    ...(state.taxReturnsData?.returns || []).map(r => Number(r.tax_year)),
    ...state.taxBulkRows.map(r => Number(r.tax_year)).filter(Boolean)
  ]);
  let nextYear = new Date().getFullYear() - 1;
  while (existingYears.has(nextYear) && nextYear > 2010) nextYear -= 1;
  state.taxBulkRows.push({
    tax_year: nextYear,
    filing_status: 'MFJ',
    wages_total: 0,
    agi: 0,
    taxable_income: 0,
    federal_tax: 0,
    state_local_tax: 0,
    fica_tax: 0,
    retirement_401k_employee: 0,
    retirement_401k_roth: 0,
    hsa_contributions: 0,
    rsu_income: 0,
    federal_refund_or_owed: 0,
    notes: '',
    sources: ['Manual entry'],
    doc_types: ['manual'],
    detected_fields_count: 0,
    _w2Fingerprints: [],
    skip: false
  });
  renderTaxBulkPreviewTable();
};

window.clearTaxBulkRows = () => {
  state.taxBulkRows = [];
  renderTaxBulkPreviewTable();
};

window.removeTaxBulkRow = (idx) => {
  state.taxBulkRows.splice(idx, 1);
  renderTaxBulkPreviewTable();
};

window.toggleTaxBulkRow = (idx, checked) => {
  if (!state.taxBulkRows[idx]) return;
  state.taxBulkRows[idx].skip = !checked;
  const rowEl = document.querySelector(`#taxBulkTableBody tr[data-row-idx="${idx}"]`);
  if (rowEl) rowEl.classList.toggle('is-skipped', !checked);
  updateTaxBulkFooterState();
};

window.toggleAllTaxBulkRows = (checked) => {
  state.taxBulkRows.forEach(r => { r.skip = !checked; });
  renderTaxBulkPreviewTable();
};

window.updateTaxBulkField = (idx, field, value, rerender = false) => {
  const row = state.taxBulkRows[idx];
  if (!row) return;
  if (field === 'filing_status' || field === 'notes') {
    row[field] = value;
  } else if (field === 'tax_year') {
    const num = Number(value);
    row.tax_year = (value === '' || !Number.isFinite(num)) ? '' : Math.round(num);
    if (rerender) {
      renderTaxBulkPreviewTable();
      return;
    }
  } else {
    const num = Number(value);
    row[field] = (value === '' || !Number.isFinite(num)) ? 0 : num;
  }
  updateTaxBulkFooterState();
};

function mergeNewRowsIntoBulkState(newRows) {
  for (const nr of newRows) {
    const year = nr.tax_year ? Number(nr.tax_year) : null;
    const match = year ? state.taxBulkRows.find(r => Number(r.tax_year) === year) : null;
    if (!match) {
      state.taxBulkRows.push({ ...nr, _w2Fingerprints: [...(nr._w2Fingerprints || [])], skip: false });
    } else {
      match.sources = [...new Set([...(match.sources || []), ...(nr.sources || [])])];
      const existingTypes = match.doc_types || [];
      const incomingTypes = nr.doc_types || [];
      const matchHas1040 = existingTypes.includes('1040');
      const incomingHas1040 = incomingTypes.includes('1040');
      const incomingIsW2Only = incomingTypes.length > 0 && incomingTypes.every(t => t === 'W-2');
      match.doc_types = [...existingTypes, ...incomingTypes];
      const existingFps = new Set(match._w2Fingerprints || []);

      if (incomingHas1040) {
        if (nr._detected_status) match.filing_status = nr._detected_status;
        if (nr.wages_total) match.wages_total = nr.wages_total;
        if (nr.partner1_wages) match.partner1_wages = nr.partner1_wages;
        if (nr.partner2_wages) match.partner2_wages = nr.partner2_wages;
        if (nr.agi) match.agi = nr.agi;
        if (nr.taxable_income) match.taxable_income = nr.taxable_income;
        if (nr.federal_tax) match.federal_tax = nr.federal_tax;
        if (nr.federal_refund_or_owed) match.federal_refund_or_owed = nr.federal_refund_or_owed;
        ['state_local_tax', 'fica_tax', 'retirement_401k_employee', 'retirement_401k_roth', 'hsa_contributions', 'rsu_income'].forEach(k => {
          if (!match[k] && nr[k]) match[k] = nr[k];
        });
      } else if (incomingIsW2Only) {
        const incomingFps = (nr._w2Fingerprints || []).filter(fp => fp && fp !== '0|0|0|0|0|0|0|0');
        const isDuplicateW2Drop = incomingFps.length > 0 && incomingFps.every(fp => existingFps.has(fp));
        if (!isDuplicateW2Drop) {
          incomingFps.forEach(fp => existingFps.add(fp));
          match._w2Fingerprints = [...existingFps];
          if (!matchHas1040) {
            if (nr.wages_total) match.wages_total = Number((Number(match.wages_total || 0) + nr.wages_total).toFixed(2));
            if (nr.federal_tax) match.federal_tax = Number((Number(match.federal_tax || 0) + nr.federal_tax).toFixed(2));
          } else {
            if (!match.wages_total && nr.wages_total) match.wages_total = nr.wages_total;
            if (!match.federal_tax && nr.federal_tax) match.federal_tax = nr.federal_tax;
          }
          ['state_local_tax', 'fica_tax', 'retirement_401k_employee', 'retirement_401k_roth', 'hsa_contributions', 'rsu_income'].forEach(k => {
            if (nr[k]) match[k] = Number((Number(match[k] || 0) + nr[k]).toFixed(2));
          });
        }
      } else {
        if (nr._detected_status && !match._detected_status) match.filing_status = nr._detected_status;
        ['wages_total', 'partner1_wages', 'partner2_wages', 'agi', 'taxable_income', 'federal_tax', 'state_local_tax', 'fica_tax', 'retirement_401k_employee', 'retirement_401k_roth', 'hsa_contributions', 'rsu_income', 'federal_refund_or_owed'].forEach(k => {
          if (!match[k] && nr[k]) match[k] = nr[k];
        });
      }
      match.detected_fields_count = Math.max(match.detected_fields_count || 0, nr.detected_fields_count || 0);
    }
  }
  state.taxBulkRows.sort((a, b) => {
    if (!a.tax_year && b.tax_year) return -1;
    if (a.tax_year && !b.tax_year) return 1;
    return Number(a.tax_year || 0) - Number(b.tax_year || 0);
  });
}

function enqueueTaxBulkSources(sources) {
  if (!sources || sources.length === 0) return;
  state.taxBulkQueue.push(...sources);
  if (!state.taxBulkWorkerActive) {
    drainTaxBulkQueue();
  }
}

async function drainTaxBulkQueue() {
  if (state.taxBulkWorkerActive) return;
  state.taxBulkWorkerActive = true;
  state.taxBulkScanning = true;
  updateTaxBulkFooterState();

  const progWrap = document.getElementById('taxBulkProgress');
  const progText = document.getElementById('taxBulkProgressText');
  const progPct = document.getElementById('taxBulkProgressPct');
  const progFill = document.getElementById('taxBulkProgressFill');
  const errEl = document.getElementById('taxBulkErrorMsg');
  if (errEl) errEl.style.display = 'none';

  const setProg = (msg, pct) => {
    if (progWrap) {
      progWrap.style.display = 'block';
      progWrap.setAttribute('aria-valuenow', String(Math.round(pct)));
    }
    if (progText) progText.textContent = msg;
    if (progPct) progPct.textContent = `${Math.round(pct)}%`;
    if (progFill) progFill.style.width = `${Math.max(4, Math.min(100, pct))}%`;
  };

  let scannedTotal = 0;
  try {
    while (state.taxBulkQueue.length > 0) {
      const batch = state.taxBulkQueue.splice(0, state.taxBulkQueue.length);
      const parsedDocs = [];
      for (let i = 0; i < batch.length; i++) {
        const src = batch[i];
        const basePct = (i / batch.length) * 100;
        setProg(`Scanning ${i + 1} of ${batch.length}: ${src.name}...`, basePct + 5);
        const doc = await scanTaxSourceLocally(src, (subMsg) => {
          setProg(`(${i + 1}/${batch.length}) ${subMsg}`, basePct + (50 / batch.length));
        });
        parsedDocs.push(doc);
        scannedTotal += 1;
        setProg(`Scanned ${i + 1} of ${batch.length}: ${src.name}`, ((i + 1) / batch.length) * 100);
      }
      const mergedNew = window.mergeTaxDocsClientSide(parsedDocs);
      mergeNewRowsIntoBulkState(mergedNew);
      renderTaxBulkPreviewTable();
    }
    if (scannedTotal > 0) {
      showToast(`Scanned ${scannedTotal} file(s) into ${state.taxBulkRows.length} tax year row(s).`, { variant: 'success' });
    }
  } catch (err) {
    if (errEl) { errEl.textContent = `Bulk scan error: ${err.message}`; errEl.style.display = 'block'; }
  } finally {
    state.taxBulkWorkerActive = false;
    state.taxBulkScanning = false;
    updateTaxBulkFooterState();
    if (progWrap) setTimeout(() => { if (!state.taxBulkScanning) progWrap.style.display = 'none'; }, 500);
  }
}

function updateTaxBulkFooterState() {
  const btn = document.getElementById('confirmTaxBulkBtn');
  const selectAll = document.getElementById('taxBulkSelectAll');
  const rows = state.taxBulkRows || [];
  const active = rows.filter(r => !r.skip);

  if (selectAll) {
    selectAll.checked = rows.length > 0 && active.length === rows.length;
    selectAll.indeterminate = active.length > 0 && active.length < rows.length;
  }
  if (!btn) return;
  const valid = active.filter(r => {
    const y = Number(r.tax_year);
    return Number.isInteger(y) && y >= 2000 && y <= 2050 && (Number(r.wages_total || 0) > 0 || Number(r.agi || 0) > 0);
  });
  btn.disabled = state.taxBulkScanning || valid.length === 0;
  btn.textContent = state.taxBulkScanning
    ? 'Scanning...'
    : (valid.length > 0 ? `Import ${valid.length} tax ${valid.length === 1 ? 'year' : 'years'}` : 'Import tax years');
}

function renderTaxBulkPreviewTable() {
  const wrap = document.getElementById('taxBulkReviewWrap');
  const tbody = document.getElementById('taxBulkTableBody');
  const sumEl = document.getElementById('taxBulkSummaryText');
  const clearBtn = document.getElementById('clearTaxBulkBtn');
  if (!wrap || !tbody) return;

  const rows = state.taxBulkRows || [];
  if (rows.length === 0) {
    wrap.style.display = 'none';
    if (clearBtn) clearBtn.style.display = 'none';
    updateTaxBulkFooterState();
    return;
  }

  wrap.style.display = 'block';
  if (clearBtn) clearBtn.style.display = 'inline-flex';

  const savedYears = new Set((state.taxReturnsData?.returns || []).map(r => Number(r.tax_year)));
  const fileCount = rows.reduce((s, r) => s + (r.sources || []).filter(fn => fn !== 'Manual entry').length, 0);
  const manualCount = rows.filter(r => (r.sources || []).every(fn => fn === 'Manual entry')).length;
  const missingYearCount = rows.filter(r => !r.skip && (!r.tax_year || Number(r.tax_year) < 2000 || Number(r.tax_year) > 2050)).length;

  if (sumEl) {
    const srcParts = [];
    if (fileCount > 0) srcParts.push(`${fileCount} ${fileCount === 1 ? 'file' : 'files'}`);
    if (manualCount > 0) srcParts.push(`${manualCount} manual`);
    const fromPhrase = srcParts.length ? ` (${srcParts.join(' · ')})` : '';
    sumEl.innerHTML = `Staged ${rows.length} tax ${rows.length === 1 ? 'year' : 'years'}${fromPhrase}` +
      (missingYearCount > 0 ? ` · <span style="color:var(--accent-text);">${missingYearCount} need a 4-digit year</span>` : '');
  }

  const numVal = (v) => (v && Number(v) !== 0) ? v : '';
  const statusOpts = (cur) => ['MFJ', 'Single', 'MFS', 'HOH'].map(s => `<option value="${s}" ${cur === s ? 'selected' : ''}>${s}</option>`).join('');

  tbody.innerHTML = rows.map((r, idx) => {
    const yearMissing = !r.tax_year || Number(r.tax_year) < 2000 || Number(r.tax_year) > 2050;
    const existsInDb = !yearMissing && savedYears.has(Number(r.tax_year));
    const srcLabel = (r.sources || []).join(', ');
    const uniqTypes = [...new Set((r.doc_types || []).filter(t => t && t !== 'tax_doc' && t !== 'manual'))];
    return `
      <tr data-row-idx="${idx}" class="${r.skip ? 'is-skipped' : ''}">
        <td><input type="checkbox" ${!r.skip ? 'checked' : ''} onchange="toggleTaxBulkRow(${idx}, this.checked)" aria-label="Include row ${idx + 1}" /></td>
        <td>
          <input type="number" class="tax-bulk-input is-year num ${yearMissing ? 'is-missing' : ''}" value="${escapeHtml(r.tax_year ?? '')}" placeholder="Year" min="2000" max="2050" aria-label="Tax year row ${idx + 1}" oninput="updateTaxBulkField(${idx}, 'tax_year', this.value, false)" onchange="updateTaxBulkField(${idx}, 'tax_year', this.value, true)" />
          <div class="tax-bulk-source-meta" title="${escapeHtml(srcLabel)}">
            ${uniqTypes.length ? `<strong>${escapeHtml(uniqTypes.join(' + '))}</strong> · ` : ''}${escapeHtml(srcLabel)}
          </div>
          ${existsInDb ? `<span class="badge badge-fixed" style="margin-top:0.2rem; font-size:0.65rem;">Updates ${r.tax_year}</span>` : ''}
        </td>
        <td>
          <select class="tax-bulk-select" aria-label="Filing status row ${idx + 1}" onchange="updateTaxBulkField(${idx}, 'filing_status', this.value)">${statusOpts(r.filing_status || 'MFJ')}</select>
        </td>
        <td><input type="number" step="0.01" class="tax-bulk-input num" value="${numVal(r.wages_total)}" placeholder="0" aria-label="Wages row ${idx + 1}" oninput="updateTaxBulkField(${idx}, 'wages_total', this.value)" /></td>
        <td><input type="number" step="0.01" class="tax-bulk-input num" value="${numVal(r.agi)}" placeholder="=Wages" aria-label="AGI row ${idx + 1}" oninput="updateTaxBulkField(${idx}, 'agi', this.value)" /></td>
        <td><input type="number" step="0.01" class="tax-bulk-input num" value="${numVal(r.federal_tax)}" placeholder="0" aria-label="Federal tax row ${idx + 1}" oninput="updateTaxBulkField(${idx}, 'federal_tax', this.value)" /></td>
        <td><input type="number" step="0.01" class="tax-bulk-input num" value="${numVal(r.state_local_tax)}" placeholder="0" aria-label="State tax row ${idx + 1}" oninput="updateTaxBulkField(${idx}, 'state_local_tax', this.value)" /></td>
        <td><input type="number" step="0.01" class="tax-bulk-input num" value="${numVal(r.fica_tax)}" placeholder="0" aria-label="FICA tax row ${idx + 1}" oninput="updateTaxBulkField(${idx}, 'fica_tax', this.value)" /></td>
        <td><input type="number" step="0.01" class="tax-bulk-input num" value="${numVal(r.retirement_401k_employee)}" placeholder="0" aria-label="Employee 401k row ${idx + 1}" oninput="updateTaxBulkField(${idx}, 'retirement_401k_employee', this.value)" /></td>
        <td><input type="number" step="0.01" class="tax-bulk-input num" value="${numVal(r.hsa_contributions)}" placeholder="0" aria-label="HSA row ${idx + 1}" oninput="updateTaxBulkField(${idx}, 'hsa_contributions', this.value)" /></td>
        <td><input type="number" step="0.01" class="tax-bulk-input num" value="${numVal(r.rsu_income)}" placeholder="0" aria-label="RSU row ${idx + 1}" oninput="updateTaxBulkField(${idx}, 'rsu_income', this.value)" /></td>
        <td><input type="text" class="tax-bulk-input is-note" value="${escapeHtml(r.notes || '')}" placeholder="Note..." aria-label="Note row ${idx + 1}" oninput="updateTaxBulkField(${idx}, 'notes', this.value)" /></td>
        <td>
          <button type="button" class="icon-btn" style="width:24px; height:24px;" title="Remove row" onclick="removeTaxBulkRow(${idx})" aria-label="Remove row ${idx + 1}">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
          </button>
        </td>
      </tr>
    `;
  }).join('');

  updateTaxBulkFooterState();
}

window.confirmTaxBulkImport = async () => {
  const errEl = document.getElementById('taxBulkErrorMsg');
  if (errEl) errEl.style.display = 'none';
  if (state.taxBulkScanning) return;

  const activeRows = (state.taxBulkRows || []).filter(r => !r.skip);
  const badYear = activeRows.find(r => !Number.isInteger(Number(r.tax_year)) || Number(r.tax_year) < 2000 || Number(r.tax_year) > 2050);
  if (badYear) {
    if (errEl) { errEl.textContent = 'Every checked row needs a valid 4-digit tax year (e.g. 2013–2025). Uncheck or fill in highlighted Year cells.'; errEl.style.display = 'block'; }
    return;
  }
  const seenYears = new Set();
  for (const r of activeRows) {
    const y = Number(r.tax_year);
    if (seenYears.has(y)) {
      if (errEl) { errEl.textContent = `Duplicate checked rows for tax year ${y}. Remove or uncheck one copy before importing.`; errEl.style.display = 'block'; }
      return;
    }
    seenYears.add(y);
  }
  const badInc = activeRows.find(r => Number(r.wages_total || 0) <= 0 && Number(r.agi || 0) <= 0);
  if (badInc) {
    if (errEl) { errEl.textContent = `Tax year ${badInc.tax_year} needs Wages (L1) or AGI (L11) greater than $0 before importing.`; errEl.style.display = 'block'; }
    return;
  }

  try {
    await withButtonLoading('confirmTaxBulkBtn', 'Importing...', async () => {
      const payloadRows = activeRows.map(r => ({
        tax_year: Number(r.tax_year),
        filing_status: r.filing_status || 'MFJ',
        wages_total: Number(r.wages_total || 0),
        partner1_wages: Number(r.partner1_wages || 0),
        partner2_wages: Number(r.partner2_wages || 0),
        agi: Number(r.agi || 0),
        taxable_income: Number(r.taxable_income || 0),
        federal_tax: Number(r.federal_tax || 0),
        state_local_tax: Number(r.state_local_tax || 0),
        fica_tax: Number(r.fica_tax || 0),
        retirement_401k_employee: Number(r.retirement_401k_employee || 0),
        retirement_401k_roth: Number(r.retirement_401k_roth || 0),
        hsa_contributions: Number(r.hsa_contributions || 0),
        rsu_income: Number(r.rsu_income || 0),
        federal_refund_or_owed: Number(r.federal_refund_or_owed || 0),
        notes: String(r.notes || '').trim()
      }));
      const res = await api('/api/tax-returns/bulk', {
        method: 'POST',
        body: JSON.stringify({ rows: payloadRows })
      });
      state.taxReturnsData = res;
      state.taxBulkRows = [];
      closeTaxBulkModal();
      showToast(res.message || `Imported ${payloadRows.length} tax year(s).`, { variant: 'success' });
      if (state.activeTab !== 'reports' || state.reportsSubtab !== 'taxes') {
        state.reportsSubtab = 'taxes';
        switchTab('reports');
      } else {
        window.HearthViews.renderReports(state.dashboard, state);
      }
    });
    updateTaxBulkFooterState();
  } catch (err) {
    if (errEl) { errEl.textContent = err.message; errEl.style.display = 'block'; }
  }
};

window.saveTaxReturnFromModal = async (addNextAfter = false) => {
  const errEl = document.getElementById('taxReturnErrorMsg');
  if (errEl) errEl.style.display = 'none';
  const editIdRaw = Number(document.getElementById('taxEditId')?.value || 0);
  const year = Number(document.getElementById('taxYearInput')?.value);
  const status = document.getElementById('taxStatusInput')?.value || 'MFJ';
  const wages = Number(document.getElementById('taxWagesTotalInput')?.value || 0);
  const agi = Number(document.getElementById('taxAgiInput')?.value || 0);
  const p1W = Number(document.getElementById('taxPartner1WagesInput')?.value || 0);
  const p2W = Number(document.getElementById('taxPartner2WagesInput')?.value || 0);

  if (!Number.isInteger(year) || year < 2000 || year > 2050) {
    if (errEl) { errEl.textContent = 'Enter a valid 4-digit tax year (e.g. 2013–2025).'; errEl.style.display = 'block'; }
    return;
  }
  if (wages <= 0 && agi <= 0 && (p1W + p2W) <= 0) {
    if (errEl) { errEl.textContent = 'Enter Total W-2 Wages (Line 1) or Adjusted Gross Income (Line 11).'; errEl.style.display = 'block'; }
    return;
  }

  const btnId = addNextAfter ? 'saveAndNextTaxBtn' : 'saveTaxReturnBtn';
  try {
    await withButtonLoading(btnId, 'Saving...', async () => {
      const payload = {
        tax_year: year,
        filing_status: status,
        wages_total: wages,
        partner1_wages: p1W,
        partner2_wages: p2W,
        agi,
        taxable_income: Number(state.taxEditingMeta?.taxable_income || 0),
        federal_tax: Number(document.getElementById('taxFedInput')?.value || 0),
        state_local_tax: Number(document.getElementById('taxStateInput')?.value || 0),
        fica_tax: Number(document.getElementById('taxFicaInput')?.value || 0),
        retirement_401k_employee: Number(document.getElementById('tax401kInput')?.value || 0),
        retirement_401k_roth: Number(state.taxEditingMeta?.retirement_401k_roth || 0),
        hsa_contributions: Number(document.getElementById('taxHsaInput')?.value || 0),
        rsu_income: Number(document.getElementById('taxRsuInput')?.value || 0),
        federal_refund_or_owed: Number(document.getElementById('taxRefundInput')?.value || 0),
        notes: document.getElementById('taxNotesInput')?.value || ''
      };
      if (editIdRaw > 0) payload.edit_id = editIdRaw;
      state.taxReturnsData = await api('/api/tax-returns', { method: 'POST', body: JSON.stringify(payload) });
      showToast(`Saved ${year} tax return.`, { variant: 'success' });
      if (state.activeTab !== 'reports' || state.reportsSubtab !== 'taxes') {
        state.reportsSubtab = 'taxes';
        switchTab('reports');
      } else {
        window.HearthViews.renderReports(state.dashboard, state);
      }
      if (addNextAfter) {
        const nextYr = year + 1;
        const alreadyExists = (state.taxReturnsData?.returns || []).some(r => Number(r.tax_year) === nextYr);
        if (alreadyExists) {
          openTaxReturnModal(nextYr);
          showToast(`${nextYr} already exists — opened in Edit mode.`);
        } else {
          openTaxReturnModal(null, nextYr, status);
        }
      } else {
        closeTaxReturnModal();
      }
    });
  } catch (err) {
    if (errEl) { errEl.textContent = err.message; errEl.style.display = 'block'; }
  }
};

window.deleteTaxReturnFromModal = async () => {
  const id = Number(document.getElementById('taxEditId')?.value || 0);
  const year = document.getElementById('taxYearInput')?.value || '';
  if (!id) return;
  const ok = await confirmAction({
    title: `Delete ${year} tax return?`,
    message: `Removes the ${year} annual tax summary from your multi-year history.`,
    confirmLabel: 'Delete year',
    danger: true
  });
  if (!ok) return;
  try {
    state.taxReturnsData = await api(`/api/tax-returns/${id}`, { method: 'DELETE' });
    closeTaxReturnModal();
    showToast(`Deleted ${year} tax return.`, { variant: 'success' });
    window.HearthViews.renderReports(state.dashboard, state);
  } catch (err) {
    showToast(`Could not delete tax return: ${err.message}`, { variant: 'error' });
  }
};

window.exportTaxReturnsCsv = () => {
  const rows = state.taxReturnsData?.timeline || [];
  if (rows.length === 0) { showToast('No tax return data to export.'); return; }
  const headers = ['TaxYear', 'FilingStatus', 'WagesTotal', 'Partner1Wages', 'Partner2Wages', 'AGI', 'TrueGross', 'FederalTax', 'StateLocalTax', 'FICATax', 'TotalTax', 'EffFedRatePct', 'EffTotalRatePct', 'Employee401k', 'Roth401k', 'HSA', 'RSUIncome', 'AfterTaxCash', 'RefundOrOwed', 'Notes'];
  const lines = [headers.join(',')];
  rows.forEach(r => {
    lines.push([
      r.tax_year, r.filing_status, r.wages_total, r.partner1_wages, r.partner2_wages, r.agi, r.true_gross_income,
      r.federal_tax, r.state_local_tax, r.fica_tax, r.total_tax, r.effective_fed_rate, r.effective_total_rate,
      r.retirement_401k_employee, r.retirement_401k_roth || 0, r.hsa_contributions, r.rsu_income, r.after_tax_cash, r.federal_refund_or_owed, r.notes
    ].map(escCsvCell).join(','));
  });
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  downloadBlob(blob, `hearth-tax-returns-${new Date().toISOString().slice(0, 10)}.csv`);
  showToast(`Exported ${rows.length} tax year(s) to CSV.`, { variant: 'success' });
};
window.toggleBudgetGroup = (key) => {
  state.collapsedBudgetGroups[key] = !state.collapsedBudgetGroups[key];
  window.HearthViews.renderBudget(state.dashboard, state);
};
window.setBudgetSummaryTab = (tab) => {
  state.budgetSummaryTab = tab;
  window.HearthViews.renderBudget(state.dashboard, state);
};

window.quickUpdateMonthlyIncome = async (val) => {
  const num = Number(val);
  if (isNaN(num) || num < 0) return;
  try {
    await api('/api/settings', { method: 'PUT', body: JSON.stringify({ monthly_take_home_income: String(num) }) });
    showToast('Updated planned monthly net income.', { variant: 'success' });
    await loadDashboard();
  } catch (err) {
    showToast(`Could not update income target: ${err.message}`, { variant: 'error' });
  }
};

/* ==========================================================================
   DATA LOADING
   ========================================================================== */
async function loadDashboard() {
  try {
    state.allTransactions = [];
    const query = state.selectedMonth ? `?month=${encodeURIComponent(state.selectedMonth)}` : '';
    const data = await api(`/api/dashboard${query}`);
    state.dashboard = data;
    state.selectedMonth = data.activeMonth;

    // Populate period selector
    const monthSel = document.getElementById('monthSelector');
    if (monthSel) {
      const avgOpt = `<option value="avg" ${data.activeMonth === 'avg' ? 'selected' : ''}>Monthly Average (${data.totalTransactions || 0} txs)</option>`;
      const steadyLabel = data.steadyStateMeta?.isFallback
        ? 'Steady-State Baseline (Last 3 mos)'
        : `Steady-State (${data.steadyStateMeta?.startMonth || '2027-01'}+)`;
      const steadyOpt = `<option value="steady" ${data.activeMonth === 'steady' ? 'selected' : ''}>${escapeHtml(steadyLabel)}</option>`;
      const allOpt = `<option value="all" ${data.activeMonth === 'all' ? 'selected' : ''}>All Statements (${data.totalTransactions || 0} txs)</option>`;
      monthSel.innerHTML = avgOpt + steadyOpt + (data.months || []).map(m =>
        `<option value="${m.key}" ${m.key === data.activeMonth ? 'selected' : ''}>${escapeHtml(m.label)}${m.txCount ? ` (${m.txCount})` : ''}</option>`
      ).join('') + allOpt;
      syncMonthStepButtons();
    }

    // Hydrate Settings inputs & household brand title
    if (data.settings) {
      const householdTitle = (data.settings.household_name || 'Hearth').trim() || 'Hearth';
      const brandEl = document.getElementById('householdTitle');
      if (brandEl) brandEl.textContent = householdTitle;

      const p1Name = (data.settings.partner_1_name || 'Jordan').trim() || 'Jordan';
      const p2Name = (data.settings.partner_2_name || 'Taylor').trim() || 'Taylor';
      document.querySelectorAll('[data-partner-opt="1"]').forEach(el => { el.textContent = p1Name; });
      document.querySelectorAll('[data-partner-opt="2"]').forEach(el => { el.textContent = p2Name; });
      const setTxt = (id, txt) => { const el = document.getElementById(id); if (el) el.textContent = txt; };
      setTxt('lblPartner1401k', `${p1Name} 401(k) annual ($/yr)`);
      setTxt('lblPartner2401k', `${p2Name} 401(k) (%)`);
      setTxt('lblPartner1Rsu', `${p1Name} net RSU vest ($/mo)`);
      setTxt('lblTaxPartner1Wages', `${p1Name} W-2 Box 1 (optional split)`);
      setTxt('lblTaxPartner2Wages', `${p2Name} W-2 Box 1 (optional split)`);

      const setVal = (id, v) => { const el = document.getElementById(id); if (el && v !== undefined) el.value = v; };
      setVal('setHouseholdName', householdTitle);
      setVal('setPartner1Name', p1Name);
      setVal('setPartner2Name', p2Name);
      setVal('setMonthlyIncome', data.settings.monthly_take_home_income ?? 0);
      setVal('setSavingsGoal', data.settings.savings_goal_monthly ?? 0);
      setVal('setPartner1401kAnnual', data.settings.partner1_401k_annual ?? 0);
      setVal('setPartner2401kPct', data.settings.partner2_401k_pct ?? 0);
      setVal('setPartner1RsuNetMonthly', data.settings.partner1_rsu_net_monthly ?? 0);
      setVal('setDaycareRateYear1', data.settings.daycare_monthly_rate_year1 ?? 0);
      setVal('setDaycareRateYear2', data.settings.daycare_monthly_rate_year2 ?? 0);
      setVal('setGeminiKey', data.settings.gemini_api_key || '');
      setVal('setGoogleClientId', data.settings.google_client_id || '');
    }

    await ensurePeriodTransactionsLoaded(true);
    syncTopbarForView(state.activeTab);
    rerenderActiveView();
    if (state.activeTab === 'vendors') loadVendorsData();
  } catch (err) {
    showToast(`Could not load dashboard: ${err.message}`, { variant: 'error' });
  }
}

async function ensurePeriodTransactionsLoaded(force = false) {
  if (!force && state.periodTransactions && state.periodTransactions.length > 0) return state.periodTransactions;
  const params = new URLSearchParams();
  const isSingleMonth = state.selectedMonth && !['all', 'avg', 'steady'].includes(state.selectedMonth);
  if (isSingleMonth) params.set('month', state.selectedMonth);
  const res = await api(`/api/transactions?${params.toString()}`);
  state.periodTransactions = res.transactions || [];
  state.transactions = state.periodTransactions;
  if (!isSingleMonth) state.allTransactions = state.periodTransactions;
  return state.periodTransactions;
}

async function ensureAllTransactionsLoaded() {
  if (state.allTransactions && state.allTransactions.length > 0) return state.allTransactions;
  const res = await api('/api/transactions');
  state.allTransactions = res.transactions || [];
  return state.allTransactions;
}

/* ==========================================================================
   DATE-GROUPED TRANSACTIONS LEDGER & SUMMARY RAIL (Monarch Img 2)
   ========================================================================== */
function renderDateGroupedLedgerHtml(rows) {
  if (!rows || rows.length === 0) {
    return `<div style="padding:2.25rem 1.25rem; text-align:center; color:var(--text-muted); font-size:0.86rem;">No transactions match this filter.</div>`;
  }

  const catColorMap = new Map((state.categories || []).map((c, i) => [Number(c.id), window.HearthViews.getCategoryColor(c, i)]));
  const grouped = new Map();
  rows.forEach(t => {
    const key = t.tx_date || 'Unknown';
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(t);
  });

  let html = '';
  for (const [dateStr, items] of grouped.entries()) {
    // Compute daily net (income minus expenses, excluding internal transfers)
    let dailyNet = 0;
    let hasIncome = false;
    let hasExpense = false;
    items.forEach(t => {
      if (t.type === 'income') { dailyNet += Number(t.amount || 0); hasIncome = true; }
      else if (t.type === 'expense') { dailyNet -= Number(t.amount || 0); hasExpense = true; }
    });
    const dailyLabel = dailyNet > 0
      ? `+${fmtCurrencyExact(dailyNet)}`
      : (dailyNet < 0 ? fmtCurrencyExact(Math.abs(dailyNet)) : (hasIncome || hasExpense ? '$0.00' : 'Transfer'));

    html += `
      <div class="date-group-header">
        <span>${escapeHtml(fmtLongDate(dateStr))}</span>
        <span class="num">${escapeHtml(dailyLabel)}</span>
      </div>
    `;

    items.forEach(t => {
      const isIncome = t.type === 'income';
      const isTransfer = t.type === 'transfer';
      const hasReceipt = Boolean(t.receipt?.items?.length);
      const isOneTime = Boolean(t.is_one_time);
      const spread = Number(t.spread_months || 1);
      const catColor = catColorMap.get(Number(t.category_id)) || '#6E747B';
      const inst = window.HearthViews.getInstitutionStyle(t.account_name, t.account_name);
      const merchInit = (t.merchant || 'TX').replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toUpperCase() || 'TX';

      let quietTag = '';
      if (hasReceipt) quietTag = `<span class="tx-tag tx-tag-teal">Receipt</span>`;
      else if (isOneTime) quietTag = `<span class="tx-tag">1-Time</span>`;
      else if (spread > 1) quietTag = `<span class="tx-tag">${spread}m spread</span>`;

      html += `
        <button type="button" class="tx-row ${Number(state.selectedTxId) === Number(t.id) ? 'is-selected' : ''}" data-tx-id="${Number(t.id)}" onclick="openTransactionSlideover(${Number(t.id)})">
          <div class="tx-merchant-cell">
            <span class="tx-merchant-avatar">${escapeHtml(merchInit)}</span>
            <span class="tx-merchant-name">${escapeHtml(t.merchant)}</span>
            ${quietTag}
          </div>
          <div class="tx-cat-cell">
            <span class="dot" style="background:${catColor};"></span>
            <span>${escapeHtml(t.category_name || 'Uncategorized')}</span>
          </div>
          <div class="tx-acct-cell">
            <span class="inst-badge inst-badge-sm" style="background:${inst.bg}; color:${inst.fg};">${escapeHtml(inst.code)}</span>
            <span class="tx-acct-name">${escapeHtml(t.account_name || 'Checking')}</span>
          </div>
          <div class="tx-amount num ${isIncome ? 'is-income' : (isTransfer ? 'is-transfer' : '')}">
            ${isIncome ? '+' : (isTransfer ? '⇄ ' : '')}${fmtCurrencyExact(t.amount)}
          </div>
          <span class="tx-chevron">${SVG_CHEVRON}</span>
        </button>
      `;
    });
  }
  return html;
}
window.renderDateGroupedLedgerHtml = renderDateGroupedLedgerHtml;

function renderTransactionsSummaryHtml(rows, opts = {}) {
  const list = rows || [];
  if (opts.exportSource === 'summary') {
    state.lastSummaryExportRows = list;
  }
  const exportArg = opts.exportSource === 'summary' ? `'summary'` : `'ledger'`;
  const count = list.length;
  const incomes = list.filter(t => t.type === 'income');
  const expenses = list.filter(t => t.type === 'expense');
  const totalIncome = incomes.reduce((s, t) => s + Number(t.amount || 0), 0);
  const totalSpending = expenses.reduce((s, t) => s + Number(t.amount || 0), 0);
  const largestTx = list.reduce((best, t) => (!best || Number(t.amount) > Number(best.amount)) ? t : best, null);
  const largestExp = expenses.reduce((best, t) => (!best || Number(t.amount) > Number(best.amount)) ? t : best, null);
  const avgVal = count > 0 ? (list.reduce((s, t) => s + Number(t.amount || 0), 0) / count) : 0;
  const dates = list.map(t => t.tx_date).filter(Boolean).sort();
  const firstDate = dates[0] ? fmtPrettyDate(dates[0]) : '—';
  const lastDate = dates[dates.length - 1] ? fmtPrettyDate(dates[dates.length - 1]) : '—';

  return `
    <div class="card-title" style="margin-bottom:0.65rem;">Summary</div>
    <div class="summary-kv-list">
      <div class="summary-kv-row">
        <span class="summary-kv-label">Total transactions</span>
        <span class="summary-kv-val num">${count.toLocaleString()}</span>
      </div>
      <div class="summary-kv-row">
        <span class="summary-kv-label">Largest transaction</span>
        <span class="summary-kv-val num ${largestTx?.type === 'income' ? 'is-positive' : ''}">${largestTx ? `${largestTx.type === 'income' ? '+' : ''}${fmtCurrencyExact(largestTx.amount)}` : '—'}</span>
      </div>
      ${!opts.compact ? `
        <div class="summary-kv-row">
          <span class="summary-kv-label">Largest expense</span>
          <span class="summary-kv-val num">${largestExp ? fmtCurrencyExact(largestExp.amount) : '—'}</span>
        </div>
      ` : ''}
      <div class="summary-kv-row">
        <span class="summary-kv-label">Average transaction</span>
        <span class="summary-kv-val num">${fmtCurrencyExact(avgVal)}</span>
      </div>
      ${!opts.compact ? `
        <div class="summary-kv-row">
          <span class="summary-kv-label">Total income</span>
          <span class="summary-kv-val num is-positive">+${fmtCurrencyExact(totalIncome)}</span>
        </div>
      ` : ''}
      <div class="summary-kv-row">
        <span class="summary-kv-label">Total spending</span>
        <span class="summary-kv-val num">${fmtCurrencyExact(totalSpending)}</span>
      </div>
      ${!opts.compact ? `
        <div class="summary-kv-row">
          <span class="summary-kv-label">First transaction</span>
          <span class="summary-kv-val">${escapeHtml(firstDate)}</span>
        </div>
        <div class="summary-kv-row">
          <span class="summary-kv-label">Last transaction</span>
          <span class="summary-kv-val">${escapeHtml(lastDate)}</span>
        </div>
      ` : ''}
    </div>
    <div class="summary-kv-footer">
      <button type="button" class="btn-link-teal" onclick="exportFilteredTransactionsCsv(${exportArg})">Download CSV</button>
    </div>
  `;
}
window.renderTransactionsSummaryHtml = renderTransactionsSummaryHtml;

async function loadTransactions() {
  try {
    const search = document.getElementById('txSearchInput')?.value || '';
    const catId = document.getElementById('txCategoryFilter')?.value || '';
    const member = document.getElementById('txMemberFilter')?.value || '';
    const params = new URLSearchParams();
    if (state.selectedMonth && !['all', 'avg', 'steady'].includes(state.selectedMonth)) params.set('month', state.selectedMonth);
    if (catId) params.set('category_id', catId);
    if (member) params.set('member', member);
    if (search) params.set('search', search);
    const data = await api(`/api/transactions?${params.toString()}`);
    state.ledgerTransactions = data.transactions || [];
    state.txDisplayLimit = 120;
    renderTransactionsView();
  } catch (err) {
    showToast(`Could not load transactions: ${err.message}`, { variant: 'error' });
  }
}

function renderTransactionsView() {
  const bodyEl = document.getElementById('transactionsGroupedBody');
  const railEl = document.getElementById('transactionsSummaryRail');
  const countEl = document.getElementById('txCountLabel');
  const clearBtn = document.getElementById('clearTxFiltersBtn');
  if (!bodyEl) return;

  const typeFilter = document.getElementById('txTypeFilter')?.value || '';
  const sortMode = document.getElementById('txSortSelect')?.value || 'date_desc';
  const hasAnyFilter = Boolean(
    document.getElementById('txSearchInput')?.value ||
    document.getElementById('txCategoryFilter')?.value ||
    document.getElementById('txMemberFilter')?.value ||
    typeFilter
  );
  if (clearBtn) clearBtn.style.display = hasAnyFilter ? 'inline-flex' : 'none';

  let rows = [...(state.ledgerTransactions || [])];
  if (typeFilter === 'expense') rows = rows.filter(t => t.type === 'expense');
  else if (typeFilter === 'income') rows = rows.filter(t => t.type === 'income');
  else if (typeFilter === 'transfer') rows = rows.filter(t => t.type === 'transfer');
  else if (typeFilter === 'one_time') rows = rows.filter(t => Boolean(t.is_one_time));
  else if (typeFilter === 'receipt') rows = rows.filter(t => Boolean(t.receipt?.items?.length));

  rows.sort((a, b) => {
    if (sortMode === 'date_asc') return String(a.tx_date).localeCompare(String(b.tx_date)) || (a.id - b.id);
    if (sortMode === 'amount_desc') return Number(b.amount) - Number(a.amount);
    if (sortMode === 'amount_asc') return Number(a.amount) - Number(b.amount);
    return String(b.tx_date).localeCompare(String(a.tx_date)) || (b.id - a.id);
  });

  state.filteredTransactions = rows;
  if (countEl) {
    countEl.textContent = hasAnyFilter
      ? `Filtered transactions (${rows.length})`
      : `All transactions (${rows.length})`;
  }

  const visible = rows.slice(0, state.txDisplayLimit);
  const moreBtn = rows.length > state.txDisplayLimit
    ? `<div style="padding:0.9rem; text-align:center; border-top:1px solid var(--border-subtle);">
         <button type="button" class="btn btn-secondary btn-sm" onclick="loadMoreTransactions()">Show more (${rows.length - state.txDisplayLimit} remaining)</button>
       </div>`
    : '';

  bodyEl.innerHTML = renderDateGroupedLedgerHtml(visible) + moreBtn;
  if (railEl) railEl.innerHTML = renderTransactionsSummaryHtml(rows, { exportSource: 'ledger' });
}

window.loadMoreTransactions = () => {
  state.txDisplayLimit += 120;
  renderTransactionsView();
};

window.clearTransactionFilters = () => {
  ['txSearchInput', 'txCategoryFilter', 'txTypeFilter', 'txMemberFilter'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });
  loadTransactions();
};

window.exportFilteredTransactionsCsv = (source = 'ledger') => {
  const rows = source === 'summary'
    ? (state.lastSummaryExportRows || [])
    : (state.filteredTransactions && state.filteredTransactions.length > 0
      ? state.filteredTransactions
      : (state.ledgerTransactions || state.periodTransactions || []));
  if (rows.length === 0) {
    showToast('No transactions to export.');
    return;
  }
  const header = ['Date', 'Merchant', 'Category', 'Type', 'Amount', 'Account', 'Member', 'OneTime', 'SpreadMonths', 'RawDescription'];
  const lines = [header.join(',')];
  rows.forEach(t => {
    lines.push([
      t.tx_date,
      t.merchant,
      t.category_name,
      t.type,
      t.type === 'expense' ? (-Math.abs(t.amount)).toFixed(2) : Number(t.amount).toFixed(2),
      t.account_name,
      t.member,
      t.is_one_time ? 'Yes' : 'No',
      t.spread_months || 1,
      t.raw_description
    ].map(escCsvCell).join(','));
  });
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  downloadBlob(blob, `hearth-transactions-${new Date().toISOString().slice(0, 10)}.csv`);
  showToast(`Exported ${rows.length} transactions to CSV.`, { variant: 'success' });
};

/* ==========================================================================
   SLIDE-OVER INSPECTOR DRAWERS (Transactions & Accounts)
   ========================================================================== */
function openSlideover(title, subtitle, bodyHtml, footerHtml = '') {
  document.getElementById('slideoverTitle').textContent = title;
  document.getElementById('slideoverSubtitle').textContent = subtitle || '';
  document.getElementById('slideoverBody').innerHTML = bodyHtml;
  const foot = document.getElementById('slideoverFooter');
  if (footerHtml) {
    foot.style.display = 'flex';
    foot.innerHTML = footerHtml;
  } else {
    foot.style.display = 'none';
    foot.innerHTML = '';
  }
  document.getElementById('slideoverBackdrop')?.classList.add('open');
  const panel = document.getElementById('detailSlideover');
  if (panel) {
    panel.classList.add('open');
    panel.setAttribute('aria-hidden', 'false');
    openDialogLayer('detailSlideover', closeSlideover);
    const focusables = getFocusableIn(panel);
    if (focusables[0]) focusables[0].focus();
  }
}

window.closeSlideover = () => {
  state.selectedTxId = null;
  state.selectedAccountSlug = null;
  document.getElementById('slideoverBackdrop')?.classList.remove('open');
  const panel = document.getElementById('detailSlideover');
  if (panel) {
    panel.classList.remove('open');
    panel.setAttribute('aria-hidden', 'true');
  }
  document.querySelectorAll('.tx-row.is-selected').forEach(el => el.classList.remove('is-selected'));
  closeDialogLayer('detailSlideover');
};

function findCachedTransaction(txId) {
  const idNum = Number(txId);
  return (state.ledgerTransactions || []).find(t => Number(t.id) === idNum)
    || (state.periodTransactions || []).find(t => Number(t.id) === idNum)
    || (state.allTransactions || []).find(t => Number(t.id) === idNum)
    || null;
}

window.openTransactionSlideover = (txId) => {
  const t = findCachedTransaction(txId);
  if (!t) return;
  state.selectedTxId = t.id;
  document.querySelectorAll('.tx-row').forEach(r => {
    r.classList.toggle('is-selected', Number(r.dataset.txId) === Number(t.id));
  });

  const isIncome = t.type === 'income';
  const isTransfer = t.type === 'transfer';
  const curCadence = t.is_one_time ? 'one_time' : (t.is_recurring ? 'fixed' : 'regular');
  const spread = Number(t.spread_months || 1);
  const p1Name = (state.dashboard?.settings?.partner_1_name || 'Jordan').trim() || 'Jordan';
  const p2Name = (state.dashboard?.settings?.partner_2_name || 'Taylor').trim() || 'Taylor';
  const rec = t.receipt;
  const hasReceipt = rec && Array.isArray(rec.items) && rec.items.length > 0;

  const catOptions = (state.categories || []).map(c =>
    `<option value="${c.id}" ${Number(c.id) === Number(t.category_id) ? 'selected' : ''}>${escapeHtml(c.name)}${c.is_fixed && !c.is_income && !c.is_transfer ? ' (Fixed)' : ''}</option>`
  ).join('');

  const receiptHtml = hasReceipt ? `
    <div style="margin-top:1.1rem; padding-top:1rem; border-top:1px solid var(--border);">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.65rem;">
        <div>
          <div style="font-size:0.86rem; font-weight:700; color:var(--text);">Itemized Receipt (${rec.items.length} items)</div>
          <div style="font-size:0.74rem; color:var(--text-muted);">${escapeHtml(rec.merchant)} · ${escapeHtml(rec.receipt_date)} · Tax ${fmtCurrencyExact(rec.tax_amount)}</div>
        </div>
        <button type="button" class="btn btn-danger btn-sm" onclick="unlinkReceipt(${rec.id})">Unlink</button>
      </div>
      <div style="display:flex; flex-direction:column; gap:0.4rem;">
        ${rec.items.map(it => `
          <div style="display:flex; justify-content:space-between; align-items:center; padding:0.45rem 0.65rem; background:var(--bg-subtle); border-radius:var(--radius-xs); font-size:0.8rem;">
            <div>
              <div style="font-weight:500; color:var(--text);">${escapeHtml(it.item_name)}</div>
              <div style="font-size:0.71rem; color:var(--text-muted);">${escapeHtml(it.sub_category)}${it.quantity > 1 ? ` · Qty ${it.quantity}` : ''}</div>
            </div>
            <strong class="num">${fmtCurrencyExact(it.total_price)}</strong>
          </div>
        `).join('')}
      </div>
    </div>
  ` : '';

  const bodyHtml = `
    <div style="display:flex; justify-content:space-between; align-items:baseline; padding-bottom:1rem; margin-bottom:1rem; border-bottom:1px solid var(--border-subtle);">
      <div>
        <div style="font-size:0.76rem; color:var(--text-muted);">${escapeHtml(fmtLongDate(t.tx_date))}</div>
        <div style="font-size:0.8rem; color:var(--text-secondary); margin-top:2px;">${escapeHtml(t.account_name || 'Checking')}</div>
      </div>
      <div class="num" style="font-size:1.55rem; font-weight:700; color:${isIncome ? 'var(--positive-text)' : (isTransfer ? 'var(--text-muted)' : 'var(--text)')};">
        ${isIncome ? '+' : (isTransfer ? '⇄ ' : '')}${fmtCurrencyExact(t.amount)}
      </div>
    </div>

    <div class="form-group">
      <label for="soTxMerchant">Merchant</label>
      <input type="text" id="soTxMerchant" value="${escapeHtml(t.merchant)}" />
    </div>

    <div class="form-group">
      <label for="soTxCategory">Category (auto-learns merchant rule)</label>
      <select id="soTxCategory">${catOptions}</select>
    </div>

    ${!isIncome && !isTransfer ? `
      <div class="form-group">
        <label>Spend Cadence</label>
        <div class="segmented-control" id="soTxCadenceCtrl">
          <button type="button" class="segmented-btn ${curCadence === 'regular' ? 'active' : ''}" data-cad="regular" onclick="selectSlideoverCadence('regular')">Regular</button>
          <button type="button" class="segmented-btn ${curCadence === 'fixed' ? 'active' : ''}" data-cad="fixed" onclick="selectSlideoverCadence('fixed')">Fixed Bill</button>
          <button type="button" class="segmented-btn ${curCadence === 'one_time' ? 'active' : ''}" data-cad="one_time" onclick="selectSlideoverCadence('one_time')">One-Time</button>
        </div>
        <input type="hidden" id="soTxCadence" value="${curCadence}" />
      </div>

      <div class="grid-equal" style="gap:0.7rem; margin-bottom:0;">
        <div class="form-group">
          <label for="soTxSpread">Amortize Bill</label>
          <select id="soTxSpread">
            <option value="1" ${spread === 1 ? 'selected' : ''}>Monthly (1x)</option>
            <option value="6" ${spread === 6 ? 'selected' : ''}>6-Month Spread</option>
            <option value="12" ${spread === 12 ? 'selected' : ''}>12-Month Spread</option>
          </select>
        </div>
        <div class="form-group">
          <label for="soTxMember">Member</label>
          <select id="soTxMember">
            <option value="Joint" ${t.member === 'Joint' ? 'selected' : ''}>Joint</option>
            <option value="Partner 1" ${t.member === 'Partner 1' ? 'selected' : ''}>${escapeHtml(p1Name)}</option>
            <option value="Partner 2" ${t.member === 'Partner 2' ? 'selected' : ''}>${escapeHtml(p2Name)}</option>
          </select>
        </div>
      </div>
    ` : `
      <div class="form-group">
        <label for="soTxMember">Member</label>
        <select id="soTxMember">
          <option value="Joint" ${t.member === 'Joint' ? 'selected' : ''}>Joint</option>
          <option value="Partner 1" ${t.member === 'Partner 1' ? 'selected' : ''}>${escapeHtml(p1Name)}</option>
          <option value="Partner 2" ${t.member === 'Partner 2' ? 'selected' : ''}>${escapeHtml(p2Name)}</option>
        </select>
      </div>
    `}

    <div class="form-group">
      <label for="soTxNotes">Notes</label>
      <input type="text" id="soTxNotes" value="${escapeHtml(t.notes || '')}" placeholder="Add a note..." />
    </div>

    <div class="form-group" style="margin-bottom:0;">
      <label>Original Statement Text</label>
      <div class="mono" style="font-size:0.75rem; color:var(--text-muted); background:var(--bg-subtle); padding:0.55rem 0.7rem; border-radius:var(--radius-xs); word-break:break-word;">
        ${escapeHtml(t.raw_description || t.merchant)}
      </div>
    </div>

    ${receiptHtml}
  `;

  const footerHtml = `
    <button type="button" class="btn btn-danger btn-sm" onclick="deleteTransactionFromSlideover(${t.id})">Delete</button>
    <div style="display:flex; gap:0.5rem;">
      <button type="button" class="btn btn-secondary btn-sm" onclick="closeSlideover()">Cancel</button>
      <button type="button" class="btn btn-sm" id="soSaveTxBtn" onclick="saveTransactionFromSlideover(${t.id})">Save changes</button>
    </div>
  `;

  openSlideover('Transaction Details', t.type.charAt(0).toUpperCase() + t.type.slice(1), bodyHtml, footerHtml);
};

window.selectSlideoverCadence = (val) => {
  const hidden = document.getElementById('soTxCadence');
  if (hidden) hidden.value = val;
  document.querySelectorAll('#soTxCadenceCtrl .segmented-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.cad === val);
  });
};

window.saveTransactionFromSlideover = async (txId) => {
  try {
    await withButtonLoading('soSaveTxBtn', 'Saving...', async () => {
      const merchant = document.getElementById('soTxMerchant')?.value.trim();
      const categoryId = Number(document.getElementById('soTxCategory')?.value || 0);
      const cadence = document.getElementById('soTxCadence')?.value;
      const spread = Number(document.getElementById('soTxSpread')?.value || 1);
      const member = document.getElementById('soTxMember')?.value || 'Joint';
      const notes = document.getElementById('soTxNotes')?.value || '';

      const payload = {
        merchant,
        category_id: categoryId,
        member,
        notes,
        spread_months: spread,
        learn_rule: true
      };
      if (cadence) {
        payload.is_recurring = cadence === 'fixed' ? 1 : 0;
        payload.is_one_time = cadence === 'one_time' ? 1 : 0;
      }

      const res = await api(`/api/transactions/${txId}`, { method: 'PUT', body: JSON.stringify(payload) });
      closeSlideover();
      if (res.learnedRule) {
        showToast(`Saved & learned rule "${res.learnedRule.pattern}" (${res.learnedRule.updatedChanges} updated).`, { variant: 'success' });
      } else {
        showToast('Transaction updated.', { variant: 'success' });
      }
      state.allTransactions = [];
      await loadCategoriesAndRules();
      await loadDashboard();
      if (state.activeTab === 'transactions') await loadTransactions();
    });
  } catch (err) {
    showToast(`Could not update transaction: ${err.message}`, { variant: 'error' });
  }
};

window.deleteTransactionFromSlideover = async (txId) => {
  closeSlideover();
  await window.deleteTransaction(txId);
};

window.openAccountSlideover = (slug) => {
  const accounts = state.dashboard?.netWorthSummary?.accounts || [];
  const a = accounts.find(x => x.slug === slug);
  if (!a) return;
  state.selectedAccountSlug = slug;
  const isDebt = a.account_type === 'liability';
  const inst = window.HearthViews.getInstitutionStyle(a.institution, a.name);

  const bodyHtml = `
    <div style="display:flex; align-items:center; gap:0.75rem; padding-bottom:1rem; margin-bottom:1rem; border-bottom:1px solid var(--border-subtle);">
      <span class="inst-badge" style="background:${inst.bg}; color:${inst.fg}; width:40px; height:40px; font-size:0.8rem;">${escapeHtml(inst.code)}</span>
      <div>
        <div style="font-size:0.98rem; font-weight:700; color:var(--text);">${escapeHtml(a.name)}</div>
        <div style="font-size:0.78rem; color:var(--text-muted);">${escapeHtml(a.institution)} · ${escapeHtml(a.owner)}</div>
      </div>
    </div>

    <div class="grid-equal" style="gap:0.75rem; margin-bottom:1.1rem;">
      <div class="bridge-box">
        <div class="bridge-label">Live Balance</div>
        <div class="metric-val num" style="color:${isDebt ? 'var(--negative-text)' : 'var(--text)'};">${isDebt ? '-' : ''}${fmtCurrencyExact(a.current_balance)}</div>
      </div>
      <div class="bridge-box">
        <div class="bridge-label">12-Month Projected</div>
        <div class="metric-val num">${isDebt ? '-' : ''}${fmtCurrencyExact(a.projected_12mo_balance)}</div>
      </div>
    </div>

    <div class="form-group">
      <label>Auto-Rollforward Rule</label>
      <div style="font-size:0.81rem; color:var(--text-secondary); background:var(--bg-subtle); padding:0.65rem 0.8rem; border-radius:var(--radius-xs); line-height:1.5;">
        ${escapeHtml(a.auto_status_text || a.auto_rule_desc || 'Manual balance snapshot')}
      </div>
    </div>

    ${a.interest_rate ? `
      <div style="display:flex; justify-content:space-between; font-size:0.82rem; padding:0.5rem 0; border-bottom:1px solid var(--border-subtle); margin-bottom:0.9rem;">
        <span style="color:var(--text-muted);">${isDebt ? 'Loan APR' : 'Expected Rate / Yield'}</span>
        <strong class="num">${Number(a.interest_rate).toFixed(2)}%</strong>
      </div>
    ` : ''}

    <div style="padding-top:0.4rem;">
      <div style="font-size:0.86rem; font-weight:700; margin-bottom:0.65rem;">True-Up Baseline Snapshot</div>
      <div class="form-group">
        <label for="soAccBal">Verified Balance ($)</label>
        <input type="number" step="0.01" id="soAccBal" class="num" value="${Number(a.baseline_balance || 0).toFixed(2)}" />
      </div>
      <div class="form-group">
        <label for="soAccDate">Snapshot Date</label>
        <input type="date" id="soAccDate" value="${escapeHtml(a.baseline_date || new Date().toISOString().slice(0, 10))}" />
      </div>
    </div>
  `;

  const footerHtml = `
    <span style="font-size:0.75rem; color:var(--text-muted);">Auto-updates from future statements</span>
    <div style="display:flex; gap:0.5rem;">
      <button type="button" class="btn btn-secondary btn-sm" onclick="closeSlideover()">Close</button>
      <button type="button" class="btn btn-sm" id="soSaveAccBtn" onclick="saveAccountFromSlideover()">Save balance</button>
    </div>
  `;

  openSlideover('Account Details', isDebt ? 'Liability' : 'Asset', bodyHtml, footerHtml);
};

window.saveAccountFromSlideover = async (explicitSlug = null) => {
  const slug = explicitSlug || state.selectedAccountSlug;
  if (!slug) return;
  const newBal = parseFloat(document.getElementById('soAccBal')?.value);
  const newDt = (document.getElementById('soAccDate')?.value || new Date().toISOString().slice(0, 10)).trim();
  if (!Number.isFinite(newBal) || newBal < 0) {
    showToast('Enter a valid non-negative balance.', { variant: 'error' });
    return;
  }
  try {
    await withButtonLoading('soSaveAccBtn', 'Saving...', async () => {
      const retMonth = state.selectedMonth || 'avg';
      const data = await api(`/api/accounts/${encodeURIComponent(slug)}`, {
        method: 'PUT',
        body: JSON.stringify({ baseline_balance: newBal, baseline_date: newDt, month: retMonth })
      });
      if (data?.dashboard) {
        state.dashboard = { ...(state.dashboard || {}), ...data.dashboard };
      }
      closeSlideover();
      await loadDashboard();
      showToast(`Updated snapshot balance to ${fmtCurrencyExact(newBal)}.`, { variant: 'success' });
    });
  } catch (err) {
    showToast(`Could not update balance: ${err.message}`, { variant: 'error' });
  }
};

/* ==========================================================================
   TRANSACTION MUTATIONS, BUDGETS, SCENARIO SETTINGS
   ========================================================================== */
async function restoreDeletedTransaction(snapshot) {
  if (!snapshot) return;
  await api('/api/transactions', {
    method: 'POST',
    body: JSON.stringify({
      tx_date: snapshot.tx_date,
      merchant: snapshot.merchant,
      raw_description: snapshot.raw_description || snapshot.merchant,
      amount: snapshot.amount,
      type: snapshot.type || 'expense',
      category_id: snapshot.category_id || 0,
      spread_months: snapshot.spread_months || 1,
      is_recurring: snapshot.is_recurring ? 1 : 0,
      is_one_time: snapshot.is_one_time ? 1 : 0,
      member: snapshot.member || 'Joint',
      account_name: snapshot.account_name || 'Manual Entry',
      learn_rule: false
    })
  });
  state.allTransactions = [];
  await loadDashboard();
  if (state.activeTab === 'transactions') await loadTransactions();
  showToast(`Restored "${snapshot.merchant}".`, { variant: 'success' });
}

window.deleteTransaction = async (txId) => {
  const snapshot = findCachedTransaction(txId);
  try {
    await api(`/api/transactions/${txId}`, { method: 'DELETE' });
    state.allTransactions = [];
    await loadDashboard();
    if (state.activeTab === 'transactions') await loadTransactions();
    showToast(
      snapshot ? `Deleted "${snapshot.merchant}".` : 'Transaction deleted.',
      snapshot ? { actionLabel: 'Undo', onAction: () => restoreDeletedTransaction(snapshot) } : {}
    );
  } catch (err) {
    showToast(`Could not delete transaction: ${err.message}`, { variant: 'error' });
  }
};

async function handleAddTransaction() {
  const errEl = document.getElementById('addTxErrorMsg');
  if (errEl) errEl.style.display = 'none';
  const txDate = document.getElementById('addTxDate').value;
  const merchant = document.getElementById('addTxMerchant').value.trim();
  const amount = parseFloat(document.getElementById('addTxAmount').value);
  const txType = document.getElementById('addTxType')?.value || 'expense';
  const categoryId = document.getElementById('addTxCategory').value;
  const spreadMonths = Number(document.getElementById('addTxSpread')?.value || 1);
  const member = document.getElementById('addTxMember').value;
  const learnRule = document.getElementById('addTxLearnRule').checked;

  if (!merchant || isNaN(amount) || amount <= 0) {
    if (errEl) {
      errEl.textContent = 'Enter a merchant name and a positive dollar amount.';
      errEl.style.display = 'block';
    }
    return;
  }
  try {
    await withButtonLoading('submitAddTxBtn', 'Saving...', async () => {
      await api('/api/transactions', {
        method: 'POST',
        body: JSON.stringify({
          tx_date: txDate,
          merchant,
          amount,
          type: txType,
          category_id: categoryId ? Number(categoryId) : 0,
          spread_months: txType === 'expense' ? spreadMonths : 1,
          member,
          learn_rule: learnRule
        })
      });
      closeAddTransactionModal();
      document.getElementById('addTxMerchant').value = '';
      document.getElementById('addTxAmount').value = '';
      document.getElementById('addTxSpread').value = '1';
      showToast('Transaction saved.', { variant: 'success' });
      await loadDashboard();
      if (state.activeTab === 'transactions') await loadTransactions();
    });
  } catch (err) {
    if (errEl) {
      errEl.textContent = `Could not save transaction: ${err.message}`;
      errEl.style.display = 'block';
    }
  }
}

window.updateCategoryBudget = async (id, val) => {
  try {
    await api(`/api/categories/${id}`, { method: 'PUT', body: JSON.stringify({ monthly_budget: Number(val) }) });
    showToast('Budget updated.', { variant: 'success' });
    await loadDashboard();
    renderSettingsBudgets();
  } catch (err) {
    showToast(`Could not update budget: ${err.message}`, { variant: 'error' });
  }
};

window.syncBudgetsToHistoricals = async () => {
  try {
    const res = await api('/api/budgets/sync-historicals', { method: 'POST' });
    showToast(res.message || 'Synced budgets to historical averages.', { variant: 'success' });
    await loadCategoriesAndRules();
    await loadDashboard();
  } catch (err) {
    showToast(`Could not sync budgets: ${err.message}`, { variant: 'error' });
  }
};

window.updateScenarioSetting = async (key, val) => {
  try {
    await api('/api/settings', { method: 'PUT', body: JSON.stringify({ [key]: String(val) }) });
    showToast('Updated bridge scenario.');
    await loadDashboard();
  } catch (err) {
    showToast(`Could not update scenario: ${err.message}`, { variant: 'error' });
  }
};

window.quickUpdate401k = async (partner1Annual, partner2Pct) => {
  try {
    const p2Name = (state.dashboard?.settings?.partner_2_name || 'Partner 2').trim() || 'Partner 2';
    await api('/api/settings', {
      method: 'PUT',
      body: JSON.stringify({ partner1_401k_annual: String(partner1Annual), partner2_401k_pct: String(partner2Pct) })
    });
    showToast(`Updated ${p2Name}'s 401(k) rate to ${partner2Pct}%.`, { variant: 'success' });
    await loadDashboard();
  } catch (err) {
    showToast(`Could not update 401(k): ${err.message}`, { variant: 'error' });
  }
};

window.toggleTxOneTime = async (txId, newVal) => {
  try {
    const isOneTime = Number(newVal) === 1;
    await api(`/api/transactions/${txId}`, { method: 'PUT', body: JSON.stringify({ is_one_time: isOneTime ? 1 : 0, learn_rule: false }) });
    showToast(isOneTime ? 'Marked as one-time purchase.' : 'Restored to regular monthly spending.');
    state.allTransactions = [];
    await loadDashboard();
    if (state.activeTab === 'transactions') await loadTransactions();
    await refreshOpenDrilldownPreservingState();
  } catch (err) {
    showToast(`Could not update transaction: ${err.message}`, { variant: 'error' });
  }
};

/* ==========================================================================
   CATEGORIES, RULES & MERCHANTS DIRECTORY
   ========================================================================== */
async function loadCategoriesAndRules() {
  const data = await api('/api/categories');
  state.categories = data.categories || [];
  state.rules = data.rules || [];

  const filterSel = document.getElementById('txCategoryFilter');
  if (filterSel) {
    const cur = filterSel.value;
    filterSel.innerHTML = `<option value="">All categories</option>` + state.categories.map(c =>
      `<option value="${c.id}" ${String(c.id) === String(cur) ? 'selected' : ''}>${escapeHtml(c.name)}</option>`
    ).join('');
  }
  const addCat = document.getElementById('addTxCategory');
  if (addCat) {
    addCat.innerHTML = `<option value="">Auto-detect from merchant name</option>` +
      state.categories.map(c => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('');
  }
  const ruleCat = document.getElementById('newRuleCategory');
  if (ruleCat) {
    ruleCat.innerHTML = state.categories.map(c => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('');
  }
  renderRulesTable();
  renderSettingsBudgets();
}

function renderRulesTable() {
  const tbody = document.getElementById('rulesTableBody');
  if (!tbody) return;
  tbody.innerHTML = (state.rules || []).map(r => `
    <tr>
      <td class="mono" style="font-size:0.78rem; font-weight:600;">${escapeHtml(r.pattern)}</td>
      <td style="font-weight:500;">${escapeHtml(r.normalized_merchant)}</td>
      <td><span class="badge badge-neutral">${escapeHtml(r.category_name)}</span></td>
      <td>${r.is_recurring ? 'Recurring' : 'Standard'}</td>
      <td>${r.learned_from_user ? '<span class="badge badge-down">Learned</span>' : '<span class="badge badge-neutral">Built-in</span>'}</td>
      <td style="text-align:right;"><button class="btn btn-ghost btn-sm" type="button" onclick="deleteRule(${r.id})" aria-label="Delete rule">Remove</button></td>
    </tr>
  `).join('');
}

async function handleAddRule() {
  const pattern = document.getElementById('newRulePattern').value.trim();
  const merchant = document.getElementById('newRuleMerchant').value.trim();
  const categoryId = document.getElementById('newRuleCategory').value;
  if (!pattern) {
    showToast('Enter a statement keyword pattern first.', { variant: 'error' });
    return;
  }
  try {
    await api('/api/rules', {
      method: 'POST',
      body: JSON.stringify({ pattern, normalized_merchant: merchant || pattern, category_id: Number(categoryId) })
    });
    document.getElementById('newRulePattern').value = '';
    document.getElementById('newRuleMerchant').value = '';
    showToast(`Added categorization rule for "${pattern}".`, { variant: 'success' });
    await loadCategoriesAndRules();
  } catch (err) {
    showToast(`Could not add rule: ${err.message}`, { variant: 'error' });
  }
}

window.deleteRule = async (id) => {
  const ok = await confirmAction({
    title: 'Delete rule?',
    message: 'Future statement imports will no longer auto-match this merchant pattern.',
    confirmLabel: 'Delete rule',
    danger: true
  });
  if (!ok) return;
  try {
    await api(`/api/rules/${id}`, { method: 'DELETE' });
    showToast('Rule deleted.', { variant: 'success' });
    await loadCategoriesAndRules();
  } catch (err) {
    showToast(`Could not delete rule: ${err.message}`, { variant: 'error' });
  }
};

async function loadVendorsData() {
  try {
    const data = await api('/api/vendors');
    state.vendors = data.vendors || [];
    if (data.categories?.length) state.categories = data.categories;
    const catFilter = document.getElementById('vendorCategoryFilter');
    if (catFilter) {
      const curVal = catFilter.value;
      catFilter.innerHTML = `<option value="">All categories</option>` +
        state.categories.filter(c => !c.is_income).map(c => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('');
      catFilter.value = curVal;
    }
    renderVendorsView();
  } catch (err) {
    showToast(`Could not load merchants: ${err.message}`, { variant: 'error' });
  }
}
window.loadVendorsData = loadVendorsData;

function renderVendorsView() {
  const tbody = document.getElementById('vendorsTableBody');
  const kpiEl = document.getElementById('vendorKpis');
  if (!tbody) return;

  const allVendors = state.vendors || [];
  const q = (document.getElementById('vendorSearchInput')?.value || '').trim().toUpperCase();
  const catId = document.getElementById('vendorCategoryFilter')?.value || '';
  const typeFilter = document.getElementById('vendorTypeFilter')?.value || '';

  const oneTimeCount = allVendors.filter(v => v.is_one_time).length;
  const fixedCount = allVendors.filter(v => v.is_recurring && !v.is_one_time).length;
  const regularCount = allVendors.length - oneTimeCount - fixedCount;

  if (kpiEl) {
    kpiEl.innerHTML = `
      <button type="button" class="report-kpi-card" style="cursor:pointer; font-family:inherit; width:100%;" onclick="document.getElementById('vendorTypeFilter').value=''; renderVendorsView();">
        <div class="report-kpi-val num">${allVendors.length}</div>
        <div class="report-kpi-label">Active Merchants</div>
      </button>
      <button type="button" class="report-kpi-card" style="cursor:pointer; font-family:inherit; width:100%;" onclick="document.getElementById('vendorTypeFilter').value='fixed'; renderVendorsView();">
        <div class="report-kpi-val num">${fixedCount}</div>
        <div class="report-kpi-label">Fixed Payees</div>
      </button>
      <button type="button" class="report-kpi-card" style="cursor:pointer; font-family:inherit; width:100%;" onclick="document.getElementById('vendorTypeFilter').value='regular'; renderVendorsView();">
        <div class="report-kpi-val num">${regularCount}</div>
        <div class="report-kpi-label">Regular Merchants</div>
      </button>
      <button type="button" class="report-kpi-card" style="cursor:pointer; font-family:inherit; width:100%;" onclick="document.getElementById('vendorTypeFilter').value='one_time'; renderVendorsView();">
        <div class="report-kpi-val num">${oneTimeCount}</div>
        <div class="report-kpi-label">One-Time Merchants</div>
      </button>
    `;
  }

  const filtered = allVendors.filter(v => {
    const sRaw = v.sample_raw || (Array.isArray(v.sample_descriptions) && v.sample_descriptions[0]) || v.pattern || '';
    if (q && !`${v.merchant} ${sRaw} ${v.category_name}`.toUpperCase().includes(q)) return false;
    if (catId && String(v.category_id) !== String(catId)) return false;
    if (typeFilter === 'one_time' && !v.is_one_time) return false;
    if (typeFilter === 'fixed' && (!v.is_recurring || v.is_one_time)) return false;
    if (typeFilter === 'regular' && (v.is_recurring || v.is_one_time)) return false;
    return true;
  });
  state.vendorsFiltered = filtered;

  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="8" style="text-align:center; padding:2rem; color:var(--text-muted);">No merchants match this filter.</td></tr>`;
    return;
  }

  const chkMos = Math.max(1, state.dashboard?.checkingMonths || 6);
  tbody.innerHTML = filtered.map((v, idx) => {
    const catOptions = state.categories.map(c =>
      `<option value="${c.id}" ${Number(c.id) === Number(v.category_id) ? 'selected' : ''}>${escapeHtml(c.name)}</option>`
    ).join('');
    const curType = v.is_one_time ? 'one_time' : (v.is_recurring ? 'fixed' : 'regular');
    const totalAmt = Number(v.total_amount ?? v.total_spend ?? 0);
    const activeMos = Math.max(1, Number(v.months_active_count || 1));
    const monthlyAvg = Number(v.monthly_avg ?? (v.is_recurring ? (totalAmt / activeMos) : (totalAmt / chkMos)));
    const sampleRaw = v.sample_raw || (Array.isArray(v.sample_descriptions) && v.sample_descriptions[0]) || v.rule_pattern || v.merchant || '';
    const lastDate = v.last_date || v.last_tx_date || '';
    return `
      <tr>
        <td style="font-weight:600;">
          <button type="button" class="table-row-link" onclick="openVendorDrilldownByIdx(${idx})">${escapeHtml(v.merchant)}</button>
        </td>
        <td class="mono" style="font-size:0.73rem; color:var(--text-muted); max-width:210px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" title="${escapeHtml(sampleRaw)}">${escapeHtml(sampleRaw)}</td>
        <td>
          <select id="vendor-cat-${idx}" aria-label="Category for ${escapeHtml(v.merchant)}" onchange="assignVendorRowByIdx(${idx})" style="padding:0.28rem 0.45rem; font-size:0.8rem; min-width:170px;">${catOptions}</select>
        </td>
        <td>
          <select id="vendor-type-${idx}" aria-label="Cadence for ${escapeHtml(v.merchant)}" onchange="assignVendorRowByIdx(${idx})" style="padding:0.28rem 0.45rem; font-size:0.78rem;">
            <option value="regular" ${curType === 'regular' ? 'selected' : ''}>Regular monthly</option>
            <option value="fixed" ${curType === 'fixed' ? 'selected' : ''}>Fixed recurring</option>
            <option value="one_time" ${curType === 'one_time' ? 'selected' : ''}>One-time</option>
          </select>
        </td>
        <td class="num" style="text-align:center;">${v.tx_count}</td>
        <td class="num" style="text-align:right; color:var(--text-secondary);">${v.is_one_time ? '<span class="badge badge-neutral">Excluded</span>' : `${fmtCurrency(monthlyAvg)}/mo`}</td>
        <td class="num" style="text-align:right; font-weight:600;">${fmtCurrencyExact(totalAmt)}</td>
        <td style="white-space:nowrap; font-size:0.78rem; color:var(--text-muted);">${escapeHtml(lastDate)}</td>
      </tr>
    `;
  }).join('');
}
window.renderVendorsView = renderVendorsView;

window.openVendorDrilldownByIdx = (idx) => {
  const v = state.vendorsFiltered?.[idx];
  if (!v) return;
  openDrilldown('vendor', v.merchant);
};

window.assignVendorRowByIdx = async (idx) => {
  const v = state.vendorsFiltered?.[idx];
  if (!v) return;
  const pattern = v.rule_pattern || v.pattern || String(v.merchant || '').toUpperCase();
  await window.assignVendorRow(idx, v.merchant, pattern);
};

window.assignVendorRow = async (idx, merchant, pattern) => {
  try {
    const categoryId = Number(document.getElementById(`vendor-cat-${idx}`)?.value || 0);
    const typeVal = document.getElementById(`vendor-type-${idx}`)?.value || 'regular';
    const res = await api('/api/vendors/assign', {
      method: 'POST',
      body: JSON.stringify({
        merchant,
        pattern,
        category_id: categoryId,
        is_recurring: typeVal === 'fixed',
        is_one_time: typeVal === 'one_time'
      })
    });
    state.vendors = res.vendors || state.vendors;
    state.allTransactions = [];
    showToast(res.message || 'Merchant updated.', { variant: 'success' });
    renderVendorsView();
    await loadDashboard();
  } catch (err) {
    showToast(`Could not update merchant: ${err.message}`, { variant: 'error' });
  }
};

window.runDataHygieneCleanup = async () => {
  const ok = await confirmAction({
    title: 'Clean up Insurance & P2P transfers?',
    message: 'Moves insurance charges into Insurance (auto-spreading 6-month bills >= $600) and marks P2P / stop-payment entries as internal transfers.',
    confirmLabel: 'Run cleanup',
    danger: false
  });
  if (!ok) return;
  try {
    await withButtonLoading('hygieneCleanupBtn', 'Cleaning...', async () => {
      const res = await api('/api/hygiene/cleanup', { method: 'POST' });
      state.vendors = res.vendors || state.vendors;
      state.allTransactions = [];
      showToast(res.message || 'Cleanup complete.', { variant: 'success' });
      await loadCategoriesAndRules();
      await loadDashboard();
      if (state.activeTab === 'vendors') renderVendorsView();
    });
  } catch (err) {
    showToast(`Cleanup failed: ${err.message}`, { variant: 'error' });
  }
};

window.consolidateGroceryVendors = async (includeCostco = true) => {
  try {
    const res = await api('/api/vendors/consolidate-groceries', { method: 'POST', body: JSON.stringify({ include_costco: includeCostco }) });
    state.vendors = res.vendors || state.vendors;
    state.allTransactions = [];
    showToast(res.message || 'Grocery merchants consolidated.', { variant: 'success' });
    renderVendorsView();
    await loadCategoriesAndRules();
    await loadDashboard();
  } catch (err) {
    showToast(`Could not consolidate groceries: ${err.message}`, { variant: 'error' });
  }
};

/* ==========================================================================
   STATEMENT UPLOAD & RECEIPT SYNC
   ========================================================================== */
function setupStatementUploadEvents() {
  const dropzone = document.getElementById('statementDropzone');
  const fileInput = document.getElementById('statementFileInput');
  if (dropzone && fileInput) {
    dropzone.addEventListener('click', () => fileInput.click());
    dropzone.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); }
    });
    dropzone.addEventListener('dragover', (e) => { e.preventDefault(); dropzone.classList.add('dragover'); });
    dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('dragover');
      if (e.dataTransfer.files.length > 0) readStatementFiles(e.dataTransfer.files);
    });
    fileInput.addEventListener('change', (e) => {
      if (e.target.files.length > 0) {
        readStatementFiles(e.target.files);
        fileInput.value = '';
      }
    });
  }
  document.getElementById('loadSampleCsvBtn')?.addEventListener('click', loadSampleStatementAndPreview);
  document.getElementById('previewStatementBtn')?.addEventListener('click', previewRawStatementText);
  document.getElementById('confirmImportBtn')?.addEventListener('click', confirmStatementImport);

  const recDrop = document.getElementById('receiptDropzone');
  const recInput = document.getElementById('receiptFileInput');
  if (recDrop && recInput) {
    recDrop.addEventListener('click', () => recInput.click());
    recDrop.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); recInput.click(); }
    });
    recDrop.addEventListener('dragover', (e) => { e.preventDefault(); recDrop.classList.add('dragover'); });
    recDrop.addEventListener('dragleave', () => recDrop.classList.remove('dragover'));
    recDrop.addEventListener('drop', (e) => {
      e.preventDefault();
      recDrop.classList.remove('dragover');
      if (e.dataTransfer.files.length > 0) handleReceiptFiles(e.dataTransfer.files);
    });
    recInput.addEventListener('change', (e) => {
      if (e.target.files.length > 0) {
        handleReceiptFiles(e.target.files);
        recInput.value = '';
      }
    });
  }
}

function readSingleFilePayload(file) {
  return new Promise((resolve, reject) => {
    const isPdf = file.name.toLowerCase().endsWith('.pdf') || file.type === 'application/pdf';
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Failed to read ${file.name}`));
    if (isPdf) {
      reader.onload = (e) => resolve({ filename: file.name, content: '', pdf_base64: e.target.result });
      reader.readAsDataURL(file);
    } else {
      reader.onload = (e) => resolve({ filename: file.name, content: e.target.result, pdf_base64: null });
      reader.readAsText(file);
    }
  });
}

async function readStatementFiles(fileList) {
  const files = Array.from(fileList || []);
  if (files.length === 0) return;
  try {
    if (files.length === 1) {
      const payload = await readSingleFilePayload(files[0]);
      state.previewFilename = payload.filename;
      state.previewPdfBase64 = payload.pdf_base64;
      document.getElementById('rawStatementText').value = payload.pdf_base64
        ? `Extracting PDF statement (${payload.filename})...`
        : payload.content;
      await previewRawStatementText();
      return;
    }
    const useAi = document.getElementById('useAiParserCheck').checked;
    const rawBox = document.getElementById('rawStatementText');
    let allRows = [];
    let combinedTexts = [];
    let totalNew = 0;
    let totalDups = 0;
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      rawBox.value = `Processing file ${i + 1} of ${files.length}: ${f.name}...`;
      const payload = await readSingleFilePayload(f);
      const res = await api('/api/statements/preview', {
        method: 'POST',
        body: JSON.stringify({ filename: payload.filename, content: payload.content, pdf_base64: payload.pdf_base64, use_ai: useAi })
      });
      if (res.extracted_text) combinedTexts.push(`=== ${payload.filename} ===\n${res.extracted_text}`);
      totalNew += res.new_count || 0;
      totalDups += res.duplicate_count || 0;
      allRows.push(...(res.rows || []));
    }
    state.previewFilename = `${files.length} Statements Batch`;
    state.previewPdfBase64 = null;
    rawBox.value = combinedTexts.join('\n\n');
    const allAreDups = totalNew === 0 && totalDups > 0;
    state.previewRows = allRows.map(r => ({ ...r, skip: allAreDups ? false : Boolean(r.is_duplicate) }));
    document.getElementById('statementPreviewCard').style.display = 'block';
    document.getElementById('previewTitle').textContent = `Batch Preview: ${files.length} Statements (${allRows.length} rows)`;
    document.getElementById('previewSummaryText').textContent = `${totalNew} new · ${totalDups} duplicates skipped`;
    document.getElementById('confirmImportBtn').textContent = allAreDups ? `Refresh ${allRows.length} transactions` : `Import ${totalNew} transactions`;
    renderStatementPreviewTable();
    showToast(`Parsed ${files.length} statements (${allRows.length} rows).`, { variant: 'success' });
  } catch (err) {
    showToast(`Statement preview failed: ${err.message}`, { variant: 'error' });
  }
}

async function loadSampleStatementAndPreview() {
  try {
    switchTab('upload');
    const sample = await api('/api/statements/sample-csv');
    state.previewFilename = sample.filename;
    state.previewPdfBase64 = null;
    document.getElementById('rawStatementText').value = sample.content;
    await previewRawStatementText();
    showToast('Loaded sample statement for preview.');
  } catch (err) {
    showToast(`Could not load sample CSV: ${err.message}`, { variant: 'error' });
  }
}
window.loadSampleStatementAndPreview = loadSampleStatementAndPreview;

async function previewRawStatementText() {
  const content = document.getElementById('rawStatementText').value.trim();
  if (!content && !state.previewPdfBase64) {
    showToast('Select a file or paste statement lines first.');
    return;
  }
  try {
    const useAi = document.getElementById('useAiParserCheck').checked;
    const res = await api('/api/statements/preview', {
      method: 'POST',
      body: JSON.stringify({
        filename: state.previewFilename || 'Pasted_Statement.csv',
        content: content.startsWith('Extracting PDF') ? '' : content,
        pdf_base64: state.previewPdfBase64 || null,
        use_ai: useAi
      })
    });
    if (state.previewPdfBase64) {
      document.getElementById('rawStatementText').value = res.extracted_text || '';
      state.previewPdfBase64 = null;
    }
    if (!res.rows || res.rows.length === 0) {
      document.getElementById('statementPreviewCard').style.display = 'none';
      showToast(`No transactions detected in ${res.filename}.`, { variant: 'error' });
      return;
    }
    const allAreDups = res.new_count === 0 && res.duplicate_count > 0;
    state.previewRows = (res.rows || []).map(r => ({ ...r, skip: allAreDups ? false : Boolean(r.is_duplicate) }));
    document.getElementById('statementPreviewCard').style.display = 'block';
    document.getElementById('previewTitle').textContent = `Preview: ${res.filename} (${res.total_parsed} rows)`;
    document.getElementById('previewSummaryText').textContent = `${res.new_count} new · ${res.duplicate_count} already imported`;
    document.getElementById('confirmImportBtn').textContent = allAreDups ? `Refresh ${res.total_parsed} transactions` : `Import ${res.new_count} transactions`;
    renderStatementPreviewTable();
  } catch (err) {
    showToast(`Could not parse statement: ${err.message}`, { variant: 'error' });
  }
}

function renderStatementPreviewTable() {
  const catOptions = (selectedId) => state.categories.map(c =>
    `<option value="${c.id}" ${Number(c.id) === Number(selectedId) ? 'selected' : ''}>${escapeHtml(c.name)}</option>`
  ).join('');
  document.getElementById('statementPreviewBody').innerHTML = state.previewRows.map((r, idx) => `
    <tr style="${r.skip ? 'opacity:0.45;' : ''}">
      <td><input type="checkbox" ${!r.skip ? 'checked' : ''} onchange="togglePreviewRow(${idx}, this.checked)" /></td>
      <td style="white-space:nowrap;">${escapeHtml(r.tx_date)}</td>
      <td><input type="text" value="${escapeHtml(r.merchant)}" onchange="updatePreviewRowMerchant(${idx}, this.value)" style="padding:0.28rem 0.45rem; width:165px;" /></td>
      <td class="mono" style="font-size:0.75rem; color:var(--text-muted);">${escapeHtml(r.raw_description)}</td>
      <td><select onchange="updatePreviewRowCategory(${idx}, this.value)" style="padding:0.28rem 0.45rem;">${catOptions(r.category_id)}</select></td>
      <td class="num" style="text-align:right; font-weight:600; color:${r.type === 'income' ? 'var(--positive-text)' : 'var(--text)'};">${r.type === 'income' ? '+' : ''}${fmtCurrencyExact(r.amount)}</td>
      <td>${r.is_duplicate ? '<span class="badge badge-neutral">Duplicate</span>' : (r.type === 'transfer' ? '<span class="badge badge-neutral">Transfer</span>' : '<span class="badge badge-down">New</span>')}</td>
    </tr>
  `).join('');
}

window.togglePreviewRow = (idx, checked) => { state.previewRows[idx].skip = !checked; };
window.updatePreviewRowMerchant = (idx, val) => { state.previewRows[idx].merchant = val; };
window.updatePreviewRowCategory = (idx, val) => { state.previewRows[idx].category_id = Number(val); };

async function confirmStatementImport() {
  try {
    await withButtonLoading('confirmImportBtn', 'Importing...', async () => {
      const res = await api('/api/statements/import', {
        method: 'POST',
        body: JSON.stringify({
          filename: state.previewFilename || 'Uploaded_Statement.csv',
          account_name: document.getElementById('importAccountName').value,
          member: document.getElementById('importMember').value,
          rows: state.previewRows.map(r => ({ ...r, skip: r.skip !== undefined ? r.skip : r.is_duplicate }))
        })
      });
      state.selectedMonth = '';
      showToast(`Imported ${res.imported_count} transactions.`, { variant: 'success' });
      document.getElementById('statementPreviewCard').style.display = 'none';
      document.getElementById('rawStatementText').value = '';
      await loadStatementsHistory();
      await loadDashboard();
    });
  } catch (err) {
    showToast(`Statement import failed: ${err.message}`, { variant: 'error' });
  }
}

async function loadStatementsHistory() {
  try {
    const data = await api('/api/statements');
    const list = document.getElementById('statementHistoryList');
    if (!list) return;
    if (!data.statements?.length) {
      list.innerHTML = `<div style="color:var(--text-muted); font-size:0.84rem;">No statements uploaded yet.</div>`;
      return;
    }
    list.innerHTML = data.statements.map(s => {
      const activeCount = s.active_tx_count !== undefined ? s.active_tx_count : s.imported_count;
      return `
        <div style="display:flex; justify-content:space-between; align-items:center; gap:0.65rem; padding:0.65rem 0; border-bottom:1px solid var(--border-subtle);">
          <div style="min-width:0;">
            <div style="font-weight:600; font-size:0.85rem; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${escapeHtml(s.filename)}</div>
            <div style="font-size:0.75rem; color:var(--text-muted);">${escapeHtml(s.account_name)} · ${activeCount} active txs · ${escapeHtml(String(s.uploaded_at || '').slice(0, 10))}</div>
          </div>
          <button class="btn btn-ghost btn-sm" type="button" onclick="deleteStatement(${Number(s.id)})" style="color:var(--negative-text);">Delete</button>
        </div>
      `;
    }).join('');
  } catch (err) {
    showToast(`Could not load statement history: ${err.message}`, { variant: 'error' });
  }
}

window.deleteStatement = async (stmtId) => {
  const ok = await confirmAction({
    title: 'Delete statement import?',
    message: 'This removes the statement log and all transactions imported from it.',
    confirmLabel: 'Delete statement',
    danger: true
  });
  if (!ok) return;
  try {
    const res = await api(`/api/statements/${stmtId}`, { method: 'DELETE' });
    state.selectedMonth = '';
    showToast(res.message || 'Statement deleted.', { variant: 'success' });
    await loadStatementsHistory();
    await loadDashboard();
  } catch (err) {
    showToast(`Could not delete statement: ${err.message}`, { variant: 'error' });
  }
};

window.cleanupDuplicateStatements = async () => {
  try {
    const res = await api('/api/statements/cleanup', { method: 'POST' });
    showToast(res.message || 'Cleaned up duplicate logs.', { variant: 'success' });
    await loadStatementsHistory();
  } catch (err) {
    showToast(`Cleanup failed: ${err.message}`, { variant: 'error' });
  }
};

async function loadVendorSyncStatus() {
  const grid = document.getElementById('vendorSyncTrackerGrid');
  const summaryEl = document.getElementById('vendorSyncSummaryBadge');
  if (!grid) return;
  try {
    const data = await api('/api/receipts/sync-status');
    state.extractorSnippets = data.snippets || {};
    const vendors = data.vendors || [];
    state.vendorSyncList = vendors;
    const totalMissing = vendors.reduce((s, v) => s + (v.missing_cc_count || 0), 0);
    const totalItemized = vendors.reduce((s, v) => s + (v.itemized_cc_charges || 0), 0);
    if (summaryEl) {
      summaryEl.innerHTML = totalMissing === 0
        ? `<span class="badge badge-down">All ${totalItemized} store charges itemized</span>`
        : `<span class="badge badge-up">${totalMissing} charges missing receipts (${totalItemized} linked)</span>`;
    }
    grid.innerHTML = vendors.map((v, idx) => {
      const badgeCls = v.status === 'up_to_date' ? 'badge-down' : (v.status === 'behind' ? 'badge-up' : 'badge-neutral');
      const pullDate = v.last_pull_at ? `${v.last_pull_at.slice(0, 10)} (${v.days_since_pull === 0 ? 'Today' : `${v.days_since_pull}d ago`})` : 'Never pulled';
      const cov = v.total_cc_charges > 0 ? `${v.itemized_cc_charges} / ${v.total_cc_charges} charges matched` : `${v.total_receipts_saved || 0} receipts stored`;
      const safePortalUrl = /^https:\/\//i.test(String(v.portal_url || '')) ? v.portal_url : '#';
      const actionBtns = v.slug === 'aldi'
        ? `<button class="btn btn-secondary btn-sm" type="button" onclick="triggerAldiPhotoUpload()">Upload ALDI photo</button>`
        : `<button class="btn btn-secondary btn-sm" type="button" onclick="copyVendorExtractorByIdx(${idx})">Copy extractor</button>
           ${safePortalUrl !== '#' ? `<a href="${escapeHtml(safePortalUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-ghost btn-sm" style="text-decoration:none;">Orders ↗</a>` : ''}`;
      return `
        <div class="vendor-sync-card">
          <div>
            <div style="display:flex; justify-content:space-between; align-items:center; gap:0.4rem;">
              <strong style="font-size:0.88rem;">${escapeHtml(v.name)}</strong>
              <span class="badge ${badgeCls}">${escapeHtml(v.status_label)}</span>
            </div>
            <div style="font-size:0.76rem; color:var(--text-secondary); margin-top:0.35rem;">Last pull: ${escapeHtml(pullDate)}</div>
            <div style="font-size:0.75rem; color:var(--text-muted); margin-top:0.15rem;">${escapeHtml(cov)}</div>
          </div>
          <div style="display:flex; gap:0.4rem; flex-wrap:wrap;">${actionBtns}</div>
        </div>
      `;
    }).join('');
  } catch (err) {
    console.warn('Sync status error:', err);
  }
}
window.loadVendorSyncStatus = loadVendorSyncStatus;

window.copyVendorExtractorByIdx = async (idx) => {
  const v = state.vendorSyncList?.[idx];
  if (!v) return;
  await window.copyVendorExtractor(v.slug, v.name);
};

window.copyVendorExtractor = async (slug, name) => {
  const snippet = state.extractorSnippets?.[slug];
  if (!snippet) { showToast('Extractor not loaded yet.'); return; }
  try {
    await navigator.clipboard.writeText(snippet);
    showToast(`Copied ${name} extractor script to clipboard.`, { variant: 'success' });
  } catch {
    document.getElementById('rawReceiptText').value = snippet;
    showToast(`Inserted ${name} extractor script below.`);
  }
};

window.triggerAldiPhotoUpload = () => {
  const hint = document.getElementById('receiptVendorHint');
  if (hint) hint.value = 'aldi';
  document.getElementById('receiptFileInput')?.click();
};

let tesseractLoadPromise = null;
async function ensureTesseractLoaded() {
  if (window.Tesseract) return window.Tesseract;
  if (!tesseractLoadPromise) {
    tesseractLoadPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
      s.crossOrigin = 'anonymous';
      s.onload = () => resolve(window.Tesseract);
      s.onerror = () => {
        tesseractLoadPromise = null;
        reject(new Error('Could not load browser OCR engine (Tesseract.js). Check your internet connection.'));
      };
      document.head.appendChild(s);
    });
  }
  return tesseractLoadPromise;
}

async function runFreeBrowserOcrIfNeeded(imageDataUrl, filename, opts = {}) {
  try {
    const tess = await ensureTesseractLoaded();
    if (!tess) throw new Error('Browser OCR engine unavailable.');
    if (!opts.silent) showToast(`Running local OCR on ${filename}...`);
    const recognizeOpts = typeof opts.onProgress === 'function'
      ? {
          logger: (m) => {
            if (m && typeof m.progress === 'number') {
              opts.onProgress(m.progress, m.status || 'Recognizing text');
            }
          }
        }
      : undefined;
    const result = await tess.recognize(imageDataUrl, 'eng', recognizeOpts);
    return result?.data?.text || '';
  } catch (err) {
    if (opts.throwOnError) throw err;
    showToast(`Local OCR unavailable: ${err.message}`, { variant: 'error' });
    return '';
  }
}

async function preprocessImageForReceiptOcr(imageDataUrl) {
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = imageDataUrl;
    });
    const renderCanvas = (maxDim, filterStr, quality) => {
      const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
      const w = Math.max(1, Math.round((img.width || 1200) * scale));
      const h = Math.max(1, Math.round((img.height || 1600) * scale));
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d');
      if (!ctx) return imageDataUrl;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, w, h);
      if (filterStr && 'filter' in ctx) ctx.filter = filterStr;
      ctx.drawImage(img, 0, 0, w, h);
      return c.toDataURL('image/jpeg', quality);
    };
    const ocrDataUrl = renderCanvas(1800, 'grayscale(1) contrast(1.35) brightness(1.04)', 0.9);
    const aiDataUrl = renderCanvas(1400, null, 0.82);
    const thumbDataUrl = renderCanvas(260, null, 0.72);
    return {
      ocrDataUrl,
      aiJpegBase64: aiDataUrl.replace(/^data:[^;]+;base64,/, ''),
      thumbDataUrl
    };
  } catch {
    return {
      ocrDataUrl: imageDataUrl,
      aiJpegBase64: String(imageDataUrl || '').replace(/^data:[^;]+;base64,/, ''),
      thumbDataUrl: imageDataUrl
    };
  }
}

async function parseReceiptPhotoWithGeminiIfAvailable(aiJpegBase64, vendorHint = '') {
  const apiKey = String(state.dashboard?.settings?.gemini_api_key || '').trim();
  if (!apiKey || !aiJpegBase64) return null;
  const rawModel = String(state.dashboard?.settings?.gemini_model || 'gemini-2.5-flash').trim();
  const model = /^gemini-[a-z0-9.\-]+$/i.test(rawModel) ? rawModel : 'gemini-2.5-flash';
  const prompt = `Extract this store receipt into strict JSON with keys:
{"merchant":"Store name","vendor_slug":"aldi|costco|kroger|amazon|target|walmart|other","receipt_date":"YYYY-MM-DD","total_amount":0.00,"tax_amount":0.00,"items":[{"item_name":"Item description","quantity":1,"unit_price":0.00,"total_price":0.00}]}
Rules: Use exact numbers from the receipt. Discounts/coupons use negative prices. Omit subtotal/tax/total/payment lines from items.${vendorHint ? ` Store hint: ${vendorHint}.` : ''}`;
  const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey
    },
    body: JSON.stringify({
      contents: [{
        parts: [
          { text: prompt },
          { inline_data: { mime_type: 'image/jpeg', data: aiJpegBase64 } }
        ]
      }],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json'
      }
    })
  });
  if (!resp.ok) return null;
  const data = await resp.json();
  const txt = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  if (!txt) return null;
  const parsed = JSON.parse(txt.replace(/^```json\s*|\s*```$/g, '').trim());
  if (!parsed || (!parsed.total_amount && !Array.isArray(parsed.items))) return null;
  return parsed;
}

function readReceiptFileObject(file, opts = {}) {
  return new Promise((resolve, reject) => {
    const lower = file.name.toLowerCase();
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Failed to read ${file.name}`));
    if (lower.endsWith('.pdf') || file.type === 'application/pdf') {
      reader.onload = async (e) => {
        const pdfB64 = e.target.result;
        let extracted = '';
        if (window.extractPdfTextClientSide) {
          try {
            const res = await window.extractPdfTextClientSide(pdfB64, file.name);
            extracted = typeof res === 'string' ? res : (res?.text || '');
          } catch { /* fallback */ }
        }
        resolve({ filename: file.name, content: extracted, pdf_base64: pdfB64, image_base64: null, thumb: null, engine: 'pdf' });
      };
      reader.readAsDataURL(file);
    } else if (file.type.startsWith('image/') || /\.(jpg|jpeg|png|webp|heic|heif)$/i.test(lower)) {
      reader.onload = async (e) => {
        const imgB64 = e.target.result;
        if (opts.onStatus) opts.onStatus('Enhancing photo...', 'Optimizing contrast and resolution', 18);
        const prepped = await preprocessImageForReceiptOcr(imgB64);
        if (opts.onThumb) opts.onThumb(prepped.thumbDataUrl);
        let geminiJson = null;
        if (state.dashboard?.settings?.gemini_api_key) {
          if (opts.onStatus) opts.onStatus('Reading receipt with Gemini Vision...', 'Extracting store, totals, and line items', 45);
          try {
            geminiJson = await parseReceiptPhotoWithGeminiIfAvailable(prepped.aiJpegBase64, opts.vendorHint || '');
          } catch { geminiJson = null; }
        }
        if (geminiJson) {
          if (opts.onStatus) opts.onStatus('Matching receipt...', 'Checking credit card charges', 88);
          resolve({ filename: file.name, content: JSON.stringify(geminiJson), pdf_base64: null, image_base64: imgB64, thumb: prepped.thumbDataUrl, engine: 'gemini' });
          return;
        }
        if (opts.onStatus) opts.onStatus('Scanning receipt text...', 'Running free on-device OCR', 28);
        const ocrText = await runFreeBrowserOcrIfNeeded(prepped.ocrDataUrl, file.name, {
          silent: Boolean(opts.silent),
          onProgress: (p, status) => {
            if (opts.onStatus) {
              const pct = Math.min(86, Math.max(28, Math.round(28 + p * 58)));
              const label = status && status.includes('loading') ? 'Loading OCR engine (first scan only)...' : `Reading receipt text (${Math.round(p * 100)}%)...`;
              opts.onStatus(label, 'Processed privately on your device', pct);
            }
          }
        });
        if (opts.onStatus) opts.onStatus('Parsing items & matching...', 'Checking recent credit card charges', 92);
        resolve({ filename: file.name, content: ocrText, pdf_base64: null, image_base64: imgB64, thumb: prepped.thumbDataUrl, engine: 'ocr' });
      };
      reader.readAsDataURL(file);
    } else {
      reader.onload = (e) => resolve({ filename: file.name, content: e.target.result, pdf_base64: null, image_base64: null, thumb: null, engine: 'text' });
      reader.readAsText(file);
    }
  });
}

/* ---------- Mobile Quick Receipt Scan & Review Flow (Inside + Add Modal) ---------- */
const quickReceiptState = {
  receipts: [],
  activeIdx: 0,
  rawTexts: [],
  thumbs: [],
  busy: false
};

function resetQuickReceiptState() {
  quickReceiptState.receipts = [];
  quickReceiptState.activeIdx = 0;
  quickReceiptState.rawTexts = [];
  quickReceiptState.thumbs = [];
  quickReceiptState.busy = false;
  const cam = document.getElementById('quickReceiptCameraInput');
  const lib = document.getElementById('quickReceiptLibraryInput');
  if (cam) cam.value = '';
  if (lib) lib.value = '';
  const statusCard = document.getElementById('quickReceiptStatusCard');
  const resultWrap = document.getElementById('quickReceiptResultWrap');
  const errEl = document.getElementById('quickReceiptErrorMsg');
  const rawWrap = document.getElementById('qrRawTextWrap');
  const pickRow = document.getElementById('quickReceiptPickRow');
  if (statusCard) statusCard.style.display = 'none';
  if (resultWrap) resultWrap.style.display = 'none';
  if (errEl) errEl.style.display = 'none';
  if (rawWrap) rawWrap.style.display = 'none';
  if (pickRow) pickRow.style.display = 'flex';
}

function setQuickReceiptProgress(title, subtitle, pct) {
  const card = document.getElementById('quickReceiptStatusCard');
  const tEl = document.getElementById('quickReceiptStatusText');
  const sEl = document.getElementById('quickReceiptStatusSub');
  const bar = document.getElementById('quickReceiptProgressBar');
  if (card) card.style.display = 'flex';
  if (tEl && title) tEl.textContent = title;
  if (sEl && subtitle) sEl.textContent = subtitle;
  if (bar && typeof pct === 'number') bar.style.width = `${Math.max(5, Math.min(100, pct))}%`;
}

function syncActiveQuickReceiptFromInputs() {
  const rec = quickReceiptState.receipts[quickReceiptState.activeIdx];
  if (!rec) return;
  rec.merchant = (document.getElementById('qrMerchant')?.value || '').trim() || 'Store Receipt';
  rec.receipt_date = document.getElementById('qrDate')?.value || new Date().toISOString().slice(0, 10);
  const tot = parseFloat(document.getElementById('qrTotal')?.value);
  rec.total_amount = Number.isFinite(tot) ? Number(Math.abs(tot).toFixed(2)) : 0;
  const tx = parseFloat(document.getElementById('qrTax')?.value);
  rec.tax_amount = Number.isFinite(tx) ? Number(Math.max(0, tx).toFixed(2)) : 0;
}

function renderQuickReceiptEditor() {
  const list = quickReceiptState.receipts;
  const wrap = document.getElementById('quickReceiptResultWrap');
  if (!wrap) return;
  if (!list.length) {
    wrap.style.display = 'none';
    return;
  }
  const idx = Math.min(quickReceiptState.activeIdx, list.length - 1);
  quickReceiptState.activeIdx = idx;
  const rec = list[idx];
  wrap.style.display = 'block';

  const tabsEl = document.getElementById('quickReceiptBatchTabs');
  if (tabsEl) {
    if (list.length > 1) {
      tabsEl.style.display = 'flex';
      tabsEl.innerHTML = list.map((r, i) => `
        <button type="button" class="quick-receipt-batch-pill ${i === idx ? 'active' : ''}" data-qr-tab="${i}">
          #${i + 1} ${escapeHtml(r.merchant || 'Receipt')} (${fmtCurrencyExact(r.total_amount || 0)})
        </button>
      `).join('');
      tabsEl.querySelectorAll('[data-qr-tab]').forEach(btn => {
        btn.addEventListener('click', () => {
          syncActiveQuickReceiptFromInputs();
          quickReceiptState.activeIdx = Number(btn.dataset.qrTab);
          renderQuickReceiptEditor();
        });
      });
    } else {
      tabsEl.style.display = 'none';
    }
  }

  const thumb = quickReceiptState.thumbs[idx];
  const thumbEl = document.getElementById('quickReceiptThumb');
  if (thumbEl && thumb) {
    thumbEl.src = thumb;
    thumbEl.style.display = 'block';
  }

  const banner = document.getElementById('quickReceiptMatchBanner');
  if (banner) {
    if (rec.matched_transaction) {
      banner.className = 'quick-receipt-match-banner matched';
      banner.textContent = `Matched to ${rec.matched_transaction.merchant} on ${rec.matched_transaction.tx_date} (${fmtCurrencyExact(rec.matched_transaction.amount)}) — zero duplicate spend`;
    } else {
      banner.className = 'quick-receipt-match-banner pending';
      banner.textContent = 'No card charge matched yet — saves as pending and auto-links when your statement imports';
    }
  }

  document.getElementById('qrMerchant').value = rec.merchant || '';
  document.getElementById('qrDate').value = rec.receipt_date || new Date().toISOString().slice(0, 10);
  document.getElementById('qrTotal').value = rec.total_amount ? Number(rec.total_amount).toFixed(2) : '';
  document.getElementById('qrTax').value = rec.tax_amount ? Number(rec.tax_amount).toFixed(2) : '0.00';

  const rawArea = document.getElementById('qrRawTextArea');
  if (rawArea) rawArea.value = quickReceiptState.rawTexts[idx] || rec.raw_text || '';

  const items = Array.isArray(rec.items) ? rec.items : [];
  const countEl = document.getElementById('qrItemsCountLabel');
  if (countEl) countEl.textContent = `Extracted items (${items.length})`;
  const listEl = document.getElementById('qrItemsList');
  if (listEl) {
    if (items.length === 0) {
      listEl.innerHTML = `<div style="font-size:0.78rem; color:var(--text-muted); padding:0.45rem; text-align:center;">No line items detected — you can still save the receipt total or tap <strong>+ Add item</strong>.</div>`;
    } else {
      listEl.innerHTML = items.map((it, i) => `
        <div class="qr-item-row" data-qr-item-idx="${i}">
          <input type="text" class="qr-item-name" value="${escapeHtml(it.item_name || '')}" placeholder="Item name" />
          <input type="number" step="0.01" inputmode="decimal" class="qr-item-price num" value="${Number(it.total_price ?? it.unit_price ?? 0).toFixed(2)}" />
          <button type="button" class="qr-item-del" aria-label="Remove item" data-qr-del="${i}">×</button>
        </div>
      `).join('');
      listEl.querySelectorAll('.qr-item-row').forEach(row => {
        const i = Number(row.dataset.qrItemIdx);
        row.querySelector('.qr-item-name')?.addEventListener('change', (e) => {
          rec.items[i].item_name = e.target.value.trim() || 'Item';
        });
        row.querySelector('.qr-item-price')?.addEventListener('change', (e) => {
          const val = parseFloat(e.target.value);
          if (Number.isFinite(val)) {
            rec.items[i].total_price = Number(val.toFixed(2));
            rec.items[i].unit_price = Number(val.toFixed(2));
          }
        });
        row.querySelector('[data-qr-del]')?.addEventListener('click', () => {
          syncActiveQuickReceiptFromInputs();
          rec.items.splice(i, 1);
          renderQuickReceiptEditor();
        });
      });
    }
  }

  const anyUnmatched = list.some(r => !r.matched_transaction);
  const createRow = document.getElementById('qrCreateTxRow');
  if (createRow) createRow.style.display = anyUnmatched ? 'flex' : 'none';

  const saveBtn = document.getElementById('qrSaveBtn');
  if (saveBtn) {
    saveBtn.textContent = list.length > 1 ? `Save ${list.length} receipts` : 'Save receipt';
  }
}

async function handleQuickReceiptFiles(fileList) {
  const files = Array.from(fileList || []);
  if (files.length === 0 || quickReceiptState.busy) return;
  quickReceiptState.busy = true;
  setAddModalMode('receipt');
  const errEl = document.getElementById('quickReceiptErrorMsg');
  if (errEl) errEl.style.display = 'none';
  const resultWrap = document.getElementById('quickReceiptResultWrap');
  if (resultWrap) resultWrap.style.display = 'none';
  const vendorHint = document.getElementById('quickReceiptVendorHint')?.value || '';
  const thumbEl = document.getElementById('quickReceiptThumb');
  if (thumbEl) thumbEl.style.display = 'none';

  try {
    const payloads = [];
    const thumbs = [];
    const rawTexts = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const prefix = files.length > 1 ? `Photo ${i + 1}/${files.length}: ` : '';
      setQuickReceiptProgress(`${prefix}Loading ${f.name}...`, 'Preparing receipt image', 10);
      const payload = await readReceiptFileObject(f, {
        silent: true,
        vendorHint,
        onThumb: (url) => {
          if (thumbEl && url) {
            thumbEl.src = url;
            thumbEl.style.display = 'block';
          }
        },
        onStatus: (title, sub, pct) => setQuickReceiptProgress(`${prefix}${title}`, sub, pct)
      });
      payloads.push(payload);
      thumbs.push(payload.thumb || null);
      rawTexts.push(payload.content || '');
    }

    setQuickReceiptProgress('Matching & verifying...', 'Checking credit card transactions', 95);
    const previewRes = await api('/api/receipts/bulk-preview', {
      method: 'POST',
      body: JSON.stringify({ vendor_hint: vendorHint, files: payloads })
    });

    const parsed = Array.isArray(previewRes?.receipts) ? previewRes.receipts : [];
    const statusCard = document.getElementById('quickReceiptStatusCard');
    if (statusCard) statusCard.style.display = 'none';

    if (parsed.length === 0) {
      // Even if OCR couldn't detect a structured total, still give the user a pre-opened editable receipt card + raw OCR text so they never hit a dead end!
      const fallbackText = rawTexts.join('\n').trim();
      quickReceiptState.receipts = [{
        vendor_slug: vendorHint || 'other',
        merchant: vendorHint ? vendorHint.toUpperCase() : '',
        receipt_date: new Date().toISOString().slice(0, 10),
        total_amount: 0,
        tax_amount: 0,
        filename: files[0]?.name || 'receipt_photo.jpg',
        matched_transaction: null,
        items: []
      }];
      quickReceiptState.rawTexts = [fallbackText];
      quickReceiptState.thumbs = [thumbs[0] || null];
      quickReceiptState.activeIdx = 0;
      if (errEl) {
        errEl.textContent = 'Photo was faint or blurry — enter the store & total below or inspect the scanned text.';
        errEl.style.display = 'block';
      }
      renderQuickReceiptEditor();
      return;
    }

    quickReceiptState.receipts = parsed;
    quickReceiptState.rawTexts = parsed.map((r, i) => r.raw_text || rawTexts[i] || rawTexts[0] || '');
    quickReceiptState.thumbs = parsed.map((_, i) => thumbs[i] || thumbs[0] || null);
    quickReceiptState.activeIdx = 0;
    const pickRow = document.getElementById('quickReceiptPickRow');
    if (pickRow) pickRow.style.display = 'none';
    renderQuickReceiptEditor();
  } catch (err) {
    const statusCard = document.getElementById('quickReceiptStatusCard');
    if (statusCard) statusCard.style.display = 'none';
    if (errEl) {
      errEl.textContent = `Could not parse receipt photo: ${err.message}`;
      errEl.style.display = 'block';
    }
  } finally {
    quickReceiptState.busy = false;
  }
}

async function handleSaveQuickReceipt() {
  syncActiveQuickReceiptFromInputs();
  const errEl = document.getElementById('quickReceiptErrorMsg');
  if (errEl) errEl.style.display = 'none';
  const receipts = quickReceiptState.receipts.filter(r => (Number(r.total_amount) > 0) || (Array.isArray(r.items) && r.items.length > 0));
  if (receipts.length === 0) {
    if (errEl) {
      errEl.textContent = 'Please enter a receipt total or at least one line item before saving.';
      errEl.style.display = 'block';
    }
    return;
  }
  try {
    await withButtonLoading('qrSaveBtn', 'Saving...', async () => {
      const createTx = Boolean(document.getElementById('qrCreateTxCheck')?.checked);
      const res = await api('/api/receipts/bulk-import', {
        method: 'POST',
        body: JSON.stringify({
          receipts,
          create_transactions_if_unmatched: createTx,
          sync_method: 'mobile_photo'
        })
      });
      closeAddTransactionModal();
      showToast(res.message || 'Receipt saved!', { variant: 'success' });
      await loadDashboard();
      if (state.activeTab === 'transactions') await loadTransactions();
      if (state.activeTab === 'upload') await loadVendorSyncStatus();
    });
  } catch (err) {
    if (errEl) {
      errEl.textContent = `Could not save receipt: ${err.message}`;
      errEl.style.display = 'block';
    }
  }
}

async function handleReceiptFiles(fileList) {
  const files = Array.from(fileList || []);
  if (files.length === 0) return;
  try {
    const rawBox = document.getElementById('rawReceiptText');
    rawBox.value = `Reading ${files.length} receipt file(s)...`;
    const payloads = [];
    for (const f of files) payloads.push(await readReceiptFileObject(f));
    state.bulkReceiptFiles = payloads;
    rawBox.value = payloads.length === 1 && payloads[0].content && !payloads[0].pdf_base64
      ? payloads[0].content
      : payloads.map(p => p.content || `[Binary Receipt: ${p.filename}]`).join('\n\n=== RECEIPT ===\n\n');
    await previewReceiptContent(payloads);
  } catch (err) {
    showToast(`Could not read receipts: ${err.message}`, { variant: 'error' });
  }
}

window.loadSampleMultiVendorBatch = async () => {
  try {
    switchTab('upload');
    const batch = await api('/api/receipts/sample-batch');
    state.bulkReceiptFiles = null;
    const jsonStr = JSON.stringify({ receipts: batch.receipts }, null, 2);
    document.getElementById('rawReceiptText').value = jsonStr;
    await previewReceiptContent([{ filename: batch.filename, content: jsonStr }]);
    showToast('Loaded 4-store sample batch.');
  } catch (err) {
    showToast(`Could not load sample batch: ${err.message}`, { variant: 'error' });
  }
};

window.loadSampleReceiptAndPreview = async () => {
  try {
    switchTab('upload');
    const sample = await api('/api/receipts/sample');
    state.bulkReceiptFiles = null;
    document.getElementById('rawReceiptText').value = sample.content;
    await previewReceiptContent([{ filename: sample.filename, content: sample.content }]);
    showToast('Loaded sample Costco receipt.');
  } catch (err) {
    showToast(`Could not load sample receipt: ${err.message}`, { variant: 'error' });
  }
};

window.previewReceiptContent = async (explicitFiles = null) => {
  const raw = document.getElementById('rawReceiptText').value.trim();
  const vendorHint = document.getElementById('receiptVendorHint')?.value || '';
  const filesToSend = Array.isArray(explicitFiles)
    ? explicitFiles
    : (state.bulkReceiptFiles && raw.includes('[Binary Receipt:')
      ? state.bulkReceiptFiles
      : [{ filename: 'pasted_receipts.txt', content: raw }]);
  if (!raw && filesToSend.length === 0) {
    showToast('Drop receipt files or paste text first.');
    return;
  }
  try {
    const res = await api('/api/receipts/bulk-preview', {
      method: 'POST',
      body: JSON.stringify({ vendor_hint: vendorHint, files: filesToSend })
    });
    state.bulkReceiptPreview = res;
    const panel = document.getElementById('receiptPreviewPanel');
    const receipts = res.receipts || [];
    if (receipts.length === 0) {
      panel.innerHTML = `<div class="inline-error-banner">No itemized lines detected. Select a store hint or paste clear item lines.</div>`;
      return;
    }
    panel.innerHTML = `
      <div style="border:1px solid var(--border); border-radius:var(--radius-sm); padding:0.9rem; background:var(--bg-subtle);">
        <div style="font-weight:700; font-size:0.9rem; margin-bottom:0.2rem;">Ready to import ${res.receipts_count} receipt(s) (${res.total_items_count} items)</div>
        <div style="font-size:0.77rem; color:var(--positive-text); margin-bottom:0.75rem;">${res.matched_count} matched to credit card charges · ${res.pending_count} pending match</div>
        <div style="max-height:280px; overflow-y:auto; display:flex; flex-direction:column; gap:0.55rem; margin-bottom:0.75rem;">
          ${receipts.map((r, i) => `
            <div style="background:var(--bg-card); border:1px solid var(--border); border-radius:var(--radius-xs); padding:0.7rem;">
              <div style="display:flex; justify-content:space-between; font-size:0.84rem; margin-bottom:0.35rem;">
                <strong>#${i + 1} ${escapeHtml(r.merchant)} · ${escapeHtml(r.receipt_date)}</strong>
                <strong class="num">${fmtCurrencyExact(r.total_amount)}</strong>
              </div>
              <div style="font-size:0.74rem; color:${r.matched_transaction ? 'var(--positive-text)' : 'var(--amber-text)'}; margin-bottom:0.4rem;">
                ${r.matched_transaction
                  ? `Matched: ${escapeHtml(r.matched_transaction.merchant)} on ${escapeHtml(r.matched_transaction.tx_date)} (${fmtCurrencyExact(r.matched_transaction.amount)})`
                  : 'Pending credit card statement match'}
              </div>
              <div style="font-size:0.75rem; color:var(--text-muted);">${(r.items || []).length} line items extracted</div>
            </div>
          `).join('')}
        </div>
        ${res.pending_count > 0 ? `<label style="display:flex; align-items:center; gap:0.45rem; font-size:0.78rem; margin-bottom:0.65rem; cursor:pointer;"><input type="checkbox" id="createTxFromReceiptCheck" style="width:auto;" /> Create standalone transactions for ${res.pending_count} unmatched receipt(s)</label>` : ''}
        <button class="btn" type="button" style="width:100%;" onclick="confirmReceiptImport()">Merge receipts &amp; update sync tracker</button>
      </div>
    `;
  } catch (err) {
    showToast(`Receipt preview failed: ${err.message}`, { variant: 'error' });
  }
};

window.confirmReceiptImport = async () => {
  const p = state.bulkReceiptPreview;
  if (!p?.receipts?.length) return;
  try {
    const createCheck = document.getElementById('createTxFromReceiptCheck');
    const res = await api('/api/receipts/bulk-import', {
      method: 'POST',
      body: JSON.stringify({
        receipts: p.receipts,
        create_transactions_if_unmatched: Boolean(createCheck?.checked),
        sync_method: 'bulk_import'
      })
    });
    state.bulkReceiptFiles = null;
    showToast(res.message || 'Receipts merged.', { variant: 'success' });
    await loadVendorSyncStatus();
    await loadDashboard();
  } catch (err) {
    showToast(`Receipt import failed: ${err.message}`, { variant: 'error' });
  }
};

window.unlinkReceipt = async (receiptId) => {
  const ok = await confirmAction({
    title: 'Remove linked receipt?',
    message: 'Unlinks the itemized breakdown while keeping the credit card transaction intact.',
    confirmLabel: 'Remove receipt',
    danger: true
  });
  if (!ok) return;
  try {
    await api(`/api/receipts/${receiptId}`, { method: 'DELETE' });
    closeSlideover();
    showToast('Receipt unlinked.', { variant: 'success' });
    await loadDashboard();
    if (state.activeTab === 'transactions') await loadTransactions();
  } catch (err) {
    showToast(`Could not unlink receipt: ${err.message}`, { variant: 'error' });
  }
};

/* ==========================================================================
   ADVICE VIEW
   ========================================================================== */
async function loadAdvisor() {
  try {
    const data = await api('/api/recommendations');
    state.advisorData = data;
    renderAdvisor();
  } catch (err) {
    showToast(`Could not load advice: ${err.message}`, { variant: 'error' });
  }
}

function renderAdvisor() {
  const data = state.advisorData;
  if (!data) return;
  const s = data.summary || {};
  document.getElementById('advisorKpis').innerHTML = `
    <div class="report-kpi-card">
      <div class="report-kpi-val num">${fmtCurrency(s.pendingMonthlySavings || 0)}/mo</div>
      <div class="report-kpi-label">Pending Savings (${fmtCurrency(s.pendingAnnualSavings || 0)}/yr)</div>
    </div>
    <div class="report-kpi-card">
      <div class="report-kpi-val num is-income">${fmtCurrency(s.acceptedMonthlySavings || 0)}/mo</div>
      <div class="report-kpi-label">Adopted Savings (${fmtCurrency(s.acceptedAnnualSavings || 0)}/yr)</div>
    </div>
    <div class="report-kpi-card">
      <div class="report-kpi-val num">${s.totalFeedbackCount || 0}</div>
      <div class="report-kpi-label">Learned Preferences</div>
    </div>
  `;

  document.getElementById('advisorRecsList').innerHTML = (data.recommendations || []).map(r => {
    const statusBadge = r.status === 'accepted'
      ? '<span class="badge badge-down">Accepted</span>'
      : (r.status === 'dismissed' ? `<span class="badge badge-neutral">Dismissed</span>` : '<span class="badge badge-fixed">Active</span>');
    return `
      <div class="rec-card" style="${r.status === 'dismissed' ? 'opacity:0.55;' : ''}">
        <div class="rec-header">
          <div>
            <div style="display:flex; gap:0.4rem; align-items:center; margin-bottom:0.35rem; flex-wrap:wrap;">
              ${statusBadge}
              <span class="badge badge-neutral">${escapeHtml(r.category_name || 'Household')}</span>
              <span style="font-size:0.73rem; color:var(--text-muted);">${escapeHtml(r.difficulty)}</span>
            </div>
            <div style="font-weight:700; font-size:0.95rem;">${escapeHtml(r.title)}</div>
          </div>
          <div class="rec-savings num">+${fmtCurrency(r.estimated_monthly_savings)}/mo</div>
        </div>
        <div class="rec-rationale">${escapeHtml(r.rationale)}</div>
        <div class="rec-steps">${escapeHtml(r.action_steps)}</div>
        ${r.status === 'pending' ? `
          <div class="rec-actions">
            <button class="btn btn-success btn-sm" type="button" onclick="acceptRecommendation(${r.id})">We'll do this</button>
            <button class="btn btn-secondary btn-sm" type="button" onclick="openDismissModal(${r.id})">Dismiss &amp; explain why</button>
          </div>
        ` : (r.feedback_notes ? `<div style="font-size:0.78rem; color:var(--text-muted);">Note: "${escapeHtml(r.feedback_notes)}"</div>` : '')}
      </div>
    `;
  }).join('');

  const prefsEl = document.getElementById('learnedPreferencesList');
  if (!data.learnedPreferences?.length) {
    prefsEl.innerHTML = `<div style="font-size:0.84rem; color:var(--text-muted);">Accept or dismiss recommendations to build household preference memory.</div>`;
  } else {
    prefsEl.innerHTML = data.learnedPreferences.map(p => `
      <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:0.6rem; padding:0.6rem 0; border-bottom:1px solid var(--border-subtle);">
        <div style="font-size:0.83rem;">
          <span class="badge ${p.weight_delta >= 0 ? 'badge-down' : 'badge-neutral'}" style="margin-bottom:0.25rem;">${p.weight_delta >= 0 ? 'Prioritized' : 'Protected'}</span>
          <div>${escapeHtml(p.rule_summary)}</div>
        </div>
        <button class="btn btn-ghost btn-sm" type="button" onclick="deletePreference(${p.id})">Remove</button>
      </div>
    `).join('');
  }

  const weightsEl = document.getElementById('categoryWeightsList');
  const weights = data.categoryWeights || {};
  weightsEl.innerHTML = state.categories.filter(c => !c.is_income && !c.is_transfer).map(c => {
    const w = Math.max(0.1, Math.min(2.0, weights[c.slug] ?? 1.0));
    const pct = Math.round((w / 1.6) * 100);
    return `
      <div style="margin-bottom:0.65rem;">
        <div style="display:flex; justify-content:space-between; font-size:0.81rem; margin-bottom:0.25rem;">
          <span>${escapeHtml(c.name)}</span>
          <span class="num" style="color:var(--text-muted); font-weight:600;">${w.toFixed(2)}x</span>
        </div>
        <div class="budget-thin-bar" style="margin-top:0;"><div class="budget-thin-fill" style="width:${Math.min(100, pct)}%; background:${w < 0.7 ? 'var(--text-muted)' : 'var(--teal)'};"></div></div>
      </div>
    `;
  }).join('');
}

window.acceptRecommendation = async (id) => {
  try {
    const res = await api(`/api/recommendations/${id}/feedback`, { method: 'POST', body: JSON.stringify({ action: 'accept', reason: 'valuable_optimization' }) });
    state.advisorData = res;
    showToast('Saved preference and adopted recommendation.', { variant: 'success' });
    if (state.activeTab === 'advisor') renderAdvisor();
    loadDashboard();
  } catch (err) {
    showToast(`Could not save recommendation: ${err.message}`, { variant: 'error' });
  }
};

function closeFeedbackModal() {
  document.getElementById('feedbackModal')?.classList.remove('open');
  closeDialogLayer('feedbackModal');
}

window.openDismissModal = (id) => {
  document.getElementById('feedbackRecId').value = id;
  document.getElementById('feedbackNotes').value = '';
  document.getElementById('feedbackModal').classList.add('open');
  openDialogLayer('feedbackModal', closeFeedbackModal);
  document.getElementById('feedbackReason')?.focus();
};

async function submitDismissFeedback() {
  try {
    const id = Number(document.getElementById('feedbackRecId').value);
    const reason = document.getElementById('feedbackReason').value;
    const notes = document.getElementById('feedbackNotes').value.trim();
    const res = await api(`/api/recommendations/${id}/feedback`, { method: 'POST', body: JSON.stringify({ action: 'dismiss', reason, notes }) });
    closeFeedbackModal();
    state.advisorData = res;
    showToast('Preference recorded.', { variant: 'success' });
    if (state.activeTab === 'advisor') renderAdvisor();
    loadDashboard();
  } catch (err) {
    showToast(`Could not record feedback: ${err.message}`, { variant: 'error' });
  }
}

window.deletePreference = async (id) => {
  const ok = await confirmAction({ title: 'Remove preference?', message: 'Stop applying this learned preference rule.', confirmLabel: 'Remove', danger: true });
  if (!ok) return;
  try {
    state.advisorData = await api(`/api/preferences/${id}`, { method: 'DELETE' });
    renderAdvisor();
    showToast('Preference removed.');
  } catch (err) {
    showToast(`Could not remove preference: ${err.message}`, { variant: 'error' });
  }
};

/* ==========================================================================
   SETTINGS & SMART BUDGET BUILDER & BACKUPS
   ========================================================================== */
function renderSettingsBudgets() {
  const container = document.getElementById('settingsBudgetsList');
  if (!container) return;
  container.innerHTML = state.categories.filter(c => !c.is_income && !c.is_transfer).map(c => `
    <div style="display:flex; align-items:center; justify-content:space-between; gap:0.75rem; padding:0.45rem 0; border-bottom:1px solid var(--border-subtle);">
      <span style="font-size:0.85rem; font-weight:500;">${escapeHtml(c.name)}</span>
      <div style="display:flex; align-items:center; gap:0.35rem;">
        <div class="budget-input-box">
          <span class="budget-input-prefix">$</span>
          <input type="number" class="budget-input num" aria-label="${escapeHtml(c.name)} budget" value="${Math.round(c.monthly_budget || 0)}" onchange="updateCategoryBudget(${c.id}, this.value)" />
        </div>
      </div>
    </div>
  `).join('');
}

window.previewAiBudgets = async () => {
  try {
    const mode = document.getElementById('aiBudgetMode').value;
    const sixMoIns = Number(document.getElementById('sixMonthInsuranceInput').value || 0);
    const res = await api('/api/budgets/ai-suggest', { method: 'POST', body: JSON.stringify({ mode, six_month_insurance_amount: sixMoIns, apply: false }) });
    state.aiBudgetPlan = res;
    const box = document.getElementById('aiBudgetPreviewContainer');
    box.style.display = 'block';
    document.getElementById('applyAiBudgetsBtn').style.display = 'inline-flex';
    const s = res.summary;
    box.innerHTML = `
      <div style="font-size:0.81rem; margin-bottom:0.6rem; padding:0.55rem 0.75rem; background:var(--positive-soft); color:var(--positive-text); border-radius:var(--radius-xs);">
        Suggested total: <strong class="num">${fmtCurrency(s.recommendedTotalBudget)}/mo</strong> (vs ${fmtCurrency(s.historicalTotalSpend)}/mo historical) · Projected net savings: <strong class="num">${fmtCurrency(s.projectedMonthlySavings)}/mo</strong>
      </div>
      <div class="table-wrap" style="max-height:240px; overflow-y:auto; background:var(--bg-card); border:1px solid var(--border); border-radius:var(--radius-xs);">
        <table>
          <thead><tr><th>Category</th><th style="text-align:right;">Avg</th><th style="text-align:right;">Suggested</th></tr></thead>
          <tbody>
            ${res.suggestions.map(it => `
              <tr>
                <td style="font-weight:500;">${escapeHtml(it.name)}</td>
                <td class="num" style="text-align:right; color:var(--text-muted);">${fmtCurrency(it.historical_avg)}</td>
                <td class="num" style="text-align:right; font-weight:600;">${fmtCurrency(it.recommended_budget)}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  } catch (err) {
    showToast(`Could not generate budget plan: ${err.message}`, { variant: 'error' });
  }
};

window.applyAiBudgets = async () => {
  const ok = await confirmAction({ title: 'Apply suggested budgets?', message: 'Updates monthly budget targets across all categories.', confirmLabel: 'Apply budgets', danger: false });
  if (!ok) return;
  try {
    await withButtonLoading('applyAiBudgetsBtn', 'Applying...', async () => {
      const mode = document.getElementById('aiBudgetMode').value;
      const sixMoIns = Number(document.getElementById('sixMonthInsuranceInput').value || 0);
      await api('/api/budgets/ai-suggest', { method: 'POST', body: JSON.stringify({ mode, six_month_insurance_amount: sixMoIns, apply: true }) });
      showToast('Applied suggested budgets.', { variant: 'success' });
      await loadCategoriesAndRules();
      await loadDashboard();
    });
  } catch (err) {
    showToast(`Could not apply budgets: ${err.message}`, { variant: 'error' });
  }
};

async function handleSaveSettings() {
  try {
    await withButtonLoading('saveSettingsBtn', 'Saving...', async () => {
      const clientId = document.getElementById('setGoogleClientId')?.value.trim() || '';
      const payload = {
        household_name: document.getElementById('setHouseholdName').value,
        partner_1_name: document.getElementById('setPartner1Name')?.value || 'Jordan',
        partner_2_name: document.getElementById('setPartner2Name')?.value || 'Taylor',
        monthly_take_home_income: document.getElementById('setMonthlyIncome').value,
        savings_goal_monthly: document.getElementById('setSavingsGoal').value,
        partner1_401k_annual: document.getElementById('setPartner1401kAnnual')?.value || 0,
        partner2_401k_pct: document.getElementById('setPartner2401kPct')?.value || 0,
        partner1_rsu_net_monthly: document.getElementById('setPartner1RsuNetMonthly')?.value || 0,
        daycare_monthly_rate_year1: document.getElementById('setDaycareRateYear1')?.value || 0,
        daycare_monthly_rate_year2: document.getElementById('setDaycareRateYear2')?.value || 0,
        gemini_api_key: document.getElementById('setGeminiKey').value,
        google_client_id: clientId
      };
      await api('/api/settings', { method: 'PUT', body: JSON.stringify(payload) });
      if (clientId && !state.firebaseMode) initGoogleSignInButton(clientId);
      showToast('Household settings saved.', { variant: 'success' });
      await loadDashboard();
    });
  } catch (err) {
    showToast(`Could not save settings: ${err.message}`, { variant: 'error' });
  }
}

window.exportHouseholdBackup = async () => {
  try {
    const payload = await api('/api/backup/export');
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    downloadBlob(blob, `hearth-backup-${new Date().toISOString().slice(0, 10)}.json`);
    const txCount = Array.isArray(payload.transactions) ? payload.transactions.length : 0;
    const taxCount = Array.isArray(payload.tax_returns) ? payload.tax_returns.length : 0;
    showToast(`Exported complete backup (${txCount} transactions, ${taxCount} tax years).`, { variant: 'success' });
  } catch (err) {
    showToast(`Export failed: ${err.message}`, { variant: 'error' });
  }
};

window.importHouseholdBackupFile = async (inputEl) => {
  const file = inputEl?.files?.[0];
  if (!file) return;
  try {
    const ok = await confirmAction({
      title: 'Import household backup?',
      message: `Imports "${file.name}" and overwrites matching transactions, budgets, accounts, receipts, and tax returns.`,
      confirmLabel: 'Import backup',
      danger: true
    });
    if (!ok) return;
    const parsed = JSON.parse(await file.text());
    const res = await api('/api/backup/import', { method: 'POST', body: JSON.stringify(parsed) });
    showToast(res.message || 'Backup imported.', { variant: 'success' });
    state.allTransactions = [];
    state.periodTransactions = [];
    state.ledgerTransactions = [];
    state.taxReturnsData = null;
    await loadCategoriesAndRules();
    await loadDashboard();
    if (state.activeTab === 'reports' && state.reportsSubtab === 'taxes') {
      await loadTaxReturns();
      window.HearthViews.renderReports(state.dashboard, state);
    }
  } catch (err) {
    showToast(`Import failed: ${err.message}`, { variant: 'error' });
  } finally {
    inputEl.value = '';
  }
};

/* ==========================================================================
   CLEAN DRILLDOWN MODAL (Category, Net Worth Bulk True-Up, One-Time, Chart Points)
   ========================================================================== */
function getEffectivePeriodTxs(allTxs, monthKey) {
  if (!monthKey || ['avg', 'all', 'steady'].includes(monthKey)) return allTxs;
  return allTxs.filter(t => {
    const txM = String(t.tx_date || '').slice(0, 7);
    const spread = Math.max(1, Number(t.spread_months || 1));
    if (spread === 1) return txM === monthKey;
    const [ty, tm] = txM.split('-').map(Number);
    const [my, mm] = monthKey.split('-').map(Number);
    const diff = (my - ty) * 12 + (mm - tm);
    return diff >= 0 && diff < spread;
  });
}

function ensureDrilldownModalDom() {
  let modal = document.getElementById('drilldownModal');
  if (modal) return modal;
  modal = document.createElement('div');
  modal.className = 'modal-backdrop';
  modal.id = 'drilldownModal';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-labelledby', 'drilldownTitle');
  modal.onclick = (e) => { if (e.target === modal) closeDrilldown(); };
  modal.innerHTML = `
    <div class="modal drilldown-modal">
      <div class="card-header" style="border-bottom:1px solid var(--border); padding-bottom:0.8rem;">
        <div>
          <div class="card-title" id="drilldownTitle" style="font-size:1.05rem;">Details</div>
          <div class="card-subtitle" id="drilldownSubtitle"></div>
        </div>
        <div style="display:flex; gap:0.45rem;">
          <button class="btn btn-secondary btn-sm" type="button" onclick="jumpFromDrilldownToTransactions()">Open in Transactions</button>
          <button class="icon-btn" type="button" onclick="closeDrilldown()" aria-label="Close">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
          </button>
        </div>
      </div>
      <div id="drilldownFormulaBanner" style="margin-bottom:0.85rem;"></div>
      <div style="display:flex; justify-content:space-between; align-items:center; gap:0.5rem; flex-wrap:wrap; margin-bottom:0.65rem;">
        <div id="drilldownCountSummary" style="font-size:0.81rem; color:var(--text-secondary);"></div>
        <input type="text" id="drilldownSearchInput" aria-label="Filter detail rows" placeholder="Filter rows..." oninput="filterDrilldownRows()" style="width:200px; padding:0.32rem 0.6rem; font-size:0.8rem;" />
      </div>
      <div class="table-wrap" style="max-height:48vh; overflow-y:auto; border:1px solid var(--border); border-radius:var(--radius-sm);">
        <table>
          <thead>
            <tr>
              <th>Date</th>
              <th>Merchant</th>
              <th>Category</th>
              <th>Account</th>
              <th style="text-align:right;">Amount</th>
            </tr>
          </thead>
          <tbody id="drilldownTableBody"></tbody>
        </table>
      </div>
    </div>
  `;
  document.body.appendChild(modal);
  return modal;
}

window.closeDrilldown = () => {
  document.getElementById('drilldownModal')?.classList.remove('open');
  closeDialogLayer('drilldownModal');
};

window.jumpFromDrilldownToTransactions = () => {
  const d = state.drilldown;
  closeDrilldown();
  const cEl = document.getElementById('txCategoryFilter');
  if (cEl) cEl.value = d?.categoryId ? String(d.categoryId) : '';
  switchTab('transactions');
};

window.openChartPointDrilldown = async (monthKey, label, metric, isForecast) => {
  await openDrilldown('chart_point', { monthKey, label, metric, isForecast });
};

async function refreshOpenDrilldownPreservingState() {
  if (!document.getElementById('drilldownModal')?.classList.contains('open') || !state.drilldown) return;
  await openDrilldown(state.drilldown.kind, state.drilldown.param);
}

window.openDrilldown = async (kind, param = null) => {
  const modal = ensureDrilldownModalDom();
  state.drilldown = { kind, param, categoryId: null };
  const d = state.dashboard || {};
  const allTxs = await ensureAllTransactionsLoaded();
  const periodTxs = getEffectivePeriodTxs(allTxs, state.selectedMonth || d.activeMonth);

  const titleEl = document.getElementById('drilldownTitle');
  const subEl = document.getElementById('drilldownSubtitle');
  const bannerEl = document.getElementById('drilldownFormulaBanner');
  const searchEl = document.getElementById('drilldownSearchInput');
  if (searchEl) searchEl.value = '';

  let baseRows = [];
  let bannerHtml = '';

  if (kind === 'category') {
    const catId = Number(param);
    const cat = [...(d.categoryAnalytics || []), ...(d.transferAnalytics || [])].find(c => Number(c.id) === catId)
      || state.categories.find(c => Number(c.id) === catId)
      || { id: catId, name: 'Category', current_spend: 0, monthly_budget: 0, six_month_avg: 0 };
    const catRows = periodTxs.filter(t => Number(t.category_id) === catId);
    titleEl.textContent = cat.name;
    subEl.textContent = `${catRows.length} transactions · Budget ${fmtCurrency(cat.monthly_budget)} · Historical avg ${fmtCurrency(cat.six_month_avg || 0)}/mo`;
    baseRows = catRows;
    state.drilldown.categoryId = catId;
  } else if (kind === 'income') {
    const rows = periodTxs.filter(t => t.type === 'income');
    titleEl.textContent = `Income (${fmtCurrencyExact(d.currentSummary?.income || 0)})`;
    subEl.textContent = `${rows.length} deposits`;
    baseRows = rows;
  } else if (kind === 'one_time') {
    const ot = d.oneTimeSummary || { totalAmount: 0, txCount: 0 };
    const rows = allTxs.filter(t => t.type === 'expense' && Boolean(t.is_one_time));
    titleEl.textContent = `Isolated One-Time Purchases (${fmtCurrencyExact(ot.totalAmount)})`;
    subEl.textContent = `${rows.length} non-recurring purchases excluded from monthly budgets and forecasts`;
    baseRows = rows;
  } else if (kind === 'vendor') {
    const vName = String(param || '').trim();
    const rows = allTxs.filter(t => String(t.merchant || '').toUpperCase() === vName.toUpperCase());
    titleEl.textContent = vName;
    subEl.textContent = `${rows.length} transactions · Total ${fmtCurrencyExact(rows.reduce((s, t) => s + t.amount, 0))}`;
    baseRows = rows;
  } else if (kind === 'net_worth') {
    const nw = d.netWorthSummary || {};
    const accs = nw.accounts || [];
    titleEl.textContent = 'True-Up All Account Balances';
    subEl.textContent = `Net Worth: ${fmtCurrencyExact(nw.totals?.netWorthInclEscrow || 0)} · Edit any verified snapshot balance below`;
    bannerHtml = `
      <div class="table-wrap" style="border:1px solid var(--border); border-radius:var(--radius-sm);">
        <table>
          <thead><tr><th>Account</th><th style="text-align:right;">Snapshot Balance</th><th style="text-align:right;">Date</th><th></th></tr></thead>
          <tbody>
            ${accs.map((a, idx) => `
              <tr>
                <td><div style="font-weight:600;">${escapeHtml(a.name)}</div><div style="font-size:0.72rem; color:var(--text-muted);">${escapeHtml(a.institution)}</div></td>
                <td style="text-align:right;"><input id="nw-bal-${idx}" type="number" step="0.01" aria-label="${escapeHtml(a.name)} balance" class="budget-input-standalone num" value="${Number(a.baseline_balance || 0).toFixed(2)}" /></td>
                <td style="text-align:right;"><input id="nw-dt-${idx}" type="date" aria-label="${escapeHtml(a.name)} snapshot date" value="${escapeHtml(a.baseline_date || new Date().toISOString().slice(0, 10))}" style="padding:0.28rem 0.4rem; font-size:0.78rem;" /></td>
                <td style="text-align:right;"><button type="button" class="btn btn-secondary btn-sm" data-account-idx="${idx}" onclick="saveNetWorthAccountBalanceByIdx(${idx})">Save</button></td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
    baseRows = [];
  } else if (kind === 'chart_point') {
    const { monthKey, label, isForecast } = param || {};
    if (isForecast) {
      const fMonth = (d.forecast?.timelineForecast || []).find(x => (x.key || x.month) === monthKey) || {};
      titleEl.textContent = `${label} Forecast`;
      subEl.textContent = `Projected income ${fmtCurrency(fMonth.projectedIncome || 0)} · Projected spend ${fmtCurrency(fMonth.projectedExpenses || 0)}`;
      baseRows = allTxs.filter(t => t.type === 'expense' && !t.is_one_time).slice(0, 80);
    } else {
      const mTxs = getEffectivePeriodTxs(allTxs, monthKey);
      titleEl.textContent = `${label} Transactions`;
      subEl.textContent = `${mTxs.length} transactions in ${monthKey}`;
      baseRows = mTxs;
    }
  } else {
    baseRows = periodTxs;
  }

  bannerEl.innerHTML = bannerHtml;
  state.drilldownActiveRows = baseRows;
  filterDrilldownRows();
  modal.classList.add('open');
  openDialogLayer('drilldownModal', closeDrilldown);
  const firstFocus = getFocusableIn(modal)[0];
  if (firstFocus) firstFocus.focus();
};

window.saveNetWorthAccountBalanceByIdx = async (idx) => {
  const accs = state.dashboard?.netWorthSummary?.accounts || [];
  const acc = accs[idx];
  if (!acc) return;
  const bal = parseFloat(document.getElementById(`nw-bal-${idx}`)?.value);
  const dt = (document.getElementById(`nw-dt-${idx}`)?.value || new Date().toISOString().slice(0, 10)).trim();
  if (!Number.isFinite(bal) || bal < 0) {
    showToast('Enter a valid non-negative balance.', { variant: 'error' });
    return;
  }
  try {
    const data = await api(`/api/accounts/${encodeURIComponent(acc.slug)}`, {
      method: 'PUT',
      body: JSON.stringify({ baseline_balance: bal, baseline_date: dt, month: state.selectedMonth || 'avg' })
    });
    if (data?.dashboard) {
      state.dashboard = { ...(state.dashboard || {}), ...data.dashboard };
    }
    await loadDashboard();
    showToast(`Updated ${acc.name} balance.`, { variant: 'success' });
  } catch (err) {
    showToast(`Could not update balance: ${err.message}`, { variant: 'error' });
  }
};

window.saveNetWorthAccountBalance = async (slug) => {
  const accs = state.dashboard?.netWorthSummary?.accounts || [];
  const idx = accs.findIndex(a => a.slug === slug);
  if (idx >= 0) return window.saveNetWorthAccountBalanceByIdx(idx);
};

window.filterDrilldownRows = () => {
  const tbody = document.getElementById('drilldownTableBody');
  const sumEl = document.getElementById('drilldownCountSummary');
  if (!tbody) return;
  const q = (document.getElementById('drilldownSearchInput')?.value || '').trim().toUpperCase();
  let rows = [...(state.drilldownActiveRows || [])];
  if (q) rows = rows.filter(t => `${t.tx_date} ${t.merchant} ${t.category_name} ${t.account_name}`.toUpperCase().includes(q));
  const sum = rows.reduce((s, t) => s + Number(t.amount || 0), 0);
  if (sumEl) sumEl.textContent = `${rows.length} rows · Total ${fmtCurrencyExact(sum)}`;

  if (rows.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; padding:1.5rem; color:var(--text-muted);">${state.drilldown?.kind === 'net_worth' ? 'Update any balance above and click Save.' : 'No matching transactions.'}</td></tr>`;
    return;
  }
  tbody.innerHTML = rows.slice(0, 150).map(t => `
    <tr style="cursor:pointer;" onclick="closeDrilldown(); openTransactionSlideover(${Number(t.id)});">
      <td style="white-space:nowrap;">${escapeHtml(t.tx_date)}</td>
      <td style="font-weight:500;">
        <button type="button" class="table-row-link" onclick="event.stopPropagation(); closeDrilldown(); openTransactionSlideover(${Number(t.id)});">${escapeHtml(t.merchant)}</button>
        ${t.is_one_time ? '<span class="tx-tag">1-Time</span>' : ''}
      </td>
      <td style="color:var(--text-secondary);">${escapeHtml(t.category_name || '')}</td>
      <td style="color:var(--text-muted); font-size:0.8rem;">${escapeHtml(t.account_name || '')}</td>
      <td class="num" style="text-align:right; font-weight:600; color:${t.type === 'income' ? 'var(--positive-text)' : 'var(--text)'};">${t.type === 'income' ? '+' : ''}${fmtCurrencyExact(t.amount)}</td>
    </tr>
  `).join('');
};

/* ==========================================================================
   INITIALIZATION
   ========================================================================== */
async function initApp() {
  const isDarkInit = localStorage.getItem('hearth_theme') === 'dark';
  if (isDarkInit) document.body.classList.add('dark-theme');
  syncThemeButtons(isDarkInit);
  if (localStorage.getItem('hearth_sidebar_collapsed') === '1') {
    document.body.classList.add('sidebar-collapsed');
  }

  const addDate = document.getElementById('addTxDate');
  if (addDate) addDate.value = new Date().toISOString().slice(0, 10);

  document.getElementById('loginSubmitBtn')?.addEventListener('click', handlePasscodeLogin);
  document.getElementById('loginPasswordInput')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') handlePasscodeLogin(); });
  document.getElementById('logoutBtn')?.addEventListener('click', handleLogout);
  document.getElementById('updatePasscodeBtn')?.addEventListener('click', handleUpdatePasscode);

  document.querySelectorAll('.nav-tab[data-tab]').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  document.getElementById('monthSelector')?.addEventListener('change', async (e) => {
    state.selectedMonth = e.target.value;
    syncMonthStepButtons();
    await loadDashboard();
    if (state.activeTab === 'transactions') await loadTransactions();
    else if (state.activeTab === 'budget' && state.budgetSubtab === 'forecast') {
      await ensureAllTransactionsLoaded();
      window.HearthViews.renderBudget(state.dashboard, state);
    }
  });

  document.getElementById('activePartnerSelector')?.addEventListener('change', (e) => {
    state.activePartner = e.target.value;
    const addM = document.getElementById('addTxMember');
    const impM = document.getElementById('importMember');
    if (addM) addM.value = state.activePartner;
    if (impM) impM.value = state.activePartner;
    showToast(`Active member: ${state.activePartner}`);
  });

  document.getElementById('openAddTxBtn')?.addEventListener('click', () => openAddTransactionModal('chooser'));
  document.getElementById('closeAddTxBtn')?.addEventListener('click', closeAddTransactionModal);
  document.getElementById('cancelAddTxBtn')?.addEventListener('click', closeAddTransactionModal);
  document.getElementById('addTxModal')?.addEventListener('click', (e) => { if (e.target.id === 'addTxModal') closeAddTransactionModal(); });
  document.getElementById('chooseManualAddBtn')?.addEventListener('click', () => {
    setAddModalMode('manual');
    document.getElementById('addTxMerchant')?.focus();
  });
  document.querySelectorAll('#addModalModeControl .segmented-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const m = btn.dataset.addMode || 'manual';
      setAddModalMode(m);
      if (m === 'manual') document.getElementById('addTxMerchant')?.focus();
    });
  });
  document.getElementById('quickReceiptCameraInput')?.addEventListener('change', (e) => {
    if (e.target.files?.length) handleQuickReceiptFiles(e.target.files);
  });
  document.getElementById('quickReceiptLibraryInput')?.addEventListener('change', (e) => {
    if (e.target.files?.length) handleQuickReceiptFiles(e.target.files);
  });
  document.getElementById('qrAddItemBtn')?.addEventListener('click', () => {
    syncActiveQuickReceiptFromInputs();
    const rec = quickReceiptState.receipts[quickReceiptState.activeIdx];
    if (!rec) return;
    if (!Array.isArray(rec.items)) rec.items = [];
    rec.items.push({ item_name: '', quantity: 1, unit_price: 0, total_price: 0, sub_category: 'Groceries & Food', is_impulse: 0 });
    renderQuickReceiptEditor();
    const rows = document.querySelectorAll('#qrItemsList .qr-item-name');
    rows[rows.length - 1]?.focus();
  });
  document.getElementById('qrToggleRawBtn')?.addEventListener('click', () => {
    const w = document.getElementById('qrRawTextWrap');
    const b = document.getElementById('qrToggleRawBtn');
    if (!w) return;
    const open = w.style.display === 'none';
    w.style.display = open ? 'block' : 'none';
    if (b) b.textContent = open ? 'Hide scanned text' : 'View scanned text';
  });
  document.getElementById('qrReparseRawBtn')?.addEventListener('click', async () => {
    const rawText = (document.getElementById('qrRawTextArea')?.value || '').trim();
    if (!rawText) return;
    const vendorHint = document.getElementById('quickReceiptVendorHint')?.value || '';
    try {
      const previewRes = await api('/api/receipts/bulk-preview', {
        method: 'POST',
        body: JSON.stringify({ vendor_hint: vendorHint, files: [{ filename: 'edited_receipt.txt', content: rawText }] })
      });
      if (previewRes?.receipts?.length) {
        quickReceiptState.receipts[quickReceiptState.activeIdx] = previewRes.receipts[0];
        quickReceiptState.rawTexts[quickReceiptState.activeIdx] = rawText;
        renderQuickReceiptEditor();
        showToast('Re-parsed receipt text.', { variant: 'success' });
      } else {
        showToast('Could not detect items or total from edited text.', { variant: 'error' });
      }
    } catch (err) {
      showToast(`Re-parse failed: ${err.message}`, { variant: 'error' });
    }
  });
  document.getElementById('qrResetBtn')?.addEventListener('click', () => {
    resetQuickReceiptState();
    setAddModalMode('receipt');
  });
  document.getElementById('qrSaveBtn')?.addEventListener('click', handleSaveQuickReceipt);
  document.querySelectorAll('#addTxTypeControl .segmented-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#addTxTypeControl .segmented-btn').forEach(b => {
        b.classList.toggle('active', b === btn);
        b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
      });
      document.getElementById('addTxType').value = btn.dataset.txType || 'expense';
    });
  });
  document.getElementById('submitAddTxBtn')?.addEventListener('click', handleAddTransaction);

  document.getElementById('closeFeedbackBtn')?.addEventListener('click', closeFeedbackModal);
  document.getElementById('cancelFeedbackBtn')?.addEventListener('click', closeFeedbackModal);
  document.getElementById('feedbackModal')?.addEventListener('click', (e) => { if (e.target.id === 'feedbackModal') closeFeedbackModal(); });
  document.getElementById('submitFeedbackBtn')?.addEventListener('click', submitDismissFeedback);

  setupStatementUploadEvents();
  setupTaxBulkEvents();
  document.getElementById('txSearchInput')?.addEventListener('input', debounce(loadTransactions, 220));
  document.getElementById('txCategoryFilter')?.addEventListener('change', loadTransactions);
  document.getElementById('txMemberFilter')?.addEventListener('change', loadTransactions);
  document.getElementById('txTypeFilter')?.addEventListener('change', renderTransactionsView);
  document.getElementById('txSortSelect')?.addEventListener('change', renderTransactionsView);
  document.getElementById('addRuleBtn')?.addEventListener('click', handleAddRule);

  document.getElementById('refreshRecsBtn')?.addEventListener('click', async () => {
    try {
      await withButtonLoading('refreshRecsBtn', 'Analyzing...', async () => {
        state.advisorData = await api('/api/recommendations/refresh', { method: 'POST' });
        renderAdvisor();
        await loadDashboard();
        showToast('Recommendations updated.', { variant: 'success' });
      });
    } catch (err) {
      showToast(`Refresh failed: ${err.message}`, { variant: 'error' });
    }
  });

  document.getElementById('saveSettingsBtn')?.addEventListener('click', handleSaveSettings);
  document.getElementById('clearDemoBtn')?.addEventListener('click', async () => {
    const ok = await confirmAction({ title: 'Clear demo data?', message: 'Removes sample demo transactions while keeping real uploaded statements.', confirmLabel: 'Clear demo data', danger: true });
    if (!ok) return;
    try {
      await withButtonLoading('clearDemoBtn', 'Clearing...', async () => {
        await api('/api/demo/clear', { method: 'POST' });
        state.selectedMonth = '';
        showToast('Demo data cleared.', { variant: 'success' });
        await loadDashboard();
      });
    } catch (err) {
      showToast(`Could not clear demo data: ${err.message}`, { variant: 'error' });
    }
  });
  document.getElementById('resetDemoBtn')?.addEventListener('click', async () => {
    const ok = await confirmAction({ title: 'Restore demo data?', message: 'Reloads the 6-month sample family dataset.', confirmLabel: 'Restore', danger: false });
    if (!ok) return;
    try {
      await withButtonLoading('resetDemoBtn', 'Restoring...', async () => {
        await api('/api/demo/reset', { method: 'POST' });
        state.selectedMonth = '';
        showToast('Demo data restored.', { variant: 'success' });
        await loadDashboard();
      });
    } catch (err) {
      showToast(`Could not restore demo data: ${err.message}`, { variant: 'error' });
    }
  });

  document.getElementById('taxReturnModal')?.addEventListener('click', (e) => { if (e.target.id === 'taxReturnModal') closeTaxReturnModal(); });
  window.addEventListener('pagehide', closeTaxCamera);

  // Layered Escape + Focus Trap for topmost open modal/drawer
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (state.dialogStack.length > 0) {
        e.preventDefault();
        const top = state.dialogStack[state.dialogStack.length - 1];
        if (typeof top.closeFn === 'function') top.closeFn();
        return;
      }
      if (document.getElementById('appSidebar')?.classList.contains('mobile-open')) {
        e.preventDefault();
        closeMobileMenu();
      }
      return;
    }
    if (e.key === 'Tab' && state.dialogStack.length > 0) {
      const top = state.dialogStack[state.dialogStack.length - 1];
      const dialogEl = document.getElementById(top.id);
      if (!dialogEl || !dialogEl.classList.contains('open')) return;
      const focusables = getFocusableIn(dialogEl);
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  });

  try {
    const authStatus = await api('/api/auth/status');
    state.firebaseMode = Boolean(authStatus.firebaseMode);
    if (authStatus.firebaseMode) {
      document.getElementById('firebaseGoogleSignInWrap').style.display = 'flex';
      document.getElementById('passcodeLoginFields').style.display = 'none';
      const localSecCard = document.getElementById('localPasscodeCard');
      if (localSecCard) localSecCard.style.display = 'none';
      const googleCidGroup = document.getElementById('setGoogleClientIdGroup');
      if (googleCidGroup) googleCidGroup.style.display = 'none';
    } else if (authStatus.googleClientId) {
      initGoogleSignInButton(authStatus.googleClientId);
    }
    if (authStatus.authenticated && authStatus.user) {
      unlockAppShell(authStatus.user);
      await loadCategoriesAndRules();
      await loadDashboard();
    } else {
      showAuthGate();
    }
  } catch (err) {
    showAuthGate(isFirebaseHost() ? (err?.message || 'Unable to connect to Firebase. Check your connection and reload.') : '');
  }
}

document.addEventListener('DOMContentLoaded', initApp);
