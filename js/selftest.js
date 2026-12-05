/*
 * Self-test: fixed inputs with known answers. Runs in the browser (button in the app)
 * and in Node (node tests/run-tests.js). If the engine changes behaviour, a check fails.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine.js'), require('./sample-data.js'));
  else root.AuditSelfTest = factory(root.AuditEngine, root.SampleData);
})(typeof self !== 'undefined' ? self : this, function (E, S) {
  'use strict';

  const TODAY = '2026-12-05';
  const settings = {
    totalBudget: E.toPaise('1200'),
    periodStart: '2026-11-20', periodEnd: '2026-12-06', dateTolerance: 0,
    categories: [{ name: 'Food', limit: E.toPaise('1000') }, { name: 'Decor', limit: E.toPaise('500') }]
  };
  let n = 0;
  function claim(over) {
    n += 1;
    const base = { id: n, ref: String(100000000000 + n), mode: 'UPI', txnDate: '2026-12-01', billDate: '2026-12-01', amount: E.toPaise('100'), category: 'Food', vendor: 'Vendor ' + n, claimedBy: 'Member ' + n, note: '' };
    return Object.assign(base, over || {});
  }
  const run = function (claims, decisions, s) { return E.audit(claims, s || settings, decisions || {}, TODAY); };
  const codes = function (row) { return row.flags.map(function (f) { return f.code; }); };

  const CASES = [
    ['A clean claim is approved and the balance is exact', function () {
      const r = run([claim({ amount: E.toPaise('250.75') })]);
      return r.rows[0].status === 'approved' && r.totals.remaining === E.toPaise('949.25');
    }],
    ['A reused reference ID is blocked; the first use stays approved', function () {
      const a = claim(), b = claim({ ref: a.ref });
      const r = run([a, b]);
      return r.rows[0].status === 'approved' && r.rows[1].status === 'blocked' && codes(r.rows[1]).indexOf('DUP_REF') !== -1;
    }],
    ['Spaces and dashes in a reference ID do not hide a duplicate', function () {
      const a = claim({ ref: '412358760193' }), b = claim({ ref: '4123 5876-0193' });
      return codes(run([a, b]).rows[1]).indexOf('DUP_REF') !== -1;
    }],
    ['Receipt date different from payment date goes to review', function () {
      const r = run([claim({ txnDate: '2026-11-28', billDate: '2026-12-01' })]);
      return r.rows[0].status === 'review' && codes(r.rows[0]).indexOf('DATE_MISMATCH') !== -1;
    }],
    ['A future-dated payment is blocked', function () {
      const r = run([claim({ txnDate: '2026-12-09', billDate: '2026-12-09' })]);
      return r.rows[0].status === 'blocked' && codes(r.rows[0]).indexOf('FUTURE_DATE') !== -1;
    }],
    ['A payment before the budget period goes to review', function () {
      const r = run([claim({ txnDate: '2026-11-12', billDate: '2026-11-12' })]);
      return r.rows[0].status === 'review' && codes(r.rows[0]).indexOf('OUT_OF_PERIOD') !== -1;
    }],
    ['A claim that would cross the category limit is blocked at the exact rupee', function () {
      const a = claim({ category: 'Decor', amount: E.toPaise('400') });
      const ok = claim({ category: 'Decor', amount: E.toPaise('100') });
      const over = claim({ category: 'Decor', amount: E.toPaise('0.01') });
      const r = run([a, ok, over]);
      return r.rows[1].status === 'approved' && r.rows[2].status === 'blocked' && codes(r.rows[2]).indexOf('CAT_LIMIT') !== -1 && r.categories[1].approved === E.toPaise('500');
    }],
    ['Total budget cannot be exceeded', function () {
      const s = Object.assign({}, settings, { totalBudget: E.toPaise('150') });
      const r = run([claim(), claim()], {}, s);
      return r.rows[1].status === 'blocked' && codes(r.rows[1]).indexOf('TOTAL_LIMIT') !== -1;
    }],
    ['Same vendor, amount and day with a new reference is held as a possible double claim', function () {
      const a = claim({ vendor: 'Udupi Grand Hotel' }), b = claim({ vendor: 'udupi grand  hotel' });
      const r = run([a, b]);
      return r.rows[1].status === 'review' && codes(r.rows[1]).indexOf('SPLIT_DUP') !== -1;
    }],
    ['A UPI reference that is not 12 digits is blocked', function () {
      const r = run([claim({ ref: '70451239' })]);
      return r.rows[0].status === 'blocked' && codes(r.rows[0]).indexOf('BAD_REF') !== -1;
    }],
    ['Treasurer approval releases a review claim but never a blocked one', function () {
      const rev = claim({ txnDate: '2026-11-28', billDate: '2026-12-01' });
      const hard = claim({ ref: '123' });
      const d = {}; d[rev.id] = { action: 'approve', note: 'Vendor confirmed' }; d[hard.id] = { action: 'approve', note: 'try' };
      const r = run([rev, hard], d);
      return r.rows[0].status === 'approved' && r.rows[1].status === 'blocked';
    }],
    ['A rejected claim is kept out of every total', function () {
      const a = claim({ txnDate: '2026-11-28', billDate: '2026-12-01' });
      const d = {}; d[a.id] = { action: 'reject', note: 'Fake receipt' };
      const r = run([a], d);
      return r.rows[0].status === 'rejected' && r.totals.approved === 0 && r.totals.vaultCount === 0;
    }],
    ['Paise add up exactly (no floating-point drift)', function () {
      const r = run([claim({ amount: E.toPaise('100.10') }), claim({ amount: E.toPaise('200.20') })]);
      return r.totals.approved === 30030 && E.formatINR(r.totals.approved) === '₹300.30';
    }],
    ['Running the same audit twice gives the same fingerprint', function () {
      const log = [claim(), claim({ ref: '12' }), claim({ txnDate: '2026-11-28' })];
      return run(log).fingerprint === run(log).fingerprint;
    }],
    ['Sample fest log gives the expected totals and flags', function () {
      const r = E.audit(S.CLAIMS, S.DEFAULT_SETTINGS, {}, S.EXPECTED.today);
      const flagsOk = Object.keys(S.EXPECTED.flags).every(function (id) {
        const row = r.rows.find(function (x) { return String(x.claim.id) === id; });
        return row && codes(row).indexOf(S.EXPECTED.flags[id]) !== -1;
      });
      return flagsOk && r.totals.approved === S.EXPECTED.approved && r.totals.remaining === S.EXPECTED.remaining &&
        r.totals.vaultCount === S.EXPECTED.vaultCount && r.totals.vaultAmount === S.EXPECTED.vaultAmount;
    }]
  ];

  function runAll() {
    n = 0;
    return CASES.map(function (c) {
      try { return { name: c[0], ok: c[1]() === true }; }
      catch (e) { return { name: c[0], ok: false, error: String(e && e.message || e) }; }
    });
  }

  return { run: runAll };
});
