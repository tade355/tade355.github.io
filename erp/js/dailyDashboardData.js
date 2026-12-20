import { creditedOperationQuantity } from './constants.js';
import { isHaOperationType,isCorrectionOperationType } from './constants.js';
import { buildFuelingRoster } from './fuelingRoster.js';
import { dieselEquipmentName, lastDieselReading, transferAfterDieselReading, compareDieselReports } from './dieselReportChain.js';
import { machineProjectAsOf, machineStateAsOf, selectableProjects } from './selectionOptions.js';
// Data behind the Daily Operations Dashboard view (views/dailyDashboard.js):
// the same six sections as the HTML Daily Operations Dashboards — Operations,
// Diesel, Fleet, Requests & Expenses, Profitability, Staff Performance — plus
// the Actions/Flags list, all derived live from ERP records.
//
// Pure (no store / DOM imports): everything is passed in through `ctx`, so the
// figures can be unit-tested and reconciled against the published dashboards.
import { DASHBOARD_BASIS_FROM, onDashboardBasis, createDozerCostLookup, dieselLogisticsCost } from './dashboardBasis.js';
import { isSunday, addDays, requestSubmissionDate, rexFortnightStart } from './dateUtils.js';
import { buildAttention } from './attention.js';
import { fuelEfficiency, NORM_LITRES_PER_HA } from './fuelEfficiency.js';
import { mergeDieselReceipts } from './dieselSupply.js';
import { siteFuelIssues, siteFuelRecoveries, tankTransferDelta, isTankLoss, maintenanceFuelDetails } from './fuelLedger.js';
import { siteOnGroundAsOf } from './dieselReconciliation.js';

import { expectedHaForOperation, EXPECTED_OUTPUT_NOTE, EXPECTED_HA_PER_8HRS, IDEAL_START, DIESEL_FILL_LITRES, LATE_FLAG_MINUTES, STAFF_RANK_WINDOW_DAYS, STAFF_RANK_MIN_HOURS } from './rules.js';

export { EXPECTED_HA_PER_8HRS, IDEAL_START, DIESEL_FILL_LITRES, LATE_FLAG_MINUTES };

