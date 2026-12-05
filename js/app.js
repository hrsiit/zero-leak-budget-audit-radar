/*
 * Zero-Leak Budget Audit Radar: interface.
 * All checks live in engine.js. This file collects claims, re-runs the audit after
 * every change and draws the result: balance, radar, vault, log, alerts and trail.
 */
(function () {
  'use strict';
  const E = window.AuditEngine;
  const S = window.SampleData;
  const T = window.AuditSelfTest;
  const CFG = window.APP_CONFIG || {};
  const KEY = CFG.storageKey || 'zero-leak-budget-audit-radar.v1';

  const $ = function (sel, el) { return (el || document).querySelector(sel); };
  const esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  };
  const clone = function (o) { return JSON.parse(JSON.stringify(o)); };
  const pad = function (n) { return String(n).padStart(2, '0'); };
  const clock = function () { const d = new Date(); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
  const pct = function (part, whole) { return whole > 0 ? Math.round((part / whole) * 100) : 0; };
  const LOCK = '<svg class="lock-ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="7" width="10" height="7" rx="2" fill="currentColor"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>';

  const state = { settings: null, claims: [], decisions: {}, alerts: [], trail: [], nextId: 1, filter: 'all', query: '', editingId: null };
  let result = null;

  /* ---------- storage (one browser only; export the report to keep a copy) ---------- */
  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify({ settings: state.settings, claims: state.claims, decisions: state.decisions, alerts: state.alerts, trail: state.trail, nextId: state.nextId }));
    } catch (e) { /* storage unavailable: the app still works for this session */ }
  }
  function load() {
    try {
      const d = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (!d || !d.settings || !Array.isArray(d.claims)) return false;
      Object.assign(state, { settings: d.settings, claims: d.claims, decisions: d.decisions || {}, alerts: d.alerts || [], trail: d.trail || [], nextId: d.nextId || 1 });
      return true;
    } catch (e) { return false; }
  }

  function recompute() { result = E.audit(state.claims, state.settings, state.decisions, E.localToday()); return result; }

  /* ---------- alerts, toasts, trail ---------- */
  function toast(level, title, text) {
    const box = $('#toasts');
    const el = document.createElement('div');
    el.className = 'toast ' + level;
    el.innerHTML = '<b>' + esc(title) + '</b>' + esc(text || '');
    box.appendChild(el);
    while (box.children.length > 4) box.removeChild(box.firstChild);
    setTimeout(function () { el.remove(); }, 5200);
  }
  function alertOut(level, title, text, withToast) {
    state.alerts.unshift({ at: clock(), level: level, title: title, text: text });
    state.alerts = state.alerts.slice(0, 80);
    if (withToast) toast(level, title, text);
  }
  function logTrail(text) {
    const d = new Date();
    state.trail.unshift({ at: pad(d.getDate()) + '/' + pad(d.getMonth() + 1) + ' ' + clock(), text: text });
    state.trail = state.trail.slice(0, 300);
  }

  /* compare two audit results and raise alerts for what changed */
  const to = function (vendor) { return String(vendor || '').replace(/\.+$/, ''); };
  function announce(prev, next, ids, withToasts, skipApproved) {
    ids.forEach(function (id) {
      const row = next.rows.find(function (r) { return r.claim.id === id; });
      if (!row) return;
      const before = prev && prev.rows.find(function (r) { return r.claim.id === id; });
      if (before && before.status === row.status) return;
      const c = row.claim, amt = E.formatINR(c.amount);
      if (row.status === 'blocked') {
        const f = row.flags.find(function (x) { return x.sev === 'hard'; }) || row.flags[0];
        alertOut('bad', 'Blocked #' + c.id + ': ' + f.title, amt + ' to ' + to(c.vendor) + '. ' + f.msg, withToasts);
      } else if (row.status === 'review') {
        alertOut('warn', 'Held for review #' + c.id + ': ' + row.flags.map(function (f) { return f.title; }).join(', '), amt + ' to ' + to(c.vendor) + '. ' + row.flags[0].msg, withToasts);
      } else if (row.status === 'approved') {
        if (skipApproved) return;
        alertOut('ok', 'Approved #' + c.id, amt + ' to ' + to(c.vendor) + ' from ' + c.category + '.' + (row.overridden ? ' Treasurer note: ' + row.decision.note : ''), withToasts);
      } else if (row.status === 'rejected') {
        alertOut('bad', 'Rejected #' + c.id, amt + ' to ' + to(c.vendor) + ' is kept out of the budget.', withToasts);
      }
    });
    next.categories.forEach(function (cat) {
      const p = prev && prev.categories.find(function (x) { return x.name === cat.name; });
      const wasLock = p ? (p.breached || p.approved >= p.limit) : false;
      const nowLock = cat.breached || cat.approved >= cat.limit;
      const was = p ? p.approved / p.limit : 0, now = cat.approved / cat.limit;
      if (nowLock && !wasLock) {
        alertOut('bad', cat.name + ' is locked', 'Only ' + E.formatINR(cat.limit - cat.approved) + ' of ' + E.formatINR(cat.limit) + ' is left. Any claim above that is blocked.', withToasts);
      } else if (!nowLock && now >= 0.8 && was < 0.8) {
        alertOut('warn', cat.name + ' at ' + pct(cat.approved, cat.limit) + '% of its limit', E.formatINR(cat.limit - cat.approved) + ' left.', withToasts);
      }
    });
  }

  /* ---------- title: unscramble the clue into the app name ---------- */
  const WORDS = [['OREZ', 'ZERO'], ['KAEL', 'LEAK'], ['TEGDUB', 'BUDGET'], ['TIDUA', 'AUDIT'], ['RADAR', 'RADAR']];
  function decodeTitle() {
    const h1 = $('#title');
    h1.innerHTML = WORDS.map(function (w, i) {
      const letters = w[0].split('').map(function (ch) { return '<span class="l">' + ch + '</span>'; }).join('');
      const sep = i === 0 ? '<span class="hy">-</span>' : (i < WORDS.length - 1 ? '<span class="gap"></span>' : '');
      return '<span class="w" data-i="' + i + '" aria-hidden="true">' + letters + '</span>' + sep;
    }).join('');
    h1.classList.add('scrambled');
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    setTimeout(function () {
      WORDS.forEach(function (w, i) {
        const box = h1.querySelector('.w[data-i="' + i + '"]');
        const spans = Array.prototype.slice.call(box.children);
        const first = spans.map(function (s) { return s.getBoundingClientRect().left; });
        const used = spans.map(function () { return false; });
        w[1].split('').forEach(function (ch) {
          const k = spans.findIndex(function (s, j) { return !used[j] && s.textContent === ch; });
          used[k] = true;
          box.appendChild(spans[k]);
        });
        if (reduce || !spans[0].animate) return;
        spans.forEach(function (s, j) {
          const dx = first[j] - s.getBoundingClientRect().left;
          if (dx) s.animate([{ transform: 'translateX(' + dx + 'px)' }, { transform: 'translateX(0)' }], { duration: 900, delay: i * 110, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'backwards' });
        });
      });
      h1.classList.remove('scrambled');
    }, reduce ? 0 : 700);
  }

  /* ---------- rendering ---------- */
  let lastKpi = {};
  function setKpi(id, text) {
    const el = $('#' + id);
    if (el.textContent !== text) {
      el.textContent = text;
      if (lastKpi[id] !== undefined) {
        const card = el.closest('.kpi');
        card.classList.remove('pulse'); void card.offsetWidth; card.classList.add('pulse');
      }
      lastKpi[id] = text;
    }
  }
  function renderKpis() {
    const t = result.totals, s = state.settings;
    setKpi('kBudget', E.formatINR(t.budget));
    $('#kPeriod').textContent = E.prettyDate(s.periodStart) + ' to ' + E.prettyDate(s.periodEnd);
    setKpi('kApproved', E.formatINR(t.approved));
    $('#kApprovedN').textContent = t.approvedCount + (t.approvedCount === 1 ? ' claim' : ' claims') + ' paid out';
    setKpi('kRemaining', E.formatINR(t.remaining));
    $('#kRemainingPct').textContent = pct(t.remaining, t.budget) + '% of the budget left';
    setKpi('kVault', E.formatINR(t.vaultAmount));
    $('#kVaultN').textContent = t.vaultCount + ' claims: ' + t.blockedCount + ' blocked, ' + t.reviewCount + ' for review';
    setKpi('kStopped', E.formatINR(t.stoppedAmount));
    $('#budgetName').textContent = s.budgetName || 'Budget';
    $('#teamName').textContent = CFG.team || '';
  }

  function catState(c) {
    if (c.breached || c.approved >= c.limit) return { cls: 'lock', label: 'Locked' };
    if (c.approved / c.limit >= 0.8) return { cls: 'warn', label: 'Over 80%' };
    return { cls: 'ok', label: 'Within limit' };
  }
  function renderCats() {
    $('#catTable tbody').innerHTML = result.categories.map(function (c) {
      const st = catState(c), p = pct(c.approved, c.limit);
      return '<tr><td><span class="cname">' + esc(c.name) + '</span><span class="cstate state-' + st.cls + '">' + (st.cls === 'lock' ? LOCK : '') + st.label + '</span></td>' +
        '<td class="num">' + E.formatINR(c.limit) + '</td><td class="num">' + E.formatINR(c.approved) + '</td><td class="num">' + E.formatINR(c.limit - c.approved) + '</td>' +
        '<td><div class="usage"><div class="bar ' + st.cls + '"><i style="width:' + Math.min(100, p) + '%"></i><b></b></div><span class="pct">' + p + '%</span></div></td></tr>';
    }).join('');
  }

  function drawRadar() {
    const svg = $('#radar');
    const W = svg.clientWidth, H = svg.clientHeight;
    if (!W || !H || !result) return;
    const cats = result.categories, n = cats.length;
    const narrow = W < 360;
    const cx = W / 2, cy = H / 2, R = Math.min(W, H) / 2 - (narrow ? 40 : 54);
    const tries = cats.map(function (c) { return (c.approved + c.review + c.blocked) / c.limit; });
    const maxV = Math.max(1.25, Math.min(2, Math.ceil(Math.max.apply(null, tries.concat([1])) * 4) / 4));
    const ang = function (i) { return -Math.PI / 2 + (i * 2 * Math.PI) / n; };
    const pt = function (i, v) { const r = (R * Math.min(v, maxV)) / maxV; return [cx + Math.cos(ang(i)) * r, cy + Math.sin(ang(i)) * r]; };
    const poly = function (vals) { return vals.map(function (v, i) { return pt(i, v).map(function (x) { return x.toFixed(1); }).join(','); }).join(' '); };
    let out = '';
    [0.25, 0.5].forEach(function (v) { out += '<polygon points="' + poly(cats.map(function () { return v; })) + '" fill="none" stroke="#e4e7ec"/>'; });
    out += '<polygon points="' + poly(cats.map(function () { return 0.8; })) + '" fill="none" stroke="#f0b429" stroke-dasharray="3 4"/>';
    out += '<polygon points="' + poly(cats.map(function () { return maxV; })) + '" fill="none" stroke="#e4e7ec"/>';
    cats.forEach(function (c, i) { const p = pt(i, maxV); out += '<line x1="' + cx + '" y1="' + cy + '" x2="' + p[0].toFixed(1) + '" y2="' + p[1].toFixed(1) + '" stroke="#e4e7ec"/>'; });
    out += '<polygon points="' + poly(cats.map(function () { return 1; })) + '" fill="none" stroke="#101418" stroke-width="1.6"/>';
    const approved = cats.map(function (c) { return c.approved / c.limit; });
    if (tries.some(function (v, i) { return v > approved[i] + 1e-9; })) {
      out += '<polygon points="' + poly(tries) + '" fill="rgba(194,39,29,.06)" stroke="#c2271d" stroke-width="1.6" stroke-dasharray="5 4"/>';
    }
    out += '<polygon points="' + poly(approved) + '" fill="rgba(31,79,216,.20)" stroke="#1f4fd8" stroke-width="2"/>';
    approved.forEach(function (v, i) { const p = pt(i, v); out += '<circle cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="4" fill="#1f4fd8" stroke="#fff" stroke-width="2"/>'; });
    const lp = pt(0, 1);
    out += '<text x="' + (lp[0] + 8) + '" y="' + (lp[1] + 14) + '" font-size="12" fill="#101418" font-weight="700">limit</text>';
    cats.forEach(function (c, i) {
      const a = ang(i), lx = cx + Math.cos(a) * (R + (narrow ? 12 : 16)), ly = cy + Math.sin(a) * (R + (narrow ? 12 : 16));
      const anchor = Math.cos(a) > 0.3 ? 'start' : (Math.cos(a) < -0.3 ? 'end' : 'middle');
      const dy = Math.sin(a) > 0.5 ? 12 : (Math.sin(a) < -0.5 ? -10 : 0);
      const st = catState(c);
      const color = st.cls === 'lock' ? '#c2271d' : (st.cls === 'warn' ? '#8a5a00' : '#4a5563');
      out += '<text x="' + lx.toFixed(1) + '" y="' + (ly + dy).toFixed(1) + '" text-anchor="' + anchor + '" font-size="13" font-weight="700" fill="#101418">' + esc(c.short) + '</text>';
      out += '<text x="' + lx.toFixed(1) + '" y="' + (ly + dy + 15).toFixed(1) + '" text-anchor="' + anchor + '" font-size="12" font-weight="700" fill="' + color + '">' + pct(c.approved, c.limit) + '%</text>';
    });
    svg.innerHTML = out;
    svg.setAttribute('aria-label', 'Category budget usage: ' + cats.map(function (c) { return c.short + ' ' + pct(c.approved, c.limit) + '%'; }).join(', '));
  }

  function renderVault() {
    const rows = result.rows.filter(function (r) { return r.status === 'blocked' || r.status === 'review'; });
    if (!rows.length) { $('#vault').innerHTML = '<p class="empty">The vault is empty. Every claim so far passed the audit.</p>'; return; }
    $('#vault').innerHTML = rows.map(function (r) {
      const c = r.claim, review = r.status === 'review';
      return '<article class="vcard ' + r.status + '" data-id="' + esc(c.id) + '">' +
        '<div class="v-top"><div><div class="v-amt">' + E.formatINR(c.amount) + '</div><div class="v-meta">#' + esc(c.id) + ', ' + esc(c.category) + '</div></div>' +
        '<span class="stamp ' + r.status + '">' + (review ? 'REVIEW' : 'BLOCKED') + '</span></div>' +
        '<div class="v-meta"><strong>Ref</strong> ' + esc(c.ref) + ' (' + esc(c.mode) + ')<br><strong>Paid</strong> ' + esc(E.prettyDate(c.txnDate)) + ', <strong>receipt</strong> ' + esc(E.prettyDate(c.billDate)) +
        '<br><strong>Vendor</strong> ' + esc(c.vendor) + ', <strong>by</strong> ' + esc(c.claimedBy) + '</div>' +
        '<ul class="reasons">' + r.flags.map(function (f) { return '<li class="' + f.sev + '"><b>' + esc(f.title) + '</b>' + esc(f.msg) + '</li>'; }).join('') + '</ul>' +
        '<div class="v-actions"><input type="text" aria-label="Treasurer note for claim ' + esc(c.id) + '" placeholder="' + (review ? 'Note, needed to approve' : 'Rejection note (optional)') + '">' +
        (review ? '<button type="button" class="btn btn-sm btn-primary" data-act="approve">Approve with note</button>' : '') +
        '<button type="button" class="btn btn-sm" data-act="edit">Edit</button>' +
        '<button type="button" class="btn btn-sm btn-danger" data-act="reject">Reject</button></div></article>';
    }).join('');
  }

  const TABS = [['all', 'All'], ['approved', 'Approved'], ['vault', 'In vault'], ['rejected', 'Rejected']];
  function inTab(r, key) {
    if (key === 'all') return true;
    if (key === 'vault') return r.status === 'blocked' || r.status === 'review';
    return r.status === key;
  }
  function renderLedger() {
    $('#tabs').innerHTML = TABS.map(function (t) {
      const n = result.rows.filter(function (r) { return inTab(r, t[0]); }).length;
      return '<button type="button" class="tab" role="tab" data-tab="' + t[0] + '" aria-selected="' + (state.filter === t[0]) + '">' + t[1] + ' (' + n + ')</button>';
    }).join('');
    const q = state.query.trim().toLowerCase();
    const rows = result.rows.filter(function (r) {
      if (!inTab(r, state.filter)) return false;
      if (!q) return true;
      const c = r.claim;
      return [c.id, c.ref, c.vendor, c.claimedBy, c.category, c.mode].join(' ').toLowerCase().indexOf(q) !== -1;
    });
    const label = { approved: 'Approved', review: 'Review', blocked: 'Blocked', rejected: 'Rejected' };
    $('#ledger tbody').innerHTML = rows.length ? rows.map(function (r) {
      const c = r.claim;
      let why = '';
      if (r.status === 'rejected') why = 'Rejected: ' + esc(r.decision.note || 'no note') + ' <button type="button" class="link" data-restore="' + esc(c.id) + '">Restore</button>';
      else if (r.overridden) why = 'Approved with note: ' + esc(r.decision.note);
      else if (r.flags.length) why = esc(r.flags.map(function (f) { return f.title; }).join(', '));
      const inVault = r.status === 'blocked' || r.status === 'review';
      return '<tr data-row="' + esc(c.id) + '" class="is-' + r.status + (inVault ? ' in-vault' : '') + '"' + (inVault ? ' title="Open in the vault"' : '') + '><td class="num">' + esc(c.id) + '</td><td class="date">' + esc(E.prettyDate(c.txnDate)) + '</td>' +
        '<td class="ref">' + esc(c.ref) + '</td><td>' + esc(c.vendor) + '</td><td>' + esc(c.claimedBy) + '</td><td>' + esc(c.category) + '</td>' +
        '<td class="num">' + E.formatINR(c.amount) + '</td><td><span class="chip ' + r.status + '">' + label[r.status] + '</span>' + (why ? '<span class="why">' + why + '</span>' : '') + '</td></tr>';
    }).join('') : '<tr><td colspan="8"><p class="empty">No claims match. Add one with the form, load the sample log or import a CSV.</p></td></tr>';
  }

  function renderAlerts() {
    $('#alerts').innerHTML = state.alerts.length ? state.alerts.map(function (a) {
      return '<li class="' + a.level + '"><time>' + esc(a.at) + '</time><b>' + esc(a.title) + '</b><span>' + esc(a.text) + '</span></li>';
    }).join('') : '<li><time>—</time><b>No alerts yet</b><span>Alerts appear here the moment a claim is flagged or a category nears its limit.</span></li>';
  }
  function renderTrail() {
    $('#trail').innerHTML = state.trail.length ? state.trail.map(function (t) {
      return '<li><time>' + esc(t.at) + '</time><span>' + esc(t.text) + '</span></li>';
    }).join('') : '<li><time>—</time><span>Every claim, decision and settings change is recorded here.</span></li>';
  }

  const RULE_TEXT = [
    ['DUP_REF', 'A reference ID can be claimed only once. Spaces and dashes are ignored, so a re-typed ID is still caught.'],
    ['SPLIT_DUP', 'Same vendor, amount and day under a new reference: the same bill claimed twice in different groups.'],
    ['BAD_REF', 'UPI IDs must be 12 digits. Bank, card and cash references have their own formats.'],
    ['DATE_MISMATCH', 'The date on the receipt must match the payment date, within the tolerance in settings.'],
    ['FUTURE_DATE', 'A payment or receipt dated after today is blocked.'],
    ['OUT_OF_PERIOD', 'A payment outside the budget period needs a treasurer decision.'],
    ['CAT_LIMIT', 'Each category locks at its limit. The claim that would overspend it is blocked.'],
    ['TOTAL_LIMIT', 'Approved spend can never pass the total budget. Incomplete claims are blocked too.']
  ];
  function renderRules() {
    $('#rules').innerHTML = RULE_TEXT.map(function (r) {
      const rule = E.RULES[r[0]];
      return '<li><b>' + esc(rule.title) + '<span class="sev ' + rule.sev + '">' + (rule.sev === 'hard' ? 'blocks' : 'review') + '</span></b>' + esc(r[1]) + '</li>';
    }).join('');
  }

  function renderAll() {
    renderKpis(); renderCats(); drawRadar(); renderVault(); renderLedger(); renderAlerts(); renderTrail();
    $('#fingerprint').textContent = result.fingerprint;
  }

  function flash(id) {
    requestAnimationFrame(function () {
      document.querySelectorAll('[data-row="' + id + '"], .vcard[data-id="' + id + '"]').forEach(function (el) {
        el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
      });
    });
  }

  /* ---------- claim form ---------- */
  function fillCategories() {
    const sel = $('#fCat'), cur = sel.value;
    sel.innerHTML = state.settings.categories.map(function (c) { return '<option>' + esc(c.name) + '</option>'; }).join('');
    if (cur && state.settings.categories.some(function (c) { return c.name === cur; })) sel.value = cur;
  }
  function draftFromForm() {
    return {
      id: state.editingId != null ? state.editingId : state.nextId,
      ref: $('#fRef').value.trim(), mode: $('#fMode').value,
      txnDate: $('#fTxn').value, billDate: $('#fBill').value,
      amount: E.toPaise($('#fAmount').value), category: $('#fCat').value,
      vendor: $('#fVendor').value.trim(), claimedBy: $('#fBy').value.trim(), note: $('#fNote').value.trim()
    };
  }
  function formProblems(d) {
    const p = [];
    if (!d.ref) p.push('reference ID');
    if (!Number.isInteger(d.amount) || d.amount <= 0) p.push('an amount like 2350.50');
    if (!E.isISODate(d.txnDate)) p.push('payment date');
    if (!d.vendor) p.push('vendor');
    if (!d.claimedBy) p.push('who is claiming');
    return p;
  }
  function trialAudit(draft) {
    const claims = state.editingId != null
      ? state.claims.map(function (c) { return c.id === state.editingId ? draft : c; })
      : state.claims.concat([draft]);
    const decisions = Object.assign({}, state.decisions);
    delete decisions[draft.id];
    const r = E.audit(claims, state.settings, decisions, E.localToday());
    return { r: r, row: r.rows.find(function (x) { return x.claim === draft; }) };
  }
  function updatePreview() {
    const box = $('#preview'), d = draftFromForm();
    ['#fRef', '#fAmount', '#fTxn', '#fBill'].forEach(function (s) { $(s).classList.remove('bad-input'); });
    if (!d.ref && !$('#fAmount').value.trim()) {
      box.className = 'preview';
      box.innerHTML = 'Type a claim to see the audit result live, before you submit it.';
      return;
    }
    const t = trialAudit(d), row = t.row;
    const codes = row.flags.map(function (f) { return f.code; });
    if (codes.some(function (c) { return c === 'DUP_REF' || c === 'BAD_REF'; })) $('#fRef').classList.add('bad-input');
    if (codes.indexOf('BAD_AMOUNT') !== -1 && $('#fAmount').value.trim()) $('#fAmount').classList.add('bad-input');
    if (codes.indexOf('FUTURE_DATE') !== -1 || codes.indexOf('OUT_OF_PERIOD') !== -1) $('#fTxn').classList.add('bad-input');
    if (codes.indexOf('DATE_MISMATCH') !== -1) $('#fBill').classList.add('bad-input');
    const cat = t.r.categories.find(function (c) { return c.name === d.category; });
    const now = result.categories.find(function (c) { return c.name === d.category; });
    let html;
    if (row.status === 'approved') {
      box.className = 'preview ok';
      html = '<div class="pv-head">Will be approved</div><div class="impact">' + esc(d.category) + ' goes from ' + pct(now.approved, now.limit) + '% to ' + pct(cat.approved, cat.limit) + '% of its limit, leaving ' + E.formatINR(cat.limit - cat.approved) + '.</div>';
    } else {
      const visible = row.flags.filter(function (f) { return !(f.code === 'BAD_AMOUNT' && !$('#fAmount').value.trim()) && !(f.code === 'MISSING'); });
      box.className = 'preview ' + row.status;
      html = '<div class="pv-head">' + (row.status === 'blocked' ? 'Will be blocked and sent to the vault' : 'Will be held in the review vault') + '</div>' +
        (visible.length ? '<ul>' + visible.map(function (f) { return '<li><strong>' + esc(f.title) + ':</strong> ' + esc(f.msg) + '</li>'; }).join('') + '</ul>' : '<div class="impact">Fill in the remaining fields.</div>');
    }
    box.innerHTML = html;
  }
  function resetForm(keepContext) {
    const keep = keepContext ? { mode: $('#fMode').value, txn: $('#fTxn').value, bill: $('#fBill').value, cat: $('#fCat').value } : null;
    $('#claimForm').reset();
    fillCategories();
    const today = E.localToday();
    $('#fTxn').value = keep ? keep.txn : today;
    $('#fBill').value = keep ? keep.bill : today;
    if (keep) { $('#fMode').value = keep.mode; $('#fCat').value = keep.cat; }
    state.editingId = null;
    $('#formTitle').textContent = 'Submit a claim';
    $('#btnSubmit').textContent = 'Submit claim for audit';
    $('#btnCancelEdit').hidden = true;
    $('.form-panel').classList.remove('editing');
    updatePreview();
  }
  function editClaim(id) {
    const c = state.claims.find(function (x) { return x.id === id; });
    if (!c) return;
    state.editingId = id;
    $('#fRef').value = c.ref; $('#fMode').value = c.mode; $('#fAmount').value = E.paiseToDecimal(c.amount);
    $('#fTxn').value = c.txnDate; $('#fBill').value = c.billDate || ''; $('#fCat').value = c.category;
    $('#fVendor').value = c.vendor; $('#fBy').value = c.claimedBy; $('#fNote').value = c.note || '';
    $('#formTitle').textContent = 'Edit claim #' + id;
    $('#btnSubmit').textContent = 'Save changes and re-audit';
    $('#btnCancelEdit').hidden = false;
    $('.form-panel').classList.add('editing');
    $('.form-panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
    $('#fRef').focus({ preventScroll: true });
    updatePreview();
  }
  function submitClaim(e) {
    e.preventDefault();
    const d = draftFromForm();
    const problems = formProblems(d);
    if (problems.length) { toast('warn', 'Claim not submitted', 'Fill in ' + problems.join(', ') + '.'); return; }
    const prev = result;
    if (state.editingId != null) {
      const i = state.claims.findIndex(function (c) { return c.id === state.editingId; });
      state.claims[i] = d;
      delete state.decisions[d.id];
      logTrail('Edited claim #' + d.id + ' (' + E.formatINR(d.amount) + ', ' + d.vendor + ') and re-audited it');
    } else {
      state.claims.push(d);
      state.nextId += 1;
      logTrail('Added claim #' + d.id + ': ' + E.formatINR(d.amount) + ' to ' + d.vendor + ', claimed by ' + d.claimedBy);
    }
    recompute();
    announce(prev, result, [d.id], true);
    save();
    renderAll();
    resetForm(true);
    flash(d.id);
  }

  /* ---------- vault and log actions ---------- */
  function decide(id, action, note) {
    const prev = result;
    state.decisions[id] = { action: action, note: note, at: new Date().toISOString() };
    logTrail((action === 'approve' ? 'Treasurer approved' : 'Treasurer rejected') + ' claim #' + id + (note ? ': "' + note + '"' : ''));
    recompute();
    const row = result.rows.find(function (r) { return r.claim.id === id; });
    if (action === 'approve' && row.status === 'blocked') {
      delete state.decisions[id];
      recompute();
      toast('bad', 'Claim #' + id + ' still blocked', row.flags[row.flags.length - 1].msg);
      logTrail('Approval of claim #' + id + ' refused by the budget lock');
    } else {
      announce(prev, result, [id], true);
    }
    save();
    renderAll();
  }
  function onVaultClick(e) {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const card = btn.closest('.vcard');
    const id = state.claims.find(function (c) { return String(c.id) === card.dataset.id; }).id;
    const input = card.querySelector('input');
    const note = input.value.trim();
    if (btn.dataset.act === 'edit') return editClaim(id);
    if (btn.dataset.act === 'approve') {
      if (!note) { input.classList.add('bad-input'); input.focus(); toast('warn', 'Add a note to approve', 'Write why this claim is genuine, for example "Vendor confirmed the date on call".'); return; }
      return decide(id, 'approve', note);
    }
    if (btn.dataset.act === 'reject') return decide(id, 'reject', note || 'Rejected in review');
  }
  function onLedgerClick(e) {
    const b = e.target.closest('[data-restore]');
    if (!b) {
      const tr = e.target.closest('tr.in-vault');
      const card = tr && document.querySelector('.vcard[data-id="' + tr.dataset.row + '"]');
      if (card) { card.scrollIntoView({ behavior: 'smooth', block: 'center' }); flash(tr.dataset.row); }
      return;
    }
    const id = state.claims.find(function (c) { return String(c.id) === b.dataset.restore; }).id;
    const prev = result;
    delete state.decisions[id];
    logTrail('Restored claim #' + id + ' from rejected for a fresh audit');
    recompute(); announce(prev, result, [id], true); save(); renderAll();
  }

  /* ---------- bulk: sample, import, clear ---------- */
  function bulkAnnounce(prev, ids, label) {
    announce(prev, result, ids, false, true);
    const flagged = result.rows.filter(function (r) { return ids.indexOf(r.claim.id) !== -1 && (r.status === 'blocked' || r.status === 'review'); }).length;
    toast(flagged ? 'warn' : 'ok', label, ids.length + ' claims audited. ' + flagged + ' sent to the vault.');
  }
  function loadSample() {
    state.settings = clone(S.DEFAULT_SETTINGS);
    state.claims = clone(S.CLAIMS);
    state.decisions = {};
    state.alerts = [];
    state.nextId = S.CLAIMS.length + 1;
    logTrail('Loaded the sample fest log (' + S.CLAIMS.length + ' claims with hidden traps) and the default budget');
    recompute();
    fillCategories();
    bulkAnnounce(null, state.claims.map(function (c) { return c.id; }), 'Sample log loaded');
    save(); renderAll(); resetForm(false);
  }
  function importCSV(file) {
    const reader = new FileReader();
    reader.onload = function () {
      const out = E.claimsFromCSV(String(reader.result || ''));
      if (out.errors.length) { toast('bad', 'Could not import ' + file.name, out.errors.join(' ')); return; }
      if (!out.claims.length) { toast('warn', 'Nothing to import', file.name + ' has no rows.'); return; }
      const prev = result;
      const ids = out.claims.map(function (c) { c.id = state.nextId++; state.claims.push(c); return c.id; });
      logTrail('Imported ' + ids.length + ' claims from ' + file.name);
      recompute();
      bulkAnnounce(prev, ids, 'Imported ' + file.name);
      save(); renderAll(); updatePreview();
    };
    reader.onerror = function () { toast('bad', 'Could not read the file', file.name); };
    reader.readAsText(file);
  }
  let confirmAction = null;
  function askConfirm(title, text, yes, fn) {
    $('#cTitle').textContent = title; $('#cText').textContent = text; $('#cYes').textContent = yes;
    confirmAction = fn;
    $('#dlgConfirm').showModal();
  }

  /* ---------- settings ---------- */
  function openSettings() {
    const s = state.settings;
    $('#sName').value = s.budgetName || '';
    $('#sTotal').value = E.paiseToDecimal(s.totalBudget);
    $('#sTol').value = s.dateTolerance;
    $('#sStart').value = s.periodStart; $('#sEnd').value = s.periodEnd;
    $('#sCats').innerHTML = s.categories.map(function (c, i) {
      return '<label class="f"><span>' + esc(c.name) + '</span><input data-cat="' + i + '" inputmode="decimal" value="' + E.paiseToDecimal(c.limit) + '"></label>';
    }).join('');
    $('#sError').textContent = '';
    $('#dlgSettings').showModal();
  }
  function saveSettings(e) {
    e.preventDefault();
    const s = clone(state.settings);
    s.budgetName = $('#sName').value.trim() || 'Budget';
    s.totalBudget = E.toPaise($('#sTotal').value);
    s.dateTolerance = Number($('#sTol').value);
    s.periodStart = $('#sStart').value; s.periodEnd = $('#sEnd').value;
    let err = '';
    document.querySelectorAll('#sCats input').forEach(function (inp) {
      const v = E.toPaise(inp.value);
      if (!Number.isInteger(v) || v <= 0) err = 'Every category limit must be a positive amount.';
      s.categories[Number(inp.dataset.cat)].limit = v;
    });
    if (!Number.isInteger(s.totalBudget) || s.totalBudget <= 0) err = 'Total budget must be a positive amount.';
    if (!Number.isInteger(s.dateTolerance) || s.dateTolerance < 0 || s.dateTolerance > 30) err = 'Date tolerance must be a whole number from 0 to 30.';
    if (!E.isISODate(s.periodStart) || !E.isISODate(s.periodEnd) || s.periodStart > s.periodEnd) err = 'The period must start on or before its end date.';
    if (err) { $('#sError').textContent = err; return; }
    const prev = result;
    state.settings = s;
    logTrail('Changed budget settings (total ' + E.formatINR(s.totalBudget) + ', tolerance ' + s.dateTolerance + ' days) and re-audited every claim');
    recompute();
    announce(prev, result, state.claims.map(function (c) { return c.id; }), false, false);
    toast('ok', 'Settings saved', 'All ' + state.claims.length + ' claims re-audited. Fingerprint ' + result.fingerprint + '.');
    $('#dlgSettings').close();
    save(); renderAll(); updatePreview();
  }

  /* ---------- self-test and report ---------- */
  function runSelfTest() {
    const res = T.run();
    const passed = res.filter(function (r) { return r.ok; }).length;
    $('#selftest').innerHTML = '<div class="st-sum ' + (passed === res.length ? 'pass' : 'fail') + '">' + passed + ' of ' + res.length + ' checks passed</div><ol>' +
      res.map(function (r) { return '<li class="' + (r.ok ? '' : 'f') + '">' + (r.ok ? '' : 'Failed: ') + esc(r.name) + '</li>'; }).join('') + '</ol>';
    logTrail('Ran the self-test: ' + passed + ' of ' + res.length + ' checks passed');
    save(); renderTrail();
  }
  function exportReport() {
    try {
      const blob = new Blob([E.reportCSV(result)], { type: 'text/csv' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'zero-leak-audit-report-' + E.localToday() + '.csv';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
      logTrail('Exported the audit report (fingerprint ' + result.fingerprint + ')');
      save(); renderTrail();
    } catch (err) { toast('bad', 'Export failed', 'Use Copy report instead.'); }
  }
  function copyReport() {
    if (!navigator.clipboard) { toast('bad', 'Copy is not available here', 'Use Export report CSV.'); return; }
    navigator.clipboard.writeText(E.reportCSV(result)).then(function () {
      toast('ok', 'Report copied', 'Paste it into a sheet or a message.');
    }, function () { toast('bad', 'Copy was blocked by the browser', 'Use Export report CSV.'); });
  }

  /* ---------- start ---------- */
  function bind() {
    $('#claimForm').addEventListener('submit', submitClaim);
    $('#claimForm').addEventListener('input', updatePreview);
    $('#claimForm').addEventListener('change', updatePreview);
    $('#btnCancelEdit').addEventListener('click', function () { resetForm(false); });
    $('#vault').addEventListener('click', onVaultClick);
    $('#vault').addEventListener('input', function (e) { if (e.target.matches('input')) e.target.classList.remove('bad-input'); });
    $('#ledger').addEventListener('click', onLedgerClick);
    $('#tabs').addEventListener('click', function (e) {
      const t = e.target.closest('[data-tab]'); if (!t) return;
      state.filter = t.dataset.tab; renderLedger();
    });
    $('#search').addEventListener('input', function (e) { state.query = e.target.value; renderLedger(); });
    $('#btnSample').addEventListener('click', function () {
      if (!state.claims.length) return loadSample();
      askConfirm('Replace the log with the sample?', 'Your current claims and decisions will be replaced by the sample fest log.', 'Load sample', loadSample);
    });
    $('#fileCsv').addEventListener('change', function (e) { const f = e.target.files[0]; if (f) importCSV(f); e.target.value = ''; });
    $('#btnSettings').addEventListener('click', openSettings);
    $('#settingsForm').addEventListener('submit', saveSettings);
    $('#sCancel').addEventListener('click', function () { $('#dlgSettings').close(); });
    $('#btnClear').addEventListener('click', function () {
      askConfirm('Clear the log?', 'All claims, decisions and alerts will be removed from this browser. The budget settings stay.', 'Clear log', function () {
        state.claims = []; state.decisions = {}; state.alerts = []; state.nextId = 1;
        logTrail('Cleared the log');
        recompute(); save(); renderAll(); resetForm(false);
        toast('ok', 'Log cleared', 'Add claims with the form or import a CSV.');
      });
    });
    $('#cNo').addEventListener('click', function () { $('#dlgConfirm').close(); });
    $('#cYes').addEventListener('click', function () { $('#dlgConfirm').close(); if (confirmAction) confirmAction(); confirmAction = null; });
    $('#btnSelfTest').addEventListener('click', runSelfTest);
    $('#btnExport').addEventListener('click', exportReport);
    $('#btnCopy').addEventListener('click', copyReport);
    $('#title').addEventListener('click', decodeTitle);
    const radarObserver = new ResizeObserver(function () { drawRadar(); });
    radarObserver.observe($('#radar'));
  }

  function start() {
    renderRules();
    bind();
    if (load()) {
      recompute();
      fillCategories();
      renderAll();
      resetForm(false);
    } else {
      state.settings = clone(S.DEFAULT_SETTINGS);
      fillCategories();
      loadSample();
    }
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(decodeTitle); else decodeTitle();
  }
  start();
})();
