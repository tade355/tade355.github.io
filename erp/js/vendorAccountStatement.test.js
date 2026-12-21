import test from 'node:test';
import assert from 'node:assert/strict';
import { buildVendorAccountStatement } from './vendorAccountStatement.js';
const row = (equipment, days, accrued, dates, minimumTopUp = 0) => ({ equipment, days, accrued, minimumTopUp, minimumDays: 5, transactions: dates.map(date => ({ type: 'Rental accrued', date })) });
const line = (id, sortOrder, dateLabel, entry, reference, charged, paid) => ({ id, checkpointId: 'CP', sortOrder, dateLabel, entry, reference, charged, paid });
test('account statement lists stored lines then rental lines with a running balance that matches the accepted opening', () => {
  const m = buildVendorAccountStatement({
    checkpoint: { id: 'CP', vendor: 'WeeWood Ltd', asOf: '2026-12-20', openingAmount: 4738750 },
    lines: [line('V3', 3, '2026-12-10', 'Payment: Zenith', 'FR-447', 0, 2000000), line('V1', 1, 'Before 10 Dec', 'Previous debt', 'FR-481', 1320000, 0), line('V2', 2, '2026-12-10', 'Lowbed', 'FR-480', 900000, 0),
      line('V4', 4, '2026-12-10', 'Payment: Zedvance', 'FR-479', 0, 6000000), { ...line('X', 1, 'x', 'Other vendor', '', 99, 0), checkpointId: 'OTHER' }],
    rows: [row('Muhammed', 8.625, 2846250, ['2026-12-11', '2026-12-20']), row('Francis', 8.25, 2722500, ['2026-12-11', '2026-12-19']), row('Ahmed', 1, 1650000, ['2026-12-20'], 1320000)],
  });
  assert.deepEqual(m.entries.map(e => e.balance), [1320000, 2220000, 220000, -5780000, -3057500, -211250, 1438750]);
  assert.equal(m.entries[4].entry, 'Rental: Francis (8.25 days worked)'); assert.equal(m.entries[4].dateLabel, '11-19 Dec');
  assert.equal(m.entries[6].entry, 'Rental: Ahmed (5-day minimum applies)'); assert.equal(m.entries[6].dateLabel, '20 Dec');
  assert.equal(m.charged, 1320000 + 900000 + 2846250 + 2722500 + 1650000); assert.equal(m.paid, 8000000);
  assert.equal(m.closing, 1438750);
  assert.equal(m.matches, false); assert.equal(m.difference, 1438750 - 4738750);
});
test('statement is flagged as matching only when its closing equals the accepted opening', () => {
  const ok = buildVendorAccountStatement({ checkpoint: { id: 'CP', vendor: 'V', asOf: '2026-12-20', openingAmount: 100 }, lines: [line('A', 1, 'x', 'Debt', '', 100, 0)], rows: [] });
  assert.equal(ok.matches, true);
  assert.equal(buildVendorAccountStatement({ checkpoint: { id: 'CP', vendor: 'V', asOf: '2026-12-20', openingAmount: 0 }, lines: [], rows: [] }).matches, false);
});