const toMinutes = (hhmm) => {
  if (!hhmm) return null;
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};
export const minutesToClock = (mins) => {
  if (mins === null || mins === undefined) return '—';
  const h = Math.floor(mins / 60);
  const m = Math.round(mins % 60);
  const hh = ((h + 11) % 12) + 1;
  return `${hh}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
};
export const lateLabel = (mins) => {
  if (mins === null || mins === undefined) return '—';
  const late = mins - toMinutes(IDEAL_START);
  if (late <= 0) return 'On time';
  return `${Math.floor(late / 60)}h ${String(late % 60).padStart(2, '0')}m`;
};
const sum = (arr, fn) => arr.reduce((s, x) => s + (fn(x) || 0), 0);

const pct = (actual, expected) => (expected > 0 ? (actual / expected) * 100 : null);
export const KNOWN_PROJECT_REDEPLOYMENTS = {
  'EMG-004': { project: 'Blue Sky Project - Ajue-Ore', since: '2026-11-20' },
  'EMG-007': { project: 'Blue Sky Project - Ajue-Ore', since: '2026-11-12' },
  'EMG-008': { project: 'Blue Sky Project - Ajue-Ore', since: '2026-11-12' },
};

function datesBetween(ops) {
  return [...new Set(ops.map((o) => o.date))].sort();
}

export function buildDailyDashboard(ctx) {
  const { project, date } = ctx;
  const allProjects = project === 'all';
  const belongsToProject = (value) => allProjects || value === project;
  const recordProject = (record) => record?.project || record?.siteName || null;
  // Use the date selected on the dashboard for cumulative operations,
  // profitability, requests and staff performance. REX tank balances still
  // retain their full carry-over chain from the dashboard basis date.
  const selectedSince = ctx.since || DASHBOARD_BASIS_FROM;
  const since = selectedSince <= date ? selectedSince : date;
  const dieselSince = rexFortnightStart(project, date) ? DASHBOARD_BASIS_FROM : since;
  const inv = ctx.inventory.filter((i) => i.category === 'Heavy Equipment' && (!i.demobilizedAt || i.demobilizedAt > date));
  const invByName = new Map(ctx.inventory.map((i) => [i.name, i]));
  const expectedFor = row => expectedHaForOperation(row, invByName.get(row.equipment));
  const expectedForRows = rows => sum(rows, expectedFor);
  const rentalLookup=createDozerCostLookup(ctx.operations,name=>invByName.get(name)?.ownership||'Company',ctx.hourlyRateAsOf,(name,date)=>ctx.dozerRatesAsOf?.(name,date)?.rentalRatePerDay||0);
  // BIG-001 is the former record name of the machine now listed as EMG-005.
  // Normalize report and distribution names before joining dashboard sections.
  const currentDozerName = (name) => invByName.has(dieselEquipmentName(name)) ? dieselEquipmentName(name) : name;
  // A dozer belongs to the project it was assigned to on the viewed date.
  // currentProjectSince marks a redeployment; older dates fall back to the
  // latest operation logged on or before that date.
  const equipmentProjectAsOf = (name) => machineProjectAsOf(invByName.get(name) || { name }, date,
    ctx.operations.map(o => ({ ...o, equipment: currentDozerName(o.equipment) })), ctx.machineStatusReports || [], ctx.today || '', KNOWN_PROJECT_REDEPLOYMENTS[name]);
  const fleetState = (item) => machineStateAsOf(item, date, ctx.machineStatusReports || [])?.status || 'Unreported';
  // The fueling planner may suggest a newly assigned machine before its first
  // status report, but the daily dashboard must not call that status reported.
  const equipmentBelongs = (name) => allProjects || equipmentProjectAsOf(name) === project;
  const empName = (id) => ctx.employees.find((e) => e.id === id)?.name || null;

  const allOps = ctx.operations.filter((o) => belongsToProject(o.siteName))
    .map((o) => currentDozerName(o.equipment) === o.equipment ? o : { ...o, equipment: currentDozerName(o.equipment) });
  const dayOps = allOps.filter((o) => o.date === date);
  const rangeOps = allOps.filter((o) => o.date >= since && o.date <= date);
  const workingDozers = [...new Set(dayOps.map((o) => o.equipment))];
  const rev = (o) => (o.operationType === 'Trekking' ? 0 : (creditedOperationQuantity(o) || 0) * (ctx.projectRateAsOf(o.siteName, o.operationType, o.date).rate || 0));

  // ---------------------------------------------------------------- operations
  // Today's reporting denominator is the currently assigned roster plus
  // any dozer that actually submitted a report today.
  const retiredByViewDate = item => ['archivedAt','withdrawnAt','disengagedAt','demobilizedAt']
    .some(field => item[field] && String(item[field]).slice(0,10) <= date);
  const reportingFleetNames = [...new Set([
    ...inv.filter((i) => equipmentBelongs(i.name) && !retiredByViewDate(i)).map((i) => i.name),
    ...dayOps.map((o) => o.equipment),
  ])];
  // Historical work belongs to the project recorded on that report. A later
  // transfer, demobilisation or archive must not remove it from cumulative Ha.
  const fleetNames = [...new Set([
    ...reportingFleetNames,
    ...rangeOps.map((o) => o.equipment),
  ])];
  const hectaresFor = (o) => isHaOperationType(o.operationType) ? Number(creditedOperationQuantity(o)) || 0 : 0;
  const operations = fleetNames.map((name) => {
    const rows = dayOps.filter((o) => o.equipment === name);
    const hours = sum(rows, (o) => o.hoursWorked);
    const ha = sum(rows, hectaresFor);
    const cumHa = sum(rangeOps.filter((o) => o.equipment === name), hectaresFor);
    const lastOp = rows[0] || [...rangeOps].reverse().find((o) => o.equipment === name);
    const op = empName(lastOp?.operatorId);
    return {
      equipment: name,
      assignmentNote: !equipmentBelongs(name) && equipmentProjectAsOf(name) ? 'Recorded work here; fleet assigned to '+equipmentProjectAsOf(name) : '',
      operator: op,
      reported: rows.length > 0,
      supervisor: empName(rows[0]?.supervisorId),
      block: rows.length ? [...new Set(rows.map((o) => o.blockNumber).filter(Boolean))].join(', ') || '—' : null,
      hours, ha,
      expected: expectedForRows(rows),
      pctExpected: pct(ha, expectedForRows(rows)),
      cumulativeHa: cumHa,
    };
  }).sort((a, b) => (b.reported - a.reported) || a.equipment.localeCompare(b.equipment));
  const todayHa = sum(dayOps, hectaresFor);
  const todayHours = sum(dayOps, (o) => o.hoursWorked);

  // -------------------------------------------------------------------- diesel
  const siteIssues = siteFuelIssues(ctx.distributions, ctx.operations)
    .filter((row) => belongsToProject(row.project));
  const dayDozerIssues = siteIssues.filter((row) => row.date === date && !!row.equipment);
  const distributionByDozer = new Map();
  for (const row of dayDozerIssues) {
    const name = currentDozerName(row.equipment);
    distributionByDozer.set(name, (distributionByDozer.get(name) || 0) + Number(row.litres || 0));
  }
  const dayOtherIssues = siteIssues.filter((row) => row.date === date && !row.equipment);
  const dist = ctx.distributions.filter((d) => belongsToProject(d.project) && !!d.equipment && (d.purpose || 'Dozer') === 'Dozer')
    .map((d) => currentDozerName(d.equipment) === d.equipment ? d : { ...d, equipment: currentDozerName(d.equipment) });
  const aldDay = (d) => d.date === date;
  const ago = (c) => c.fuelType === 'Diesel';
  // Diesel collected at the station and then sold on (e.g. to the CEO) is
  // recorded as its own collection row whose notes say "sold to"; it is not
  // site diesel, so it is shown separately and left out of the site figures.
  const soldNote = (c) => /sold to/i.test(c.notes || '');
  // Station collections entered before project allocation have no project field.
  // Midejab's current station ledger feeds the Kangidi site dashboard until a
  // manager allocates a collection to another project.
  const scopedCollections = ctx.fuelCreditCollections.filter((c) =>
    allProjects || recordProject(c) === project || (!recordProject(c) && project === 'REX Forestry Project - Kangidi'));
  const dayAgo = scopedCollections.filter((c) => c.date === date && ago(c));
  const collectedAgo = sum(dayAgo.filter((c) => !soldNote(c)), (c) => c.litres);
  const soldAgo = sum(dayAgo.filter(soldNote), (c) => c.litres);
  const collectedPms = sum(scopedCollections.filter((c) => c.date === date && c.fuelType === 'PMS'), (c) => c.litres);
  // A display breakdown of the same scoped collection rows used above.
  const stationMap = new Map();
  for (const c of scopedCollections.filter(c=>c.date===date && (c.fuelType==='PMS'||(ago(c)&&!soldNote(c))))) {
    const station=String(c.station||'Station not recorded').trim().replace(/\s+/g,' ')||'Station not recorded';
    const key=station.toLocaleLowerCase();
    if(!stationMap.has(key))stationMap.set(key,{station,ago:0,pms:0});
    stationMap.get(key)[c.fuelType==='PMS'?'pms':'ago']+=Number(c.litres)||0;
  }
  const stationSupplies=[...stationMap.values()].sort((a,b)=>Number(/midejab/i.test(b.station))-Number(/midejab/i.test(a.station))||a.station.localeCompare(b.station));
  const distributedToday = sum(dayDozerIssues, (row) => row.litres);
  const otherUseToday = sum(dayOtherIssues, (row) => row.litres);
  const usedToday = sum(dayOps, (o) => o.fuelUsed);
  const usedCost = sum(dayOps, o => (o.fuelUsed || 0) * ctx.dieselRateAsOf(o.date, o.siteName || project));
  const dieselRate = allProjects && usedToday > 0 ? usedCost / usedToday : ctx.dieselRateAsOf(date, project);
  // Use the same site-stock calculation as Resource Management. Each site's
  // last physical count anchors its balance, including on all-project views.
  const stockReceipts = mergeDieselReceipts({
    receipts: ctx.dieselReceipts || [],
    collections: ctx.fuelCreditCollections,
    operations: ctx.operations,
  }).filter((r) => (allProjects || r.project === project) && r.date <= date);
  const stockIssues = siteIssues.filter((row) => row.date <= date);
  const stockRecoveries = siteFuelRecoveries(ctx.distributions).filter((row) => row.date <= date);
  const activeSiteNames = ctx.projects?.length
    ? new Set(selectableProjects(ctx.projects).map((row) => row.name))
    : null;
  const siteNames = allProjects
    ? [...new Set([...stockReceipts, ...stockRecoveries, ...stockIssues, ...ctx.dieselStockCounts]
      .filter((r) => r.project && r.date <= date && (!activeSiteNames || activeSiteNames.has(r.project)))
      .map((r) => r.project))]
    : [project];
  const siteStocks = siteNames.map((site) => siteOnGroundAsOf({
    project: site, date, receipts: stockReceipts, distributions: ctx.distributions,
    operations: ctx.operations, counts: ctx.dieselStockCounts,
  }));
  const stock = allProjects
    ? { onGround: sum(siteStocks, (r) => r.onGround), countDate: null,
      countBase: sum(siteStocks, (r) => r.countBase),
      receivedSince: sum(siteStocks, (r) => r.receivedSince),
      issuedSince: sum(siteStocks, (r) => r.issuedSince) }
    : siteStocks[0];
  const onGround = stock.onGround;
  const latestCount = stock.countDate ? { date: stock.countDate, countedLitres: stock.countBase } : null;
  const rolledIn = stock.receivedSince;
  const rolledOut = stock.issuedSince;
  // The diesel chain starts on the "since" date with each dozer at zero, the
  // way the dashboards track it (opening = previous closing + diesel
  // distributed, used = standard litres, closing = opening − used). Diesel
  // issued for a repair rather than for the tank ("not tank fuel" /
  // "maintenance diesel" in the distribution notes) is left out of the chain.
  const tankDist = dist.filter((d) => d.date >= dieselSince && !/not tank fuel|maintenance diesel/i.test(d.notes || ''));
  // Tank history belongs to the dozer, even when it moves between projects.
  const chainOps = ctx.operations.filter((o) => o.date >= dieselSince)
    .map((o) => currentDozerName(o.equipment) === o.equipment ? o : { ...o, equipment: currentDozerName(o.equipment) });
  const visibleFleetNames = new Set(inv.map((item) => item.name));
  const chainNames = [...new Set([...tankDist.map((d) => d.equipment), ...chainOps.map((o) => o.equipment)])]
    .filter(equipmentBelongs)
    .filter((name) => {
      const asset = invByName.get(name);
      // Never resurrect a demobilized machine from a carried tank balance.
      if (asset?.demobilizedAt && asset.demobilizedAt <= date) return false;
      if (visibleFleetNames.has(name)) return true;
      // Retain dated historical activity for obsolete names, but do not
      // carry them indefinitely into later dashboards as idle machines.
      return chainOps.some((row) => row.equipment === name && row.date === date)
        || tankDist.some((row) => row.equipment === name && row.date === date);
    });
  const diesel = chainNames.map((name) => {
    // A submitted tank dip is the last known physical balance. Carry it
    // forward with later tank distributions and usage instead of restarting
    // every day from the unadjusted, zero-based ledger.
    // A dozer can move projects. Its last tank reading follows the machine,
    // including a reading submitted at the previous site.
    const lastReading = lastDieselReading(ctx.operations.filter((o) =>
      currentDozerName(o.equipment) === name && o.date < date));
    const afterReading = (row) => !lastReading || row.date > lastReading.date;
    const carriedTransfers = sum(ctx.distributions.filter((row) =>
      (row.purpose === 'Tank Transfer' || row.purpose === 'Tank Drill') &&
      row.date < date && transferAfterDieselReading(row, lastReading)), (row) =>
      (dieselEquipmentName(row.recipient) === name ? Number(row.litres || 0) : 0)
      - (dieselEquipmentName(row.equipment) === name ? Number(row.litres || 0) : 0));
    const closingBefore = (lastReading ? Number(lastReading.closingDiesel) : 0)
      + sum(tankDist.filter((d) => d.equipment === name && d.date < date && afterReading(d)), (d) => d.litres)
      - sum(chainOps.filter((o) => o.equipment === name && o.date < date && afterReading(o)), (o) => o.fuelUsed)
      + carriedTransfers;
    const issuedToTank = sum(tankDist.filter((d) => d.equipment === name && d.date === date), (d) => d.litres);
    const drilledFromTank = sum(ctx.distributions.filter((d) => d.equipment === name && d.date === date && d.purpose === 'Tank Drill'), (d) => d.litres);
    // Show fuel recovered from this dozer as negative distribution. Keep the
    // physical opening calculation on the existing transfer ledger so drilling
    // changes the tank balance exactly once.
    const distributed = issuedToTank - drilledFromTank;
    const rows = dayOps.filter((o) => o.equipment === name);
    const used = sum(rows, (o) => o.fuelUsed);
    const ha = sum(rows, (o) => creditedOperationQuantity(o));
    const firstCanonical = rows.filter(row => row.dieselSafeguardVersion === 1).slice().sort(compareDieselReports)[0];
    const opening = firstCanonical ? Number(firstCanonical.openingDiesel) : closingBefore + issuedToTank + tankTransferDelta(ctx.distributions, name, date, addDays(date, -1));
    const calculatedClosing = opening - used;
    const reading = lastDieselReading(rows);
    const reportedClosing = reading ? Number(reading.closingDiesel) : undefined;
    // A saved tank reading already includes movements entered before its last correction.
    const tankMovementToday = tankTransferDelta(ctx.distributions.filter((row) =>
      transferAfterDieselReading(row, reading)), name, date, addDays(date, -1));
    const closing = reportedClosing === undefined ? calculatedClosing : reportedClosing + tankMovementToday;
    let status = 'Idle';
    if (rows.length) status = tankMovementToday ? (ctx.distributions.some(row => (isTankLoss(row) || maintenanceFuelDetails(row)) && row.equipment === name && row.date === date && transferAfterDieselReading(row, reading)) ? 'Tank deduction recorded' : 'Tank transfer after report') : reportedClosing !== undefined && Math.abs(reportedClosing - calculatedClosing) > 0.5 ? 'Closing restated' : 'Reconciled';
    else if (!opening && !closing) status = 'No balance';
    const safeguardReview = rows.find(row => row.dieselSafeguardVersion === 1 && !row.dieselFinalized);
    if (safeguardReview) status = safeguardReview.dieselState || 'Diesel review pending';
    else if (rows.some(row => row.dieselManualOverride && row.dieselFinalized)) status = 'Approved correction';
    const activityHours = sum(rows, row => Number(row.hoursWorked || 0));
    const hasActivity = activityHours > 0 || used > 0 || ha > 0;
    const reportedState = fleetState(invByName.get(name) || { name });
    // Reconciliation status is not machine availability. Rank actual work first,
    // then dated Active, Idle and maintenance states; unknown status stays last.
    const activityRank = hasActivity ? 0 : reportedState === 'Active' ? 1
      : reportedState === 'Idle' ? 2 : reportedState === 'Under Maintenance' ? 3 : 4;
    return { equipment: name, opening, distributed, used, closing, calculatedClosing, efficiency: ha > 0 ? used / ha : null, status, reportedClosing, worked: rows.length > 0, activityHours, activityRank,
      statementBasis: { carryover:closingBefore, carryoverSource:lastReading?{id:lastReading.id,date:lastReading.date,closing:Number(lastReading.closingDiesel),project:lastReading.siteName}:null, openingSource:firstCanonical?.id||null } };
  }).filter((r) => r.opening || r.distributed || r.used || r.closing || r.worked)
    .sort((a, b) => a.activityRank - b.activityRank || b.activityHours - a.activityHours || a.equipment.localeCompare(b.equipment));

  // List every assigned dozer for manual selection; status only suggests defaults. Tank readings remain as of date.
  const fuelingPlanDate=ctx.fuelingPlanDate||addDays(date,1);
  const fuelingRoster=buildFuelingRoster(ctx,{project,planDate:fuelingPlanDate,knownRedeployments:KNOWN_PROJECT_REDEPLOYMENTS,includeInactive:true});
  const projectRequestFleet=fuelingRoster.rows.map(r=>invByName.get(r.equipment)).filter(Boolean);
  const projectRequestNames = new Set(projectRequestFleet.map((i) => i.name));
  const recommendedNames=new Set(fuelingRoster.rows.filter(r=>r.selectedByPlan===true||(r.selectedByPlan!==false&&r.status==='Active')).map(r=>r.equipment));
  const suggestedRequestNames = new Set([
    ...fuelingRoster.rows.filter(r=>r.explicit).map(r=>r.equipment),
    ...workingDozers,
    ...dist.filter((d) => aldDay(d) && !/not tank fuel|maintenance diesel/i.test(d.notes || '')).map((d) => d.equipment),
    ...projectRequestFleet.filter((i) => rangeOps.some((o) => currentDozerName(o.equipment) === i.name)).map((i) => i.name),
  ].map(currentDozerName));
  const fuelingChoices = [...projectRequestNames].sort().map((name) => {
    const row = diesel.find((d) => d.equipment === name)
      || diesel.find((d) => currentDozerName(d.equipment) === name);
    // A site-reported closing is the physical tank level and takes precedence.
    const closing = Math.max(0, row?.reportedClosing ?? row?.closing ?? 0);
    return { equipment: name, closing, need: Math.max(0, DIESEL_FILL_LITRES - closing) };
  });
  const fuelingRequest = fuelingChoices.filter((row) => recommendedNames.has(row.equipment)&&suggestedRequestNames.has(row.equipment));
  const stationBalance = ctx.stationBalance;

  // --------------------------------------------------------------------- fleet
  const fleet = inv.filter((i) => equipmentBelongs(i.name)).map((i) => {
    const o = operations.find((x) => x.equipment === i.name);
    const openLog = ctx.maintenanceLogs.filter((m) => m.equipment === i.name && m.status !== 'Completed' && m.date <= date).sort((a, b) => (a.date < b.date ? 1 : -1))[0];
    const lastLog = ctx.maintenanceLogs.filter((m) => m.equipment === i.name && m.date <= date).sort((a, b) => (a.date < b.date ? 1 : -1))[0];
    const rows = dayOps.filter((r) => r.equipment === i.name);
    const start = rows.map((r) => toMinutes(r.timeResumed)).filter((v) => v !== null).sort((a, b) => a - b)[0];
    const stop = rows.map((r) => toMinutes(r.timeClosed)).filter((v) => v !== null).sort((a, b) => b - a)[0];
    let status = fleetState(i);
    if (o?.reported) status = 'Working';
    else if (status === 'Active') status = 'Not reporting';
    const recent = lastLog && (new Date(date) - new Date(lastLog.date)) / 86400000 <= 14 ? lastLog : null;
    const logNote = openLog || recent;
    const clip = (t) => (t.length > 150 ? `${t.slice(0, 147)}…` : t);
    const remarks = [
      o?.reported ? `${minutesToClock(start)}–${minutesToClock(stop)}, ${o.ha.toFixed(1)} ha.` : null,
      logNote ? clip(`${logNote.status === 'Completed' ? 'Last repair' : logNote.type}: ${logNote.description}`) : null,
    ].filter(Boolean).join(' ');
    return {
      equipment: i.name, ownership: i.ownership || 'Company', ownerName: i.ownerName || null, hourlyRate: ctx.hourlyRateAsOf(i.name, date),
      status, fleetStatus: fleetState(i), hours: o?.hours || 0, optimization: o?.reported ? o.pctExpected : null, remarks: remarks || '—',
    };
  }).sort((a, b) => a.equipment.localeCompare(b.equipment));

  const vendors = {};
  rangeOps.forEach((o) => {
    const i = invByName.get(o.equipment);
    if (!i || (i.ownership !== 'Partnership' && i.ownership !== 'Rented')) return;
    const key = i.ownerName || i.ownership;
    if (!vendors[key]) vendors[key] = { vendor: key, dozers: new Set(), accrued: 0 };
    vendors[key].dozers.add(o.equipment);
    // Deal ("Business") days are paid to the operator directly, not accrued to the owner.
    if (o.workType !== 'Business') vendors[key].accrued += rentalLookup(o).ownerRentalCost;
  });
  const vendorAccrual = Object.values(vendors).map((v) => ({ ...v, dozers: [...v.dozers].sort() }));

  // ------------------------------------------------------------------ requests
  const requestSince = addDays(date, -3);
  const recentRequests = ctx.fundRequests.filter((r) => requestSubmissionDate(r) >= requestSince && requestSubmissionDate(r) <= date);
  const reqs = recentRequests.filter((r) => belongsToProject(r.project));
  const total = (r) => sum(r.items || [], (it) => it.amount);
  const approvedTotal = (r) => Number(r.approvedAmount) || total(r);
  const paidTotal = (r) => Number(r.paidAmount) || total(r);
  const inRange = reqs.filter((r) => r.date >= since);
  const requestsToday = reqs.filter((r) => r.date === date);
  const paidToday = requestsToday.filter((r) => r.status === 'Paid');
  const byCategory = {};
  paidToday.forEach((r) => { byCategory[r.costHead || 'Other'] = (byCategory[r.costHead || 'Other'] || 0) + paidTotal(r); });
  const requests = {
    since: requestSince,
    requestedToday: sum(requestsToday, total),
    requestedCumulative: sum(inRange, total),
    paidToday: sum(paidToday, paidTotal),
    paidCumulative: sum(inRange.filter((r) => r.status === 'Paid'), paidTotal),
    pending: sum(inRange.filter((r) => r.status === 'Pending'), total),
    approved: sum(inRange.filter((r) => ['Approved', 'Partially Approved'].includes(r.status)), approvedTotal),
    paidByCategory: Object.entries(byCategory).map(([label, value]) => ({ label, value })),
    rows: requestsToday.filter((r) => ['Pending', 'Approved', 'Partially Approved', 'Paid'].includes(r.status))
      .map((r) => ({ id: r.id, date: r.date, submittedDate: requestSubmissionDate(r), description: r.description, category: r.costHead || '—', amount: r.status === 'Paid' ? paidTotal(r) : r.status === 'Pending' ? total(r) : approvedTotal(r), requestedAmount: total(r), status: r.status, isNew: r.date === date }))
      .sort((a, b) => (a.isNew === b.isNew ? (a.date < b.date ? 1 : -1) : a.isNew ? -1 : 1)),
  };

  // ------------------------------------------------------------- profitability
  const todayStats = ctx.statsFor(date, date);
  const cumStats = ctx.statsFor(since > date ? date : since, date);
  const ownedNames = (name) => (invByName.get(name)?.ownership || 'Company');
  const logisticsAssigned = new Set();
  let logisticsAttributed = 0;
  const contribution = dayOps.map((o) => {
    const ownership = ownedNames(o.equipment);
    const revenue = rev(o);
    const dozer = rentalLookup(o).cost;
    const dsl = (o.fuelUsed || 0) * ctx.dieselRateAsOf(o.date, o.siteName || project);
    const litres = sum(dist.filter((d) => d.date === date && d.equipment === o.equipment), (d) => d.litres);
    // Diesel logistics is charged on the diesel distributed to the dozer, once per dozer per day.
    let logistics = 0;
    if (onDashboardBasis(o.date) && ownership !== 'Partnership' && !todayStats.actualDieselTransportRecorded && !todayStats.actualDieselTransport && !logisticsAssigned.has(o.equipment)) {
      logistics = dieselLogisticsCost(litres, o.siteName, o.date);
      logisticsAssigned.add(o.equipment);
      logisticsAttributed += logistics;
    }
    const allowance = ctx.operatorAllowanceForRows([o]);
    const cost = dozer + dsl + logistics + allowance;
    const exp = expectedFor(o);
    const rate = ctx.projectRateAsOf(o.siteName, o.operationType, o.date).rate || 0;
    return {
      expected: exp, equipment: o.equipment, operator: empName(o.operatorId), hours: o.hoursWorked || 0, ha: creditedOperationQuantity(o) || 0,
      outputPct: pct(creditedOperationQuantity(o) || 0, exp), breakEvenPct: exp * rate > 0 ? (cost / (exp * rate)) * 100 : null,
      revenue, cost, net: revenue - cost,
    };
  }).sort((a, b) => a.net - b.net);
  const extraRows = [];
  if (todayStats.accommodationCost) extraRows.push({label:'Hotel / accommodation',cost:todayStats.accommodationCost});
  if (todayStats.manualOperationsCost) extraRows.push({label:'Manual operations',cost:todayStats.manualOperationsCost});
  if (todayStats.vehicleMaintenanceCost) extraRows.push({label:'Vehicle maintenance',cost:todayStats.vehicleMaintenanceCost});
  if (todayStats.vehicleLogisticsCost) extraRows.push({label:'Bike / Tacoma repairs and servicing',cost:todayStats.vehicleLogisticsCost});
  if(todayStats.otherWorkflowCosts)extraRows.push({label:'Other fuel / reported project costs',cost:todayStats.otherWorkflowCosts});
  if (todayStats.pmsCost) extraRows.push({ label: 'PMS cost', cost: todayStats.pmsCost });
  if (todayStats.supervisorSundayAllowance) extraRows.push({ label: 'Supervisor Sunday allowance', cost: todayStats.supervisorSundayAllowance });
  const unattributedLogistics = todayStats.dieselLogistics - logisticsAttributed;
  if (unattributedLogistics > 0.5) extraRows.push({ label: 'Diesel logistics for non-working dozers', cost: unattributedLogistics });
  if (todayStats.actualOperatorTransport) extraRows.push({ label: 'Staff transportation / bike fuel', cost: todayStats.actualOperatorTransport });
  if (todayStats.actualDieselTransport) extraRows.push({ label: 'Diesel transportation', cost: todayStats.actualDieselTransport });

  // ----------------------------------------------------------------- staff
  const siteDays = datesBetween(rangeOps);
  const peopleRows = {};
  const addPerson = (id, role, rows, day) => {
    if (!id) return;
    const p = peopleRows[id] || (peopleRows[id] = { id, name: empName(id) || id, role, days: {} });
    const starts = rows.map((r) => toMinutes(r.timeResumed)).filter((v) => v !== null);
    const hours = sum(rows, (r) => r.hoursWorked);
    p.days[day] = {
      start: starts.length ? Math.min(...starts) : null,
      stop: rows.map((r) => toMinutes(r.timeClosed)).filter((v) => v !== null).reduce((m, v) => Math.max(m, v), -1),
      hours, ha: sum(rows, (r) => creditedOperationQuantity(r)), expected: expectedForRows(rows),
    };
  };
  siteDays.forEach((day) => {
    const rows = rangeOps.filter((o) => o.date === day);
    const byOperator = {};
    rows.filter((o) => equipmentBelongs(o.equipment)).forEach((o) => { if (o.operatorId) (byOperator[o.operatorId] = byOperator[o.operatorId] || []).push(o); });
    Object.entries(byOperator).forEach(([id, r]) => addPerson(id, `Operator — ${[...new Set(r.map((x) => x.equipment))].join(', ')}`, r, day));
    const bySup = {};
    rows.forEach((o) => { if (o.supervisorId) (bySup[o.supervisorId] = bySup[o.supervisorId] || []).push(o); });
    Object.entries(bySup).forEach(([id, r]) => addPerson(id, 'Supervisor', r, day));
  });
  // Resumption and productivity trends cover a rolling window: the viewed day
  // and the two days before it (never earlier than the "since" date). They are
  // a trend only. The rank uses the rolling STAFF_RANK_WINDOW_DAYS window below;
  // Cumulative (whole period since the "since" date) is shown for context.
  const windowStart = addDays(date, -(STAFF_RANK_WINDOW_DAYS - 1));
  const rankFrom = windowStart > since ? windowStart : since;
  const trendDays = [addDays(date, -2), addDays(date, -1), date].filter((day) => day >= since);
  const staff = Object.values(peopleRows).map((p) => {
    const ds = trendDays.map((day) => p.days[day] || null);
    const all = siteDays.map((day) => p.days[day]).filter(Boolean);
    const totalHa = sum(all, (d) => d.ha);
    const totalExp = sum(all, (d) => d.expected);
    const inWindow = siteDays.filter((day) => day >= rankFrom && day <= date).map((day) => p.days[day]).filter(Boolean);
    const rankHours = sum(inWindow, (d) => d.hours);
    const today = p.days[date] || null;
    const stopT = today && today.stop >= 0 ? today.stop : null;
    return {
      id: p.id, name: p.name, role: p.role,
      resumption: ds.map((d) => (d && d.start !== null ? minutesToClock(d.start).replace(/ AM$/, '') : '—')),
      productivity: ds.map((d) => (d && d.expected > 0 ? pct(d.ha, d.expected) : null)),
      days: trendDays,
      lateToday: today ? lateLabel(today.start) : '—',
      lateMinutesToday: today && today.start !== null ? today.start - toMinutes(IDEAL_START) : null,
      hoursToday: today ? (p.role === 'Supervisor' && today.start !== null && stopT !== null ? (stopT - today.start) / 60 : today.hours) : 0,
      totalHours: sum(all, (d) => d.hours),
      rankHours,
      rolling: rankHours >= STAFF_RANK_MIN_HOURS ? pct(sum(inWindow, (d) => d.ha), sum(inWindow, (d) => d.expected)) : null,
      cumulative: sum(all, (d) => d.hours) >= 8 ? pct(totalHa, totalExp) : null,
    };
  }).sort((a, b) => (a.role === 'Supervisor' ? 1 : 0) - (b.role === 'Supervisor' ? 1 : 0) || (b.rolling ?? -1) - (a.rolling ?? -1) || (b.cumulative ?? -1) - (a.cumulative ?? -1));

  // ------------------------------------------------------------------- flags
  const flags = [];
  if(todayStats.logisticsRegister?.estimateTotal) flags.push({tone:'warning',text:'Logistics includes estimated diesel transport: ₦'+todayStats.logisticsRegister.estimateTotal.toLocaleString()+'. Actual diesel transport replaces this estimate.'});
  if(cumStats.logisticsRegister?.reviewCount) flags.push({tone:'warning',text:cumStats.logisticsRegister.reviewCount+' logistics record(s) need date allocation or overlap review. See the profitability logistics register; calculations remain available.'});
  if(cumStats.provisionalReportedCosts)flags.push({tone:'warning',text:'Profit includes reported incurred costs: ₦'+cumStats.provisionalReportedCosts.toLocaleString()+'. Included by incurred date; approval and payment are tracked separately.'});
  const fmt = (n) => `${n < 0 ? '−' : ''}₦${Math.round(Math.abs(n)).toLocaleString()}`;
  if (dayOps.length && todayStats.opsProfit < 0) {
    const below = contribution.filter((c) => c.outputPct !== null && c.breakEvenPct !== null && c.outputPct < c.breakEvenPct);
    flags.push({ tone: 'critical', text: `Operations Profit today is ${fmt(todayStats.opsProfit)}. ${below.length} of ${contribution.length} working dozer(s) produced below break-even${below.length ? ` (${below.map((c) => `${c.equipment} ${c.outputPct.toFixed(1)}%`).join(', ')})` : ''}.` });
  }
  const late = staff.filter((s) => s.role !== 'Supervisor' && s.lateMinutesToday !== null && s.lateMinutesToday >= LATE_FLAG_MINUTES);
  if (late.length) flags.push({ tone: 'warning', text: `Late starts (ideal ${IDEAL_START} AM): ${late.map((s) => `${s.name} ${s.lateToday} late`).join(', ')}.` });
  const silent = inv.filter((i) => !retiredByViewDate(i) && fleetState(i) === 'Active' && equipmentBelongs(i.name) && !workingDozers.includes(i.name) && (i.ownership || 'Company') === 'Company');
  if (dayOps.length && silent.length) flags.push({ tone: 'warning', text: `${silent.map((i) => i.name).join(', ')} listed active but no report today.`, action: 'Send the end-of-day report, or confirm the machine did not work.' });
  const corrections = dayOps.filter((o) => (o.hoursWorked || 0) > 0 && isCorrectionOperationType(o.operationType));
  if (corrections.length) flags.push({ tone: 'info', text: `Correction work: ${corrections.map((o) => `${o.equipment} ${o.hoursWorked} hrs`).join(', ')}. Hours and costs included; no new hectares or revenue.` });
  const zeroOutput = dayOps.filter((o) => (o.hoursWorked || 0) > 0 && o.operationType!=='Trekking'&&!isCorrectionOperationType(o.operationType)&&!(creditedOperationQuantity(o)>0));
  if(zeroOutput.length)flags.push({tone:'warning',text:`Zero output despite hours worked: ${zeroOutput.map(o=>`${o.equipment} ${o.hoursWorked} hrs`).join(', ')}.`});
  const restated = diesel.filter((r) => r.status === 'Closing restated');
  const pendingDiesel = diesel.filter(row => /review|reading differs/i.test(row.status));
  if (pendingDiesel.length) flags.push({ tone: 'warning', text: `Diesel not finalised: ${pendingDiesel.map(row => `${row.equipment}: ${row.status}`).join('; ')}.`, action: 'Review confirmed site supply, consumption and physical tank readings.' });
  if (restated.length) flags.push({ tone: 'warning', text: `Closing diesel differs from the calculated closing: ${restated.map((r) => `${r.equipment} reported ${r.reportedClosing} L vs calculated ${Math.round(r.calculatedClosing * 10) / 10} L (${r.reportedClosing - r.calculatedClosing > 0 ? '+' : '−'}${Math.round(Math.abs(r.reportedClosing - r.calculatedClosing) * 10) / 10} L)`).join(', ')}.`, action: 'Confirm the physical tank levels; the fueling request uses the reported closing.' });
  // Diesel against work over the whole period (not just today). Shown as a table with the high burners highlighted; no flag is raised for diesel (see the test).
  const efficiency = fuelEfficiency(rangeOps, ctx.inventory);
  const down = fleet.filter((f) => f.fleetStatus === 'Down' || f.fleetStatus === 'Under Maintenance');
  if (down.length) flags.push({ tone: 'warning', text: `Not available: ${down.map((f) => `${f.equipment} (${f.fleetStatus})`).join(', ')}.` });
  // Requests waiting too long, duplicates, vouchers, old stock count, missing reports, backup: same list the main Dashboard uses.
  flags.push(...buildAttention({ ...ctx, fundRequests: recentRequests }, { date })); // no backup flag here: that lives in the browser, and a downloaded dashboard has none

  return {
    project, date, since, expectedOutputNote: EXPECTED_OUTPUT_NOTE,
    operations: { rows: operations, reporting: operations.filter((o) => o.reported).length, fleetCount: reportingFleetNames.length, todayHa, todayHours, cumulativeHa: cumStats.areaCleared },
    diesel: { fuelingPlanDate, fuelingRoster: fuelingRoster.rows, fuelingWarnings:fuelingRoster.warnings, chainSince: dieselSince, efficiency, normLitresPerHa: NORM_LITRES_PER_HA, collectedAgo, soldAgo, collectedPms, stationSupplies, distributedToday, otherUseToday, usedToday, usedCost, dieselRate, onGround, onGroundDate: latestCount?.date || null, onGroundBase: latestCount ? latestCount.countedLitres : null, onGroundIn: rolledIn, onGroundOut: rolledOut, rows: diesel, fuelingChoices, fuelingRequest, stationBalance, distributionChart: [...distributionByDozer].map(([label, value]) => ({ label, value })) },
    fleet, vendorAccrual, requests,
    profit: { today: todayStats, cumulative: cumStats, contribution, extraRows },
    staff, staffRank: { from: rankFrom, to: date, windowDays: STAFF_RANK_WINDOW_DAYS, minHours: STAFF_RANK_MIN_HOURS }, flags,
  };
}



