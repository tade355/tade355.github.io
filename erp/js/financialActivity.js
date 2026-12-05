import { isIncurredLogisticsExpense } from './projectLogistics.js';
import { classifiedRequestCostRows } from './requestCostClassification.js';
// Recorded cash and unpaid commitments are separate reporting bases.
export function financialActivity(ctx, basis = 'cash') {
  const requests = ctx.fundRequests || [];
  const requestTotal = (r) => (r.items || []).reduce((s, i) => s + (Number(i.amount) || 0), 0);
  const requestRow = (r) => ({ id: r.id, date: basis === 'commitments' ? r.date : (r.paidAt || r.date),
    project: r.project || '', type: 'Expenditure', costHead: r.costHead || 'Uncategorized',
    description: r.description || `Fund request ${r.id}`, amount: basis === 'commitments' ? (Number(r.approvedAmount) || requestTotal(r)) : (Number(r.paidAmount) || requestTotal(r)),
    source: basis === 'commitments' ? 'Approved Commitment' : 'Paid Fund Request' });
  if (basis === 'commitments') return requests.filter((r) => ['Approved', 'Partially Approved'].includes(r.status)).flatMap(r=>classifiedRequestCostRows(r,requestRow(r)));
  const workflowRequests=ctx.fuelWorkflows||[];
  const invoices = new Map((ctx.invoices || []).map((i) => [i.id, i]));
  const rows = (ctx.invoicePayments || []).map((p) => {
    const invoice = invoices.get(p.invoiceId);
    return { id: p.id, date: p.date, project: invoice?.project || '', type: 'Income', costHead: 'Invoicing / Sales',
      description: `Payment for ${p.invoiceId}`, amount: p.amount || 0, source: 'Invoice Payment' };
  });
  // Incurred logistics records establish service-day profitability; payment
  // remains in the original fund request, so these are not new cash outflows.
  const claimRequests=new Map(requests.filter(r=>r.operatorAllowanceClaimId).map(r=>[r.id,r]));
  const cashExpenses = (ctx.expenses || []).filter(e => !isIncurredLogisticsExpense(e) && !claimRequests.has(e.fundRequestId));
  const linkedExpenseTotals = new Map();
  cashExpenses.forEach((expense) => {
    if (!expense.fundRequestId) return;
    linkedExpenseTotals.set(expense.fundRequestId,
      (linkedExpenseTotals.get(expense.fundRequestId) || 0) + (Number(expense.amount) || 0));
  });
  cashExpenses.forEach((e) => {
    const row={ id: e.id, date: e.date, project: e.project || '', type: 'Expenditure',
      costHead: e.category || 'Other', description: e.description, amount: Number(e.amount) || 0, source: 'Expense' };
    const linked=requests.find(r=>r.id===e.fundRequestId);
    // Explicit line classification also follows the existing linked payment.
    rows.push(...(linked&&(linked.items||[]).some(i=>/^\[Category:/i.test(i.description||''))?classifiedRequestCostRows(linked,row):[row]));
  });
  if (Array.isArray(ctx.fundRequestPayments)) {
    ctx.fundRequestPayments.filter(p=>claimRequests.has(p.requestId)).forEach(p=>rows.push({
      ...requestRow(claimRequests.get(p.requestId)),date:p.date,amount:Number(p.amount)||0,paymentId:p.id}));
  } else {
    // Older callers have the parent's confirmed paid total, not payment rows.
    claimRequests.forEach(r=>{if(Number(r.paidAmount)>0)rows.push({...requestRow(r),amount:Number(r.paidAmount)});});
  }
  requests.filter((r) => !r.operatorAllowanceClaimId && r.status === 'Paid').forEach((r) => {
    const paid = Number(r.paidAmount) || requestTotal(r);
    const remaining = Math.max(0, paid - (linkedExpenseTotals.get(r.id) || 0));
    if (remaining > 0.005) rows.push(...classifiedRequestCostRows(r,{ ...requestRow(r), amount: remaining }));
  });
  (ctx.financialEntries || []).forEach((f) => rows.push({ ...f, project: f.project || '', source: 'Manual', record: f }));
  workflowRequests.filter(r=>r.kind==='Fuel').forEach(r=>(r.events||[]).filter(e=>e.type==='payment').forEach(e=>{
    rows.push({id:'FUEL-WF:'+r.id+':'+e.token,date:e.date,project:r.project,type:'Expenditure',costHead:'Fuel',description:'Station payment '+r.id,amount:Number(e.amount),source:'Fuel Station Payment'});
  }));
  return rows;
}


/** Cash expense register, sharing reconciliation rules with financial reports. */
export function expenseLedgerRows(ctx) {
  const expenses = new Map((ctx.expenses || []).map(row => [row.id, row]));
  const requests = new Map((ctx.fundRequests || []).map(row => [row.id, row]));
  return financialActivity(ctx)
    .filter(row => row.type === 'Expenditure' && ['Expense', 'Paid Fund Request'].includes(row.source))
    .map(row => {
      if (row.source === 'Expense') return { ...expenses.get(row.id),category:row.costHead,description:row.description,amount:row.amount, source: 'Expense', sourceId: row.id };
      const request = requests.get(row.id);
      const payees = [...new Set((request.items || []).map(item => item.accountName).filter(Boolean))];
      return {
        id: row.id, sourceId: row.id, source: 'Paid Fund Request', date: row.date,
        category: row.costHead, description: row.description, amount: row.amount,
        payee: payees.join(' / '), paidBy: request.paidBy || '',
        project: row.project, equipment: request.equipment || '',
        paymentReference: request.paymentReference || '', fundRequestId: row.id,
      };
    })
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) ||
      String(b.id).localeCompare(String(a.id), undefined, { numeric: true }));
}
