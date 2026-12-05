/*
 * Zero-Leak Budget Audit Radar: audit engine.
 *
 * Every function here is pure. The same claims, budget settings and treasurer
 * decisions always give exactly the same result, so the audit is deterministic
 * and repeatable. Money is held in integer paise (1 rupee = 100 paise), never
 * floats, so totals are exact to the paisa.
 *
 * Works in the browser (window.AuditEngine) and in Node (require).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AuditEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------- Rule catalogue ----------
     hard   = blocked: cannot be approved, only fixed or rejected
     review = held for a treasurer decision (approve with a note, or reject) */
  const RULES = {
    MISSING:       { sev: 'hard',   title: 'Incomplete claim' },
    BAD_AMOUNT:    { sev: 'hard',   title: 'Invalid amount' },
    UNKNOWN_CAT:   { sev: 'hard',   title: 'Unknown category' },
    BAD_REF:       { sev: 'hard',   title: 'Invalid reference format' },
    DUP_REF:       { sev: 'hard',   title: 'Duplicate reference ID' },
    FUTURE_DATE:   { sev: 'hard',   title: 'Future-dated' },
    DATE_MISMATCH: { sev: 'review', title: 'Date mismatch' },
    OUT_OF_PERIOD: { sev: 'review', title: 'Outside budget period' },
    SPLIT_DUP:     { sev: 'review', title: 'Possible double claim' },
    CAT_LIMIT:     { sev: 'hard',   title: 'Category limit breach' },
    TOTAL_LIMIT:   { sev: 'hard',   title: 'Total budget breach' }
  };

  /* Reference formats by payment mode (checked after removing spaces and dashes) */
  const REF_FORMATS = {
    UPI:  { re: /^\d{12}$/,          hint: '12-digit UPI transaction ID (UTR)' },
    Bank: { re: /^[A-Z0-9]{12,22}$/, hint: '12 to 22 character bank UTR' },
    Card: { re: /^[A-Z0-9]{6,12}$/,  hint: '6 to 12 character card approval code' },
    Cash: { re: /^[A-Z0-9]{3,20}$/,  hint: 'receipt number of 3 to 20 letters or digits' }
  };
  const MODES = Object.keys(REF_FORMATS);

  /* ---------- Money ---------- */
  function toPaise(input) {
    if (typeof input === 'number') return Number.isFinite(input) ? Math.round(input * 100) : NaN;
    const s = String(input == null ? '' : input).trim().replace(/^(rs\.?|inr|₹)\s*/i, '').replace(/[,\s]/g, '');
    if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN;
    const parts = s.split('.');
    return Number(parts[0]) * 100 + Number(((parts[1] || '') + '00').slice(0, 2));
  }

  const fmt0 = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
  const fmt2 = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 });
  function formatINR(paise) {
    if (!Number.isFinite(paise)) return '—';
    const abs = Math.abs(paise);
    const text = (abs % 100 === 0 ? fmt0 : fmt2).format(abs / 100);
    return paise < 0 ? '−' + text : text;
  }
  /* plain decimal string for CSV, e.g. 235050 -> "2350.50" */
  function paiseToDecimal(paise) {
    if (!Number.isFinite(paise)) return '';
    const sign = paise < 0 ? '-' : '';
    const abs = Math.abs(paise);
    return sign + Math.floor(abs / 100) + '.' + String(abs % 100).padStart(2, '0');
  }

  /* ---------- Text ---------- */
  function normRef(ref) { return String(ref == null ? '' : ref).toUpperCase().replace(/[\s\-\/_.]/g, ''); }
  function normVendor(v) { return String(v == null ? '' : v).toLowerCase().replace(/[^a-z0-9]/g, ''); }

  /* ---------- Dates (ISO YYYY-MM-DD strings, compared as calendar days) ---------- */
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function isISODate(s) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '')) return false;
    const [y, m, d] = s.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }
  function dayNumber(s) { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d) / 86400000; }
  function prettyDate(s) {
    if (!isISODate(s)) return s || '—';
    const [y, m, d] = s.split('-').map(Number);
    return d + ' ' + MONTHS[m - 1] + ' ' + y;
  }
  function localToday() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  /* accepts YYYY-MM-DD, DD-MM-YYYY or DD/MM/YYYY; returns ISO or the input unchanged */
  function toISODate(s) {
    const t = String(s == null ? '' : s).trim();
    if (isISODate(t)) return t;
    const m = t.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/);
    if (m) {
      const iso = m[3] + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0');
      if (isISODate(iso)) return iso;
    }
    return t;
  }

  /* ---------- The audit ----------
     Claims are processed in submission order. The first use of a reference ID is the
     original; budget is consumed claim by claim, so a breach is caught at the exact
     claim that would overspend. */
  function audit(claims, settings, decisions, today) {
    decisions = decisions || {};
    today = today || localToday();

    const cats = {};
    let allocated = 0;
    settings.categories.forEach(function (c) {
      cats[c.name] = { name: c.name, short: c.short || c.name, limit: c.limit, approved: 0, review: 0, blocked: 0, rejected: 0, approvedCount: 0, breached: false };
      allocated += c.limit;
    });

    const seenRef = new Map();
    const seenBill = new Map();
    let approvedTotal = 0;
    const rows = [];

    claims.forEach(function (c, index) {
      const flags = [];
      const add = function (code, msg) { flags.push({ code: code, sev: RULES[code].sev, title: RULES[code].title, msg: msg }); };
      const amount = c.amount;
      const validAmount = Number.isInteger(amount) && amount > 0;
      const ref = normRef(c.ref);
      const mode = REF_FORMATS[c.mode] ? c.mode : 'UPI';

      /* 1. completeness and format */
      const missing = [];
      if (!ref) missing.push('reference ID');
      if (!isISODate(c.txnDate)) missing.push('payment date');
      if (c.billDate && !isISODate(c.billDate)) missing.push('receipt date');
      if (!String(c.vendor || '').trim()) missing.push('vendor');
      if (!String(c.claimedBy || '').trim()) missing.push('claimed by');
      if (missing.length) add('MISSING', 'Missing or invalid ' + missing.join(', ') + '.');
      if (!validAmount) add('BAD_AMOUNT', 'Amount must be a positive rupee value with at most two decimals.');
      if (!cats[c.category]) add('UNKNOWN_CAT', '"' + (c.category || '') + '" is not a budget category.');
      if (ref && !REF_FORMATS[mode].re.test(ref)) {
        add('BAD_REF', mode + ' reference "' + c.ref + '" is not a valid ' + REF_FORMATS[mode].hint + '. Likely a fake or edited receipt.');
      }

      /* 2. duplicate reference ID: a reference can be claimed once in the whole log */
      if (ref) {
        const first = seenRef.get(ref);
        if (first) {
          add('DUP_REF', 'Reference ' + c.ref + ' was already claimed in #' + first.id + ' by ' + first.claimedBy + ' (' + formatINR(first.amount) + ', ' + prettyDate(first.txnDate) + ').');
        } else {
          seenRef.set(ref, c);
        }
      }

      /* 3. dates */
      if (isISODate(c.txnDate)) {
        const future = [c.txnDate, c.billDate].filter(function (d) { return isISODate(d) && d > today; });
        if (future.length) {
          add('FUTURE_DATE', 'Dated ' + prettyDate(future[0]) + ', which is after today (' + prettyDate(today) + ').');
        } else if (c.txnDate < settings.periodStart || c.txnDate > settings.periodEnd) {
          add('OUT_OF_PERIOD', 'Paid on ' + prettyDate(c.txnDate) + ', outside the budget period ' + prettyDate(settings.periodStart) + ' to ' + prettyDate(settings.periodEnd) + '.');
        }
        if (isISODate(c.billDate)) {
          const gap = Math.abs(dayNumber(c.billDate) - dayNumber(c.txnDate));
          if (gap > settings.dateTolerance) {
            add('DATE_MISMATCH', 'Receipt is dated ' + prettyDate(c.billDate) + ' but the payment was made on ' + prettyDate(c.txnDate) + ' (' + gap + ' day' + (gap === 1 ? '' : 's') + ' apart). Possible edited timestamp.');
          }
        }
      }

      /* 4. split bill claimed twice: same vendor, same amount, same day, different reference */
      if (validAmount && isISODate(c.txnDate) && normVendor(c.vendor)) {
        const key = normVendor(c.vendor) + '|' + amount + '|' + c.txnDate;
        const first = seenBill.get(key);
        if (!first) seenBill.set(key, c);
        else if (normRef(first.ref) !== ref) {
          add('SPLIT_DUP', 'Same vendor, amount and day as #' + first.id + ' by ' + first.claimedBy + '. The same bill may have been claimed twice.');
        }
      }

      /* 5. decide, then 6. budget gate for anything that would be paid */
      const decision = decisions[c.id] || null;
      const hasHard = flags.some(function (f) { return f.sev === 'hard'; });
      let status;
      if (decision && decision.action === 'reject') status = 'rejected';
      else if (hasHard) status = 'blocked';
      else if (flags.length && !(decision && decision.action === 'approve')) status = 'review';
      else {
        const cat = cats[c.category];
        if (cat.approved + amount > cat.limit) {
          cat.breached = true;
          add('CAT_LIMIT', cat.name + ' limit is ' + formatINR(cat.limit) + '. ' + formatINR(cat.approved) + ' is already approved, so only ' + formatINR(cat.limit - cat.approved) + ' is left. This claim is over by ' + formatINR(cat.approved + amount - cat.limit) + '.');
          status = 'blocked';
        } else if (approvedTotal + amount > settings.totalBudget) {
          add('TOTAL_LIMIT', 'Total budget is ' + formatINR(settings.totalBudget) + ' and ' + formatINR(approvedTotal) + ' is approved. This claim is over by ' + formatINR(approvedTotal + amount - settings.totalBudget) + '.');
          status = 'blocked';
        } else {
          status = 'approved';
          cat.approved += amount;
          cat.approvedCount += 1;
          approvedTotal += amount;
        }
      }

      const cat = cats[c.category];
      if (cat && validAmount && status !== 'approved') cat[status] += amount;

      rows.push({ claim: c, seq: index + 1, status: status, flags: flags, decision: decision, overridden: status === 'approved' && flags.length > 0 });
    });

    const sum = function (st) {
      return rows.filter(function (r) { return r.status === st && Number.isInteger(r.claim.amount) && r.claim.amount > 0; })
        .reduce(function (a, r) { return a + r.claim.amount; }, 0);
    };
    const count = function (st) { return rows.filter(function (r) { return r.status === st; }).length; };

    const totals = {
      budget: settings.totalBudget,
      allocated: allocated,
      approved: approvedTotal,
      remaining: settings.totalBudget - approvedTotal,
      approvedCount: count('approved'),
      reviewCount: count('review'),
      blockedCount: count('blocked'),
      rejectedCount: count('rejected'),
      reviewAmount: sum('review'),
      blockedAmount: sum('blocked'),
      rejectedAmount: sum('rejected')
    };
    totals.vaultCount = totals.reviewCount + totals.blockedCount;
    totals.vaultAmount = totals.reviewAmount + totals.blockedAmount;
    totals.stoppedAmount = totals.blockedAmount + totals.rejectedAmount;

    return { rows: rows, categories: settings.categories.map(function (c) { return cats[c.name]; }), totals: totals, today: today, fingerprint: fingerprint(rows, cats, approvedTotal) };
  }

  /* FNV-1a hash of the full outcome. Same input, same fingerprint, every run. */
  function fingerprint(rows, cats, approvedTotal) {
    const canon = rows.map(function (r) {
      return r.claim.id + ':' + r.status + ':' + r.claim.amount + ':' + r.flags.map(function (f) { return f.code; }).join(',');
    }).join(';') + '|' + approvedTotal + '|' + Object.keys(cats).map(function (k) { return k + '=' + cats[k].approved; }).join(',');
    let h = 0x811c9dc5;
    for (let i = 0; i < canon.length; i++) {
      h ^= canon.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    const hex = h.toString(16).toUpperCase().padStart(8, '0');
    return hex.slice(0, 4) + '-' + hex.slice(4);
  }

  /* ---------- CSV ---------- */
  function parseCSV(text) {
    const rows = [];
    let row = [], field = '', quoted = false;
    const s = String(text || '').replace(/^﻿/, '');
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (quoted) {
        if (ch === '"' && s[i + 1] === '"') { field += '"'; i++; }
        else if (ch === '"') quoted = false;
        else field += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === ',') { row.push(field); field = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && s[i + 1] === '\n') i++;
        row.push(field); field = '';
        if (row.some(function (x) { return x.trim() !== ''; })) rows.push(row);
        row = [];
      } else field += ch;
    }
    row.push(field);
    if (row.some(function (x) { return x.trim() !== ''; })) rows.push(row);
    return rows;
  }

  const HEADERS = {
    ref: ['ref', 'ref_id', 'reference', 'reference_id', 'utr', 'upi_ref', 'transaction_id'],
    txnDate: ['txn_date', 'payment_date', 'date', 'paid_on', 'transaction_date'],
    billDate: ['bill_date', 'receipt_date', 'invoice_date'],
    amount: ['amount', 'amount_inr', 'rupees'],
    category: ['category', 'head'],
    vendor: ['vendor', 'payee', 'merchant'],
    claimedBy: ['claimed_by', 'member', 'claimant', 'submitted_by'],
    mode: ['mode', 'payment_mode', 'method'],
    note: ['note', 'notes', 'remarks']
  };

  function claimsFromCSV(text) {
    const table = parseCSV(text);
    if (!table.length) return { claims: [], errors: ['The file is empty.'] };
    const head = table[0].map(function (h) { return h.trim().toLowerCase().replace(/[\s\-]+/g, '_'); });
    const col = {};
    Object.keys(HEADERS).forEach(function (k) {
      col[k] = head.findIndex(function (h) { return HEADERS[k].indexOf(h) !== -1; });
    });
    const errors = [];
    ['ref', 'txnDate', 'amount', 'category'].forEach(function (k) {
      if (col[k] === -1) errors.push('Missing column: ' + HEADERS[k][0]);
    });
    if (errors.length) return { claims: [], errors: errors };
    const get = function (r, k) { return col[k] === -1 ? '' : String(r[col[k]] == null ? '' : r[col[k]]).trim(); };
    const claims = table.slice(1).map(function (r) {
      const modeRaw = get(r, 'mode');
      const mode = MODES.find(function (m) { return m.toLowerCase() === modeRaw.toLowerCase(); }) || (modeRaw ? modeRaw : 'UPI');
      return {
        ref: get(r, 'ref'), txnDate: toISODate(get(r, 'txnDate')), billDate: toISODate(get(r, 'billDate')),
        amount: toPaise(get(r, 'amount')), category: get(r, 'category'), vendor: get(r, 'vendor'),
        claimedBy: get(r, 'claimedBy'), mode: mode, note: get(r, 'note')
      };
    });
    return { claims: claims, errors: [] };
  }

  function csvCell(v) {
    const s = String(v == null ? '' : v);
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  /* full audit report: every claim with its outcome and reasons */
  function reportCSV(result) {
    const head = ['id', 'ref_id', 'mode', 'payment_date', 'receipt_date', 'amount_inr', 'category', 'vendor', 'claimed_by', 'status', 'reasons', 'treasurer_note'];
    const lines = [head.join(',')];
    result.rows.forEach(function (r) {
      const c = r.claim;
      lines.push([c.id, c.ref, c.mode, c.txnDate, c.billDate || '', paiseToDecimal(c.amount), c.category, c.vendor, c.claimedBy, r.status,
        r.flags.map(function (f) { return f.title + ': ' + f.msg; }).join(' | '), r.decision ? r.decision.note || '' : ''].map(csvCell).join(','));
    });
    lines.push('');
    lines.push(['total_budget', paiseToDecimal(result.totals.budget)].join(','));
    lines.push(['approved', paiseToDecimal(result.totals.approved)].join(','));
    lines.push(['remaining', paiseToDecimal(result.totals.remaining)].join(','));
    lines.push(['audit_fingerprint', result.fingerprint].join(','));
    return lines.join('\n');
  }

  return {
    RULES: RULES, REF_FORMATS: REF_FORMATS, MODES: MODES,
    toPaise: toPaise, formatINR: formatINR, paiseToDecimal: paiseToDecimal,
    normRef: normRef, normVendor: normVendor,
    isISODate: isISODate, prettyDate: prettyDate, localToday: localToday, toISODate: toISODate,
    audit: audit, parseCSV: parseCSV, claimsFromCSV: claimsFromCSV, reportCSV: reportCSV
  };
});
