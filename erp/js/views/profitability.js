import { applyProfitCostSelection, profitCostIncluded, PROFIT_DEFINITIONS } from '../profitCostSelection.js';
import { createProfitCostPicker } from '../profitCostPicker.js';
import { creditedOperationQuantity } from '../constants.js';
import { vehicleMaintenanceCosts } from '../vehicleMaintenanceCosts.js';
import { isClaimLinkedExpense } from '../allowanceClaims.js';
import { requireFinanceAccess } from './financeGuard.js';
import { additionalOperatingCosts } from '../additionalOperatingCosts.js';
import { todayISOString } from '../dateUtils.js';
import { buildLogisticsRegister } from '../logisticsRegister.js';
import { workflowCosts } from '../fuelWorkflow.js';
import { incurredLogisticsCosts, ordinaryProjectLogistics, isLowbedCost, isStaffOrDieselTransport } from '../projectLogistics.js';
import { store } from '../store.js';
import { formatCurrency, formatDate, el, dateInRange, invoiceTotal, ico } from '../utils.js';
import { weekOf, isSunday } from '../dateUtils.js';
import { sectionHeader, statCard, renderTable, dateRangeFields } from '../ui.js';
import { renderBarChart, CATEGORICAL_COLORS } from '../charts.js';
import { isHaOperationType } from '../constants.js';
import { dozerRatesAsOf, hourlyRateAsOf, dieselRateAsOf, pmsRateAsOf, projectRateAsOf } from '../rateHistory.js';
import { printProfitabilityReport } from '../print.js';
import { operatorAllowanceForRows, isOwnedOperatorAllowancePayment } from '../ownedOperatorAllowance.js';
import {
  DASHBOARD_BASIS_FROM, onDashboardBasis, dieselLogisticsBasis, rollingTransportCosts, supervisorSundayAllowanceBasis,
  pmsKind, pmsBasis, maintenanceBasis, machineRecoveredBasis, createDozerCostLookup, RENTED_RENTAL_COST_BASIS_TEXT, OWNED_RENTAL_COST_BASIS_TEXT, SUNDAY_BONUS_BASIS_TEXT,
} from '../dashboardBasis.js';

export function projectNames() {
  return store.get('projects').map((p) => p.name);
}

function rentalLookupFor(rows) {
 const dates=new Set(rows.map(o=>o.date));
 const allRows=store.get('operations').filter(o=>dates.has(o.date));
 const owners=new Map(store.get('inventory').map(i=>[i.name,i.ownership||'Company']));
 return createDozerCostLookup(allRows,owners,hourlyRateAsOf,(name,date)=>dozerRatesAsOf(name,date).rentalRatePerDay);
}
function dozerCostForRows(rows,lookup=rentalLookupFor(rows)) {
 return rows.reduce((total,o)=>total+lookup(o).cost,0);
}
function dozerCostByOwnership(rows,lookup=rentalLookupFor(rows)) {
 const out={Company:0,Rented:0,Partnership:0};
 rows.forEach(o=>{const entry=lookup(o);out[entry.ownership]=(out[entry.ownership]||0)+entry.cost;});
 return out;
}

// The slice of Rental/Dozer Cost that's for Company-owned equipment only —
// money the company is, in effect, paying itself for using its own
// machines. Used for the Grand Profit view (see companyWideStats): this
// isn't new external cash, but counting it back as internal revenue shows
// management the full economic picture of owned-fleet utilization,
// separate from reported project profit.
function ownedDozerRentalForRows(rows,lookup=rentalLookupFor(rows)) {
  return dozerCostForRows(rows.filter((o) => {
    const ownership = store.get('inventory').find((i) => i.name === o.equipment)?.ownership;
    return ownership === 'Company' || !ownership;
  }),lookup);
}

// Categories that never belong in Other Cost: Logistics is counted
// separately above, Fuel is already covered by the computed Diesel Cost,
// Loan Repayment / Profit Distribution is financing activity (money moving
// to/from lenders and owners), not operations spend, and Maintenance belongs
// to Machine Management Profitability (rental rate generated minus
// maintenance cost, per dozer) — a separate report, not Daily Operations.
const NON_OPERATIONS_COST_CATEGORIES = new Set(['Logistics', 'Fuel', 'Loan Repayment / Profit Distribution', 'Maintenance', 'Vehicle Maintenance']);

// Diesel Logistics (commercial bikes) switched from manually-logged Expense
// records to this computed formula on this date — operations before it keep
// relying purely on whatever "Diesel Logistics" Expenses were entered for
// them (as before), while operations on/after it compute the cost live.
// Applying the formula to older dates too would double-count: the old
// Expense records (e.g. "Diesel Logistics — transportation/delivery... (N
// kegs @ ₦1,500/keg)") represent the same real cost the formula now
// computes, and there's no clean field to tell them apart from other
// Logistics expenses (site bikes, waybills, lowbed moves) to exclude just
// those. Going forward, diesel-transport Expenses should no longer be
// entered manually — the formula is the source of truth from here on.
const COMMERCIAL_BIKE_LOGISTICS_FORMULA_START_DATE = '2026-10-04';
const COMMERCIAL_BIKE_RATE_PER_LITRE = 50; // ₦1,500 per 30L

// Diesel actually consumed that day by Company/Rented dozers (Partnership
// dozers are served by Tacoma instead, costed separately below) x the
// commercial-bike transport rate — charges transport against diesel used,
// not everything physically delivered, so transported-but-unused diesel
// isn't double-charged across days.
function commercialBikeLogisticsForRows(rows) {
  let total = 0;
  rows.forEach((o) => {
    if (o.date < COMMERCIAL_BIKE_LOGISTICS_FORMULA_START_DATE || onDashboardBasis(o.date)) return;
    const ownership = store.get('inventory').find((i) => i.name === o.equipment)?.ownership;
    if (ownership === 'Partnership') return;
    total += (o.fuelUsed || 0) * COMMERCIAL_BIKE_RATE_PER_LITRE;
  });
  return total;
}

const TACOMA_DAILY_PMS_LITRES = 20;
// From this date on, Fuel Credit Tracking started explicitly recording which
// PMS collections were "for the Tacoma site vehicle" in their notes — before
// it, nothing in the ERP distinguishes a Tacoma collection from an ordinary
// site-logistics bike collection, so there's no reliable per-day signal for
// those earlier dates.
const TACOMA_REQUEST_BASIS_START_DATE = '2026-10-01';

