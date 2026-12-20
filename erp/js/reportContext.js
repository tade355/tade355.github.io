import { todayISOString } from './dateUtils.js';
// Builds the `ctx` object the pure report/dashboard builders work from, out of
// the live ERP store.
import { store } from './store.js';
import { dozerRatesAsOf, hourlyRateAsOf, dieselRateAsOf, projectRateAsOf } from './rateHistory.js';
import { operatorAllowanceForRows, isOwnedOperatorAllowancePaymentFor } from './ownedOperatorAllowance.js';
import { netPay as dozerPayrollNetPay, liveBalanceOwed } from './views/dozerPayroll.js';
import { netPay as payrollNetPay } from './views/payroll.js';
import { computeProjectStats } from './views/profitability.js';
import { stationBalances } from './views/fuelCredit.js';
import { getCurrentTier, getCurrentUser, getCurrentUserId, getAssignedProject } from './session.js';
import { buildDailyDashboard } from './dailyDashboardData.js';
import { DASHBOARD_BASIS_FROM } from './rules.js';

// The Daily Operations Dashboard data for one project and day, built from the live
// store. The Daily Operations Dashboard and the main Dashboard both call this, so
// they apply the same rules (rules.js) to the same records.
export function dailyDashboardFor(project, date, since = DASHBOARD_BASIS_FROM, costSelection) {
  return buildDailyDashboard({ ...liveContext(project,{costSelection}), project, date, since: since <= date ? since : date });
}

// The dashboard is deliberately scoped before it is rendered. Operators see
// only their own reported work and dozer; supervisors see their project; the
// maintenance manager sees all dozer/maintenance status but no money panels.
export function dailyDashboardForCurrentUser(project, date, since = DASHBOARD_BASIS_FROM, costSelection) {
  const user = getCurrentUser() || {};
  const tier = getCurrentTier();
  const role = String(user.role || '').toLowerCase();
  const maintenance = /maintenance|mechanical|fleet manager/.test(role);
  const ctx = liveContext(project,{costSelection});
  if (tier === 'Admin' || tier === 'Accounts') return buildDailyDashboard({ ...ctx, project, date, since: since <= date ? since : date });
  if (maintenance) return buildDailyDashboard({ ...ctx, project, date, since: since <= date ? since : date, operations: ctx.operations, employees: ctx.employees });
  const assignedProject = getAssignedProject();
  const own = ctx.operations.filter((o) => o.operatorId === getCurrentUserId() || o.supervisorId === getCurrentUserId());
  const scoped = tier === 'Supervisor'
    ? ctx.operations.filter((o) => assignedProject && o.siteName === assignedProject)
    : own;
  const scopedProject = tier === 'Supervisor' && assignedProject ? assignedProject : project;
  return buildDailyDashboard({ ...ctx, project: scopedProject, operations: scoped, employees: ctx.employees.filter((e) => e.id === getCurrentUserId() || (assignedProject && e.assignedProject === assignedProject)), fundRequests: [], fuelWorkflows: [], expenses: [], fuelCreditCollections: [], fuelCreditPayments: [], dieselReceipts: [], dieselStockCounts: [], invoices: [], purchaseOrders: [], loans: [], invoicePayments: [], scopedView: true, date, since: since <= date ? since : date });
}

export const CONTENT_COLLECTIONS=['noticeBoardPosts','trainingPrograms'];
export function liveContext(project,{includeContent=false,costSelection}={}) {
  return {
    project, costSelection,
    today: todayISOString(),
    machineStatusReports: store.get('machineStatusReports'),
    fuelWorkflows: store.get('fuelWorkflows'),
    operations: store.get('operations'),
    inventory: store.get('inventory'),
    employees: store.get('employees'),
    distributions: store.get('dieselSiteDistributions'),
    dieselReceipts: store.get('dieselReceipts'),
    fuelCreditCollections: store.get('fuelCreditCollections').map(c=>c.workflowId?{...c,litres:c.deliveredLitres??c.litres}:c),
    fuelCreditPayments: store.get('fuelCreditPayments'),
    fundRequests: store.get('fundRequests'),
    expenses: store.get('expenses'),
    maintenanceLogs: store.get('maintenanceLogs'),
    projects: store.get('projects'),
    invoices: store.get('invoices'),
    customers: store.get('customers'),
    suppliers: store.get('suppliers'),
    purchaseOrders: store.get('purchaseOrders'),
    loans: store.get('loans'),
    leaveRequests: store.get('leaveRequests'),
    assets: store.get('assets'),
    invoicePayments: store.get('invoicePayments'),
    fundRequestPayments: store.get('fundRequestPayments'),
    fuelingVouchers: store.get('fuelingVouchers'),
    ...(includeContent?Object.fromEntries(CONTENT_COLLECTIONS.map(key=>[key,store.get(key)])):{}),
    tier: getCurrentTier(),
    // Staff records are HR data: only Admin accounts can open them in the ERP.
    canViewStaffRecords: getCurrentTier() === 'Admin',
    dieselStockCounts: store.get('dieselStockCounts'),
    dozerRatesAsOf,
    hourlyRateAsOf,
    dieselRateAsOf: (date, site = project) => dieselRateAsOf(date, site),
    projectRateAsOf,
    operatorAllowanceForRows,
    statsFor: (from, to) => {
      if (project !== 'all') return computeProjectStats(project, from, to);
      const names = [...new Set(store.get('projects').map((p) => p.name).filter(Boolean))];
      const rows = names.map((name) => computeProjectStats(name, from, to));
      const merged = { project: 'all' };
      const keys = new Set(rows.flatMap((row) => Object.keys(row)));
      keys.forEach((key) => {
        const values = rows.map((row) => row[key]);
        if (values.every((value) => typeof value === 'number')) merged[key] = values.reduce((sum, value) => sum + value, 0);
        else if (values.every((value) => typeof value === 'boolean')) merged[key] = values.some(Boolean);
      });
      merged.vehicleMaintenanceRows=rows.flatMap(row=>row.vehicleMaintenanceRows||[]);
      const registers=rows.map(row=>row.logisticsRegister).filter(Boolean);
      merged.logisticsRegister={
        rows:registers.flatMap(r=>r.rows), issues:registers.flatMap(r=>r.issues),
        actualTotal:registers.reduce((s,r)=>s+r.actualTotal,0),
        estimateTotal:registers.reduce((s,r)=>s+r.estimateTotal,0),
        reviewCount:registers.reduce((s,r)=>s+r.reviewCount,0),
      };
      return merged;
    },
    stationBalance: stationBalances().reduce((s, st) => s + Math.max(0, st.balance), 0),
  };
}

// The ctx personHistory.js works from. Lighter than liveContext (no project
// stats or station balances); the money rules are the same functions the
// Operator Allowance and Payroll tabs use, handed in so personHistory.js stays pure.
export function personHistoryContext() {
  return {
    employees: store.get('employees'),
    operations: store.get('operations'),
    fundRequests: store.get('fundRequests'),
    maintenanceLogs: store.get('maintenanceLogs'),
    expenses: store.get('expenses'),
    dozerPayrollRuns: store.get('dozerPayrollRuns'),
    payrollRuns: store.get('payrollRuns'),
    operatorAllowanceForRows,
    isAllowancePaymentFor: isOwnedOperatorAllowancePaymentFor,
    dozerLineNetPay: dozerPayrollNetPay,
    payrollLineNetPay: payrollNetPay,
    dozerBalanceOwed: liveBalanceOwed,
  };
}

