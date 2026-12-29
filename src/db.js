const { DatabaseSync } = require('node:sqlite');
const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}
const DB_PATH = path.join(DATA_DIR, 'hearth_finance.sqlite');
const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt_v3$${salt}$${derived}`;
}

function hashPasswordLegacy(password) {
  const salt = 'hearth_scrypt_v2_salt_2026';
  return crypto.scryptSync(String(password), salt, 64).toString('hex');
}

function verifyPassword(password, storedHash) {
  if (!password || !storedHash) return false;
  try {
    if (storedHash.startsWith('scrypt_v3$')) {
      const parts = storedHash.split('$');
      if (parts.length !== 3) return false;
      const [, salt, hexKey] = parts;
      const candidate = crypto.scryptSync(String(password), salt, 64).toString('hex');
      return crypto.timingSafeEqual(Buffer.from(candidate, 'hex'), Buffer.from(hexKey, 'hex'));
    }
    const candidate = hashPasswordLegacy(password);
    return crypto.timingSafeEqual(Buffer.from(candidate, 'hex'), Buffer.from(storedHash, 'hex'));
  } catch {
    return false;
  }
}

function computeTxHash(date, merchant, amount, occurrenceIndex = 0) {
  const base = `${String(date).trim()}|${String(merchant).trim().toLowerCase().replace(/\s+/g, ' ')}|${Number(amount).toFixed(2)}`;
  const norm = occurrenceIndex > 0 ? `${base}#${occurrenceIndex}` : base;
  return crypto.createHash('sha256').update(norm).digest('hex').slice(0, 24);
}

const PARTNER_1_NAME = (process.env.PARTNER_1_NAME || 'Jordan').trim() || 'Jordan';
const PARTNER_2_NAME = (process.env.PARTNER_2_NAME || 'Taylor').trim() || 'Taylor';
const PARTNER_1_EMAIL = (process.env.PARTNER_1_EMAIL || 'partner1@example.com').toLowerCase().trim();
const PARTNER_2_EMAIL = (process.env.PARTNER_2_EMAIL || 'partner2@example.com').toLowerCase().trim();
const HOUSEHOLD_NAME = (process.env.HOUSEHOLD_NAME || 'Hearth Demo Household').trim() || 'Hearth Demo Household';

const ALLOWED_HOUSEHOLD_EMAILS = {
  [PARTNER_1_EMAIL]: {
    username: PARTNER_1_NAME.toLowerCase().replace(/[^a-z0-9]/g, '') || 'partner1',
    display_name: PARTNER_1_NAME,
    partner_role: 'Partner 1',
    avatar_color: '#3b82f6'
  },
  [PARTNER_2_EMAIL]: {
    username: PARTNER_2_NAME.toLowerCase().replace(/[^a-z0-9]/g, '') || 'partner2',
    display_name: PARTNER_2_NAME,
    partner_role: 'Partner 2',
    avatar_color: '#ec4899'
  }
};

