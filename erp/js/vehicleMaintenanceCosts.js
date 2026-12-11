import { requestLineCategory } from './requestCostClassification.js';

export const VEHICLE_MAINTENANCE_CATEGORY = 'Vehicle Maintenance';
const amount = value => Math.max(0, Number(value) || 0);
const approved = request => ['Approved','Partially Approved','Paid'].includes(request.status);

// Profitability recognises the approved repair, not the later cash movement.
// Consult all original requests when excluding linked payment expenses, even
// when the original cost falls outside the selected date window or project.
export function vehicleMaintenanceCosts(ctx, project, from, to, today) {
  const requests = new Map((ctx.fundRequests || []).map(row => [row.id,row]));
  const inRange = date => date && (!from || date >= from) && (!to || date <= to) && (!today || date <= today);
  const rows = [];
  for (const request of requests.values()) {
    if (request.project !== project || !approved(request) || !inRange(request.date) || request.operatorAllowanceClaimId) continue;
    const items = request.items || [];
    const requested = items.reduce((sum,item)=>sum+amount(item.amount),0);
    const vehicle = items.filter(item=>requestLineCategory(request,item)===VEHICLE_MAINTENANCE_CATEGORY)
      .reduce((sum,item)=>sum+amount(item.amount),0);
    if (!requested || !vehicle) continue;
    const authorized = request.approvedAmount == null ? requested : Math.min(requested,amount(request.approvedAmount));
    const cost = authorized * vehicle / requested;
    if (cost > 0) rows.push({source:request.id,date:request.date,description:request.description || 'Vehicle maintenance',amount:cost,kind:'Approved request'});
  }
  const seen = new Set();
  for (const expense of ctx.expenses || []) {
    if (seen.has(expense.id)) continue;
    seen.add(expense.id);
    if (expense.project !== project || expense.category !== VEHICLE_MAINTENANCE_CATEGORY || !inRange(expense.date)
      || String(expense.id || '').startsWith('FUEL-WF:')) continue;
    if (requests.has(expense.fundRequestId || expense.requestId)) continue;
    const cost = amount(expense.amount);
    if (cost > 0) rows.push({source:expense.id,date:expense.date,description:expense.description || 'Vehicle maintenance',amount:cost,kind:'Direct expense'});
  }
  return {total:rows.reduce((sum,row)=>sum+row.amount,0),rows};
}