// Tacoma — the vehicle that hauls diesel to Chizon/Partnership dozers —
// collects a flat 20L of PMS on a day a Tacoma request was actually
// recorded, not automatically on every day a Partnership dozer works (it
// doesn't run every such day). From TACOMA_REQUEST_BASIS_START_DATE, this
// also requires an explicit same-day PMS collection whose notes/reference
// mention "Tacoma"; before that date, no such record exists in the data at
// all, so this falls back to the old any-Partnership-workday assumption as
// the best available estimate for history.
//
// Gated on rows actually showing a Partnership dozer at work that day —
// NOT on a same-day Tacoma PMS collection alone. A previous version treated
// a Tacoma-tagged collection as sufficient evidence by itself (to cover a
// day with no Daily Operations report at all) and attributed it to every
// project that had ever had Partnership-dozer work, which (a) double-counted
// the same real-world trip once per qualifying project when summed
// company-wide, since fuel_credit_collections has no project field to
// disambiguate, and (b) charged a project on a day it had zero activity at
// all - confirmed wrong for 1-2 Oct 2026: a Tacoma collection was logged
// both days but no Chizon dozer actually worked either day, so the real
// cost is ₦0, not whatever that collection implied.
function tacomaLogisticsForRows(project, from, to, rows) {
  const partnershipDaysWithWork = new Set();
  rows.forEach((o) => {
    if (onDashboardBasis(o.date)) return; // PMS is costed from the station records on the dashboard basis
    const ownership = store.get('inventory').find((i) => i.name === o.equipment)?.ownership;
    if (ownership === 'Partnership') partnershipDaysWithWork.add(o.date);
  });
  let total = 0;
  partnershipDaysWithWork.forEach((date) => {
    if (date >= TACOMA_REQUEST_BASIS_START_DATE) {
      const hasTacomaRequest = store.get('fuelCreditCollections').some((c) =>
        c.fuelType === 'PMS' && c.date === date && /tacoma/i.test(`${c.notes || ''} ${c.reference || ''}`));
      if (!hasTacomaRequest) return;
    }
    total += TACOMA_DAILY_PMS_LITRES * pmsRateAsOf(date);
  });
  return total;
}

// Specific day(s) where a manually negotiated supervision allowance was
// approved as its own Fund Request (Salary and Allowance cost head) to
// REPLACE this formula's figure for that day, not stack on top of it — e.g.
// 4 Oct 2026, Kangidi: Oki Christopher covered as senior manager and was
// approved a one-off ₦20,000 (FR-54) instead of the ₦10,000 this formula
// would otherwise compute for the single dozer active that Sunday.
const MANAGER_SUNDAY_ALLOWANCE_OVERRIDE_DATES = new Set([
  'REX Forestry Project - Kangidi|2026-10-04',
]);

// Manager Sunday Allowance — a flat bonus per Sunday a project has any
// dozers active, tiered by how many distinct machines worked that day.
// Folded into Other Cost (it's a fixed schedule computed straight from
// Daily Operations, not a logged Expense).
function managerSundayAllowanceForRows(rows, project) {
  const equipmentBySundayDate = {};
  rows.forEach((o) => {
    if (!isSunday(o.date) || onDashboardBasis(o.date)) return; // dashboard basis: Sunday bonus policy instead
    if (MANAGER_SUNDAY_ALLOWANCE_OVERRIDE_DATES.has(`${project}|${o.date}`)) return;
    if (!equipmentBySundayDate[o.date]) equipmentBySundayDate[o.date] = new Set();
    equipmentBySundayDate[o.date].add(o.equipment);
  });
  let total = 0;
  Object.values(equipmentBySundayDate).forEach((equipmentSet) => {
    const count = equipmentSet.size;
    if (count >= 4) total += 20000;
    else if (count === 3) total += 15000;
    else if (count >= 1) total += 10000;
  });
  return total;
}

// Fund Requests, once Approved or Paid, are committed project spend the same
// way the Income & Expenditure report already treats them (it merges
// Expenses and Approved/Paid Fund Requests into one ledger) — Profitability
// was only reading Expenses, so any cost that only ever went through a Fund
// Request (never re-entered as its own Expense row) was invisible here even
// though it already counted as real expenditure everywhere else in the app.
function fundRequestTotal(request) {
  return (request.items || []).reduce((sum, it) => sum + (it.amount || 0), 0);
}

function committedFundRequestsFor(project, from, to) {
  return store.get('fundRequests').filter((r) =>
    !r.operatorAllowanceClaimId && r.project === project && dateInRange(r.date, from, to) && (r.status === 'Approved' || r.status === 'Paid'));
}

// PMS is bought at the station, not per project, so each day's PMS goes to
// the project that had the most dozer hours that day.
function pmsProjectForDate(date) {
  const hoursByProject = {};
  store.get('operations').filter((o) => o.date === date).forEach((o) => {
    hoursByProject[o.siteName] = (hoursByProject[o.siteName] || 0) + (o.hoursWorked || 0);
  });
  const ranked = Object.entries(hoursByProject).sort((a, b) => b[1] - a[1]);
  return ranked.length ? ranked[0][0] : null;
}

