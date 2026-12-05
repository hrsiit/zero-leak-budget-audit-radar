// Run with: node tests/run-tests.js
// Uses the same checks as the "Run self-test" button in the app.
const results = require('../js/selftest.js').run();
let failed = 0;
results.forEach(function (r, i) {
  if (!r.ok) failed += 1;
  console.log((r.ok ? 'PASS' : 'FAIL') + '  ' + String(i + 1).padStart(2, ' ') + '. ' + r.name + (r.error ? '  (' + r.error + ')' : ''));
});
console.log('\n' + (results.length - failed) + ' of ' + results.length + ' checks passed');
process.exit(failed ? 1 : 0);
