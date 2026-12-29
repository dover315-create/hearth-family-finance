/* ==========================================================================
   TAX RETURN & W-2 ANALYTICS ENGINE
   Stores numeric-only annual Form 1040 & W-2 summary records (never SSNs,
   EINs, addresses, or raw PDF/photo files) and computes multi-year income
   growth, effective tax rates, and employee-only pre-tax savings rates.
   Supports 2013–2026 Form 1040 / 1040A / 1040EZ and W-2 PDF/OCR parsing.
   ========================================================================== */

class TaxReturnEngine {
  static ensureSchema(db) {
    db.exec(`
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
    `);
    try {
      const cols = db.prepare('PRAGMA table_info(tax_returns)').all().map(c => c.name);
      if (!cols.includes('retirement_401k_roth')) {
        db.exec('ALTER TABLE tax_returns ADD COLUMN retirement_401k_roth REAL NOT NULL DEFAULT 0');
      }
      if (!cols.includes('partner1_wages')) {
        db.exec('ALTER TABLE tax_returns ADD COLUMN partner1_wages REAL NOT NULL DEFAULT 0');
      }
      if (!cols.includes('partner2_wages')) {
        db.exec('ALTER TABLE tax_returns ADD COLUMN partner2_wages REAL NOT NULL DEFAULT 0');
      }
    } catch {
      // Ignore if schema already updated
    }
  }

  static normalizeFilingStatus(raw) {
    const s = String(raw || '').trim().toUpperCase();
    if (s === 'MFJ' || s === 'MARRIED FILING JOINTLY' || s === 'JOINT') return 'MFJ';
    if (s === 'SINGLE' || s === 'S') return 'Single';
    if (s === 'MFS' || s === 'MARRIED FILING SEPARATELY') return 'MFS';
    if (s === 'HOH' || s === 'HEAD OF HOUSEHOLD') return 'HOH';
    return 'MFJ';
  }

  static parseInputNumber(v, { allowNegative = false } = {}) {
    if (v === undefined || v === null || v === '') return 0;
    const cleaned = typeof v === 'string' ? v.replace(/[$,\s]/g, '') : v;
    const n = Number(cleaned);
    if (!Number.isFinite(n)) return 0;
    const bounded = allowNegative ? n : Math.max(0, n);
    return Number(bounded.toFixed(2));
  }

  static sanitizeRecord(body = {}) {
    const rawYear = Number(typeof body.tax_year === 'string' ? body.tax_year.trim() : body.tax_year);
    if (!Number.isInteger(rawYear) || rawYear < 2000 || rawYear > 2050) {
      throw new Error('Tax year must be a valid 4-digit integer (e.g. 2013–2026).');
    }
    const filing_status = this.normalizeFilingStatus(body.filing_status);

    const num = (v) => this.parseInputNumber(v, { allowNegative: false });
    const signedNum = (v) => this.parseInputNumber(v, { allowNegative: true });

    const partner1_wages = num(body.partner1_wages);
    const partner2_wages = num(body.partner2_wages);
    const explicitWages = num(body.wages_total);
    const wages_total = explicitWages > 0
      ? explicitWages
      : Number((partner1_wages + partner2_wages).toFixed(2));

    const hasExplicitAgi = body.agi !== undefined && body.agi !== null && String(body.agi).trim() !== '';
    const parsedAgi = signedNum(body.agi);
    const agi = (hasExplicitAgi && parsedAgi !== 0) ? parsedAgi : wages_total;

    return {
      tax_year: rawYear,
      filing_status,
      wages_total,
      partner1_wages,
      partner2_wages,
      agi,
      taxable_income: num(body.taxable_income),
      federal_tax: num(body.federal_tax),
      state_local_tax: num(body.state_local_tax),
      fica_tax: num(body.fica_tax),
      retirement_401k_employee: num(body.retirement_401k_employee),
      retirement_401k_roth: num(body.retirement_401k_roth),
      hsa_contributions: num(body.hsa_contributions),
      rsu_income: num(body.rsu_income),
      federal_refund_or_owed: signedNum(body.federal_refund_or_owed),
      notes: String(body.notes || '').trim().slice(0, 140)
    };
  }

