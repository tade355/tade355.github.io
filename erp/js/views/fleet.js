import { linkedMaintenanceAllocations, maintenanceSources } from '../maintenanceJobs.js';
import { renderMaintenanceJobs } from '../maintenanceJobsUi.js';
import { getCurrentTier } from '../session.js';
import { getCurrentUserId } from '../session.js';
import { maintenanceFuelDetails } from '../fuelLedger.js';
import { isLowbedCost } from '../projectLogistics.js';
import { selectableProjects, selectableEmployees, selectableMachines, machineStateAsOf } from '../selectionOptions.js';
import { engineServiceStatus } from '../serviceTracking.js';
import { store } from '../store.js';
import { todayISOString } from '../dateUtils.js';
import { formatCurrency, formatDate, el, monthKey, statusPillClass } from '../utils.js';
import { renderTable, actionButtons, statusPill, sectionHeader, openModal, openCustomModal, confirmDelete, statCard } from '../ui.js';
import { OWNERSHIP_CATEGORIES, isHaOperationType, DEFAULT_DIESEL_RATES } from '../constants.js';
import { renderInventory } from './inventory.js';
import { renderDozerEconomics } from './dozerEconomics.js';
import { renderMachineStatusReport } from './machineStatusReport.js';

const OWNERSHIP_LABELS = {
  Company: 'Company Owned',
  Partnership: 'Partnership (2nd-party, shared cost)',
  Rented: 'Rented (3rd-party, fully external)',
};

// Dozers only — bikes/vehicles moved to Project Items under Resource
// Management (erp/js/views/projectItems.js), tracked by project/manager
// assignment instead of the dozer-specific fields here (hourly rate, diesel
// consumption, service interval, etc. don't apply to a bike or car).
const FLEET_CATEGORIES = ['Heavy Equipment'];

function projectOptions() {
  return selectableProjects(store.get('projects')).map((p) => ({ value: p.name, label: p.name }));
}

export function fleetItems() {
  return store.get('inventory').filter((i) => FLEET_CATEGORIES.includes(i.category));
}

function fleetOptions() {
  return selectableMachines(fleetItems()).map((i) => ({ value: i.name, label: i.name }));
}

function employeeOptions() {
  return selectableEmployees(store.get('employees')).map((e) => ({ value: e.id, label: `${e.name} (${e.role})` }));
}

function totalHoursFor(name) {
  return store.get('operations').filter((o) => o.equipment === name).reduce((sum, o) => sum + o.hoursWorked, 0);
}

function totalFuelFor(name) {
  return store.get('operations').filter((o) => o.equipment === name).reduce((sum, o) => sum + o.fuelUsed, 0);
}

