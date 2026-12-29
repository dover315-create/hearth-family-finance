const { CategorizationEngine } = require('./CategorizationEngine');
const { computeTxHash } = require('./db');

const TRACKED_VENDORS = [
  {
    slug: 'amazon',
    name: 'Amazon.com',
    icon: '📦',
    matchSql: "(UPPER(merchant) LIKE '%AMAZON%' OR UPPER(merchant) LIKE '%AMZN%' OR UPPER(raw_description) LIKE '%AMAZON%' OR UPPER(raw_description) LIKE '%AMZN%')",
    portalUrl: 'https://www.amazon.com/gp/css/order-history',
    instructions: 'Log into Amazon -> Orders, then run the 1-Click Amazon Extractor (or drop your Amazon Order History CSV/PDFs).'
  },
  {
    slug: 'costco',
    name: 'Costco Wholesale',
    icon: '🛒',
    matchSql: "(UPPER(merchant) LIKE '%COSTCO%' OR UPPER(raw_description) LIKE '%COSTCO%')",
    portalUrl: 'https://www.costco.com/OrderStatusCmd',
    instructions: 'Log into Costco.com -> Orders & Purchases (Warehouse & Online tabs), then run the 1-Click Costco Extractor.'
  },
  {
    slug: 'kroger',
    name: 'Kroger (Plus Card & Pickup)',
    icon: '🍎',
    matchSql: "(UPPER(merchant) LIKE '%KROGER%' OR UPPER(raw_description) LIKE '%KROGER%')",
    portalUrl: 'https://www.kroger.com/mypurchases',
    instructions: 'Log into Kroger.com -> My Purchases (includes in-store Kroger Plus Card scans!), then run the 1-Click Kroger Extractor.'
  },
  {
    slug: 'aldi',
    name: 'ALDI Groceries',
    icon: '🥑',
    matchSql: "(UPPER(merchant) LIKE '%ALDI%' OR UPPER(raw_description) LIKE '%ALDI%')",
    portalUrl: 'https://www.aldi.us/',
    instructions: 'Snap a photo of your paper ALDI receipt (supports multiple photos at once with free built-in OCR!).'
  }
];

