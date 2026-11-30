// Mobilisation is a project cost, not a single day's operating logistics.
export function isLowbedCost(row) {
  const text = [row?.description, row?.notes, row?.purpose, ...(row?.items || []).map(item => item.description)].filter(Boolean).join(' ');
  return /low[ -]?bed|mobilis(?:ation|ation|e|ed|ing)|demobilis(?:ation|ation|e|ed|ing)/i.test(text);
}

// Project logistics requested for a specific day are incurred costs even while
// the approval and payment workflow is still open. The request date is the
// service date until the form records a separate incurred date.
export function ordinaryProjectLogistics(requests, from, to, linkedWorkflowRequestIds = new Set(), overriddenDates = new Set()) {
  const out = { total: 0, operator: 0, diesel: 0, provisional: 0, datesWithDiesel: new Set() };
  for (const request of requests || []) {
    if (request.costHead !== 'Logistics' || !request.date || request.date < from || request.date > to) continue;
    if (linkedWorkflowRequestIds.has(request.id) || overriddenDates.has(request.date) || isLowbedCost(request)) continue;
    const description = `${request.description || ''} ${(request.items || []).map(item => item.description || '').join(' ')}`;
    if (!/transport|waybill|delivery|t-far|t\s*far|fare/i.test(description)) continue;
    // A pending request can be for planned work. Count it as a provisional
    // incurred cost only when the submitter explicitly marks the work done.
    if (!['Approved', 'Partially Approved', 'Paid'].includes(request.status) && !/\bincurred\b/i.test(description)) continue;
    // Rolling balance requests are itemised by service day elsewhere. Their
    // headline total includes old debt and must never be treated as a new cost.
    if ((request.items || []).some(item => /carried balance|outstanding carried/i.test(item.description || ''))
      && /(?:operator|bike).*(?:diesel|transport)|diesel.*transport/i.test(request.description || '')) continue;
    const amount = (request.items || []).reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
    if (!amount) continue;
    const diesel = /diesel|ago/i.test(description) && /transport|delivery|waybill/i.test(description);
    const operator = /operator|staff|worker|personnel|mechanic/i.test(description) && /transport|t-far|t\s*far|fare/i.test(description);
    if (!diesel && !operator) continue;
    out.total += amount;
    if (diesel) { out.diesel += amount; out.datesWithDiesel.add(request.date); }
    else if (operator) out.operator += amount;
    if (request.status === 'Pending') out.provisional += amount;
  }
  return out;
}


export function isStaffOrDieselTransport(row) {
  if (isLowbedCost(row)) return false;
  const text = [row.description, row.notes, ...(row.items || []).map(item => item.description)].filter(Boolean).join(' ');
  return /transport|delivery|waybill|t-far|t\s*far|fare/i.test(text)
    && /diesel|\bago\b|operator|staff|worker|personnel|mechanic/i.test(text);
}

// Explicit daily logistics expenses are the verified total for their service day.
// Keep them separate from payment requests that may settle several older days.
export function isIncurredLogisticsExpense(expense) {
  return expense?.category === 'Logistics'
    && /^Daily logistics\s*[—–-]\s*(Staff transport|Diesel transport|Bike fuel)\b/i.test(expense.description || '');
}

export function incurredLogisticsCosts(expenses, from, to) {
  const out = { operator: 0, diesel: 0, bikeFuel: 0, total: 0, dates: new Set(), rows: [] };
  for (const expense of expenses || []) {
    if (expense.category !== 'Logistics' || !expense.date || expense.date < from || expense.date > to) continue;
    const component = String(expense.description || '').match(/^Daily logistics\s*[—–-]\s*(Staff transport|Diesel transport|Bike fuel)\b/i)?.[1]?.toLowerCase();
    if (!component || isLowbedCost(expense)) continue;
    const amount = Number(expense.amount);
    if (!Number.isFinite(amount) || amount < 0) continue;
    out.dates.add(expense.date);
    out.rows.push(expense);
    out.total += amount;
    if (component === 'diesel transport') out.diesel += amount;
    else if (component === 'bike fuel') out.bikeFuel += amount;
    else out.operator += amount;
  }
  return out;
}
