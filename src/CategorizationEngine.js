const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { db, computeTxHash, PARTNER_1_NAME, PARTNER_2_NAME } = require('./db');

class CategorizationEngine {
  static getAllRules() {
    return db.prepare(`
      SELECT r.*, c.name as category_name, c.slug as category_slug, c.icon as category_icon, c.color as category_color, c.is_transfer as category_is_transfer
      FROM merchant_rules r
      JOIN categories c ON c.id = r.category_id
      ORDER BY r.learned_from_user DESC, LENGTH(r.pattern) DESC
    `).all();
  }

  static isCreditCardPayoffCredit(rawDesc) {
    const s = String(rawDesc || '').trim();
    if (!s) return false;
    if (/WEB ID:|ENDING IN \d{4}/i.test(s)) return false;
    return /PAYMENT\s*[-,]?\s*THANK YOU|THANK YOU FOR YOUR PAYMENT|AUTOMATIC PAYMENT|AUTOPAY\s*(PAYMENT|PYMT|PMT)|ONLINE\s*(PAYMENT|PYMT|PMT)\s*(THANK YOU|AUTH)|CAPITAL ONE\s+(MOBILE|ONLINE|AUTOPAY|MEMBER)\s+(PYMT|PMT)/i.test(s);
  }

  static detectStatementAccount(fullText = '', filename = '') {
    const combined = `${filename}\n${fullText.slice(0, 4000)}`;
    if (/TOTAL CHECKING|CHECKING SUMMARY|PRIMARY CHECKING/i.test(combined)) {
      return 'Primary Checking';
    }
    if (/CHASE CARD|SAPPHIRE|FREEDOM UNLIMITED|CHASE CREDIT/i.test(combined)) {
      return 'Chase Credit Card';
    }
    if (/CAPITAL ONE|QUICKSILVER|VENTURE|SAVOR/i.test(combined)) {
      return 'Capital One Credit Card';
    }
    if (/COSTCO.*VISA|CITI/i.test(combined)) {
      return 'Costco Visa';
    }
    return 'Primary Checking';
  }

