import test from 'node:test';
import assert from 'node:assert/strict';
import { bulkActionFor, requestAgeDays, reviewFlags, isCleanForBulk, batchSummary } from './bulkApprovalRules.js';

const full = { accountName: 'A', accountNumber: '1', bankName: 'B' };
const req = (o = {}) => ({ id: 'FR-1', date: '2026-12-10', status: 'Pending', description: 'Diesel transport', items: [{ amount: 50000, ...full }], paidAmount: 0, ...o });
const sig = (o = {}) => ({ a_status: 'Pending', b_status: 'Pending', ...o });

test('age counts whole days and never goes negative', () => {
  assert.equal(requestAgeDays(req({ date: '2026-11-13' }), '2026-12-21'), 38);
  assert.equal(requestAgeDays(req({ date: '2026-12-25' }), '2026-12-21'), 0);
  assert.equal(requestAgeDays(req({ date: '' }), '2026-12-21'), null);
});
test('CEO approves, COO recommends, others get nothing', () => {
  assert.equal(bulkActionFor('EMP-28', req(), sig(), 'approve'), 'approve');
  assert.equal(bulkActionFor('EMP-26', req(), sig(), 'approve'), 'recommend');
  assert.equal(bulkActionFor('EMP-26', req(), sig({ b_status: 'Recommended' }), 'approve'), null);
  assert.equal(bulkActionFor('EMP-1', req(), sig(), 'approve'), null);
});
test('rejecting follows the single-request rules and only applies to pending requests', () => {
  assert.equal(bulkActionFor('EMP-26', req(), sig(), 'reject'), 'reject_b');
  assert.equal(bulkActionFor('EMP-28', req(), sig(), 'reject'), 'reject');
  assert.equal(bulkActionFor('EMP-28', req({ paidAmount: 100 }), sig(), 'reject'), null);
  assert.equal(bulkActionFor('EMP-28', req({ status: 'Approved' }), sig(), 'reject'), null);
  assert.equal(bulkActionFor('EMP-28', req(), null, 'approve'), null);
});
test('flags catch duplicates, missing beneficiary details, large and old requests', () => {
  const a = req({ id: 'FR-1' }); const b = req({ id: 'FR-2', date: '2026-12-11' });
  assert.deepEqual(reviewFlags(a, [a, b], '2026-12-12'), ['duplicate']);
  assert.ok(reviewFlags(req({ items: [{ amount: 10 }] }), [], '2026-12-12').includes('beneficiary'));
  assert.ok(reviewFlags(req({ items: [{ amount: 600000, ...full }] }), [], '2026-12-12').includes('large'));
  const old = reviewFlags(req({ date: '2026-11-01' }), [], '2026-12-21');
  assert.deepEqual(old, ['old']);
  assert.equal(isCleanForBulk(old), true);
  assert.equal(isCleanForBulk(['duplicate', 'old']), false);
});
test('batch summary totals the selected requests', () => {
  assert.deepEqual(batchSummary([req(), req({ items: [{ amount: 25000, ...full }] })]), { count: 2, total: 75000 });
});
