const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');
const { db, initDb, hashPassword, verifyPassword, computeTxHash, ALLOWED_HOUSEHOLD_EMAILS } = require('./db');
const { CategorizationEngine } = require('./CategorizationEngine');
const { ForecastAndRecommendationEngine } = require('./ForecastAndRecommendationEngine');
const { ReceiptSyncEngine } = require('./ReceiptSyncEngine');
const { TaxReturnEngine } = require('./TaxReturnEngine');

initDb();
ReceiptSyncEngine.ensureSchema(db);
TaxReturnEngine.ensureSchema(db);
ForecastAndRecommendationEngine.generateRecommendations(false).catch(() => {});

const PORT = Number(process.env.PORT || 3456);
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const SESSION_COOKIE_NAME = 'hearth_session';
const SESSION_DURATION_MS = 14 * 24 * 60 * 60 * 1000;
const loginAttempts = new Map();

function getClientIp(req) {
  const trustProxy = process.env.TRUST_PROXY === '1' || Boolean(process.env.RAILWAY_ENVIRONMENT || process.env.RAILWAY_PROJECT_ID);
  const xff = trustProxy ? req.headers['x-forwarded-for'] : null;
  if (xff) {
    const parts = String(xff).split(',').map(s => s.trim()).filter(Boolean);
    if (parts.length > 0) return parts[parts.length - 1];
  }
  return req.socket?.remoteAddress || 'unknown';
}

function pruneRateLimitMap() {
  if (loginAttempts.size <= 500) return;
  const now = Date.now();
  for (const [k, v] of loginAttempts.entries()) {
    if (now - v.firstAttempt > 15 * 60 * 1000) loginAttempts.delete(k);
  }
  if (loginAttempts.size > 1000) loginAttempts.clear();
}

function checkRateLimit(key) {
  const now = Date.now();
  const entry = loginAttempts.get(key);
  if (!entry) return { allowed: true };
  if (now - entry.firstAttempt > 15 * 60 * 1000) {
    loginAttempts.delete(key);
    return { allowed: true };
  }
  if (entry.count >= 6) {
    const waitMin = Math.ceil((15 * 60 * 1000 - (now - entry.firstAttempt)) / 60000);
    return { allowed: false, waitMin };
  }
  return { allowed: true };
}

function recordFailedLogin(key) {
  pruneRateLimitMap();
  const now = Date.now();
  const entry = loginAttempts.get(key);
  if (!entry || now - entry.firstAttempt > 15 * 60 * 1000) loginAttempts.set(key, { count: 1, firstAttempt: now });
  else entry.count += 1;
}

function clearFailedLogin(key) {
  loginAttempts.delete(key);
}

function getSessionSecret() {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16) return process.env.SESSION_SECRET;
  const row = db.prepare("SELECT value FROM settings WHERE key = 'session_secret'").get();
  if (row && row.value && row.value.length >= 16) return row.value;
  const generated = crypto.randomBytes(32).toString('hex');
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('session_secret', ?)").run(generated);
  return generated;
}

function getTokenVersion() {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'session_token_version'").get();
  return Number(row?.value || 1);
}

function bumpTokenVersion() {
  const next = getTokenVersion() + 1;
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('session_token_version', ?)").run(String(next));
  return next;
}

function createSessionToken(user) {
  const payload = {
    uid: user.id,
    email: String(user.email).toLowerCase(),
    name: user.display_name,
    role: user.role,
    ver: getTokenVersion(),
    exp: Date.now() + SESSION_DURATION_MS
  };
  const dataB64 = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(dataB64).digest('base64url');
  return `${dataB64}.${sig}`;
}

function verifySessionToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [dataB64, sig] = token.split('.');
  if (!dataB64 || !sig) return null;
  const expectedSig = crypto.createHmac('sha256', getSessionSecret()).update(dataB64).digest('base64url');
  try {
    if (sig.length !== expectedSig.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))) return null;
    const payload = JSON.parse(Buffer.from(dataB64, 'base64url').toString('utf-8'));
    if (!payload.exp || Date.now() > payload.exp) return null;
    if (Number(payload.ver || 1) !== getTokenVersion()) return null;
    const email = String(payload.email || '').toLowerCase();
    if (!ALLOWED_HOUSEHOLD_EMAILS[email]) return null;
    return payload;
  } catch {
    return null;
  }
}

function parseCookies(req) {
  const raw = req.headers.cookie || '';
  const out = {};
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx > -1) {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      try { out[k] = decodeURIComponent(v); } catch { out[k] = v; }
    }
  }
  return out;
}

function getAuthenticatedUser(req) {
  const cookies = parseCookies(req);
  const token = cookies[SESSION_COOKIE_NAME];
  const session = verifySessionToken(token);
  if (!session) return null;
  const user = db.prepare('SELECT id, username, email, display_name, role, avatar_color FROM users WHERE LOWER(email) = ?').get(session.email);
  return user || null;
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

const SECURITY_HEADERS = {
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
  'Permissions-Policy': 'camera=(self), microphone=(), geolocation=(), payment=()',
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob: https://www.gstatic.com https://accounts.google.com https://apis.google.com https://cdnjs.cloudflare.com https://cdn.jsdelivr.net; worker-src 'self' blob: https://cdnjs.cloudflare.com https://cdn.jsdelivr.net; connect-src 'self' data: blob: https://*.googleapis.com https://*.firebaseio.com https://*.firebaseapp.com https://cdn.jsdelivr.net https://tessdata.projectnaptha.com https://cdnjs.cloudflare.com; img-src 'self' data: blob: https://*.googleusercontent.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com; font-src 'self' https://fonts.gstatic.com; frame-src 'self' https://accounts.google.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
};

function sendJson(res, status, data, extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...SECURITY_HEADERS,
    ...extraHeaders
  });
  res.end(JSON.stringify(data));
}

function makeAuthCookieHeader(token, req) {
  const isSecure = req.headers['x-forwarded-proto'] === 'https' || process.env.NODE_ENV === 'production';
  const maxAge = Math.floor(SESSION_DURATION_MS / 1000);
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${isSecure ? '; Secure' : ''}`;
}

function makeClearCookieHeader(req) {
  const isSecure = req?.headers?.['x-forwarded-proto'] === 'https' || process.env.NODE_ENV === 'production';
  return `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${isSecure ? '; Secure' : ''}`;
}

function isSameOriginMutationAllowed(req) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return true;
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const o = new URL(origin);
    const host = String(req.headers.host || '').toLowerCase();
    if (!host) return false;
    return o.host.toLowerCase() === host;
  } catch {
    return false;
  }
}

function readBody(req, maxBytes = 15 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let aborted = false;
    req.on('data', chunk => {
      if (aborted) return;
      size += chunk.length;
      if (size > maxBytes) {
        aborted = true;
        const err = new Error('Payload too large');
        err.statusCode = 413;
        reject(err);
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (aborted) return;
      const raw = Buffer.concat(chunks).toString('utf-8');
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        const err = new Error('Malformed JSON payload');
        err.statusCode = 400;
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

async function verifyGoogleIdToken(idToken) {
  const configuredClientIdRow = db.prepare("SELECT value FROM settings WHERE key = 'google_client_id'").get();
  const configuredClientId = ((configuredClientIdRow && configuredClientIdRow.value) || process.env.GOOGLE_CLIENT_ID || '').trim();
  if (!configuredClientId) {
    const err = new Error('Google Sign-In is not configured on this server.');
    err.statusCode = 503;
    throw err;
  }
  const res = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`, {
    signal: AbortSignal.timeout(10000)
  });
  if (!res.ok) throw new Error('Invalid Google ID token');
  const info = await res.json();
  if (info.email_verified !== 'true' && info.email_verified !== true) throw new Error('Google email is not verified');
  if (info.aud !== configuredClientId) throw new Error('Google token audience mismatch');
  if (info.iss && !['accounts.google.com', 'https://accounts.google.com'].includes(String(info.iss))) {
    throw new Error('Google token issuer mismatch');
  }
  return { email: String(info.email || '').toLowerCase().trim(), name: info.name || info.given_name || '' };
}

