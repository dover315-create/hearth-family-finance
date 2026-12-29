const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Use an isolated temporary SQLite directory so verification never mutates live user data
const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hearth-verify-'));
process.env.DATA_DIR = tmpDataDir;

const { db, initDb, hashPassword, verifyPassword, computeTxHash } = require('../src/db');
const { CategorizationEngine } = require('../src/CategorizationEngine');
const { ForecastAndRecommendationEngine } = require('../src/ForecastAndRecommendationEngine');
const { ReceiptSyncEngine } = require('../src/ReceiptSyncEngine');
const { TaxReturnEngine } = require('../src/TaxReturnEngine');

async function runTests() {
  console.log('1. Initializing isolated test database & verifying demo seed data...');
  initDb();

  const dash = ForecastAndRecommendationEngine.getDashboardAnalytics();
  assert(dash.monthlyTimeline.length >= 2, 'Should have historical timeline months');
  assert.strictEqual(dash.forecast.timelineForecast.length, 3, 'Should have 3 months of forward forecast');

  for (const fm of dash.forecast.timelineForecast) {
    assert(fm.key && fm.month && fm.key === fm.month, 'Forecast month must include matching .key and .month properties');
  }

  const slugs = dash.categoryAnalytics.map(c => c.slug);
  for (const requiredSlug of ['daycare', 'amazon', 'costco', 'kroger', 'mortgage', 'insurance', 'car_payment']) {
    assert(slugs.includes(requiredSlug), `Should include ${requiredSlug} category`);
  }
  console.log('   ✓ Historical timeline, 3-month forecast keys, and core categories verified.');

  console.log('2. Verifying Paystub, 401(k) + Match, RSU Wealth Tracker & Transition Scenario...');
  const w = dash.wealthSummary;
  assert(w && w.partner1Total401kWithMatchMonthly > 2000, 'Should compute Partner 1 401(k) + employer match monthly total');
  assert(w.partner1Employee401kMonthly > 1500 && w.partner1Employee401kMonthly < w.partner1Total401kWithMatchMonthly, 'Employee 401(k) contribution should exclude employer match');
  assert(w.partner1RsuNetMonthly > 1500, 'Should compute Partner 1 net monthly RSU vest');
  assert(w.partner2401kMonthly > 200, 'Should compute Partner 2 401(k) monthly contribution');
  assert.strictEqual(
    w.preTaxRetirementTotal,
    Math.round((w.partner1Employee401kMonthly + w.partner2401kMonthly) * 100) / 100,
    'preTaxRetirementTotal should count employee contributions only (excluding employer match)'
  );
  const ts = dash.forecast.transitionScenario;
  assert(ts && ts.daycareRateYear2 === 2350, 'Should model $2,350/mo Year-2 daycare rate in transition scenario');
  console.log('   ✓ Paystub wealth math & transition bridge simulator verified.');

  console.log('3. Testing smart CSV & raw PDF statement line parsing...');
  const sampleCsv = [
    'Transaction Date,Description,Amount,Type',
    '2026-11-02,"PRIMROSE SCHOOL TUITION EXPRESS",-825.00,Debit',
    '2026-11-05,"COSTCO WHSE #0412",-318.45,Debit',
    '2026-11-07,"KROGER #482 GROCERY",-214.80,Debit',
    '2026-11-09,"AMZN Mktp US*9K41L2",-94.60,Debit',
    '2026-11-11,"STATE FARM INS AUTO & HOME",-438.50,Debit',
    '2026-11-12,"TOYOTA FINANCIAL AUTO LOAN",-545.00,Debit'
  ].join('\n');

  const parsedCsv = CategorizationEngine.parseStatementContent(sampleCsv, 'Checking.csv');
  assert.strictEqual(parsedCsv.length, 6, 'Should parse all 6 CSV statement rows');
  assert.strictEqual(parsedCsv[0].category_name, 'Daycare & Childcare');
  assert.strictEqual(parsedCsv[1].category_name, 'Costco Wholesale');
  assert.strictEqual(parsedCsv[2].category_name, 'Groceries & Supermarkets');
  assert.strictEqual(parsedCsv[3].category_name, 'Amazon');
  assert.strictEqual(parsedCsv[4].category_name, 'Insurance (Home/Auto/Life)');
  assert.strictEqual(parsedCsv[5].category_name, 'Car Payment & Auto');

  const pbCat = CategorizationEngine.categorizeDescription('POTTERY BARN #0412 FURNITURE', 1850);
  assert.strictEqual(pbCat.is_one_time, 1, 'Pottery Barn should be flagged as 1-time capital purchase');
  const disneyCat = CategorizationEngine.categorizeDescription('WDW DISNEY RESORT VACATION', 1420);
  assert.strictEqual(disneyCat.is_one_time, 1, 'Disney Resort > $35 should be flagged as 1-time vacation');
  const daycareExtra = CategorizationEngine.categorizeDescription('SUNNY DAYS CHILDCARE DROP-IN', 95);
  assert.strictEqual(daycareExtra.merchant, 'Sunny Days Childcare (Extra Days)', 'Daycare < $600 should be tagged as Extra Days');
  const vendors = CategorizationEngine.getVendorDirectory();
  assert(Array.isArray(vendors) && vendors.length > 0, 'Should return vendor directory');

  const rawPdfText = [
    '11/14/2026  COSTCO WHSE #0412  $284.50',
    '11/15/2026  AMZN Mktp US*19K2  $64.12'
  ].join('\n');
  const parsedPdf = CategorizationEngine.parseStatementContent(rawPdfText, 'statement.txt');
  assert.strictEqual(parsedPdf.length, 2, 'Should parse copied PDF text lines');
  console.log('   ✓ Statement parser & auto-categorizer verified.');

  console.log('4. Testing learnMerchantRule transaction type synchronization...');
  const transferCat = db.prepare("SELECT id FROM categories WHERE slug = 'savings_transfer'").get();
  const expenseCat = db.prepare("SELECT id FROM categories WHERE slug = 'household'").get();
  const info = db.prepare(`
    INSERT INTO transactions (tx_date, merchant, raw_description, amount, type, category_id, member, account_name, tx_hash)
    VALUES ('2026-10-28', 'Custom Savings Vault', 'CUSTOM SAVINGS VAULT TRANSFER 9912', 500, 'expense', ?, 'Joint', 'Primary Checking', 'test-hash-rule-sync')
  `).run(expenseCat.id);
  CategorizationEngine.learnMerchantRule('CUSTOM SAVINGS VAULT TRANSFER 9912', 'Custom Savings Vault', transferCat.id, 1);
  const updatedTx = db.prepare('SELECT category_id, type FROM transactions WHERE id = ?').get(info.lastInsertRowid);
  assert.strictEqual(updatedTx.category_id, transferCat.id, 'Should update category_id via learned rule');
  assert.strictEqual(updatedTx.type, 'transfer', 'Should synchronize transaction type to transfer when recategorized');
  console.log('   ✓ Merchant rule learning & transaction type synchronization verified.');

  console.log('5. Testing ReceiptSyncEngine item parsing & credit card auto-matching...');
  const sampleReceipt = [
    'Costco Wholesale #0412',
    '10/14/2026',
    '123456 KIRKLAND PAPER TOWELS 19.99',
    '789012 ORGANIC STRAWBERRIES 8.99',
    'TAX 2.15',
    'TOTAL 31.13'
  ].join('\n');
  const parsedReceipt = CategorizationEngine.parseReceiptContent(sampleReceipt, 'Costco.txt');
  assert(parsedReceipt.items.length >= 2, 'Should extract itemized receipt lines');
  const batchResult = ReceiptSyncEngine.importBulkReceipts(db, [{
    vendor_slug: 'costco',
    merchant: 'Costco Wholesale',
    receipt_date: '2026-10-14',
    total_amount: 31.13,
    tax_amount: 2.15,
    items: parsedReceipt.items
  }], { sync_method: 'verify_test' });
  assert.strictEqual(batchResult.imported_receipts, 1, 'Should persist receipt and items in database');
  assert(batchResult.total_items >= 2, 'Should persist itemized receipt lines');
  console.log('   ✓ Receipt parser & transaction matcher verified.');

  console.log('6. Testing Self-Improving Recommendation Engine & Preference Memory...');
  const initialRecs = await ForecastAndRecommendationEngine.generateRecommendations(true);
  assert(initialRecs.recommendations.length > 0, 'Should generate initial recommendations');

  const targetRec = initialRecs.recommendations[0];
  const fb = ForecastAndRecommendationEngine.recordFeedback(
    targetRec.id,
    'dismiss',
    'non_negotiable',
    'Do not cut this priority'
  );
  assert(fb.learnedRule.length > 0, 'Should synthesize a learned preference rule');
  assert(fb.weightDelta < 0, 'Should reduce category priority weight after dismissal');
  console.log('   ✓ Self-improving feedback loop & preference memory verified.');

  console.log('7. Testing Annual Tax Returns (2013–Present) Storage, Analytics & Local PDF Parser...');
  TaxReturnEngine.upsert(db, {
    tax_year: 2023,
    filing_status: 'MFJ',
    partner1_wages: 118000,
    partner2_wages: 64000,
    agi: 182000,
    federal_tax: 24500,
    state_local_tax: 7200,
    fica_tax: 13800,
    retirement_401k_employee: 19500,
    hsa_contributions: 3850,
    notes: '2023 baseline'
  });
  const taxAfter2024 = TaxReturnEngine.upsert(db, {
    tax_year: 2024,
    filing_status: 'MFJ',
    partner1_wages: 145000,
    partner2_wages: 70000,
    agi: 215000,
    federal_tax: 31000,
    state_local_tax: 8600,
    fica_tax: 15400,
    retirement_401k_employee: 21000,
    hsa_contributions: 4150,
    rsu_income: 28000,
    notes: 'Employer RSU vests'
  });
  assert.strictEqual(taxAfter2024.returns.length, 2, 'Should store 2 tax years');
  assert.strictEqual(taxAfter2024.summary.latestYear, 2024, 'Latest year should be 2024');
  assert(taxAfter2024.summary.latestYoyGrowthPct > 15, 'Should compute YoY AGI growth');
  assert(taxAfter2024.summary.latestEffectiveFedRate > 14 && taxAfter2024.summary.latestEffectiveFedRate < 15, 'Should compute effective federal tax rate');
  const parsedTaxPdf = TaxReturnEngine.parseTaxText(
    'Form 1040 U.S. Individual Income Tax Return 2024 Married filing jointly\nLine 1z Total amount from Form(s) W-2 $215,000.00\nLine 11 Adjusted gross income $215,000.00\nLine 24 This is your total tax $31,000.00\nBox 12a D 21000.00\nBox 14 RSU 28000.00',
    '2024_1040.pdf'
  );
  assert.strictEqual(parsedTaxPdf.fields.tax_year, 2024, 'Should parse tax year from Form 1040 text');
  assert.strictEqual(parsedTaxPdf.fields.filing_status, 'MFJ', 'Should parse filing status');
  assert.strictEqual(parsedTaxPdf.fields.agi, 215000, 'Should parse Form 1040 AGI');
  assert.strictEqual(parsedTaxPdf.fields.federal_tax, 31000, 'Should parse Form 1040 Line 24 total tax');
  assert.strictEqual(parsedTaxPdf.fields.retirement_401k_employee, 21000, 'Should parse W-2 Box 12 Code D 401k');
  assert.strictEqual(parsedTaxPdf.fields.rsu_income, 28000, 'Should parse Box 14 RSU');

  // Historical 2014 Form 1040 (older line numbers 7 / 37 / 43 / 63 / 76a with IRS leader dots)
  const parsed2014 = TaxReturnEngine.parseTaxText(
    'Form 1040 Department of the Treasury 2014\nSingle\n7 Wages, salaries, tips, etc. Attach Form(s) W-2 . . . 7 58,420.00\n37 Adjusted gross income . . . 37 58,420.00\n43 Taxable income . . . 43 48,270.00\n63 This is your total tax . . . 63 7,912.00\n76a Amount you want refunded to you . . . 76a 640.00',
    'paper_return_scan.jpg'
  );
  assert.strictEqual(parsed2014.doc_type, '1040', 'Should classify 2014 form as 1040');
  assert.strictEqual(parsed2014.fields.tax_year, 2014, 'Should detect 2014 year');
  assert.strictEqual(parsed2014.fields.filing_status, 'Single', 'Should detect Single filing status');
  assert.strictEqual(parsed2014.fields.wages_total, 58420, 'Should parse 2014 Line 7 wages');
  assert.strictEqual(parsed2014.fields.agi, 58420, 'Should parse 2014 Line 37 AGI');
  assert.strictEqual(parsed2014.fields.federal_tax, 7912, 'Should parse 2014 Line 63 total tax');
  assert.strictEqual(parsed2014.fields.federal_refund_or_owed, 640, 'Should parse 2014 Line 76a refund');

  // Noisy OCR W-2 photo text (spaces after commas & decimals)
  const parsedOcrW2Partner1 = TaxReturnEngine.parseTaxText(
    'Form W-2 Wage and Tax Statement 2022\n1 Wages, tips, other comp. 132, 500. 50\n2 Federal income tax withheld 22, 100. 00\n4 Social security tax withheld 9, 114. 00\n6 Medicare tax withheld 1, 921. 25\nBox 12a D 20, 500. 00\nBox 12b W 3, 650. 00\n17 State income tax 4, 200. 00\n19 Local income tax 1, 800. 00',
    '2022_partner1_w2_photo.jpg'
  );
  assert.strictEqual(parsedOcrW2Partner1.doc_type, 'W-2', 'Should classify OCR W-2');
  assert.strictEqual(parsedOcrW2Partner1.fields.wages_total, 132500.5, 'Should clean OCR spaces in Box 1 wages');
  assert.strictEqual(parsedOcrW2Partner1.fields.fica_tax, 11035.25, 'Should sum Box 4 + Box 6 FICA');
  assert.strictEqual(parsedOcrW2Partner1.fields.state_local_tax, 6000, 'Should sum Box 17 + Box 19 state+local');
  assert.strictEqual(parsedOcrW2Partner1.fields.retirement_401k_employee, 20500, 'Should parse OCR Box 12 D');
  assert.strictEqual(parsedOcrW2Partner1.fields.hsa_contributions, 3650, 'Should parse OCR Box 12 W');

  // Scanned empty PDF should flag needs_ocr
  const emptyScan = TaxReturnEngine.parseTaxText('', '2015_scanned_1040.pdf');
  assert.strictEqual(emptyScan.needs_ocr, true, 'Empty PDF text should set needs_ocr=true');
  assert.strictEqual(emptyScan.fields.tax_year, 2015, 'Should still infer year from filename');

  // Multi-document merge: 2022 1040 + Partner 1 W-2 + Partner 2 W-2 (order-independent)
  const parsedOcrW2Partner2 = TaxReturnEngine.parseTaxText(
    'Form W-2 Wage and Tax Statement 2022\n1 Wages, tips, other comp. 65,000.00\n2 Federal income tax withheld 7,500.00\n4 Social security tax withheld 4,030.00\n6 Medicare tax withheld 942.50\nBox 12a D 3,575.00\n17 State income tax 2,100.00',
    '2022_partner2_w2.jpg'
  );
  const parsed2022Form1040 = TaxReturnEngine.parseTaxText(
    'Form 1040 U.S. Individual Income Tax Return 2022 Married filing jointly\nLine 1z Total amount from Form(s) W-2 $197,500.50\nLine 11 Adjusted gross income $198,200.00\nLine 24 This is your total tax $27,400.00',
    '2022_1040.pdf'
  );
  const mergedDocs = TaxReturnEngine.mergeParsedDocuments([
    { filename: '2022_1040.pdf', ...parsed2022Form1040 },
    { filename: '2022_partner1_w2_photo.jpg', ...parsedOcrW2Partner1 },
    { filename: '2022_partner2_w2.jpg', ...parsedOcrW2Partner2 },
    { filename: '2014_paper.jpg', ...parsed2014 }
  ]);
  assert.strictEqual(mergedDocs.length, 2, 'Should merge 4 files into 2 tax years (2014 & 2022)');
  const row2022 = mergedDocs.find(r => r.tax_year === 2022);
  assert.strictEqual(row2022.agi, 198200, 'Should preserve Form 1040 AGI');
  assert.strictEqual(row2022.federal_tax, 27400, 'Should preserve Form 1040 total federal tax');
  assert.strictEqual(row2022.retirement_401k_employee, 24075, 'Should sum employee 401k across both spouses W-2s');
  assert.strictEqual(row2022.fica_tax, 16007.75, 'Should sum FICA across both spouses W-2s');
  assert.strictEqual(row2022.state_local_tax, 8100, 'Should sum state+local tax across both spouses W-2s');

  // Bulk upsert honoring skip flag
  const bulkRes = TaxReturnEngine.bulkUpsert(db, [
    { ...mergedDocs[0], notes: 'Bulk paper 2014' },
    { ...row2022, notes: 'Bulk merged 2022' },
    { tax_year: 2013, wages_total: 40000, skip: true }
  ]);
  assert.strictEqual(bulkRes.saved_count, 2, 'Bulk upsert should save 2 non-skipped rows');
  assert.strictEqual(bulkRes.returns.length, 4, 'DB should now contain 4 tax years (2014, 2022, 2023, 2024)');
  assert.strictEqual(bulkRes.summary.earliestYear, 2014, 'Earliest year should be 2014 (skipped 2013 excluded)');
  console.log('   ✓ Annual tax return storage, 2013-2025 OCR/PDF parser, multi-doc merge & bulk upsert verified.');

  console.log('8. Testing Financial Math Regressions (All/Steady Net Worth, Spread Insurance, Multi-Card, Waterfall)...');
  const dashAvg = ForecastAndRecommendationEngine.getDashboardAnalytics('avg');
  const dashAll = ForecastAndRecommendationEngine.getDashboardAnalytics('all');
  const dashSteady = ForecastAndRecommendationEngine.getDashboardAnalytics('steady');
  assert.strictEqual(
    dashAll.netWorthSummary.totals.projected12MoNetWorth,
    dashAvg.netWorthSummary.totals.projected12MoNetWorth,
    'All-Statements mode must NOT multiply Net Worth 12-month projection by month count'
  );
  assert.strictEqual(
    dashAll.netWorthSummary.totals.monthlyNetWorthVelocity,
    dashAvg.netWorthSummary.totals.monthlyNetWorthVelocity,
    'All-Statements mode must keep unscaled monthly Net Worth velocity'
  );
  assert(
    (dashSteady.memberSplit.Joint + dashSteady.memberSplit['Partner 1'] + dashSteady.memberSplit['Partner 2']) > 0,
    'Steady-State mode must populate memberSplit'
  );
  assert(
    dashAvg.cashWaterfall.vestedStockBalance < (dashAvg.netWorthSummary.totals.investmentsTotal),
    'Kids custodial account must be excluded from liquid vestedStockBalance'
  );
  assert.strictEqual(
    ForecastAndRecommendationEngine.updateNetWorthAccount('primary_checking', Number.NaN, '2026-10-01'),
    null,
    'updateNetWorthAccount must reject NaN'
  );
  assert.strictEqual(
    ForecastAndRecommendationEngine.updateNetWorthAccount('primary_checking', Number.POSITIVE_INFINITY, '2026-10-01'),
    null,
    'updateNetWorthAccount must reject Infinity'
  );

  // Test fixed Insurance with spread_months = 6 ($1,200 single charge => $200/mo in avg & steady)
  const insCatRow = db.prepare("SELECT id FROM categories WHERE slug = 'insurance'").get();
  db.prepare('DELETE FROM transactions WHERE category_id = ?').run(insCatRow.id);
  db.prepare(`
    INSERT INTO transactions (tx_date, merchant, raw_description, amount, type, category_id, spread_months, is_recurring, is_one_time, member, account_name, tx_hash)
    VALUES ('2026-10-05', 'State Farm Auto', 'STATE FARM 6MO POLICY', 1200, 'expense', ?, 6, 1, 0, 'Joint', 'Primary Checking', 'test-ins-spread-6')
  `).run(insCatRow.id);
  const dashAfterSpread = ForecastAndRecommendationEngine.getDashboardAnalytics('avg');
  const insMetricAvg = dashAfterSpread.categoryAnalytics.find(c => c.slug === 'insurance');
  assert.strictEqual(insMetricAvg.current_spend, 200, 'Fixed 6-month $1,200 Insurance bill must amortize to $200/mo in avg mode');
  const dashSteadyAfterSpread = ForecastAndRecommendationEngine.getDashboardAnalytics('steady');
  const insMetricSteady = dashSteadyAfterSpread.categoryAnalytics.find(c => c.slug === 'insurance');
  assert.strictEqual(insMetricSteady.current_spend, 200, 'Fixed 6-month $1,200 Insurance bill must amortize to $200/mo in steady mode');

  // Test countEffectiveMonths overlap across 2 cards in the same single month
  const overlapCount = ForecastAndRecommendationEngine.countEffectiveMonths([
    { tx_date: '2026-10-02', account_name: 'Costco Visa' },
    { tx_date: '2026-10-15', account_name: 'Household Credit Card' }
  ]);
  assert.strictEqual(overlapCount, 1, 'Two overlapping credit cards in the same month must count as 1 effective month');
  console.log('   ✓ Financial math regressions verified.');

  console.log('9. Testing Real-World Tax Parser, Roth 401(k) & Order-Independent Merge Regressions...');
  // W-2 Copy B mentioning "Form 1040" in instructions footer + street address D/W false-positive traps + side-by-side Box 1/2
  const w2CopyB = TaxReturnEngine.parseTaxText(
    [
      'Form W-2 Wage and Tax Statement 2024',
      'Copy B—To Be Filed With Employee’s FEDERAL Tax Return (Attach to Form 1040)',
      '123 W Main St Suite D Springfield IL 62701',
      '1 Wages, tips, other comp. 110,000.00  2 Federal income tax withheld 18,500.00',
      '4 Social security tax withheld 6,820.00  6 Medicare tax withheld 1,595.00',
      'Box 12a D 15,000.00',
      'Box 12b AA 5,000.00',
      'Box 12c W 3,200.00'
    ].join('\n'),
    '2024_w2_copy_b.pdf'
  );
  assert.strictEqual(w2CopyB.doc_type, 'W-2', 'W-2 Copy B referencing Form 1040 in footer must remain doc_type W-2');
  assert.strictEqual(w2CopyB.fields.wages_total, 110000, 'Side-by-side W-2 Box 1 must stop before Box 2');
  assert.strictEqual(w2CopyB.fields.federal_tax, 18500, 'Side-by-side W-2 Box 2 must parse federal withheld');
  assert.strictEqual(w2CopyB.fields.retirement_401k_employee, 15000, 'Box 12 Code D must ignore Suite D 62701 address');
  assert.strictEqual(w2CopyB.fields.retirement_401k_roth, 5000, 'Box 12 Code AA must track Roth 401(k) separately');
  assert.strictEqual(w2CopyB.fields.hsa_contributions, 3200, 'Box 12 Code W must ignore W Main St');

  // Blank Form 1040 lines & multi-checkbox filing status
  const blank1040 = TaxReturnEngine.parseTaxText(
    [
      'Form 1040 U.S. Individual Income Tax Return 2024',
      'Filing Status: Single  [X] Married filing jointly  Married filing separately  Head of household',
      '1a Total amount from Form(s) W-2, box 1 . . . 1a 195,000.00',
      '11 This is your adjusted gross income . . . 11',
      '35a Amount you want refunded to you (see Form 8888) . . . 35a'
    ].join('\n'),
    '2024_1040_partial.pdf'
  );
  assert.strictEqual(blank1040.fields.filing_status, 'MFJ', 'Multi-checkbox 1040 must pick checked MFJ box');
  assert.strictEqual(blank1040.fields.wages_total, 195000, '2022–2026 Line 1a wages must parse cleanly');
  assert.strictEqual(blank1040.fields.agi, undefined, 'Blank Line 11 must NOT parse line number 11 as $11 AGI');
  assert.strictEqual(blank1040.fields.federal_refund_or_owed, undefined, 'Blank Line 35a with Form 8888 must NOT parse 8888 or 35 as refund');

  // Non-consecutive years (2014 -> 2022) must NOT label 8-year jump as YoY
  const analyticsCheck = TaxReturnEngine.getAll(db);
  const y2022 = analyticsCheck.timeline.find(r => r.tax_year === 2022);
  assert.strictEqual(y2022.yoy_growth_pct, null, 'Non-consecutive 2014->2022 gap must set yoy_growth_pct to null');
  assert.strictEqual(y2022.year_gap, 8, 'Year gap between 2014 and 2022 should be 8');
  assert(y2022.annualized_growth_pct > 10 && y2022.annualized_growth_pct < 25, 'Should compute annualized CAGR for multi-year gaps');

  // Roth 401(k) must NOT be double-counted into true_gross_income
  const rothCheck = TaxReturnEngine.computeAnalytics([{
    tax_year: 2025, filing_status: 'MFJ', wages_total: 200000, agi: 200000,
    federal_tax: 30000, state_local_tax: 8000, fica_tax: 14000,
    retirement_401k_employee: 15000, retirement_401k_roth: 8000, hsa_contributions: 4000
  }]);
  assert.strictEqual(rothCheck.timeline[0].true_gross_income, 219000, 'true_gross_income adds pre-tax 401k + HSA only (not Roth 401k already in W-2 Box 1)');
  assert.strictEqual(rothCheck.timeline[0].personal_retirement_total, 27000, 'personal_retirement_total sums pre-tax + Roth 401k + HSA');

  // Order-independent merge + duplicate W-2 dedup
  const orderA = TaxReturnEngine.mergeParsedDocuments([
    { filename: 'w2_p1.pdf', ...parsedOcrW2Partner1 },
    { filename: '1040.pdf', ...parsed2022Form1040 },
    { filename: 'w2_p2.pdf', ...parsedOcrW2Partner2 },
    { filename: 'w2_p1_dup.pdf', ...parsedOcrW2Partner1 }
  ])[0];
  const orderB = TaxReturnEngine.mergeParsedDocuments([
    { filename: '1040.pdf', ...parsed2022Form1040 },
    { filename: 'w2_p2.pdf', ...parsedOcrW2Partner2 },
    { filename: 'w2_p1.pdf', ...parsedOcrW2Partner1 }
  ])[0];
  assert.strictEqual(orderA.wages_total, orderB.wages_total, 'Merge wages must be order-independent');
  assert.strictEqual(orderA.retirement_401k_employee, orderB.retirement_401k_employee, 'Duplicate W-2 in batch must be deduplicated');
  assert.strictEqual(orderA.fica_tax, orderB.fica_tax, 'Merge FICA must be order-independent and deduplicated');

  // sanitizeRecord formatted strings + edit_id year rename
  const cleanSan = TaxReturnEngine.sanitizeRecord({ tax_year: '2021', filing_status: 'mfj', wages_total: '$140,250.50', agi: '$142,000' });
  assert.strictEqual(cleanSan.filing_status, 'MFJ');
  assert.strictEqual(cleanSan.wages_total, 140250.5);
  const afterAdd2021 = TaxReturnEngine.upsert(db, cleanSan);
  const rec2021 = afterAdd2021.returns.find(r => r.tax_year === 2021);
  const afterRename = TaxReturnEngine.upsert(db, { ...cleanSan, tax_year: 2020, edit_id: rec2021.id });
  assert(!afterRename.returns.some(r => r.tax_year === 2021), 'edit_id year rename must delete old year row');
  assert(afterRename.returns.some(r => r.tax_year === 2020), 'edit_id year rename must save new year row');
  console.log('   ✓ Real-world tax parser, Roth 401(k), order-independent merge & year rename verified.');

  console.log('10. Testing Security, Salted Password Hashing, Rule Prefix Guard & Receipt Collision Prevention...');
  const h1 = hashPassword('MySecurePass123');
  const h2 = hashPassword('MySecurePass123');
  assert(h1.startsWith('scrypt_v3$') && h1 !== h2, 'hashPassword must generate unique random salt per password');
  assert.strictEqual(verifyPassword('MySecurePass123', h1), true, 'verifyPassword must validate matching password');
  assert.strictEqual(verifyPassword('WrongPass123', h1), false, 'verifyPassword must reject wrong password');

  // Intra-statement occurrenceIndex produces distinct tx_hash for identical same-day charges
  const dupHash0 = computeTxHash('2026-10-10', 12.5, 'STARBUCKS #44', 0);
  const dupHash1 = computeTxHash('2026-10-10', 12.5, 'STARBUCKS #44', 1);
  assert.notStrictEqual(dupHash0, dupHash1, 'Same-day identical charges with different occurrenceIndex must produce distinct hashes');

  // learnMerchantRule strips generic prefix & exposes retroactively_updated
  const learnedGeneric = CategorizationEngine.learnMerchantRule('POS DEBIT CARD PURCHASE BLUE BOTTLE COFFEE 123', 'Blue Bottle', expenseCat.id, 0);
  assert(!learnedGeneric.pattern.startsWith('POS DEBIT'), `Generic prefix should be stripped from learned pattern (got "${learnedGeneric.pattern}")`);
  assert.strictEqual(learnedGeneric.retroactively_updated, learnedGeneric.updatedChanges, 'learnMerchantRule must expose both updatedChanges and retroactively_updated');

  // findMatchingTransactionForReceipt refuses to re-match an already-linked transaction
  const txCostco = db.prepare(`
    INSERT INTO transactions (tx_date, merchant, raw_description, amount, type, category_id, member, account_name, tx_hash)
    VALUES ('2026-10-20', 'Costco Wholesale', 'COSTCO WHSE #0412', 88.42, 'expense', ?, 'Joint', 'Costco Visa', 'test-rec-match-unique')
  `).run(expenseCat.id);
  const firstMatch = CategorizationEngine.findMatchingTransactionForReceipt('2026-10-20', 88.42, 'Costco Wholesale');
  assert.strictEqual(Number(firstMatch?.id), Number(txCostco.lastInsertRowid), 'Should match unlinked transaction');
  db.prepare(`INSERT INTO receipts (transaction_id, merchant, receipt_date, total_amount, status) VALUES (?, 'Costco Wholesale', '2026-10-20', 88.42, 'matched')`).run(txCostco.lastInsertRowid);
  const secondMatch = CategorizationEngine.findMatchingTransactionForReceipt('2026-10-20', 88.42, 'Costco Wholesale');
  assert.strictEqual(secondMatch, null, 'Already-linked transaction must NOT be matched by a second receipt');
  console.log('   ✓ Security hashing, tx_hash collision guard, rule prefix stripping & receipt lock verified.');

  console.log('\nAll 10 verification suites passed 100%!');
}

runTests()
  .catch(err => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => {
    try {
      db.close();
      fs.rmSync(tmpDataDir, { recursive: true, force: true });
    } catch {}
  });
