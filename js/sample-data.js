/*
 * Default budget and a sample fest transaction log with traps built in:
 * a reused UPI screenshot, an edited receipt date, a split bill claimed twice,
 * a fake reference number, a category overspend, a future-dated claim,
 * a payment from before the budget period and a reused reference with a new amount.
 * All names and vendors are made up.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SampleData = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const P = function (rupees) { return Math.round(rupees * 100); };

  const DEFAULT_SETTINGS = {
    budgetName: 'College fest 2026',
    totalBudget: P(120000),
    periodStart: '2026-11-20',
    periodEnd: '2026-12-06',
    dateTolerance: 0,
    categories: [
      { name: 'Food & Refreshments',   short: 'Food',   limit: P(35000) },
      { name: 'Decoration',            short: 'Decor',  limit: P(15000) },
      { name: 'Printing & Publicity',  short: 'Print',  limit: P(10000) },
      { name: 'Sound & Lights',        short: 'Sound',  limit: P(25000) },
      { name: 'Prizes & Certificates', short: 'Prizes', limit: P(20000) },
      { name: 'Logistics & Transport', short: 'Travel', limit: P(10000) },
      { name: 'Miscellaneous',         short: 'Misc',   limit: P(5000) }
    ]
  };

  const c = function (id, ref, mode, txnDate, billDate, rupees, category, vendor, claimedBy, note) {
    return { id: id, ref: ref, mode: mode, txnDate: txnDate, billDate: billDate, amount: P(rupees), category: category, vendor: vendor, claimedBy: claimedBy, note: note || '' };
  };

  const CLAIMS = [
    c(1,  '412358760193',     'UPI',  '2026-11-22', '2026-11-22', 4800,    'Printing & Publicity',  'Bangalore Flex & Print Co.', 'Diya Menon',  'Posters and standees'),
    c(2,  '508811234567',     'UPI',  '2026-11-24', '2026-11-24', 12500,   'Sound & Lights',        'Namma Sound Systems',        'Rohan Iyer',  'Advance for main stage'),
    c(3,  '615420987731',     'UPI',  '2026-11-25', '2026-11-25', 6750,    'Decoration',            'Royal Decor & Tents',        'Sneha Rao',   'Entrance arch'),
    c(4,  '412358760193',     'UPI',  '2026-11-22', '2026-11-22', 4800,    'Printing & Publicity',  'Bangalore Flex & Print Co.', 'Kabir Shah',  'Same screenshot sent in another group'),
    c(5,  '733019284456',     'UPI',  '2026-11-28', '2026-12-01', 3200,    'Food & Refreshments',   'Sri Lakshmi Caterers',       'Meera Nair',  'Volunteer lunch'),
    c(6,  '820045671290',     'UPI',  '2026-11-29', '2026-11-29', 18000,   'Food & Refreshments',   'Sri Lakshmi Caterers',       'Aarav Gupta', 'Day 1 catering'),
    c(7,  '911203345566',     'UPI',  '2026-11-30', '2026-11-30', 2400,    'Food & Refreshments',   'Udupi Grand Hotel',          'Ishaan Verma','Core team dinner'),
    c(8,  '911203348820',     'UPI',  '2026-11-30', '2026-11-30', 2400,    'Food & Refreshments',   'Udupi Grand Hotel',          'Tanvi Joshi', 'Core team dinner'),
    c(9,  '70451239',         'UPI',  '2026-12-01', '2026-12-01', 5500,    'Prizes & Certificates', 'Trophy World',               'Kabir Shah',  'Trophies'),
    c(10, '641209876543',     'UPI',  '2026-12-01', '2026-12-01', 7600,    'Decoration',            'Royal Decor & Tents',        'Sneha Rao',   'Stage backdrop'),
    c(11, '641209876999',     'UPI',  '2026-12-02', '2026-12-02', 1800,    'Decoration',            'Petal Flower Mart',          'Diya Menon',  'Flowers'),
    c(12, 'RCPT-0457',        'Cash', '2026-12-02', '2026-12-02', 950,     'Logistics & Transport', 'City Auto Stand',            'Rohan Iyer',  'Autos for equipment'),
    c(13, '302918475610',     'UPI',  '2026-12-09', '2026-12-09', 4000,    'Sound & Lights',        'Namma Sound Systems',        'Rohan Iyer',  'Final payment'),
    c(14, '557812340098',     'UPI',  '2026-11-12', '2026-11-12', 1500,    'Miscellaneous',         'Stationery Hub',             'Aarav Gupta', 'Registration desk supplies'),
    c(15, '446700128833',     'UPI',  '2026-12-03', '2026-12-03', 9999,    'Prizes & Certificates', 'Trophy World',               'Meera Nair',  'Cash prizes'),
    c(16, 'HDFCN52633812345', 'Bank', '2026-12-03', '2026-12-03', 8500,    'Sound & Lights',        'Stagecraft Lighting',        'Ishaan Verma','Lighting rig'),
    c(17, '508811234567',     'UPI',  '2026-11-24', '2026-11-24', 1250,    'Logistics & Transport', 'Namma Sound Systems',        'Tanvi Joshi', 'Speaker transport'),
    c(18, '779900112233',     'UPI',  '2026-12-04', '2026-12-04', 2350.50, 'Food & Refreshments',   'Fresh Juice Corner',         'Diya Menon',  'Juice for judges'),
    c(19, '880011223344',     'UPI',  '2026-12-04', '2026-12-04', 4200,    'Logistics & Transport', 'Metro Travels',              'Kabir Shah',  'Bus for outstation teams')
  ];

  /* what the sample must produce (checked by the self-test, with today fixed at 5 Dec 2026) */
  const EXPECTED = {
    today: '2026-12-05',
    approved: P(78049.50),
    remaining: P(41950.50),
    vaultCount: 8,
    vaultAmount: P(24450),
    flags: { 4: 'DUP_REF', 5: 'DATE_MISMATCH', 8: 'SPLIT_DUP', 9: 'BAD_REF', 11: 'CAT_LIMIT', 13: 'FUTURE_DATE', 14: 'OUT_OF_PERIOD', 17: 'DUP_REF' }
  };

  return { DEFAULT_SETTINGS: DEFAULT_SETTINGS, CLAIMS: CLAIMS, EXPECTED: EXPECTED };
});
