// Which operator allowance payments may be deleted from the allowance screen.
// A payment that came from a fund request or a payroll payment is owned by that
// record, so deleting it here would leave the request or payroll showing paid
// with no payment behind it. Those are corrected from their own page.
export function allowancePaymentDeleteBlocker(expense) {
  if (expense?.fundRequestId) return 'This payment is linked to a fund request. Correct it from Fund Requests.';
  if (expense?.payrollPaymentId) return 'This payment is linked to a payroll payment. Correct it from Payroll.';
  return '';
}