export function computeProjectStats(project, from, to, costSelection) {
  const operations = store.get('operations').filter((o) => o.siteName === project && dateInRange(o.date, from, to));
  const invoices = store.get('invoices').filter((i) => i.project === project && dateInRange(i.date, from, to));
  const expenses = store.get('expenses').filter(e=>!isClaimLinkedExpense({fundRequests:store.get('fundRequests')},e)).filter((e) => e.project === project && !String(e.id).startsWith('FUEL-WF:') && dateInRange(e.date, from, to));
  const linkedWorkflowRequests = new Set(store.get('fuelWorkflows').filter(r=>r.kind==='Cost'&&r.status!=='Rejected').map(r=>r.data.linkedFundRequestId).filter(Boolean));
  const fundRequests = committedFundRequestsFor(project, from, to).filter(r=>!linkedWorkflowRequests.has(r.id));

  // Only Ha-unit operation types count as "area cleared" — Road (KM) and
  // Trekking (hrs) use different units and would corrupt this total if summed in.
  const areaCleared = operations.filter((o) => isHaOperationType(o.operationType)).reduce((sum, o) => sum + creditedOperationQuantity(o), 0);
  const fuelUsed = operations.reduce((sum, o) => sum + o.fuelUsed, 0);

  // Computed per-day rather than as a single total x current rate, so a
  // rate change partway through the selected period is reflected correctly
  // instead of applying today's rate retroactively to the whole range.
  const rentalLookup=rentalLookupFor(operations);
  const dozerCost = dozerCostForRows(operations,rentalLookup);
  const ownedDozerRental = ownedDozerRentalForRows(operations,rentalLookup);
  const dieselCost = operations.reduce((sum, o) => sum + (o.fuelUsed || 0) * dieselRateAsOf(o.date, o.siteName), 0);
  const operatorAllowanceCost = operatorAllowanceForRows(operations);

  // Costs dated before DASHBOARD_BASIS_FROM use the rules below as before.
  // From that date the Daily Dashboard rules apply instead (dashboardBasis.js):
  // diesel logistics at ₦50 per litre supplied, PMS from the station
  // collection records, a ₦20,000 supervisor Sunday allowance, no ledger
  // requests inside Operations Profit, and maintenance reported under Machine
  // Recovery.
  const legacyExpenses = expenses.filter((e) => !onDashboardBasis(e.date) && !String(e.id).startsWith('FUEL-WF:'));
  const legacyRequests = fundRequests.filter((r) => !onDashboardBasis(r.date));
  const ownershipByName = new Map(store.get('inventory').map((i) => [i.name, i.ownership]));
  const distributions = store.get('dieselSiteDistributions').filter((d) => d.project === project && dateInRange(d.date, from, to));
  const logisticsRegister = buildLogisticsRegister({
    expenses: store.get('expenses'), fundRequests: store.get('fundRequests'),
    fuelWorkflows: store.get('fuelWorkflows'), distributions, inventory: store.get('inventory'),
    bikeFuelCollections: store.get('fuelCreditCollections').filter(c=>c.fuelType==='PMS'&&!c.workflowId&&pmsKind(c)==='bikes'&&onDashboardBasis(c.date)&&(c.project||pmsProjectForDate(c.date))===project),
  }, project, from && from > DASHBOARD_BASIS_FROM ? from : DASHBOARD_BASIS_FROM, to);
  // Transport is read only from the reconciled register. Other workflow costs
  // keep their established maintenance / PMS / other cost treatment.
  const workflow = workflowCosts(store.get('fuelWorkflows').filter(r =>
    !(r.kind === 'Cost' && ['Diesel transport','Worker transport','Bike fuel'].includes(r.data?.category))),project,from,to);
  const pmsCollections = store.get('fuelCreditCollections')
    .filter((c) => c.fuelType === 'PMS' && !c.workflowId && dateInRange(c.date, from, to) && onDashboardBasis(c.date) && (c.project || pmsProjectForDate(c.date)) === project);
  const pms = pmsBasis(pmsCollections.filter(c=>pmsKind(c)!=='bikes'));
  const dieselLogistics = logisticsRegister.estimateTotal;
  const supervisorSundayAllowance = supervisorSundayAllowanceBasis(operations, store.get('operations').filter((o) => o.siteName === project));
  const dozerByOwnership = dozerCostByOwnership(operations,rentalLookup);

  const additionalCosts = additionalOperatingCosts({fundRequests: store.get('fundRequests'), expenses: store.get('expenses')}, project, from, to, todayISOString());
  const manualOperationsCost = additionalCosts.manualOperations;
  const vehicleMaintenance = vehicleMaintenanceCosts({fundRequests:store.get('fundRequests'),expenses:store.get('expenses')},project,from,to,todayISOString());
  const vehicleMaintenanceCost = vehicleMaintenance.total;
  const vehicleLogisticsCost = logisticsRegister.vehicleRepairs || 0;
  const logisticsCost = legacyExpenses.filter((e) => e.category === 'Logistics' && isStaffOrDieselTransport(e)).reduce((sum, e) => sum + e.amount, 0)
    + legacyRequests.filter((r) => r.costHead === 'Logistics' && isStaffOrDieselTransport(r)).reduce((sum, r) => sum + fundRequestTotal(r), 0)
    + commercialBikeLogisticsForRows(operations)
    + logisticsRegister.total;
  // Fuel-category expenses/fund requests are excluded here since Diesel Cost above is already
  // derived from actual litres consumed (Daily Operations) x the diesel unit price - counting
  // the fuel purchase too would double-count the same fuel spend. Loan Repayment / Profit
  // Distribution is excluded too — it's money moving to/from lenders and owners, not operations
  // spend, so it never belongs in Daily Operations Profitability. Lump-sum "Salary and Allowance"
  // payments to eligible owned-fleet operators are excluded too — their pay is already counted in
  // full by Operator Allowance above on the days they actually worked, often weeks before the
  // lump payment date, so counting the payment too would double that same cost. Manager Sunday
  // Allowance is folded in here too — it's a fixed schedule computed from Daily Operations, not a logged Expense.
  const otherCost = legacyExpenses.filter((e) => !NON_OPERATIONS_COST_CATEGORIES.has(e.category) && !isLowbedCost(e) && !isOwnedOperatorAllowancePayment(e.payee, e.category)).reduce((sum, e) => sum + e.amount, 0)
    + legacyRequests.filter((r) => !NON_OPERATIONS_COST_CATEGORIES.has(r.costHead) && !isLowbedCost(r)).reduce((sum, r) => sum + fundRequestTotal(r), 0)
    + managerSundayAllowanceForRows(operations, project)
    + supervisorSundayAllowance + workflow.other + manualOperationsCost;
  // PMS (Tacoma + any unexplained litres) on the dashboard basis; PMS used
  // for maintenance is counted under Maintenance Incurred instead.
  const pmsCost = pms.tacoma + pms.bikes + pms.unexplained + workflow.pms;
  // Mobilisation has a recorded date too; a single-day report must not drop it.
  const lowbedCost = expenses.filter(isLowbedCost).reduce((sum, e) => sum + Number(e.amount || 0), 0)
    + fundRequests.filter(isLowbedCost).reduce((sum, r) => sum + fundRequestTotal(r), 0);
  const totalCost = dozerCost + dieselCost + operatorAllowanceCost + logisticsCost + otherCost + pmsCost + lowbedCost + vehicleMaintenanceCost;

  // Machine Recovery (dashboard basis only).
  const mcRecovered = machineRecoveredBasis(operations, ownershipByName, hourlyRateAsOf,(name,date)=>dozerRatesAsOf(name,date).rentalRatePerDay,store.get('operations'));
  const maintenanceIncurred = maintenanceBasis({ fundRequests, expenses, fundRequestTotal, pms, distributions }) + workflow.maintenance;

  const revenue = invoices.reduce((sum, i) => sum + invoiceTotal(i), 0);
  const profit = revenue - totalCost;

  // Provisional: same-day figure from Daily Operations reports (quantity x
  // the contract rate in effect that day) — real, submitted work that
  // hasn't necessarily been invoiced yet. Shown alongside verified Revenue
  // so an active project with reports but no invoice yet doesn't read as
  // "₦0 earned" when real work has actually gone in. Profit/Margin stay
  // based on verified Revenue only — see the Fixed Constraint note in
  // Revenue Reconciliation for why provisional and verified can't be mixed
  // into one profit figure.
  const provisionalRevenue = provisionalRevenueForRows(operations);

  return applyProfitCostSelection({
    project,
    areaCleared,
    fuelUsed,
    dozerCost,
    ownedDozerRental,
    dieselCost,
    operatorAllowanceCost,
    logisticsCost,
    manualOperationsCost,
    vehicleLogisticsCost,
    vehicleMaintenanceCost,
    vehicleMaintenanceRows: vehicleMaintenance.rows,
    accommodationCost: logisticsRegister.accommodation || 0,
    additionalCostIssues: additionalCosts.issues,
    lowbedCost,
    otherCost,
    dieselLogistics,
    actualOperatorTransport: logisticsRegister.staff + logisticsRegister.bikeFuel,
    actualDieselTransport: logisticsRegister.diesel,
    actualDieselTransportRecorded: logisticsRegister.rows.some(r=>r.counted&&r.component==='Diesel transport'&&r.status==='Actual'),
    logisticsRegister,
    provisionalReportedCosts: workflow.provisional + logisticsRegister.provisional + additionalCosts.provisional,
    otherWorkflowCosts: workflow.other,
    supervisorSundayAllowance,
    dozerOwned: dozerByOwnership.Company,
    dozerRented: dozerByOwnership.Rented,
    dozerPartnership: dozerByOwnership.Partnership,
    pmsCost,
    pmsTacoma: pms.tacoma,
    pmsUnexplained: pms.unexplained,
    totalCost,
    revenue,
    provisionalRevenue,
    // Operations Profit on the dashboard basis: Ha reported x contract rate
    // less every cost above. Net M/c Recovered = M/c Recovered less
    // Maintenance Incurred; Total Profit adds the two.
    opsProfit: provisionalRevenue - totalCost,
    mcRecovered,
    maintenanceIncurred,
    netMcRecovered: mcRecovered - maintenanceIncurred,
    totalProfit: provisionalRevenue - totalCost + mcRecovered - maintenanceIncurred,
    profit,
    margin: revenue ? (profit / revenue) * 100 : null,
    revenuePerHa: areaCleared ? revenue / areaCleared : null,
    costPerHa: areaCleared ? totalCost / areaCleared : null,
  }, costSelection);
}

