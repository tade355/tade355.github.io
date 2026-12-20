import { selectedDozerCosts } from './profitCostSelection.js';
import { creditedOperationQuantity } from './constants.js';
// Per-report economics for each Daily Operations row — the same cost rules the
// Daily Operations Dashboard uses (dashboardBasis.js), worked out row by row so
// reports can group them by dozer, operator, supervisor or day.
//
// Pure: everything comes in through `ctx` (see reportContext.js).
import { onDashboardBasis, createDozerCostLookup, dieselLogisticsCost } from './dashboardBasis.js';

import { expectedHaForOperation, EXPECTED_HA_PER_8HRS } from './rules.js';
export { EXPECTED_HA_PER_8HRS };

export function toMinutes(hhmm) {
  if (!hhmm) return null;
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

export function expectedHa(hours) {
  return (hours / 8) * EXPECTED_HA_PER_8HRS;
}

// Rows must be in date order; diesel logistics (₦50 per litre distributed to
// Company/Rented dozers) is charged once per dozer per day, on its first row.
export function economicsByOp(ctx, project, ops) {
  const inventoryByName = new Map(ctx.inventory.map(i => [i.name, i]));
  const ownershipByName = new Map(ctx.inventory.map((i) => [i.name, i.ownership]));
  const dist = ctx.distributions.filter((d) => d.project === project);
  const assigned = new Set();
  const rentalLookup=createDozerCostLookup(ctx.operations||ops,ownershipByName,ctx.hourlyRateAsOf,(name,date)=>ctx.dozerRatesAsOf?.(name,date)?.rentalRatePerDay||0);
  const statsByDate = new Map();
  return ops.map((o) => {
    const ownership = ownershipByName.get(o.equipment) || 'Company';
    const rate = ctx.projectRateAsOf(project, o.operationType, o.date).rate || 0;
    const revenue = o.operationType === 'Trekking' ? 0 : (creditedOperationQuantity(o) || 0) * rate;
    const dozer = rentalLookup(o).cost;
    const diesel = (o.fuelUsed || 0) * ctx.dieselRateAsOf(o.date, o.siteName || project);
    let logistics = 0;
    const key = `${o.date}|${o.equipment}`;
    if (onDashboardBasis(o.date) && ownership !== 'Partnership' && !assigned.has(key)) {
      if(!statsByDate.has(o.date)) statsByDate.set(o.date,ctx.statsFor?.(o.date,o.date)||{});
      const dailyStats=statsByDate.get(o.date);
      const litres = dist.filter((d) => d.date === o.date && d.equipment === o.equipment).reduce((s, d) => s + (d.litres || 0), 0);
      logistics = dailyStats.actualDieselTransportRecorded || dailyStats.actualDieselTransport > 0 ? 0 : dieselLogisticsCost(litres, project, o.date);
      assigned.add(key);
    }
    const allowance = ctx.operatorAllowanceForRows([o]);
    const selected = selectedDozerCosts({dozer,diesel,logistics,allowance},ctx.costSelection);
    const cost = Object.values(selected).reduce((a,b)=>a+b,0);
    const exp = expectedHaForOperation(o, inventoryByName.get(o.equipment));
    return {
      op: o, ownership, revenue, ...selected, cost, net: revenue - cost,
      expected: exp,
      outputPct: exp > 0 ? ((creditedOperationQuantity(o) || 0) / exp) * 100 : null,
      breakEvenPct: exp * rate > 0 ? (cost / (exp * rate)) * 100 : null,
    };
  });
}