function initDb() {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      email TEXT UNIQUE,
      display_name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'partner',
      password_hash TEXT NOT NULL,
      avatar_color TEXT NOT NULL DEFAULT '#6366f1',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT UNIQUE NOT NULL,
      slug TEXT UNIQUE NOT NULL,
      icon TEXT NOT NULL,
      color TEXT NOT NULL,
      monthly_budget REAL NOT NULL DEFAULT 0,
      is_fixed INTEGER NOT NULL DEFAULT 0,
      is_income INTEGER NOT NULL DEFAULT 0,
      is_transfer INTEGER NOT NULL DEFAULT 0,
      flexibility_score REAL NOT NULL DEFAULT 0.5
    );
    CREATE TABLE IF NOT EXISTS merchant_rules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pattern TEXT UNIQUE NOT NULL,
      normalized_merchant TEXT NOT NULL,
      category_id INTEGER NOT NULL,
      is_recurring INTEGER NOT NULL DEFAULT 0,
      confidence REAL NOT NULL DEFAULT 1.0,
      learned_from_user INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (category_id) REFERENCES categories(id)
    );
    CREATE TABLE IF NOT EXISTS transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tx_date TEXT NOT NULL,
      merchant TEXT NOT NULL,
      raw_description TEXT NOT NULL,
      amount REAL NOT NULL,
      type TEXT NOT NULL DEFAULT 'expense',
      category_id INTEGER NOT NULL,
      member TEXT NOT NULL DEFAULT 'Joint',
      account_name TEXT NOT NULL DEFAULT 'Primary Checking',
      is_recurring INTEGER NOT NULL DEFAULT 0,
      spread_months INTEGER NOT NULL DEFAULT 1,
      source TEXT NOT NULL DEFAULT 'manual',
      statement_id INTEGER,
      tx_hash TEXT UNIQUE,
      notes TEXT DEFAULT '',
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (category_id) REFERENCES categories(id)
    );
    CREATE TABLE IF NOT EXISTS receipts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      transaction_id INTEGER,
      merchant TEXT NOT NULL,
      receipt_date TEXT NOT NULL,
      total_amount REAL NOT NULL,
      tax_amount REAL NOT NULL DEFAULT 0,
      filename TEXT DEFAULT '',
      raw_text TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (transaction_id) REFERENCES transactions(id) ON DELETE SET NULL
    );
    CREATE TABLE IF NOT EXISTS receipt_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      receipt_id INTEGER NOT NULL,
      item_name TEXT NOT NULL,
      quantity REAL NOT NULL DEFAULT 1,
      unit_price REAL NOT NULL DEFAULT 0,
      total_price REAL NOT NULL DEFAULT 0,
      sub_category TEXT NOT NULL DEFAULT 'General',
      is_impulse INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (receipt_id) REFERENCES receipts(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS statements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      filename TEXT NOT NULL,
      account_name TEXT NOT NULL,
      member TEXT NOT NULL DEFAULT 'Joint',
      file_type TEXT NOT NULL,
      total_parsed INTEGER NOT NULL DEFAULT 0,
      imported_count INTEGER NOT NULL DEFAULT 0,
      duplicate_count INTEGER NOT NULL DEFAULT 0,
      uploaded_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS recommendations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category_id INTEGER,
      title TEXT NOT NULL,
      rationale TEXT NOT NULL,
      action_steps TEXT NOT NULL,
      estimated_monthly_savings REAL NOT NULL DEFAULT 0,
      confidence REAL NOT NULL DEFAULT 0.8,
      difficulty TEXT NOT NULL DEFAULT 'Easy',
      recommendation_type TEXT NOT NULL DEFAULT 'optimization',
      status TEXT NOT NULL DEFAULT 'pending',
      feedback_sentiment TEXT,
      feedback_reason TEXT,
      feedback_notes TEXT,
      source_engine TEXT NOT NULL DEFAULT 'hybrid',
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (category_id) REFERENCES categories(id)
    );
    CREATE TABLE IF NOT EXISTS preference_memory (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category_id INTEGER,
      preference_type TEXT NOT NULL,
      rule_summary TEXT NOT NULL,
      weight_delta REAL NOT NULL DEFAULT 0,
      user_quote TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (category_id) REFERENCES categories(id)
    );
    CREATE TABLE IF NOT EXISTS tax_returns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tax_year INTEGER UNIQUE NOT NULL,
      filing_status TEXT NOT NULL DEFAULT 'MFJ',
      wages_total REAL NOT NULL DEFAULT 0,
      partner1_wages REAL NOT NULL DEFAULT 0,
      partner2_wages REAL NOT NULL DEFAULT 0,
      agi REAL NOT NULL DEFAULT 0,
      taxable_income REAL NOT NULL DEFAULT 0,
      federal_tax REAL NOT NULL DEFAULT 0,
      state_local_tax REAL NOT NULL DEFAULT 0,
      fica_tax REAL NOT NULL DEFAULT 0,
      retirement_401k_employee REAL NOT NULL DEFAULT 0,
      retirement_401k_roth REAL NOT NULL DEFAULT 0,
      hsa_contributions REAL NOT NULL DEFAULT 0,
      rsu_income REAL NOT NULL DEFAULT 0,
      federal_refund_or_owed REAL NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_tx_date ON transactions(tx_date);
    CREATE INDEX IF NOT EXISTS idx_tx_cat ON transactions(category_id);
    CREATE INDEX IF NOT EXISTS idx_tx_stmt ON transactions(statement_id);
    CREATE INDEX IF NOT EXISTS idx_receipts_tx ON receipts(transaction_id);
    CREATE INDEX IF NOT EXISTS idx_receipt_items_rec ON receipt_items(receipt_id);
  `);

  db.exec('PRAGMA busy_timeout = 5000;');
  const cols = db.prepare("PRAGMA table_info(users)").all().map(c => c.name);
  if (!cols.includes('email')) db.exec("ALTER TABLE users ADD COLUMN email TEXT");
  const catCols = db.prepare("PRAGMA table_info(categories)").all().map(c => c.name);
  if (!catCols.includes('is_transfer')) db.exec("ALTER TABLE categories ADD COLUMN is_transfer INTEGER NOT NULL DEFAULT 0");
  const txCols = db.prepare("PRAGMA table_info(transactions)").all().map(c => c.name);
  if (!txCols.includes('spread_months')) db.exec("ALTER TABLE transactions ADD COLUMN spread_months INTEGER NOT NULL DEFAULT 1");
  if (!txCols.includes('is_one_time')) db.exec("ALTER TABLE transactions ADD COLUMN is_one_time INTEGER NOT NULL DEFAULT 0");
  const ruleCols = db.prepare("PRAGMA table_info(merchant_rules)").all().map(c => c.name);
  if (!ruleCols.includes('is_one_time')) db.exec("ALTER TABLE merchant_rules ADD COLUMN is_one_time INTEGER NOT NULL DEFAULT 0");

  seedInitialData();
  repairStatementTransactions();
}

function repairStatementTransactions() {
  try {
    const allStmts = db.prepare('SELECT id, filename FROM statements ORDER BY id ASC').all();
    const stmtByFilename = new Map();
    for (const st of allStmts) {
      const key = String(st.filename || '').trim().toLowerCase();
      if (!key) continue;
      if (!stmtByFilename.has(key)) {
        stmtByFilename.set(key, st.id);
      } else {
        const primaryId = stmtByFilename.get(key);
        db.prepare('UPDATE transactions SET statement_id = ? WHERE statement_id = ?').run(primaryId, st.id);
        db.prepare('DELETE FROM statements WHERE id = ?').run(st.id);
      }
    }
    db.prepare(`
      DELETE FROM statements
      WHERE (SELECT COUNT(*) FROM transactions t WHERE t.statement_id = statements.id) = 0
        AND (SELECT COUNT(*) FROM statements s2) > 1
    `).run();

    const allTxs = db.prepare(`
      SELECT t.*, s.filename as stmt_filename
      FROM transactions t
      LEFT JOIN statements s ON s.id = t.statement_id
      WHERE t.is_demo = 0
    `).all();
    const deleteTx = db.prepare('DELETE FROM transactions WHERE id = ?');
    for (const t of allTxs) {
      const isCard = /Card|Capital One|Quicksilver|Sapphire|Visa|Mastercard|Amex|Discover/i.test(t.account_name || '') && !/Checking/i.test(t.account_name || '');
      if (isCard && !/WEB ID:|ENDING IN \d{4}/i.test(t.raw_description || '')) {
        if (/PAYMENT\s*[-,]?\s*THANK YOU|AUTOMATIC PAYMENT|AUTOPAY\s*(PAYMENT|PYMT|PMT)|ONLINE\s*(PAYMENT|PYMT|PMT)|CAPITAL ONE\s+(MOBILE|ONLINE|AUTOPAY|MEMBER)\s+(PYMT|PMT)/i.test(t.raw_description || '')) {
          deleteTx.run(t.id);
        }
      }
    }

    const remaining = db.prepare(`
      SELECT t.*, s.filename as stmt_filename
      FROM transactions t
      LEFT JOIN statements s ON s.id = t.statement_id
      WHERE t.is_demo = 0
    `).all();
    const byStmt = new Map();
    for (const t of remaining) {
      const key = t.statement_id || `no_stmt_${t.id}`;
      if (!byStmt.has(key)) byStmt.set(key, []);
      byStmt.get(key).push(t);
    }
    const todayIso = new Date().toISOString().slice(0, 10);
    const updateDate = db.prepare('UPDATE OR IGNORE transactions SET tx_date = ?, tx_hash = ? WHERE id = ?');
    for (const [, group] of byStmt.entries()) {
      const fn = String(group[0]?.stmt_filename || '');
      const fnIs2025 = /2025/.test(fn) && !/2026/.test(fn);
      const hasEarlyMonth = group.some(t => /^\d{4}-(01|02)-/.test(t.tx_date));
      const hasDecFuture = group.some(t => /^2026-12-/.test(t.tx_date) || t.tx_date > todayIso);
      for (const t of group) {
        const m = String(t.tx_date || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (!m) continue;
        const yr = Number(m[1]);
        const mo = Number(m[2]);
        let shouldShiftBack = false;
        if (t.tx_date > todayIso) shouldShiftBack = true;
        else if (fnIs2025 && yr === 2026) shouldShiftBack = true;
        else if (hasEarlyMonth && (mo === 11 || mo === 12) && yr >= 2026) shouldShiftBack = true;
        else if (hasDecFuture && !hasEarlyMonth && (mo === 11 || mo === 12) && yr === 2026) shouldShiftBack = true;
        if (shouldShiftBack) {
          const newDate = `${yr - 1}-${m[2]}-${m[3]}`;
          const newHash = computeTxHash(newDate, t.raw_description, t.amount);
          updateDate.run(newDate, newHash, t.id);
        }
      }
    }

    const getCatIdBySlug = (slug) => {
      const row = db.prepare('SELECT id FROM categories WHERE slug = ?').get(slug);
      return row ? row.id : null;
    };
    const mortgageCatId = getCatIdBySlug('mortgage');
    const daycareCatId = getCatIdBySlug('daycare');
    const carCatId = getCatIdBySlug('car_payment');
    const studentLoanCatId = getCatIdBySlug('student_loans');
    const petsCatId = getCatIdBySlug('pets');
    const savingsCatId = getCatIdBySlug('savings_transfer');
    const householdCatId = getCatIdBySlug('household');
    const krogerCatId = getCatIdBySlug('kroger');
    const healthcareCatId = getCatIdBySlug('healthcare');

    const userRules = db.prepare('SELECT * FROM merchant_rules WHERE learned_from_user = 1 ORDER BY LENGTH(pattern) DESC').all();
    const matchUserRule = (descUpper, merchUpper) => {
      for (const r of userRules) {
        const p = String(r.pattern || '').toUpperCase().replace(/\s+/g, ' ').trim();
        if (p && (descUpper.includes(p) || merchUpper === String(r.normalized_merchant || '').toUpperCase())) return r;
      }
      return null;
    };

    const currentTxs = db.prepare('SELECT id, merchant, raw_description, amount, category_id, type, account_name, is_recurring, is_one_time, notes FROM transactions').all();
    const updateFull = db.prepare('UPDATE transactions SET category_id = ?, merchant = ?, is_recurring = ?, is_one_time = ?, type = ?, notes = ? WHERE id = ?');

    for (const tx of currentTxs) {
      const combined = `${tx.raw_description || ''} ${tx.merchant || ''}`.toUpperCase().replace(/\s+/g, ' ').trim();
      const amt = Number(tx.amount || 0);
      const uRule = matchUserRule(combined, String(tx.merchant || '').toUpperCase());

      if (mortgageCatId && /HOMELEND|ROCKET\s*MORTGAGE|PENNYMAC|MR\s*COOPER|CHASE\s*MORTGAGE|WELLS\s*FARGO\s*HOME|MORTGAGE\s*PYMT|HOME\s*MORTGAGE/i.test(combined)) {
        const mName = /HOMELEND/i.test(combined) ? 'HomeLend Mortgage' : (tx.merchant || 'Home Mortgage');
        if (tx.category_id !== mortgageCatId || tx.merchant !== mName || tx.is_recurring !== 1 || tx.is_one_time !== 0) {
          updateFull.run(mortgageCatId, mName, 1, 0, 'expense', tx.notes || '', tx.id);
        }
        continue;
      }

      if (daycareCatId && /SUNNY\s*DAYS\s*CHILDCARE|BRIGHT\s*HORIZONS|KINDERCAR|GODDARD\s*SCHOOL|PRIMROSE\s*SCHOOL|TUITION\s*EXPRESS/i.test(combined)) {
        const isExtraDays = amt > 0 && amt < 600;
        const mName = /SUNNY\s*DAYS/i.test(combined)
          ? (isExtraDays ? 'Sunny Days Childcare (Extra Days)' : 'Sunny Days Childcare')
          : tx.merchant;
        const isRec = isExtraDays ? 0 : 1;
        const noteStr = isExtraDays && !tx.notes ? 'Extra Daycare Day(s)' : (tx.notes || '');
        if (tx.category_id !== daycareCatId || tx.merchant !== mName || tx.is_recurring !== isRec || tx.is_one_time !== 0) {
          updateFull.run(daycareCatId, mName, isRec, 0, 'expense', noteStr, tx.id);
        }
        continue;
      }

      if (studentLoanCatId && /DEPT EDUCATION|STUDENT LN|LNPYMT|NELNET|MOHELA|AIDVANTAGE|GREAT LAKES|EDFINANCIAL/i.test(combined)) {
        let mName = tx.merchant;
        if (/DEPT EDUCATION/i.test(combined)) mName = 'Dept of Education Student Loan';
        if (tx.category_id !== studentLoanCatId || tx.type !== 'expense') {
          updateFull.run(studentLoanCatId, mName, 1, 0, 'expense', tx.notes || '', tx.id);
        }
        continue;
      }

      if (petsCatId && /CHEWY|PET SUPPLIES PLUS|PETSMART|PETCO|VETERINAR|ANIMAL HOSP|\bVET\b|BANFIELD|VCA ANIMAL|BARKBOX|DOGGY|KENNEL/i.test(combined)) {
        let mName = tx.merchant;
        if (/CHEWY/i.test(combined)) mName = 'Chewy (Pet Supplies)';
        else if (/PETSMART/i.test(combined)) mName = 'PetSmart';
        else if (/PETCO/i.test(combined)) mName = 'Petco';
        const targetCat = uRule ? uRule.category_id : petsCatId;
        const oneTime = uRule ? Number(uRule.is_one_time || 0) : (amt >= 350 ? 1 : 0);
        if (tx.category_id !== targetCat || tx.type !== 'expense' || tx.merchant !== mName) {
          updateFull.run(targetCat, mName, /CHEWY/i.test(combined) ? 1 : 0, oneTime, 'expense', tx.notes || '', tx.id);
        }
        continue;
      }

      if (savingsCatId && /VANGUARD|FIDELITY|FID BKG SVC|MONEYLINE|HIGH-YIELD SAVINGS|SUMMIT SAVINGS|360 PERFORMANCE SAVINGS/i.test(combined)) {
        const mName = /SUMMIT SAVINGS|HIGH-YIELD|360 PERFORMANCE/i.test(combined)
          ? 'High-Yield Savings Transfer'
          : (/VANGUARD/i.test(combined) ? 'Vanguard Custodial Transfer' : 'Brokerage Investment Transfer');
        if (tx.category_id !== savingsCatId || tx.type !== 'transfer') {
          updateFull.run(savingsCatId, mName, 1, 0, 'transfer', tx.notes || '', tx.id);
        }
        continue;
      }

      if (krogerCatId && !/KROGER\s+FUEL/i.test(combined) && /\bALDI\b|\bKROGER\b|TRADER JOE|WHOLE FOODS|WHOLEFDS|\bMEIJER\b|FRESH THYME|SPROUTS|PUBLIX|SAFEWAY|WEGMANS/i.test(combined)) {
        let mName = tx.merchant;
        if (/\bALDI\b/i.test(combined)) mName = 'ALDI';
        else if (/\bKROGER\b/i.test(combined)) mName = 'Kroger';
        else if (/TRADER JOE/i.test(combined)) mName = "Trader Joe's";
        else if (/WHOLE FOODS|WHOLEFDS/i.test(combined)) mName = 'Whole Foods Market';
        else if (/\bMEIJER\b/i.test(combined)) mName = 'Meijer';
        const targetCat = uRule ? uRule.category_id : krogerCatId;
        if (tx.category_id !== targetCat || tx.merchant !== mName || tx.type !== 'expense') {
          updateFull.run(targetCat, mName, 0, 0, 'expense', tx.notes || '', tx.id);
        }
        continue;
      }

      if (/POTTERY\s*BARN|PBTEEN|POTTERYBARN|WEST\s*ELM|WILLIAMS-?\s*SONOMA|CRATE\s*&\s*BARREL|ARHAUS|ASHLEY\s*FURNITURE|LA-?Z-?BOY|RESTORATION\s*HARDWARE|WAYFAIR|IKEA\b/i.test(combined)) {
        let mName = tx.merchant;
        if (/POTTERY\s*BARN|PBTEEN|POTTERYBARN/i.test(combined)) mName = 'Pottery Barn';
        else if (/WEST\s*ELM/i.test(combined)) mName = 'West Elm';
        else if (/WILLIAMS-?\s*SONOMA/i.test(combined)) mName = 'Williams-Sonoma';
        else if (/CRATE\s*&\s*BARREL/i.test(combined)) mName = 'Crate & Barrel';
        else if (/WAYFAIR/i.test(combined)) mName = 'Wayfair';
        else if (/IKEA/i.test(combined)) mName = 'IKEA';
        const targetCat = uRule ? uRule.category_id : householdCatId;
        const oneTime = uRule ? Number(uRule.is_one_time ?? 1) : 1;
        if (tx.category_id !== targetCat || tx.merchant !== mName || tx.is_one_time !== oneTime || tx.is_recurring !== 0) {
          updateFull.run(targetCat, mName, 0, oneTime, 'expense', tx.notes || 'One-Time Home / Furniture Purchase', tx.id);
        }
        continue;
      }

      if (/WALT\s*DISNEY|DISNEY\s*RESORT|DISNEY\s*WORLD|DISNEYLAND|DISNEY\s*CRUISE|\bWDW\b|UNIVERSAL\s*STUDIOS|AIRBNB|VRBO|EXPEDIA|BOOKING\.COM|MARRIOTT|HILTON|HYATT|SOUTHWEST\s*AIR|DELTA\s*AIR|UNITED\s*AIR|AMERICAN\s*AIR|ROYAL\s*CARIBBEAN|CARNIVAL\s*CRUISE/i.test(combined) || (/DISNEY/i.test(combined) && amt > 35)) {
        let mName = tx.merchant;
        if (/DISNEY|\bWDW\b/i.test(combined)) mName = 'Disney Vacation';
        else if (/AIRBNB/i.test(combined)) mName = 'Airbnb Vacation Stay';
        else if (/VRBO/i.test(combined)) mName = 'VRBO Vacation Stay';
        const targetCat = uRule ? uRule.category_id : householdCatId;
        const oneTime = uRule ? Number(uRule.is_one_time ?? 1) : 1;
        if (tx.category_id !== targetCat || tx.merchant !== mName || tx.is_one_time !== oneTime || tx.is_recurring !== 0) {
          updateFull.run(targetCat, mName, 0, oneTime, 'expense', tx.notes || 'One-Time Travel / Vacation', tx.id);
        }
        continue;
      }

      if (carCatId && /KROGER\s+FUEL|LOVE'S|MARATHON|SHELL\b|SUNOCO|SPEEDWAY|EXXON|BP\b|CHEVRON|SHEETZ|GETGO|ROCK\s*AUTO|ADVANCE\s*AUTO|AUTOZONE|O'REILLY|JIFFY\s*LUBE|VALVOLINE|FIRESTONE|GOODYEAR|DISCOUNT\s*TIRE|SAFELITE/i.test(combined)) {
        let mName = tx.merchant;
        if (/KROGER\s+FUEL/i.test(combined)) mName = 'Kroger Fuel Center';
        else if (/SHELL\b/i.test(combined)) mName = 'Shell Fuel';
        else if (/ROCK\s*AUTO/i.test(combined)) mName = 'RockAuto Parts';
        const isMajorAutoRepair = (/ROCK\s*AUTO|FIRESTONE|GOODYEAR|DISCOUNT\s*TIRE|SAFELITE/i.test(combined) && amt >= 200) || amt >= 400;
        const oneTime = uRule ? Number(uRule.is_one_time ?? (isMajorAutoRepair ? 1 : 0)) : (isMajorAutoRepair ? 1 : 0);
        const targetCat = uRule ? uRule.category_id : carCatId;
        if (tx.category_id !== targetCat || tx.merchant !== mName || tx.is_one_time !== oneTime) {
          updateFull.run(targetCat, mName, 0, oneTime, 'expense', isMajorAutoRepair && !tx.notes ? 'One-Time Auto Repair / Parts' : (tx.notes || ''), tx.id);
        }
        continue;
      }

      if (householdCatId && /BRIGHTCLEAN|HOUSE\s*CLEANING|MAID\s*SERVICE/i.test(combined)) {
        if (tx.is_recurring !== 1 || tx.is_one_time !== 0) {
          updateFull.run(tx.category_id || householdCatId, tx.merchant || 'BrightClean House Cleaning', 1, 0, 'expense', tx.notes || '', tx.id);
        }
        continue;
      }

      if (/\bBEST BUY\b/i.test(combined) && amt >= 300) {
        const targetCat = uRule ? uRule.category_id : (tx.category_id || householdCatId);
        const oneTime = uRule ? Number(uRule.is_one_time ?? 1) : 1;
        if (tx.merchant !== 'Best Buy' || tx.is_one_time !== oneTime) {
          updateFull.run(targetCat, 'Best Buy', 0, oneTime, 'expense', tx.notes || 'One-Time Electronics / Appliance Purchase', tx.id);
        }
        continue;
      }

      if (!uRule && tx.type === 'expense' && !tx.is_recurring && amt >= 550 && (tx.category_id === householdCatId || tx.category_id === healthcareCatId) && !/COSTCO|AMAZON|KROGER|ALDI|CLEANING/i.test(combined)) {
        if (tx.is_one_time !== 1) {
          updateFull.run(tx.category_id, tx.merchant, 0, 1, 'expense', tx.notes || 'Flagged One-Time Expenditure (≥$550)', tx.id);
        }
      }
    }

    db.prepare("UPDATE categories SET name = 'Groceries & Supermarkets' WHERE slug = 'kroger' AND name = 'Kroger & Groceries'").run();
  } catch (err) {
    console.warn('repairStatementTransactions warning:', err.message);
  }
}

function seedInitialData() {
  const defaultPasscode = process.env.INITIAL_PASSCODE || 'HearthDemo2026!';
  const defaultHash = hashPassword(defaultPasscode);
  const allowedEmailList = Object.keys(ALLOWED_HOUSEHOLD_EMAILS);

  for (const [email, info] of Object.entries(ALLOWED_HOUSEHOLD_EMAILS)) {
    const existingByEmail = db.prepare('SELECT * FROM users WHERE LOWER(email) = ? OR LOWER(username) = ?').get(email, info.username);
    if (!existingByEmail) {
      db.prepare(
        'INSERT INTO users (username, email, display_name, role, password_hash, avatar_color) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(info.username, email, info.display_name, info.partner_role, defaultHash, info.avatar_color);
    } else if (!existingByEmail.email || existingByEmail.password_hash.length < 100) {
      db.prepare(
        'UPDATE users SET email = ?, display_name = ?, role = ?, password_hash = ?, avatar_color = ? WHERE id = ?'
      ).run(email, info.display_name, info.partner_role, defaultHash, info.avatar_color, existingByEmail.id);
    }
  }
  const placeholders = allowedEmailList.map(() => '?').join(', ');
  db.prepare(`DELETE FROM users WHERE LOWER(email) IS NULL OR LOWER(email) NOT IN (${placeholders})`).run(...allowedEmailList);

  const randomSecret = crypto.randomBytes(32).toString('hex');
  const defaultSettings = [
    ['household_name', HOUSEHOLD_NAME],
    ['partner_1_name', PARTNER_1_NAME],
    ['partner_2_name', PARTNER_2_NAME],
    ['monthly_take_home_income', '10400'],
    ['savings_goal_monthly', '2200'],
    ['partner1_401k_annual', '18000'],
    ['partner1_aftertax_401k_biweekly', '100.00'],
    ['partner1_employer_match_biweekly', '350.00'],
    ['partner1_base_salary_annual', '120000'],
    ['partner1_biweekly_gross', '4615.38'],
    ['partner1_biweekly_net', '2650.00'],
    ['partner1_stipend_monthly', '50.00'],
    ['partner1_benefits_biweekly', '150.00'],
    ['partner1_taxes_biweekly', '1050.00'],
    ['partner1_rsu_gross_monthly', '2800.00'],
    ['partner1_rsu_net_monthly', '1820.00'],
    ['rsu_sell_pct_transition', '50'],
    ['pause_aftertax_401k_transition', '0'],
    ['adjust_w4_mfj_transition', '0'],
    ['daycare_monthly_rate_year1', '2200'],
    ['daycare_monthly_rate_year2', '2350'],
    ['auto_sync_historical_budgets', '1'],
    ['partner2_401k_pct', '6'],
    ['defer_student_loans_transition', '1'],
    ['partner2_transition_mode', 'full_time_no_work'],
    ['pause_optional_services', '0'],
    ['daycare_kids_count', '2'],
    ['equity_stress_pct', '0'],
    ['checking_floor_target', '8000'],
    ['hysa_cap_target', '25000'],
    ['steady_state_start_month', '2027-01'],
    ['gemini_api_key', process.env.GEMINI_API_KEY || ''],
    ['gemini_model', 'gemini-3.8-flash'],
    ['google_client_id', process.env.GOOGLE_CLIENT_ID || ''],
    ['session_secret', process.env.SESSION_SECRET || randomSecret]
  ];
  const insertSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of defaultSettings) {
    insertSetting.run(k, v);
  }
  db.prepare("UPDATE settings SET value = 'gemini-3.8-flash' WHERE key = 'gemini_model' AND value LIKE 'gemini-2.%'").run();

  const catCount = db.prepare('SELECT COUNT(*) as cnt FROM categories').get().cnt;
  if (catCount === 0) {
    const categories = [
      { name: 'Mortgage & Housing', slug: 'mortgage', icon: '🏠', color: '#6366f1', budget: 2150, is_fixed: 1, is_income: 0, flex: 0.05 },
      { name: 'Daycare & Childcare', slug: 'daycare', icon: '🧸', color: '#ec4899', budget: 2100, is_fixed: 1, is_income: 0, flex: 0.10 },
      { name: 'Student Loans & Education', slug: 'student_loans', icon: '🎓', color: '#3b82f6', budget: 260, is_fixed: 1, is_income: 0, flex: 0.10 },
      { name: 'Car Payment & Auto', slug: 'car_payment', icon: '🚗', color: '#0ea5e9', budget: 550, is_fixed: 1, is_income: 0, flex: 0.20 },
      { name: 'Insurance (Home/Auto/Life)', slug: 'insurance', icon: '🛡️', color: '#14b8a6', budget: 360, is_fixed: 1, is_income: 0, flex: 0.45 },
      { name: 'Amazon', slug: 'amazon', icon: '📦', color: '#f59e0b', budget: 350, is_fixed: 0, is_income: 0, flex: 0.85 },
      { name: 'Costco Wholesale', slug: 'costco', icon: '🛒', color: '#ef4444', budget: 520, is_fixed: 0, is_income: 0, flex: 0.60 },
      { name: 'Groceries & Supermarkets', slug: 'kroger', icon: '🥦', color: '#22c55e', budget: 650, is_fixed: 0, is_income: 0, flex: 0.65 },
      { name: 'Pets & Veterinary', slug: 'pets', icon: '🐾', color: '#d97706', budget: 140, is_fixed: 0, is_income: 0, flex: 0.35 },
      { name: 'Utilities & Internet', slug: 'utilities', icon: '⚡', color: '#8b5cf6', budget: 380, is_fixed: 1, is_income: 0, flex: 0.30 },
      { name: 'Dining & Coffee', slug: 'dining', icon: '🍽️', color: '#f97316', budget: 350, is_fixed: 0, is_income: 0, flex: 0.90 },
      { name: 'Subscriptions & Streaming', slug: 'subscriptions', icon: '📺', color: '#a855f7', budget: 95, is_fixed: 0, is_income: 0, flex: 0.95 },
      { name: 'Healthcare & Pharmacy', slug: 'healthcare', icon: '🩺', color: '#06b6d4', budget: 180, is_fixed: 0, is_income: 0, flex: 0.20 },
      { name: 'Household & Misc', slug: 'household', icon: '🏡', color: '#64748b', budget: 480, is_fixed: 0, is_income: 0, flex: 0.70 },
      { name: 'Savings & Investments', slug: 'savings_transfer', icon: '🏦', color: '#10b981', budget: 2000, is_fixed: 1, is_income: 0, flex: 0.10 },
      { name: 'Credit Card Payments', slug: 'cc_payment', icon: '💳', color: '#94a3b8', budget: 3200, is_fixed: 0, is_income: 0, flex: 0.50 },
      { name: 'Paycheck & Income', slug: 'income', icon: '💰', color: '#10b981', budget: 10400, is_fixed: 1, is_income: 1, flex: 0.0 }
    ];
    const insertCat = db.prepare(`
      INSERT INTO categories (name, slug, icon, color, monthly_budget, is_fixed, is_income, flexibility_score)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const c of categories) {
      insertCat.run(c.name, c.slug, c.icon, c.color, c.budget, c.is_fixed, c.is_income, c.flex);
    }
  }
  db.prepare("UPDATE categories SET is_transfer = 1 WHERE slug IN ('cc_payment', 'savings_transfer')").run();
  db.prepare(`
    UPDATE transactions
    SET type = 'transfer'
    WHERE category_id IN (SELECT id FROM categories WHERE slug IN ('cc_payment', 'savings_transfer'))
  `).run();

  const getCatId = (slug) => {
    const row = db.prepare('SELECT id FROM categories WHERE slug = ?').get(slug);
    return row ? row.id : db.prepare("SELECT id FROM categories WHERE slug = 'household'").get().id;
  };

  const defaultRules = [
    { pattern: 'ACME TECH PAYROLL', merchant: `Acme Tech Payroll (${PARTNER_1_NAME})`, slug: 'income', rec: 1, one_time: 0 },
    { pattern: 'METRO HEALTH PAYROLL', merchant: `Metro Health Payroll (${PARTNER_2_NAME})`, slug: 'income', rec: 1, one_time: 0 },
    { pattern: 'SUNNY DAYS CHILDCARE', merchant: 'Sunny Days Childcare', slug: 'daycare', rec: 1, one_time: 0 },
    { pattern: 'HOMELEND MORTGAGE', merchant: 'HomeLend Mortgage', slug: 'mortgage', rec: 1, one_time: 0 },
    { pattern: 'BRIGHTCLEAN', merchant: 'BrightClean House Cleaning', slug: 'household', rec: 1, one_time: 0 },
    { pattern: 'CITY WATER', merchant: 'City Water & Sewer', slug: 'utilities', rec: 1, one_time: 0 },
    { pattern: 'METRO ELECTRIC', merchant: 'Metro Electric & Gas', slug: 'utilities', rec: 1, one_time: 0 },
    { pattern: 'FIBERNET INTERNET', merchant: 'FiberNet Internet', slug: 'utilities', rec: 1, one_time: 0 },
    { pattern: 'SUMMIT SAVINGS', merchant: 'High-Yield Savings Transfer', slug: 'savings_transfer', rec: 1, one_time: 0 },
    { pattern: 'VANGUARD CUSTODIAL', merchant: 'Vanguard Custodial Transfer', slug: 'savings_transfer', rec: 1, one_time: 0 },
    { pattern: 'POTTERY BARN', merchant: 'Pottery Barn', slug: 'household', rec: 0, one_time: 1 },
    { pattern: 'WALT DISNEY', merchant: 'Disney Vacation', slug: 'household', rec: 0, one_time: 1 },
    { pattern: 'DISNEY RESORT', merchant: 'Disney Vacation', slug: 'household', rec: 0, one_time: 1 },
    { pattern: 'ROCK AUTO', merchant: 'RockAuto Parts', slug: 'car_payment', rec: 0, one_time: 1 },
    { pattern: 'KROGER FUEL', merchant: 'Kroger Fuel Center', slug: 'car_payment', rec: 0, one_time: 0 },
    { pattern: 'DEPT EDUCATION', merchant: 'Dept of Education Student Loan', slug: 'student_loans', rec: 1, one_time: 0 },
    { pattern: 'NELNET', merchant: 'Nelnet Student Loan', slug: 'student_loans', rec: 1, one_time: 0 },
    { pattern: 'MOHELA', merchant: 'MOHELA Student Loan', slug: 'student_loans', rec: 1, one_time: 0 },
    { pattern: 'AIDVANTAGE', merchant: 'Aidvantage Student Loan', slug: 'student_loans', rec: 1, one_time: 0 },
    { pattern: 'CHEWY.COM', merchant: 'Chewy (Pet Supplies)', slug: 'pets', rec: 1, one_time: 0 },
    { pattern: 'CHEWY', merchant: 'Chewy (Pet Supplies)', slug: 'pets', rec: 1, one_time: 0 },
    { pattern: 'PETSMART', merchant: 'PetSmart', slug: 'pets', rec: 0, one_time: 0 },
    { pattern: 'PETCO', merchant: 'Petco', slug: 'pets', rec: 0, one_time: 0 },
    { pattern: 'ANIMAL HOSPITAL', merchant: 'Veterinary Animal Hospital', slug: 'pets', rec: 0, one_time: 0 },
    { pattern: 'VETERINARY', merchant: 'Veterinary Clinic', slug: 'pets', rec: 0, one_time: 0 },
    { pattern: 'FIDELITY', merchant: 'Fidelity Brokerage Transfer', slug: 'savings_transfer', rec: 1, one_time: 0 },
    { pattern: 'VANGUARD', merchant: 'Vanguard Brokerage Transfer', slug: 'savings_transfer', rec: 1, one_time: 0 },
    { pattern: 'CAPITAL ONE MOBILE PMT', merchant: 'Capital One Card Payment', slug: 'cc_payment', rec: 0, one_time: 0 },
    { pattern: 'PAYMENT TO CHASE CARD', merchant: 'Chase Credit Card Payment', slug: 'cc_payment', rec: 0, one_time: 0 },
    { pattern: 'CREDIT CARD AUTOPAY', merchant: 'Household Credit Card Payment', slug: 'cc_payment', rec: 0, one_time: 0 },
    { pattern: 'VENMO', merchant: 'Venmo', slug: 'household', rec: 0, one_time: 0 },
    { pattern: 'BRIGHT HORIZONS', merchant: 'Bright Horizons Daycare', slug: 'daycare', rec: 1, one_time: 0 },
    { pattern: 'KINDERCAR', merchant: 'KinderCare Learning', slug: 'daycare', rec: 1, one_time: 0 },
    { pattern: 'GODDARD SCHOOL', merchant: 'The Goddard School', slug: 'daycare', rec: 1, one_time: 0 },
    { pattern: 'PRIMROSE SCHOOL', merchant: 'Primrose School Daycare', slug: 'daycare', rec: 1, one_time: 0 },
    { pattern: 'DAYCARE', merchant: 'Local Daycare Center', slug: 'daycare', rec: 1, one_time: 0 },
    { pattern: 'TUITION EXPRESS', merchant: 'Daycare Tuition Express', slug: 'daycare', rec: 1, one_time: 0 },
    { pattern: 'AMZN MKTP', merchant: 'Amazon Marketplace', slug: 'amazon', rec: 0, one_time: 0 },
    { pattern: 'AMAZON.COM', merchant: 'Amazon.com', slug: 'amazon', rec: 0, one_time: 0 },
    { pattern: 'AMAZON PRIME', merchant: 'Amazon Prime', slug: 'amazon', rec: 1, one_time: 0 },
    { pattern: 'COSTCO WHSE', merchant: 'Costco Wholesale', slug: 'costco', rec: 0, one_time: 0 },
    { pattern: 'COSTCO GAS', merchant: 'Costco Gas', slug: 'costco', rec: 0, one_time: 0 },
    { pattern: 'COSTCO.COM', merchant: 'Costco Online', slug: 'costco', rec: 0, one_time: 0 },
    { pattern: 'KROGER', merchant: 'Kroger', slug: 'kroger', rec: 0, one_time: 0 },
    { pattern: 'TRADER JOE', merchant: "Trader Joe's", slug: 'kroger', rec: 0, one_time: 0 },
    { pattern: 'ALDI', merchant: 'ALDI', slug: 'kroger', rec: 0, one_time: 0 },
    { pattern: 'WHOLEFDS', merchant: 'Whole Foods Market', slug: 'kroger', rec: 0, one_time: 0 },
    { pattern: 'PUBLIX', merchant: 'Publix', slug: 'kroger', rec: 0, one_time: 0 },
    { pattern: 'ROCKET MORTGAGE', merchant: 'Rocket Mortgage', slug: 'mortgage', rec: 1, one_time: 0 },
    { pattern: 'PENNYMAC', merchant: 'PennyMac Mortgage', slug: 'mortgage', rec: 1, one_time: 0 },
    { pattern: 'MR COOPER', merchant: 'Mr. Cooper Mortgage', slug: 'mortgage', rec: 1, one_time: 0 },
    { pattern: 'CHASE MORTGAGE', merchant: 'Chase Home Mortgage', slug: 'mortgage', rec: 1, one_time: 0 },
    { pattern: 'MORTGAGE', merchant: 'Home Mortgage Payment', slug: 'mortgage', rec: 1, one_time: 0 },
    { pattern: 'STATE FARM', merchant: 'State Farm Insurance', slug: 'insurance', rec: 1, one_time: 0 },
    { pattern: 'GEICO', merchant: 'GEICO Auto/Home Insurance', slug: 'insurance', rec: 1, one_time: 0 },
    { pattern: 'PROGRESSIVE', merchant: 'Progressive Insurance', slug: 'insurance', rec: 1, one_time: 0 },
    { pattern: 'ALLSTATE', merchant: 'Allstate Insurance', slug: 'insurance', rec: 1, one_time: 0 },
    { pattern: 'LIBERTY MUTUAL', merchant: 'Liberty Mutual Insurance', slug: 'insurance', rec: 1, one_time: 0 },
    { pattern: 'USAA INS', merchant: 'USAA Insurance', slug: 'insurance', rec: 1, one_time: 0 },
    { pattern: 'AUTO CREDIT UNION', merchant: 'Auto Credit Union Loan', slug: 'car_payment', rec: 1, one_time: 0 },
    { pattern: 'TOYOTA FINANCIAL', merchant: 'Toyota Financial Services', slug: 'car_payment', rec: 1, one_time: 0 },
    { pattern: 'HONDA FINANCE', merchant: 'Honda Financial Services', slug: 'car_payment', rec: 1, one_time: 0 },
    { pattern: 'ALLY AUTO', merchant: 'Ally Auto Finance', slug: 'car_payment', rec: 1, one_time: 0 },
    { pattern: 'CAPITAL ONE AUTO', merchant: 'Capital One Auto Finance', slug: 'car_payment', rec: 1, one_time: 0 },
    { pattern: 'CHASE AUTO', merchant: 'Chase Auto Loan', slug: 'car_payment', rec: 1, one_time: 0 },
    { pattern: 'SHELL OIL', merchant: 'Shell Fuel', slug: 'car_payment', rec: 0, one_time: 0 },
    { pattern: 'JIFFY LUBE', merchant: 'Jiffy Lube Auto Service', slug: 'car_payment', rec: 0, one_time: 0 },
    { pattern: 'DUKE ENERGY', merchant: 'Duke Energy Electric', slug: 'utilities', rec: 1, one_time: 0 },
    { pattern: 'AT&T', merchant: 'AT&T Fiber / Wireless', slug: 'utilities', rec: 1, one_time: 0 },
    { pattern: 'VERIZON', merchant: 'Verizon Wireless', slug: 'utilities', rec: 1, one_time: 0 },
    { pattern: 'COMCAST', merchant: 'Xfinity Internet', slug: 'utilities', rec: 1, one_time: 0 },
    { pattern: 'WATER DEPT', merchant: 'City Water & Sewer', slug: 'utilities', rec: 1, one_time: 0 },
    { pattern: 'NETFLIX', merchant: 'Netflix', slug: 'subscriptions', rec: 1, one_time: 0 },
    { pattern: 'SPOTIFY', merchant: 'Spotify Duo/Family', slug: 'subscriptions', rec: 1, one_time: 0 },
    { pattern: 'DISNEY PLUS', merchant: 'Disney+ Bundle', slug: 'subscriptions', rec: 1, one_time: 0 },
    { pattern: 'APPLE.COM/BILL', merchant: 'Apple iCloud & Subscriptions', slug: 'subscriptions', rec: 1, one_time: 0 },
    { pattern: 'YOUTUBE PREMIUM', merchant: 'YouTube Premium', slug: 'subscriptions', rec: 1, one_time: 0 },
    { pattern: 'STARBUCKS', merchant: 'Starbucks', slug: 'dining', rec: 0, one_time: 0 },
    { pattern: 'CHIPOTLE', merchant: 'Chipotle Mexican Grill', slug: 'dining', rec: 0, one_time: 0 },
    { pattern: 'CHICK-FIL-A', merchant: 'Chick-fil-A', slug: 'dining', rec: 0, one_time: 0 },
    { pattern: 'DOORDASH', merchant: 'DoorDash Delivery', slug: 'dining', rec: 0, one_time: 0 },
    { pattern: 'UBER EATS', merchant: 'Uber Eats', slug: 'dining', rec: 0, one_time: 0 },
    { pattern: 'CVS/PHARMACY', merchant: 'CVS Pharmacy', slug: 'healthcare', rec: 0, one_time: 0 },
    { pattern: 'WALGREENS', merchant: 'Walgreens Pharmacy', slug: 'healthcare', rec: 0, one_time: 0 },
    { pattern: 'PEDIATRIC', merchant: 'Pediatric Associates', slug: 'healthcare', rec: 0, one_time: 0 },
    { pattern: 'TARGET', merchant: 'Target', slug: 'household', rec: 0, one_time: 0 },
    { pattern: 'HOME DEPOT', merchant: 'The Home Depot', slug: 'household', rec: 0, one_time: 0 },
    { pattern: 'LOWES', merchant: "Lowe's Home Improvement", slug: 'household', rec: 0, one_time: 0 },
    { pattern: 'DIRECT DEP', merchant: 'Employer Direct Deposit', slug: 'income', rec: 1, one_time: 0 },
    { pattern: 'PAYROLL', merchant: 'Payroll Direct Deposit', slug: 'income', rec: 1, one_time: 0 }
  ];

  const insertRule = db.prepare(`
    INSERT INTO merchant_rules (pattern, normalized_merchant, category_id, is_recurring, is_one_time)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(pattern) DO UPDATE SET
      normalized_merchant = excluded.normalized_merchant,
      category_id = excluded.category_id,
      is_recurring = excluded.is_recurring,
      is_one_time = excluded.is_one_time
    WHERE merchant_rules.learned_from_user = 0
  `);
  for (const r of defaultRules) {
    insertRule.run(r.pattern, r.merchant, getCatId(r.slug), r.rec, r.one_time || 0);
  }

  const txCount = db.prepare('SELECT COUNT(*) as cnt FROM transactions').get().cnt;
  if (txCount === 0) {
    seedDemoTransactions();
  }
}