// Summed across every project — used where a figure needs to be
// company-wide rather than tied to one project (e.g. a loan with no
// Linked Project, priced against turnover/profit generally rather than a
// specific job). Also sums provisionalRevenue and derives tentativeProfit
// (provisionalRevenue - totalCost) — the same-day submitted-reports view
// used for "today" figures (Dashboard), since verified revenue lags real
// invoicing and reads as ₦0 for almost any single day even when real work
// went in.
// Grand Profit is a separate economic/management view, not additional
// external cash: owned-dozer Rental Cost is money the company pays itself,
// so it's already subtracted once in totalCost/profit like any other cost,
// then added back here as "internal rental revenue" to show the full
// picture of owned-fleet utilization alongside the externally-reported
// project profit.
export function companyWideStats(from, to, costSelection) {
  const stats = projectNames().map((p) => computeProjectStats(p, from, to, costSelection));
  const totals = stats.reduce((acc, s) => ({
    revenue: acc.revenue + s.revenue,
    profit: acc.profit + s.profit,
    totalCost: acc.totalCost + s.totalCost,
    provisionalRevenue: acc.provisionalRevenue + s.provisionalRevenue,
    ownedDozerRental: acc.ownedDozerRental + s.ownedDozerRental,
  }), { revenue: 0, profit: 0, totalCost: 0, provisionalRevenue: 0, ownedDozerRental: 0 });
  const tentativeProfit = totals.provisionalRevenue - totals.totalCost;
  return {
    ...totals,
    tentativeProfit,
    grandProfit: totals.profit + totals.ownedDozerRental,
    grandTentativeProfit: tentativeProfit + totals.ownedDozerRental,
  };
}

function formatMaybe(value, suffix = '') {
  return value === null || value === undefined ? '—' : `${formatCurrency(value)}${suffix}`;
}

// Weekly actual Ha cleared vs. the project's Expected Rate/Day x 7 target —
// only meaningful for Ha-unit operation types and only if the project has a
// target set (it's optional, see 0016_project_expected_rate.sql).
function computeWeeklyProductivity(project, from, to) {
  const target = store.get('projects').find((p) => p.name === project)?.expectedRatePerDay || 0;
  if (!target) return { target, rows: [] };

  const byWeek = {};
  store.get('operations')
    .filter((o) => o.siteName === project && dateInRange(o.date, from, to) && isHaOperationType(o.operationType))
    .forEach((o) => {
      const { key, label } = weekOf(o.date);
      if (!byWeek[key]) byWeek[key] = { key, label, actual: 0 };
      byWeek[key].actual += creditedOperationQuantity(o);
    });

  const targetForWeek = target * 7;
  const rows = Object.values(byWeek)
    .sort((a, b) => (a.key < b.key ? -1 : 1))
    .map((w) => ({ ...w, target: targetForWeek, variance: w.actual - targetForWeek }));
  return { target, rows };
}

// ---------------------------------------------------------------------
// Multi-dimensional grouping (Dozer / Supervisor / Date / Week / Block),
// alongside the existing per-project view above rather than replacing it.
//
// Fixed constraint: verified (invoice) revenue only exists at project
// granularity — clients invoice against a measured project period, never
// against an individual dozer, supervisor, date, or block. So this path
// only ever computes provisional revenue (quantity x the contract rate in
// effect that day), and Logistics/Other/Total Cost/Profit — which can only
// be attributed to a project, via expenses tagged there — render as "—"
// (unknown), not "₦0" (verified zero), at every grouping here.
// ---------------------------------------------------------------------