async function handleApi(req, res, pathname, searchParams) {
  try {
    if (!isSameOriginMutationAllowed(req)) {
      return sendJson(res, 403, { error: 'Cross-origin request rejected.' });
    }
    const ip = getClientIp(req);

    if (pathname === '/api/auth/status' && req.method === 'GET') {
      const user = getAuthenticatedUser(req);
      const clientIdRow = db.prepare("SELECT value FROM settings WHERE key = 'google_client_id'").get();
      const googleClientId = ((clientIdRow && clientIdRow.value) || process.env.GOOGLE_CLIENT_ID || '').trim();
      return sendJson(res, 200, { authenticated: Boolean(user), user: user || null, googleClientId });
    }

    if (pathname === '/api/auth/login' && req.method === 'POST') {
      const limitCheck = checkRateLimit(ip);
      if (!limitCheck.allowed) return sendJson(res, 429, { error: `Too many failed sign-in attempts. Please wait ${limitCheck.waitMin} minutes.` });
      const body = await readBody(req, 16 * 1024);
      const emailInput = String(body.email || body.username || '').toLowerCase().trim();
      const password = String(body.password || '');
      const acctLimit = checkRateLimit(`acct:${emailInput}`);
      if (!acctLimit.allowed) return sendJson(res, 429, { error: `Too many failed sign-in attempts. Please wait ${acctLimit.waitMin} minutes.` });
      if (!ALLOWED_HOUSEHOLD_EMAILS[emailInput]) {
        recordFailedLogin(ip);
        return sendJson(res, 403, { error: 'Access Denied: This email address is not authorized for this household.' });
      }
      const user = db.prepare('SELECT * FROM users WHERE LOWER(email) = ?').get(emailInput);
      if (!user || !verifyPassword(password, user.password_hash)) {
        recordFailedLogin(ip);
        recordFailedLogin(`acct:${emailInput}`);
        return sendJson(res, 401, { error: 'Incorrect email or household passcode.' });
      }
      clearFailedLogin(ip);
      clearFailedLogin(`acct:${emailInput}`);
      const token = createSessionToken(user);
      return sendJson(res, 200, {
        user: {
          id: user.id,
          username: user.username,
          email: user.email,
          display_name: user.display_name,
          role: user.role,
          avatar_color: user.avatar_color
        }
      }, { 'Set-Cookie': makeAuthCookieHeader(token, req) });
    }

    if (pathname === '/api/auth/google' && req.method === 'POST') {
      const limitCheck = checkRateLimit(ip);
      if (!limitCheck.allowed) return sendJson(res, 429, { error: `Too many failed sign-in attempts. Please wait ${limitCheck.waitMin} minutes.` });
      const body = await readBody(req, 32 * 1024);
      const credential = String(body.credential || '');
      if (!credential) return sendJson(res, 400, { error: 'Missing Google credential token' });
      const googleUser = await verifyGoogleIdToken(credential);
      if (!ALLOWED_HOUSEHOLD_EMAILS[googleUser.email]) {
        recordFailedLogin(ip);
        return sendJson(res, 403, { error: 'Access Denied: This Google account is not authorized for this household.' });
      }
      const user = db.prepare('SELECT * FROM users WHERE LOWER(email) = ?').get(googleUser.email);
      clearFailedLogin(ip);
      const token = createSessionToken(user);
      return sendJson(res, 200, {
        user: {
          id: user.id,
          username: user.username,
          email: user.email,
          display_name: user.display_name,
          role: user.role,
          avatar_color: user.avatar_color
        }
      }, { 'Set-Cookie': makeAuthCookieHeader(token, req) });
    }

    if (pathname === '/api/auth/logout' && req.method === 'POST') {
      return sendJson(res, 200, { message: 'Signed out' }, { 'Set-Cookie': makeClearCookieHeader(req) });
    }

    const currentUser = getAuthenticatedUser(req);
    if (!currentUser) {
      return sendJson(res, 401, { error: 'Authentication required. Please sign in.' });
    }

    if (pathname === '/api/auth/password' && req.method === 'PUT') {
      const body = await readBody(req, 16 * 1024);
      const currentPassword = String(body.current_password || '');
      if (currentPassword) {
        const uRow = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(currentUser.id);
        if (!uRow || !verifyPassword(currentPassword, uRow.password_hash)) {
          return sendJson(res, 401, { error: 'Current household passcode is incorrect.' });
        }
      }
      const newPassword = String(body.new_password || '').trim();
      if (newPassword.length < 8) return sendJson(res, 400, { error: 'New household passcode must be at least 8 characters.' });
      const newHash = hashPassword(newPassword);
      db.prepare('UPDATE users SET password_hash = ?').run(newHash);
      bumpTokenVersion();
      const freshToken = createSessionToken(currentUser);
      return sendJson(res, 200, { message: 'Household passcode updated and prior sessions revoked.' }, { 'Set-Cookie': makeAuthCookieHeader(freshToken, req) });
    }

    const accountUpdateMatch = pathname.match(/^\/api\/accounts\/([a-z0-9_-]+)$/i);
    if (accountUpdateMatch && req.method === 'PUT') {
      const slug = accountUpdateMatch[1];
      const body = await readBody(req, 16 * 1024);
      const bal = Number(body.baseline_balance);
      if (!Number.isFinite(bal) || bal < 0) return sendJson(res, 400, { error: 'Valid non-negative balance is required.' });
      const updated = ForecastAndRecommendationEngine.updateNetWorthAccount(slug, bal, body.baseline_date || null);
      if (!updated) return sendJson(res, 404, { error: 'Account not found.' });
      const analytics = ForecastAndRecommendationEngine.getDashboardAnalytics(body.month || null);
      return sendJson(res, 200, { account: updated, dashboard: analytics, message: 'Account balance updated.' });
    }

    if (pathname === '/api/dashboard' && req.method === 'GET') {
      const month = searchParams.get('month') || null;
      const analytics = ForecastAndRecommendationEngine.getDashboardAnalytics(month);
      const recs = ForecastAndRecommendationEngine.getAllRecommendations();
      const settingsRows = db.prepare('SELECT key, value FROM settings').all();
      const settings = {};
      for (const r of settingsRows) {
        if (r.key === 'session_secret') continue;
        settings[r.key] = r.key === 'gemini_api_key' ? (r.value ? '••••••••' + r.value.slice(-4) : '') : r.value;
      }
      settings.has_gemini_key = Boolean((settingsRows.find(r => r.key === 'gemini_api_key')?.value || process.env.GEMINI_API_KEY || '').trim().length > 10);
      return sendJson(res, 200, {
        ...analytics,
        currentUser,
        recommendationsSummary: recs.summary,
        topRecommendations: recs.recommendations.filter(r => r.status === 'pending').slice(0, 3),
        settings
      });
    }

    if (pathname === '/api/transactions' && req.method === 'GET') {
      try { CategorizationEngine.reconcilePendingReceipts(); } catch {}
      const month = searchParams.get('month') || '';
      const categoryId = searchParams.get('category_id') || '';
      const member = searchParams.get('member') || '';
      const search = (searchParams.get('search') || '').trim().toUpperCase();
      let sql = `
        SELECT t.*, c.name as category_name, c.slug as category_slug, c.icon as category_icon, c.color as category_color
        FROM transactions t
        JOIN categories c ON c.id = t.category_id
        WHERE 1=1
      `;
      const params = [];
      if (month && month !== 'all') { sql += ' AND t.tx_date LIKE ?'; params.push(`${month}%`); }
      if (categoryId) { sql += ' AND t.category_id = ?'; params.push(Number(categoryId)); }
      if (member) { sql += ' AND t.member = ?'; params.push(member); }
      if (search) {
        sql += ' AND (UPPER(t.merchant) LIKE ? OR UPPER(t.raw_description) LIKE ? OR UPPER(t.notes) LIKE ?)';
        params.push(`%${search}%`, `%${search}%`, `%${search}%`);
      }
      sql += ' ORDER BY t.tx_date DESC, t.id DESC LIMIT 2000';
      const rows = db.prepare(sql).all(...params);
      const getReceiptByTx = db.prepare('SELECT * FROM receipts WHERE transaction_id = ? ORDER BY id DESC LIMIT 1');
      const getReceiptItems = db.prepare('SELECT * FROM receipt_items WHERE receipt_id = ? ORDER BY id ASC');
      const enriched = rows.map(r => {
        const rec = getReceiptByTx.get(r.id);
        if (rec) rec.items = getReceiptItems.all(rec.id);
        return { ...r, receipt: rec || null };
      });
      return sendJson(res, 200, { transactions: enriched });
    }

    if (pathname === '/api/transactions' && req.method === 'POST') {
      const body = await readBody(req);
      const txDate = CategorizationEngine.normalizeDate(body.tx_date) || new Date().toISOString().slice(0, 10);
      const rawDesc = String(body.merchant || body.raw_description || 'Manual Entry').trim();
      const amount = Math.abs(Number(body.amount || 0));
      if (!amount || amount <= 0) return sendJson(res, 400, { error: 'Valid positive amount is required' });
      let categoryId = Number(body.category_id || 0);
      let merchant = String(body.merchant || rawDesc).trim();
      let isRecurring = body.is_recurring ? 1 : 0;
      let isOneTime = body.is_one_time ? 1 : 0;
      let spreadMonths = Math.max(1, Number(body.spread_months || 1));
      let txType = body.type || 'expense';
      if (!categoryId) {
        const autoCat = CategorizationEngine.categorizeDescription(rawDesc, amount);
        categoryId = autoCat.category_id;
        merchant = autoCat.merchant;
        isRecurring = autoCat.is_recurring;
        isOneTime = body.is_one_time !== undefined ? (body.is_one_time ? 1 : 0) : (autoCat.is_one_time ? 1 : 0);
        if (!body.spread_months && autoCat.spread_months) spreadMonths = autoCat.spread_months;
        txType = autoCat.type;
      } else {
        const catObj = db.prepare('SELECT slug, is_income, is_transfer FROM categories WHERE id = ?').get(categoryId);
        if (catObj && catObj.is_income) txType = 'income';
        else if (catObj && catObj.is_transfer) txType = 'transfer';
        if (!body.spread_months && catObj?.slug === 'insurance' && amount >= 600) spreadMonths = 6;
      }
      const member = body.member || currentUser.role || 'Joint';
      const accountName = body.account_name || 'Primary Checking';
      const notes = body.notes || '';
      const hash = computeTxHash(txDate, `${rawDesc}_${Date.now()}`, amount);
      const info = db.prepare(`
        INSERT INTO transactions
        (tx_date, merchant, raw_description, amount, type, category_id, member, account_name, is_recurring, is_one_time, spread_months, source, tx_hash, notes, is_demo)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual', ?, ?, 0)
      `).run(txDate, merchant, rawDesc, amount, txType, categoryId, member, accountName, isRecurring, isOneTime, spreadMonths, hash, notes);
      if (body.learn_rule) CategorizationEngine.learnMerchantRule(rawDesc, merchant, categoryId, isRecurring, isOneTime);
      const autoLinked = CategorizationEngine.reconcilePendingReceipts();
      return sendJson(res, 201, { id: info.lastInsertRowid, auto_linked_receipts: autoLinked, message: 'Transaction recorded' });
    }

    const txUpdateMatch = pathname.match(/^\/api\/transactions\/(\d+)$/);
    if (txUpdateMatch && req.method === 'PUT') {
      const id = Number(txUpdateMatch[1]);
      const body = await readBody(req);
      const existing = db.prepare('SELECT * FROM transactions WHERE id = ?').get(id);
      if (!existing) return sendJson(res, 404, { error: 'Transaction not found' });
      const categoryId = Number(body.category_id || existing.category_id);
      const merchant = String(body.merchant || existing.merchant).trim();
      const member = String(body.member || existing.member);
      const isRecurring = body.is_recurring !== undefined ? (body.is_recurring ? 1 : 0) : existing.is_recurring;
      const isOneTime = body.is_one_time !== undefined ? (body.is_one_time ? 1 : 0) : (existing.is_one_time ? 1 : 0);
      const spreadMonths = body.spread_months !== undefined ? Math.max(1, Number(body.spread_months || 1)) : (existing.spread_months || 1);
      const amount = body.amount !== undefined ? Math.abs(Number(body.amount)) : existing.amount;
      const notes = body.notes !== undefined ? String(body.notes) : existing.notes;
      const catObj = db.prepare('SELECT is_income, is_transfer FROM categories WHERE id = ?').get(categoryId);
      const txType = catObj && catObj.is_income ? 'income' : (catObj && catObj.is_transfer ? 'transfer' : 'expense');
      db.prepare(`
        UPDATE transactions
        SET category_id = ?, merchant = ?, member = ?, is_recurring = ?, is_one_time = ?, spread_months = ?, amount = ?, type = ?, notes = ?
        WHERE id = ?
      `).run(categoryId, merchant, member, isRecurring, isOneTime, spreadMonths, amount, txType, notes, id);
      let ruleResult = null;
      if (body.learn_rule !== false && (categoryId !== existing.category_id || isOneTime !== (existing.is_one_time ? 1 : 0))) {
        ruleResult = CategorizationEngine.learnMerchantRule(existing.raw_description, merchant, categoryId, isRecurring, isOneTime);
      }
      return sendJson(res, 200, { message: 'Transaction updated', learnedRule: ruleResult });
    }

    if (txUpdateMatch && req.method === 'DELETE') {
      const id = Number(txUpdateMatch[1]);
      db.prepare("UPDATE receipts SET transaction_id = NULL, status = 'pending' WHERE transaction_id = ?").run(id);
      db.prepare('DELETE FROM transactions WHERE id = ?').run(id);
      return sendJson(res, 200, { message: 'Transaction deleted' });
    }

    if (pathname === '/api/statements/preview' && req.method === 'POST') {
      const body = await readBody(req);
      const content = String(body.content || '');
      const pdfBase64 = body.pdf_base64 ? String(body.pdf_base64) : null;
      const filename = String(body.filename || 'statement.csv');
      const useAi = Boolean(body.use_ai);
      let extractedText = content;
      if (pdfBase64) {
        const cleanB64 = pdfBase64.replace(/^data:application\/pdf;base64,/, '');
        const extracted = CategorizationEngine.extractTextFromPdfBuffer(Buffer.from(cleanB64, 'base64'));
        if (extracted && extracted.trim().length > 20) extractedText = extracted;
      }
      let parsedRows = CategorizationEngine.parseStatementContent(extractedText, filename, pdfBase64);
      const apiKeyRow = db.prepare("SELECT value FROM settings WHERE key = 'gemini_api_key'").get();
      const apiKey = (apiKeyRow && apiKeyRow.value) || process.env.GEMINI_API_KEY || '';
      if (useAi && apiKey.trim().length > 10 && (extractedText.trim().length > 10 || pdfBase64)) {
        try {
          const aiRows = await parseStatementWithGemini(apiKey.trim(), extractedText);
          if (aiRows.length > 0) parsedRows = aiRows;
        } catch (err) {
          console.warn('Gemini statement parser fallback:', err.message);
        }
      }
      const detectedAccount = CategorizationEngine.detectStatementAccount(extractedText, filename);
      const checkHash = db.prepare('SELECT id FROM transactions WHERE tx_hash = ?');
      const occMap = new Map();
      const previewRows = parsedRows.map(row => {
        const baseKey = `${String(row.tx_date).trim()}|${String(row.raw_description).trim().toLowerCase()}|${Number(row.amount).toFixed(2)}`;
        const occIdx = occMap.get(baseKey) || 0;
        occMap.set(baseKey, occIdx + 1);
        const hash = computeTxHash(row.tx_date, row.raw_description, row.amount, occIdx);
        const dup = checkHash.get(hash);
        return { ...row, source_filename: filename, detected_account: detectedAccount, tx_hash: hash, is_duplicate: Boolean(dup) };
      });
      return sendJson(res, 200, {
        filename,
        detected_account: detectedAccount,
        extracted_text: extractedText,
        total_parsed: previewRows.length,
        new_count: previewRows.filter(r => !r.is_duplicate).length,
        duplicate_count: previewRows.filter(r => r.is_duplicate).length,
        rows: previewRows
      });
    }

    if (pathname === '/api/statements/import' && req.method === 'POST') {
      const body = await readBody(req);
      const rows = Array.isArray(body.rows) ? body.rows : [];
      const defaultFilename = String(body.filename || 'Uploaded Statement');
      const rawAccountName = String(body.account_name || 'auto');
      const member = String(body.member || 'Joint');
      let totalImported = 0;
      let totalDuplicates = 0;
      let lastStatementId = null;
      const byFile = new Map();
      for (const r of rows) {
        const fn = String(r.source_filename || defaultFilename);
        if (!byFile.has(fn)) byFile.set(fn, []);
        byFile.get(fn).push(r);
      }
      if (byFile.size === 0) byFile.set(defaultFilename, []);

      const insertStmt = db.prepare(`
        INSERT INTO statements (filename, account_name, member, file_type, total_parsed, imported_count, duplicate_count)
        VALUES (?, ?, ?, 'csv_or_pdf', ?, 0, 0)
      `);
      const insertTx = db.prepare(`
        INSERT OR IGNORE INTO transactions
        (tx_date, merchant, raw_description, amount, type, category_id, member, account_name, is_recurring, is_one_time, spread_months, source, statement_id, tx_hash, is_demo)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'statement_upload', ?, ?, 0)
      `);
      const getCatMeta = db.prepare('SELECT slug, is_income, is_transfer FROM categories WHERE id = ?');
      const fallbackCat = db.prepare("SELECT id FROM categories WHERE slug = 'household'").get() || db.prepare('SELECT id FROM categories LIMIT 1').get();
      db.exec('BEGIN IMMEDIATE');
      try {
        for (const [fn, fileRows] of byFile.entries()) {
          const acctForFile = (rawAccountName === 'auto' || !rawAccountName)
            ? (fileRows[0]?.detected_account || CategorizationEngine.detectStatementAccount('', fn))
            : rawAccountName;
          const stmtInfo = insertStmt.run(fn, acctForFile, member, fileRows.length);
          const statementId = stmtInfo.lastInsertRowid;
          lastStatementId = statementId;
          let fileImported = 0;
          let fileDups = 0;
          const occMap = new Map();
          for (const r of fileRows) {
            if (r.skip) { fileDups++; totalDuplicates++; continue; }
            const amt = Math.abs(Number(r.amount));
            if (!Number.isFinite(amt) || amt <= 0) continue;
            const rawCatId = Number(r.category_id);
            const catMeta = getCatMeta.get(rawCatId);
            const catId = catMeta ? rawCatId : Number(fallbackCat?.id || 1);
            const resolvedType = catMeta?.is_income ? 'income' : (catMeta?.is_transfer ? 'transfer' : (r.type || 'expense'));
            const spreadMonths = r.spread_months ? Math.max(1, Number(r.spread_months)) : ((catMeta?.slug === 'insurance' && amt >= 600) ? 6 : 1);
            const baseKey = `${String(r.tx_date).trim()}|${String(r.raw_description || r.merchant).trim().toLowerCase()}|${amt.toFixed(2)}`;
            const occIdx = occMap.get(baseKey) || 0;
            occMap.set(baseKey, occIdx + 1);
            const hash = r.tx_hash || computeTxHash(r.tx_date, r.raw_description || r.merchant, amt, occIdx);
            const resIns = insertTx.run(
              r.tx_date, r.merchant, r.raw_description || r.merchant, amt, resolvedType, catId,
              r.member || member, acctForFile, r.is_recurring ? 1 : 0, r.is_one_time ? 1 : 0, spreadMonths, statementId, hash
            );
            if (resIns.changes > 0) { fileImported++; totalImported++; }
            else { fileDups++; totalDuplicates++; }
          }
          db.prepare('UPDATE statements SET imported_count = ?, duplicate_count = ? WHERE id = ?').run(fileImported, fileDups, statementId);
          db.prepare(`
            DELETE FROM statements
            WHERE id != ? AND filename = ?
              AND (SELECT COUNT(*) FROM transactions t WHERE t.statement_id = statements.id) = 0
          `).run(statementId, fn);
        }
        db.exec('COMMIT');
      } catch (err) {
        try { db.exec('ROLLBACK'); } catch {}
        throw err;
      }
      const autoLinkedReceipts = CategorizationEngine.reconcilePendingReceipts();
      const statements = db.prepare(`
        SELECT s.*, (SELECT COUNT(*) FROM transactions t WHERE t.statement_id = s.id) as active_tx_count
        FROM statements s
        ORDER BY s.id DESC LIMIT 40
      `).all();
      return sendJson(res, 200, {
        statement_id: lastStatementId,
        files_imported: byFile.size,
        imported_count: totalImported,
        duplicate_count: totalDuplicates,
        auto_linked_receipts: autoLinkedReceipts,
        statements
      });
    }

    if (pathname === '/api/statements' && req.method === 'GET') {
      const statements = db.prepare(`
        SELECT s.*, (SELECT COUNT(*) FROM transactions t WHERE t.statement_id = s.id) as active_tx_count
        FROM statements s
        ORDER BY s.id DESC LIMIT 40
      `).all();
      return sendJson(res, 200, { statements });
    }

    const stmtDeleteMatch = pathname.match(/^\/api\/statements\/(\d+)$/);
    if (stmtDeleteMatch && req.method === 'DELETE') {
      const stmtId = Number(stmtDeleteMatch[1]);
      db.prepare("UPDATE receipts SET transaction_id = NULL, status = 'pending' WHERE transaction_id IN (SELECT id FROM transactions WHERE statement_id = ?)").run(stmtId);
      const deletedTxs = db.prepare('DELETE FROM transactions WHERE statement_id = ?').run(stmtId).changes;
      db.prepare('DELETE FROM statements WHERE id = ?').run(stmtId);
      const statements = db.prepare(`
        SELECT s.*, (SELECT COUNT(*) FROM transactions t WHERE t.statement_id = s.id) as active_tx_count
        FROM statements s
        ORDER BY s.id DESC LIMIT 40
      `).all();
      return sendJson(res, 200, { message: `Deleted statement and ${deletedTxs} linked transactions.`, deleted_transactions: deletedTxs, statements });
    }

    if (pathname === '/api/statements/cleanup' && req.method === 'POST') {
      const removed = db.prepare(`DELETE FROM statements WHERE (SELECT COUNT(*) FROM transactions t WHERE t.statement_id = statements.id) = 0`).run().changes;
      const statements = db.prepare(`
        SELECT s.*, (SELECT COUNT(*) FROM transactions t WHERE t.statement_id = s.id) as active_tx_count
        FROM statements s
        ORDER BY s.id DESC LIMIT 40
      `).all();
      return sendJson(res, 200, { message: `Cleaned up ${removed} duplicate/empty statement log(s).`, removed_count: removed, statements });
    }

    if (pathname === '/api/statements/sample-csv' && req.method === 'GET') {
      const sampleCsv = [
        'Transaction Date,Description,Amount,Type',
        '2026-10-01,"ACME TECH PAYROLL DIRECT DEP",2650.00,Credit',
        '2026-10-02,"HOMELEND MORTGAGE MONTHLY PMT",-2150.00,Debit',
        '2026-10-03,"SUNNY DAYS CHILDCARE TUITION",-2100.00,Debit',
        '2026-10-06,"COSTCO WHSE #0412",-268.40,Debit',
        '2026-10-08,"KROGER #102 GROCERY",-154.25,Debit',
        '2026-10-10,"AMZN MKTP US*SAMPLE1",-82.19,Debit',
        '2026-10-12,"STATE FARM INS AUTO & HOME",-345.00,Debit',
        '2026-10-15,"CHIPOTLE ONLINE",-41.60,Debit'
      ].join('\n');
      return sendJson(res, 200, { filename: 'sample-checking-statement.csv', content: sampleCsv });
    }

    if (pathname === '/api/categories' && req.method === 'GET') {
      const categories = db.prepare('SELECT * FROM categories ORDER BY is_income ASC, is_fixed DESC, monthly_budget DESC').all();
      const rules = CategorizationEngine.getAllRules();
      return sendJson(res, 200, { categories, rules });
    }

    const catUpdateMatch = pathname.match(/^\/api\/categories\/(\d+)$/);
    if (catUpdateMatch && req.method === 'PUT') {
      const id = Number(catUpdateMatch[1]);
      const body = await readBody(req);
      const budget = Math.max(0, Number(body.monthly_budget || 0));
      db.prepare('UPDATE categories SET monthly_budget = ? WHERE id = ?').run(budget, id);
      return sendJson(res, 200, { message: 'Budget updated' });
    }

    if (pathname === '/api/budgets/ai-suggest' && req.method === 'POST') {
      const body = await readBody(req);
      const mode = String(body.mode || 'smart_trim');
      const sixMoIns = Math.max(0, Number(body.six_month_insurance_amount || 0));
      const plan = ForecastAndRecommendationEngine.calculateSmartBudgets(mode, sixMoIns);
      if (body.apply) {
        const upd = db.prepare('UPDATE categories SET monthly_budget = ? WHERE id = ?');
        for (const s of plan.suggestions) upd.run(s.recommended_budget, s.category_id);
      }
      return sendJson(res, 200, plan);
    }

    if (pathname === '/api/budgets/apply-batch' && req.method === 'POST') {
      const body = await readBody(req);
      const budgets = Array.isArray(body.budgets) ? body.budgets : [];
      const upd = db.prepare('UPDATE categories SET monthly_budget = ? WHERE id = ?');
      for (const b of budgets) upd.run(Math.max(0, Number(b.monthly_budget || 0)), Number(b.category_id));
      return sendJson(res, 200, { message: `Updated ${budgets.length} category budgets!` });
    }

    if (pathname === '/api/receipts' && req.method === 'GET') {
      const receipts = db.prepare(`
        SELECT r.*, t.tx_date as matched_tx_date, t.merchant as matched_tx_merchant, t.amount as matched_tx_amount, t.account_name as matched_account
        FROM receipts r
        LEFT JOIN transactions t ON t.id = r.transaction_id
        ORDER BY r.id DESC LIMIT 50
      `).all();
      const getItems = db.prepare('SELECT * FROM receipt_items WHERE receipt_id = ? ORDER BY id ASC');
      for (const r of receipts) r.items = getItems.all(r.id);
      return sendJson(res, 200, { receipts });
    }

    if (pathname === '/api/receipts/sample' && req.method === 'GET') {
      let targetTx = db.prepare("SELECT * FROM transactions WHERE UPPER(merchant) LIKE '%COSTCO%' ORDER BY tx_date DESC LIMIT 1").get();
      if (!targetTx) {
        const costcoCat = db.prepare("SELECT id FROM categories WHERE slug = 'costco'").get();
        const txDate = '2026-10-18';
        const raw = 'COSTCO WHSE #0412 ANYTOWN US';
        const amt = 248.62;
        const hash = computeTxHash(txDate, raw, amt);
        db.prepare(`
          INSERT OR IGNORE INTO transactions
          (tx_date, merchant, raw_description, amount, type, category_id, member, account_name, is_recurring, spread_months, source, tx_hash, is_demo)
          VALUES (?, 'Costco Wholesale', ?, ?, 'expense', ?, 'Joint', 'Household Credit Card', 0, 1, 'statement_upload', ?, 1)
        `).run(txDate, raw, amt, costcoCat.id, hash);
        targetTx = db.prepare("SELECT * FROM transactions WHERE tx_hash = ?").get(hash) ||
          db.prepare("SELECT * FROM transactions WHERE UPPER(merchant) LIKE '%COSTCO%' ORDER BY tx_date DESC LIMIT 1").get();
      }
      const total = targetTx ? Number(targetTx.amount) : 248.62;
      const dt = targetTx ? targetTx.tx_date : '2026-10-18';
      const tax = 8.72;
      const coreSum = 37.99 + 21.99 + 16.49 + 24.99 + 14.89 + 32.99 + 19.99 + 28.99;
      const remainderItem = Math.max(8.99, Number((total - tax - coreSum).toFixed(2)));
      const sampleText = [
        'COSTCO WHOLESALE #0412 ANYTOWN US',
        `Date: ${dt}`,
        '1048219 HUGGIES PLUS DIAPERS SZ 4 37.99 E',
        '1184920 KIRKLAND PAPER TOWELS 12PK 21.99',
        '1294011 ORGANIC STRAWBERRIES & BERRIES 16.49 E',
        '1492018 ROTISSERIE CHICKEN & SALAD KIT 24.99 E',
        '1582910 KIRKLAND ORGANIC EGGS 24CT 14.89 E',
        '1792044 USDA CHOICE SIRLOIN STEAKS 32.99 E',
        '1883012 TIDE PODS LAUNDRY DETERGENT 19.99',
        '1992015 DARK CHOCOLATE ALMOND CLUSTERS 28.99',
        `2049182 SEASONAL FLEECE THROW BLANKET ${remainderItem.toFixed(2)}`,
        `TAX ${tax.toFixed(2)}`,
        `TOTAL ${total.toFixed(2)}`
      ].join('\n');
      return sendJson(res, 200, { filename: `Costco_Receipt_${dt}.txt`, content: sampleText, matched_tx_hint: targetTx });
    }

    if (pathname === '/api/receipts/preview' && req.method === 'POST') {
      const body = await readBody(req);
      const filename = String(body.filename || 'receipt.txt');
      const content = String(body.content || '');
      const pdfBase64 = body.pdf_base64 ? String(body.pdf_base64) : null;
      const imageBase64 = body.image_base64 ? String(body.image_base64) : null;
      let parsed = CategorizationEngine.parseReceiptContent(content, filename, pdfBase64);
      const apiKeyRow = db.prepare("SELECT value FROM settings WHERE key = 'gemini_api_key'").get();
      const apiKey = ((apiKeyRow && apiKeyRow.value) || process.env.GEMINI_API_KEY || '').trim();
      if (Boolean(body.use_ai) && (imageBase64 || parsed.items.length === 0) && apiKey.length > 10) {
        try {
          const aiReceipt = await parseReceiptWithGemini(apiKey, content, imageBase64);
          if (aiReceipt && aiReceipt.items && aiReceipt.items.length > 0) parsed = aiReceipt;
        } catch (err) {
          console.warn('Gemini receipt parser fallback:', err.message);
        }
      }
      const matchedTx = CategorizationEngine.findMatchingTransactionForReceipt(parsed.receipt_date, parsed.total_amount, parsed.merchant);
      return sendJson(res, 200, { filename, ...parsed, matched_transaction: matchedTx || null });
    }

    if (pathname === '/api/receipts/import' && req.method === 'POST') {
      const body = await readBody(req);
      const merchant = String(body.merchant || 'Store Receipt').trim();
      const receiptDate = CategorizationEngine.normalizeDate(body.receipt_date) || new Date().toISOString().slice(0, 10);
      const totalAmount = Math.abs(Number(body.total_amount || 0));
      const taxAmount = Math.max(0, Number(body.tax_amount || 0));
      const filename = String(body.filename || 'receipt.txt');
      const items = Array.isArray(body.items) ? body.items : [];
      let txId = body.transaction_id ? Number(body.transaction_id) : null;
      if (!txId) {
        const match = CategorizationEngine.findMatchingTransactionForReceipt(receiptDate, totalAmount, merchant);
        if (match) txId = match.id;
      }
      if (!txId && body.create_transaction_if_unmatched && totalAmount > 0) {
        const autoCat = CategorizationEngine.categorizeDescription(merchant, totalAmount);
        const hash = computeTxHash(receiptDate, `RECEIPT_${merchant}_${Date.now()}`, totalAmount);
        const txInfo = db.prepare(`
          INSERT INTO transactions
          (tx_date, merchant, raw_description, amount, type, category_id, member, account_name, is_recurring, spread_months, source, tx_hash, is_demo)
          VALUES (?, ?, ?, ?, 'expense', ?, 'Joint', 'Household Credit Card', 0, 1, 'receipt_upload', ?, 0)
        `).run(receiptDate, autoCat.merchant, `${merchant} (Itemized Receipt)`, totalAmount, autoCat.category_id, hash);
        txId = Number(txInfo.lastInsertRowid);
      }
      if (txId) db.prepare('DELETE FROM receipts WHERE transaction_id = ?').run(txId);
      const status = txId ? 'matched' : 'pending';
      const slug = ReceiptSyncEngine.detectVendorSlug(merchant);
      const recInfo = db.prepare(`
        INSERT INTO receipts (transaction_id, merchant, receipt_date, total_amount, tax_amount, filename, status, vendor_slug)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(txId, merchant, receiptDate, totalAmount, taxAmount, filename, status, slug);
      const receiptId = recInfo.lastInsertRowid;
      const insItem = db.prepare(`
        INSERT INTO receipt_items (receipt_id, item_name, quantity, unit_price, total_price, sub_category, is_impulse)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      for (const it of items) {
        const cls = CategorizationEngine.classifyReceiptItem(it.item_name, slug);
        insItem.run(
          receiptId,
          String(it.item_name || 'Item').trim(),
          Number(it.quantity || 1),
          Number(it.unit_price || it.total_price || 0),
          Number(it.total_price || 0),
          it.sub_category || cls.sub_category,
          it.is_impulse !== undefined ? (it.is_impulse ? 1 : 0) : cls.is_impulse
        );
      }
      db.prepare(`
        INSERT INTO vendor_sync_logs (vendor_slug, vendor_name, last_pull_at, coverage_start, coverage_end, receipts_imported, items_imported, sync_method)
        VALUES (?, ?, datetime('now'), ?, ?, 1, ?, 'single_upload')
      `).run(slug, ReceiptSyncEngine.canonicalMerchantName(slug, merchant), receiptDate, receiptDate, items.length);
      return sendJson(res, 201, {
        receipt_id: receiptId,
        transaction_id: txId,
        status,
        items_count: items.length,
        sync_status: ReceiptSyncEngine.getVendorSyncStatus(db),
        message: txId
          ? `Merged ${items.length} itemized line items into your existing ${merchant} transaction (No duplicate spend created!)`
          : `Saved ${items.length} receipt items as Pending Match — will auto-link as soon as your credit card statement is uploaded!`
      });
    }

    if (pathname === '/api/receipts/sync-status' && req.method === 'GET') {
      return sendJson(res, 200, { ...ReceiptSyncEngine.getVendorSyncStatus(db), snippets: ReceiptSyncEngine.getExtractorSnippets() });
    }

    if (pathname === '/api/receipts/sample-batch' && req.method === 'GET') {
      return sendJson(res, 200, ReceiptSyncEngine.generateSampleMultiVendorBatch(db));
    }

    if (pathname === '/api/receipts/bulk-preview' && req.method === 'POST') {
      const body = await readBody(req);
      const files = Array.isArray(body.files) ? body.files : [body];
      const vendorHint = String(body.vendor_hint || '');
      const allReceipts = [];
      const apiKeyRow = db.prepare("SELECT value FROM settings WHERE key = 'gemini_api_key'").get();
      const apiKey = ((apiKeyRow && apiKeyRow.value) || process.env.GEMINI_API_KEY || '').trim();
      const useAiBulk = Boolean(body.use_ai);
      for (const f of files) {
        const fname = String(f.filename || 'receipt_batch.json');
        const content = String(f.content || '');
        const pdfBase64 = f.pdf_base64 ? String(f.pdf_base64) : null;
        const imageBase64 = f.image_base64 ? String(f.image_base64) : null;
        if (pdfBase64 || imageBase64) {
          let singleParsed = CategorizationEngine.parseReceiptContent(content, fname, pdfBase64);
          if (useAiBulk && (imageBase64 || singleParsed.items.length === 0) && apiKey.length > 10) {
            try {
              const aiRec = await parseReceiptWithGemini(apiKey, content, imageBase64);
              if (aiRec && aiRec.items && aiRec.items.length > 0) singleParsed = aiRec;
            } catch (err) {
              console.warn('Gemini receipt fallback:', err.message);
            }
          }
          const slug = ReceiptSyncEngine.detectVendorSlug(`${vendorHint} ${singleParsed.merchant} ${fname}`);
          allReceipts.push({
            vendor_slug: slug,
            merchant: vendorHint ? ReceiptSyncEngine.canonicalMerchantName(slug, singleParsed.merchant) : singleParsed.merchant,
            receipt_date: singleParsed.receipt_date,
            total_amount: singleParsed.total_amount,
            tax_amount: singleParsed.tax_amount,
            filename: fname,
            items: singleParsed.items
          });
        } else {
          allReceipts.push(...ReceiptSyncEngine.parseBulkReceiptsPayload(content, fname, vendorHint));
        }
      }
      return sendJson(res, 200, ReceiptSyncEngine.previewBulkReceipts(db, allReceipts));
    }

    if (pathname === '/api/receipts/bulk-import' && req.method === 'POST') {
      const body = await readBody(req);
      const receipts = Array.isArray(body.receipts) ? body.receipts : [];
      const result = ReceiptSyncEngine.importBulkReceipts(db, receipts, {
        create_transactions_if_unmatched: Boolean(body.create_transactions_if_unmatched),
        sync_method: body.sync_method || 'bulk_import'
      });
      return sendJson(res, 201, {
        ...result,
        message: `Imported ${result.imported_receipts} receipt(s) (${result.total_items} line items) — ${result.matched_receipts} auto-merged with your credit card charges!`
      });
    }

    const recDeleteMatch = pathname.match(/^\/api\/receipts\/(\d+)$/);
    if (recDeleteMatch && req.method === 'DELETE') {
      const id = Number(recDeleteMatch[1]);
      db.prepare('DELETE FROM receipt_items WHERE receipt_id = ?').run(id);
      db.prepare('DELETE FROM receipts WHERE id = ?').run(id);
      return sendJson(res, 200, { message: 'Itemized receipt removed (credit card transaction preserved).' });
    }

    if (pathname === '/api/budgets/sync-historicals' && req.method === 'POST') {
      const updated = ForecastAndRecommendationEngine.syncBudgetsToHistoricals();
      return sendJson(res, 200, {
        updated_count: updated.length,
        updated,
        message: `Auto-synced ${updated.length} category budgets to clean historical monthly run-rates (excluding 1-time expenditures)!`
      });
    }

    if (pathname === '/api/vendors' && req.method === 'GET') {
      const categories = db.prepare('SELECT * FROM categories ORDER BY is_income ASC, is_transfer ASC, is_fixed DESC, monthly_budget DESC').all();
      const vendors = CategorizationEngine.getVendorDirectory();
      const rules = CategorizationEngine.getAllRules();
      return sendJson(res, 200, { vendors, categories, rules });
    }

    if (pathname === '/api/vendors/assign' && req.method === 'POST') {
      const body = await readBody(req);
      const merchant = String(body.merchant || '').trim();
      const pattern = String(body.pattern || merchant).trim().toUpperCase();
      const categoryId = Number(body.category_id);
      const isRecurring = Boolean(body.is_recurring);
      const isOneTime = Boolean(body.is_one_time);
      if (!merchant || !categoryId) return sendJson(res, 400, { error: 'Merchant and category_id are required' });
      const rule = CategorizationEngine.learnMerchantRule(pattern, merchant, categoryId, isRecurring, isOneTime);
      const catObj = db.prepare('SELECT is_income, is_transfer FROM categories WHERE id = ?').get(categoryId);
      const txType = catObj && catObj.is_income ? 'income' : (catObj && catObj.is_transfer ? 'transfer' : 'expense');
      const updatedExact = db.prepare(`
        UPDATE transactions
        SET category_id = ?, type = ?, is_recurring = ?, is_one_time = ?
        WHERE UPPER(merchant) = UPPER(?)
      `).run(categoryId, txType, isRecurring ? 1 : 0, isOneTime ? 1 : 0, merchant).changes;
      ForecastAndRecommendationEngine.syncBudgetsToHistoricals();
      return sendJson(res, 200, {
        rule,
        updated_transactions: (rule?.retroactively_updated || 0) + updatedExact,
        vendors: CategorizationEngine.getVendorDirectory(),
        message: `Updated ${merchant} → ${isOneTime ? '1x One-Time' : (isRecurring ? 'Fixed/Recurring' : 'Regular Monthly')} and re-synced historical budgets!`
      });
    }

    if (pathname === '/api/vendors/consolidate-groceries' && req.method === 'POST') {
      const body = await readBody(req);
      const includeCostco = body.include_costco !== false;
      const grocCat = db.prepare("SELECT id FROM categories WHERE slug = 'kroger'").get();
      if (!grocCat) return sendJson(res, 400, { error: 'Groceries category not found' });
      const groceryVendors = [
        { pattern: 'ALDI', name: 'ALDI' },
        { pattern: 'KROGER', name: 'Kroger' },
        { pattern: 'TRADER JOE', name: "Trader Joe's" },
        { pattern: 'WHOLEFDS', name: 'Whole Foods Market' },
        { pattern: 'WHOLE FOODS', name: 'Whole Foods Market' },
        { pattern: 'MEIJER', name: 'Meijer' }
      ];
      if (includeCostco) {
        groceryVendors.push({ pattern: 'COSTCO WHSE', name: 'Costco Wholesale' });
        groceryVendors.push({ pattern: 'COSTCO', name: 'Costco Wholesale' });
      }
      let totalUpdated = 0;
      for (const gv of groceryVendors) {
        const r = CategorizationEngine.learnMerchantRule(gv.pattern, gv.name, grocCat.id, false, false);
        totalUpdated += r?.retroactively_updated || 0;
      }
      if (includeCostco) {
        db.prepare("UPDATE transactions SET category_id = ?, is_one_time = 0 WHERE UPPER(merchant) LIKE '%COSTCO%' AND UPPER(merchant) NOT LIKE '%GAS%'").run(grocCat.id);
      }
      const synced = ForecastAndRecommendationEngine.syncBudgetsToHistoricals();
      return sendJson(res, 200, {
        updated_transactions: totalUpdated,
        synced_budgets: synced,
        vendors: CategorizationEngine.getVendorDirectory(),
        message: `Consolidated all grocery vendors (${includeCostco ? "ALDI, Kroger, Costco, Trader Joe's, Whole Foods" : "ALDI, Kroger, Trader Joe's, Whole Foods"}) into Groceries & Supermarkets and synced budgets!`
      });
    }

    if (pathname === '/api/hygiene/cleanup' && req.method === 'POST') {
      const insCat = db.prepare("SELECT * FROM categories WHERE slug = 'insurance'").get();
      const xferCat = db.prepare("SELECT * FROM categories WHERE slug = 'savings_transfer'").get();
      let insuranceFixed = 0;
      let transfersFixed = 0;
      if (insCat) {
        const insPatterns = [
          { pattern: 'AMERICAN FAMILY', name: 'American Family Insurance' },
          { pattern: 'AMFAM', name: 'American Family Insurance' },
          { pattern: 'GEICO', name: 'GEICO Auto/Home Insurance' },
          { pattern: 'PROGRESSIVE', name: 'Progressive Insurance' },
          { pattern: 'STATE FARM', name: 'State Farm Insurance' }
        ];
        for (const ip of insPatterns) {
          const r = CategorizationEngine.learnMerchantRule(ip.pattern, ip.name, insCat.id, true, false);
          insuranceFixed += r?.retroactively_updated || 0;
        }
        db.prepare("UPDATE transactions SET spread_months = 6, is_recurring = 1, is_one_time = 0 WHERE category_id = ? AND amount >= 600 AND (spread_months IS NULL OR spread_months = 1)").run(insCat.id);
      }
      if (xferCat) {
        const xferPatterns = [
          { pattern: 'WEBXFR P2P', name: 'Internal P2P / Bank Transfer' },
          { pattern: 'ITEM RETURNED STOP PAYMENT', name: 'Returned Item / Stop Payment' }
        ];
        for (const xp of xferPatterns) {
          const r = CategorizationEngine.learnMerchantRule(xp.pattern, xp.name, xferCat.id, false, false);
          transfersFixed += r?.retroactively_updated || 0;
        }
        db.prepare("UPDATE transactions SET type = 'transfer', is_one_time = 0 WHERE category_id = ?").run(xferCat.id);
      }
      return sendJson(res, 200, {
        insurance_fixed: insuranceFixed,
        transfers_fixed: transfersFixed,
        total_updated: insuranceFixed + transfersFixed,
        vendors: CategorizationEngine.getVendorDirectory(),
        message: `Hygiene cleanup complete: ${insuranceFixed} insurance charge(s) moved to Insurance (6-mo spread for bills >= $600) and ${transfersFixed} P2P/reversal item(s) excluded as transfers.`
      });
    }

    if (pathname === '/api/rules' && req.method === 'POST') {
      const body = await readBody(req);
      const result = CategorizationEngine.learnMerchantRule(
        body.pattern,
        body.normalized_merchant || body.pattern,
        Number(body.category_id),
        Boolean(body.is_recurring),
        Boolean(body.is_one_time)
      );
      return sendJson(res, 201, { rule: result, rules: CategorizationEngine.getAllRules() });
    }

    const ruleDeleteMatch = pathname.match(/^\/api\/rules\/(\d+)$/);
    if (ruleDeleteMatch && req.method === 'DELETE') {
      db.prepare('DELETE FROM merchant_rules WHERE id = ?').run(Number(ruleDeleteMatch[1]));
      return sendJson(res, 200, { rules: CategorizationEngine.getAllRules() });
    }

    if (pathname === '/api/recommendations' && req.method === 'GET') {
      return sendJson(res, 200, await ForecastAndRecommendationEngine.generateRecommendations(false));
    }

    if (pathname === '/api/recommendations/refresh' && req.method === 'POST') {
      return sendJson(res, 200, await ForecastAndRecommendationEngine.generateRecommendations(true));
    }

    const recFeedbackMatch = pathname.match(/^\/api\/recommendations\/(\d+)\/feedback$/);
    if (recFeedbackMatch && req.method === 'POST') {
      const id = Number(recFeedbackMatch[1]);
      const body = await readBody(req);
      const feedbackResult = ForecastAndRecommendationEngine.recordFeedback(id, body.action, body.reason, body.notes);
      const updatedData = ForecastAndRecommendationEngine.getAllRecommendations();
      return sendJson(res, 200, { ...feedbackResult, ...updatedData });
    }

    const prefDeleteMatch = pathname.match(/^\/api\/preferences\/(\d+)$/);
    if (prefDeleteMatch && req.method === 'DELETE') {
      db.prepare('DELETE FROM preference_memory WHERE id = ?').run(Number(prefDeleteMatch[1]));
      return sendJson(res, 200, ForecastAndRecommendationEngine.getAllRecommendations());
    }

    if (pathname === '/api/settings' && req.method === 'PUT') {
      const body = await readBody(req);
      const upsert = db.prepare(`
        INSERT INTO settings (key, value) VALUES (?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
      `);
      const allowedKeys = [
        'household_name',
        'partner_1_name',
        'partner_2_name',
        'monthly_take_home_income',
        'savings_goal_monthly',
        'partner1_401k_annual',
        'partner1_aftertax_401k_biweekly',
        'partner1_employer_match_biweekly',
        'partner1_base_salary_annual',
        'partner1_biweekly_gross',
        'partner1_biweekly_net',
        'partner1_stipend_monthly',
        'partner1_benefits_biweekly',
        'partner1_taxes_biweekly',
        'partner1_rsu_gross_monthly',
        'partner1_rsu_net_monthly',
        'rsu_sell_pct_transition',
        'pause_aftertax_401k_transition',
        'adjust_w4_mfj_transition',
        'daycare_monthly_rate_year1',
        'daycare_monthly_rate_year2',
        'auto_sync_historical_budgets',
        'partner2_401k_pct',
        'defer_student_loans_transition',
        'partner2_transition_mode',
        'pause_optional_services',
        'daycare_kids_count',
        'equity_stress_pct',
        'checking_floor_target',
        'hysa_cap_target',
        'steady_state_start_month',
        'gemini_api_key',
        'gemini_model',
        'google_client_id'
      ];
      for (const k of allowedKeys) {
        if (body[k] !== undefined && !String(body[k]).startsWith('••••')) {
          upsert.run(k, String(body[k]).trim());
        }
      }
      return sendJson(res, 200, { message: 'Settings saved' });
    }

    if (pathname === '/api/tax-returns' && req.method === 'GET') {
      return sendJson(res, 200, TaxReturnEngine.getAll(db));
    }
    if (pathname === '/api/tax-returns' && req.method === 'POST') {
      const body = await readBody(req);
      const result = TaxReturnEngine.upsert(db, body);
      return sendJson(res, 200, { ...result, message: `Saved ${body.tax_year} tax return.` });
    }
    if (pathname === '/api/tax-returns/bulk' && req.method === 'POST') {
      const body = await readBody(req);
      const result = TaxReturnEngine.bulkUpsert(db, body.rows || []);
      return sendJson(res, 200, { ...result, message: `Imported ${result.saved_count} tax year(s).` });
    }
    if (pathname === '/api/tax-returns/parse-pdf' && req.method === 'POST') {
      const body = await readBody(req);
      let extractedText = String(body.text || '');
      if (body.pdf_base64) {
        const cleanB64 = String(body.pdf_base64).replace(/^data:application\/pdf;base64,/, '');
        const pdfText = CategorizationEngine.extractTextFromPdfBuffer(Buffer.from(cleanB64, 'base64'));
        if (pdfText && pdfText.trim().length > 10) extractedText = pdfText;
      }
      return sendJson(res, 200, TaxReturnEngine.parseTaxText(extractedText, body.filename || ''));
    }
    if (pathname === '/api/tax-returns/parse-batch' && req.method === 'POST') {
      const body = await readBody(req);
      const files = Array.isArray(body.files) ? body.files : [];
      const parsedDocs = files.map(f => {
        let extractedText = String(f.text || '');
        if (f.pdf_base64 && extractedText.trim().length < 25) {
          const cleanB64 = String(f.pdf_base64).replace(/^data:application\/pdf;base64,/, '');
          const pdfText = CategorizationEngine.extractTextFromPdfBuffer(Buffer.from(cleanB64, 'base64'));
          if (pdfText && pdfText.trim().length > 10) extractedText = pdfText;
        }
        const parsed = TaxReturnEngine.parseTaxText(extractedText, f.filename || '');
        return { filename: f.filename || 'Document', ...parsed };
      });
      return sendJson(res, 200, { rows: TaxReturnEngine.mergeParsedDocuments(parsedDocs), parsed_docs: parsedDocs });
    }
    const taxDelMatch = pathname.match(/^\/api\/tax-returns\/(\d+)$/);
    if (taxDelMatch && req.method === 'DELETE') {
      const result = TaxReturnEngine.remove(db, Number(taxDelMatch[1]));
      return sendJson(res, 200, { ...result, message: 'Tax return deleted.' });
    }

    if (pathname === '/api/backup/export' && req.method === 'GET') {
      const categories = db.prepare('SELECT * FROM categories ORDER BY id ASC').all();
      const rules = db.prepare('SELECT * FROM merchant_rules ORDER BY id ASC').all();
      const accounts = db.prepare('SELECT * FROM financial_accounts ORDER BY display_order ASC, id ASC').all();
      const statements = db.prepare('SELECT * FROM statements ORDER BY id ASC').all();
      const transactions = db.prepare('SELECT * FROM transactions ORDER BY tx_date DESC, id DESC').all();
      const rawReceipts = db.prepare('SELECT * FROM receipts ORDER BY id ASC').all();
      const getItems = db.prepare('SELECT * FROM receipt_items WHERE receipt_id = ? ORDER BY id ASC');
      const receipts = rawReceipts.map(r => ({ ...r, items: getItems.all(r.id) }));
      const recommendations = db.prepare('SELECT * FROM recommendations ORDER BY id ASC').all();
      const preferences = db.prepare('SELECT * FROM preference_memory ORDER BY id ASC').all();
      const sync_logs = db.prepare('SELECT * FROM vendor_sync_logs ORDER BY id ASC').all();
      const tax_returns = TaxReturnEngine.getAll(db).returns || [];
      const settings = {};
      for (const r of db.prepare('SELECT key, value FROM settings').all()) {
        if (r.key === 'session_secret' || r.key === 'session_token_version') continue;
        settings[r.key] = r.key === 'gemini_api_key' ? '' : r.value;
      }
      return sendJson(res, 200, {
        exported_at: new Date().toISOString(),
        categories, rules, settings, accounts, statements, transactions, receipts, recommendations, preferences, sync_logs, tax_returns
      });
    }

    if (pathname === '/api/backup/import' && req.method === 'POST') {
      const body = await readBody(req, 25 * 1024 * 1024);
      db.exec('BEGIN IMMEDIATE');
      try {
        if (body.settings && typeof body.settings === 'object') {
          const upSet = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
          for (const [k, v] of Object.entries(body.settings)) {
            if (['session_secret', 'session_token_version', 'values', 'updated_at'].includes(k)) continue;
            if (k === 'gemini_api_key' && (!v || String(v).startsWith('••••'))) continue;
            upSet.run(String(k), String(v ?? ''));
          }
        }
        if (Array.isArray(body.categories) && body.categories.length > 0) {
          const upCat = db.prepare('INSERT INTO categories (id, name, slug, icon, color, monthly_budget, is_fixed, is_income, is_transfer, flexibility_score) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(slug) DO UPDATE SET name = excluded.name, monthly_budget = excluded.monthly_budget, is_fixed = excluded.is_fixed, is_income = excluded.is_income, is_transfer = excluded.is_transfer, flexibility_score = excluded.flexibility_score');
          for (const c of body.categories) {
            if (!c.slug || !c.name) continue;
            upCat.run(c.id || null, String(c.name), String(c.slug), String(c.icon || '📁'), String(c.color || '#64748b'), Math.max(0, Number(c.monthly_budget || 0)), c.is_fixed ? 1 : 0, c.is_income ? 1 : 0, c.is_transfer ? 1 : 0, Number(c.flexibility_score ?? 0.5));
          }
        }
        if (Array.isArray(body.accounts) && body.accounts.length > 0) {
          const upAcc = db.prepare('UPDATE financial_accounts SET baseline_balance = ?, baseline_date = ? WHERE slug = ?');
          for (const a of body.accounts) {
            if (!a.slug) continue;
            const bal = Number(a.baseline_balance ?? a.current_balance ?? 0);
            if (Number.isFinite(bal) && bal >= 0) upAcc.run(bal, String(a.baseline_date || new Date().toISOString().slice(0, 10)), String(a.slug));
          }
        }
        if (Array.isArray(body.rules)) {
          const upRule = db.prepare('INSERT INTO merchant_rules (pattern, normalized_merchant, category_id, is_recurring, is_one_time, confidence, learned_from_user) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(pattern) DO UPDATE SET normalized_merchant = excluded.normalized_merchant, category_id = excluded.category_id, is_recurring = excluded.is_recurring, is_one_time = excluded.is_one_time, learned_from_user = excluded.learned_from_user');
          for (const r of body.rules) {
            if (!r.pattern || !r.category_id) continue;
            upRule.run(String(r.pattern), String(r.normalized_merchant || r.pattern), Number(r.category_id), r.is_recurring ? 1 : 0, r.is_one_time ? 1 : 0, Number(r.confidence || 1), r.learned_from_user ? 1 : 0);
          }
        }
        if (Array.isArray(body.transactions)) {
          const insTx = db.prepare('INSERT OR REPLACE INTO transactions (tx_date, merchant, raw_description, amount, type, category_id, member, account_name, is_recurring, is_one_time, spread_months, source, tx_hash, notes, is_demo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
          for (const t of body.transactions) {
            const amt = Math.abs(Number(t.amount || 0));
            if (!t.tx_date || !Number.isFinite(amt) || amt <= 0) continue;
            const hash = t.tx_hash || computeTxHash(t.tx_date, t.raw_description || t.merchant || 'tx', amt);
            insTx.run(String(t.tx_date), String(t.merchant || 'Merchant'), String(t.raw_description || t.merchant || ''), amt, String(t.type || 'expense'), Number(t.category_id || 1), String(t.member || 'Joint'), String(t.account_name || 'Primary Checking'), t.is_recurring ? 1 : 0, t.is_one_time ? 1 : 0, Math.max(1, Number(t.spread_months || 1)), String(t.source || 'backup_import'), hash, String(t.notes || ''), t.is_demo ? 1 : 0);
          }
        }
        if (Array.isArray(body.tax_returns) && body.tax_returns.length > 0) {
          TaxReturnEngine.ensureSchema(db);
          const stmtTax = TaxReturnEngine.upsertOneStmt(db);
          for (const tr of body.tax_returns) {
            const rec = TaxReturnEngine.sanitizeRecord(tr);
            stmtTax.run(rec.tax_year, rec.filing_status, rec.wages_total, rec.partner1_wages, rec.partner2_wages, rec.agi, rec.taxable_income, rec.federal_tax, rec.state_local_tax, rec.fica_tax, rec.retirement_401k_employee, rec.retirement_401k_roth, rec.hsa_contributions, rec.rsu_income, rec.federal_refund_or_owed, rec.notes);
          }
        }
        db.exec('COMMIT');
      } catch (err) {
        try { db.exec('ROLLBACK'); } catch {}
        throw err;
      }
      if (Array.isArray(body.receipts) && body.receipts.length > 0) {
        ReceiptSyncEngine.importBulkReceipts(db, body.receipts, { sync_method: 'backup_import' });
      }
      return sendJson(res, 200, { message: `Imported backup (${(body.transactions || []).length} transactions, ${(body.tax_returns || []).length} tax returns).` });
    }

    if (pathname === '/api/demo/clear' && req.method === 'POST') {
      db.prepare('DELETE FROM transactions WHERE is_demo = 1').run();
      db.prepare("DELETE FROM recommendations WHERE status = 'pending'").run();
      await ForecastAndRecommendationEngine.generateRecommendations(true);
      return sendJson(res, 200, { message: 'Demo transactions cleared. Showing your real statements!' });
    }

    if (pathname === '/api/demo/reset' && req.method === 'POST') {
      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare("UPDATE receipts SET transaction_id = NULL, status = 'pending'").run();
        db.prepare('DELETE FROM transactions').run();
        db.prepare('DELETE FROM statements').run();
        db.prepare('DELETE FROM recommendations').run();
        db.prepare('DELETE FROM preference_memory').run();
        db.exec('COMMIT');
      } catch (err) {
        try { db.exec('ROLLBACK'); } catch {}
        throw err;
      }
      initDb();
      await ForecastAndRecommendationEngine.generateRecommendations(true);
      return sendJson(res, 200, { message: 'Demo household data restored' });
    }

    return sendJson(res, 404, { error: 'Endpoint not found' });
  } catch (err) {
    console.error('API Error:', err);
    const status = err.statusCode || (err.message && /Tax year|Valid|required|already exists|not found|No tax/i.test(err.message) ? 400 : 500);
    const safeMsg = status < 500 ? (err.message || 'Bad request') : 'Internal server error';
    return sendJson(res, status, { error: safeMsg });
  }
}

async function parseStatementWithGemini(apiKey, rawContent) {
  const categories = db.prepare('SELECT id, name, slug FROM categories').all();
  const prompt = `Extract bank or credit card transactions from the following statement text.
Ignore payment thank-you / credit card payoff transfers.
Categorize each transaction into one of these categories:
${JSON.stringify(categories)}
Statement Content:
${rawContent.slice(0, 28000)}`;
  const response = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
    method: 'POST',
    signal: AbortSignal.timeout(25000),
    headers: { 'Content-Type': 'application/json', 'Api-Revision': '2026-05-20', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      model: 'gemini-3.8-flash',
      input: prompt,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              tx_date: { type: 'string' },
              merchant: { type: 'string' },
              raw_description: { type: 'string' },
              amount: { type: 'number' },
              type: { type: 'string' },
              category_id: { type: 'integer' },
              category_name: { type: 'string' },
              is_recurring: { type: 'integer' }
            },
            required: ['tx_date', 'merchant', 'raw_description', 'amount', 'type', 'category_id', 'category_name', 'is_recurring']
          }
        }
      }
    })
  });
  if (!response.ok) throw new Error(`Gemini Interactions API HTTP ${response.status}`);
  const data = await response.json();
  const modelStep = (data?.steps || []).filter(s => s.type === 'model_output').pop();
  const text = data?.output_text || modelStep?.content?.find(c => c.type === 'text')?.text;
  return JSON.parse(text || '[]');
}

