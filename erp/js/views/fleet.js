import {loadDataView} from '../pageModules.js';
import { renderLazyPanel } from '../lazyPanel.js';
import { fleetItems } from '../fleetData.js';
export { fleetItems } from '../fleetData.js';
import { requireFinanceAccess } from './financeGuard.js';
import { openMaintenanceCostReport, maintenanceCostContext } from '../maintenanceCostReportUi.js';
import { buildMaintenanceCostReport } from '../maintenanceCostReport.js';
import { getCurrentTier } from '../session.js';
import { getCurrentUserId } from '../session.js';
import { selectableProjects, selectableEmployees, selectableMachines, machineStateAsOf } from '../selectionOptions.js';
import { engineServiceStatus } from '../serviceTracking.js';
import { store } from '../store.js';
import { todayISOString } from '../dateUtils.js';
import { formatCurrency, formatDate, el, monthKey, statusPillClass } from '../utils.js';
import { renderTable, actionButtons, statusPill, sectionHeader, openModal, openCustomModal, closeModal, confirmDelete, statCard } from '../ui.js';
import { planDozerMove, dozerCurrentProject, operatorsOfDozer, movementRecordFor, sortMovements, planMovementEdit } from '../dozerMove.js';
import { OWNERSHIP_CATEGORIES, isHaOperationType, DEFAULT_DIESEL_RATES } from '../constants.js';

const OWNERSHIP_LABELS = {
  Company: 'Company Owned',
  Partnership: 'Partnership (2nd-party, shared cost)',
  Rented: 'Rented (3rd-party, fully external)',
};

// Dozers only — bikes/vehicles moved to Project Items under Resource
// Management (erp/js/views/projectItems.js), tracked by project/manager
// assignment instead of the dozer-specific fields here (hourly rate, diesel
// consumption, service interval, etc. don't apply to a bike or car).