  static computeAnalytics(rawRows = []) {
    const sortedAsc = [...rawRows].sort((a, b) => Number(a.tax_year) - Number(b.tax_year));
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
      const stateTax = Number(r.state_local_tax || 0);
      const ficaTax = Number(r.fica_tax || 0);
      const totalTax = Number((fedTax + stateTax + ficaTax).toFixed(2));
      const afterTaxCash = reportedIncome > 0
        ? Number((reportedIncome - totalTax - emp401kRoth).toFixed(2))
        : 0;

      const effectiveFedRate = reportedIncome > 0 ? Number(((fedTax / reportedIncome) * 100).toFixed(1)) : 0;
      const effectiveTotalRate = trueGross > 0 ? Number(((totalTax / trueGross) * 100).toFixed(1)) : 0;
      const retirementRate = trueGross > 0 ? Number(((personalRetirement / trueGross) * 100).toFixed(1)) : 0;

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
        effective_fed_rate: effectiveFedRate,
        effective_total_rate: effectiveTotalRate,
        personal_retirement_rate: retirementRate,
        yoy_growth_pct: yoyGrowthPct,
        annualized_growth_pct: annualizedGrowthPct,
        year_gap: yearGap
      };
    });

    const latest = enrichedAsc.length > 0 ? enrichedAsc[enrichedAsc.length - 1] : null;
    const earliest = enrichedAsc.length > 0 ? enrichedAsc[0] : null;
    const totalCareerIncome = Number(enrichedAsc.reduce((s, r) => s + r.true_gross_income, 0).toFixed(2));
    const totalCareerTaxes = Number(enrichedAsc.reduce((s, r) => s + r.total_tax, 0).toFixed(2));
    const totalCareerRetirement = Number(enrichedAsc.reduce((s, r) => s + r.personal_retirement_total, 0).toFixed(2));
    const avgEffectiveTotalRate = totalCareerIncome > 0
      ? Number(((totalCareerTaxes / totalCareerIncome) * 100).toFixed(1))
      : 0;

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
        avgEffectiveTotalRate
      }
    };
  }

  static getAll(db) {
    this.ensureSchema(db);
    const rows = db.prepare('SELECT * FROM tax_returns ORDER BY tax_year DESC').all();
    return this.computeAnalytics(rows);
  }

  static upsertOneStmt(db) {
    return db.prepare(`
      INSERT INTO tax_returns (
        tax_year, filing_status, wages_total, partner1_wages, partner2_wages,
        agi, taxable_income, federal_tax, state_local_tax, fica_tax,
        retirement_401k_employee, retirement_401k_roth, hsa_contributions, rsu_income,
        federal_refund_or_owed, notes, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(tax_year) DO UPDATE SET
        filing_status = excluded.filing_status,
        wages_total = excluded.wages_total,
        partner1_wages = excluded.partner1_wages,
        partner2_wages = excluded.partner2_wages,
        agi = excluded.agi,
        taxable_income = excluded.taxable_income,
        federal_tax = excluded.federal_tax,
        state_local_tax = excluded.state_local_tax,
        fica_tax = excluded.fica_tax,
        retirement_401k_employee = excluded.retirement_401k_employee,
        retirement_401k_roth = excluded.retirement_401k_roth,
        hsa_contributions = excluded.hsa_contributions,
        rsu_income = excluded.rsu_income,
        federal_refund_or_owed = excluded.federal_refund_or_owed,
        notes = excluded.notes,
        updated_at = datetime('now')
    `);
  }

  static upsert(db, body) {
    this.ensureSchema(db);
    const rec = this.sanitizeRecord(body);
    const editId = body.edit_id ? Number(body.edit_id) : null;
    if (editId && Number.isInteger(editId)) {
      const existingById = db.prepare('SELECT id, tax_year FROM tax_returns WHERE id = ?').get(editId);
      if (existingById && Number(existingById.tax_year) !== rec.tax_year) {
        const conflict = db.prepare('SELECT id FROM tax_returns WHERE tax_year = ? AND id != ?').get(rec.tax_year, editId);
        if (conflict) {
          throw new Error(`Tax year ${rec.tax_year} already exists. Delete or edit ${rec.tax_year} directly.`);
        }
        db.prepare('DELETE FROM tax_returns WHERE id = ?').run(editId);
      }
    }
    this.upsertOneStmt(db).run(
      rec.tax_year, rec.filing_status, rec.wages_total, rec.partner1_wages, rec.partner2_wages,
      rec.agi, rec.taxable_income, rec.federal_tax, rec.state_local_tax, rec.fica_tax,
      rec.retirement_401k_employee, rec.retirement_401k_roth, rec.hsa_contributions, rec.rsu_income,
      rec.federal_refund_or_owed, rec.notes
    );
    return this.getAll(db);
  }

  static bulkUpsert(db, rows = []) {
    this.ensureSchema(db);
    if (!Array.isArray(rows) || rows.length === 0) {
      throw new Error('No tax return rows provided for bulk import.');
    }
    const stmt = this.upsertOneStmt(db);
    let savedCount = 0;
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const raw of rows) {
        if (raw.skip) continue;
        const rec = this.sanitizeRecord(raw);
        stmt.run(
          rec.tax_year, rec.filing_status, rec.wages_total, rec.partner1_wages, rec.partner2_wages,
          rec.agi, rec.taxable_income, rec.federal_tax, rec.state_local_tax, rec.fica_tax,
          rec.retirement_401k_employee, rec.retirement_401k_roth, rec.hsa_contributions, rec.rsu_income,
          rec.federal_refund_or_owed, rec.notes
        );
        savedCount += 1;
      }
      db.exec('COMMIT');
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch { /* ignore secondary rollback error */ }
      throw err;
    }
    return {
      ...this.getAll(db),
      saved_count: savedCount
    };
  }

  static remove(db, id) {
    this.ensureSchema(db);
    const numId = Number(id);
    if (!Number.isInteger(numId) || numId <= 0) {
      throw new Error('Invalid tax return ID.');
    }
    db.prepare('DELETE FROM tax_returns WHERE id = ?').run(numId);
    return this.getAll(db);
  }

  /**
   * Local-only numeric box parser for 2013–2026 Form 1040 / 1040A / 1040EZ and W-2 text
   * (works on both PDF text extraction and photo OCR output).
   * Never extracts, returns, or stores SSNs, EINs, names, or street addresses.
   */
  static parseTaxText(rawText = '', filename = '') {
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
  }

  /**
   * Order-independent merge of parsed results from multiple PDFs / photos
   * (e.g. Page 1 + Page 2 of a 1040, or a 1040 + Partner 1 W-2 + Partner 2 W-2 in any order).
   * Deduplicates identical W-2 uploads in the same batch.
   */
  static mergeParsedDocuments(parsedDocs = []) {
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
          _detected_status: f.filing_status || null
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
        _detected_status: detectedStatus
      });
    }

    return [...merged, ...unkeyed];
  }
}

module.exports = { TaxReturnEngine };
