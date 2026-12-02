// Additional incurred operating costs; payments are not new cost sources.
import { DASHBOARD_BASIS_FROM } from './rules.js';
import { requestLineCategory } from './requestCostClassification.js';
const amountOf = row => row.items ? row.items.reduce((sum, item) => sum + (Number(item.amount) || 0), 0) : Number(row.amount) || 0;
const textOf = row => [row.description, ...(row.items || []).map(item => item.description)].join(' ');
const normal = text => String(text || '').trim().toLowerCase().replace(/\s+/g, ' ');
export function isVehicleLogisticsCost(row) {
  if ((row.costHead || row.category) !== 'Logistics') return false;
  const text = textOf(row);
  return /bike|motorcycle|tacoma/i.test(text)
    && /repair|maintenance|maintain|mentain|servic|tyre|tire|tube|nozzle|pump|oil|workmanship|sprocket|chain/i.test(text);
}
export function additionalOperatingCosts(ctx, project, from, to, today) {
  const result = { manualOperations: 0, provisional: 0, rows: [], issues: [] };
  const inRange = date => date && date >= DASHBOARD_BASIS_FROM && (!from || date >= from) && (!to || date <= to) && (!today || date <= today);
  const requests = (ctx.fundRequests || []).filter(row => row.project === project && row.status !== 'Rejected'
    && inRange(row.date)).map(row => Array.isArray(row.items)
      ? {...row, items: row.items.filter(item => requestLineCategory(row,item) === 'Manual Operations')}
      : row.costHead === 'Manual Operations' ? row : {...row,items:[]})
    .filter(row => !Array.isArray(row.items) || row.items.length);
  const rank = row => row.status === 'Paid' ? 3 : ['Approved', 'Partially Approved'].includes(row.status) ? 2 : 1;
  requests.sort((a,b) => rank(b)-rank(a) || String(a.id).localeCompare(String(b.id)));
  const seen = new Map(), countedRequests = new Set();
  for (const row of requests) {
    const amount = amountOf(row);
    if (!(amount > 0)) continue;
    const details = (row.items || []).map(item => [normal(item.description), Number(item.quantity)||0, Number(item.rate)||0, Number(item.amount)||0].join('|')).sort().join(';');
    const key = [row.date, row.costHead, normal(row.description), amount, details].join('|');
    if (seen.has(key)) {
      result.issues.push({ source: row.id, duplicateOf: seen.get(key), note: 'Matching same-day cost; review before paying again.' });
      countedRequests.add(row.id);
      continue;
    }
    seen.set(key, row.id); countedRequests.add(row.id);
    const component = 'manualOperations';
    result[component] += amount;
    const provisional = !['Approved', 'Partially Approved', 'Paid'].includes(row.status);
    if (provisional) result.provisional += amount;
    result.rows.push({ source: row.id, date: row.date, component, amount, provisional });
  }
  for (const row of ctx.expenses || []) {
    if (row.project !== project || !inRange(row.date) || String(row.id || '').startsWith('FUEL-WF:')) continue;
    if (row.category !== 'Manual Operations') continue;
    const linked = row.fundRequestId || row.requestId;
    if (linked && countedRequests.has(linked)) continue;
    const amount = amountOf(row);
    if (!(amount > 0)) continue;
    const component = 'manualOperations';
    result[component] += amount;
    result.rows.push({ source: row.id, date: row.date, component, amount, provisional: false });
  }
  return result;
}
