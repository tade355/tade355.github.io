import { applyProfitCostSelection, profitCostIncluded } from './profitCostSelection.js';
import { creditedOperationQuantity,isCorrectionOperationType } from './constants.js';
import { buildProfitClarifications } from './profitReportClarifications.js';
import { isTankLoss, maintenanceFuelDetails } from './fuelLedger.js';
// Data for the Operations Profitability Report: the same kind of report as the
// supervisor / dozer profitability review (profit, output, start times,
// operators, supervisors, flagged days), for any date range and any set of
// sections the user picks.
//
// Pure: everything is passed in through `ctx` (see reportContext.js).
import { EXPECTED_OUTPUT_NOTE } from './rules.js';
import { economicsByOp, toMinutes, EXPECTED_HA_PER_8HRS } from './opEconomics.js';

export const IDEAL_START_MINUTES = 7 * 60;
export const LATE_MINUTES = 60;

export const REPORT_SECTIONS = [
  { key: 'summary', label: 'Summary (revenue, costs, profit)', default: true },
  { key: 'daily', label: 'Day by day', default: true },
  { key: 'logistics', label: 'Logistics register (actuals, estimates and overlaps)', default: true },
  { key: 'trend', label: 'Output and start-time trend (charts)', default: true },
  { key: 'dozers', label: 'By dozer', default: true },
  { key: 'operators', label: 'By operator', default: true },
  { key: 'supervisors', label: 'Supervisor comparison', default: true },
  { key: 'flagged', label: 'Flagged days (below break-even, corrections, deals, late starts)', default: true },
  { key: 'diesel', label: 'Diesel summary', default: false },
  { key: 'requests', label: 'Requests and expenses', default: false },
];

const sum = (arr, fn) => arr.reduce((s, x) => s + (fn(x) || 0), 0);
const pct = (a, e) => (e > 0 ? (a / e) * 100 : null);
const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

function aggregate(rows) {
  const hours = sum(rows, (r) => r.op.hoursWorked);
  const ha = sum(rows, (r) => creditedOperationQuantity(r.op));
  const expected = sum(rows, r => r.expected);
  const revenue = sum(rows, (r) => r.revenue);
  const cost = sum(rows, (r) => r.cost);
  const starts = rows.map((r) => toMinutes(r.op.timeResumed)).filter((v) => v !== null);
  return {
    days: new Set(rows.map((r) => r.op.date)).size,
    hours, ha, expected,
    outputPct: pct(ha, expected),
    revenue, cost, net: revenue - cost,
    margin: revenue > 0 ? ((revenue - cost) / revenue) * 100 : null,
    avgStart: avg(starts),
    lateDays: rows.filter((r) => { const s = toMinutes(r.op.timeResumed); return s !== null && s - IDEAL_START_MINUTES >= LATE_MINUTES; }).length,
  };
}