class ReceiptSyncEngine {
  static ensureSchema(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS vendor_sync_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        vendor_slug TEXT NOT NULL,
        vendor_name TEXT NOT NULL,
        last_pull_at TEXT NOT NULL DEFAULT (datetime('now')),
        coverage_start TEXT DEFAULT '',
        coverage_end TEXT DEFAULT '',
        receipts_imported INTEGER NOT NULL DEFAULT 0,
        items_imported INTEGER NOT NULL DEFAULT 0,
        sync_method TEXT NOT NULL DEFAULT 'batch_upload',
        notes TEXT DEFAULT ''
      );
    `);
    const recCols = db.prepare("PRAGMA table_info(receipts)").all().map(c => c.name);
    if (!recCols.includes('order_id')) {
      db.exec("ALTER TABLE receipts ADD COLUMN order_id TEXT DEFAULT ''");
    }
    if (!recCols.includes('vendor_slug')) {
      db.exec("ALTER TABLE receipts ADD COLUMN vendor_slug TEXT DEFAULT ''");
    }
  }

  static detectVendorSlug(merchantOrText = '') {
    const s = String(merchantOrText || '').toUpperCase();
    if (/AMAZON|AMZN/.test(s)) return 'amazon';
    if (/COSTCO/.test(s)) return 'costco';
    if (/KROGER/.test(s)) return 'kroger';
    if (/ALDI/.test(s)) return 'aldi';
    if (/TARGET/.test(s)) return 'target';
    if (/WALMART|WAL-MART/.test(s)) return 'walmart';
    return 'other';
  }

  static canonicalMerchantName(slug, fallback = 'Store Receipt') {
    if (slug === 'amazon') return 'Amazon.com';
    if (slug === 'costco') return 'Costco Wholesale';
    if (slug === 'kroger') return 'Kroger';
    if (slug === 'aldi') return 'ALDI Groceries';
    if (slug === 'target') return 'Target';
    if (slug === 'walmart') return 'Walmart';
    return fallback || 'Store Receipt';
  }

  static getVendorSyncStatus(db) {
    this.ensureSchema(db);
    try { CategorizationEngine.reconcilePendingReceipts(); } catch {}
    const now = new Date();
    const vendors = TRACKED_VENDORS.map(v => {
      const latestLog = db.prepare(`
        SELECT * FROM vendor_sync_logs
        WHERE vendor_slug = ?
        ORDER BY id DESC LIMIT 1
      `).get(v.slug);
      const recMatchSql = v.matchSql.replace(/raw_description/g, 'filename');
      const latestReceipt = db.prepare(`
        SELECT MAX(created_at) as last_created, MAX(receipt_date) as max_date, MIN(receipt_date) as min_date, COUNT(*) as total_receipts
        FROM receipts
        WHERE vendor_slug = ? OR ${recMatchSql}
      `).get(v.slug);
      const lastPullIso = latestLog?.last_pull_at || latestReceipt?.last_created || null;
      let daysSincePull = null;
      if (lastPullIso) {
        const pullDate = new Date(lastPullIso.endsWith('Z') ? lastPullIso : `${lastPullIso.replace(' ', 'T')}Z`);
        if (!isNaN(pullDate.getTime())) {
          daysSincePull = Math.max(0, Math.floor((now.getTime() - pullDate.getTime()) / (1000 * 60 * 60 * 24)));
        }
      }
      const hasRealTx = db.prepare("SELECT COUNT(*) as c FROM transactions WHERE is_demo = 0").get().c > 0;
      const demoFilter = hasRealTx ? 'AND t.is_demo = 0' : '';
      const txRows = db.prepare(`
        SELECT t.id, t.tx_date, t.merchant, t.amount, t.account_name,
               r.id as receipt_id,
               (SELECT COUNT(*) FROM receipt_items ri WHERE ri.receipt_id = r.id) as item_count
        FROM transactions t
        LEFT JOIN receipts r ON r.transaction_id = t.id
        WHERE t.type = 'expense' ${demoFilter}
          AND ${v.matchSql.replace(/merchant/g, 't.merchant').replace(/raw_description/g, 't.raw_description')}
        ORDER BY t.tx_date DESC
      `).all();
      const totalCharges = txRows.length;
      const itemizedCharges = txRows.filter(r => r.receipt_id).length;
      const missingCharges = txRows.filter(r => !r.receipt_id);
      let status = 'never';
      let statusLabel = 'Never Pulled';
      if (daysSincePull !== null) {
        if (daysSincePull <= 24 && missingCharges.length === 0) {
          status = 'up_to_date';
          statusLabel = `Up to Date (${daysSincePull === 0 ? 'Today' : `${daysSincePull}d ago`})`;
        } else if (daysSincePull <= 31) {
          status = missingCharges.length > 0 ? 'due_soon' : 'up_to_date';
          statusLabel = daysSincePull === 0 ? 'Pulled Today' : `Pulled ${daysSincePull}d ago`;
        } else {
          status = 'behind';
          statusLabel = `Behind (${daysSincePull}d since last pull)`;
        }
      } else if (itemizedCharges > 0) {
        status = missingCharges.length === 0 ? 'up_to_date' : 'due_soon';
        statusLabel = `${itemizedCharges}/${totalCharges} Itemized`;
      } else if (totalCharges > 0) {
        status = 'behind';
        statusLabel = `${totalCharges} Statement Charge${totalCharges === 1 ? '' : 's'} Missing Receipts`;
      }
      return {
        slug: v.slug,
        name: v.name,
        icon: v.icon,
        portal_url: v.portalUrl,
        instructions: v.instructions,
        last_pull_at: lastPullIso,
        days_since_pull: daysSincePull,
        coverage_start: latestLog?.coverage_start || latestReceipt?.min_date || '',
        coverage_end: latestLog?.coverage_end || latestReceipt?.max_date || '',
        total_receipts_saved: Number(latestReceipt?.total_receipts || 0),
        total_cc_charges: totalCharges,
        itemized_cc_charges: itemizedCharges,
        missing_cc_count: missingCharges.length,
        missing_charges_preview: missingCharges.slice(0, 6).map(m => ({
          id: m.id,
          tx_date: m.tx_date,
          merchant: m.merchant,
          amount: m.amount,
          account_name: m.account_name
        })),
        status,
        status_label: statusLabel
      };
    });
    const recentLogs = db.prepare(`SELECT * FROM vendor_sync_logs ORDER BY id DESC LIMIT 12`).all();
    return { vendors, recent_logs: recentLogs };
  }

  static parseCsvMatrix(csvText) {
    const rows = [];
    let current = [];
    let field = '';
    let inQuotes = false;
    const s = String(csvText || '').replace(/\r\n/g, '\n');
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      const next = s[i + 1];
      if (inQuotes) {
        if (ch === '"' && next === '"') { field += '"'; i++; }
        else if (ch === '"') { inQuotes = false; }
        else { field += ch; }
      } else {
        if (ch === '"') { inQuotes = true; }
        else if (ch === ',') { current.push(field.trim()); field = ''; }
        else if (ch === '\n') {
          current.push(field.trim());
          if (current.some(Boolean)) rows.push(current);
          current = [];
          field = '';
        } else { field += ch; }
      }
    }
    if (field.length > 0 || current.length > 0) {
      current.push(field.trim());
      if (current.some(Boolean)) rows.push(current);
    }
    return rows;
  }

  static parseBulkReceiptsPayload(rawContent, filename = 'receipts_batch.json', vendorHint = '') {
    const text = String(rawContent || '').trim();
    if (!text) return [];
    if (text.startsWith('{') || text.startsWith('[')) {
      try {
        const parsed = JSON.parse(text);
        const fromJson = this.normalizeJsonReceipts(parsed, filename, vendorHint);
        if (fromJson.length > 0) return fromJson;
      } catch {}
    }
    const firstLine = text.split(/\r?\n/)[0] || '';
    if (firstLine.includes(',') && /order|item|product|price|total|date|asin|warehouse|description/i.test(firstLine)) {
      const fromCsv = this.parseCsvReceipts(text, filename, vendorHint);
      if (fromCsv.length > 0) return fromCsv;
    }
    return this.parseMultiTextReceipts(text, filename, vendorHint);
  }

  static normalizeJsonReceipts(data, filename = '', vendorHint = '') {
    const out = [];
    let list = [];
    if (Array.isArray(data)) list = data;
    else if (Array.isArray(data?.receipts)) list = data.receipts;
    else if (Array.isArray(data?.orders)) list = data.orders;
    else if (Array.isArray(data?.data?.getOrders?.orders)) list = data.data.getOrders.orders;
    else if (Array.isArray(data?.data?.receipts)) list = data.data.receipts;
    else if (data && typeof data === 'object' && Array.isArray(data.items)) list = [data];

    for (const entry of list) {
      if (!entry || typeof entry !== 'object') continue;
      const slug = this.detectVendorSlug(entry.vendor_slug || entry.merchant || entry.warehouseName || vendorHint || filename);
      const merchant = entry.merchant || this.canonicalMerchantName(slug, 'Store Receipt');
      const rawDate = entry.receipt_date || entry.date || entry.transactionDate || entry.orderPlacedDate || entry.order_date || '';
      const receiptDate = CategorizationEngine.normalizeDate(String(rawDate).slice(0, 10)) || new Date().toISOString().slice(0, 10);
      const orderId = String(entry.order_id || entry.orderId || entry.orderNumber || entry.transactionBarcode || '').trim();
      const rawItems = Array.isArray(entry.items)
        ? entry.items
        : (Array.isArray(entry.itemArray) ? entry.itemArray : (Array.isArray(entry.orderLineItems) ? entry.orderLineItems : []));
      const items = [];
      for (const it of rawItems) {
        const rawName = String(it.item_name || it.name || it.itemDescription01 || it.description || it.title || it.productName || 'Item').trim();
        if (!rawName) continue;
        const qty = Number(it.quantity || it.unit || it.itemQuantity || 1) || 1;
        const totalVal = Number(it.total_price ?? it.line_total ?? it.amount ?? it.price ?? it.unit_price ?? it.itemUnitPriceAmount ?? 0);
        const unitVal = Number(it.unit_price ?? (qty !== 0 ? (totalVal / qty) : totalVal));
        const cls = CategorizationEngine.classifyReceiptItem(rawName, slug);
        const useClsSub = !it.sub_category || (slug === 'amazon' && it.sub_category === '🥦 Groceries & Fresh Food');
        items.push({
          item_name: rawName.replace(/\s+/g, ' '),
          quantity: qty,
          unit_price: Number(unitVal.toFixed(2)),
          total_price: Number(totalVal.toFixed(2)),
          sub_category: totalVal < 0 ? '🏷️ Instant Coupon / Savings' : (useClsSub ? cls.sub_category : it.sub_category),
          is_impulse: totalVal < 0 ? 0 : (it.is_impulse !== undefined ? (it.is_impulse ? 1 : 0) : cls.is_impulse)
        });
      }
      const itemsSum = Number(items.reduce((s, i) => s + i.total_price, 0).toFixed(2));
      const taxAmount = Math.max(0, Number(entry.tax_amount ?? entry.tax ?? entry.taxes ?? 0));
      let totalAmount = Number(entry.total_amount ?? entry.total ?? entry.orderTotal ?? 0);
      if (!totalAmount || totalAmount <= 0) totalAmount = Number((itemsSum + taxAmount).toFixed(2));
      if (items.length > 0 || totalAmount > 0) {
        out.push({
          vendor_slug: slug,
          merchant,
          order_id: orderId,
          receipt_date: receiptDate,
          total_amount: Number(Math.abs(totalAmount).toFixed(2)),
          tax_amount: Number(taxAmount.toFixed(2)),
          filename: entry.filename || filename,
          items
        });
      }
    }
    return out;
  }

  static parseCsvReceipts(csvText, filename = 'orders.csv', vendorHint = '') {
    const matrix = this.parseCsvMatrix(csvText);
    if (matrix.length < 2) return [];
    const headers = matrix[0].map(h => h.toLowerCase().replace(/[^a-z0-9_]/g, '_'));
    const findCol = (...patterns) => headers.findIndex(h => patterns.some(p => p.test(h)));
    const idxDate = findCol(/order_date|ship_date|transaction_date|^date$/);
    const idxOrder = findCol(/order_id|order_number|receipt_id|transaction_id/);
    const idxTitle = findCol(/product_name|item_name|title|description|^item$/);
    const idxQty = findCol(/quantity|^qty$/);
    const idxUnitPrice = findCol(/unit_price|purchase_price_per_unit|item_price|^price$/);
    const idxLineTotal = findCol(/total_owed|item_subtotal|item_total|line_total|extended_price|^total$|^amount$/);
    const idxTax = findCol(/tax|unit_price_tax|sales_tax/);
    const idxMerchant = findCol(/merchant|store|warehouse|seller|website/);
    if (idxTitle === -1 && idxLineTotal === -1 && idxUnitPrice === -1) return [];

    const defaultSlug = this.detectVendorSlug(`${vendorHint} ${filename} ${headers.join(' ')}`);
    const groups = new Map();
    for (let r = 1; r < matrix.length; r++) {
      const row = matrix[r];
      if (!row || row.length === 0) continue;
      const rawDate = idxDate >= 0 ? row[idxDate] : '';
      const normDate = CategorizationEngine.normalizeDate(String(rawDate).slice(0, 10)) || new Date().toISOString().slice(0, 10);
      const orderId = idxOrder >= 0 ? String(row[idxOrder] || '').trim() : '';
      const rawMerchant = idxMerchant >= 0 ? row[idxMerchant] : '';
      const slug = this.detectVendorSlug(`${rawMerchant} ${defaultSlug}`);
      const merchant = this.canonicalMerchantName(slug, rawMerchant || 'Amazon.com');
      const itemName = idxTitle >= 0 ? String(row[idxTitle] || '').trim() : 'Order Item';
      if (!itemName || /^(subtotal|total|tax)$/i.test(itemName)) continue;
      const cleanMoney = (val) => {
        if (!val) return 0;
        const n = parseFloat(String(val).replace(/[^0-9.-]/g, ''));
        return isNaN(n) ? 0 : n;
      };
      const qty = Math.max(1, cleanMoney(idxQty >= 0 ? row[idxQty] : 1) || 1);
      const unitPrice = cleanMoney(idxUnitPrice >= 0 ? row[idxUnitPrice] : 0);
      const tax = Math.max(0, cleanMoney(idxTax >= 0 ? row[idxTax] : 0));
      let lineTotal = cleanMoney(idxLineTotal >= 0 ? row[idxLineTotal] : 0);
      if (!lineTotal && unitPrice) lineTotal = Number((unitPrice * qty).toFixed(2));
      if (lineTotal === 0 && unitPrice === 0) continue;
      const itemPriceExclTax = (idxLineTotal >= 0 && /total_owed/i.test(headers[idxLineTotal]) && tax > 0 && lineTotal > tax)
        ? Number((lineTotal - tax).toFixed(2))
        : lineTotal;
      const groupKey = orderId ? `${slug}|${orderId}` : `${slug}|${normDate}`;
      if (!groups.has(groupKey)) {
        groups.set(groupKey, {
          vendor_slug: slug,
          merchant,
          order_id: orderId,
          receipt_date: normDate,
          total_amount: 0,
          tax_amount: 0,
          filename,
          items: []
        });
      }
      const grp = groups.get(groupKey);
      const cls = CategorizationEngine.classifyReceiptItem(itemName, slug);
      grp.items.push({
        item_name: itemName.slice(0, 140),
        quantity: qty,
        unit_price: unitPrice || Number((itemPriceExclTax / qty).toFixed(2)),
        total_price: Number(itemPriceExclTax.toFixed(2)),
        sub_category: itemPriceExclTax < 0 ? '🏷️ Instant Coupon / Savings' : cls.sub_category,
        is_impulse: itemPriceExclTax < 0 ? 0 : cls.is_impulse
      });
      grp.tax_amount = Number((grp.tax_amount + tax).toFixed(2));
      grp.total_amount = Number((grp.total_amount + itemPriceExclTax + tax).toFixed(2));
    }
    return Array.from(groups.values());
  }

  static parseMultiTextReceipts(text, filename = 'receipt.txt', vendorHint = '') {
    const chunks = text.split(/(?:^|\n)\s*(?:={3,}\s*RECEIPT\s*={3,}|-{3,}\s*RECEIPT.*|RECEIPT\s*#\d+)\s*(?:\n|$)/i)
      .map(c => c.trim())
      .filter(Boolean);
    const out = [];
    for (const chunk of chunks) {
      const parsed = CategorizationEngine.parseReceiptContent(chunk, filename);
      const slug = this.detectVendorSlug(`${vendorHint} ${parsed.merchant} ${filename} ${chunk.slice(0, 200)}`);
      const merchant = vendorHint ? this.canonicalMerchantName(slug, parsed.merchant) : parsed.merchant;
      if (parsed.items.length > 0 || parsed.total_amount > 0) {
        out.push({
          vendor_slug: slug,
          merchant,
          order_id: '',
          receipt_date: parsed.receipt_date,
          total_amount: parsed.total_amount,
          tax_amount: parsed.tax_amount,
          filename,
          items: parsed.items
        });
      }
    }
    return out;
  }

  static previewBulkReceipts(db, receiptsList) {
    this.ensureSchema(db);
    const enriched = [];
    let matchedCount = 0;
    let totalItems = 0;
    for (const r of receiptsList) {
      const match = CategorizationEngine.findMatchingTransactionForReceipt(r.receipt_date, r.total_amount, r.merchant);
      if (match) matchedCount++;
      totalItems += (r.items || []).length;
      enriched.push({ ...r, matched_transaction: match || null });
    }
    return {
      receipts_count: enriched.length,
      matched_count: matchedCount,
      pending_count: enriched.length - matchedCount,
      total_items_count: totalItems,
      receipts: enriched
    };
  }

  static importBulkReceipts(db, receiptsList, options = {}) {
    this.ensureSchema(db);
    try { CategorizationEngine.reconcilePendingReceipts(); } catch {}
    const createUnmatched = Boolean(options.create_transactions_if_unmatched);
    const syncMethod = String(options.sync_method || 'bulk_import');
    let importedReceipts = 0;
    let matchedReceipts = 0;
    let pendingReceipts = 0;
    let totalItemsInserted = 0;
    const vendorStats = new Map();
    const parseMoney = (v) => {
      const n = typeof v === 'string' ? parseFloat(v.replace(/[^0-9.-]/g, '')) : Number(v);
      return Number.isFinite(n) ? n : 0;
    };
    const insReceipt = db.prepare(`
      INSERT INTO receipts (transaction_id, merchant, receipt_date, total_amount, tax_amount, filename, status, order_id, vendor_slug)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insItem = db.prepare(`
      INSERT INTO receipt_items (receipt_id, item_name, quantity, unit_price, total_price, sub_category, is_impulse)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const r of receiptsList) {
        const slug = r.vendor_slug || this.detectVendorSlug(r.merchant);
        const merchant = String(r.merchant || this.canonicalMerchantName(slug)).trim();
        const receiptDate = CategorizationEngine.normalizeDate(r.receipt_date) || new Date().toISOString().slice(0, 10);
        const totalAmount = Math.abs(parseMoney(r.total_amount));
        const taxAmount = Math.max(0, parseMoney(r.tax_amount));
        const orderId = String(r.order_id || '').trim();
        const filename = String(r.filename || 'bulk_receipt.json');
        const items = Array.isArray(r.items) ? r.items : [];
        if (totalAmount <= 0 && items.length === 0) continue;
        if (orderId) {
          db.prepare('DELETE FROM receipt_items WHERE receipt_id IN (SELECT id FROM receipts WHERE order_id = ? AND vendor_slug = ?)').run(orderId, slug);
          db.prepare('DELETE FROM receipts WHERE order_id = ? AND vendor_slug = ?').run(orderId, slug);
        }
        let txId = r.transaction_id ? Number(r.transaction_id) : null;
        if (!txId) {
          const match = CategorizationEngine.findMatchingTransactionForReceipt(receiptDate, totalAmount, slug || merchant);
          if (match) txId = match.id;
        }
        if (!txId && createUnmatched && totalAmount > 0) {
          const autoCat = CategorizationEngine.categorizeDescription(merchant, totalAmount);
          const hashKey = orderId ? `RECEIPT_${slug}_${orderId}` : `RECEIPT_${slug}_${merchant}_${receiptDate}`;
          const hash = computeTxHash(receiptDate, hashKey, totalAmount);
          const existingTx = db.prepare('SELECT id FROM transactions WHERE tx_hash = ?').get(hash);
          if (existingTx) {
            txId = Number(existingTx.id);
          } else {
            const txInfo = db.prepare(`
              INSERT INTO transactions
              (tx_date, merchant, raw_description, amount, type, category_id, member, account_name, is_recurring, spread_months, source, tx_hash, is_demo)
              VALUES (?, ?, ?, ?, 'expense', ?, 'Joint', 'Household Credit Card', 0, 1, 'receipt_upload', ?, 0)
            `).run(receiptDate, autoCat.merchant, `${merchant}${orderId ? ` #${orderId}` : ''} (Itemized Receipt)`, totalAmount, autoCat.category_id, hash);
            txId = Number(txInfo.lastInsertRowid);
          }
        }
        if (txId) {
          db.prepare('DELETE FROM receipt_items WHERE receipt_id IN (SELECT id FROM receipts WHERE transaction_id = ?)').run(txId);
          db.prepare('DELETE FROM receipts WHERE transaction_id = ?').run(txId);
        }
        const status = txId ? 'matched' : 'pending';
        if (txId) matchedReceipts++;
        else pendingReceipts++;
        const recInfo = insReceipt.run(txId, merchant, receiptDate, totalAmount, taxAmount, filename, status, orderId, slug);
        const receiptId = recInfo.lastInsertRowid;
        for (const it of items) {
          const cls = CategorizationEngine.classifyReceiptItem(it.item_name, slug);
          const useClsSub = !it.sub_category || (slug === 'amazon' && it.sub_category === '🥦 Groceries & Fresh Food');
          const qty = Math.max(0.01, parseMoney(it.quantity || 1));
          const totalVal = parseMoney(it.total_price);
          const unitVal = it.unit_price !== undefined && it.unit_price !== null && String(it.unit_price).trim() !== ''
            ? parseMoney(it.unit_price)
            : (qty ? totalVal / qty : totalVal);
          insItem.run(
            receiptId,
            String(it.item_name || 'Item').trim() || 'Item',
            Number(qty.toFixed(3)),
            Number(unitVal.toFixed(2)),
            Number(totalVal.toFixed(2)),
            useClsSub ? cls.sub_category : it.sub_category,
            it.is_impulse !== undefined ? (it.is_impulse ? 1 : 0) : cls.is_impulse
          );
          totalItemsInserted++;
        }
        importedReceipts++;
        if (!vendorStats.has(slug)) {
          vendorStats.set(slug, {
            slug,
            name: this.canonicalMerchantName(slug, merchant),
            receipts: 0,
            items: 0,
            minDate: receiptDate,
            maxDate: receiptDate
          });
        }
        const st = vendorStats.get(slug);
        st.receipts++;
        st.items += items.length;
        if (receiptDate < st.minDate) st.minDate = receiptDate;
        if (receiptDate > st.maxDate) st.maxDate = receiptDate;
      }
      const insLog = db.prepare(`
        INSERT INTO vendor_sync_logs (vendor_slug, vendor_name, last_pull_at, coverage_start, coverage_end, receipts_imported, items_imported, sync_method)
        VALUES (?, ?, datetime('now'), ?, ?, ?, ?, ?)
      `);
      for (const st of vendorStats.values()) {
        insLog.run(st.slug, st.name, st.minDate, st.maxDate, st.receipts, st.items, syncMethod);
      }
      db.exec('COMMIT');
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch {}
      throw err;
    }
    return {
      imported_receipts: importedReceipts,
      matched_receipts: matchedReceipts,
      pending_receipts: pendingReceipts,
      total_items: totalItemsInserted,
      vendors_updated: Array.from(vendorStats.values()),
      sync_status: this.getVendorSyncStatus(db)
    };
  }

  static generateSampleMultiVendorBatch(db) {
    const sampleReceipts = [];
    const findTx = (likePattern, fallbackDate, fallbackAmt) => {
      const row = db.prepare(`
        SELECT * FROM transactions
        WHERE type = 'expense' AND UPPER(merchant || ' ' || raw_description) LIKE ?
        ORDER BY tx_date DESC LIMIT 1
      `).get(likePattern);
      return {
        date: row ? row.tx_date : fallbackDate,
        amount: row ? Number(row.amount) : fallbackAmt
      };
    };
    const amz = findTx('%AMAZON%', '2026-10-22', 64.48);
    const amzTax = Number((amz.amount * 0.07).toFixed(2));
    const amzItem1 = Number(((amz.amount - amzTax) * 0.58).toFixed(2));
    const amzItem2 = Number((amz.amount - amzTax - amzItem1).toFixed(2));
    sampleReceipts.push({
      vendor_slug: 'amazon',
      merchant: 'Amazon.com',
      order_id: '111-0000001-0000001',
      receipt_date: amz.date,
      total_amount: amz.amount,
      tax_amount: amzTax,
      items: [
        { item_name: 'Pampers Sensitive Water Baby Wipes 12X Pop-Top Packs', quantity: 1, unit_price: amzItem1, total_price: amzItem1 },
        { item_name: 'USB-C Braided Fast Charging Cable (2-Pack)', quantity: 1, unit_price: amzItem2, total_price: amzItem2 }
      ]
    });
    const costco = findTx('%COSTCO%', '2026-10-18', 248.62);
    const costcoTax = Number((costco.amount * 0.035).toFixed(2));
    const c1 = 37.99;
    const c2 = 21.99;
    const c3 = 16.49;
    const c4 = Number(Math.max(9.99, costco.amount - costcoTax - c1 - c2 - c3).toFixed(2));
    sampleReceipts.push({
      vendor_slug: 'costco',
      merchant: 'Costco Wholesale',
      order_id: 'WHSE-0412-1018',
      receipt_date: costco.date,
      total_amount: costco.amount,
      tax_amount: costcoTax,
      items: [
        { item_name: '1048219 HUGGIES PLUS DIAPERS SZ 4', quantity: 1, unit_price: c1, total_price: c1 },
        { item_name: '1184920 KIRKLAND PAPER TOWELS 12PK', quantity: 1, unit_price: c2, total_price: c2 },
        { item_name: '1294011 ORGANIC STRAWBERRIES & BERRIES', quantity: 1, unit_price: c3, total_price: c3 },
        { item_name: '1792044 USDA CHOICE SIRLOIN & GROCERY PACK', quantity: 1, unit_price: c4, total_price: c4 }
      ]
    });
    const kroger = findTx('%KROGER%', '2026-10-20', 112.34);
    const krogerTax = Number((kroger.amount * 0.025).toFixed(2));
    const k1 = 5.99;
    const k2 = 12.49;
    const k3 = 8.99;
    const k4 = Number(Math.max(5.00, kroger.amount - krogerTax - k1 - k2 - k3).toFixed(2));
    sampleReceipts.push({
      vendor_slug: 'kroger',
      merchant: 'Kroger',
      order_id: 'PLUS-1001-1020',
      receipt_date: kroger.date,
      total_amount: kroger.amount,
      tax_amount: krogerTax,
      items: [
        { item_name: 'Simple Truth Organic Whole Milk 1 Gal', quantity: 1, unit_price: k1, total_price: k1 },
        { item_name: 'Fresh Atlantic Salmon Fillets', quantity: 1, unit_price: k2, total_price: k2 },
        { item_name: 'Sparkling Water Multipack', quantity: 1, unit_price: k3, total_price: k3 },
        { item_name: 'Weekly Produce, Deli & Pantry Essentials', quantity: 1, unit_price: k4, total_price: k4 }
      ]
    });
    const aldi = findTx('%ALDI%', '2026-10-15', 78.45);
    const aldiTax = Number((aldi.amount * 0.015).toFixed(2));
    const a1 = 1.69;
    const a2 = 4.29;
    const a3 = 3.89;
    const a4 = Number(Math.max(4.00, aldi.amount - aldiTax - a1 - a2 - a3).toFixed(2));
    sampleReceipts.push({
      vendor_slug: 'aldi',
      merchant: 'ALDI Groceries',
      order_id: 'ALDI-PAPER-1015',
      receipt_date: aldi.date,
      total_amount: aldi.amount,
      tax_amount: aldiTax,
      items: [
        { item_name: 'ORG BANANAS 2.5LB', quantity: 1, unit_price: a1, total_price: a1 },
        { item_name: 'SIMPLY NATURE ORGANIC FREE RANGE EGGS', quantity: 1, unit_price: a2, total_price: a2 },
        { item_name: 'TORTILLA CHIPS & SALSA', quantity: 1, unit_price: a3, total_price: a3 },
        { item_name: 'FRESH PRODUCE, DAIRY & MEAT STAPLES', quantity: 1, unit_price: a4, total_price: a4 }
      ]
    });
    return {
      filename: 'Hearth_Monthly_Receipts_Batch.json',
      receipts: sampleReceipts
    };
  }

  static getExtractorSnippets() {
    return {
      amazon: `// 📦 HEARTH 1-CLICK AMAZON ORDER & INVOICE EXTRACTOR (Fetches Exact Per-Item Prices & Tax from Invoice Summary)
(async () => {
console.log('🔍 Scanning Amazon Orders & fetching exact invoice item prices...');
const orderIds = [...new Set((document.body.innerText.match(/\\b11[1-9]-\\d{7}-\\d{7}\\b/g) || []))];
const receipts = [];
for (const orderId of orderIds) {
try {
const res = await fetch('/gp/css/summary/print.html?orderID=' + orderId, { credentials: 'include' });
const html = await res.text();
const doc = new DOMParser().parseFromString(html, 'text/html');
const txt = doc.body.innerText || '';
const dateMatch = txt.match(/(?:Order Placed|Ordered on)[:\\s]*([A-Za-z]+\\s+\\d{1,2},\\s*\\d{4})/i);
const rawDate = dateMatch ? new Date(dateMatch[1]).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10);
const taxMatch = txt.match(/Estimated tax to be collected[:\\s]*\\$(\\d[\\d,]*\\.\\d{2})/i) || txt.match(/Tax Collected[:\\s]*\\$(\\d[\\d,]*\\.\\d{2})/i);
const tax = taxMatch ? parseFloat(taxMatch[1].replace(/,/g, '')) : 0;
const grandMatch = txt.match(/Grand Total[:\\s]*\\$(\\d[\\d,]*\\.\\d{2})/i);
const total = grandMatch ? parseFloat(grandMatch[1].replace(/,/g, '')) : 0;
const items = [];
const rows = Array.from(doc.querySelectorAll('tr, .a-row'));
for (const r of rows) {
const rt = (r.innerText || '').trim().replace(/\\s+/g, ' ');
const m = rt.match(/^(?:(\\d+)\\s+of:\\s+)?(.{5,140}?)\\s+Sold by:.*?\\$(\\d[\\d,]*\\.\\d{2})(?:\\s|$)/i);
if (m) {
const qty = parseInt(m[1] || '1', 10) || 1;
const unitP = parseFloat(m[3].replace(/,/g, ''));
items.push({ item_name: m[2].trim(), quantity: qty, unit_price: unitP, total_price: Number((unitP * qty).toFixed(2)) });
}
}
if (total > 0 || items.length > 0) {
receipts.push({ vendor_slug: 'amazon', merchant: 'Amazon.com', order_id: orderId, receipt_date: rawDate, total_amount: total, tax_amount: tax, items });
}
} catch (e) { console.warn('Skip ' + orderId, e); }
}
const blob = new Blob([JSON.stringify({ receipts }, null, 2)], { type: 'application/json' });
const a = document.createElement('a');
a.href = URL.createObjectURL(blob);
a.download = 'hearth_amazon_receipts_' + new Date().toISOString().slice(0, 10) + '.json';
a.click();
console.log('✅ Downloaded ' + receipts.length + ' exact itemized Amazon invoices for Hearth!');
})();`,
      costco: `// 🛒 HEARTH 1-CLICK COSTCO WAREHOUSE & ONLINE RECEIPT EXTRACTOR (Runs 100% locally in your logged-in tab)
(async () => {
console.log('🔍 Extracting Costco receipts from current view...');
const receipts = [];
const blocks = Array.from(document.querySelectorAll('[data-testid*="receipt"], .receipt-container, .order-item, .MuiPaper-root'));
for (const b of blocks) {
const txt = b.innerText || '';
const totalMatch = txt.match(/Total[:\\s]*\\$?(\\d[\\d,]*\\.\\d{2})/i);
const dateMatch = txt.match(/(\\d{1,2}\\/\\d{1,2}\\/\\d{2,4}|\\d{4}-\\d{2}-\\d{2})/);
if (!totalMatch) continue;
const lines = txt.split(/\\n/).map(l => l.trim()).filter(Boolean);
const items = [];
for (const line of lines) {
const m = line.match(/^(?:E\\s+)?(?:\\d{4,10}\\s+)?(.+?)\\s+(-?\\$?\\d+\\.\\d{2})\\s*[A-Z]?$/);
if (m && !/subtotal|total|tax|instant savings/i.test(m[1])) {
const p = parseFloat(m[2].replace('$', ''));
items.push({ item_name: m[1].trim(), quantity: 1, unit_price: p, total_price: p });
}
}
if (items.length > 0) {
receipts.push({
vendor_slug: 'costco',
merchant: 'Costco Wholesale',
receipt_date: dateMatch ? dateMatch[1] : new Date().toISOString().slice(0, 10),
total_amount: parseFloat(totalMatch[1].replace(/,/g, '')),
tax_amount: 0,
items
});
}
}
const blob = new Blob([JSON.stringify({ receipts }, null, 2)], { type: 'application/json' });
const a = document.createElement('a');
a.href = URL.createObjectURL(blob);
a.download = 'hearth_costco_receipts_' + new Date().toISOString().slice(0, 10) + '.json';
a.click();
console.log('✅ Downloaded ' + receipts.length + ' Costco receipts for Hearth!');
})();`,
      kroger: `// 🍎 HEARTH 1-CLICK KROGER PLUS CARD & PICKUP RECEIPT EXTRACTOR (Runs at kroger.com/mypurchases)
(async () => {
console.log('🔍 Extracting Kroger Plus Card in-store & pickup receipts...');
const receipts = [];
const cards = Array.from(document.querySelectorAll('[data-testid*="purchase"], [data-testid*="receipt"], .PurchaseCard, article, section'));
for (const c of cards) {
const txt = c.innerText || '';
const totalMatch = txt.match(/Total[:\\s]*\\$?(\\d[\\d,]*\\.\\d{2})/i);
const dateMatch = txt.match(/([A-Za-z]+\\s+\\d{1,2},\\s*\\d{4}|\\d{1,2}\\/\\d{1,2}\\/\\d{2,4})/);
if (!totalMatch) continue;
const lines = txt.split(/\\n/).map(l => l.trim()).filter(Boolean);
const items = [];
for (const line of lines) {
const m = line.match(/^(.+?)\\s+\\$(\\d+\\.\\d{2})$/);
if (m && !/subtotal|total|tax|savings|payment/i.test(m[1])) {
const p = parseFloat(m[2]);
items.push({ item_name: m[1].trim(), quantity: 1, unit_price: p, total_price: p });
}
}
if (items.length > 0) {
receipts.push({
vendor_slug: 'kroger',
merchant: 'Kroger',
receipt_date: dateMatch ? dateMatch[1] : new Date().toISOString().slice(0, 10),
total_amount: parseFloat(totalMatch[1].replace(/,/g, '')),
tax_amount: 0,
items
});
}
}
const blob = new Blob([JSON.stringify({ receipts }, null, 2)], { type: 'application/json' });
const a = document.createElement('a');
a.href = URL.createObjectURL(blob);
a.download = 'hearth_kroger_receipts_' + new Date().toISOString().slice(0, 10) + '.json';
a.click();
console.log('✅ Downloaded ' + receipts.length + ' Kroger receipts for Hearth!');
})();`
    };
  }
}

module.exports = { ReceiptSyncEngine, TRACKED_VENDORS };