const GROUP_KEY_FNS = {
  equipment: (o) => o.equipment,
  supervisor: (o) => o.supervisorId,
  date: (o) => o.date,
  week: (o) => weekOf(o.date).key,
  block: (o) => `${o.siteName} / ${o.blockNumber || '—'}`,
};

function groupLabel(groupBy, key) {
  if (groupBy === 'supervisor') return store.get('employees').find((e) => e.id === key)?.name || key || '—';
  if (groupBy === 'date') return formatDate(key);
  if (groupBy === 'week') return weekOf(key).label;
  return key || '—';
}

// Trekking is repositioning time between sites/blocks, not billable
// production — it never earns revenue even if a contract rate happens to
// be on file for the project (e.g. a general fallback rate meant for other
// operation types). Applied here, at the source, so every consumer of this
// function (Profitability, Projects → Profitability, Weekly Report, and
// any grouped-stats view) gets the same rule automatically.
const NON_REVENUE_OPERATION_TYPES = new Set(['Trekking','Corrections','Correction']);

export function provisionalRevenueForRows(operations) {
  return operations
    .filter((o) => !NON_REVENUE_OPERATION_TYPES.has(o.operationType))
    .reduce((sum, o) => sum + (creditedOperationQuantity(o) || 0) * (projectRateAsOf(o.siteName, o.operationType, o.date).rate || 0), 0);
}

export function computeGroupedStats({ groupBy, from, to, project, costSelection }) {
  const opsInRange = store.get('operations').filter((o) =>
    dateInRange(o.date, from, to) && (!project || project === 'all' || o.siteName === project));
  const keyFn = GROUP_KEY_FNS[groupBy];
  const keys = [...new Set(opsInRange.map(keyFn))];
  const rentalLookup=rentalLookupFor(opsInRange);

  return keys.map((key) => {
    const rows = opsInRange.filter((o) => keyFn(o) === key);
    const areaCleared = rows.filter((o) => isHaOperationType(o.operationType)).reduce((sum, o) => sum + creditedOperationQuantity(o), 0);
    const fuelUsed = rows.reduce((sum, o) => sum + o.fuelUsed, 0);
    const dozerCost = profitCostIncluded(costSelection,'rental') ? dozerCostForRows(rows,rentalLookup) : 0;
    const dieselCost = profitCostIncluded(costSelection,'diesel') ? rows.reduce((sum, o) => sum + (o.fuelUsed || 0) * dieselRateAsOf(o.date, o.siteName), 0) : 0;
    const operatorAllowanceCost = profitCostIncluded(costSelection,'operator') ? operatorAllowanceForRows(rows) : 0;
    const revenue = provisionalRevenueForRows(rows);
    return {
      key,
      label: groupLabel(groupBy, key),
      areaCleared,
      fuelUsed,
      dozerCost,
      dieselCost,
      operatorAllowanceCost,
      logisticsCost: null,
      otherCost: null,
      totalCost: null,
      revenue,
      profit: null,
    };
  }).sort((a, b) => (a.label < b.label ? -1 : 1));
}

function renderGroupedTable(body, groupBy, from, to, project, costSelection) {
  const stats = computeGroupedStats({ groupBy, from, to, project, costSelection });
  const groupColumnLabel = { equipment: 'Dozer', supervisor: 'Supervisor', date: 'Date', week: 'Week', block: 'Project / Block' }[groupBy];

  const tableContainer = el('div');
  body.appendChild(tableContainer);
  renderTable(tableContainer, {
    columns: [
      { key: 'label', label: groupColumnLabel },
      { key: 'areaCleared', label: 'Area Cleared', render: (r) => `${r.areaCleared.toFixed(1)} ha` },
      { key: 'revenue', label: 'Revenue (Provisional)', render: (r) => formatCurrency(r.revenue) },
      { key: 'dozerCost', label: 'Dozer Cost', render: (r) => formatCurrency(r.dozerCost) },
      { key: 'dieselCost', label: 'Diesel Cost', render: (r) => formatCurrency(r.dieselCost) },
      { key: 'operatorAllowanceCost', label: 'Operator Allowance', render: (r) => formatCurrency(r.operatorAllowanceCost) },
      { key: 'logisticsCost', label: 'Logistics Cost', render: () => '—' },
      { key: 'otherCost', label: 'Other Cost', render: () => '—' },
      { key: 'totalCost', label: 'Total Cost', render: () => '—' },
      { key: 'profit', label: 'Profit', render: () => '—' },
    ],
    rows: stats,
    emptyText: 'No Daily Operations reports in this range.',
  });

}

export function renderProfitability(container) {
  if (!requireFinanceAccess(container)) return;
  container.innerHTML = '';

  container.appendChild(sectionHeader('Operation Profitability', 'Revenue per hectare vs. dozer, diesel, and logistics cost, by project and period'));

  const filterBar = el('div', { class: 'filter-bar' });
  const projectSelect = el('select', { name: 'project' }, [
    el('option', { value: 'all' }, 'All Projects'),
    ...projectNames().map((p) => el('option', { value: p }, p)),
  ]);
  const { fromInput, toInput, elements } = dateRangeFields({ onChange: () => refresh() });
  const groupBySelect = el('select', { name: 'groupBy' }, [
    el('option', { value: 'project' }, 'Project'),
    el('option', { value: 'equipment' }, 'Dozer'),
    el('option', { value: 'supervisor' }, 'Supervisor'),
    el('option', { value: 'date' }, 'Date'),
    el('option', { value: 'week' }, 'Week'),
    el('option', { value: 'block' }, 'Block'),
  ]);
  filterBar.appendChild(el('label', { class: 'filter-field' }, [el('span', {}, 'Project'), projectSelect]));
  elements.forEach((e) => filterBar.appendChild(e));
  filterBar.appendChild(el('label', { class: 'filter-field' }, [el('span', {}, 'Group By'), groupBySelect]));
  const printBtn = el('button', { type: 'button', class: 'btn btn-ghost' }, [ico('printer'), 'Print Report']);
  filterBar.appendChild(printBtn);
  container.appendChild(filterBar);

  const costs = createProfitCostPicker({onChange:()=>refresh()});
  container.appendChild(costs.element);
  container.appendChild(el('p',{class:'section-subtitle'},PROFIT_DEFINITIONS));
  const body = el('div');
  container.appendChild(body);

  function refresh() {
    const project = projectSelect.value;
    const from = fromInput.value;
    const to = toInput.value;
    const groupBy = groupBySelect.value;
    body.innerHTML = '';

    if (groupBy !== 'project') {
      renderGroupedTable(body, groupBy, from, to, project, costs.getSelection());
    } else if (project === 'all') {
      renderAllProjects(body, from, to, costs.getSelection());
    } else {
      renderSingleProject(body, project, from, to, costs.getSelection());
    }
  }

  [projectSelect, groupBySelect].forEach((input) => input.addEventListener('change', refresh));

  // Always a project-level report — the Provisional/Verified Revenue and
  // full cost breakdown only exist at project granularity (see the Fixed
  // Constraint note above renderGroupedTable), so this ignores whatever
  // Group By is currently on screen and reports by project regardless.
  printBtn.addEventListener('click', () => {
    const project = projectSelect.value;
    const from = fromInput.value;
    const to = toInput.value;
    const stats = project === 'all'
      ? projectNames().map((p) => computeProjectStats(p, from, to, costs.getSelection()))
      : [computeProjectStats(project, from, to, costs.getSelection())];
    printProfitabilityReport(stats, { from, to, projectLabel: project === 'all' ? 'All Projects' : project });
  });

  refresh();
}