async function parseReceiptWithGemini(apiKey, rawText, imageBase64 = null) {
  const prompt = `Extract the store merchant name, receipt date (YYYY-MM-DD), total_amount, tax_amount, and every line item (item_name, quantity, unit_price, total_price, sub_category, is_impulse) from this receipt.
${rawText ? `Receipt Text:\n${rawText.slice(0, 15000)}` : ''}`;
  const input = [];
  if (imageBase64) {
    const m = imageBase64.match(/^data:([^;]+);base64,(.+)$/);
    input.push({ type: 'image', mime_type: m ? m[1] : 'image/jpeg', data: m ? m[2] : imageBase64 });
  }
  input.push({ type: 'text', text: prompt });
  const response = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
    method: 'POST',
    signal: AbortSignal.timeout(25000),
    headers: { 'Content-Type': 'application/json', 'Api-Revision': '2026-05-20', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      model: 'gemini-3.8-flash',
      input,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            merchant: { type: 'string' },
            receipt_date: { type: 'string' },
            total_amount: { type: 'number' },
            tax_amount: { type: 'number' },
            items: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  item_name: { type: 'string' },
                  quantity: { type: 'number' },
                  unit_price: { type: 'number' },
                  total_price: { type: 'number' },
                  sub_category: { type: 'string' },
                  is_impulse: { type: 'integer' }
                },
                required: ['item_name', 'quantity', 'unit_price', 'total_price', 'sub_category', 'is_impulse']
              }
            }
          },
          required: ['merchant', 'receipt_date', 'total_amount', 'tax_amount', 'items']
        }
      }
    })
  });
  if (!response.ok) throw new Error(`Gemini Receipt API HTTP ${response.status}`);
  const data = await response.json();
  const modelStep = (data?.steps || []).filter(s => s.type === 'model_output').pop();
  const text = data?.output_text || modelStep?.content?.find(c => c.type === 'text')?.text;
  return JSON.parse(text || '{}');
}