// Lightweight utilization proxy for Company-owned dozers: distinct days
// worked in the last 30 days ÷ 30. Partnership/Rented availability is
// tracked as part of their owner settlement instead (see Dozer Economics).
function utilization30dFor(name) {
  const today = new Date();
  const from = new Date(today.getTime() - 29 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const to = today.toISOString().slice(0, 10);
  const days = new Set(
    store.get('operations')
      .filter((o) => o.equipment === name && o.date >= from && o.date <= to)
      .map((o) => o.date),
  );
  return (days.size / 30) * 100;
}

// "How much does it get done on a day it works" (a pace figure), as
// opposed to Utilization above ("how often does it work at all") — averaged
// over days actually worked in the last 30 days, not calendar days, so an
// idle weekend doesn't drag down the rate. Applies to every fleet asset
// regardless of ownership (unlike Utilization, which is Company-only).
function timeToMinutes(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

function minutesToTime(mins) {
  const wrapped = ((Math.round(mins) % 1440) + 1440) % 1440;
  const h = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function avgWorkRateFor(name) {
  const today = new Date();
  const from = new Date(today.getTime() - 29 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const to = today.toISOString().slice(0, 10);
  const rows = store.get('operations').filter((o) => o.equipment === name && o.date >= from && o.date <= to);

  const hoursByDate = {};
  const haByDate = {};
  const resumptionMinutes = [];
  const closeMinutes = [];
  rows.forEach((o) => {
    hoursByDate[o.date] = (hoursByDate[o.date] || 0) + (o.hoursWorked || 0);
    if (isHaOperationType(o.operationType)) haByDate[o.date] = (haByDate[o.date] || 0) + (o.quantity || 0);
    if (o.timeResumed) resumptionMinutes.push(timeToMinutes(o.timeResumed));
    if (o.timeClosed) closeMinutes.push(timeToMinutes(o.timeClosed));
  });

  const workDays = Object.keys(hoursByDate).length;
  const haDays = Object.keys(haByDate).length;
  const avgMinutes = (list) => (list.length ? minutesToTime(list.reduce((a, b) => a + b, 0) / list.length) : null);
  return {
    avgHoursPerDay: workDays ? Object.values(hoursByDate).reduce((a, b) => a + b, 0) / workDays : null,
    avgHaPerDay: haDays ? Object.values(haByDate).reduce((a, b) => a + b, 0) / haDays : null,
    avgResumptionTime: avgMinutes(resumptionMinutes),
    avgCloseTime: avgMinutes(closeMinutes),
  };
}

// Equipment names with an open (not yet Completed) Maintenance Log entry
// dated on or before `asOfDate` — the self-maintaining "under repair" signal
// used by the Dashboard, in place of the fleet_status field's "Down"/"Under
// Maintenance" value, which nothing updates automatically when a repair
// starts or finishes (someone has to remember to go edit the Fleet Roster).
export function equipmentUnderRepair(asOfDate) {
  return new Set(
    store.get('maintenanceLogs')
      .filter((m) => m.status === 'In Progress' && m.date <= asOfDate)
      .map((m) => m.equipment),
  );
}

// Equipment name -> latest status ('Active' | 'Not Active' | 'Breakdown')
// from the daily Machine Status Report nearest to (on or before) `asOfDate`
// — the direct site-manager-reported signal, preferred by the Dashboard
// over inferring status from Operations/Maintenance Logs whenever a report
// actually covers that equipment by that date.
export function reportedStatusAsOf(asOfDate) {
  const statusByEquipment = {};
  const dateByEquipment = {};
  store.get('machineStatusReports')
    .filter((r) => r.date <= asOfDate)
    .forEach((r) => {
      (r.lines || []).forEach((line) => {
        if (!dateByEquipment[line.equipment] || r.date > dateByEquipment[line.equipment]) {
          dateByEquipment[line.equipment] = r.date;
          statusByEquipment[line.equipment] = line.status;
        }
      });
    });
  return statusByEquipment;
}

// A dated report is the source of operational status. The roster displays the
// latest reported state; historical dashboards use the same lookup as of their day.
export function reportedFleetStatusFor(item, asOfDate) {
  return machineStateAsOf(item, asOfDate, store.get('machineStatusReports'));
}

function lastMaintenanceFor(name) {
  const logs = store.get('maintenanceLogs')
    .filter((m) => m.equipment === name && m.status === 'Completed')
    .sort((a, b) => (a.date < b.date ? 1 : -1));
  return logs[0]?.date || '';
}

function hoursSinceLastServiceFor(name) {
  const lastDate = lastMaintenanceFor(name);
  return store.get('operations')
    .filter((o) => o.equipment === name && (!lastDate || o.date > lastDate))
    .reduce((sum, o) => sum + o.hoursWorked, 0);
}

export function serviceStatusFor(item) {
  return engineServiceStatus(item, store.get('maintenanceLogs'), store.get('operations'), todayISOString());
}

function fleetFields() {
  return [
    { name: 'name', label: 'Asset Name', required: true },
    { name: 'category', label: 'Type', type: 'select', required: true, options: [
      { value: 'Heavy Equipment', label: 'Heavy Equipment (Bulldozer, Excavator, etc.)' },
    ] },
    { name: 'sku', label: 'Asset Tag / SKU / Dozer Code', required: true },
    { name: 'assetCode', label: 'Stable Asset ID (used across operations, maintenance and custody)' },
    { name: 'ownership', label: 'Ownership', type: 'select', required: true, options: OWNERSHIP_CATEGORIES.map((o) => ({ value: o, label: OWNERSHIP_LABELS[o] })) },
    { name: 'ownerName', label: 'Owner / Contractor Name (Partnership/Rented)' },
    { name: 'fleetStatus', label: 'Initial status (daily reports become the source of truth)', type: 'select', required: true, options: [
      { value: 'Active', label: 'Active' },
      { value: 'Under Maintenance', label: 'Under Maintenance' },
      { value: 'Idle', label: 'Idle' },
      { value: 'Down', label: 'Down' },
    ] },
    { name: 'hourlyRate', label: 'Hourly Rate (₦) — internal operating cost/value used for project profitability', type: 'number', required: true, min: 0 },
    { name: 'rentalRatePerDay', label: 'Rental Rate/Day (₦) — Partnership or Rented dozers', type: 'number', min: 0 },
    { name: 'managementFeePerDay', label: 'Management Fee/Day (₦) — Partnership dozers only, retained from the rental rate', type: 'number', min: 0 },
    { name: 'dieselRateFirst8h', label: `Diesel Consumption — first 8 hrs/day (L/hr) — leave blank to use the fleet default of ${DEFAULT_DIESEL_RATES.first8h}`, type: 'number', min: 0 },
    { name: 'dieselRateAfter8h', label: `Diesel Consumption — after 8 hrs/day (L/hr) — leave blank to use the fleet default of ${DEFAULT_DIESEL_RATES.after8h}`, type: 'number', min: 0 },
    { name: 'dieselRateTrekking', label: `Diesel Consumption — Trekking (L/hr, flat) — leave blank to use the fleet default of ${DEFAULT_DIESEL_RATES.trekking}`, type: 'number', min: 0 },
    { name: 'assignedStaffId', label: 'Assigned Staff / Custodian', type: 'select', options: [{ value: '', label: '— Unassigned —' }, ...employeeOptions()] },
    { name: 'deploymentFrom', label: 'Deployment From' },
    { name: 'deployedTo', label: 'Deployed To / Site' },
    { name: 'currentProject', label: 'Current Project', type: 'select', options: [
      { value: '', label: '— Unassigned —' },
      ...projectOptions(),
    ] },
    { name: 'location', label: 'Location', required: true },
    { name: 'unitCost', label: 'Acquisition Value (₦)', type: 'number', min: 0 },
    { name: 'serviceIntervalHours', label: 'Service Interval (engine hours)', type: 'number', min: 0 },
  ];
}

function maintenanceFields() {
  return [
    { name: 'date', label: 'Date', type: 'date', required: true },
    { name: 'project', label: 'Project (required for supervisor access)', type: 'select', options: [{ value: '', label: '— Unassigned —' }, ...projectOptions()] },
    { name: 'equipment', label: 'Dozer / Equipment', type: 'select', required: true, options: fleetOptions() },
    { name: 'type', label: 'Type', type: 'select', required: true, options: [
      { value: 'Service', label: 'Service' },
      { value: 'Repair', label: 'Repair' },
      { value: 'Inspection', label: 'Inspection' },
      { value: 'Breakdown', label: 'Breakdown' },
    ] },
    { name: 'description', label: 'Description', required: true },
    { name: 'workDone', label: 'Work Done / Findings' },
    ...((store.getHealth().maintenanceJobLinks?.ok && !store.getHealth().maintenanceJobLinks?.optionalUnavailable) ? [{ name:'completedDate',label:'Actual completion date',type:'date' }] : []),
    { name: 'hourMeter', label: 'Hour Meter at Service', type: 'number', min: 0 },
    { name: 'nextServiceHours', label: 'Next Service Due at Hour Meter', type: 'number', min: 0 },
    { name: 'vendorName', label: 'Mechanic / Vendor' },
    { name: 'partsCost', label: 'Parts Cost (₦)', type: 'number', min: 0 },
    { name: 'laborCost', label: 'Labor Cost (₦)', type: 'number', min: 0 },
    { name: 'performedBy', label: 'Performed By (Staff)', type: 'select', options: [{ value: '', label: '— External contractor (enter below) —' }, ...employeeOptions()] },
    { name: 'contractorName', label: 'External Contractor / Vendor (if not staff)' },
    { name: 'status', label: 'Status', type: 'select', required: true, options: [
      { value: 'Completed', label: 'Completed' },
      { value: 'Scheduled', label: 'Scheduled' },
      { value: 'In Progress', label: 'In Progress' },
    ] },
  ];
}


function openMaintenanceExpenseReport() {
  if (getCurrentUserId() !== 'EMP-26') return;
  openCustomModal({
    title: 'Dozer Maintenance Expense Report', wide: true,
    build: container => {
      const from = el('input', { type: 'date', 'aria-label': 'Start date' });
      from.value = todayISOString().slice(0, 7) + '-01';
      const to = el('input', { type: 'date', 'aria-label': 'End date' }); to.value = todayISOString();
      const grouping = el('select', { 'aria-label': 'Group maintenance costs' }, [
        el('option', { value: 'dozer' }, 'Group by dozer'), el('option', { value: 'item' }, 'Group by item'),
      ]);
      const preview = el('iframe', { title: 'Maintenance expense report preview', sandbox: '' });
      preview.style.cssText = 'width:100%;height:65vh;border:1px solid #d3dfd6;border-radius:8px;margin-top:12px;';
      let html = '';
      const escape = value => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
      const money = value => '₦' + Number(value || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
      function buildReport() {
        if (getCurrentUserId() !== 'EMP-26') throw new Error('This report is available only to Olumide.');
        if (!from.value || !to.value || from.value > to.value) throw new Error('Choose a valid start and end date.');
        const inRange = date => date && date >= from.value && date <= to.value;
        const requests = store.get('fundRequests').filter(row => row.costHead === 'Maintenance' && !isLowbedCost(row)
          && inRange(row.date) && (['Approved', 'Partially Approved', 'Paid'].includes(row.status)
            || /\bincurred\b/i.test([row.description, row.notes].join(' '))));
        const includedRequests = new Set(requests.map(row => row.id));
        const rows = [];
        const jobSources=maintenanceSources(Object.fromEntries(['fundRequests','expenses'].map(k=>[k,store.get(k)])));
        function add(row, item, amount, source, collection, lineIndex=0) {
          if (!(Number(amount) > 0)) return;
          const tagged = /^\[([^\]]+)\]\s*(.*)$/.exec(item || '');
          const allocations=collection?linkedMaintenanceAllocations(collection,row.id,lineIndex,Number(amount),store.get('maintenanceJobLinks'),store.get('maintenanceLogs'),jobSources):[];
          if(allocations.length){allocations.forEach(a=>rows.push({date:row.date,dozer:a.dozer,item:tagged?tagged[2]:item||'Unitemised maintenance',amount:a.amount,source:source+(a.jobId?' · Job '+a.jobId:''),reference:row.id,project:row.project||row.siteName||''}));return;}
          const name = String(row.equipment || '');
          const dozer = tagged ? tagged[1] : name && !name.includes(',') ? name : 'Unallocated / shared — review';
          rows.push({ date: row.date, dozer, item: tagged ? tagged[2] : item || 'Unitemised maintenance',
            amount: Number(amount), source, reference: row.id, project: row.project || row.siteName || '' });
        }
        requests.forEach(row => (row.items || []).forEach((item,index) => add(row, item.description, item.amount, 'Incurred maintenance request','fundRequests',index)));
        store.get('expenses').filter(row => row.category === 'Maintenance' && inRange(row.date) && !isLowbedCost(row)
          && !includedRequests.has(row.fundRequestId) && !String(row.id || '').startsWith('FUEL-WF:'))
          .forEach(row => add(row, row.description, row.amount, 'Direct expense','expenses'));
        store.get('fuelWorkflows').filter(row => row.kind === 'Cost' && row.data?.category === 'Maintenance'
          && !includedRequests.has(row.data.linkedFundRequestId)).forEach(row => {
            const start = row.data.incurredDate, end = row.data.incurredTo || start;
            if (!start || end < from.value || start > to.value) return;
            const totalDays = Math.round((new Date(end) - new Date(start)) / 86400000) + 1;
            const first = start > from.value ? start : from.value, last = end < to.value ? end : to.value;
            const days = Math.round((new Date(last) - new Date(first)) / 86400000) + 1;
            add({ ...row, date: first, equipment: row.data.equipment || '', project: row.project },
              row.data.description || row.data.reason || 'Earlier maintenance cost', Number(row.data.amount || 0) * days / totalDays, 'Earlier incurred cost');
          });
        store.get('dieselSiteDistributions').filter(row => inRange(row.date)).forEach(row => {
          const fuel = maintenanceFuelDetails(row);
          if (fuel) add(row, 'Maintenance diesel — ' + fuel.kind + ' (' + fuel.hours + ' hrs)', fuel.cost, 'Maintenance fuel consumption');
        });
        rows.sort((a, b) => a.dozer.localeCompare(b.dozer) || a.date.localeCompare(b.date));
        const groups = new Map();
        rows.forEach(row => {
          const key = grouping.value === 'item' ? row.item : row.dozer;
          if (!groups.has(key)) groups.set(key, []);
          groups.get(key).push(row);
        });
        const total = rows.reduce((sum, row) => sum + row.amount, 0);
        const body = [...groups].map(([key, entries]) => '<h2>' + escape(key) + ' — ' + money(entries.reduce((sum, row) => sum + row.amount, 0)) + '</h2>' +
          '<table><thead><tr><th>Date</th><th>Dozer</th><th>Item / service</th><th>Project</th><th>Source / reference</th><th>Cost</th></tr></thead><tbody>' +
          entries.map(row => '<tr><td>' + escape(row.date) + '</td><td>' + escape(row.dozer) + '</td><td>' + escape(row.item) +
            '</td><td>' + escape(row.project) + '</td><td>' + escape(row.source + ' / ' + row.reference) + '</td><td class="num">' + money(row.amount) + '</td></tr>').join('') + '</tbody></table>').join('');
        const logs = store.get('maintenanceLogs').filter(row => inRange(row.date));
        const logBody = logs.map(row => '<tr><td>' + escape(row.date) + '</td><td>' + escape(row.equipment) + '</td><td>' + escape(row.description) +
          '</td><td>' + escape(row.id) + '</td><td class="num">' + money(row.cost) + '</td></tr>').join('');
        html = '<!doctype html><html><head><meta charset="utf-8"><title>Dozer Maintenance Expenses</title><style>body{font:14px Arial;color:#153d26;margin:28px}h1,h2{color:#166534}h2{font-size:17px;margin-top:26px}table{border-collapse:collapse;width:100%;margin:12px 0}th{background:#166534;color:white;text-align:left}td,th{padding:9px;border-bottom:1px solid #d6e2da;vertical-align:top}tr:nth-child(even){background:#f3f8f5}.num{text-align:right;white-space:nowrap}p{line-height:1.5}@media print{body{margin:12px}thead{display:table-header-group}}</style></head><body><h1>Emagrims Ltd — Dozer Maintenance Expenses</h1><p>' +
          escape(from.value) + ' to ' + escape(to.value) + ' · ' + escape(grouping.value === 'item' ? 'Grouped by item' : 'Grouped by dozer') +
          '</p><h2>Recorded incurred cost: ' + money(total) + '</h2><p>Includes maintenance requests recorded as incurred/approved, direct expenses, earlier costs and maintenance diesel. Linked direct expenses are excluded when their request is included. Lowbed is excluded. Unallocated costs remain visible for review. This is a cost report, not a cash-payment statement.</p>' +
          (body || '<p>No maintenance expense records for this period.</p>') +
          '<h2>Supporting maintenance logs</h2><p>Log costs are shown separately and are not added to the expense total because they may repeat requests or expenses. Missing or unlinked costs require review.</p><table><thead><tr><th>Date</th><th>Dozer</th><th>Work / description</th><th>Reference</th><th>Logged cost</th></tr></thead><tbody>' +
          (logBody || '<tr><td colspan="5">No maintenance logs in this period.</td></tr>') + '</tbody></table></body></html>';
        preview.srcdoc = html;
      }
      const generate = () => { try { buildReport(); } catch (error) { window.alert(error.message); } };
      const download = () => {
        if (getCurrentUserId() !== 'EMP-26') return;
        try { buildReport(); } catch (error) { window.alert(error.message); return; }
        const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
        const link = el('a', { href: url, download: 'Maintenance_Expenses_' + from.value + '_' + to.value + '.html' });
        link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      };
      const label = (text, control) => el('label', { class: 'field' }, [el('span', {}, text), control]);
      container.append(el('div', { class: 'filter-bar' }, [label('Start date', from), label('End date', to), label('Group by', grouping),
        el('button', { class: 'btn btn-primary', type: 'button', onClick: generate }, 'Preview'),
        el('button', { class: 'btn btn-ghost', type: 'button', onClick: download }, 'Download HTML')]), preview);
      generate();
    },
  });
}

export function renderFleet(container) {
  container.innerHTML = '';

  let tab = 'roster';

  const tabBar = el('div', { class: 'tab-bar' });
  const rosterTabBtn = el('button', { class: 'tab-btn', type: 'button', onClick: () => setTab('roster') }, 'Roster');
  const maintenanceTabBtn = el('button', { class: 'tab-btn', type: 'button', onClick: () => setTab('maintenance') }, 'Maintenance');
  const statusReportTabBtn = el('button', { class: 'tab-btn', type: 'button', onClick: () => setTab('statusReport') }, 'Daily Status');
  const inventoryTabBtn = el('button', { class: 'tab-btn', type: 'button', onClick: () => setTab('inventory') }, 'Equipment');
  const rateHistoryTabBtn = el('button', { class: 'tab-btn', type: 'button', onClick: () => setTab('rateHistory') }, 'Rate History');
  const dozerEconomicsTabBtn = el('button', { class: 'tab-btn', type: 'button', onClick: () => setTab('dozerEconomics') }, 'Economics');
  tabBar.appendChild(rosterTabBtn);
  tabBar.appendChild(statusReportTabBtn);
  tabBar.appendChild(maintenanceTabBtn);
  const jobsTabBtn=['Admin','Accounts'].includes(getCurrentTier())?el('button',{class:'tab-btn',type:'button',onClick:()=>setTab('maintenanceJobs')},'Maintenance Jobs & History'):null;
  if(jobsTabBtn)tabBar.appendChild(jobsTabBtn);
  tabBar.appendChild(inventoryTabBtn);
  tabBar.appendChild(rateHistoryTabBtn);
  tabBar.appendChild(dozerEconomicsTabBtn);

  const actionSlot = el('div');
  container.appendChild(sectionHeader('Fleet Management', 'Dozer status, ownership, maintenance, and inventory — diesel now lives under Resource Management', actionSlot));
  container.appendChild(tabBar);

  const summarySlot = el('div');
  container.appendChild(summarySlot);
  const body = el('div');
  container.appendChild(body);

  function setTab(next) {
    tab = next;
    rosterTabBtn.classList.toggle('active', tab === 'roster');
    maintenanceTabBtn.classList.toggle('active', tab === 'maintenance');
    jobsTabBtn?.classList.toggle('active',tab==='maintenanceJobs');
    statusReportTabBtn.classList.toggle('active', tab === 'statusReport');
    inventoryTabBtn.classList.toggle('active', tab === 'inventory');
    rateHistoryTabBtn.classList.toggle('active', tab === 'rateHistory');
    dozerEconomicsTabBtn.classList.toggle('active', tab === 'dozerEconomics');
    summarySlot.innerHTML = '';
    if (tab === 'roster') renderRosterTab();
    else if (tab === 'maintenanceJobs' && jobsTabBtn) { actionSlot.replaceChildren();summarySlot.replaceChildren();renderMaintenanceJobs(body); }
    else if (tab === 'maintenance') renderMaintenanceTab();
    else if (tab === 'statusReport') renderStatusReportTab();
    else if (tab === 'rateHistory') renderRateHistoryTab();
    else if (tab === 'dozerEconomics') renderDozerEconomicsTab();
    else renderInventoryTab();
  }

  function renderStatusReportTab() {
    actionSlot.innerHTML = '';
    body.innerHTML = '';
    renderMachineStatusReport(body);
  }

  function renderInventoryTab() {
    actionSlot.innerHTML = '';
    body.innerHTML = '';
    renderInventory(body);
  }

  function renderDozerEconomicsTab() {
    actionSlot.innerHTML = '';
    body.innerHTML = '';
    renderDozerEconomics(body);
  }

  function renderRateHistoryTab() {
    actionSlot.innerHTML = '';
    actionSlot.appendChild(el('button', { class: 'btn btn-primary', onClick: () => openRateHistoryForm() }, '+ Log Rate Change'));

    body.innerHTML = '';
    const filterBar = el('div', { class: 'filter-bar' });
    const equipmentSelect = el('select', {}, [
      el('option', { value: '' }, 'All Equipment'),
      ...fleetItems().map((i) => el('option', { value: i.name }, i.name)),
    ]);
    filterBar.appendChild(el('label', { class: 'filter-field' }, [el('span', {}, 'Equipment'), equipmentSelect]));
    body.appendChild(filterBar);

    const tableContainer = el('div');
    body.appendChild(tableContainer);

    function refresh() {
      const equipment = equipmentSelect.value;
      let rows = store.get('dozerRateHistory').slice().sort((a, b) => (a.effectiveDate < b.effectiveDate ? 1 : -1));
      if (equipment) rows = rows.filter((r) => r.equipment === equipment);
      renderTable(tableContainer, {
        columns: [
          { key: 'equipment', label: 'Equipment' },
          { key: 'effectiveDate', label: 'Effective From', render: (r) => formatDate(r.effectiveDate) },
          { key: 'hourlyRate', label: 'Hourly Rate', render: (r) => formatCurrency(r.hourlyRate) },
          { key: 'rentalRatePerDay', label: 'Rental Rate/Day', render: (r) => formatCurrency(r.rentalRatePerDay) },
          { key: 'managementFeePerDay', label: 'Mgmt Fee/Day', render: (r) => formatCurrency(r.managementFeePerDay) },
          { key: 'notes', label: 'Notes', render: (r) => r.notes || '—' },
          {
            key: 'actions',
            label: '',
            render: (r) => actionButtons({
              onEdit: () => openRateHistoryForm(r),
              onDelete: async () => {
                if (!confirmDelete(`${r.equipment} rate change on ${formatDate(r.effectiveDate)}`)) return;
                try {
                  await store.remove('dozerRateHistory', r.id);
                  refresh();
                } catch (err) {
                  window.alert(err.message || 'Could not delete this entry.');
                }
              },
            }),
          },
        ],
        rows,
        emptyText: "No rate changes logged yet. A rate change is logged automatically whenever you edit a fleet asset's rates in the Roster tab, or you can add one manually here (useful for backdating a correction).",
      });
    }

    function openRateHistoryForm(record) {
      if (!fleetOptions().length) {
        window.alert('Add a fleet asset first.');
        return;
      }
      openModal({
        title: record ? 'Edit Rate Change' : 'Log Rate Change',
        fields: [
          { name: 'equipment', label: 'Equipment', type: 'select', required: true, options: fleetOptions() },
          { name: 'effectiveDate', label: 'Effective From', type: 'date', required: true },
          { name: 'hourlyRate', label: 'Hourly Rate (₦)', type: 'number', min: 0 },
          { name: 'rentalRatePerDay', label: 'Rental Rate/Day (₦)', type: 'number', min: 0 },
          { name: 'managementFeePerDay', label: 'Management Fee/Day (₦)', type: 'number', min: 0 },
          { name: 'notes', label: 'Notes', type: 'textarea' },
        ],
        initial: record || { effectiveDate: todayISOString() },
        submitLabel: record ? 'Save Changes' : 'Log Rate Change',
        onSubmit: async (data) => {
          if (record) await store.update('dozerRateHistory', record.id, data);
          else await store.add('dozerRateHistory', data);
          refresh();
        },
      });
    }

    equipmentSelect.addEventListener('change', refresh);
    refresh();
  }

  function renderRosterTab() {
    actionSlot.innerHTML = '';
    actionSlot.appendChild(el('button', { class: 'btn btn-primary', onClick: () => openAssetForm() }, '+ Add Fleet Asset'));

    function refresh() {
      const asOf = todayISOString();
      const withStatus = fleetItems().map((item) => ({
        ...item,
        fleetStatus: item.demobilizedAt && item.demobilizedAt <= asOf ? 'Demobilized' : reportedFleetStatusFor(item, asOf)?.status || 'Unreported',
        lastStatusReportDate: reportedFleetStatusFor(item, asOf)?.date || '',
      }));
      const priority = { Down: 0, 'Under Maintenance': 1, Idle: 2, Active: 3, Unreported: 4 };
      const rows = withStatus.sort((a,b) => (priority[a.fleetStatus] ?? 4) - (priority[b.fleetStatus] ?? 4) || a.name.localeCompare(b.name, undefined, { numeric: true }));
      const currentRows = rows.filter((r) => r.fleetStatus !== 'Demobilized');
      const companyCount = currentRows.filter((r) => r.ownership === 'Company' || !r.ownership).length;
      const partnershipCount = currentRows.filter((r) => r.ownership === 'Partnership').length;
      const rentedCount = currentRows.filter((r) => r.ownership === 'Rented').length;
      const downCount = currentRows.filter((r) => r.fleetStatus === 'Down' || r.fleetStatus === 'Under Maintenance').length;
      const dueForServiceCount = currentRows.filter((r) => serviceStatusFor(r).status !== 'OK').length;

      summarySlot.innerHTML = '';
      const grid = el('div', { class: 'stats-grid' }, [
        statCard({ label: 'Fleet Size', value: String(currentRows.length) }),
        statCard({ label: 'Company Owned', value: String(companyCount) }),
        statCard({ label: 'Partnership', value: String(partnershipCount) }),
        statCard({ label: 'Rented', value: String(rentedCount) }),
        statCard({ label: 'Down / Under Maintenance', value: String(downCount), tone: downCount ? 'warning' : 'good' }),
        statCard({ label: 'Due for Service', value: String(dueForServiceCount), tone: dueForServiceCount ? 'warning' : 'good' }),
      ]);
      summarySlot.appendChild(grid);

      renderTable(body, {
        columns: [
          { key: 'name', label: 'Asset' },
          { key: 'assetCode', label: 'Asset ID', render: (r) => r.assetCode || r.sku || '—' },
          { key: 'ownership', label: 'Ownership', render: (r) => statusPill(r.ownership || 'Company') },
          { key: 'ownerName', label: 'Owner', render: (r) => (r.ownership && r.ownership !== 'Company' ? (r.ownerName || '—') : '—') },
          { key: 'fleetStatus', label: 'Status', render: (r) => statusPill(r.fleetStatus || 'Unreported') },
          { key: 'lastStatusReportDate', label: 'Reported On', render: (r) => r.lastStatusReportDate ? formatDate(r.lastStatusReportDate) : '—' },
          { key: 'currentProject', label: 'Current Project', render: (r) => r.currentProject || '—' },
          { key: 'assignedStaffId', label: 'Custodian', render: (r) => store.find('employees', r.assignedStaffId)?.name || '—' },
          { key: 'deployedTo', label: 'Deployed To', render: (r) => r.deployedTo || r.location || '—' },
          { key: 'hourlyRate', label: 'Rate/hr', render: (r) => formatCurrency(r.hourlyRate) },
          { key: 'utilization', label: 'Utilization (30d)', render: (r) => ((r.ownership === 'Company' || !r.ownership) ? `${utilization30dFor(r.name).toFixed(0)}%` : '—') },
          { key: 'avgHoursPerDay', label: 'Avg Hrs/Day (30d)', render: (r) => { const v = avgWorkRateFor(r.name).avgHoursPerDay; return v === null ? '—' : `${v.toFixed(1)} h`; } },
          { key: 'avgHaPerDay', label: 'Avg Ha/Day (30d)', render: (r) => { const v = avgWorkRateFor(r.name).avgHaPerDay; return v === null ? '—' : `${v.toFixed(2)} ha`; } },
          { key: 'avgResumptionTime', label: 'Avg Resumption (30d)', render: (r) => avgWorkRateFor(r.name).avgResumptionTime || '—' },
          { key: 'avgCloseTime', label: 'Avg Close (30d)', render: (r) => avgWorkRateFor(r.name).avgCloseTime || '—' },
          { key: 'totalHours', label: 'Total Hours', render: (r) => `${totalHoursFor(r.name)} h` },
          { key: 'totalFuel', label: 'Total Fuel', render: (r) => `${totalFuelFor(r.name)} L` },
          { key: 'lastMaintenance', label: 'Last Maintenance', render: (r) => formatDate(lastMaintenanceFor(r.name)) },
          {
            key: 'nextService',
            label: 'Next Service',
            render: (r) => {
              const s = serviceStatusFor(r);
              const label = `${s.hours.toFixed(0)}h / ${s.interval}h`;
              const pillStatus = s.status === 'Overdue' ? 'Down' : s.status === 'Due Soon' ? 'Under Maintenance' : 'Active';
              return el('span', { class: `pill ${statusPillClass(pillStatus)}` }, `${label} — ${s.status}`);
            },
          },
          {
            key: 'actions',
            label: '',
            render: (r) => actionButtons({
              onEdit: () => openAssetForm(r),
              onDelete: async () => {
                if (!confirmDelete(r.name)) return;
                try {
                  await store.remove('inventory', r.id);
                  refresh();
                } catch (err) {
                  window.alert(err.message || 'Could not delete this asset.');
                }
              },
            }),
          },
        ],
        rows,
        emptyText: 'No fleet assets yet.',
        rowClass: (r) => (r.fleetStatus === 'Down' ? 'row-critical' : r.fleetStatus === 'Under Maintenance' ? 'row-warning' : undefined),
      });
    }

    function openAssetForm(record) {
      openModal({
        title: record ? 'Edit Fleet Asset' : 'Add Fleet Asset',
        fields: fleetFields(),
        initial: record || { category: 'Heavy Equipment', ownership: 'Company', fleetStatus: 'Active', serviceIntervalHours: 250 },
        submitLabel: record ? 'Save Changes' : 'Add Asset',
        onSubmit: async (data) => {
          // A brand-new asset always gets an opening history entry; an edit
          // only logs one if a rate actually moved, so untouched saves don't
          // clutter Rate History with duplicate same-rate rows.
          const rateFields = ['hourlyRate', 'rentalRatePerDay', 'managementFeePerDay'];
          const ratesChanged = !record || rateFields.some((k) => Number(data[k] || 0) !== Number(record[k] || 0));
          if (record) {
            await store.update('inventory', record.id, data);
          } else {
            await store.add('inventory', { ...data, quantity: 1, unit: 'unit', reorderLevel: 1 });
          }
          if (ratesChanged) {
            await store.add('dozerRateHistory', {
              equipment: data.name,
              effectiveDate: todayISOString(),
              hourlyRate: data.hourlyRate || 0,
              rentalRatePerDay: data.rentalRatePerDay || 0,
              managementFeePerDay: data.managementFeePerDay || 0,
              notes: record ? 'Auto-logged from Fleet Asset edit' : 'Initial rate on asset creation',
            });
          }
          refresh();
        },
      });
    }

    refresh();
  }

  function renderMaintenanceTab() {
    actionSlot.innerHTML = '';
    if (getCurrentUserId() === 'EMP-26') actionSlot.appendChild(el('button', { class: 'btn btn-ghost', type: 'button', onClick: openMaintenanceExpenseReport }, 'Maintenance Expense Report'));
    actionSlot.appendChild(el('button', { class: 'btn btn-primary', onClick: () => openLogForm() }, '+ Log Maintenance'));

    function refresh() {
      const employees = store.get('employees');
      const logs = store.get('maintenanceLogs');
      const totalSpend = logs.reduce((sum, m) => sum + m.cost, 0);
      const thisMonthSpend = logs.filter((m) => monthKey(m.date) === monthKey(todayISOString())).reduce((sum, m) => sum + m.cost, 0);
      const scheduledCount = logs.filter((m) => m.status === 'Scheduled' || m.status === 'In Progress').length;

      summarySlot.innerHTML = '';
      const grid = el('div', { class: 'stats-grid' }, [
        statCard({ label: 'Total Maintenance Spend', value: formatCurrency(totalSpend) }),
        statCard({ label: 'This Month', value: formatCurrency(thisMonthSpend) }),
        statCard({ label: 'Scheduled / In Progress', value: String(scheduledCount) }),
      ]);
      summarySlot.appendChild(grid);

      const rows = logs.slice().sort((a, b) => (a.date < b.date ? 1 : -1));
      renderTable(body, {
        columns: [
          { key: 'date', label: 'Date', render: (r) => formatDate(r.date) },
          { key: 'equipment', label: 'Dozer' },
          { key: 'type', label: 'Type' },
          { key: 'description', label: 'Description', wrap: true },
          { key: 'hourMeter', label: 'Hour Meter', render: (r) => r.hourMeter ?? '—' },
          { key: 'nextServiceHours', label: 'Next Due', render: (r) => r.nextServiceHours ?? '—' },
          { key: 'partsCost', label: 'Parts', render: (r) => formatCurrency(r.partsCost || 0) },
          { key: 'laborCost', label: 'Labor', render: (r) => formatCurrency(r.laborCost || 0) },
          { key: 'cost', label: 'Total Cost', render: (r) => formatCurrency(r.cost) },
          { key: 'performedBy', label: 'Performed By', render: (r) => employees.find((e) => e.id === r.performedBy)?.name || (r.contractorName ? `${r.contractorName} (external)` : 'Unknown') },
          { key: 'status', label: 'Status', render: (r) => statusPill(r.status) },
          {
            key: 'actions',
            label: '',
            render: (r) => actionButtons({
              onEdit: () => openLogForm(r),
              onDelete: async () => {
                if (!confirmDelete(`${r.equipment} — ${r.type}`)) return;
                try {
                  await store.remove('maintenanceLogs', r.id);
                  refresh();
                } catch (err) {
                  window.alert(err.message || 'Could not delete this entry.');
                }
              },
            }),
          },
        ],
        rows,
        emptyText: 'No maintenance logged yet.',
      });
    }

    function openLogForm(record) {
      if (!fleetOptions().length) {
        window.alert('Add a fleet asset first before logging maintenance.');
        return;
      }
      openModal({
        title: record ? 'Edit Maintenance Entry' : 'Log Maintenance',
        fields: maintenanceFields(),
        initial: record || { date: todayISOString(), status: 'Completed' },
        submitLabel: record ? 'Save Changes' : 'Log Maintenance',
        onSubmit: async (data) => {
          // "Cost" is kept as a derived total (rather than dropped) so every
          // existing reader of maintenanceLogs.cost — Dozer Economics'
          // maintenance-cost-per-dozer, this tab's spend summary cards —
          // keeps working unchanged now that entry happens as parts/labor.
          const payload = { ...data, cost: (Number(data.partsCost) || 0) + (Number(data.laborCost) || 0) };
          if (record) await store.update('maintenanceLogs', record.id, payload);
          else await store.add('maintenanceLogs', payload);
          refresh();
        },
      });
    }

    refresh();
  }

  setTab('roster');
}