function renderAllProjects(body, from, to, costSelection) {
  const stats = projectNames().map((p) => computeProjectStats(p, from, to, costSelection));
  const company = companyWideStats(from, to, costSelection);

  const grandStatsGrid = el('div', { class: 'stats-grid' }, [
    statCard({ label: 'Operations Profit', value: formatCurrency(stats.reduce((a,s)=>a+s.opsProfit,0)) }),
    statCard({ label: 'Verified Profit', value: formatCurrency(company.profit), tone: company.profit >= 0 ? 'good' : 'critical' }),
    statCard({ label: 'Total Profit', value: formatCurrency(stats.reduce((a,s)=>a+s.totalProfit,0)) }),
    statCard({ label: 'Owned-Dozer Internal Rental', value: formatCurrency(company.ownedDozerRental), hint: 'Not external cash — money the company pays itself for owned-fleet use' }),
    statCard({ label: 'Grand Profit', value: formatCurrency(company.grandProfit), tone: company.grandProfit >= 0 ? 'good' : 'critical', hint: 'Reported Profit + Owned-Dozer Internal Rental' }),
  ]);
  body.appendChild(grandStatsGrid);

  const chartContainer = el('div', { class: 'charts-grid charts-grid-1' });
  body.appendChild(chartContainer);
  renderBarChart(chartContainer, {
    title: 'Profit by Project',
    subtitle: 'Revenue minus dozer, diesel, logistics, and other tagged costs',
    bars: stats.map((s, i) => ({ label: s.project, value: s.profit, colorVar: CATEGORICAL_COLORS[i % CATEGORICAL_COLORS.length] })),
    formatValue: formatCurrency,
  });

  const tableContainer = el('div');
  body.appendChild(tableContainer);
  renderTable(tableContainer, {
    columns: [
      { key: 'project', label: 'Project' },
      { key: 'areaCleared', label: 'Area Cleared', render: (r) => `${r.areaCleared.toFixed(1)} ha` },
      { key: 'provisionalRevenue', label: 'Provisional Revenue', render: (r) => formatCurrency(r.provisionalRevenue) },
      { key: 'revenue', label: 'Verified Revenue', render: (r) => formatCurrency(r.revenue) },
      { key: 'dozerCost', label: 'Dozer Cost', render: (r) => formatCurrency(r.dozerCost) },
      { key: 'dieselCost', label: 'Diesel Cost', render: (r) => formatCurrency(r.dieselCost) },
      { key: 'operatorAllowanceCost', label: 'Operator Allowance', render: (r) => formatCurrency(r.operatorAllowanceCost) },
      { key: 'logisticsCost', label: 'Logistics Cost', render: (r) => formatCurrency(r.logisticsCost) },
      { key: 'lowbedCost', label: 'Lowbed / Mobilisation', render: (r) => formatCurrency(r.lowbedCost) },
      { key:'vehicleMaintenanceCost',label:'Vehicle maintenance',render:r=>formatCurrency(r.vehicleMaintenanceCost||0) },
      { key: 'otherCost', label: 'Other Cost', render: (r) => formatCurrency(r.otherCost) },
      { key: 'totalCost', label: 'Total Cost', render: (r) => formatCurrency(r.totalCost) },
      { key: 'opsProfit', label: 'Operations Profit', render: (r) => el('strong', { class: r.opsProfit >= 0 ? 'text-good' : 'text-critical' }, formatCurrency(r.opsProfit)) },
      { key: 'totalProfit', label: 'Total Profit', render: r=>formatCurrency(r.totalProfit) },
      { key: 'profit', label: 'Verified Profit', render: (r) => el('strong', { class: r.profit >= 0 ? 'text-good' : 'text-critical' }, formatCurrency(r.profit)) },
      { key: 'margin', label: 'Margin', render: (r) => (r.margin === null ? '—' : `${r.margin.toFixed(0)}%`) },
      { key: 'revenuePerHa', label: 'Revenue / ha', render: (r) => formatMaybe(r.revenuePerHa) },
    ],
    rows: stats,
    emptyText: 'No projects to show.',
  });

}