const server = http.createServer(async (req, res) => {
  try {
    const parsedUrl = new URL(req.url || '/', 'http://localhost');
    const pathname = parsedUrl.pathname;
    if (pathname === '/healthz') return sendJson(res, 200, { ok: true, status: 'healthy' });
    if (pathname === '/robots.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS });
      return res.end('User-agent: *\nDisallow: /\n');
    }
    if (pathname.startsWith('/api/')) return await handleApi(req, res, pathname, parsedUrl.searchParams);

    const safePath = pathname === '/' ? '/index.html' : pathname;
    const resolvedPublic = path.resolve(PUBLIC_DIR);
    let filePath = path.resolve(resolvedPublic, '.' + safePath);
    if (filePath !== resolvedPublic && !filePath.startsWith(resolvedPublic + path.sep)) {
      res.writeHead(403, SECURITY_HEADERS);
      return res.end('Forbidden');
    }
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(PUBLIC_DIR, 'index.html');
    }
    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    fs.readFile(filePath, (err, content) => {
      if (err) { res.writeHead(500, SECURITY_HEADERS); return res.end('Server Error'); }
      res.writeHead(200, { 'Content-Type': contentType, ...SECURITY_HEADERS });
      res.end(content);
    });
  } catch (err) {
    console.error('Server request error:', err);
    if (!res.headersSent) { res.writeHead(400, SECURITY_HEADERS); res.end('Bad Request'); }
  }
});

if (require.main === module) {
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Hearth Family Finance server listening on http://localhost:${PORT}`);
  });
}

module.exports = { server };
