# Zero-Leak Budget Audit Radar

**Decoded topic:** `OREZ KAEL TEGDUB TIDUA RADAR` → **ZERO LEAK BUDGET AUDIT RADAR**

An expense-audit web app for college fest treasuries and student clubs. It catches reused UPI screenshots, edited receipt dates, split bills claimed twice, fake reference numbers and category overspends. Every flagged claim is quarantined in a **Disputed / Review vault** with a clear reason before a single rupee is paid out.

Built for *Prompt & Build: Tech Relay Challenge*, Round 2 (Decode & Build).
Team: Harshit Kathuria, MSc AI & Cyber Security, CHRIST (Deemed to be University), Bengaluru.

## Run it

No install and no build step.

1. Download or clone this repository.
2. Open `index.html` in Chrome, Edge or Firefox.

The sample fest log loads on the first visit. Data is saved in your browser (localStorage).

To put it online, open **Settings → Pages** in this GitHub repository, choose **Deploy from a branch**, pick `main` and `/ (root)`, and save.

## What it checks

All rules run in `js/engine.js` as pure, deterministic functions. Claims are audited in submission order, so the first use of a reference ID is the original, and the budget is consumed claim by claim. Money is stored in integer paise, so every total is exact to the paisa.

| Rule | Result | Catches |
| --- | --- | --- |
| Duplicate reference ID | Blocked | The same UPI or bank reference claimed twice. Spaces and dashes are ignored |
| Possible double claim | Review | Same vendor, amount and day under a different reference (a split bill claimed in two WhatsApp groups) |
| Invalid reference format | Blocked | A UPI ID that is not 12 digits, or bad bank, card or cash references (fake receipts) |
| Date mismatch | Review | The date on the receipt differs from the payment date (edited timestamps). Tolerance is set in Budget settings |
| Future-dated | Blocked | A payment or receipt dated after today |
| Outside budget period | Review | A payment made outside the fest budget window |
| Category limit breach | Blocked | The claim that would push a category over its limit. The category locks to the exact rupee |
| Total budget breach | Blocked | Approved spend can never pass the total budget |
| Incomplete claim | Blocked | Missing fields, an invalid amount or an unknown category |

**Blocked** claims can only be edited or rejected. **Review** claims need a treasurer decision: approve with a written note, or reject. Every action is written to the audit trail.

## Features

- Transaction entry with a **live audit preview**: the result shows while you type, before you submit
- **CSV import** of whole transaction logs (`data/sample-transactions.csv` is a second log with more traps)
- Live **remaining balance**, approved spend, vault total and leak stopped
- **Category radar** and table: approved spend against each limit; the dashed red outline shows the claims that tried to overspend
- **Disputed / Review vault** with reasons, approve-with-note, reject and edit
- **Live alerts** and toasts for every flagged claim, categories over 80% and locked categories
- **Audit trail**, a CSV report export and an **audit fingerprint** (the same log always gives the same fingerprint)
- **Self-test** button: 15 checks with known answers, the same ones the Node test runs

## Tests

```bash
node tests/run-tests.js
```

This prints `15 of 15 checks passed`. The same checks run from the **Run self-test** button in the app.

## Project structure

```
index.html              page layout
css/styles.css          styles
js/config.js            title, clue, team name, storage key
js/engine.js            audit rules, money and date helpers, CSV import and export (pure functions)
js/sample-data.js       default budget and the sample fest log with traps
js/selftest.js          15 test cases with known answers
js/app.js               interface: form, live preview, radar, vault, log, alerts, trail
tests/run-tests.js      Node runner for the self-test
data/sample-transactions.csv   second log to import
```

## CSV format

```
ref_id,mode,payment_date,receipt_date,amount,category,vendor,claimed_by,note
412358760193,UPI,2026-11-22,2026-11-22,4800,Printing & Publicity,Bangalore Flex & Print Co.,Diya Menon,Posters
```

Dates can be `YYYY-MM-DD` or `DD/MM/YYYY`. Mode is `UPI`, `Bank`, `Card` or `Cash`. Category names must match the budget categories.

All names, vendors and reference numbers in the sample data are made up.
