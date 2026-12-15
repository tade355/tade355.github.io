import test from 'node:test';
import assert from 'node:assert/strict';
import { allowancePaymentDeleteBlocker } from './allowancePaymentDelete.js';

test('a manual allowance payment can be deleted', () => {
  assert.equal(allowancePaymentDeleteBlocker({ id: 'EXP-1', description: 'Operator allowance payment — manual entry' }), '');
});
test('a payment linked to a fund request or payroll payment cannot', () => {
  assert.match(allowancePaymentDeleteBlocker({ id: 'EXP-2', fundRequestId: 'FR-206' }), /fund request/i);
  assert.match(allowancePaymentDeleteBlocker({ id: 'EXP-3', payrollPaymentId: 'PPAY-4' }), /payroll/i);
});
test('a missing record is treated as deletable only by the caller, not here', () => {
  assert.equal(allowancePaymentDeleteBlocker(null), '');
});