// Operations Profit / Machine Recovery / Total Profit exactly as the Daily
// Operations Dashboards report them (rules in dashboardBasis.js), for the part
// of the selected range on/after DASHBOARD_BASIS_FROM, with a day-by-day table
// that reconciles to each day's dashboard.
function renderDashboardBasis(body, project, from, to, costSelection) {
  const effFrom = from && from > DASHBOARD_BASIS_FROM ? from : DASHBOARD_BASIS_FROM;
  const dates = [...new Set(store.get('operations')
    .filter((o) => o.siteName === project && dateInRange(o.date, effFrom, to))
    .map((o) => o.date))].sort();
  const s = computeProjectStats(project, effFrom, to, costSelection);
  for (const row of s.logisticsRegister.rows.filter(r=>r.counted)) if(!dates.includes(row.date)) dates.push(row.date);
  for(const row of s.vehicleMaintenanceRows||[])if(!dates.includes(row.date))dates.push(row.date);
  dates.sort();
  if (!dates.length) return;
  const days = dates.map((d) => ({ date: d, ...computeProjectStats(project, d, d, costSelection) }));
  const neg = (v) => (v >= 0 ? 'text-good' : 'text-critical');
  const money = (v) => el('span', { class: neg(v) }, formatCurrency(v));

  body.appendChild(el('h3', { class: 'subsection-title' }, `Operations Profitability — Daily Dashboard Basis (${formatDate(dates[0])} – ${formatDate(dates[dates.length - 1])})`));
  body.appendChild(el('div', { class: 'stats-grid' }, [
    statCard({ label: 'Revenue (Ha × contract rate)', value: formatCurrency(s.provisionalRevenue), tone: 'good' }),
    statCard({ label: 'Total Cost', value: formatCurrency(s.totalCost), tone: 'critical' }),
    statCard({ label: 'Operations Profit', value: formatCurrency(s.opsProfit), tone: s.opsProfit >= 0 ? 'good' : 'critical' }),
    statCard({ label: 'Total Profit (Ops + Net M/c Recovered)', value: formatCurrency(s.totalProfit), tone: s.totalProfit >= 0 ? 'good' : 'critical' }),
  ]));

  const lines = [
    ['Revenue', s.provisionalRevenue, `${s.areaCleared.toFixed(1)} ha × contract rate`],
    ['Diesel Cost', s.dieselCost, `${s.fuelUsed.toLocaleString()} L used × diesel price`],
    ['Logistics', s.logisticsCost, 'Staff/diesel transport, bike fuel, and hotel/accommodation and bike/Tacoma repairs and servicing; excludes lowbed'],
    ['Vehicle maintenance', s.vehicleMaintenanceCost || 0, 'Approved repairs assigned to this project; payments are not a second cost'],
    ['Manual Operations', s.manualOperationsCost || 0, 'Root picking, cross cutting and manual fieldwork; dated incurred costs'],
    ['Operator Allowance', s.operatorAllowanceCost, 'Owned EMG fleet: day rate per 8 hrs (₦50,000 on Sundays)'],
    ['Supervisor Sunday Allowance', s.supervisorSundayAllowance, SUNDAY_BONUS_BASIS_TEXT],
    ['Dozer Cost — Owned', s.dozerOwned, OWNED_RENTAL_COST_BASIS_TEXT],
    ['Dozer Cost — Rented', s.dozerRented, RENTED_RENTAL_COST_BASIS_TEXT],
    ['Dozer Cost — Partnership', s.dozerPartnership, 'Hours × hourly rate'],
    ['PMS — Tacoma', s.pmsTacoma, 'PMS collected at the station'],
    ['PMS cost', s.pmsCost, 'PMS purchases charged to the selected period'],
  ];
  const lineRows = lines.map(([label, amount, basis]) => el('tr', {}, [el('td', {}, label), el('td', {}, formatCurrency(amount)), el('td', {}, basis)]));
  lineRows.push(el('tr', { class: 'row-cumulative' }, [el('td', {}, el('strong', {}, 'Operations Profit')), el('td', {}, el('strong', {}, money(s.opsProfit))), el('td', {}, 'Revenue less all costs above')]));
  body.appendChild(el('div', { class: 'table-wrap' }, [el('table', { class: 'data-table' }, [
    el('thead', {}, [el('tr', {}, [el('th', {}, 'Line'), el('th', {}, 'Amount'), el('th', {}, 'Basis')])]),
    el('tbody', {}, lineRows),
  ])]));

  if(s.vehicleMaintenanceRows?.length){
    const detail=el('details',{},[el('summary',{},'Vehicle maintenance — cost sources')]);
    const table=el('div');detail.append(table);body.append(detail);
    renderTable(table,{columns:[
      {key:'date',label:'Cost date',render:r=>formatDate(r.date)},
      {key:'source',label:'Reference'},
      {key:'description',label:'Repair',wrap:true},
      {key:'kind',label:'Source'},
      {key:'amount',label:'Cost',render:r=>formatCurrency(r.amount)},
    ],rows:s.vehicleMaintenanceRows});
  }

  const transportDetails = el('details', {}, [el('summary', {}, 'Logistics cost register — actuals, estimates and reconciliation')]);
  transportDetails.append(el('p', {}, formatCurrency(s.logisticsRegister.actualTotal) + ' actual · ' +
    formatCurrency(s.logisticsRegister.estimateTotal) + ' estimated · ' + s.logisticsRegister.reviewCount + ' item(s) to review'));
  const transportTable = el('div'); transportDetails.append(transportTable);
  renderTable(transportTable, { columns: [
    {key:'date',label:'Date incurred',render:r=>formatDate(r.date)}, {key:'component',label:'Component'},
    {key:'source',label:'Source'}, {key:'ref',label:'Cost reference',wrap:true}, {key:'status',label:'Basis / status'},
    {key:'amount',label:'Amount',render:r=>formatCurrency(r.amount)},
    {key:'counted',label:'Included',render:r=>r.counted?'Yes':'No'}, {key:'note',label:'Explanation',wrap:true},
  ], rows:s.logisticsRegister.rows, emptyText:'No logistics cost records for this period.' });
  for(const issue of s.logisticsRegister.issues) transportDetails.append(el('p', {}, issue.source+' · '+issue.note));
  body.append(transportDetails);

  body.appendChild(el('h4', { class: 'subsection-title' }, 'Machine Recovery and Total Profit'));
  body.appendChild(el('div', { class: 'table-wrap' }, [el('table', { class: 'data-table' }, [
    el('tbody', {}, [
      el('tr', {}, [el('td', {}, 'Operations Profit'), el('td', {}, money(s.opsProfit))]),
      el('tr', {}, [el('td', {}, 'M/c Recovered (Company dozers, cost avoided vs. renting)'), el('td', {}, formatCurrency(s.mcRecovered))]),
      el('tr', {}, [el('td', {}, 'Maintenance Incurred (Approved/Paid repairs, maintenance PMS)'), el('td', {}, `-${formatCurrency(s.maintenanceIncurred)}`)]),
      el('tr', { class: 'row-cumulative' }, [el('td', {}, el('strong', {}, 'Net M/c Recovered')), el('td', {}, el('strong', {}, money(s.netMcRecovered)))]),
      el('tr', { class: 'row-cumulative' }, [el('td', {}, el('strong', {}, 'Total Profit')), el('td', {}, el('strong', {}, money(s.totalProfit)))]),
    ]),
  ])]));

  body.appendChild(el('h4', { class: 'subsection-title' }, 'Day by Day'));
  const dayRows = days.map((d) => el('tr', {}, [
    el('td', {}, formatDate(d.date)),
    el('td', {}, d.areaCleared.toFixed(1)),
    el('td', {}, formatCurrency(d.provisionalRevenue)),
    el('td', {}, formatCurrency(d.totalCost)),
    el('td', {}, money(d.opsProfit)),
    el('td', {}, formatCurrency(d.mcRecovered)),
    el('td', {}, formatCurrency(d.maintenanceIncurred)),
    el('td', {}, money(d.totalProfit)),
  ]));
  dayRows.push(el('tr', { class: 'row-cumulative' }, [
    el('td', {}, el('strong', {}, 'Cumulative')),
    el('td', {}, el('strong', {}, s.areaCleared.toFixed(1))),
    el('td', {}, el('strong', {}, formatCurrency(s.provisionalRevenue))),
    el('td', {}, el('strong', {}, formatCurrency(s.totalCost))),
    el('td', {}, el('strong', {}, money(s.opsProfit))),
    el('td', {}, el('strong', {}, formatCurrency(s.mcRecovered))),
    el('td', {}, el('strong', {}, formatCurrency(s.maintenanceIncurred))),
    el('td', {}, el('strong', {}, money(s.totalProfit))),
  ]));
  body.appendChild(el('div', { class: 'table-wrap' }, [el('table', { class: 'data-table' }, [
    el('thead', {}, [el('tr', {}, ['Date', 'Ha', 'Revenue', 'Total Cost', 'Operations Profit', 'M/c Recovered', 'Maintenance', 'Total Profit'].map((h) => el('th', {}, h)))]),
    el('tbody', {}, dayRows),
  ])]));
}

