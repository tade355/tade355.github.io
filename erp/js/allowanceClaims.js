// Presentation only. The database calculates and reserves the amount again.
export function allowanceClaimBlock(state) {
  if (state.recordsReview) return 'Accounts needs to review overlapping payroll periods or invalid work records before a new claim.';
  if (state.rateMissing) return 'Accounts needs to confirm your daily allowance rate.';
  if (state.cutoffInsidePayroll) return 'Choose the end of the approved payroll period, or ask Accounts to review the dates.';
  if (state.legacyRequestReview) return 'An earlier allowance request needs Accounts review before another claim can be submitted.';
  if (state.balanceReview) return 'The balance has changed since an earlier claim. Accounts must reconcile it before another request.';
  if (state.cycleStart > state.through) return 'This period has already been requested. Your next cycle has started.';
  if (!(Number(state.claimable) > 0)) return 'There is no new unrequested allowance to claim for this period.';
  return '';
}
export function allowanceClaimStatus(claim) {
  if (claim.released) return 'Released for correction';
  if (Number(claim.paid) >= Number(claim.amount)) return 'Paid';
  if (claim.status === 'Rejected') return 'Rejected · awaiting Accounts review';
  if (claim.status === 'Paid') return 'Part paid · remainder awaiting review';
  if (Number(claim.paid) > 0) return 'Part paid';
  return claim.status === 'Pending' ? 'Awaiting approval' : claim.status;
}
export function allowanceLedgerRows(rows) {
  let balance = 0;
  return [...rows].sort((a,b)=>a.date.localeCompare(b.date)||a.ref.localeCompare(b.ref)).map(row=>{
    balance = Math.round((balance+Number(row.opening||0)+Number(row.earned||0)-Number(row.paid||0))*100)/100;
    return {...row,balance};
  });
}
// Explicit links only: never guess that two equal transfers are the same one.
export function operatorClaimPayments(ctx,employeeId) {
  const requests=new Map((ctx.fundRequests||[]).filter(r=>r.operatorAllowanceClaimId
    && (r.concernedStaff||[]).length===1 && r.concernedStaff[0]===employeeId).map(r=>[r.id,r]));
  return (ctx.fundRequestPayments||[]).filter(p=>requests.has(p.requestId)).map(p=>({
    id:p.id,date:p.date,amount:Number(p.amount)||0,requestId:p.requestId,reference:p.reference||''}));
}
export function isClaimLinkedExpense(ctx,expense) {
  return !!expense.fundRequestId && (ctx.fundRequests||[]).some(r=>r.id===expense.fundRequestId&&r.operatorAllowanceClaimId);
}