function seedDemoTransactions() {
  const getCatId = (slug) => db.prepare('SELECT id FROM categories WHERE slug = ?').get(slug).id;
  const insertTx = db.prepare(`
    INSERT OR IGNORE INTO transactions
    (tx_date, merchant, raw_description, amount, type, category_id, member, account_name, is_recurring, is_one_time, source, tx_hash, notes, is_demo)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
  `);
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth();

  for (let offset = 5; offset >= 0; offset--) {
    const d = new Date(currentYear, currentMonth - offset, 1);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const monthPrefix = `${yyyy}-${mm}`;
    const trendIndex = 5 - offset;
    const amazonMultiplier = 1 + trendIndex * 0.08;
    const groceryMultiplier = 1 + trendIndex * 0.04;

    const monthlyTxs = [
      { day: '01', merchant: `Acme Tech Payroll (${PARTNER_1_NAME})`, raw: 'ACME TECH PAYROLL DIRECT DEP', amount: 2650.00, type: 'income', slug: 'income', member: 'Partner 1', acct: 'Primary Checking (...1001)', rec: 1 },
      { day: '02', merchant: `Metro Health Payroll (${PARTNER_2_NAME})`, raw: 'METRO HEALTH PAYROLL DIRECT DEP', amount: 1920.00, type: 'income', slug: 'income', member: 'Partner 2', acct: 'Primary Checking (...1001)', rec: 1 },
      { day: '15', merchant: `Acme Tech Payroll (${PARTNER_1_NAME})`, raw: 'ACME TECH PAYROLL DIRECT DEP', amount: 2650.00, type: 'income', slug: 'income', member: 'Partner 1', acct: 'Primary Checking (...1001)', rec: 1 },
      { day: '16', merchant: `Metro Health Payroll (${PARTNER_2_NAME})`, raw: 'METRO HEALTH PAYROLL DIRECT DEP', amount: 1880.00, type: 'income', slug: 'income', member: 'Partner 2', acct: 'Primary Checking (...1001)', rec: 1 },
      { day: '01', merchant: 'HomeLend Mortgage', raw: 'HOMELEND MORTGAGE MONTHLY PMT', amount: 2150.00, type: 'expense', slug: 'mortgage', member: 'Joint', acct: 'Primary Checking (...1001)', rec: 1 },
      { day: '02', merchant: 'Sunny Days Childcare', raw: 'SUNNY DAYS CHILDCARE TUITION', amount: 2100.00, type: 'expense', slug: 'daycare', member: 'Joint', acct: 'Primary Checking (...1001)', rec: 1 },
      { day: '05', merchant: 'Auto Credit Union Loan', raw: 'AUTO CREDIT UNION LOAN PMT', amount: 465.00, type: 'expense', slug: 'car_payment', member: 'Joint', acct: 'Primary Checking (...1001)', rec: 1 },
      { day: '07', merchant: 'Dept of Education Student Loan', raw: 'DEPT EDUCATION STUDENT LN', amount: 245.00, type: 'expense', slug: 'student_loans', member: 'Partner 2', acct: 'Primary Checking (...1001)', rec: 1 },
      { day: '08', merchant: 'State Farm Insurance', raw: 'STATE FARM INS AUTO & HOME', amount: 345.00, type: 'expense', slug: 'insurance', member: 'Joint', acct: 'Primary Checking (...1001)', rec: 1 },
      { day: '09', merchant: 'City Water & Sewer', raw: 'CITY WATER UTILITY AUTOPAY', amount: 78.50, type: 'expense', slug: 'utilities', member: 'Joint', acct: 'Primary Checking (...1001)', rec: 1 },
      { day: '14', merchant: 'Metro Electric & Gas', raw: 'METRO ELECTRIC & GAS BILLPAY', amount: 162.40, type: 'expense', slug: 'utilities', member: 'Joint', acct: 'Primary Checking (...1001)', rec: 1 },
      { day: '21', merchant: 'FiberNet Internet', raw: 'FIBERNET INTERNET MONTHLY', amount: 79.99, type: 'expense', slug: 'utilities', member: 'Joint', acct: 'Primary Checking (...1001)', rec: 1 },
      { day: '18', merchant: 'Spotify Duo/Family', raw: 'SPOTIFY FAMILY PLAN', amount: 16.99, type: 'expense', slug: 'subscriptions', member: 'Joint', acct: 'Household Credit Card', rec: 1 },
      { day: '20', merchant: 'Netflix', raw: 'NETFLIX MONTHLY STREAMING', amount: 22.99, type: 'expense', slug: 'subscriptions', member: 'Joint', acct: 'Household Credit Card', rec: 1 },
      { day: '06', merchant: 'Costco Wholesale', raw: `COSTCO WHSE #0412 ${mm}/06`, amount: Number((245 + (trendIndex % 2) * 30).toFixed(2)), type: 'expense', slug: 'costco', member: 'Joint', acct: 'Household Credit Card', rec: 0 },
      { day: '20', merchant: 'Costco Wholesale', raw: `COSTCO WHSE #0412 ${mm}/20`, amount: Number((260 + (trendIndex % 3) * 24).toFixed(2)), type: 'expense', slug: 'costco', member: 'Partner 2', acct: 'Household Credit Card', rec: 0 },
      { day: '03', merchant: 'Kroger', raw: `KROGER #102 GROCERY ${mm}/03`, amount: Number((148 * groceryMultiplier).toFixed(2)), type: 'expense', slug: 'kroger', member: 'Partner 2', acct: 'Household Credit Card', rec: 0 },
      { day: '11', merchant: 'ALDI', raw: `ALDI STORE #44 ${mm}/11`, amount: Number((92 * groceryMultiplier).toFixed(2)), type: 'expense', slug: 'kroger', member: 'Joint', acct: 'Household Credit Card', rec: 0 },
      { day: '17', merchant: 'Kroger', raw: `KROGER #102 GROCERY ${mm}/17`, amount: Number((156 * groceryMultiplier).toFixed(2)), type: 'expense', slug: 'kroger', member: 'Partner 1', acct: 'Household Credit Card', rec: 0 },
      { day: '24', merchant: "Trader Joe's", raw: `TRADER JOE #205 ${mm}/24`, amount: Number((114 * groceryMultiplier).toFixed(2)), type: 'expense', slug: 'kroger', member: 'Partner 2', acct: 'Household Credit Card', rec: 0 },
      { day: '04', merchant: 'Amazon Marketplace', raw: `AMZN MKTP US*${offset}A12B`, amount: Number((58.50 * amazonMultiplier).toFixed(2)), type: 'expense', slug: 'amazon', member: 'Partner 2', acct: 'Household Credit Card', rec: 0 },
      { day: '10', merchant: 'Amazon.com', raw: `AMAZON.COM*${offset}C99D SUBSCRIBE SAVE`, amount: Number((96.20 * amazonMultiplier).toFixed(2)), type: 'expense', slug: 'amazon', member: 'Joint', acct: 'Household Credit Card', rec: 1 },
      { day: '19', merchant: 'Amazon Marketplace', raw: `AMZN MKTP US*${offset}K71P`, amount: Number((74.30 * amazonMultiplier).toFixed(2)), type: 'expense', slug: 'amazon', member: 'Partner 1', acct: 'Household Credit Card', rec: 0 },
      { day: '12', merchant: 'Chipotle Mexican Grill', raw: `CHIPOTLE ONLINE ${mm}/12`, amount: 42.80, type: 'expense', slug: 'dining', member: 'Joint', acct: 'Household Credit Card', rec: 0 },
      { day: '22', merchant: 'Starbucks', raw: `STARBUCKS STORE #104 ${mm}/22`, amount: 18.45, type: 'expense', slug: 'dining', member: 'Partner 1', acct: 'Household Credit Card', rec: 0 },
      { day: '25', merchant: 'Chewy (Pet Supplies)', raw: 'CHEWY.COM AUTOSHIP', amount: 74.50, type: 'expense', slug: 'pets', member: 'Joint', acct: 'Household Credit Card', rec: 1 },
      { day: '23', merchant: 'BrightClean House Cleaning', raw: 'BRIGHTCLEAN HOUSE CLEANING SERVICE', amount: 220.00, type: 'expense', slug: 'household', member: 'Joint', acct: 'Primary Checking (...1001)', rec: 1 },
      { day: '26', merchant: 'High-Yield Savings Transfer', raw: 'SUMMIT SAVINGS MONTHLY TRANSFER', amount: 1200.00, type: 'transfer', slug: 'savings_transfer', member: 'Joint', acct: 'Primary Checking (...1001)', rec: 1 },
      { day: '27', merchant: 'Vanguard Custodial Transfer', raw: 'VANGUARD CUSTODIAL KIDS 529', amount: 300.00, type: 'transfer', slug: 'savings_transfer', member: 'Joint', acct: 'Primary Checking (...1001)', rec: 1 },
      { day: '28', merchant: 'Household Credit Card Payment', raw: 'CREDIT CARD AUTOPAY TRANSFER', amount: 1650.00, type: 'transfer', slug: 'cc_payment', member: 'Joint', acct: 'Primary Checking (...1001)', rec: 0 }
    ];

    if (offset === 2) {
      monthlyTxs.push({
        day: '15',
        merchant: 'Pottery Barn',
        raw: 'POTTERY BARN HOME FURNISHINGS',
        amount: 1240.00,
        type: 'expense',
        slug: 'household',
        member: 'Joint',
        acct: 'Household Credit Card',
        rec: 0,
        oneTime: 1,
        notes: 'Demo One-Time Furniture Purchase'
      });
    }

    for (const item of monthlyTxs) {
      const txDate = `${monthPrefix}-${item.day}`;
      const hash = computeTxHash(txDate, `${item.raw}_${txDate}`, item.amount);
      insertTx.run(
        txDate,
        item.merchant,
        item.raw,
        item.amount,
        item.type,
        getCatId(item.slug),
        item.member,
        item.acct,
        item.rec,
        item.oneTime ? 1 : 0,
        'demo_seed',
        hash,
        item.notes || ''
      );
    }
  }
}

module.exports = {
  db,
  initDb,
  repairStatementTransactions,
  hashPassword,
  verifyPassword,
  computeTxHash,
  ALLOWED_HOUSEHOLD_EMAILS,
  PARTNER_1_NAME,
  PARTNER_2_NAME,
  HOUSEHOLD_NAME
};