export function buildProfitReport(ctx, { project, from, to, sections }) {
  const statsCache = new Map();
  const originalStats = ctx.statsFor;
  ctx = {...ctx,statsFor:(start,end)=>{
    const key=start+'|'+end;
    if(!statsCache.has(key)) statsCache.set(key,applyProfitCostSelection(originalStats(start,end),ctx.costSelection));
    return statsCache.get(key);
  }};
  const want = new Set(sections && sections.length ? sections : REPORT_SECTIONS.filter((s) => s.default).map((s) => s.key));
  const empName = (id) => ctx.employees.find((e) => e.id === id)?.name || id || '—';
  const ops = ctx.operations
    .filter((o) => o.siteName === project && o.date >= from && o.date <= to)
    .sort((a, b) => (a.date === b.date ? (a.equipment < b.equipment ? -1 : 1) : (a.date < b.date ? -1 : 1)));
  const rows = economicsByOp(ctx, project, ops);
  const days = [...new Set(ops.map((o) => o.date))];
  const totals = ctx.statsFor(from, to);
  const workingDays = days.length;
  for(const row of totals.vehicleMaintenanceRows||[])if(!days.includes(row.date))days.push(row.date);
  // Include cost-only and invoice-only dates, not only days with dozer reports.
  const addDate=value=>{if(value&&value>=from&&value<=to&&!days.includes(value))days.push(value);};
  for(const record of [...(ctx.expenses||[]),...(ctx.invoices||[]),...(ctx.fundRequests||[]),...(ctx.fuelCreditCollections||[])]){
    if(record.project!==project)continue;
    addDate(record.date);
    for(const item of record.items||[])addDate(item.costBasis?.incurredDate);
  }
  days.sort();

  const report = { project, from, to, sections: [...want], days, totals, workingDays, ops: ops.length };
  report.overall = aggregate(rows);
  report.logistics = {...(totals.logisticsRegister || {rows:[],issues:[],actualTotal:0,estimateTotal:0,reviewCount:0})};
  report.logistics.rows=report.logistics.rows.map(row=>({...row,includedInAnalysis:!!row.counted&&profitCostIncluded(ctx.costSelection,row.component==='Diesel transport'?'dieselTransport':'otherLogistics')}));

  // ------------------------------------------------------------ day by day
  report.daily = [...new Set([...days, ...report.logistics.rows.filter(r=>r.counted).map(r=>r.date)])].sort().map((date) => {
    const dayRows = rows.filter((r) => r.op.date === date);
    const a = aggregate(dayRows);
    const s = ctx.statsFor(date, date);
    return {
      date, dozers: new Set(dayRows.map((r) => r.op.equipment)).size, hours: a.hours, ha: a.ha, outputPct: a.outputPct,
      revenue: s.provisionalRevenue, cost: s.totalCost, opsProfit: s.opsProfit, mcRecovered: s.mcRecovered,
      verifiedProfit:s.verifiedProfit, maintenance: s.maintenanceIncurred, totalProfit: s.totalProfit, avgStart: a.avgStart,
    };
  }).filter(row=>row.dozers||row.cost||row.revenue||row.verifiedProfit||row.maintenance||row.mcRecovered);

  // ---------------------------------------------------------------- trends
  report.trend = {
    days: report.daily.map(d=>d.date),
    outputPct: report.daily.map((d) => d.outputPct),
    avgStart: report.daily.map((d) => d.avgStart),
  };

  // -------------------------------------------------- by dozer / operator
  const group = (keyFn, labelFn, extra) => {
    const keys = [...new Set(rows.map(keyFn).filter(Boolean))];
    return keys.map((key) => {
      const r = rows.filter((x) => keyFn(x) === key);
      const a = aggregate(r);
      return { key, label: labelFn(key, r), ...a, ...(extra ? extra(key, r) : {}) };
    }).sort((a, b) => (b.outputPct ?? -1) - (a.outputPct ?? -1));
  };
  report.byDozer = group((r) => r.op.equipment, (k, r) => {
    const names = [...new Set(r.map((x) => empName(x.op.operatorId)).filter((n) => n !== '—'))];
    return names.length ? `${k} · ${names.join(', ')}` : k;
  }, (k, r) => ({
    breakEvenPct: pct(sum(r, (x) => x.cost), sum(r, (x) => x.expected) * (ctx.projectRateAsOf(project, 'Phase 1', to).rate || 0)),
    ownership: r[0].ownership,
  }));
  report.byOperator = group((r) => r.op.operatorId, (k) => empName(k), (k, r) => ({ dozers: [...new Set(r.map((x) => x.op.equipment))].join(', ') }));
  report.bySupervisor = group((r) => r.op.supervisorId, (k) => empName(k));
  // Which supervisor was on duty each day (for the comparison table).
  report.supervisorDays = days.map((date) => ({ date, supervisors: [...new Set(rows.filter((r) => r.op.date === date).map((r) => empName(r.op.supervisorId)))] }));

  // ---------------------------------------------------------- flagged days
  const flagged = [];
  rows.forEach((r) => {
    const o = r.op;
    const start = toMinutes(o.timeResumed);
    if ((o.hoursWorked || 0) > 0 && !(creditedOperationQuantity(o) > 0)) flagged.push({ date: o.date, equipment: o.equipment, reason:isCorrectionOperationType(o.operationType)?'Correction work: hours and costs included; no new hectares or revenue':'Hours worked, no new hectares', net: r.net });
    if (o.workType === 'Business') flagged.push({ date: o.date, equipment: o.equipment, reason: `Deal day${o.businessAmount ? ` (₦${Number(o.businessAmount).toLocaleString()})` : ''}`, net: r.net });
    if (r.outputPct !== null && r.breakEvenPct !== null && r.outputPct < r.breakEvenPct && creditedOperationQuantity(o) > 0) flagged.push({ date: o.date, equipment: o.equipment, reason: `Below break-even (${r.outputPct.toFixed(1)}% vs ${r.breakEvenPct.toFixed(1)}%)`, net: r.net });
    if (start !== null && start - IDEAL_START_MINUTES >= LATE_MINUTES) flagged.push({ date: o.date, equipment: o.equipment, reason: `Late start (${Math.floor((start - IDEAL_START_MINUTES) / 60)}h ${String((start - IDEAL_START_MINUTES) % 60).padStart(2, '0')}m after 7:00 AM)`, net: r.net });
  });
  report.flagged = flagged.sort((a, b) => (a.date === b.date ? (a.equipment < b.equipment ? -1 : 1) : (a.date < b.date ? -1 : 1)));

  // ----------------------------------------------------------------- diesel
  const dist = ctx.distributions.filter((d) => d.project === project && d.date >= from && d.date <= to);
  const colls = ctx.fuelCreditCollections.filter((c) => c.project === project && c.date >= from && c.date <= to && c.fuelType === 'Diesel');
  const isSold = (c) => /sold to/i.test(c.notes || '');
  const supplies = dist.filter(d => (d.purpose || 'Dozer') === 'Dozer' && !!d.equipment);
  const maintenance = dist.filter(d => maintenanceFuelDetails(d));
  const recordedLosses = dist.filter(d => isTankLoss(d));
  // Earlier verified corrections were recorded on the operation, before the
  // Tank Loss form existed. Expose only explicitly marked one-time deductions.
  // These are reporting rows only: never write or apply the deduction again.
  const legacyLosses = ops.filter(row =>
    /\[TANK-LOSS-[^\]]+\]/.test(String(row.notes || '')) &&
    /deducted once/i.test(String(row.notes || '')) &&
    row.openingDiesel != null && row.closingDiesel != null)
    .map(row => ({ id: row.id, date: row.date, project: row.siteName, equipment: row.equipment,
      purpose: 'Tank Drill', litres: Math.round((Number(row.openingDiesel) - Number(row.fuelUsed || 0) - Number(row.closingDiesel)) * 100) / 100,
      notes: '[TANK LOSS] Previously deducted in report ' + row.id + ': ' + row.notes }))
    .filter(row => row.litres > 0 && !recordedLosses.some(saved =>
      saved.equipment === row.equipment && saved.date === row.date));
  const losses = [...recordedLosses, ...legacyLosses];
  const drilling = dist.filter(d => d.purpose === 'Tank Drill' && !isTankLoss(d) && !maintenanceFuelDetails(d));
  const transfers = dist.filter(d => d.purpose === 'Tank Transfer');
  const dieselDozers = [...new Set([...transfers.map(d => d.recipient), ...dist.map((d) => d.equipment), ...ops.map((o) => o.equipment)].filter(Boolean))].sort();
  report.diesel = {
    collected: sum(colls.filter((c) => !isSold(c)), (c) => c.litres),
    sold: sum(colls.filter(isSold), (c) => c.litres),
    distributed: sum(supplies, d => d.litres),
    drilled: sum(drilling, d => d.litres),
    tankLoss: sum(losses, d => d.litres),
    maintenanceFuel: sum(maintenance, d => d.litres),
    otherUse: sum(dist.filter(d => !['Dozer', 'Tank Drill', 'Tank Transfer'].includes(d.purpose || 'Dozer')), d => d.litres),
    used: sum(ops, (o) => o.fuelUsed),
    usedCost: sum(ops, (o) => (o.fuelUsed || 0) * ctx.dieselRateAsOf(o.date, o.siteName || project)),
    daily: [...new Set([...colls.map(row => row.date), ...dist.map(row => row.date), ...legacyLosses.map(row => row.date)])].sort().map(date => {
      const dailyCollections = colls.filter(row => row.date === date && !isSold(row));
      const dailyDistributions = [...dist, ...legacyLosses].filter(row => row.date === date &&
        !(Number(row.litres) === 0 && /^\[Superseded:/i.test(String(row.notes || ''))));
      return {
        date,
        collected: sum(dailyCollections, row => row.litres),
        distributed: sum(supplies.filter(row => row.date === date), row => row.litres),
        collections: dailyCollections.map(row => ({ id: row.id, station: row.station || row.supplier || 'Not recorded',
          litres: Number(row.litres || 0), rate: row.unitPrice == null ? null : Number(row.unitPrice),
          amount: row.unitPrice == null ? null : Number(row.litres || 0) * Number(row.unitPrice),
          reference: row.reference || row.notes || '' })),
        movements: dailyDistributions.map(row => {
          const maintenance = maintenanceFuelDetails(row);
          const type = maintenance ? 'Maintenance — ' + maintenance.kind : isTankLoss(row) ? 'Tank loss'
            : row.purpose === 'Tank Drill' ? 'Drilled to site stock'
            : row.purpose === 'Tank Transfer' ? 'Tank transfer'
            : (row.purpose || 'Dozer') === 'Dozer' ? 'Dozer supply' : row.purpose;
          const price = maintenance?.unitPrice || ctx.dieselRateAsOf(date, project);
          return { id: row.id, type, equipment: row.equipment || '—', recipient: row.recipient || '',
            litres: Number(row.litres || 0), rate: price > 0 ? price : null,
            amount: price > 0 ? Number(row.litres || 0) * price : null,
            notes: maintenance ? maintenance.reason : row.notes || '' };
        }),
      };
    }),
    perDozer: dieselDozers.map((e) => {
      const dd = sum(supplies.filter(d => d.equipment === e), d => d.litres);
      const tankOut = sum([...drilling, ...transfers].filter(d => d.equipment === e), d => d.litres);
      const transferIn = sum(transfers.filter(d => d.recipient === e), d => d.litres);
      const tankLoss = sum(losses.filter(d => d.equipment === e), d => d.litres);
      const maintenanceFuel = sum(maintenance.filter(d => d.equipment === e), d => d.litres);
      const uu = sum(ops.filter((o) => o.equipment === e), (o) => o.fuelUsed);
      const ha = sum(ops.filter((o) => o.equipment === e), (o) => creditedOperationQuantity(o));
      return { equipment: e, distributed: dd, tankOut, transferIn, tankLoss, maintenanceFuel, used: uu, litresPerHa: ha > 0 ? uu / ha : null };
    }),
  };

  // --------------------------------------------------------------- requests
  const reqs = ctx.fundRequests.filter((r) => r.project === project && r.date >= from && r.date <= to);
  const total = (r) => sum(r.items || [], (it) => it.amount);
  const byCat = {};
  reqs.forEach((r) => { const k = r.costHead || 'Other'; byCat[k] = byCat[k] || { category: k, requested: 0, paid: 0, pending: 0, approved: 0 }; byCat[k].requested += total(r); if (r.status === 'Paid') byCat[k].paid += total(r); if (r.status === 'Pending') byCat[k].pending += total(r); if (r.status === 'Approved') byCat[k].approved += total(r); });
  report.requests = {
    requested: sum(reqs, total), paid: sum(reqs.filter((r) => r.status === 'Paid'), total),
    pending: sum(reqs.filter((r) => r.status === 'Pending'), total), approved: sum(reqs.filter((r) => r.status === 'Approved'), total),
    byCategory: Object.values(byCat).sort((a, b) => b.requested - a.requested),
  };
  report.expectedHaPer8 = EXPECTED_HA_PER_8HRS;
  report.expectedOutputNote = EXPECTED_OUTPUT_NOTE;
  report.clarifications = buildProfitClarifications(report);
  return report;
}
