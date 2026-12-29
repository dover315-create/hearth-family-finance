# Hearth — Household Finance Dashboard

A private, zero-dependency household finance web application for tracking net worth, cash flow, budgets, multi-month forecasts, itemized store receipts, annual tax returns, and transition-year runway scenarios.

Runs **locally on Node.js + built-in SQLite** (zero `npm` runtime dependencies) or as a **serverless Firebase Hosting + Firestore** web app synced across devices.

---

## Features

- **Dashboard & Net Worth**: Live net worth snapshot with auto-rollforward rules for checking, high-yield savings, brokerages, 401(k) accounts, mortgage escrow, and loan amortization schedules.
- **Transactions & Rules**: Date-grouped ledger, slide-over editor, merchant directory, automatic rule learning, one-time purchase isolation, and multi-month bill amortization (e.g., 6-month insurance policies).
- **Statement Import (PDF & CSV)**: Batch drag-and-drop bank/credit-card statement parser with duplicate detection and optional Gemini PDF parsing.
- **Itemized Receipt Sync**: Match Amazon, Costco, Kroger, and ALDI receipts (JSON/CSV/PDF/photo OCR) to existing credit card transactions without double-counting spend.
- **Reports & Multi-Year Tax Returns**: Cash Flow Sankey diagram, interactive Spending Donut, Income breakdown, and Form 1040 / W-2 multi-year tracker (with 100% client-side PDF & camera OCR extraction so SSNs and raw tax files never leave your browser).
- **Budget, Forecast & Bridge Plan**: Inline monthly budget editing, 3-month rolling forecast matrix, cash waterfall tracker, and single-income / daycare / RSU transition simulator.
- **Self-Improving Advice Engine**: Statistical recommendations with optional Gemini API synthesis and household preference memory.

---

## Quick Start (Local Node.js + SQLite)

### Prerequisites
- **Node.js 22.5+** (uses Node's built-in `node:sqlite` module — no external packages required)

### 1. Run with Demo Data

```bash
npm start
```

Open [http://localhost:3456](http://localhost:3456) and sign in with the built-in demo account:

- **Email**: `partner1@example.com` (or `partner2@example.com`)
- **Passcode**: `HearthDemo2026!`

The app starts pre-loaded with 6 months of completely fictional demo transactions and sample accounts so you can explore every view immediately.

### 2. Personalize for Your Household

Copy `.env.example` to `.env` (never commit `.env` to Git) and customize your household names, login emails, and passcode:

```env
PORT=3456
HOUSEHOLD_NAME=Your Family Finances
PARTNER_1_NAME=Jordan
PARTNER_1_EMAIL=you@example.com
PARTNER_2_NAME=Taylor
PARTNER_2_EMAIL=partner@example.com
INITIAL_PASSCODE=ChooseAStrongPasscode123!
```

> **Note:** On first boot with a fresh `data/` folder, Hearth seeds your user accounts and initial passcode from these environment variables. To start fresh with your own real data, either delete `data/hearth_finance.sqlite` before starting with your `.env`, or click **Settings → Clear demo data** inside the app and then upload your bank statements under **Import & Receipts**.

### 3. Optional Integrations

- **Gemini API Key** (`GEMINI_API_KEY` or Settings UI): Enables AI-assisted PDF statement parsing, receipt photo extraction, and personalized financial advice. Everything works offline/locally without a key.
- **Google OAuth Sign-In** (`GOOGLE_CLIENT_ID` or Settings UI): Optional Sign in with Google for local/self-hosted deployments.

---

## Running Verification Tests

```bash
npm test
```

Runs 10 isolated verification suites against a temporary SQLite database (statement parsing, categorization rules, receipt matching, tax return OCR/PDF parsing, financial math regressions, and password hashing).

---

## Docker / Railway Deployment

The repo includes a ready-to-use `Dockerfile` and `railway.json`:

```bash
docker build -t hearth-finance .
docker run -p 3456:3456 \
  -e HOUSEHOLD_NAME="My Household" \
  -e PARTNER_1_NAME="Partner 1" \
  -e PARTNER_1_EMAIL="partner1@example.com" \
  -e PARTNER_2_NAME="Partner 2" \
  -e PARTNER_2_EMAIL="partner2@example.com" \
  -e INITIAL_PASSCODE="ChangeMeStrongPass123!" \
  -v hearth_data:/app/data \
  hearth-finance
```

---

## Optional: Serverless Firebase Hosting + Firestore Deployment

If you want to host Hearth on your own private Firebase project with Google Sign-In and cloud sync across phones and laptops, update these **4 files** with your own Firebase project details before deploying:

1. **`.firebaserc`** — Replace `"your-firebase-project-id"` with your Firebase Project ID.
2. **`firebase.json`** — Replace `your-firebase-project-id` and `you@example.com` in the `auth` / `hosting` configuration if using Firebase Auth hosting config.
3. **`firestore.rules`** — Replace `partner1@example.com` and `partner2@example.com` in `isAuthorizedHouseholdUser()` with the verified Google email addresses allowed to access your household data.
4. **`public/firebase-backend.js`** — Replace the placeholder `FIREBASE_CONFIG` object (`projectId`, `appId`, `storageBucket`, `apiKey`, `authDomain`, `messagingSenderId`) with your Firebase Web App config from **Firebase Console → Project Settings → Your apps**.

Then deploy with the Firebase CLI:

```bash
firebase login
firebase deploy
```

You can export a JSON snapshot anytime from **Settings → Export JSON backup** in local mode and import it directly into your Firebase deployment.

---

## Privacy & Security

- Local SQLite data lives in `data/` (git-ignored).
- Tax return PDFs and photos are extracted **100% locally in the browser** via `pdf.js` and `Tesseract.js` — only numeric box totals are stored; SSNs, EINs, PDFs, and photos are never persisted.
- Passcodes are hashed with per-user random salted `scrypt` (`scrypt_v3`).
- In Firebase mode, `firestore.rules` enforces strict email allowlisting and document schema validation.
