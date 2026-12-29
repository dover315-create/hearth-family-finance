---
name: pull-receipts
description: Pulls monthly itemized receipts from Amazon, Costco, Kroger (Plus Card in-store & pickup), and ALDI into Hearth Family Finance and links them to credit card statement charges.
---

# Hearth Monthly Itemized Receipt Pull Skill (`pull-receipts`)

Use this skill whenever the user asks to pull, sync, or import itemized receipts from **Amazon**, **Costco**, **Kroger**, **ALDI**, or other stores into **Hearth Family Finance**.

## Architecture Overview
- **Primary Live Cloud App (Firestore)**: `https://your-firebase-project-id.web.app` (replace with your deployed Firebase Hosting URL; backend in `public/firebase-backend.js`).
  - Live transactions, receipts, and `meta/sync_logs` live in Cloud Firestore under `/households/default/*` (or your configured `HOUSEHOLD_ID`).
  - Bulk import endpoint (`POST /api/receipts/bulk-import`, also driven via **Import & Receipts** file upload) automatically deduplicates by `order_id` and date/amount fingerprint, matches line items to existing credit card transactions (±7 days, ±$1.25) with **zero duplicate spend** (`create_transactions_if_unmatched: false`), stores newer post-statement receipts as `pending` (auto-reconciling when new statements arrive), and updates `meta/sync_logs`.
- **Optional Local SQLite Fallback**: `./data/hearth_finance.sqlite` (`src/ReceiptSyncEngine.js`), when running locally via `npm start`.

## Step-by-Step Monthly Pull Workflow

### 1. Check Current Sync Status & Missing Statement Charges
- Open your Hearth app URL, check **Import & Receipts** -> Vendor Sync Status, and inspect **Transactions** (`All Statements`) to list recent Amazon, Costco, Kroger, and ALDI charges missing a `Receipt` tag.

### 2. Pull Itemized Receipts
- **Amazon (`https://www.amazon.com/gp/css/order-history`)**:
  - Open your logged-in Amazon Order History for target dates/amounts and extract `{ vendor_slug: 'amazon', merchant: 'Amazon', order_id, receipt_date, total_amount, tax_amount, items: [{ item_name, quantity, unit_price, total_price, sub_category: 'General', is_impulse: 0 }] }`.
- **Costco (`https://www.costco.com/OrderStatusCmd`)**:
  - Check both **Warehouse** and **Online** tabs (note: Costco only shows receipts under the cardholder login whose card was scanned—check both household members' accounts if applicable). Extract every line item, instant savings coupon (negative price), tax, and total.
- **Kroger (`https://www.kroger.com/mypurchases`)**:
  - Open **Purchase History** (in-store Kroger Plus Card + Pickup/Delivery + Fuel) and extract every receipt's items, quantities, prices, tax, and total.
- **ALDI (Paper Receipt Photos)**:
  - Upload or drop any paper receipt photos in **Import & Receipts** (`Upload ALDI photo`, built-in browser OCR).
- **Auth / Bot-Check Rule**: Never attempt to bypass sign-in, 2FA, or CAPTCHAs—always sign in manually in your browser.

### 3. Bulk Import into Hearth
- Combine extracted receipts into a single JSON array file (`hearth_receipts.json`), upload it into **Import & Receipts**, verify the Preview counts (keeping **Create standalone transactions for unmatched receipts** UNCHECKED so no duplicate spend is created), and click **Merge receipts & update sync tracker**.
