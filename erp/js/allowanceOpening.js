// An opening balance already includes older earnings and payments. Keep those
// transactions in Accounts, but do not deduct them again from this ledger.
export function allowanceOpening(runs, employeeId) {
  return (runs || []).filter(r => ['Approved','PartiallyPaid','Paid'].includes(r.status))
    .flatMap(r => (r.lines || []).filter(l => l.employeeId === employeeId && l.entryKind === 'Opening balance')
      .map(l => ({ date:r.periodEnd, runId:r.id, line:l, amount:Number(l.daysWorked||0)*Number(l.dayRate||0)
        +Number(l.overtimeHours||0)*Number(l.overtimeRate||0)+Number(l.businessEarnings||0)-Number(l.deductions||0)-Number(l.amountPaid||0) })))
    .sort((a,b) => b.date.localeCompare(a.date))[0] || null;
}