function projectOptions() {
  return selectableProjects(store.get('projects')).map((p) => ({ value: p.name, label: p.name }));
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
    { name: 'rentalCreditFrom', label: 'Current rental credit cycle starts (rented dozers)', type: 'date' },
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


function openMaintenanceExpenseReport() { openMaintenanceCostReport(); }

export function renderFleet(container) {
  if (!requireFinanceAccess(container)) return;
  container.innerHTML = '';

  let tab = 'roster';

  const tabBar = el('div', { class: 'tab-bar' });
  const rosterTabBtn = el('button', { class: 'tab-btn', type: 'button', onClick: () => setTab('roster') }, 'Roster');
  const maintenanceTabBtn = el('button', { class: 'tab-btn', type: 'button', onClick: () => setTab('maintenance') }, 'Maintenance');
  const statusReportTabBtn = el('button', { class: 'tab-btn', type: 'button', onClick: () => setTab('statusReport') }, 'Daily Status');
  const inventoryTabBtn = el('button', { class: 'tab-btn', type: 'button', onClick: () => setTab('inventory') }, 'Equipment');
  const rateHistoryTabBtn = el('button', { class: 'tab-btn', type: 'button', onClick: () => setTab('rateHistory') }, 'Rate History');
  const dozerEconomicsTabBtn = el('button', { class: 'tab-btn', type: 'button', onClick: () => setTab('dozerEconomics') }, 'Economics');
  const movementsTabBtn = el('button', { class: 'tab-btn', type: 'button', onClick: () => setTab('movements') }, 'Movements');
  tabBar.appendChild(rosterTabBtn);
  tabBar.appendChild(movementsTabBtn);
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
    movementsTabBtn.classList.toggle('active', tab === 'movements');
    summarySlot.innerHTML = '';
    if (tab === 'roster') renderRosterTab();
    else if (tab === 'maintenanceJobs' && jobsTabBtn) { actionSlot.replaceChildren();summarySlot.replaceChildren();renderLazyPanel(body, () => loadDataView('maintenanceJobsUi.js',()=>import('../maintenanceJobsUi.js').then(m => m.renderMaintenanceJobs))); }
    else if (tab === 'maintenance') renderMaintenanceTab();
    else if (tab === 'statusReport') renderStatusReportTab();
    else if (tab === 'rateHistory') renderRateHistoryTab();
    else if (tab === 'dozerEconomics') renderDozerEconomicsTab();
    else if (tab === 'movements') renderMovementsTab();
    else renderInventoryTab();
  }

  function renderStatusReportTab() {
    actionSlot.innerHTML = '';
    body.innerHTML = '';
    renderLazyPanel(body, () => loadDataView('views/machineStatusReport.js',() => import('./machineStatusReport.js').then(m => m.renderMachineStatusReport)));
  }

  function renderInventoryTab() {
    actionSlot.innerHTML = '';
    body.innerHTML = '';
    renderLazyPanel(body, () => loadDataView('views/inventory.js',() => import('./inventory.js').then(m => m.renderInventory)));
  }

  function renderDozerEconomicsTab() {
    actionSlot.innerHTML = '';
    body.innerHTML = '';
    renderLazyPanel(body, () => loadDataView('views/dozerEconomics.js',() => import('./dozerEconomics.js').then(m => m.renderDozerEconomics)));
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

  // Demobilise a dozer from one project and mobilise it to another, with
  // the dates, and move its assigned operators with it (dozerMove.js).
  function openMoveForm(onDone) {
    const dozers = fleetItems().filter((i) => !i.archivedAt && !i.withdrawnAt && !i.disengagedAt)
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    if (!dozers.length) { window.alert('Add a fleet asset first.'); return; }
    openCustomModal({ title: 'Move / Demobilize Dozer', build(body) {
      const today = todayISOString();
      const field = (label, control) => el('label', { class: 'field' }, [el('span', { class: 'field-label' }, label), control]);
      const dozerSelect = el('select', { class: 'field-control' }, dozers.map((i) => {
        const at = dozerCurrentProject(i);
        return el('option', { value: i.id }, `${i.name} — ${at || (i.demobilizedAt ? 'demobilised' : 'no project')}`);
      }));
      const where = el('p', { class: 'section-subtitle' });
      const leftOn = el('input', { type: 'date', class: 'field-control', value: today });
      const toSelect = el('select', { class: 'field-control' });
      const arrivedOn = el('input', { type: 'date', class: 'field-control', value: today });
      const crewBox = el('input', { type: 'checkbox', checked: 'checked' });
      const crewText = el('span', {});
      const crewRow = el('label', { class: 'field field-inline' }, [crewBox, crewText]);
      const notes = el('textarea', { class: 'field-control', rows: 2, placeholder: 'Optional: reason, transport, who approved' });
      const summary = el('p', { role: 'status' });
      const leftField = field('Date it left the current project', leftOn);
      const arrivedField = field('Date it starts at the new project', arrivedOn);
      const current = () => dozers.find((i) => i.id === dozerSelect.value);
      const projectNames = () => selectableProjects(store.get('projects')).map((p) => p.name);
      function sync() {
        const item = current();
        const from = dozerCurrentProject(item);
        where.textContent = from ? `Now on ${from}${item.currentProjectSince ? ` since ${formatDate(item.currentProjectSince)}` : ''}.`
          : (item.demobilizedAt ? `Demobilised on ${formatDate(item.demobilizedAt)}; not on any project.` : 'Not on any project.');
        const chosen = toSelect.value;
        toSelect.replaceChildren(el('option', { value: '' }, from ? '— Demobilise only (no new project) —' : '— Choose a project —'),
          ...projectNames().filter((n) => n !== from).map((n) => el('option', { value: n }, n)));
        toSelect.value = [...toSelect.options].some((o) => o.value === chosen) ? chosen : '';
        leftField.style.display = from ? '' : 'none';
        arrivedField.style.display = toSelect.value ? '' : 'none';
        const crew = operatorsOfDozer(item, store.get('employees'));
        crewRow.style.display = crew.length ? '' : 'none';
        crewText.textContent = toSelect.value || !from
          ? ` Move ${crew.map((e) => e.name).join(', ')} with the dozer to the new project`
          : ` Release ${crew.map((e) => e.name).join(', ')} from this dozer (it will have no project)`;
        summary.textContent = '';
      }
      dozerSelect.addEventListener('change', sync);
      toSelect.addEventListener('change', () => { arrivedField.style.display = toSelect.value ? '' : 'none'; if (toSelect.value && leftField.style.display !== 'none') arrivedOn.value = leftOn.value || today; });
      const save = el('button', { type: 'button', class: 'btn btn-primary' }, 'Save move');
      save.addEventListener('click', async () => {
        const item = current();
        const plan = planDozerMove({ item, operations: store.get('operations'), employees: store.get('employees'), toProject: toSelect.value,
          leftOn: leftOn.value, arrivedOn: arrivedOn.value, moveOperators: crewBox.checked, allowedProjects: projectNames(), today });
        if (plan.error) { summary.textContent = plan.error; return; }
        if (!window.confirm(`${plan.summary}${plan.operators.length ? `\nOperators updated: ${plan.operators.map((o) => o.name).join(', ')}.` : ''}\nSave this move?`)) return;
        save.disabled = true;
        try {
          await store.update('inventory', item.id, plan.inventory);
        } catch (err) {
          summary.textContent = err.message || 'Could not save the move.';
          save.disabled = false;
          return;
        }
        const failed = [];
        for (const op of plan.operators) {
          try { await store.update('employees', op.id, op.patch); } catch (err) { failed.push(`${op.name} (${err.message || 'not saved'})`); }
        }
        let logNote = '';
        if (store.getHealth().dozerMovements?.optionalUnavailable) {
          logNote = 'The move was not logged in Fleet > Movements: run 20261218_dozer_movements.sql in Supabase to keep a history.';
        } else {
          try {
            await store.add('dozerMovements', movementRecordFor({ item, plan, leftOn: leftOn.value, arrivedOn: arrivedOn.value, notes: notes.value, userId: getCurrentUserId() }));
          } catch (err) {
            logNote = `The dozer was moved but the Movements log was not saved (${err.message || 'error'}). Add it in Fleet > Movements.`;
          }
        }
        closeModal();
        const warnings = [failed.length ? `These operators still need their project updated in HR: ${failed.join('; ')}.` : '', logNote].filter(Boolean);
        if (warnings.length) window.alert(`${plan.summary}\n${warnings.join('\n')}`);
        if (onDone) onDone();
      });
      body.append(field('Dozer', dozerSelect), where, leftField, field('Mobilise to', toSelect), arrivedField, crewRow, field('Notes', notes), summary,
        el('p', { class: 'section-subtitle' }, 'Reports before the start date stay on the old project. Diesel in the tank travels with the dozer.'),
        el('div', { class: 'modal-actions' }, [el('button', { type: 'button', class: 'btn btn-ghost', onClick: closeModal }, 'Cancel'), save]));
      sync();
    } });
  }

  // Every move and demobilisation, newest first. Admin can correct a record;
  // correcting a dozer's latest movement also corrects where it is booked now.
  function renderMovementsTab() {
    actionSlot.innerHTML = '';
    body.innerHTML = '';
    const unavailable = !!store.getHealth().dozerMovements?.optionalUnavailable;
    const isAdmin = getCurrentTier() === 'Admin';
    if (isAdmin) actionSlot.appendChild(el('button', { class: 'btn btn-primary', onClick: () => openMoveForm(refresh) }, 'Move / Demobilize Dozer'));
    if (unavailable) {
      body.appendChild(el('p', { class: 'backup-warning', role: 'alert' }, 'The movement log is not set up yet. Run 20261218_dozer_movements.sql once in Supabase. Until then dozers can still be moved, but the move is not logged here.'));
      return;
    }
    const dozerFilter = el('select', { 'aria-label': 'Dozer' }, [el('option', { value: '' }, 'All dozers'),
      ...fleetItems().map((i) => i.name).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map((n) => el('option', { value: n }, n))]);
    dozerFilter.addEventListener('change', refresh);
    body.appendChild(el('div', { class: 'filter-bar' }, [el('label', { class: 'filter-field' }, [el('span', {}, 'Dozer'), dozerFilter])]));
    const tableSlot = el('div');
    body.appendChild(tableSlot);

    function refresh() {
      const rows = sortMovements(store.get('dozerMovements')).filter((m) => !dozerFilter.value || m.equipment === dozerFilter.value);
      renderTable(tableSlot, {
        priorityColumns: ['equipment', 'toProject', 'startedOn', 'actions'],
        mobileColumns: ['equipment', 'toProject', 'startedOn', 'actions'],
        columns: [
          { key: 'leftOn', label: 'Left on', render: (r) => (r.leftOn ? formatDate(r.leftOn) : '—') },
          { key: 'equipment', label: 'Dozer' },
          { key: 'fromProject', label: 'From', wrap: true, render: (r) => r.fromProject || '—' },
          { key: 'toProject', label: 'To', wrap: true, render: (r) => r.toProject || 'Demobilised (no project)' },
          { key: 'startedOn', label: 'Started on', render: (r) => (r.startedOn ? formatDate(r.startedOn) : '—') },
          { key: 'operators', label: 'Operators moved', wrap: true, render: (r) => r.operators || '—' },
          { key: 'notes', label: 'Notes', wrap: true, render: (r) => r.notes || '—' },
          { key: 'createdBy', label: 'Recorded by', render: (r) => store.find('employees', r.createdBy)?.name || r.createdBy || '—' },
          ...(isAdmin ? [{ key: 'actions', label: '', render: (r) => actionButtons({
            onEdit: () => openMovementEditForm(r, refresh),
            onDelete: async () => {
              if (!confirmDelete(`${r.equipment} movement of ${formatDate(r.startedOn || r.leftOn)}`)) return;
              if (!window.confirm('This removes the log entry only. It does not move the dozer back. To correct where the dozer is, edit the entry instead. Delete it?')) return;
              try { await store.remove('dozerMovements', r.id); refresh(); } catch (err) { window.alert(err.message || 'Could not delete this entry.'); }
            },
          }) }] : []),
        ],
        rows,
        emptyText: 'No movements logged yet. Use Move / Demobilize Dozer; earlier moves are not backfilled.',
      });
    }

    function openMovementEditForm(record, done) {
      const names = selectableProjects(store.get('projects')).map((p) => p.name);
      const withOwn = (value) => [...new Set([...names, value].filter(Boolean))];
      const projectSelect = (label, none, current) => ({ options: [{ value: '', label: none }, ...withOwn(current).map((n) => ({ value: n, label: n }))] });
      const item = fleetItems().find((i) => i.name === record.equipment) || null;
      const latest = sortMovements(store.get('dozerMovements').filter((m) => m.equipment === record.equipment))[0];
      const effect = latest && latest.id === record.id
        ? `This is the latest movement of ${record.equipment}: saving also corrects where it is booked now (current project and start date).`
        : 'An earlier movement: saving corrects the log only. The dozer\'s current project is not changed.';
      openModal({
        title: `Correct movement · ${record.equipment}`,
        fields: [
          { name: 'equipment', label: 'Dozer', type: 'readonly', displayValue: record.equipment },
          { name: 'fromProject', label: 'Left project (blank if it was off every project)', type: 'select', ...projectSelect('', '— None —', record.fromProject) },
          { name: 'leftOn', label: 'Date it left', type: 'date' },
          { name: 'toProject', label: 'Went to project (blank = demobilised)', type: 'select', ...projectSelect('', '— Demobilised (no project) —', record.toProject) },
          { name: 'startedOn', label: 'Date it started there', type: 'date' },
          { name: 'notes', label: 'Notes', type: 'textarea' },
          { name: 'effect', label: 'What saving does', type: 'readonly', displayValue: effect },
        ],
        initial: record,
        submitLabel: 'Save correction',
        onSubmit: async (data) => {
          const plan = planMovementEdit({ record, edit: data, item, movements: store.get('dozerMovements'),
            allowedProjects: names, today: todayISOString() });
          if (plan.error) throw new Error(plan.error);
          await store.update('dozerMovements', record.id, plan.recordPatch);
          if (plan.inventory && item) await store.update('inventory', item.id, plan.inventory);
          done();
        },
      });
    }

    refresh();
  }

  function renderRosterTab() {
    actionSlot.innerHTML = '';
    actionSlot.appendChild(el('button', { class: 'btn btn-secondary', onClick: () => openMoveForm(refresh) }, 'Move / Demobilize Dozer'));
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
        priorityColumns: ['name','currentProject','fleetStatus','nextService','totalHours','actions'],
        mobileColumns: ['name','currentProject','fleetStatus','nextService','totalHours','actions'],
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
      const allCosts=getCurrentUserId()==='EMP-26'?buildMaintenanceCostReport(maintenanceCostContext()):null;
      const totalSpend=allCosts?allCosts.total:logs.reduce((sum,m)=>sum+Number(m.cost||0),0);
      const thisMonthSpend=allCosts?buildMaintenanceCostReport(maintenanceCostContext(),{from:todayISOString().slice(0,7)+'-01',to:todayISOString()}).total:logs.filter(m=>monthKey(m.date)===monthKey(todayISOString())).reduce((sum,m)=>sum+Number(m.cost||0),0);
      const scheduledCount = logs.filter((m) => m.status === 'Scheduled' || m.status === 'In Progress').length;

      summarySlot.innerHTML = '';
      const grid = el('div', { class: 'stats-grid' }, [
        statCard({ label: allCosts?'Recorded Maintenance Cost':'Logged Maintenance Value', value: formatCurrency(totalSpend) }),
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
          { key: 'cost', label: 'Logged Cost (reference)', render: (r) => formatCurrency(r.cost) },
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
      document.querySelector('#modalRoot .modal-form')?.classList.add('maintenance-job-form');
    }

    refresh();
  }

  setTab('roster');
}


