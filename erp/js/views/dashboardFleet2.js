import { renderOperatorDashboard } from './operatorDashboard.js';
import { isOperatorAccount } from '../operatorPortalData.js';
import { store } from '../store.js';
import { formatCurrency, formatDate, invoiceTotal, monthKey, monthLabel, el, ico } from '../utils.js';
import { ICONS } from '../icons.js';
import { allDieselReceipts } from '../dieselSupplyStore.js';
import { todayISOString, addDays, lastNDayKeys, lastNMonthKeys, monthBounds } from '../dateUtils.js';
import { amountOutstanding } from '../invoicePayments.js';
import { amountOutstanding as loanAmountOutstanding, agingDays as loanAgingDays } from '../loanPayments.js';
import { statCard, sectionHeader } from '../ui.js';
import { renderBarChart, renderLineChart, renderMultiLineChart, CATEGORICAL_COLORS } from '../charts.js';
import { isHaOperationType } from '../constants.js';
import { fleetItems, serviceStatusFor, equipmentUnderRepair, reportedFleetStatusFor } from './fleet.js';
import { stationBalances } from './fuelCredit.js';
import { ownerSettlementBalances } from './dozerRentPayments.js';
import { projectNames, computeProjectStats, companyWideStats } from './profitability.js';
import { getCurrentUser } from '../session.js';
import { dailyDashboardFor } from '../reportContext.js';
import { selectableProjects } from '../selectionOptions.js';
import { siteFuelIssues } from '../fuelLedger.js';
import { buildAttention } from '../attention.js';
import { DASHBOARD_BASIS_FROM } from '../rules.js';

// `invert` flips which direction counts as "good" — e.g. Expenses rising
// is bad, so invert: true there, while Revenue rising is good by default.
// `periodLabel` names what "current" is being compared against (e.g.
// "last month", "yesterday") so this one function serves both the
// monthly and daily KPI rows.
function trendFor(current, previous, { invert = false, periodLabel = 'last month' } = {}) {
  if (!previous && !current) return { direction: 'flat', label: `No activity vs ${periodLabel}`, tone: 'neutral' };
  if (!previous) return { direction: 'up', label: `New vs ${periodLabel}`, tone: invert ? 'warning' : 'good' };
  const diffPct = ((current - previous) / Math.abs(previous)) * 100;
  if (Math.abs(diffPct) < 0.5) return { direction: 'flat', label: `Flat vs ${periodLabel}`, tone: 'neutral' };
  const direction = diffPct > 0 ? 'up' : 'down';
  const isGood = (direction === 'up') !== invert;
  return { direction, label: `${diffPct > 0 ? '+' : ''}${diffPct.toFixed(0)}% vs ${periodLabel}`, tone: isGood ? 'good' : 'warning' };
}

function leaderboardCard(title, subtitle, rows, emptyText) {
  const card = el('div', { class: 'leaderboard-card' }, [
    el('h3', {}, title),
    el('p', { class: 'chart-subtitle' }, subtitle),
  ]);
  if (!rows.length) {
    card.appendChild(el('p', { class: 'leaderboard-empty' }, emptyText));
    return card;
  }
  rows.forEach((r, i) => {
    card.appendChild(el('div', { class: 'leaderboard-row' }, [
      el('span', { class: 'leaderboard-rank' }, String(i + 1)),
      el('span', { class: 'leaderboard-name' }, r.name),
      r.meta ? el('span', { class: 'leaderboard-meta' }, r.meta) : null,
      el('span', { class: 'leaderboard-value' }, r.value),
    ]));
  });
  return card;
}

// The viewed day's real events, ordered by actual time-of-day where one
// exists (Daily Operations' Time Resumed/Time Closed), with date-only
// records (diesel receipts, maintenance logs — no time-of-day field)
// listed after, rather than inventing a false timestamp for them.
function buildDayTimeline(dayISO, daysOps) {
  const timed = [];
  const untimed = [];

  daysOps.forEach((o) => {
    if (o.timeResumed) timed.push({ time: o.timeResumed, icon: 'play', text: `Machine Started — ${o.equipment}`, meta: o.siteName });
    if (o.timeClosed) timed.push({ time: o.timeClosed, icon: 'stop', text: `Work Closed — ${o.equipment}`, meta: o.siteName });
    if (!o.timeResumed && !o.timeClosed) untimed.push({ icon: 'documents', text: `Report Submitted — ${o.equipment}`, meta: o.siteName });
  });
  allDieselReceipts().filter((r) => r.date === dayISO).forEach((r) => {
    untimed.push({ icon: 'fuelCan', text: `Diesel Delivered — ${(r.litres || 0).toLocaleString()} L`, meta: r.station || r.project || 'Company-wide' });
  });
  store.get('maintenanceLogs').filter((m) => m.date === dayISO).forEach((m) => {
    untimed.push({ icon: 'wrench', text: `${m.type} — ${m.equipment}`, meta: m.status });
  });

  timed.sort((a, b) => (a.time < b.time ? -1 : 1));
  return [...timed, ...untimed];
}