function renderSingleProject(body, project, from, to, costSelection) {
  const s = computeProjectStats(project, from, to, costSelection);

  const statsGrid = el('div', { class: 'stats-grid' }, [
    statCard({ label: 'Area Cleared', value: `${s.areaCleared.toFixed(1)} ha` }),
    statCard({ label: 'Provisional Revenue', value: formatCurrency(s.provisionalRevenue), tone: 'good', hint: 'From submitted Daily Operations reports, whether invoiced yet or not' }),
    statCard({ label: 'Verified Revenue', value: formatCurrency(s.revenue), tone: 'good' }),
    statCard({ label: 'Total Cost', value: formatCurrency(s.totalCost), tone: 'critical' }),
    statCard({ label: 'Operations Profit', value: formatCurrency(s.opsProfit), tone: s.opsProfit >= 0 ? 'good' : 'critical', hint: 'Provisional Revenue minus Total Cost — the figure the Daily Dashboards report' }),
    statCard({ label: 'Total Profit', value: formatCurrency(s.totalProfit), hint: 'Operations Profit plus included net machine recovery' }),
    statCard({ label: 'Ops Margin', value: s.provisionalRevenue ? `${((s.opsProfit / s.provisionalRevenue) * 100).toFixed(0)}%` : '—' }),
    statCard({ label: 'Verified Profit', value: formatCurrency(s.profit), tone: s.profit >= 0 ? 'good' : 'critical', hint: 'Invoiced (verified) revenue minus Total Cost' }),
    statCard({ label: 'Verified Margin', value: s.margin === null ? '—' : `${s.margin.toFixed(0)}%` }),
    statCard({ label: 'Verified Revenue / ha', value: formatMaybe(s.revenuePerHa) }),
    statCard({ label: 'Cost / ha', value: formatMaybe(s.costPerHa) }),
    statCard({ label: 'Diesel Used', value: `${s.fuelUsed.toLocaleString()} L` }),
    statCard({ label: 'Operator Allowance', value: formatCurrency(s.operatorAllowanceCost) }),
  ]);
  body.appendChild(statsGrid);

  const chartContainer = el('div', { class: 'charts-grid charts-grid-1' });
  body.appendChild(chartContainer);
  renderBarChart(chartContainer, {
    title: 'Cost Breakdown',
    subtitle: project,
    bars: [
      { label: 'Dozer', value: s.dozerCost, colorVar: CATEGORICAL_COLORS[0] },
      { label: 'Diesel', value: s.dieselCost, colorVar: CATEGORICAL_COLORS[1] },
      { label: 'Operator Allowance', value: s.operatorAllowanceCost, colorVar: CATEGORICAL_COLORS[2] },
      { label: 'Logistics', value: s.logisticsCost, colorVar: CATEGORICAL_COLORS[3] },
      { label: 'Vehicle maintenance', value: s.vehicleMaintenanceCost || 0, colorVar: CATEGORICAL_COLORS[4] },
      { label: 'Other', value: s.otherCost, colorVar: CATEGORICAL_COLORS[4] },
      { label: 'PMS', value: s.pmsCost, colorVar: CATEGORICAL_COLORS[5 % CATEGORICAL_COLORS.length] },
    ],
    formatValue: formatCurrency,
  });

  renderDashboardBasis(body, project, from, to, costSelection);


  body.appendChild(el('h3', { class: 'subsection-title' }, 'Weekly Productivity'));
  const { target, rows: weeklyRows } = computeWeeklyProductivity(project, from, to);
  if (!target) {
    body.appendChild(el('p', { class: 'section-subtitle' }, 'Set an "Expected Rate/Day (Ha)" on this project (Projects → Edit Project) to track weekly area cleared against a target pace.'));
  } else {
    body.appendChild(el('p', { class: 'section-subtitle' }, `Target: ${target} ha/day x 7 = ${(target * 7).toFixed(1)} ha/week. Only Ha-unit operation types (Felling, Stacking, Direct Stacking, Root Picking, Bonding) count toward this.`));
    const weeklyContainer = el('div');
    body.appendChild(weeklyContainer);
    renderTable(weeklyContainer, {
      columns: [
        { key: 'label', label: 'Week' },
        { key: 'actual', label: 'Actual Cleared', render: (r) => `${r.actual.toFixed(1)} ha` },
        { key: 'target', label: 'Target', render: (r) => `${r.target.toFixed(1)} ha` },
        { key: 'variance', label: 'Variance', render: (r) => el('strong', { class: r.variance >= 0 ? 'text-good' : 'text-critical' }, `${r.variance >= 0 ? '+' : ''}${r.variance.toFixed(1)} ha`) },
      ],
      rows: weeklyRows,
      emptyText: 'No Ha-unit operations logged for this project in this period yet.',
    });
  }
}