  static categorizeDescription(rawDescription, amount = 0, typeHint = null) {
    const descUpper = String(rawDescription || '').toUpperCase().replace(/\s+/g, ' ').trim();
    const amt = Math.abs(Number(amount || 0));
    const rules = this.getAllRules();
    for (const rule of rules) {
      const rulePatternNorm = String(rule.pattern || '').toUpperCase().replace(/\s+/g, ' ').trim();
      if (rulePatternNorm === 'KROGER' && /KROGER\s+FUEL/i.test(descUpper)) continue;
      if (rulePatternNorm === 'SUNNY DAYS CHILDCARE' && descUpper.includes(rulePatternNorm) && amt > 0 && amt < 600) {
        return {
          merchant: 'Sunny Days Childcare (Extra Days)',
          category_id: rule.category_id,
          category_name: rule.category_name,
          is_recurring: 0,
          is_one_time: 0,
          spread_months: 1,
          type: 'expense',
          confidence: 0.98,
          matched_rule: rule.pattern
        };
      }
      if (rulePatternNorm && descUpper.includes(rulePatternNorm)) {
        const isIncome = rule.category_slug === 'income';
        const isTransfer = Boolean(rule.category_is_transfer) || rule.category_slug === 'cc_payment' || rule.category_slug === 'savings_transfer';
        return {
          merchant: this.canonicalizeVendorName(rule.normalized_merchant, rawDescription),
          category_id: rule.category_id,
          category_name: rule.category_name,
          is_recurring: rule.is_recurring,
          is_one_time: Number(rule.is_one_time || 0),
          spread_months: (rule.category_slug === 'insurance' && amt >= 600) ? 6 : 1,
          type: isIncome ? 'income' : (isTransfer ? 'transfer' : (typeHint || 'expense')),
          confidence: rule.confidence,
          matched_rule: rule.pattern
        };
      }
    }

    const getCat = (slug) => {
      const c = db.prepare('SELECT id, name FROM categories WHERE slug = ?').get(slug);
      return c || db.prepare("SELECT id, name FROM categories WHERE slug = 'household'").get();
    };
    const cleanMerchant = this.cleanMerchantName(rawDescription);

    if (/PAYROLL|DIRECT DEP|SALARY|ACME TECH|METRO HEALTH|DEPOSIT\s+\d/i.test(descUpper) || typeHint === 'income') {
      const c = getCat('income');
      return { merchant: cleanMerchant, category_id: c.id, category_name: c.name, is_recurring: 1, is_one_time: 0, type: 'income', confidence: 0.90 };
    }
    if (/SUNNY\s+DAYS|DAYCARE|CHILDCARE|MONTESSORI|NURSERY|KINDERCAR|GODDARD\s+SCHOOL|PRIMROSE\s+SCHOOL|BRIGHT\s+HORIZONS|TUITION\s+EXPRESS/i.test(descUpper)) {
      const c = getCat('daycare');
      const isExtra = amt > 0 && amt < 600;
      const mName = /SUNNY\s+DAYS/i.test(descUpper)
        ? (isExtra ? 'Sunny Days Childcare (Extra Days)' : 'Sunny Days Childcare')
        : cleanMerchant;
      return { merchant: mName, category_id: c.id, category_name: c.name, is_recurring: isExtra ? 0 : 1, is_one_time: 0, type: 'expense', confidence: 0.95 };
    }
    if (/HOMELEND|MORTGAGE|ESCROW|HOA|HOME LOAN/i.test(descUpper)) {
      const c = getCat('mortgage');
      return { merchant: /HOMELEND/i.test(descUpper) ? 'HomeLend Mortgage' : cleanMerchant, category_id: c.id, category_name: c.name, is_recurring: 1, is_one_time: 0, type: 'expense', confidence: 0.95 };
    }
    if (/SUMMIT SAVINGS|HIGH-YIELD SAVINGS|360 PERFORMANCE SAVINGS|FID BKG SVC|FIDELITY|MONEYLINE|VANGUARD|SCHWAB/i.test(descUpper)) {
      const c = getCat('savings_transfer');
      const mName = /SUMMIT|HIGH-YIELD|360 PERFORMANCE/i.test(descUpper) ? 'High-Yield Savings Transfer' : 'Brokerage Investment Transfer';
      return { merchant: mName, category_id: c.id, category_name: c.name, is_recurring: 1, is_one_time: 0, type: 'transfer', confidence: 0.95 };
    }
    if (/DEPT EDUCATION|STUDENT LN|LNPYMT|NELNET|MOHELA|AIDVANTAGE|GREAT LAKES|EDFINANCIAL/i.test(descUpper)) {
      const c = getCat('student_loans');
      const mName = /DEPT EDUCATION/i.test(descUpper) ? 'Dept of Education Student Loan' : cleanMerchant;
      return { merchant: mName, category_id: c.id, category_name: c.name, is_recurring: 1, is_one_time: 0, type: 'expense', confidence: 0.95 };
    }
    if (/POTTERY\s*BARN|PBTEEN|POTTERYBARN|WEST\s*ELM|WILLIAMS-?\s*SONOMA|CRATE\s*&\s*BARREL|ARHAUS|ASHLEY\s*FURNITURE|LA-?Z-?BOY|RESTORATION\s*HARDWARE|WAYFAIR|IKEA\b/i.test(descUpper)) {
      const c = getCat('household');
      let mName = cleanMerchant;
      if (/POTTERY\s*BARN|PBTEEN|POTTERYBARN/i.test(descUpper)) mName = 'Pottery Barn';
      else if (/WEST\s*ELM/i.test(descUpper)) mName = 'West Elm';
      else if (/CRATE\s*&\s*BARREL/i.test(descUpper)) mName = 'Crate & Barrel';
      return { merchant: mName, category_id: c.id, category_name: c.name, is_recurring: 0, is_one_time: 1, type: 'expense', confidence: 0.95 };
    }
    if (/WALT\s*DISNEY|DISNEY\s*RESORT|DISNEY\s*WORLD|DISNEYLAND|DISNEY\s*CRUISE|\bWDW\b|UNIVERSAL\s*STUDIOS|AIRBNB|VRBO|EXPEDIA|BOOKING\.COM|MARRIOTT|HILTON|HYATT|SOUTHWEST\s*AIR|DELTA\s*AIR|UNITED\s*AIR|AMERICAN\s*AIR|ROYAL\s*CARIBBEAN|CARNIVAL\s*CRUISE/i.test(descUpper) || (/DISNEY/i.test(descUpper) && amt > 35)) {
      const c = getCat('household');
      const mName = /DISNEY|\bWDW\b/i.test(descUpper) ? 'Disney Vacation' : cleanMerchant;
      return { merchant: mName, category_id: c.id, category_name: c.name, is_recurring: 0, is_one_time: 1, type: 'expense', confidence: 0.95 };
    }
    if (/CHEWY|PET SUPPLIES PLUS|PETSMART|PETCO|VETERINAR|ANIMAL HOSP|\bVET\b|BANFIELD|VCA ANIMAL|BARKBOX|DOGGY|KENNEL/i.test(descUpper)) {
      const c = getCat('pets');
      return { merchant: cleanMerchant, category_id: c.id, category_name: c.name, is_recurring: /CHEWY/i.test(descUpper) ? 1 : 0, is_one_time: amt >= 350 ? 1 : 0, type: 'expense', confidence: 0.92 };
    }
    if (/CAPITAL ONE\s+(MOBILE|ONLINE|AUTOPAY|CRCARD)\s*(PMT|PYMT|PAYMENT)|PAYMENT TO CHASE CARD|CHASE CREDIT CARD|CREDIT CARD AUTOPAY/i.test(descUpper)) {
      const c = getCat('cc_payment');
      return { merchant: /CHASE CARD/i.test(descUpper) ? 'Chase Credit Card Payment' : (/CAPITAL ONE/i.test(descUpper) ? 'Capital One Card Payment' : 'Household Credit Card Payment'), category_id: c.id, category_name: c.name, is_recurring: 0, is_one_time: 0, type: 'transfer', confidence: 0.95 };
    }
    if (/AMZN|AMAZON|PRIME/i.test(descUpper)) {
      const c = getCat('amazon');
      return { merchant: 'Amazon', category_id: c.id, category_name: c.name, is_recurring: 0, is_one_time: 0, type: 'expense', confidence: 0.95 };
    }
    if (/COSTCO/i.test(descUpper)) {
      const c = getCat('costco');
      return { merchant: /COSTCO\s+GAS/i.test(descUpper) ? 'Costco Gas' : 'Costco Wholesale', category_id: c.id, category_name: c.name, is_recurring: 0, is_one_time: 0, type: 'expense', confidence: 0.95 };
    }
    if (/KROGER\s+FUEL|LOVE'S|MARATHON|SHELL\b|SUNOCO|SPEEDWAY|EXXON|BP\b|CHEVRON|SHEETZ|GETGO|ROCK AUTO|ADVANCE AUTO|AUTOZONE|O'REILLY|AUTO CREDIT|AUTO|TOYOTA|HONDA|FORD|SUBARU|NISSAN|TESLA|HYUNDAI|CHEVROLET/i.test(descUpper)) {
      const c = getCat('car_payment');
      let mName = cleanMerchant;
      if (/KROGER\s+FUEL/i.test(descUpper)) mName = 'Kroger Fuel Center';
      else if (/ROCK AUTO/i.test(descUpper)) mName = 'RockAuto Parts';
      else if (/ADVANCE AUTO/i.test(descUpper)) mName = 'Advance Auto Parts';
      const isMajorRepair = (/ROCK AUTO|FIRESTONE|GOODYEAR|DISCOUNT\s*TIRE|SAFELITE/i.test(descUpper) && amt >= 200) || (amt >= 400 && !/LOAN|FINANCE|CREDIT UNION/i.test(descUpper));
      return { merchant: mName, category_id: c.id, category_name: c.name, is_recurring: /LOAN|FINANCE|CREDIT UNION/i.test(descUpper) ? 1 : 0, is_one_time: isMajorRepair ? 1 : 0, type: 'expense', confidence: 0.88 };
    }
    if (/KROGER|GROCERY|MARKET|SUPERMARKET|SAFEWAY|HEB|WEGMANS|MEIJER|SPROUTS|ALDI|TRADER JOE|WHOLE FOODS|PUBLIX/i.test(descUpper)) {
      const c = getCat('kroger');
      let mName = cleanMerchant;
      if (/\bALDI\b/i.test(descUpper)) mName = 'ALDI';
      else if (/KROGER/i.test(descUpper)) mName = 'Kroger';
      else if (/TRADER JOE/i.test(descUpper)) mName = "Trader Joe's";
      return { merchant: mName, category_id: c.id, category_name: c.name, is_recurring: 0, is_one_time: 0, type: 'expense', confidence: 0.90 };
    }
    if (/WEBXFR\s*P2P|ITEM\s+RETURNED\s+STOP\s+PAYMENT|STOP\s+PAYMENT\s+REVERSAL/i.test(descUpper)) {
      const c = getCat('savings_transfer');
      const mName = /STOP\s+PAYMENT/i.test(descUpper) ? 'Returned Item / Stop Payment' : 'Internal P2P / Bank Transfer';
      return { merchant: mName, category_id: c.id, category_name: c.name, is_recurring: 0, is_one_time: 0, type: 'transfer', confidence: 0.94 };
    }
    if (/AMERICAN\s*FAMILY|AMFAM|INSURANCE|INSUR|GEICO|PROGRESSIVE|STATE FARM|ALLSTATE|MUTUAL/i.test(descUpper)) {
      const c = getCat('insurance');
      return { merchant: cleanMerchant, category_id: c.id, category_name: c.name, is_recurring: 1, is_one_time: 0, spread_months: amt >= 600 ? 6 : 1, type: 'expense', confidence: 0.92 };
    }
    if (/ELECTRIC|ENERGY|POWER|WATER|GAS BILL|INTERNET|FIBER|WIRELESS|TMOBILE|VERIZON|\bATT\b/i.test(descUpper)) {
      const c = getCat('utilities');
      return { merchant: cleanMerchant, category_id: c.id, category_name: c.name, is_recurring: 1, is_one_time: 0, type: 'expense', confidence: 0.90 };
    }
    if (/SPOTIFY|NETFLIX|DISNEY|HULU|YOUTUBE|APPLE\.COM\/BILL|STEAM PURCHASE|PLAYSTATION|XBOX|NINTENDO/i.test(descUpper)) {
      const c = getCat('subscriptions');
      let mName = cleanMerchant;
      if (/SPOTIFY/i.test(descUpper)) mName = 'Spotify';
      else if (/STEAM PURCHASE/i.test(descUpper)) mName = 'Steam Games';
      return { merchant: mName, category_id: c.id, category_name: c.name, is_recurring: /STEAM/i.test(descUpper) ? 0 : 1, is_one_time: 0, type: 'expense', confidence: 0.90 };
    }
    if (/CHIPOTLE|CHICK-FIL-A|PANERA|STARBUCKS|DUNKIN|WENDY'S|MCDONALD|TACO BELL|CAFE|COFFEE|PIZZA|GRILL|BURGER|RESTAURANT|TACOS|SUSHI|BISTRO|DINER|BAKERY|BBQ|DOORDASH|UBEREATS|GRUBHUB/i.test(descUpper)) {
      const c = getCat('dining');
      return { merchant: cleanMerchant, category_id: c.id, category_name: c.name, is_recurring: 0, is_one_time: 0, type: 'expense', confidence: 0.88 };
    }
    if (/PHARMACY|CVS|WALGREENS|DOCTOR|DENTAL|CLINIC|HOSPITAL|MEDICAL|OPTOM|PEDIATRIC/i.test(descUpper)) {
      const c = getCat('healthcare');
      return { merchant: cleanMerchant, category_id: c.id, category_name: c.name, is_recurring: 0, is_one_time: amt >= 300 ? 1 : 0, type: 'expense', confidence: 0.88 };
    }

    const fallback = getCat('household');
    const isLargeOneTime = !/CLEANING|STUDENT LN|LNPYMT/i.test(descUpper) && amt >= 500;
    return {
      merchant: cleanMerchant,
      category_id: fallback.id,
      category_name: fallback.name,
      is_recurring: /CLEANING|STUDENT LN|LNPYMT/i.test(descUpper) ? 1 : 0,
      is_one_time: isLargeOneTime ? 1 : 0,
      type: typeHint || 'expense',
      confidence: 0.75
    };
  }