export function renderDashboard(container) {
  if (isOperatorAccount(getCurrentUser())) return renderOperatorDashboard(container);
  container.innerHTML = '';

  const realTodayISO = todayISOString();

  // Date-nav bar — lets the whole dashboard be re-pointed at any past day
  // ("yesterday", "the day before", etc.) instead of always showing today.
  const navBar = el('div', { class: 'filter-bar' });
  const dateInput = el('input', { type: 'date', max: realTodayISO });
  const prevBtn = el('button', { type: 'button', class: 'btn btn-ghost' }, [ico('chevronLeft'), 'Prev day']);
  const nextBtn = el('button', { type: 'button', class: 'btn btn-ghost' }, ['Next day', ico('chevronRight')]);
  const todayBtn = el('button', { type: 'button', class: 'btn btn-ghost' }, 'Today');
  navBar.appendChild(el('label', { class: 'filter-field' }, [el('span', {}, 'Viewing'), dateInput]));
  navBar.appendChild(el('div', { class: 'seg', role: 'group', 'aria-label': 'Change day' }, [prevBtn, todayBtn, nextBtn]));
  navBar.appendChild(el('div', { class: 'filter-actions-inline' }, [el('a', { class: 'btn btn-primary', href: '#/dailyDashboard' }, ['Daily Operations Dashboard', ico('chevronRight')])]));
  container.appendChild(navBar);

  const body = el('div');
  container.appendChild(body);

  prevBtn.addEventListener('click', () => refresh(addDays(dateInput.value || realTodayISO, -1)));
  nextBtn.addEventListener('click', () => refresh(addDays(dateInput.value || realTodayISO, 1)));
  todayBtn.addEventListener('click', () => refresh(realTodayISO));
  dateInput.addEventListener('change', () => refresh(dateInput.value || realTodayISO));

  function refresh(viewDateISO) {
    dateInput.value = viewDateISO;
    nextBtn.disabled = viewDateISO >= realTodayISO;
    const isToday = viewDateISO === realTodayISO;
    const dayLabel = isToday ? 'Today' : formatDate(viewDateISO);

    body.innerHTML = '';

    const employees = store.get('employees');
    const inventory = store.get('inventory');
    const invoices = store.get('invoices');
    const expenses = store.get('expenses');
    const operations = store.get('operations');

    const months = lastNMonthKeys(6, viewDateISO);
    const currentMonthKey = months[5];

    const lowStock = inventory.filter((i) => i.quantity <= i.reorderLevel);
    const outOfStock = inventory.filter((i) => i.quantity <= 0);
    // status !== 'Paid' (not just === 'Unpaid') so Partially Paid invoices
    // still count as outstanding; unpaidTotal sums what's still owed on each
    // (amountOutstanding), not the full original invoice value, so a
    // partially paid invoice isn't counted as if nothing had been received.
    const unpaid = invoices.filter((i) => i.status !== 'Paid');
    const unpaidTotal = unpaid.reduce((sum, i) => sum + amountOutstanding(i), 0);

    const overdueLoans = store.get('loans').filter((l) => loanAgingDays(l) !== null);
    const overdueLoansTotal = overdueLoans.reduce((sum, l) => sum + loanAmountOutstanding(l), 0);

    const areaForMonth = (key) => operations.filter((o) => monthKey(o.date) === key && isHaOperationType(o.operationType)).reduce((sum, o) => sum + o.quantity, 0);
    const revenueForMonth = (key) => invoices.filter((inv) => monthKey(inv.date) === key).reduce((sum, inv) => sum + invoiceTotal(inv), 0);

    // Revenue vs Cost vs Profit — company-wide, all projects, reusing the
    // exact same per-project cost/revenue logic as Operation Profitability
    // so this never drifts out of sync with that page's numbers.
    const projects = projectNames();
    const monthlyStats = months.map((key) => {
      const { from, to } = monthBounds(key);
      const perProject = projects.map((p) => computeProjectStats(p, from, to));
      return {
        key,
        label: monthLabel(key),
        revenue: perProject.reduce((sum, s) => sum + s.revenue, 0),
        cost: perProject.reduce((sum, s) => sum + s.totalCost, 0),
        profit: perProject.reduce((sum, s) => sum + s.profit, 0),
      };
    });
    // The viewed day vs the 7 days before it — the Executive Command
    // Centre's headline numbers, all same-day and all real (companyWideStats
    // already exists, built for the Loan Portfolio's company-wide interest
    // calc, reused here at a one-day window instead of a month/period one).
    const last7Days = lastNDayKeys(7, viewDateISO);
    const viewISO = last7Days[6];
    const dailyStats = last7Days.map((day) => ({ day, ...companyWideStats(day, day) }));
    const viewStats = dailyStats[6];
    const prevDayStats = dailyStats[5];
    const daysOps = operations.filter((o) => o.date === viewISO);
    const dailyDiesel = last7Days.map((day) => operations.filter((o) => o.date === day).reduce((sum, o) => sum + (o.fuelUsed || 0), 0));
    const dailyHectares = last7Days.map((day) => operations.filter((o) => o.date === day && isHaOperationType(o.operationType)).reduce((sum, o) => sum + o.quantity, 0));
    const viewDiesel = dailyDiesel[6];
    const viewHectares = dailyHectares[6];
    // ROI here means Tentative Profit ÷ Cost for the day — a return-on-
    // operating-spend proxy, not the finance-textbook return-on-capital-
    // employed (capital expenditure per machine isn't tracked in this system).
    const viewROI = viewStats.totalCost ? (viewStats.tentativeProfit / viewStats.totalCost) * 100 : null;
    const prevDayROI = prevDayStats.totalCost ? (prevDayStats.tentativeProfit / prevDayStats.totalCost) * 100 : null;

    // Use the same dated machine reports as the Fleet Roster. Unreported
    // machines are excluded from the availability rate, not assumed active.
    const dozers = fleetItems();
    const fleetStatuses = dozers.map((item) => reportedFleetStatusFor(item, viewDateISO)?.status || 'Unreported');
    const reportedFleetCount = fleetStatuses.filter((status) => status !== 'Unreported').length;
    const activeFleetCount = fleetStatuses.filter((status) => status === 'Active').length;
    const downFleetCount = fleetStatuses.filter((status) => status === 'Down').length;
    const maintenanceFleetCount = fleetStatuses.filter((status) => status === 'Under Maintenance').length;
    const machineAvailability = reportedFleetCount ? activeFleetCount / reportedFleetCount * 100 : null;
    const serviceStatuses = dozers.map((item) => serviceStatusFor(item).status);
    const overdueServiceCount = serviceStatuses.filter((status) => status === 'Overdue').length;
    const dueSoonServiceCount = serviceStatuses.filter((status) => status === 'Due Soon').length;

    // Approvals + money-owed signals — feed both the Outstanding Approvals
    // KPI and the Executive Alert Center below. Also a live/current
    // snapshot, same reasoning as fleet health above.
    const fuelCreditOwed = stationBalances().reduce((sum, s) => sum + Math.max(0, s.balance), 0);
    const ownerSettlementsOwed = ownerSettlementBalances().reduce((sum, s) => sum + Math.max(0, s.balance), 0);
    const pendingFundRequests = store.get('fundRequests').filter((r) => r.status === 'Pending').length;
    const pendingLeave = store.get('leaveRequests').filter((r) => r.status === 'Pending').length;
    const pendingVouchers = store.get('fuelingVouchers').filter((r) => r.status === 'Pending Approval').length;
    // How long each pending approval has been waiting, rolled up as today / 1 day / 2 days / 3+ days.
    const waitingDays = (iso) => (iso ? Math.max(0, Math.round((Date.parse(`${realTodayISO}T00:00:00Z`) - Date.parse(`${String(iso).slice(0, 10)}T00:00:00Z`)) / 86400000)) : 0);
    const pendingDates = [
      ...store.get('fundRequests').filter((r) => r.status === 'Pending').map((r) => r.date),
      ...store.get('leaveRequests').filter((r) => r.status === 'Pending').map((r) => r.createdAt || r.startDate || r.date),
      ...store.get('fuelingVouchers').filter((r) => r.status === 'Pending Approval').map((r) => r.date),
    ];
    const approvalAge = { today: 0, d1: 0, d2: 0, d3: 0 };
    pendingDates.forEach((d) => { const n = waitingDays(d); if (n >= 3) approvalAge.d3 += 1; else if (n === 2) approvalAge.d2 += 1; else if (n === 1) approvalAge.d1 += 1; else approvalAge.today += 1; });
    const approvalAgeText = `Waiting 3+ days: ${approvalAge.d3} � 2 days: ${approvalAge.d2} � 1 day: ${approvalAge.d1} � today: ${approvalAge.today}`;
    const lastBackup = store.getLastBackupAt();

    // Greeting — a personal, time-of-day touch only makes sense when the
    // viewed day is actually today; a past day gets a plain "Viewing"
    // header instead of a fabricated "Good morning" for a day already over.
    const user = getCurrentUser();
    const firstName = (user?.name || '').split(' ')[0];
    const dateLabel = new Date(`${viewISO}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    let headerSubtitle;
    if (isToday) {
      const hour = new Date().getHours();
      const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
      headerSubtitle = `${greeting}${firstName ? ', ' + firstName : ''} — here's how Emagrims Ltd is doing today, ${dateLabel}.`;
    } else {
      headerSubtitle = `Viewing how Emagrims Ltd was doing on ${dateLabel}.`;
    }
    body.appendChild(sectionHeader('Dashboard', headerSubtitle));

    // Keep operational decisions first. A missing work report is unknown, not zero.
    const activeProjects = selectableProjects(store.get('projects'));
    const projectNamesToday = activeProjects.map((p) => p.name);
    const activeMachines = dozers.filter((item, index) => fleetStatuses[index] === 'Active');
    const idleCount = fleetStatuses.filter((status) => status === 'Idle').length;
    const unreportedCount = dozers.length - reportedFleetCount;
    const normalizedMachine = (name) => /^(BIG-001|BIG-01|BIG 01)$/i.test(String(name || '')) ? 'EMG-005' : name;
    const reportedMachines = new Set(daysOps.map((o) => normalizedMachine(o.equipment)));
    const activeReported = activeMachines.filter((item) => reportedMachines.has(item.name)).length;
    const missingReports = Math.max(0, activeMachines.length - activeReported);
    const hasWorkReports = daysOps.length > 0;
    const projectCoverage = activeProjects.map((p) => ({
      name: p.name,
      reported: daysOps.some((o) => o.siteName === p.name),
    }));
    const projectDashboards = projectNamesToday.map((name) => dailyDashboardFor(name, viewISO));
    const projectOnGround = projectDashboards.reduce((total, report) => total + (Number(report.diesel.onGround) || 0), 0);
    const hasPhysicalCount = projectDashboards.some((report) => report.diesel.onGroundDate);
    const suppliedToday = allDieselReceipts()
      .filter((receipt) => receipt.date === viewISO && projectNamesToday.includes(receipt.project))
      .reduce((total, receipt) => total + (Number(receipt.litres) || 0), 0);
    const issuedToday = siteFuelIssues(store.get('dieselSiteDistributions'), operations)
      .filter((issue) => issue.date === viewISO && projectNamesToday.includes(issue.project))
      .reduce((total, issue) => total + (Number(issue.litres) || 0), 0);
    const litres = (value) => Number(value).toLocaleString(undefined, { maximumFractionDigits: 1 });

    body.appendChild(el('h3', { class: 'subsection-title' }, 'Operations at a glance'));
    body.appendChild(el('div', { class: 'kpi-grid dashboard-priority-grid' }, [
      statCard({
        icon: 'documents', label: 'Daily work reports', value: `${activeReported} of ${activeMachines.length}`,
        hint: `${missingReports} active machine${missingReports === 1 ? '' : 's'} awaiting a work report · ${daysOps.length} report${daysOps.length === 1 ? '' : 's'} submitted`,
        tone: missingReports ? 'warning' : 'good', href: '#/operations',
      }),
      statCard({
        icon: 'leaf', label: 'Active projects', value: String(activeProjects.length),
        hint: projectCoverage.length ? projectCoverage.map((p) => `${p.name} · ${p.reported ? 'work reported' : 'awaiting work report'}`).join(' | ') : 'No active projects configured',
        href: '#/projects?tab=Projects',
      }),
      statCard({
        icon: 'gauge', label: 'Machine availability', value: machineAvailability === null ? '—' : `${machineAvailability.toFixed(0)}%`,
        hint: `${activeFleetCount} active · ${idleCount} idle · ${maintenanceFleetCount} under maintenance · ${unreportedCount} unreported (of ${dozers.length})`,
        tone: unreportedCount || (machineAvailability !== null && machineAvailability < 85) ? 'warning' : 'good',
        href: '#/fleet?tab=Roster',
      }),
      statCard({
        icon: 'leaf', label: `${dayLabel}'s hectares`,
        value: hasWorkReports ? `${viewHectares.toFixed(1)} ha` : 'Awaiting reports',
        hint: hasWorkReports && missingReports ? `Partial: ${missingReports} active machine${missingReports === 1 ? '' : 's'} awaiting reports` : undefined,
        href: '#/operations', sparkline: hasWorkReports ? dailyHectares : undefined,
      }),
      statCard({
        icon: 'fuelCan', label: 'Diesel accountability', value: `${litres(projectOnGround)} L on ground`,
        hint: `${litres(suppliedToday)} L supplied · ${litres(issuedToday)} L issued · ${hasPhysicalCount ? 'physical count recorded for at least one project' : 'provisional balance; physical count needed'}`,
        tone: projectOnGround < 0 ? 'warning' : undefined, href: '#/resourceManagement?tab=Diesel',
      }),
      statCard({
        icon: 'trendUp', label: `${dayLabel}'s profit (tentative)`,
        value: hasWorkReports ? formatCurrency(viewStats.tentativeProfit) : 'Awaiting reports',
        hint: hasWorkReports ? `Revenue ${formatCurrency(viewStats.provisionalRevenue)} − cost ${formatCurrency(viewStats.totalCost)}${missingReports ? ' · partial reports' : ''}` : 'Calculated when daily work reports arrive',
        href: '#/projects?tab=Projects',
      }),
    ]));

    body.appendChild(el('h3', { class: 'subsection-title' }, 'Finance and people'));
    body.appendChild(el('div', { class: 'kpi-grid dashboard-support-grid' }, [
      statCard({
        icon: 'banknote', label: `${dayLabel}'s revenue (tentative)`,
        value: hasWorkReports ? formatCurrency(viewStats.provisionalRevenue) : 'Awaiting reports',
        hint: hasWorkReports ? 'Submitted work × contract rate; not yet invoiced' : undefined,
        href: '#/projects',
      }),
      statCard({
        icon: 'wallet', label: `${dayLabel}'s cost`,
        value: hasWorkReports ? formatCurrency(viewStats.totalCost) : 'Awaiting reports',
        hint: hasWorkReports && missingReports ? 'May increase as reports arrive' : undefined,
        href: '#/accounting',
      }),
      statCard({
        icon: 'users', label: 'Active staff', value: String(employees.filter((e) => e.status === 'Active').length),
        hint: 'Employment status; attendance is tracked separately', href: '#/hr',
      }),
      // Only the CEO (EMP-28, the final approver) keeps this card; everyone
      // else sees pending approvals in the Admin corner or the Approvals screen.
      ...(getCurrentUser()?.id === 'EMP-28' ? [statCard({
        icon: 'clipboard', label: 'Approvals requiring action', value: String(pendingFundRequests + pendingLeave + pendingVouchers),
        tone: (pendingFundRequests + pendingLeave + pendingVouchers) ? 'warning' : 'good', hint: approvalAgeText, href: '#/fundRequests?tab=Approvals',
      })] : []),
    ]));

    // Executive Alert Center — every "watch this" signal, grouped by real
    // severity instead of one flat list, so the most urgent things are
    // never buried under routine approvals. These are all live/current
    // signals (fleet status, approvals, balances), so they stay "as of
    // now" regardless of which day is being viewed — only the "reports
    // submitted" info item below is scoped to the viewed day.
    const actionItems = [];
    if (overdueServiceCount) actionItems.push({ tone: 'critical', icon: 'wrench', text: `${overdueServiceCount} dozer${overdueServiceCount > 1 ? 's' : ''} overdue for service`, href: '#/fleet' });
    if (unpaid.length) actionItems.push({ corner: true, tone: 'critical', icon: 'receipt', text: `${unpaid.length} unpaid invoice${unpaid.length > 1 ? 's' : ''} — ${formatCurrency(unpaidTotal)} outstanding`, href: '#/sales' });
    if (overdueLoans.length) actionItems.push({ corner: true, tone: 'critical', icon: 'bank', text: `${overdueLoans.length} loan repayment${overdueLoans.length > 1 ? 's' : ''} overdue — ${formatCurrency(overdueLoansTotal)} outstanding`, href: '#/accounting' });
    if (outOfStock.length) actionItems.push({ tone: 'critical', icon: 'bag', text: `${outOfStock.length} item${outOfStock.length > 1 ? 's' : ''} out of stock`, href: '#/fleet' });
    if (lowStock.length - outOfStock.length > 0) actionItems.push({ tone: 'warning', icon: 'bag', text: `${lowStock.length - outOfStock.length} item${lowStock.length - outOfStock.length > 1 ? 's' : ''} at or below reorder level`, href: '#/fleet' });
    if (downFleetCount) actionItems.push({ tone: 'warning', icon: 'alert', text: `${downFleetCount} dozer${downFleetCount > 1 ? 's' : ''} down or under maintenance`, href: '#/fleet' });
    if (dueSoonServiceCount) actionItems.push({ tone: 'warning', icon: 'wrench', text: `${dueSoonServiceCount} dozer${dueSoonServiceCount > 1 ? 's' : ''} due soon for service`, href: '#/fleet' });
    if (fuelCreditOwed) actionItems.push({ corner: true, tone: 'warning', icon: 'fuelCan', text: `${formatCurrency(fuelCreditOwed)} fuel credit owed to stations`, href: '#/purchasing' });
    if (ownerSettlementsOwed) actionItems.push({ corner: true, tone: 'warning', icon: 'users', text: `${formatCurrency(ownerSettlementsOwed)} owed to dozer owners`, href: '#/resourceManagement' });
    if (approvalAge.d3 + approvalAge.d2 + approvalAge.d1) actionItems.push({ corner: true, tone: approvalAge.d3 ? 'critical' : 'warning', icon: 'clipboard', text: `Approvals waiting: ${approvalAge.d3} for 3+ days, ${approvalAge.d2} for 2 days, ${approvalAge.d1} for 1 day`, href: '#/fundRequests?tab=Approvals' });
    if (pendingFundRequests) actionItems.push({ corner: true, tone: 'warning', icon: 'clipboard', text: `${pendingFundRequests} fund request${pendingFundRequests > 1 ? 's' : ''} awaiting approval`, href: '#/fundRequests' });
    if (pendingLeave) actionItems.push({ corner: true, tone: 'warning', icon: 'clipboard', text: `${pendingLeave} leave request${pendingLeave > 1 ? 's' : ''} awaiting approval`, href: '#/leave' });
    if (pendingVouchers) actionItems.push({ corner: true, tone: 'warning', icon: 'clipboard', text: `${pendingVouchers} fueling voucher${pendingVouchers > 1 ? 's' : ''} awaiting approval`, href: '#/resourceManagement' });
    // The same flags the Daily Operations Dashboard shows (late starts, closing diesel
    // differences, silent dozers, requests waiting too long, duplicates, old stock count),
    // read from the same builder so both pages follow the same rules (rules.js).
    const projectsReporting = projects.filter((p) => operations.some((o) => o.siteName === p && o.date === viewISO));
    projectsReporting.forEach((p) => {
      dailyDashboardFor(p, viewISO).flags.filter((f) => f.scope !== 'company').forEach((f) => {
        actionItems.push({ corner: true, tone: f.tone === 'critical' ? 'critical' : 'warning', icon: 'alert', text: `${projectsReporting.length > 1 ? `${p}: ` : ''}${f.text}${f.action ? ` ${f.action}` : ''}`, href: '#/dailyDashboard' });
      });
    });
    buildAttention({ ...store.all(), project: null }, { date: viewISO, lastBackupAt: lastBackup || null }).forEach((f) => {
      actionItems.push({ corner: true, tone: f.tone === 'critical' ? 'critical' : 'warning', icon: /backup/i.test(f.text) ? 'database' : 'clipboard', text: `${f.text}${f.action ? ` ${f.action}` : ''}`, href: /backup/i.test(f.text) ? '#/backup' : '#/dailyDashboard' });
    });
    if (daysOps.length) actionItems.push({ tone: 'info', icon: 'documents', text: `${daysOps.length} daily report${daysOps.length > 1 ? 's' : ''} submitted ${isToday ? 'today' : `on ${dayLabel}`}`, href: '#/operations' });

    // Pending paperwork, balances owed and reconciliation items are kept out of the main
    // dashboard. Only Olumide (EMP-26) sees them, in the Admin corner below the alerts.
    const cornerItems = actionItems.filter((item) => item.corner);
    const dashboardItems = actionItems.filter((item) => !item.corner);
    body.appendChild(el('h3', { class: 'subsection-title' }, 'Executive Alert Center'));
    const tierMeta = { critical: { label: 'Critical' }, warning: { label: 'Important' }, info: { label: 'Info' } };
    const feedFor = (items) => {
      const groups = { critical: [], warning: [], info: [] };
      items.forEach((item) => groups[item.tone].push(item));
      return ['critical', 'warning', 'info'].filter((tier) => groups[tier].length).map((tier) => el('div', { class: 'alert-tier' }, [
        el('p', { class: `alert-tier-label alert-tier-label-${tier}` }, tierMeta[tier].label),
        el('div', { class: 'action-feed' }, groups[tier].map((item) => el('a', { class: `action-item action-item-${tier}`, href: item.href }, [
          el('span', { class: 'action-icon', html: ICONS[item.icon] || '' }),
          el('span', { class: 'action-text' }, item.text),
          el('span', { class: 'action-chevron' }, '→'),
        ]))),
      ]));
    };
    const grouped = { critical: [], warning: [], info: [] };
    dashboardItems.forEach((item) => grouped[item.tone].push(item));

    if (dashboardItems.length) {
      ['critical', 'warning', 'info'].forEach((tier) => {
        if (!grouped[tier].length) return;
        body.appendChild(el('div', { class: 'alert-tier' }, [
          el('p', { class: `alert-tier-label alert-tier-label-${tier}` }, tierMeta[tier].label),
          el('div', { class: 'action-feed' }, grouped[tier].map((item) => el('a', { class: `action-item action-item-${tier}`, href: item.href }, [
            el('span', { class: 'action-icon', html: ICONS[item.icon] || '' }),
            el('span', { class: 'action-text' }, item.text),
            el('span', { class: 'action-chevron' }, '→'),
          ]))),
        ]));
      });
    } else {
      body.appendChild(el('div', { class: 'action-feed-empty' }, 'All caught up — nothing needs attention right now.'));
    }

    if (getCurrentUser()?.id === 'EMP-26' && cornerItems.length) {
      body.appendChild(el('details', { class: 'admin-corner' }, [
        el('summary', {}, `Admin corner: ${cornerItems.length} pending item${cornerItems.length > 1 ? 's' : ''} (only you see this)`),
        ...feedFor(cornerItems),
      ]));
    }

    // Leaderboards / live activity — top sites, operators, and machines for
    // the month containing the viewed day, plus the most recently logged
    // reports as of the viewed day, so the dashboard reads as a live pulse
    // for that point in time rather than only historical totals.
    const employeeName = (id) => employees.find((e) => e.id === id)?.name || 'Unknown';
    // D8K Collins (a Rented dozer) has no staff employee record for its
    // operator — his real name matches the equipment's own name (Collins),
    // so operations logged with no operatorId fall back to that instead of
    // a generic "Unknown", the same name already used in those records' notes.
    const operatorDisplayName = (o) => {
      if (o.operatorId) return employeeName(o.operatorId);
      if (o.equipment === 'D8K Collins') return 'Collins';
      return 'Unknown';
    };
    const opsThisMonth = operations.filter((o) => monthKey(o.date) === currentMonthKey);

    const areaBySiteThisMonth = {};
    opsThisMonth.filter((o) => isHaOperationType(o.operationType)).forEach((o) => {
      areaBySiteThisMonth[o.siteName] = (areaBySiteThisMonth[o.siteName] || 0) + o.quantity;
    });
    const topSites = Object.entries(areaBySiteThisMonth)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([name, value]) => ({ name, value: `${value.toFixed(1)} ha` }));

    const hoursByOperatorThisMonth = {};
    opsThisMonth.forEach((o) => {
      const name = operatorDisplayName(o);
      hoursByOperatorThisMonth[name] = (hoursByOperatorThisMonth[name] || 0) + (o.hoursWorked || 0);
    });
    const topOperators = Object.entries(hoursByOperatorThisMonth)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([name, value]) => ({ name, value: `${value.toFixed(1)} h` }));

    // Utilization (hours), not profit — a per-machine "profit" can't fully
    // attribute Logistics/Other cost below project level (see Profitability's
    // documented Fixed Constraint), so this stays to a metric that's fully
    // and honestly computable per machine.
    const hoursByMachineThisMonth = {};
    opsThisMonth.forEach((o) => {
      hoursByMachineThisMonth[o.equipment] = (hoursByMachineThisMonth[o.equipment] || 0) + (o.hoursWorked || 0);
    });
    const topMachines = Object.entries(hoursByMachineThisMonth)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([name, value]) => ({ name, value: `${value.toFixed(1)} h` }));

    const recentReports = operations.filter((o) => o.date <= viewISO)
      .slice()
      .sort((a, b) => (a.date < b.date ? 1 : -1))
      .slice(0, 5)
      .map((r) => ({ name: r.siteName, meta: operatorDisplayName(r), value: formatDate(r.date) }));

    body.appendChild(el('h3', { class: 'subsection-title' }, `${monthLabel(currentMonthKey)} at a Glance`));
    body.appendChild(el('div', { class: 'leaderboard-grid' }, [
      leaderboardCard('Top Sites by Hectares', monthLabel(currentMonthKey), topSites, 'No hectares logged this month yet.'),
      leaderboardCard('Top Operators by Hours', monthLabel(currentMonthKey), topOperators, 'No hours logged this month yet.'),
      leaderboardCard('Top Machines by Utilization', 'Hours worked this month', topMachines, 'No hours logged this month yet.'),
      leaderboardCard('Recently Logged', `Most recent Daily Operations reports as of ${dayLabel}`, recentReports, 'No reports logged yet.'),
    ]));

    // Activity Timeline — real events only, for the viewed day; date-only
    // records (diesel receipts, maintenance logs) are listed without a
    // fabricated time-of-day, after the events that do have a real timestamp.
    body.appendChild(el('h3', { class: 'subsection-title' }, `Activity Timeline — ${dayLabel}`));
    const timelineEvents = buildDayTimeline(viewISO, daysOps);
    if (timelineEvents.length) {
      body.appendChild(el('div', { class: 'timeline' }, timelineEvents.map((ev) => el('div', { class: 'timeline-row' }, [
        el('span', { class: 'timeline-time' }, ev.time || '—'),
        el('span', { class: 'timeline-icon', html: ICONS[ev.icon] || '' }),
        el('span', { class: 'timeline-body' }, [
          ev.text,
          ev.meta ? el('span', { class: 'timeline-meta' }, ` · ${ev.meta}`) : null,
        ]),
      ]))));
    } else {
      body.appendChild(el('div', { class: 'action-feed-empty' }, `No activity logged for ${isToday ? 'today' : dayLabel} yet.`));
    }

    body.appendChild(el('h3', { class: 'subsection-title' }, 'Performance trends'));
    const chartsGrid = el('div', { class: 'charts-grid dashboard-charts-grid' });
    body.appendChild(chartsGrid);

    // Expand any graph to view its complete series and the exact values.
    function addChart(title, render, columns, rows) {
      const host = el('div', { class: 'dashboard-chart-host' });
      chartsGrid.appendChild(host);
      render(host, 280);
      const expand = el('button', { type: 'button', class: 'btn btn-ghost dashboard-chart-expand', 'aria-label': `Open full chart: ${title}` }, 'Open full chart');
      host.querySelector('.chart-card').appendChild(expand);
      expand.addEventListener('click', () => {
        const dialog = el('dialog', { class: 'dashboard-chart-dialog', 'aria-label': title });
        const close = el('button', { type: 'button', class: 'btn btn-ghost' }, 'Close');
        const full = el('div', { class: 'dashboard-chart-full' });
        const table = el('table', { class: 'dashboard-chart-data' });
        table.appendChild(el('thead', {}, [el('tr', {}, columns.map((label) => el('th', { scope: 'col' }, label)))]));
        table.appendChild(el('tbody', {}, rows.map((row) => el('tr', {}, row.map((value) => el('td', {}, String(value)))))));
        dialog.append(el('div', { class: 'dashboard-chart-dialog-head' }, [el('h2', {}, title), close]), full,
          el('div', { class: 'dashboard-chart-table-wrap' }, [table]));
        body.appendChild(dialog);
        render(full, 390);
        close.addEventListener('click', () => dialog.close());
        dialog.addEventListener('close', () => dialog.remove());
        dialog.showModal();
      });
    }

    const profitSeries = [
      { name: 'Revenue', colorVar: CATEGORICAL_COLORS[0], values: monthlyStats.map((m) => m.revenue) },
      { name: 'Cost', colorVar: CATEGORICAL_COLORS[1], values: monthlyStats.map((m) => m.cost) },
      { name: 'Profit', colorVar: CATEGORICAL_COLORS[2], values: monthlyStats.map((m) => m.profit) },
    ];
    addChart('Revenue vs Cost vs Profit', (host, height) => renderMultiLineChart(host, {
      title: 'Revenue vs Cost vs Profit', subtitle: `Company-wide, 6 months to ${monthLabel(currentMonthKey)}`,
      categories: monthlyStats.map((m) => m.label), series: profitSeries, formatValue: formatCurrency, height,
    }), ['Month', 'Revenue', 'Cost', 'Profit'], monthlyStats.map((m) => [m.label, formatCurrency(m.revenue), formatCurrency(m.cost), formatCurrency(m.profit)]));

    const salesByMonth = months.map((key) => ({ label: monthLabel(key), value: revenueForMonth(key) }));
    addChart('Sales Trend', (host, height) => renderLineChart(host, {
      title: 'Sales Trend', subtitle: 'Total invoiced amount by month',
      points: salesByMonth, formatValue: formatCurrency, height,
    }), ['Month', 'Invoiced sales'], salesByMonth.map((p) => [p.label, formatCurrency(p.value)]));

    const areaByMonth = months.map((key) => ({ label: monthLabel(key), value: areaForMonth(key) }));
    addChart('Land Cleared Trend', (host, height) => renderLineChart(host, {
      title: 'Land Cleared Trend', subtitle: 'Hectares logged by month',
      points: areaByMonth, formatValue: (v) => `${v.toFixed(1)} ha`, height,
    }), ['Month', 'Hectares'], areaByMonth.map((p) => [p.label, `${p.value.toFixed(1)} ha`]));

    const categories = [...new Set(expenses.map((e) => e.category))];
    const expenseBars = categories.map((cat, i) => ({
      label: cat, value: expenses.filter((e) => e.category === cat).reduce((sum, e) => sum + e.amount, 0),
      colorVar: CATEGORICAL_COLORS[i % CATEGORICAL_COLORS.length],
    })).sort((a, b) => b.value - a.value);
    const compactExpenses = expenseBars.length > 5
      ? [...expenseBars.slice(0, 5), { label: 'Other categories', value: expenseBars.slice(5).reduce((sum, b) => sum + b.value, 0), colorVar: CATEGORICAL_COLORS[5] }]
      : expenseBars;
    addChart('Expenses by Category', (host, height) => renderBarChart(host, {
      title: 'Expenses by Category', subtitle: 'Largest categories, all-time; open for complete breakdown',
      bars: host.classList.contains('dashboard-chart-full') ? expenseBars : compactExpenses,
      formatValue: formatCurrency, height,
    }), ['Category', 'Amount'], expenseBars.map((b) => [b.label, formatCurrency(b.value)]));

    const areaBySite = {};
    operations.filter((o) => isHaOperationType(o.operationType)).forEach((o) => {
      areaBySite[o.siteName] = (areaBySite[o.siteName] || 0) + o.quantity;
    });
    const siteBars = Object.entries(areaBySite).map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);
    addChart('Land Cleared by Site', (host, height) => renderBarChart(host, {
      title: 'Land Cleared by Site', subtitle: 'All recorded hectares by project',
      bars: siteBars, formatValue: (v) => `${v.toFixed(1)} ha`, height,
    }), ['Project', 'Hectares'], siteBars.map((b) => [b.label, `${b.value.toFixed(1)} ha`]));

  }

  refresh(realTodayISO);
}