  static canonicalizeVendorName(merchant = '', rawDesc = '') {
    const mRaw = String(merchant || '').trim();
    const u = `${mRaw} ${rawDesc || ''}`.toUpperCase().replace(/\s+/g, ' ').trim();
    if (!u) return 'Unknown Merchant';
    if (/ACME TECH/i.test(u)) return `Acme Tech Payroll (${PARTNER_1_NAME})`;
    if (/METRO HEALTH/i.test(u)) return `Metro Health Payroll (${PARTNER_2_NAME})`;
    if (/REMOTE ONLINE DEPOSIT|CHECK\s*\/\s*MOBILE DEPOSIT|\bDEPOSIT\s+\d{4,}/i.test(u)) return 'Remote Online Deposit (Check)';
    if (/CAPITAL ONE\s+(MOBILE|ONLINE|AUTOPAY|CRCARD)\s*(PMT|PYMT|PAYMENT)|CAPITAL ONE CARD PAYMENT/i.test(u)) return 'Capital One Card Payment';
    if (/PAYMENT TO CHASE CARD|CHASE CREDIT CARD PAYMENT/i.test(u)) return 'Chase Credit Card Payment';
    if (/CREDIT CARD AUTOPAY|HOUSEHOLD CREDIT CARD PAYMENT/i.test(u)) return 'Household Credit Card Payment';
    if (/SUMMIT SAVINGS|HIGH-YIELD SAVINGS|360 PERFORMANCE SAVINGS/i.test(u)) return 'High-Yield Savings Transfer';
    if (/VANGUARD CUSTODIAL/i.test(u)) return 'Vanguard Custodial Transfer';
    if (/FID BKG SVC|FIDELITY|MONEYLINE/i.test(u)) return 'Fidelity Brokerage Transfer';
    if (/SUNNY\s*DAYS\s*CHILDCARE/i.test(u)) return 'Sunny Days Childcare';
    if (/HOMELEND\s*MORTGAGE/i.test(u)) return 'HomeLend Mortgage';
    if (/BRIGHTCLEAN/i.test(u)) return 'BrightClean House Cleaning';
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
    if (/ROCK\s*AUTO/i.test(u)) return 'RockAuto Parts';
    if (/ADVANCE AUTO/i.test(u)) return 'Advance Auto Parts';
    if (/AMERICAN\s*FAMILY|AMFAM/i.test(u)) return 'American Family Insurance';
    if (/WEBXFR\s*P2P/i.test(u)) return 'Internal P2P / Bank Transfer';
    if (/ITEM\s+RETURNED\s+STOP\s+PAYMENT/i.test(u)) return 'Returned Item / Stop Payment';
    if (/DEPT EDUCATION/i.test(u)) return 'Dept of Education Student Loan';
    if (/ATT\s+PAYMENT|\bAT&T\b|AT&T FIBER/i.test(u)) return 'AT&T Fiber / Wireless';
    if (/CHEWY\.COM|\bCHEWY\b/i.test(u)) return 'Chewy (Pet Supplies)';
    if (/\bPETSMART\b/i.test(u)) return 'PetSmart';
    if (/\bPETCO\b/i.test(u)) return 'Petco';
    if (/\bBEST BUY\b/i.test(u)) return 'Best Buy';
    if (/HOME DEPOT/i.test(u)) return 'The Home Depot';
    if (/\bLOWE'?S\b/i.test(u)) return "Lowe's";
    if (/\bVENMO\b/i.test(u)) return 'Venmo';
    if (/\bSPOTIFY\b/i.test(u)) return 'Spotify';
    if (/APPLE\.COM\/BILL|APPLE ICLOUD/i.test(u)) return 'Apple iCloud & Subscriptions';
    if (/\bNETFLIX\b/i.test(u)) return 'Netflix';
    if (/\bCHIPOTLE\b/i.test(u)) return 'Chipotle';
    if (/CHICK-?FIL-?A/i.test(u)) return 'Chick-fil-A';
    if (/\bSTARBUCKS\b/i.test(u)) return 'Starbucks';
    if (/\bPANERA\b/i.test(u)) return 'Panera Bread';
    if (/\bCVS\b/i.test(u)) return 'CVS Pharmacy';
    if (/\bWALGREENS\b/i.test(u)) return 'Walgreens';
    if (mRaw) {
      return mRaw
        .replace(/\.com\b/gi, '')
        .replace(/\s+#?\d+\s*$/g, '')
        .replace(/\s+/g, ' ')
        .trim() || mRaw;
    }
    return 'Unknown Merchant';
  }

  static cleanMerchantName(raw) {
    if (!raw) return 'Unknown Merchant';
    const canonical = this.canonicalizeVendorName('', raw);
    if (canonical !== 'Unknown Merchant') return canonical;
    let s = String(raw)
      .replace(/\b(PPD ID|WEB ID|TRANSACTION#|REFERENCE#)\s*:?\s*[A-Za-z0-9]+/gi, '')
      .replace(/\b(TST|SQ|PY|SP|WL|SSP|PMT)\s*\*/gi, '')
      .replace(/\bT-\d{3,5}\b/gi, '')
      .replace(/#[0-9A-Za-z-]+/g, '')
      .replace(/\b\d{2}\/\d{2}(\/\d{2,4})?\b/g, '')
      .replace(/\b\d{3}-\d{3}-?\d{4}\b/g, '')
      .replace(/\s+\b(AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY)\b\s*$/gi, '')
      .replace(/\b[A-Z0-9]{9,}\b/gi, '')
      .replace(/\.com\b/gi, '')
      .replace(/\s+\d+\s*$/g, '')
      .replace(/[*_]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!s) s = String(raw).trim();
    return s
      .toLowerCase()
      .replace(/\b\w/g, (l) => l.toUpperCase())
      .slice(0, 44);
  }

  static learnMerchantRule(rawDescription, normalizedMerchant, categoryId, isRecurring = 0, isOneTime = 0) {
    const GENERIC_STOP_PATTERNS = new Set([
      'POS DEBIT', 'DEBIT CARD', 'DEBIT CARD PURCHASE', 'POS DEBIT CARD', 'POS DEBIT CARD PURCHASE',
      'CHECKCARD', 'ACH DEBIT', 'ACH CREDIT', 'ONLINE PAYMENT', 'PAYMENT', 'PURCHASE',
      'ZELLE', 'ZELLE PAYMENT', 'ZELLE PAYMENT TO', 'ZELLE PAYMENT FROM', 'ORIG CO NAME', 'TRANSFER', 'WITHDRAWAL'
    ]);
    let pattern = String(rawDescription || normalizedMerchant || '')
      .toUpperCase()
      .replace(/^(?:POS\s+)?DEBIT\s+CARD\s+(?:PURCHASE\s+)?/i, '')
      .replace(/^CHECKCARD\s+\d*\s*/i, '')
      .replace(/^PURCHASE\s+AUTHORIZED\s+ON\s+\d{2}\/\d{2}\s*/i, '')
      .replace(/^ORIG\s+CO\s+NAME:\s*/i, '')
      .replace(/^ACH\s+(?:DEBIT|CREDIT)\s*/i, '')
      .replace(/\b(PPD ID|WEB ID|TRANSACTION#|REFERENCE#)\s*:?\s*[A-Za-z0-9]+/gi, '')
      .replace(/#[0-9A-Za-z-]+/g, '')
      .replace(/\*[0-9A-Za-z]+/g, '')
      .replace(/\d{3,}/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (pattern.length < 4 || GENERIC_STOP_PATTERNS.has(pattern)) {
      pattern = String(normalizedMerchant || '').toUpperCase().trim();
    }
    pattern = pattern.slice(0, 28).trim();
    if (!pattern || pattern.length < 3 || GENERIC_STOP_PATTERNS.has(pattern)) return null;
    const recFlag = isOneTime ? 0 : (isRecurring ? 1 : 0);
    const oneTimeFlag = isOneTime ? 1 : 0;
    db.prepare(`
      INSERT INTO merchant_rules (pattern, normalized_merchant, category_id, is_recurring, is_one_time, confidence, learned_from_user)
      VALUES (?, ?, ?, ?, ?, 1.0, 1)
      ON CONFLICT(pattern) DO UPDATE SET
        normalized_merchant = excluded.normalized_merchant,
        category_id = excluded.category_id,
        is_recurring = excluded.is_recurring,
        is_one_time = excluded.is_one_time,
        confidence = 1.0,
        learned_from_user = 1
    `).run(pattern, normalizedMerchant, categoryId, recFlag, oneTimeFlag);
    const catObj = db.prepare('SELECT is_income, is_transfer FROM categories WHERE id = ?').get(categoryId);
    const txType = catObj?.is_income ? 'income' : (catObj?.is_transfer ? 'transfer' : 'expense');
    const escapedLike = pattern.replace(/[\\%_]/g, '\\$&');
    const updated = db.prepare(`
      UPDATE transactions
      SET category_id = ?, merchant = ?, is_recurring = ?, is_one_time = ?, type = ?
      WHERE UPPER(raw_description) LIKE ? ESCAPE '\\' OR UPPER(merchant) = ?
    `).run(
      categoryId,
      normalizedMerchant,
      recFlag,
      oneTimeFlag,
      txType,
      `%${escapedLike}%`,
      String(normalizedMerchant).toUpperCase()
    );
    return { pattern, updatedChanges: updated.changes, retroactively_updated: updated.changes };
  }

  static normalizeDatabaseVendors() {
    try {
      const ccCat = db.prepare("SELECT id FROM categories WHERE slug = 'cc_payment'").get();
      const incCat = db.prepare("SELECT id FROM categories WHERE slug = 'income'").get();
      const allRows = db.prepare('SELECT id, merchant, raw_description, category_id, type, is_recurring, is_one_time FROM transactions').all();
      const updMerchant = db.prepare('UPDATE transactions SET merchant = ? WHERE id = ?');
      const updFull = db.prepare('UPDATE transactions SET merchant = ?, category_id = ?, type = ?, is_recurring = ?, is_one_time = ? WHERE id = ?');
      db.exec('BEGIN');
      try {
        for (const r of allRows) {
          const u = `${r.merchant || ''} ${r.raw_description || ''}`.toUpperCase();
          const canon = this.canonicalizeVendorName(r.merchant, r.raw_description);
          if (ccCat && /CAPITAL ONE\s+(MOBILE|ONLINE|AUTOPAY|CRCARD)\s*(PMT|PYMT|PAYMENT)|CAPITAL ONE CARD PAYMENT/i.test(u)) {
            if (r.merchant !== 'Capital One Card Payment' || r.category_id !== ccCat.id || r.type !== 'transfer' || r.is_one_time !== 0) {
              updFull.run('Capital One Card Payment', ccCat.id, 'transfer', 0, 0, r.id);
            }
            continue;
          }
          if (incCat && /REMOTE ONLINE DEPOSIT|CHECK\s*\/\s*MOBILE DEPOSIT|\bDEPOSIT\s+\d{4,}/i.test(u)) {
            if (r.merchant !== 'Remote Online Deposit (Check)' || r.category_id !== incCat.id || r.type !== 'income' || r.is_one_time !== 0) {
              updFull.run('Remote Online Deposit (Check)', incCat.id, 'income', 0, 0, r.id);
            }
            continue;
          }
          if (canon && canon !== 'Unknown Merchant' && r.merchant !== canon) {
            updMerchant.run(canon, r.id);
          }
        }
        const allRules = db.prepare('SELECT id, pattern, normalized_merchant FROM merchant_rules').all();
        const updRule = db.prepare('UPDATE merchant_rules SET normalized_merchant = ? WHERE id = ?');
        for (const rl of allRules) {
          const canonRule = this.canonicalizeVendorName(rl.normalized_merchant, rl.pattern);
          if (canonRule && canonRule !== 'Unknown Merchant' && rl.normalized_merchant !== canonRule) {
            updRule.run(canonRule, rl.id);
          }
        }
        db.exec('COMMIT');
      } catch (txErr) {
        try { db.exec('ROLLBACK'); } catch {}
        throw txErr;
      }
    } catch (err) {
      console.warn('normalizeDatabaseVendors warning:', err.message);
    }
  }

  static getVendorDirectory() {
    this.normalizeDatabaseVendors();
    const txs = db.prepare(`
      SELECT t.*, c.name as category_name, c.slug as category_slug, c.icon as category_icon, c.color as category_color
      FROM transactions t
      JOIN categories c ON c.id = t.category_id
      ORDER BY t.tx_date DESC, t.id DESC
    `).all();
    const rules = this.getAllRules();
    const vendorMap = new Map();
    for (const tx of txs) {
      const canonicalMerchant = this.canonicalizeVendorName(tx.merchant, tx.raw_description);
      const key = String(canonicalMerchant || 'Unknown').trim().toUpperCase();
      if (!vendorMap.has(key)) {
        const matchingRule = rules.find(r =>
          String(r.normalized_merchant || '').trim().toUpperCase() === key ||
          String(tx.raw_description || '').toUpperCase().includes(String(r.pattern || '').toUpperCase())
        );
        const pat = matchingRule ? matchingRule.pattern : String(canonicalMerchant || '').toUpperCase().slice(0, 24);
        vendorMap.set(key, {
          vendor_key: key,
          merchant: canonicalMerchant,
          pattern: pat,
          rule_pattern: pat,
          rule_id: matchingRule ? matchingRule.id : null,
          learned_from_user: matchingRule ? Boolean(matchingRule.learned_from_user) : false,
          category_id: tx.category_id,
          category_name: tx.category_name,
          category_slug: tx.category_slug,
          category_icon: tx.category_icon,
          category_color: tx.category_color,
          type: tx.type,
          is_recurring: Boolean(tx.is_recurring),
          is_one_time: Boolean(tx.is_one_time),
          tx_count: 0,
          total_spend: 0,
          last_tx_date: tx.tx_date,
          first_tx_date: tx.tx_date,
          months_active: new Set(),
          sample_descriptions: []
        });
      }
      const v = vendorMap.get(key);
      v.tx_count += 1;
      v.total_spend += Number(tx.amount || 0);
      if (tx.tx_date > v.last_tx_date) v.last_tx_date = tx.tx_date;
      if (tx.tx_date < v.first_tx_date) v.first_tx_date = tx.tx_date;
      if (tx.tx_date && tx.tx_date.length >= 7) v.months_active.add(tx.tx_date.slice(0, 7));
      if (tx.is_one_time) v.is_one_time = true;
      if (tx.is_recurring) v.is_recurring = true;
      if (v.sample_descriptions.length < 2 && tx.raw_description && !v.sample_descriptions.includes(tx.raw_description)) {
        v.sample_descriptions.push(tx.raw_description);
      }
    }
    return Array.from(vendorMap.values()).map(v => {
      const activeMos = Math.max(1, v.months_active.size);
      const totalAmt = Number(v.total_spend.toFixed(2));
      const monthlyAvg = Number((totalAmt / activeMos).toFixed(2));
      return {
        ...v,
        months_active_count: activeMos,
        months_active: undefined,
        total_spend: totalAmt,
        total_amount: totalAmt,
        avg_tx_amount: Number((totalAmt / Math.max(1, v.tx_count)).toFixed(2)),
        monthly_avg: monthlyAvg,
        last_date: v.last_tx_date || '',
        sample_raw: v.sample_descriptions[0] || v.pattern || v.merchant
      };
    }).sort((a, b) => b.total_spend - a.total_spend);
  }

  static normalizeDate(dateStr) {
    if (!dateStr) return null;
    const s = String(dateStr).trim().replace(/^["']|["']$/g, '');
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    const mdy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
    if (mdy) {
      const mm = mdy[1].padStart(2, '0');
      const dd = mdy[2].padStart(2, '0');
      let yyyy = mdy[3];
      if (yyyy.length === 2) yyyy = Number(yyyy) > 50 ? `19${yyyy}` : `20${yyyy}`;
      return `${yyyy}-${mm}-${dd}`;
    }
    const parsed = new Date(s);
    if (!isNaN(parsed.getTime())) return parsed.toISOString().slice(0, 10);
    return null;
  }

  static parseCSVLine(line) {
    const result = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') inQuotes = !inQuotes;
      else if (ch === ',' && !inQuotes) { result.push(cur.trim()); cur = ''; }
      else cur += ch;
    }
    result.push(cur.trim());
    return result;
  }

  static decodeEbcdicToken(str) {
    let ebcdicIndicators = 0;
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i) & 255;
      if (c === 0x40 || c === 0x60 || c === 0x5B || (c >= 0x81 && c <= 0xF9)) ebcdicIndicators++;
    }
    if (ebcdicIndicators === 0 || ebcdicIndicators < str.length * 0.35) return str;
    const punct = {
      0x40: ' ', 0x4B: '.', 0x4C: '<', 0x4D: '(', 0x4E: '+', 0x50: '&',
      0x5A: '!', 0x5B: '$', 0x5C: '*', 0x5D: ')', 0x5E: ';', 0x60: '-',
      0x61: '/', 0x6B: ',', 0x6C: '%', 0x6D: '_', 0x6E: '>', 0x6F: '?',
      0x7A: ':', 0x7B: '#', 0x7C: '@', 0x7D: "'", 0x7E: '=', 0x7F: '"'
    };
    let out = '';
    for (let i = 0; i < str.length; i++) {
      const b = str.charCodeAt(i) & 255;
      if (punct[b]) out += punct[b];
      else if (b >= 0x81 && b <= 0x89) out += String.fromCharCode(97 + (b - 0x81));
      else if (b >= 0x91 && b <= 0x99) out += String.fromCharCode(106 + (b - 0x91));
      else if (b >= 0xA2 && b <= 0xA9) out += String.fromCharCode(115 + (b - 0xA2));
      else if (b >= 0xC1 && b <= 0xC9) out += String.fromCharCode(65 + (b - 0xC1));
      else if (b >= 0xD1 && b <= 0xD9) out += String.fromCharCode(74 + (b - 0xD1));
      else if (b >= 0xE2 && b <= 0xE9) out += String.fromCharCode(83 + (b - 0xE2));
      else if (b >= 0xF0 && b <= 0xF9) out += String.fromCharCode(48 + (b - 0xF0));
      else if (b >= 32 && b <= 126) out += String.fromCharCode(b);
      else out += ' ';
    }
    return out;
  }

  static unescapePdfBytes(str) {
    const bytes = [];
    for (let i = 0; i < str.length; i++) {
      const code = str.charCodeAt(i);
      if (code === 92 && i + 1 < str.length) {
        i++;
        const next = str[i];
        if (next === 'n') bytes.push(10);
        else if (next === 'r') bytes.push(13);
        else if (next === 't') bytes.push(9);
        else if (next === 'b') bytes.push(8);
        else if (next === 'f') bytes.push(12);
        else if (next === '(' || next === ')' || next === '\\') bytes.push(next.charCodeAt(0));
        else if (next >= '0' && next <= '7') {
          let oct = next;
          if (i + 1 < str.length && str[i + 1] >= '0' && str[i + 1] <= '7') oct += str[++i];
          if (i + 1 < str.length && str[i + 1] >= '0' && str[i + 1] <= '7') oct += str[++i];
          bytes.push(parseInt(oct, 8) & 255);
        } else bytes.push(next.charCodeAt(0) & 255);
      } else bytes.push(code & 255);
    }
    return Buffer.from(bytes);
  }

  static rc4Transform(key, data) {
    const S = new Uint8Array(256);
    for (let i = 0; i < 256; i++) S[i] = i;
    let j = 0;
    for (let i = 0; i < 256; i++) {
      j = (j + S[i] + key[i % key.length]) & 255;
      const t = S[i]; S[i] = S[j]; S[j] = t;
    }
    const out = Buffer.allocUnsafe(data.length);
    let i = 0;
    j = 0;
    for (let k = 0; k < data.length; k++) {
      i = (i + 1) & 255;
      j = (j + S[i]) & 255;
      const t = S[i]; S[i] = S[j]; S[j] = t;
      out[k] = data[k] ^ S[(S[i] + S[j]) & 255];
    }
    return out;
  }

  static computePdfFileEncryptionKey(rawStr) {
    if (!rawStr.includes('/Encrypt')) return null;
    const oMatch = rawStr.match(/\/O\s*\(((?:\\.|[^\\()])*)\)/);
    const pMatch = rawStr.match(/\/P\s*(-?\d+)/);
    const idMatch = rawStr.match(/\/ID\s*\[\s*<([0-9a-fA-F]+)>/);
    const rMatch = rawStr.match(/\/R\s*(\d+)/);
    const lenMatch = rawStr.match(/\/Length\s*(\d+)/);
    if (!oMatch || !pMatch || !idMatch) return null;
    const pad = Buffer.from('28bf4e5e4e758a4164004e56fffa01082e2e00b6d0683e802f0ca9fe6453697a', 'hex');
    const O = this.unescapePdfBytes(oMatch[1]).slice(0, 32);
    const P = Buffer.alloc(4);
    P.writeInt32LE(parseInt(pMatch[1], 10), 0);
    const ID = Buffer.from(idMatch[1], 'hex');
    const rev = rMatch ? parseInt(rMatch[1], 10) : 2;
    const keyBits = lenMatch && parseInt(lenMatch[1], 10) <= 128 ? parseInt(lenMatch[1], 10) : 40;
    const keyBytes = rev === 2 ? 5 : Math.max(5, Math.min(16, Math.floor(keyBits / 8)));
    let digest = crypto.createHash('md5').update(Buffer.concat([pad, O, P, ID])).digest();
    if (rev >= 3) {
      for (let i = 0; i < 50; i++) digest = crypto.createHash('md5').update(digest.slice(0, keyBytes)).digest();
    }
    return digest.slice(0, keyBytes);
  }

  static decodeAscii85(str) {
    const out = [];
    let tuple = 0;
    let count = 0;
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      if (c === 126 && str.charCodeAt(i + 1) === 62) break;
      if (c <= 32) continue;
      if (c === 122 && count === 0) { out.push(0, 0, 0, 0); continue; }
      if (c < 33 || c > 117) continue;
      tuple = tuple * 85 + (c - 33);
      count++;
      if (count === 5) {
        out.push((tuple >>> 24) & 255, (tuple >>> 16) & 255, (tuple >>> 8) & 255, tuple & 255);
        tuple = 0;
        count = 0;
      }
    }
    if (count > 1) {
      for (let j = count; j < 5; j++) tuple = tuple * 85 + 84;
      for (let j = 0; j < count - 1; j++) out.push((tuple >>> (24 - j * 8)) & 255);
    }
    return Buffer.from(out);
  }

  static extractTextFromPdfBuffer(pdfBuffer) {
    const rawStr = pdfBuffer.toString('latin1');
    const fileKey = this.computePdfFileEncryptionKey(rawStr);
    const allTokens = [];
    let pageIdx = 0;
    const objStreamRegex = /(\d+)\s+(\d+)\s+obj\b((?:(?!endobj)[\s\S])*?)stream\r?\n([\s\S]*?)\r?\nendstream/g;
    let match;
    while ((match = objStreamRegex.exec(rawStr)) !== null) {
      const objNum = parseInt(match[1], 10);
      const genNum = parseInt(match[2], 10);
      const objHeader = match[3] || '';
      if (/\/Subtype\s*\/Type1C|\/DCTDecode|\/Type\s*\/ObjStm/i.test(objHeader)) continue;
      let streamBytes = Buffer.from(match[4], 'latin1');
      if (fileKey) {
        const suffix = Buffer.from([objNum & 255, (objNum >> 8) & 255, (objNum >> 16) & 255, genNum & 255, (genNum >> 8) & 255]);
        const objKeyLen = Math.min(16, fileKey.length + 5);
        const objKey = crypto.createHash('md5').update(Buffer.concat([fileKey, suffix])).digest().slice(0, objKeyLen);
        streamBytes = this.rc4Transform(objKey, streamBytes);
      }
      if (/ASCII85Decode/i.test(objHeader)) streamBytes = this.decodeAscii85(streamBytes.toString('latin1'));
      let decompressed = null;
      try {
        decompressed = zlib.inflateSync(streamBytes, { maxOutputLength: 10 * 1024 * 1024 }).toString('latin1');
      } catch {
        try {
          decompressed = zlib.inflateRawSync(streamBytes, { maxOutputLength: 10 * 1024 * 1024 }).toString('latin1');
        } catch {
          const asStr = streamBytes.toString('latin1');
          if (/\bBT\b/.test(asStr) && /\bET\b/.test(asStr)) decompressed = asStr;
        }
      }
      if (!decompressed || !/\bBT\b/.test(decompressed)) continue;
      pageIdx++;
      const btBlocks = decompressed.match(/\bBT\b[\s\S]*?\bET\b/g) || [];
      for (const block of btBlocks) {
        let curY = 0;
        let curX = 0;
        const opRegex = /(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+Tm|(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+T[dD]|(\[(?:\\.|[^\]])*\]\s*TJ|\((?:\\.|[^\\()])*\)\s*(?:Tj|'))/g;
        let opMatch;
        while ((opMatch = opRegex.exec(block)) !== null) {
          if (opMatch[5] !== undefined && opMatch[6] !== undefined) {
            curX = parseFloat(opMatch[5]);
            curY = parseFloat(opMatch[6]);
          } else if (opMatch[7] !== undefined && opMatch[8] !== undefined) {
            curX += parseFloat(opMatch[7]);
            curY += parseFloat(opMatch[8]);
          } else if (opMatch[9] !== undefined) {
            let textPiece = '';
            const strMatches = opMatch[9].match(/\((?:\\.|[^\\()])*\)/g) || [];
            for (const sm of strMatches) {
              const inner = sm.slice(1, -1)
                .replace(/\\n/g, '\n')
                .replace(/\\r/g, '')
                .replace(/\\t/g, ' ')
                .replace(/\\\(/g, '(')
                .replace(/\\\)/g, ')')
                .replace(/\\\\/g, '\\')
                .replace(/\\([0-7]{1,3})/g, (_, oct) => String.fromCharCode(parseInt(oct, 8)));
              textPiece += this.decodeEbcdicToken(inner);
            }
            if (textPiece.trim()) {
              allTokens.push({ page: pageIdx, x: curX, y: Math.round(curY * 2) / 2, text: textPiece.trim() });
            }
          }
        }
      }
    }
    if (allTokens.length === 0) return '';
    const reconstructedLines = [];
    const byPage = new Map();
    for (const tok of allTokens) {
      if (!byPage.has(tok.page)) byPage.set(tok.page, []);
      byPage.get(tok.page).push(tok);
    }
    for (const [, tokens] of byPage.entries()) {
      const rows = [];
      for (const tok of tokens) {
        let row = rows.find(r => Math.abs(r.y - tok.y) <= 2.5);
        if (!row) { row = { y: tok.y, items: [] }; rows.push(row); }
        row.items.push(tok);
      }
      rows.sort((a, b) => b.y - a.y);
      for (const r of rows) {
        r.items.sort((a, b) => a.x - b.x);
        reconstructedLines.push(r.items.map(i => i.text).join(' '));
      }
    }
    return reconstructedLines.join('\n');
  }

  static parseStatementContent(content, filename = 'statement.csv', pdfBase64 = null) {
    let text = String(content || '').trim();
    if (pdfBase64) {
      const cleanB64 = String(pdfBase64).replace(/^data:application\/pdf;base64,/, '');
      const buf = Buffer.from(cleanB64, 'base64');
      const extracted = this.extractTextFromPdfBuffer(buf);
      if (extracted && extracted.trim().length > 20) text = extracted;
    } else if (text.startsWith('%PDF-')) {
      const extracted = this.extractTextFromPdfBuffer(Buffer.from(text, 'latin1'));
      if (extracted && extracted.trim().length > 20) text = extracted;
    }
    if (!text) return [];
    const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (lines.length === 0) return [];
    const firstCols = this.parseCSVLine(lines[0]);
    const secondCols = lines.length > 1 ? this.parseCSVLine(lines[1]) : [];
    const looksLikeCSV = firstCols.length >= 3 && secondCols.length >= 3 && !/\bthrough\b/i.test(lines[0]) && !text.includes('TRANSACTION DETAIL') && !text.includes('Billing Cycle');
    if (looksLikeCSV) return this.parseCSVStatement(lines);
    return this.parseRawTextStatement(lines, text, filename);
  }

  static parseCSVStatement(lines) {
    const headerCols = this.parseCSVLine(lines[0]).map(c => c.toLowerCase().replace(/[^a-z0-9]/g, ''));
    let dateIdx = headerCols.findIndex(c => c.includes('date') || c.includes('posted'));
    let descIdx = headerCols.findIndex(c => c.includes('desc') || c.includes('merchant') || c.includes('payee') || c.includes('memo') || c.includes('name'));
    let amountIdx = headerCols.findIndex(c => c === 'amount' || c.includes('amount'));
    let debitIdx = headerCols.findIndex(c => c.includes('debit') || c.includes('withdrawal') || c.includes('charge'));
    let creditIdx = headerCols.findIndex(c => c.includes('credit') || c.includes('deposit') || c.includes('payment'));
    let typeIdx = headerCols.findIndex(c => c === 'type' || c.includes('transactiontype'));
    let startRow = 1;
    if (dateIdx === -1 && this.normalizeDate(this.parseCSVLine(lines[0])[0])) {
      startRow = 0; dateIdx = 0; descIdx = 1; amountIdx = 2;
    } else {
      if (dateIdx === -1) dateIdx = 0;
      if (descIdx === -1) descIdx = 1;
      if (amountIdx === -1 && debitIdx === -1) amountIdx = 2;
    }
    const parsedRows = [];
    for (let i = startRow; i < lines.length; i++) {
      const cols = this.parseCSVLine(lines[i]);
      if (cols.length < 2) continue;
      const txDate = this.normalizeDate(cols[dateIdx]);
      if (!txDate) continue;
      const rawDesc = (cols[descIdx] || '').replace(/^["']|["']$/g, '').trim();
      if (!rawDesc || this.isCreditCardPayoffCredit(rawDesc)) continue;
      let rawAmount = 0;
      let typeHint = null;
      if (debitIdx !== -1 && creditIdx !== -1) {
        const dVal = parseFloat((cols[debitIdx] || '').replace(/[$,\s]/g, ''));
        const cVal = parseFloat((cols[creditIdx] || '').replace(/[$,\s]/g, ''));
        if (!isNaN(dVal) && Math.abs(dVal) > 0) { rawAmount = Math.abs(dVal); typeHint = 'expense'; }
        else if (!isNaN(cVal) && Math.abs(cVal) > 0) { rawAmount = Math.abs(cVal); typeHint = 'income'; }
      } else if (amountIdx !== -1 && cols[amountIdx] !== undefined) {
        let amtStr = cols[amountIdx].replace(/[$,\s]/g, '');
        if (/^\(.*\)$/.test(amtStr)) amtStr = '-' + amtStr.replace(/[()]/g, '');
        const val = parseFloat(amtStr);
        if (isNaN(val) || val === 0) continue;
        rawAmount = Math.abs(val);
        if (typeIdx !== -1 && cols[typeIdx]) {
          const tVal = cols[typeIdx].toLowerCase();
          if (tVal.includes('credit') || tVal.includes('deposit') || tVal.includes('income')) typeHint = 'income';
          else if (tVal.includes('debit') || tVal.includes('sale') || tVal.includes('purchase') || tVal.includes('expense')) typeHint = 'expense';
        }
      }
      if (rawAmount <= 0) continue;
      const catResult = this.categorizeDescription(rawDesc, rawAmount, typeHint);
      parsedRows.push({
        tx_date: txDate,
        merchant: catResult.merchant,
        raw_description: rawDesc,
        amount: Number(rawAmount.toFixed(2)),
        type: catResult.type,
        category_id: catResult.category_id,
        category_name: catResult.category_name,
        is_recurring: catResult.is_recurring,
        confidence: catResult.confidence
      });
    }
    return parsedRows;
  }

  static parseRawTextStatement(lines, fullText = '', filename = '') {
    const parsedRows = [];
    const headerSlice = (fullText || lines.join(' ')).slice(0, 3500);
    const isCreditCardStmt = /CAPITAL ONE|QUICKSILVER|VENTURE|SAVOR|CHASE CARD|SAPPHIRE|FREEDOM UNLIMITED/i.test(`${filename}\n${headerSlice}`) && !/CHECKING SUMMARY/i.test(headerSlice);
    let statementYear = new Date().getFullYear();
    let statementEndMonth = null;
    const fnMatch = String(filename || '').match(/(202\d)(\d{2})\d{2}/) || String(filename || '').match(/(?:^|\D)(0?[1-9]|1[0-2])(202\d)(?:\D|$)/);
    const rangeMatch = (fullText || lines.join(' ')).match(/(?:through|thru|-|–|to)\s*([A-Za-z]+)\s+\d{1,2},?\s*(202\d)/i);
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
    const begBalMatch = (fullText || lines.join('\n')).match(/Beginning Balance\s+\$?([\d,]+\.\d{2})/i);
    if (begBalMatch) runningBalance = parseFloat(begBalMatch[1].replace(/,/g, ''));

    const normalizedLines = lines.map(l => {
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
      } else mergedLines.push(l);
    }

    for (const rawLine of mergedLines) {
      const line = rawLine.replace(/[-`]\s*\$?(\d[\d,]*\.\d{2})/g, '-$1');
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
      const txDate = this.normalizeDate(dateToken);
      if (!txDate) continue;
      const rawDesc = m[2].replace(/^\d{1,2}[\/\-]\d{1,2}\s+/, '').replace(/\s+/g, ' ').trim();
      if (!rawDesc || this.isCreditCardPayoffCredit(rawDesc) || /^(Total Transactions|Total Fees|Total Interest|Previous Balance|New Balance|Minimum Payment)/i.test(rawDesc)) {
        continue;
      }
      let signedVal = 0;
      if (twoNumMatch) {
        const amtToken = twoNumMatch[3].replace(/\s/g, '.').replace(/[$,]/g, '');
        const balToken = twoNumMatch[4].replace(/[$,]/g, '');
        signedVal = parseFloat(amtToken);
        const newBal = parseFloat(balToken);
        if (!isNaN(newBal)) runningBalance = newBal;
      } else if (oneNumMatch) {
        const numToken = oneNumMatch[3].replace(/\s/g, '.').replace(/[$,]/g, '');
        const parsedNum = parseFloat(numToken);
        if (runningBalance !== null && parsedNum > 5000 && Math.abs(parsedNum - runningBalance) < 15000 && /PAYROLL|DEPOSIT/i.test(rawDesc)) {
          signedVal = Number((parsedNum - runningBalance).toFixed(2));
          runningBalance = parsedNum;
        } else signedVal = parsedNum;
      }
      if (isNaN(signedVal) || signedVal === 0) continue;
      if (isCreditCardStmt && signedVal < 0) continue;
      const rawAmount = Math.abs(signedVal);
      const typeHint = signedVal > 0 && (twoNumMatch || /PAYROLL|DEPOSIT|DIRECT DEP/i.test(rawDesc)) ? 'income' : (signedVal < 0 ? 'expense' : null);
      const catResult = this.categorizeDescription(rawDesc, rawAmount, typeHint);
      let memberHint = 'Joint';
      if (/ACME TECH/i.test(rawDesc)) memberHint = 'Partner 1';
      else if (/METRO HEALTH/i.test(rawDesc)) memberHint = 'Partner 2';
      parsedRows.push({
        tx_date: txDate,
        merchant: catResult.merchant,
        raw_description: rawDesc,
        amount: Number(rawAmount.toFixed(2)),
        type: catResult.type,
        category_id: catResult.category_id,
        category_name: catResult.category_name,
        member: memberHint,
        is_recurring: catResult.is_recurring,
        spread_months: catResult.spread_months || 1,
        confidence: catResult.confidence
      });
    }

    const hasEarlyMonths = parsedRows.some(r => /^\d{4}-(01|02)-/.test(r.tx_date));
    const todayIso = new Date().toISOString().slice(0, 10);
    for (const r of parsedRows) {
      const m = r.tx_date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (!m) continue;
      const yr = Number(m[1]);
      const mo = Number(m[2]);
      if ((hasEarlyMonths && (mo === 11 || mo === 12) && yr === statementYear) || r.tx_date > todayIso) {
        r.tx_date = `${yr - 1}-${m[2]}-${m[3]}`;
      }
    }
    return parsedRows;
  }

  static classifyReceiptItem(itemName, vendorHint = '') {
    const s = String(itemName || '').toUpperCase();
    const v = String(vendorHint || '').toUpperCase();
    const isImpulse = /CANDY|CHOC|COOKIE|ICE CREAM|CHIPS|SODA|WINE|BEER|LIQUOR|TOY|LEGO|PLUSH|DECOR|CANDLE|APPAREL|SHIRT|JACKET|PATIO|TV|GAMING|CLAW CLIP|BARRETTE/i.test(s) ? 1 : 0;
    if (/DIAPER|WIPE|PAMPERS|HUGGIES|PULL-UP|FORMULA|BABY|TODDLER|POUCH|ONESIE|STROLLER|CAR SEAT|PACIFIER|BOTTLE/i.test(s)) return { sub_category: '🧸 Baby & Toddler', is_impulse: 0 };
    if (/DOG FOOD|CAT FOOD|PET|KIBBLE|CHEWY|LITTER|FLEA|HEARTWORM|NATURE'S DOMAIN|SALMON.*DOG/i.test(s)) return { sub_category: '🐾 Pets & Dog/Cat Supplies', is_impulse: 0 };
    if (/UNLEADED|REGULAR GAS|GALLON|FUEL|MOTOR OIL|WIPER|AUTOMOTIVE|CAR WASH|TIRE/i.test(s)) return { sub_category: '⛽ Auto, Gas & Parts', is_impulse: 0 };
    if (/PAPER TOWEL|BOUNTY|CHARMIN|TISSUE|TOILET|TRASH BAG|DETERGENT|TIDE|ECOS|MRS MEYERS|CASCADE|DISH|BLEACH|CLEANER|ZIPLOC|FOIL|WRAP|SPONGE|SWIFFER|KS BAGS/i.test(s)) return { sub_category: '🧻 Household & Cleaning', is_impulse: 0 };
    if (/VITAMIN|IBUPROFEN|TYLENOL|ALLERGY|ZYRTEC|CLARITIN|SHAMPOO|CONDITIONER|LOTION|SOAP|TOOTHPASTE|FLOSS|DEODORANT|PHARMACY|BAND-AID|HAIR|BARRETTE|CLAW CLIP|SCRUNCHIE|COSMETIC|SKINCARE|RAZOR|SUNSCREEN/i.test(s)) return { sub_category: '🩺 Health, Beauty & Personal Care', is_impulse: 0 };
    if (/WINE|BEER|SELTZER|SPIRITS|CANDY|COOKIE|CAKE|ICE CREAM|CHIPS|PRETZEL|POPCORN|SODA|DORITOS|TORTILLA CHIPS/i.test(s)) return { sub_category: '🍿 Snacks & Treats', is_impulse: 1 };
    if (/SHIRT|PANTS|SOCKS|SHOES|JACKET|TOY|BOOK|BATTERY|CHARGER|CABLE|USB|ADAPTER|ELECTRONIC|LAMP|PILLOW|BLANKET|TOWEL|ORGANIZER|STAND|AEROPRESS|STORAGE|BIN|TOTE|TOOL|FILTER|KITCHEN|HOME/i.test(s)) return { sub_category: '🛍️ Home, Kitchen & Gear', is_impulse: isImpulse };
    if (/MILK|EGG|BREAD|FLOUR|BAKING|BUTTER|CHEESE|YOGURT|CHICKEN|CHKN|BEEF|TURKEY|PORK|SALMON|SAUSAGE|BACON|PATTIES|TENDER|FRUIT|BERRY|BERRIES|BLUEBERR|RASPBERR|STRAWBERR|BANANA|APPLE|PRODUCE|SALAD|OAT|SYRUP|OIL|EVOO|SPRAY|COFFEE|TEA|WATER|LA CROIX|JUICE|PASTA|SAUCE|SOUP|FROZEN|ORGANIC|GROCERY|KS /i.test(s)) return { sub_category: '🥦 Groceries & Fresh Food', is_impulse: 0 };
    if (/AMAZON|AMZN/i.test(v)) return { sub_category: '🛍️ Home, Kitchen & Gear', is_impulse: isImpulse };
    return { sub_category: '🥦 Groceries & Fresh Food', is_impulse: isImpulse };
  }

  static parseReceiptContent(content, filename = 'receipt.txt', pdfBase64 = null) {
    let text = String(content || '').trim();
    if (pdfBase64) {
      const cleanB64 = String(pdfBase64).replace(/^data:application\/pdf;base64,/, '');
      const extracted = this.extractTextFromPdfBuffer(Buffer.from(cleanB64, 'base64'));
      if (extracted && extracted.trim().length > 10) text = extracted;
    }
    const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const fullUpper = `${filename}\n${text}`.toUpperCase();
    let merchant = 'Costco Wholesale';
    if (/KROGER/i.test(fullUpper)) merchant = 'Kroger';
    else if (/COSTCO/i.test(fullUpper)) merchant = 'Costco Wholesale';
    else if (/AMAZON|AMZN/i.test(fullUpper)) merchant = 'Amazon.com';
    else if (/TARGET/i.test(fullUpper)) merchant = 'Target';
    else if (/WALMART|WAL-MART/i.test(fullUpper)) merchant = 'Walmart';
    else if (/TRADER JOE/i.test(fullUpper)) merchant = "Trader Joe's";
    else if (/ALDI/i.test(fullUpper)) merchant = 'ALDI Groceries';
    else if (/HOME DEPOT/i.test(fullUpper)) merchant = 'The Home Depot';
    else if (lines[0]) merchant = this.cleanMerchantName(lines[0]);

    let receiptDate = new Date().toISOString().slice(0, 10);
    const dateMatch = text.match(/\b(\d{4}-\d{2}-\d{2}|\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})\b/);
    if (dateMatch) {
      const norm = this.normalizeDate(dateMatch[1]);
      if (norm) receiptDate = norm;
    }
    let totalAmount = 0;
    let taxAmount = 0;
    const items = [];
    for (const line of lines) {
      if (/^(SUBTOTAL|SUB-TOTAL|CHANGE|CASH|VISA|MASTERCARD|AMEX|CREDIT CARD|AID|AUTH|APPROVED|MEMBER|THANK YOU|WAREHOUSE|RECEIPT|ITEMS SOLD|INSTANT SAVINGS)/i.test(line)) continue;
      const totalMatch = line.match(/^(?:ORDER\s+)?(?:GRAND\s+)?TOTAL\b[:\s$]*(-?\d[\d,]*\.\d{2})/i) || line.match(/\bTOTAL\s+CHARGED[:\s$]*(-?\d[\d,]*\.\d{2})/i);
      if (totalMatch) { totalAmount = parseFloat(totalMatch[1].replace(/,/g, '')); continue; }
      const taxMatch = line.match(/^(?:SALES\s+|ESTIMATED\s+)?TAX\b[:\s$]*(-?\d[\d,]*\.\d{2})/i);
      if (taxMatch) { taxAmount = parseFloat(taxMatch[1].replace(/,/g, '')); continue; }
      const itemMatch = line.match(/^(?:E\s+)?(?:\d{4,12}\s+)?(.+?)\s+(?:(\d+)\s*[xX@]\s*\$?(\d+\.\d{2})\s+)?(-?\$?\d[\d,]*\.\d{2})\s*[A-Z]?$/);
      if (itemMatch) {
        const rawName = itemMatch[1].replace(/^\d{4,12}\s+/, '').trim();
        if (/^(DATE|TIME|STORE|CASHIER|REGISTER|SUBTOTAL|TOTAL|TAX|BALANCE|PAYMENT|DISCOUNT)/i.test(rawName)) continue;
        if (/\b\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}\b/.test(rawName)) continue;
        const priceVal = parseFloat(itemMatch[4].replace(/[$,]/g, ''));
        if (isNaN(priceVal) || priceVal === 0) continue;
        const qty = itemMatch[2] ? parseFloat(itemMatch[2]) : 1;
        const unitPrice = itemMatch[3] ? parseFloat(itemMatch[3]) : Number((priceVal / qty).toFixed(2));
        const cls = this.classifyReceiptItem(rawName, merchant);
        items.push({
          item_name: rawName.replace(/\s+/g, ' '),
          quantity: qty,
          unit_price: unitPrice,
          total_price: Number(priceVal.toFixed(2)),
          sub_category: priceVal < 0 ? '🏷️ Instant Coupon / Savings' : cls.sub_category,
          is_impulse: priceVal < 0 ? 0 : cls.is_impulse
        });
      }
    }
    const itemsSum = Number(items.reduce((s, it) => s + it.total_price, 0).toFixed(2));
    if (!totalAmount || totalAmount <= 0) totalAmount = Number((itemsSum + taxAmount).toFixed(2));
    return { merchant, receipt_date: receiptDate, total_amount: totalAmount, tax_amount: taxAmount, items };
  }

  static matchesReceiptMerchant(txMerchant, txRawDesc, receiptMerchant) {
    const txStr = `${txMerchant || ''} ${txRawDesc || ''}`.toUpperCase();
    const recUpper = String(receiptMerchant || '').toUpperCase();
    if (/AMAZON|AMZN/.test(recUpper)) return /AMAZON|AMZN/.test(txStr);
    if (/COSTCO/.test(recUpper)) return /COSTCO/.test(txStr);
    if (/KROGER/.test(recUpper)) return /KROGER/.test(txStr);
    if (/ALDI/.test(recUpper)) return /ALDI/.test(txStr);
    if (/TARGET/.test(recUpper)) return /TARGET/.test(txStr);
    if (/WALMART|WAL-MART/.test(recUpper)) return /WALMART|WAL-MART/.test(txStr);
    const cleanKey = recUpper.replace(/\.COM|\.NET|INC|LLC|STORE|WHOLESALE|GROCERIES/g, '').trim().split(/\s+/)[0];
    if (!cleanKey || cleanKey.length < 3) return false;
    return txStr.includes(cleanKey);
  }

  static findMatchingTransactionForReceipt(receiptDate, totalAmount, merchant) {
    if (!totalAmount || totalAmount <= 0) return null;
    const candidates = db.prepare(`
      SELECT t.*, c.name as category_name, c.slug as category_slug
      FROM transactions t
      JOIN categories c ON c.id = t.category_id
      WHERE t.type = 'expense'
        AND NOT EXISTS (SELECT 1 FROM receipts r WHERE r.transaction_id = t.id)
        AND ABS(t.amount - ?) <= 1.25
        AND ABS(julianday(t.tx_date) - julianday(?)) <= 7
      ORDER BY ABS(t.amount - ?) ASC, ABS(julianday(t.tx_date) - julianday(?)) ASC
    `).all(totalAmount, receiptDate, totalAmount, receiptDate);
    if (candidates.length === 0) return null;
    return candidates.find(c => this.matchesReceiptMerchant(c.merchant, c.raw_description, merchant)) || null;
  }

  static reconcilePendingReceipts() {
    const linked = db.prepare(`
      SELECT r.id, r.merchant as rec_merchant, r.vendor_slug, t.merchant as tx_merchant, t.raw_description as tx_raw
      FROM receipts r
      JOIN transactions t ON t.id = r.transaction_id
      WHERE r.transaction_id IS NOT NULL
    `).all();
    const unlinkStmt = db.prepare("UPDATE receipts SET transaction_id = NULL, status = 'pending' WHERE id = ?");
    for (const row of linked) {
      if (!this.matchesReceiptMerchant(row.tx_merchant, row.tx_raw, row.vendor_slug || row.rec_merchant)) {
        unlinkStmt.run(row.id);
      }
    }
    const pending = db.prepare("SELECT * FROM receipts WHERE status = 'pending' OR transaction_id IS NULL").all();
    let linkedCount = 0;
    const updateStmt = db.prepare("UPDATE receipts SET transaction_id = ?, status = 'matched' WHERE id = ?");
    for (const r of pending) {
      const match = this.findMatchingTransactionForReceipt(r.receipt_date, r.total_amount, r.vendor_slug || r.merchant);
      if (match) {
        updateStmt.run(match.id, r.id);
        linkedCount++;
      }
    }
    return linkedCount;
  }
}

module.exports = { CategorizationEngine };
