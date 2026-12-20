import {buildDieselStatement} from '../dieselStatement.js';
import {loadDataView} from '../pageModules.js';
import { dieselRateAsOf } from '../rateHistory.js';
import { selectableProjects, selectableEmployees, selectableMachines, machineProjectAsOf } from '../selectionOptions.js';
import { stationAdvanceBalances, siteFuelIssues, siteFuelComparisons, siteFuelRecoveries, isTankLoss, maintenanceFuelDetails } from '../fuelLedger.js';
import { store } from '../store.js';
import { todayISOString } from '../dateUtils.js';
import { formatCurrency, formatDate, el, dateInRange } from '../utils.js';
import { sectionHeader, statCard, statusPill, renderTable, actionButtons, openModal, confirmDelete, dateRangeFields } from '../ui.js';
import { FUEL_STATIONS } from '../constants.js';
import { fleetItems } from '../fleetData.js';
import { allDieselReceipts } from '../dieselSupplyStore.js';
import { stationBalances as creditBalances } from './fuelCredit.js';
import { getCurrentTier, filterByProject } from '../session.js';
import { reconcileSiteDay, reconcileDozerDay } from '../dieselReconciliation.js';
import { dieselEquipmentName } from '../dieselReportChain.js';

function projectOptions() {
  return filterByProject(selectableProjects(store.get('projects')), 'name').map((p) => ({ value: p.name, label: p.name }));
}

function fleetOptions() {
  return selectableMachines(fleetItems()).map((i) => ({ value: i.name, label: i.name }));
}

function employeeOptions() {
  return [{ value: '', label: '— Not specified —' }, ...selectableEmployees(store.get('employees')).map((e) => ({ value: e.id, label: `${e.name} (${e.role})` }))];
}

function employeeName(id) {
  return store.get('employees').find((e) => e.id === id)?.name || '—';
}

// ---------------------------------------------------------------------
// Level 1 — Station Ledger: prepay a station, it owes back litres/funds
// as it supplies diesel. The supply side is the SAME diesel_receipts
// records used by Fleet Management -> Diesel Tracking (tagged with a
// station here) — not a separate ledger — so a receipt logged there
// automatically draws down the right station's balance here.
// ---------------------------------------------------------------------

function prepaymentFields() {
  return [
    { name: 'date', label: 'Date', type: 'date', required: true },
    { name: 'station', label: 'Filling Station', type: 'select', required: true, options: FUEL_STATIONS.map((s) => ({ value: s, label: s })) },
    { name: 'amount', label: 'Amount Paid (₦)', type: 'number', required: true, min: 0 },
    { name: 'unitPriceAgreed', label: 'Agreed Unit Price (₦/litre)', type: 'number', required: true, min: 0 },
    { name: 'reference', label: 'Reference (receipt #, transfer ref, etc.)' },
    { name: 'notes', label: 'Notes', type: 'textarea' },
  ];
}

// Balance is derived live from every prepayment and every diesel receipt
// tagged to that station — never stored — the same "derive, don't
// persist" approach used by Fuel Credit Tracking's stationBalances(),
// just pointed the other way: balance > 0 here means the STATION still
// owes diesel/funds, not the company.
export function stationPrepayBalances() {
  return stationAdvanceBalances(store.get('dieselStationPrepayments'), allDieselReceipts(), creditBalances());
}

function renderStationLedgerTab(container) {
  container.innerHTML = '';
  const actionSlot = el('div');
  container.appendChild(sectionHeader(
    'Station Ledger — Level 1',
    'Diesel prepaid to a filling station, drawn down as diesel arrives from it — plus what the company owes a station that supplies on credit (Midejab), from Fuel Credit',
    actionSlot,
  ));
  actionSlot.appendChild(el('button', { class: 'btn btn-primary', onClick: () => openPrepaymentForm() }, '+ Log Prepayment'));

  const summarySlot = el('div');
  container.appendChild(summarySlot);
  const balancesContainer = el('div');
  container.appendChild(balancesContainer);
  container.appendChild(el('p', { class: 'backup-warning' }, "Unallocated deliveries need review. Credit debt is separate; negative balances indicate over-delivery."));
  container.appendChild(el('h3', { class: 'subsection-title' }, 'Prepayments'));
  const prepaymentsContainer = el('div');
  container.appendChild(prepaymentsContainer);

  function refresh() {
    const balances = stationPrepayBalances();
    const totalDieselOwed = balances.reduce((sum, b) => sum + Math.max(0, b.balanceDiesel), 0);
    const totalFundsOwed = balances.reduce((sum, b) => sum + Math.max(0, b.balanceFunds), 0);
    const totalCreditOwed = balances.reduce((sum, b) => sum + b.creditOwed, 0);
    const outstandingCount = balances.filter((b) => b.status !== 'Fully Settled').length;

    summarySlot.innerHTML = '';
    summarySlot.appendChild(el('div', { class: 'stats-grid compact-record-stats' }, [
      statCard({ label: 'Diesel Owed by Stations', value: `${totalDieselOwed.toLocaleString()} L`, tone: totalDieselOwed ? 'warning' : 'good' }),
      statCard({ label: 'Funds Value Still Owed', value: formatCurrency(totalFundsOwed), tone: totalFundsOwed ? 'warning' : 'good' }),
      statCard({ label: 'We Owe Stations (on credit)', value: formatCurrency(totalCreditOwed), tone: totalCreditOwed ? 'critical' : 'good', hint: 'From Fuel Credit (Purchasing)' }),
      statCard({ label: 'Stations With a Balance', value: String(outstandingCount), tone: outstandingCount ? 'warning' : 'good' }),
    ]));

    renderTable(balancesContainer, {pageSize:50,
      // Eight figures fit one row at the compact size; short headings keep the full names in CSV and card labels.
      compactColumns: ['station', 'totalPrepaid', 'litresPurchased', 'litresSupplied', 'balanceDiesel', 'balanceFunds', 'creditOwed', 'status'],
      columns: [
        { key: 'station', label: 'Station' },
        { key: 'totalPrepaid', label: 'Total Prepaid', shortLabel: 'Prepaid', numeric: true, render: (r) => formatCurrency(r.totalPrepaid) },
        { key: 'litresPurchased', label: 'Litres Purchased', shortLabel: 'Litres bought', numeric: true, render: (r) => `${r.litresPurchased.toLocaleString()} L` },
        { key: 'litresSupplied', label: 'Litres Supplied', shortLabel: 'Litres supplied', numeric: true, render: (r) => `${r.litresSupplied.toLocaleString()} L` },
        { key: 'balanceDiesel', label: 'Station Owes Us (Diesel)', shortLabel: 'Owes us (L)', numeric: true, render: (r) => el('strong', { class: r.balanceDiesel > 0 ? 'text-critical' : 'text-good' }, `${r.balanceDiesel.toLocaleString()} L`) },
        { key: 'balanceFunds', label: 'Station Owes Us (Funds)', shortLabel: 'Owes us (₦)', numeric: true, render: (r) => el('strong', { class: r.balanceFunds > 0 ? 'text-critical' : 'text-good' }, formatCurrency(r.balanceFunds)) },
        { key: 'creditOwed', label: 'We Owe Station (Credit)', shortLabel: 'We owe (credit)', numeric: true, render: (r) => el('strong', { class: r.creditOwed > 0 ? 'text-critical' : 'text-good' }, formatCurrency(r.creditOwed)) },
        { key: 'status', label: 'Status', render: (r) => statusPill(r.status) },
      ],
      rows: balances,
      emptyText: 'No prepayments logged yet.',
      rowClass: (r) => (r.status === 'Outstanding' ? 'row-critical' : r.status === 'Partially Settled' ? 'row-warning' : undefined),
    });

    const rows = store.get('dieselStationPrepayments').slice().sort((a, b) => (a.date < b.date ? 1 : -1));
    renderTable(prepaymentsContainer, {pageSize:50,
      columns: [
        { key: 'date', label: 'Date', render: (r) => formatDate(r.date) },
        { key: 'station', label: 'Station' },
        { key: 'amount', label: 'Amount Paid', render: (r) => formatCurrency(r.amount) },
        { key: 'unitPriceAgreed', label: 'Agreed Unit Price', render: (r) => formatCurrency(r.unitPriceAgreed) },
        { key: 'reference', label: 'Reference', render: (r) => r.reference || '—' },
        {
          key: 'actions',
          label: '',
          render: (r) => actionButtons({
            onEdit: () => openPrepaymentForm(r),
            onDelete: async () => {
              if (!confirmDelete(`${r.station} prepayment on ${formatDate(r.date)}`)) return;
              try {
                await store.remove('dieselStationPrepayments', r.id);
                refresh();
              } catch (err) {
                window.alert(err.message || 'Could not delete this prepayment.');
              }
            },
          }),
        },
      ],
      rows,
      emptyText: 'No prepayments logged yet.',
    });
  }

  function openPrepaymentForm(record) {
    openModal({
      title: record ? 'Edit Prepayment' : 'Log Prepayment',
      fields: prepaymentFields(),
      initial: record || { date: todayISOString() },
      submitLabel: record ? 'Save Changes' : 'Log Prepayment',
      onSubmit: async (data) => {
        if (record) await store.update('dieselStationPrepayments', record.id, data);
        else await store.add('dieselStationPrepayments', data);
        refresh();
      },
    });
  }

  refresh();
}

// ---------------------------------------------------------------------
// Level 2 — Site Distribution: a project's dump-tank stock. New Supply
// reuses diesel_receipts (tagged with a project), Distributed is a new
// per-dozer handout log.
// ---------------------------------------------------------------------

function otherUseFields() {
  return [
    { name: 'date', label: 'Date', type: 'date', required: true },
    { name: 'project', label: 'Site / Project', type: 'select', required: true, options: projectOptions() },
    { name: 'purpose', label: 'Use', type: 'select', required: true, options: [
      { value: 'Maintenance', label: 'Repair / maintenance' },
      { value: 'Vehicle', label: 'Vehicle / transport' },
      { value: 'Debris Burning', label: 'Burning debris' },
      { value: 'Generator', label: 'Generator / site power' },
      { value: 'Other', label: 'Other site use' },
    ] },
    { name: 'recipient', label: 'Issued to / used for', required: true },
    { name: 'litres', label: 'Litres Issued', type: 'number', required: true, min: 0 },
    { name: 'distributedBy', label: 'Distributed By', type: 'select', options: employeeOptions() },
    { name: 'notes', label: 'Details / authorization', type: 'textarea' },
  ];
}

function distributionFields() {
  return [
    { name: 'date', label: 'Date', type: 'date', required: true },
    { name: 'project', label: 'Site / Project', type: 'select', required: true, options: projectOptions() },
    { name: 'equipment', label: 'Dozer / Equipment', type: 'select', required: true, options: fleetOptions() },
    { name: 'litres', label: 'Litres Distributed', type: 'number', required: true, min: 0 },
    { name: 'distributedBy', label: 'Distributed By', type: 'select', options: employeeOptions() },
    { name: 'notes', label: 'Notes', type: 'textarea' },
  ];
}

// "Distributed" is read straight from Daily Operations reports'
// dieselSupplied field (siteName = project), not from the
// diesel_site_distributions log below — a supervisor filing a report with
// Diesel Supplied filled in IS the distribution event, whether or not
// anyone pre-logged it here first. This also avoids double-counting: when
// a distribution record here seeds a report's Diesel Supplied field (see
// operations.js recomputeDieselSupplied), the litres already live in the
// report; summing diesel_site_distributions on top of that would count it
// twice.
function siteDieselLedger(from, to) {
  const receipts = [...allDieselReceipts(), ...siteFuelRecoveries(store.get('dieselSiteDistributions'))].filter((r) => r.project);
  const issues = siteFuelIssues(store.get('dieselSiteDistributions'), store.get('operations'));
  return filterByProject(store.get('projects'), 'name').map((p) => {
    const openingReceipts = from ? receipts.filter((r) => r.project === p.name && r.date < from).reduce((sum, r) => sum + r.litres, 0) : 0;
    const openingDistributed = from ? issues.filter((o) => o.project === p.name && o.date < from).reduce((sum, o) => sum + (o.litres || 0), 0) : 0;
    const opening = openingReceipts - openingDistributed;
    const newInRange = receipts.filter((r) => r.project === p.name && dateInRange(r.date, from, to)).reduce((sum, r) => sum + r.litres, 0);
    const distributedInRange = issues.filter((o) => o.project === p.name && dateInRange(o.date, from, to)).reduce((sum, o) => sum + (o.litres || 0), 0);
    return { name: p.name, opening, newInRange, distributedInRange, closing: opening + newInRange - distributedInRange };
  });
}

export function renderSiteDistributionTab(container, options={}) {
  container.innerHTML = '';
  const actionSlot = el('div');
  container.appendChild(sectionHeader(
    'Site Distribution — Level 2',
    "Calculated site stock: opening balance + deliveries − distribution = closing balance. Confirm it in Daily Reconciliation with a physical count.",
    actionSlot,
  ));
  actionSlot.appendChild(el('button', { class: 'btn btn-primary', onClick: () => openBatchForm() }, 'Confirm Daily Dozer Diesel'));
  actionSlot.appendChild(el('button', { class: 'btn btn-ghost', onClick: () => openSupplyForm() }, '+ New Supply from Station'));
  actionSlot.appendChild(el('button', { class: 'btn btn-ghost', onClick: () => openOtherUseForm() }, '+ Other Diesel Use'));
  actionSlot.appendChild(el('button', { class: 'btn btn-ghost', onClick: () => openTankDrillForm() }, '+ Drill to Site Stock'));
  actionSlot.appendChild(el('button', { class: 'btn btn-ghost', onClick: () => openTankLossForm() }, '+ Record Tank Loss'));
  actionSlot.appendChild(el('button', { class: 'btn btn-ghost', onClick: () => openMaintenanceFuelForm() }, '+ Maintenance Diesel Use'));

  const entrySlot = el('div');
  container.appendChild(entrySlot);
  const filterBar = el('div', { class: 'filter-bar' });
  const { fromInput, toInput, elements } = dateRangeFields({ onChange: () => refresh() });
  elements.forEach((e) => filterBar.appendChild(e));
  container.appendChild(filterBar);

  const ledgerContainer = el('div');
  container.appendChild(ledgerContainer);
  container.appendChild(el('h3', { class: 'subsection-title' }, 'Distributions'));
  container.appendChild(el('p', { class: 'section-subtitle' }, 'Drilling adds fuel from a dozer tank to site stock. Later distributions to one or more dozers reduce site stock; direct historical tank transfers stay separate.'));
  const suppliesContainer = el('div');
  container.appendChild(el('h3', { class: 'subsection-title' }, 'New Supply / Station Collections'));
  container.appendChild(el('p', { class: 'section-subtitle' }, 'Diesel collections logged in Fuel Credit appear here automatically. Assign the site on older unassigned collections to include them in site stock; do not log a second receipt.'));
  container.appendChild(suppliesContainer);
  const pendingContainer = el('div');
  container.appendChild(el('h3', { class: 'subsection-title' }, 'Manager reports vs site distributions'));
  container.appendChild(el('p', { class: 'section-subtitle' }, 'Compare manager-reported diesel with the site-confirmed daily total. Once confirmed, the site figure overrides the report in stock and dashboard calculations.'));
  container.appendChild(pendingContainer);
  const distributionsContainer = el('div');
  container.appendChild(distributionsContainer);

  function refresh() {
    const ledgerRows = siteDieselLedger(fromInput.value, toInput.value);
    renderTable(ledgerContainer, {pageSize:50,
      compactColumns: ["name","opening","newInRange","distributedInRange","closing"],
      columns: [
        { key: 'name', label: 'Site / Project' },
        { key: 'opening', label: 'Opening', render: (r) => `${r.opening.toLocaleString()} L` },
        { key: 'newInRange', label: 'New Supply', render: (r) => `${r.newInRange.toLocaleString()} L` },
        { key: 'distributedInRange', label: 'Distributed', render: (r) => `${r.distributedInRange.toLocaleString()} L` },
        { key: 'closing', label: 'Closing', render: (r) => el('strong', {}, `${r.closing.toLocaleString()} L`) },
      ],
      rows: ledgerRows,
      emptyText: 'No projects yet.',
    });

    const supplies = filterByProject(allDieselReceipts(), 'project').filter(r => dateInRange(r.date, fromInput.value, toInput.value)).sort((a, b) => b.date.localeCompare(a.date));
    renderTable(suppliesContainer, {pageSize:50,
      compactColumns: ["date","station","litres","project","action"],
      columns: [
        { key: 'date', label: 'Date', render: (r) => formatDate(r.date) },
        { key: 'station', label: 'Station' },
        { key: 'litres', label: 'New Supply', render: (r) => `${Number(r.litres || 0).toLocaleString()} L` },
        { key: 'project', label: 'Site / Project', render: (r) => r.project || 'Unassigned' },
        { key: 'reference', label: 'Source', render: r => r.fromFuelCredit ? 'Station collection' : 'Diesel receipt' },
        { key: 'action', label: '', render: (r) => r.project ? 'Included in site stock' : r.fromFuelCredit ? el('button', { class: 'btn btn-ghost', type: 'button', onClick: () => assignCreditSupply(r) }, 'Assign site') : 'Assign site in Diesel Tracking' },
      ],
      rows: supplies,
      emptyText: 'No Fuel Credit diesel collections in this period.',
    });

    const comparisons = filterByProject(siteFuelComparisons(store.get('dieselSiteDistributions'), store.get('operations')), 'project')
      .filter(r => dateInRange(r.date, fromInput.value, toInput.value)).sort((a, b) => b.date.localeCompare(a.date) || a.equipment.localeCompare(b.equipment));
    renderTable(pendingContainer, {pageSize:50,
      compactColumns: ["date","project","equipment","reported","confirmed","difference","status","action"],
      columns: [
        { key: 'date', label: 'Date', render: r => formatDate(r.date) },
        { key: 'project', label: 'Project' },
        { key: 'equipment', label: 'Dozer' },
        { key: 'reported', label: 'Manager report', render: r => `${r.reported.toLocaleString()} L` },
        { key: 'confirmed', label: 'Site confirmed', render: r => `${r.confirmed.toLocaleString()} L` },
        { key: 'difference', label: 'Difference', render: r => `${r.difference.toLocaleString()} L` },
        { key: 'status', label: 'Review', render: r => !r.hasConfirmation ? 'Awaiting site confirmation' : Math.abs(r.difference) <= 0.05 ? 'Matched' : 'Site total overrides report' },
        { key: 'action', label: '', render: r => !r.hasConfirmation ? 'Use Confirm Daily Dozer Diesel' : 'Confirmed' },
      ], rows: comparisons, emptyText: 'No manager reports or site distributions in this period.',
    });
    const rows = filterByProject(store.get('dieselSiteDistributions'), 'project').filter(r => dateInRange(r.date, fromInput.value, toInput.value))
      .filter(r => !(Number(r.litres) === 0 && /^\[Superseded:/i.test(String(r.notes || '')))).slice().sort((a, b) => (a.date < b.date ? 1 : -1));
    renderTable(distributionsContainer, {pageSize:50,
      compactColumns: ["date","equipment","purpose","litres","project","actions"],
      priorityColumns: ["date","equipment","litres","project","actions"],
      columns: [
        { key: 'date', label: 'Date', render: (r) => formatDate(r.date) },
        { key: 'project', label: 'Site / Project' },
        { key: 'purpose', label: 'Use', render: (r) => maintenanceFuelDetails(r) ? 'Maintenance — ' + maintenanceFuelDetails(r).kind : isTankLoss(r) ? 'Tank Loss' : r.purpose || 'Dozer' },
        { key: 'equipment', label: 'Dozer / Equipment', render: (r) => r.equipment || '—' },
        { key: 'recipient', label: 'Issued to / for', render: (r) => r.recipient || '—' },
        { key: 'litres', label: 'Litres', render: (r) => `${r.litres.toLocaleString()} L` },
        { key: 'distributedBy', label: 'Distributed By', render: (r) => employeeName(r.distributedBy) },
        { key: 'maintenanceCost', label: 'Maintenance fuel cost', render: (r) => maintenanceFuelDetails(r) ? formatCurrency(maintenanceFuelDetails(r).cost) : '—' },
        { key: 'notes', label: 'Notes', render: (r) => maintenanceFuelDetails(r) ? `${maintenanceFuelDetails(r).hours} hrs × 20 L/hr; ${maintenanceFuelDetails(r).reason}` : r.notes || '—' },
        {
          key: 'actions',
          label: '',
          render: (r) => actionButtons({
            onEdit: () => maintenanceFuelDetails(r) ? openMaintenanceFuelForm(r) : isTankLoss(r) ? openTankLossForm(r) : r.purpose === 'Tank Transfer' ? openTankTransferForm(r) : r.purpose === 'Tank Drill' ? openTankDrillForm(r) : r.purpose && r.purpose !== 'Dozer' ? openOtherUseForm(r) : openBatchForm(r.date, r.project),
            onDelete: async () => {
              if (!confirmDelete(`Diesel issued for ${r.equipment || r.recipient || r.purpose} on ${formatDate(r.date)}`)) return;
              try {
                await store.remove('dieselSiteDistributions', r.id);
                refresh();
              } catch (err) {
                window.alert(err.message || 'Could not delete this distribution.');
              }
            },
          }),
        },
      ],
      rows,
      emptyText: 'No distributions logged yet.',
    });
  }

  function openSupplyForm() {
    openModal({ title: 'New Supply from Station', fields: [
      { name: 'date', label: 'Collection date', type: 'date', required: true },
      { name: 'project', label: 'Receiving project', type: 'select', required: true, options: projectOptions() },
      { name: 'station', label: 'Station', type: 'select', required: true, options: FUEL_STATIONS.map(s => ({ value: s, label: s })) },
      { name: 'litres', label: 'Physical litres collected', type: 'number', required: true, min: 0.01, step: 0.01 },
      { name: 'unitPrice', label: 'Price per litre (₦)', type: 'number', required: true, min: 0.01, step: 0.01 },
      { name: 'reference', label: 'Collection reference / waybill' },
      { name: 'notes', label: 'Notes', type: 'textarea' },
    ], initial: { date: todayISOString(), unitPrice: 1900 }, submitLabel: 'Record New Supply', onSubmit: async data => {
      if (!(Number(data.litres) > 0 && Number(data.unitPrice) > 0)) throw new Error('Enter positive litres and price.');
      const existing = store.get('fuelCreditCollections').find(r => r.fuelType === 'Diesel' && r.project === data.project && r.station === data.station && r.date === data.date && Number(r.litres) === Number(data.litres) && (r.reference || '') === (data.reference || ''));
      if (existing) throw new Error('This collection is already recorded. Check New Supply before adding it again.');
      await store.add('fuelCreditCollections', { ...data, fuelType: 'Diesel' });
      refresh();
    } });
  }

  function openBatchForm(initialDate = todayISOString(), initialProject = '') {
    entrySlot.innerHTML = '';
    const form = el('div', { class: 'card', style: 'padding:16px;margin:16px 0;width:100%;max-width:760px;box-sizing:border-box' });
    const field = (label, input) => el('label', { class: 'field', style: 'margin-bottom:12px' }, [el('span', { class: 'field-label' }, label), input]);
    const date = el('input', { type: 'date', required: true, value: initialDate });
    const project = el('select', { required: true }, [el('option', { value: '' }, 'Select project'), ...projectOptions().map(p => el('option', { value: p.value }, p.label))]);
    project.value = initialProject;
    if(options.confirmOnly){date.disabled=true;project.disabled=true;}
    const by = el('select', {}, employeeOptions().map(p => el('option', { value: p.value }, p.label)));
    const notes = el('textarea', { rows: 2 });
    const list = el('div', { style: 'overflow-x:auto' });
    const confirmedTotal = el('p', { role: 'status', 'aria-live': 'polite', class: 'card', style: 'padding:12px;font-weight:600' });
    const error = el('p', { role: 'alert' });
    let saving = false;

    function drawMachines() {
      list.innerHTML = '';
      confirmedTotal.textContent = 'Select a project to see the saved confirmed total.';
      if (!project.value) return;
      const machines = selectableMachines(fleetItems()).filter(m => machineProjectAsOf(m, date.value, store.get('operations'), store.get('machineStatusReports'), todayISOString()) === project.value);
      const comparisons = new Map(siteFuelComparisons(store.get('dieselSiteDistributions'), store.get('operations'))
        .filter(r => r.date === date.value && r.project === project.value).map(r => [dieselEquipmentName(r.equipment), r]));
      const savedConfirmations = [...comparisons.values()].filter(r => r.hasConfirmation);
      const savedLitres = savedConfirmations.reduce((total, r) => total + Number(r.confirmed || 0), 0);
      confirmedTotal.textContent = `Saved confirmed total: ${savedLitres.toLocaleString(undefined, { maximumFractionDigits: 2 })} L · ${savedConfirmations.length} dozer(s) · ${formatDate(date.value)}. Unsaved changes are not included.`;
      const columns = 'minmax(110px,1fr) minmax(110px,140px) minmax(125px,155px) minmax(65px,85px)';
      list.appendChild(el('div', { style: `display:grid;grid-template-columns:${columns};gap:10px;min-width:530px;font-weight:600;margin-top:12px` }, [
        el('span', {}, 'Dozer'), el('span', {}, 'Manager submitted'), el('span', {}, 'Site confirmed'), el('span', {}, ''),
      ]));
      for (const machine of machines) {
        const name = dieselEquipmentName(machine.name);
        const comparison = comparisons.get(name);
        const qty = el('input', { type: 'number', min: 0, step: 0.01, inputmode: 'decimal',
          value: comparison?.hasConfirmation ? comparison.confirmed : '',
          placeholder: 'Litres', 'aria-label': `Site confirmed litres for ${machine.name}` });
        const save = el('button', { type: 'button', class: 'btn btn-primary btn-sm' }, 'Save');
        save.addEventListener('click', async () => {
          if (saving) return;
          const litres = Number(qty.value);
          if (qty.value === '' || !Number.isFinite(litres) || litres < 0) {
            error.textContent = 'Enter a valid site-confirmed total, including 0 L when no diesel was issued.';
            return;
          }
          if (!projectOptions().some(p => p.value === project.value)) {
            error.textContent = 'Select a valid project.';
            return;
          }
          saving = true; save.disabled = true; error.textContent = '';
          try {
            const existing = store.get('dieselSiteDistributions').filter(row =>
              row.date === date.value && row.project === project.value &&
              (row.purpose || 'Dozer') === 'Dozer' && dieselEquipmentName(row.equipment) === name);
            if (existing.length) {
              // Preserve earlier physical entries in the audit trail, but leave
              // one effective daily total for all stock and dashboard views.
              for (const old of existing.slice(1)) {
                await store.update('dieselSiteDistributions', old.id, {
                  litres: 0,
                  notes: `${old.notes || ''} [Superseded: ${old.litres} L included in daily total ${existing[0].id}]`.trim(),
                });
              }
              await store.update('dieselSiteDistributions', existing[0].id, {
                litres, distributedBy: by.value || existing[0].distributedBy || null,
                notes: notes.value || existing[0].notes || null,
              });
            } else {
              await store.add('dieselSiteDistributions', {
                date: date.value, project: project.value, equipment: machine.name,
                litres, purpose: 'Dozer', recipient: null,
                distributedBy: by.value || null, notes: notes.value || null,
              });
            }
            refresh();
            drawMachines();
            options.onSaved?.();
          } catch (err) {
            error.textContent = err.message || 'Could not save this site confirmation. Refresh and check the ledger before retrying.';
          } finally { saving = false; save.disabled = false; }
        });
        list.appendChild(el('div', { style: `display:grid;grid-template-columns:${columns};gap:10px;align-items:center;min-width:530px;margin:10px 0` }, [
          el('span', {}, machine.name),
          el('span', {}, `${Number(comparison?.reported || 0).toLocaleString()} L`),
          qty, save,
        ]));
      }
      if (!machines.length) list.appendChild(el('p', {}, 'No dozers are assigned to this project on this date.'));
    }
    form.append(el('h3', {}, 'Confirm daily diesel by dozer'),
      el('p', {}, 'Enter the total physically issued to each dozer for this date. If it was fueled twice, enter the combined total once. Site confirmed overrides the manager report for stock and dashboard calculations.'),
      field('Date', date), field('Project', project), field('Confirmed by', by), field('Notes (optional)', notes),
      confirmedTotal, list, error, el('button', { type: 'button', class: 'btn btn-ghost', onClick: () => { entrySlot.innerHTML = ''; } }, 'Close'));
    project.addEventListener('change', drawMachines);
    date.addEventListener('change', drawMachines);
    entrySlot.appendChild(form);
    drawMachines();
  }

  function assignCreditSupply(receipt) {
    const collection = store.get('fuelCreditCollections').find((c) => c.id === receipt.id);
    if (!collection) { window.alert('Source collection not found. Refresh the data and try again.'); return; }
    openModal({
      title: 'Assign Fuel Credit supply to site',
      fields: [{ name: 'project', label: 'Site / Project', type: 'select', required: true, options: [
        { value: '', label: '— Select project —' },
        ...selectableProjects(store.get('projects')).map((p) => ({ value: p.name, label: p.name })),
      ] }],
      initial: { project: collection.project || '' },
      submitLabel: 'Assign Site',
      onSubmit: async ({ project }) => {
        if (!project || !store.get('projects').some((p) => p.name === project)) throw new Error('Select a valid project.');
        await store.update('fuelCreditCollections', collection.id, { ...collection, project });
        refresh();
      },
    });
  }

  function openMaintenanceFuelForm(record) {
    const existing = maintenanceFuelDetails(record);
    const options = fleetOptions();
    if (record?.equipment && !options.some(o => o.value === record.equipment))
      options.unshift({ value: record.equipment, label: record.equipment + ' (historical)' });
    openModal({
      title: record ? 'Correct Maintenance Diesel Use' : 'Maintenance Diesel Use — 20 L per hour',
      fields: [
        { name: 'date', label: 'Date', type: 'date', required: true },
        { name: 'project', label: 'Project', type: 'select', required: true, options: projectOptions() },
        { name: 'equipment', label: 'Dozer', type: 'select', required: true, options },
        { name: 'kind', label: 'Maintenance use', type: 'select', required: true, options: [
          { value: 'Idling', label: 'Idling during repairs' }, { value: 'Test running', label: 'Test running during maintenance' },
        ] },
        { name: 'hours', label: 'Hours (diesel = hours × 20 L)', type: 'number', required: true, min: 0.01, step: 0.01 },
        { name: 'distributedBy', label: 'Recorded by', type: 'select', required: true, options: employeeOptions() },
        { name: 'reason', label: 'Repair / maintenance reference and explanation', type: 'textarea', required: true },
      ],
      initial: record ? { ...record, ...existing } : { date: todayISOString(), kind: 'Idling' },
      submitLabel: record ? 'Save Maintenance Use' : 'Record Maintenance Use',
      onSubmit: async data => {
        const hours = Number(data.hours);
        const price = record && record.date === data.date && existing ? existing.unitPrice : dieselRateAsOf(data.date, data.project);
        if (!Number.isFinite(hours) || hours <= 0) throw new Error('Enter positive maintenance hours.');
        if (!(price > 0)) throw new Error('A diesel purchase price is needed for this date before maintenance cost can be recorded.');
        if (!String(data.reason || '').trim()) throw new Error('Enter the repair reference and explanation.');
        const payload = { date: data.date, project: data.project, equipment: data.equipment,
          distributedBy: data.distributedBy, purpose: 'Tank Drill', recipient: null,
          litres: Math.round(hours * 20 * 100) / 100,
          notes: '[MAINTENANCE FUEL] ' + JSON.stringify({ kind: data.kind, hours, unitPrice: price, reason: data.reason.trim() }) };
        if (!record && store.get('dieselSiteDistributions').some(row => row.date === data.date && row.project === data.project &&
          row.equipment === data.equipment && row.notes === payload.notes)) throw new Error('This maintenance use is already recorded. Edit the existing entry.');
        if (record) await store.update('dieselSiteDistributions', record.id, payload);
        else await store.add('dieselSiteDistributions', payload);
        refresh();
      },
    });
  }

  function openTankLossForm(record) {
    const options = fleetOptions();
    if (record?.equipment && !options.some(o => o.value === record.equipment))
      options.unshift({ value: record.equipment, label: record.equipment + ' (historical)' });
    openModal({
      title: record ? 'Correct Tank Loss' : 'Record Tank Loss',
      fields: [
        { name: 'date', label: 'Loss date', type: 'date', required: true },
        { name: 'project', label: 'Project', type: 'select', required: true, options: projectOptions() },
        { name: 'equipment', label: 'Dozer', type: 'select', required: true, options },
        { name: 'litres', label: 'Litres lost (not recovered)', type: 'number', required: true, min: 0.01, step: 0.01 },
        { name: 'distributedBy', label: 'Recorded by', type: 'select', required: true, options: employeeOptions() },
        { name: 'notes', label: 'Cause, evidence/reference and verification details', type: 'textarea', required: true },
      ],
      initial: record ? { ...record, notes: String(record.notes || '').replace(/^\[TANK LOSS\]\s*/, '') } : { date: todayISOString() },
      submitLabel: record ? 'Save Loss Correction' : 'Record Loss',
      onSubmit: async data => {
        if (!Number.isFinite(Number(data.litres)) || Number(data.litres) <= 0) throw new Error('Enter positive litres lost.');
        if (!String(data.notes || '').trim()) throw new Error('Explain the loss and supporting verification.');
        if (!record && store.get('dieselSiteDistributions').some(row => isTankLoss(row) &&
          row.date === data.date && row.equipment === data.equipment && row.project === data.project))
          throw new Error('A tank loss already exists for this dozer and date. Edit the existing loss to avoid a duplicate deduction.');
        // Reuse the existing audited tank-withdrawal record. The loss marker
        // excludes it from recoveries: no fuel is added to ground stock.
        const payload = { ...data, litres: Number(data.litres), purpose: 'Tank Drill',
          recipient: null, notes: '[TANK LOSS] ' + data.notes.trim() };
        if (record) await store.update('dieselSiteDistributions', record.id, payload);
        else await store.add('dieselSiteDistributions', payload);
        refresh();
      },
    });
  }

  function openTankDrillForm(record) {
    const donorOptions = fleetOptions();
    if (record?.equipment && !donorOptions.some(o => o.value === record.equipment))
      donorOptions.unshift({ value: record.equipment, label: record.equipment + ' (historical)' });
    openModal({
      title: record ? 'Correct Drilled Diesel' : 'Drill Diesel into Site Stock',
      fields: [
        { name: 'date', label: 'Drilling date', type: 'date', required: true },
        { name: 'project', label: 'Receiving project', type: 'select', required: true, options: projectOptions() },
        { name: 'equipment', label: 'Drilled from dozer', type: 'select', required: true, options: donorOptions },
        { name: 'litres', label: 'Litres recovered on ground', type: 'number', required: true, min: 0.01, step: 0.01 },
        { name: 'distributedBy', label: 'Recorded by', type: 'select', options: employeeOptions() },
        { name: 'notes', label: 'Tank reading / reason', type: 'textarea' },
      ],
      initial: record || { date: todayISOString() },
      submitLabel: record ? 'Save Correction' : 'Record Drilling',
      onSubmit: async data => {
        if (!(Number(data.litres) > 0)) throw new Error('Enter positive litres.');
        const payload = { ...data, purpose: 'Tank Drill', recipient: null };
        if (record) await store.update('dieselSiteDistributions', record.id, payload);
        else await store.add('dieselSiteDistributions', payload);
        refresh();
      },
    });
  }

  function openTankTransferForm(record) {
    const historicalOptions = fleetOptions();
    for (const name of [record?.equipment, record?.recipient]) {
      if (name && !historicalOptions.some(o => o.value === name)) historicalOptions.unshift({ value: name, label: name + ' (historical)' });
    }
    openModal({
      title: record ? 'Correct Tank Transfer' : 'Drill Diesel from Dozer Tank',
      fields: [
        { name: 'date', label: 'Transfer date', type: 'date', required: true },
        { name: 'project', label: 'Project', type: 'select', required: true, options: projectOptions() },
        { name: 'equipment', label: 'Drilled from dozer', type: 'select', required: true, options: historicalOptions },
        { name: 'recipient', label: 'Transferred into dozer', type: 'select', required: true, options: historicalOptions },
        { name: 'litres', label: 'Litres transferred', type: 'number', required: true, min: 0.01, step: 0.01 },
        { name: 'distributedBy', label: 'Recorded by', type: 'select', options: employeeOptions() },
        { name: 'notes', label: 'Reason / tank reading', type: 'textarea' },
      ],
      initial: record || { date: todayISOString() },
      submitLabel: record ? 'Save Transfer' : 'Record Tank Transfer',
      onSubmit: async data => {
        if (data.equipment === data.recipient) throw new Error('Choose two different dozers.');
        if (!(Number(data.litres) > 0)) throw new Error('Enter positive litres.');
        const payload = { ...data, purpose: 'Tank Transfer' };
        if (record) await store.update('dieselSiteDistributions', record.id, payload);
        else await store.add('dieselSiteDistributions', payload);
        refresh();
      },
    });
  }

  function openDistributionForm(record, suggestion = null) {
    if (!projectOptions().length) { window.alert('Add a project first.'); return; }
    if (!fleetOptions().length) { window.alert('Add a fleet asset first.'); return; }
    openModal({
      title: record ? 'Edit Distribution' : suggestion ? 'Confirm Reported Distribution' : 'Log Distribution',
      fields: distributionFields(),
      initial: record || suggestion || { date: todayISOString() },
      submitLabel: record ? 'Save Changes' : suggestion ? 'Confirm Distribution' : 'Log Distribution',
      onSubmit: async (data) => {
        const payload = { ...data, purpose: 'Dozer', recipient: null };
        if (!record && !suggestion && store.get('dieselSiteDistributions').some(r => (r.purpose || 'Dozer') === 'Dozer' && r.date === data.date && r.project === data.project && r.equipment === data.equipment)) throw new Error('A confirmed distribution already exists for this dozer, site and date. Edit it instead.');
        if (record) await store.update('dieselSiteDistributions', record.id, payload);
        else await store.add('dieselSiteDistributions', payload);
        refresh();
      },
    });
  }

  function openOtherUseForm(record) {
    if (!projectOptions().length) { window.alert('Add a project first.'); return; }
    openModal({
      title: record ? 'Edit Other Diesel Use' : 'Log Other Diesel Use',
      fields: otherUseFields(),
      initial: record || { date: todayISOString(), purpose: 'Maintenance' },
      submitLabel: record ? 'Save Changes' : 'Log Diesel Use',
      onSubmit: async (data) => {
        const payload = { ...data, equipment: null };
        if (record) await store.update('dieselSiteDistributions', record.id, payload);
        else await store.add('dieselSiteDistributions', payload);
        refresh();
      },
    });
  }

  refresh();
  if(options.confirmOnly){container.replaceChildren(entrySlot);openBatchForm(options.date||todayISOString(),options.project||'');}
}

export function renderDailyReconciliationTab(container, options={}) {
  container.innerHTML = '';
  container.appendChild(sectionHeader('Daily Diesel Reconciliation',
    'Check project deliveries against dozer fueling, other site uses, and the physical site-tank count. Dozer closing figures come from daily reports.'));
  const controls = el('div', { class: 'filter-bar' });
  const dateInput = el('input', { type: 'date', value: todayISOString() });
  const projectSelect = el('select', {}, projectOptions().map((p) => el('option', { value: p.value }, p.label)));
  if(options.date)dateInput.value=options.date;
  if(options.project && projectOptions().some(p=>p.value===options.project))projectSelect.value=options.project;
  controls.appendChild(el('label', { class: 'filter-field' }, [el('span', {}, 'Date'), dateInput]));
  controls.appendChild(el('label', { class: 'filter-field' }, [el('span', {}, 'Project'), projectSelect]));
  if (['Admin', 'Supervisor'].includes(getCurrentTier())) controls.appendChild(el('button', { class: 'btn btn-primary', type: 'button', onClick: () => openCountForm() }, '+ Record Physical Site Count'));
  container.appendChild(controls);
  const result = el('div');
  container.appendChild(result);

  function refresh() {
    result.innerHTML = '';
    const project = projectSelect.value;
    const date = dateInput.value;
    if (!project || !date) return;
    const distributions = store.get('dieselSiteDistributions');
    const operations = store.get('operations');
    const counts = store.get('dieselStockCounts');
    const site = reconcileSiteDay({ project, date, receipts: allDieselReceipts(), distributions, operations, counts });
    result.appendChild(el('p', { class: 'section-subtitle' }, site.verified
      ? `Opening is based on the last physical site count (${formatDate(site.lastCountDate)}), plus later movements.`
      : 'No earlier project stock count is available. Opening is provisional from recorded movements.'));
    const cards = el('div', { class: 'stats-grid compact-record-stats' }, [
      statCard({ label: 'Opening on site', value: `${site.opening.toLocaleString()} L` }),
      statCard({ label: 'Added to site stock today', value: `${site.supplied.toLocaleString()} L`, hint: site.recovered ? `${site.recovered.toLocaleString()} L recovered by drilling` : undefined }),
      statCard({ label: 'To dozers', value: `${site.dozerIssued.toLocaleString()} L` }),
      statCard({ label: 'Other site uses', value: `${site.otherIssued.toLocaleString()} L` }),
      statCard({ label: 'Expected on ground', value: `${site.expected.toLocaleString()} L`, tone: site.expected < 0 ? 'critical' : undefined }),
      statCard({ label: 'Physical count', value: site.measured === null ? 'Not recorded' : `${site.measured.toLocaleString()} L`, hint: site.postCountSupply ? `Before ${site.postCountSupply.toLocaleString()} L delivery; closing is projected` : undefined }),
      statCard({ label: 'Site variance', value: site.variance === null ? 'Not verified' : `${site.variance.toLocaleString()} L`, hint: site.status, tone: site.status.includes('investigate') || site.status.includes('Over-allocated') ? 'critical' : undefined }),
    ]);
    result.appendChild(cards);
    const unassigned = allDieselReceipts().filter((r) => r.date === date && !r.project);
    if (unassigned.length) result.appendChild(el('p', { class: 'section-subtitle text-warning' },
      `${unassigned.length} delivery record(s) (${unassigned.reduce((n, r) => n + Number(r.litres || 0), 0).toLocaleString()} L) have no project. Assign them in Purchase & Supply before reconciliation.`));
    result.appendChild(el('h3', { class: 'subsection-title' }, 'Dozer accountability'));
    result.appendChild(el('p', { class: 'section-subtitle' }, 'Reported closing can be auto-calculated in Daily Operations. Verify unusual figures with an actual tank reading and the work report. Site-count tolerance: 5 L or 2%, whichever is higher. Mark non-tank repair issues with “maintenance diesel” in the distribution notes and keep a supporting maintenance record.'));
    const table = el('div'); result.appendChild(table);
    renderTable(table, {pageSize:50,
      compactColumns: ["equipment","opening","issued","tankLoss","used","expected","reported","status"], columns: [
      { key: 'equipment', label: 'Dozer' },
      { key: 'opening', label: 'Opening in tank', render: (r) => r.opening === null ? '—' : `${r.opening.toLocaleString()} L` },
      { key: 'issued', label: 'Distribution log', render: (r) => `${r.issued.toLocaleString()} L` },
      { key: 'maintenanceFuel', label: 'Maintenance fuel', render: (r) => `${Number(r.maintenanceFuel || 0).toLocaleString()} L` },
      { key: 'tankLoss', label: 'Tank loss', render: (r) => `${Number(r.tankLoss || 0).toLocaleString()} L` },
      { key: 'otherUse', label: 'Non-tank issue', render: (r) => `${r.otherUse.toLocaleString()} L` },
      { key: 'reportIssued', label: 'Daily report supply', render: (r) => `${r.reportIssued.toLocaleString()} L` },
      { key: 'used', label: 'Used', render: (r) => `${r.used.toLocaleString()} L` },
      { key: 'expected', label: 'Expected closing', render: (r) => r.expected === null ? '—' : `${r.expected.toLocaleString()} L` },
      { key: 'reported', label: 'Reported closing', render: (r) => r.reported === null ? '—' : `${r.reported.toLocaleString()} L` },
      { key: 'status', label: 'Review', render: (r) => r.status },
    ], rows: reconcileDozerDay({ project, date, distributions, operations, fleet: fleetItems() }), emptyText: 'No dozer distribution or daily report for this project and date.' });
  }
  function openCountForm() {
    openModal({ title: 'Record Physical Site Count', fields: [
      { name: 'date', label: 'Date', type: 'date', required: true },
      { name: 'project', label: 'Project', type: 'select', required: true, options: projectOptions() },
      { name: 'countedLitres', label: 'Litres physically on ground', type: 'number', required: true, min: 0 },
      { name: 'countedBy', label: 'Counted by', type: 'select', required: true, options: employeeOptions().filter((e) => e.value) },
      { name: 'countBasis', label: 'Count basis', type: 'select', required: true, options: [
        { value: 'closing', label: 'Verified closing physical count' },
        { value: 'preliminary', label: 'Pre-movement / placeholder (does not reset stock)' },
      ] },
      { name: 'notes', label: 'Method / notes', type: 'textarea' },
    ], initial: { date: dateInput.value, project: projectSelect.value, countBasis: 'closing' }, submitLabel: 'Save Count',
    onSubmit: async (data) => {
      // Count basis is a form control, not a diesel_stock_counts column.
      // Persist the established notes marker used by every stock calculation.
      const { countBasis, ...payload } = data;
      if (!['closing', 'preliminary'].includes(countBasis)) throw new Error('Select the count basis.');
      const litres = Number(payload.countedLitres);
      if (!Number.isFinite(litres) || litres < 0) throw new Error('Enter valid non-negative litres.');
      const notes = String(payload.notes || '').trim().replace(/^NON_CLOSING_COUNT:\s*/i, '');
      payload.countedLitres = litres;
      payload.notes = countBasis === 'preliminary'
        ? 'NON_CLOSING_COUNT: ' + (notes || 'Pre-movement / placeholder count; does not reset closing stock.')
        : notes || null;
      await store.add('dieselStockCounts', payload);
      refresh();
      options.onSaved?.();
    } });
  }
  dateInput.addEventListener('change', refresh);
  projectSelect.addEventListener('change', refresh);
  refresh();
  if(options.countOnly && ['Admin','Supervisor'].includes(getCurrentTier())){container.replaceChildren();openCountForm();}
}

// ---------------------------------------------------------------------
// Level 3 — Dozer Discrepancy Report: read-only, derived entirely from
// Daily Operations rows already on record. openingDiesel already equals
// prior closing + today's supplied (operations.js recomputeOpeningDiesel),
// so "expected closing" is always re-derivable as opening − used, and any
// gap against what was actually saved as closingDiesel (which may be a
// real tank dip overriding the computed estimate) is the discrepancy.
// ---------------------------------------------------------------------

function dozerDiscrepancies(from, to, equipmentFilter) {
  const dozers = equipmentFilter ? fleetItems().filter((d) => d.name === equipmentFilter) : fleetItems();
  return dozers.map((d) => {
    const rows = store.get('operations')
      .filter((o) => o.equipment === d.name && dateInRange(o.date, from, to))
      .slice()
      .sort((a, b) => (a.date < b.date ? -1 : 1));
    const model = buildDieselStatement({operations:store.get('operations'),distributions:store.get('dieselSiteDistributions'),inventory:[{...d,category:'Heavy Equipment'}]},
      {from,to,dozers:[d.name]});
    const group=model.groups[0],end=group?.rows.at(-1);
    const distributed=group?.totals.suppliedDrilled??0, used=group?.totals.used??0;
    const last=rows.at(-1),closingReported=end?.physical??null,closingExpected=end?.closing??null;
    const discrepancy=closingReported!==null&&closingExpected!==null?closingReported-closingExpected:null;
    let status = 'OK';
    if (discrepancy !== null) {
      const threshold = Math.max(5, Math.abs(closingExpected) * 0.02);
      if (Math.abs(discrepancy) > threshold) status = 'Variance';
      else if (Math.abs(discrepancy) > 0.01) status = 'Minor Variance';
    }
    return { name: d.name, reportsLogged: rows.length, distributed, used, closingReported, closingExpected, discrepancy, status, lastDate: last?.date };
  });
}

function renderDiscrepancyReportTab(container) {
  container.innerHTML = '';
  container.appendChild(sectionHeader(
    'Dozer Discrepancy Report — Level 3',
    "Compare expected closing stock with the reported tank count to identify variances.",
  ));

  const filterBar = el('div', { class: 'filter-bar' });
  const { fromInput, toInput, elements } = dateRangeFields({ onChange: () => refresh() });
  const equipmentSelect = el('select', {}, [
    el('option', { value: '' }, 'All Dozers'),
    ...fleetItems().map((d) => el('option', { value: d.name }, d.name)),
  ]);
  elements.forEach((e) => filterBar.appendChild(e));
  filterBar.appendChild(el('label', { class: 'filter-field' }, [el('span', {}, 'Dozer'), equipmentSelect]));
  container.appendChild(filterBar);

  const tableContainer = el('div');
  container.appendChild(tableContainer);

  function refresh() {
    const rows = dozerDiscrepancies(fromInput.value, toInput.value, equipmentSelect.value);
    renderTable(tableContainer, {pageSize:50,
      compactColumns: ["name","distributed","used","closingExpected","closingReported","discrepancy","status"],
      columns: [
        { key: 'name', label: 'Dozer' },
        { key: 'reportsLogged', label: 'Reports Logged' },
        { key: 'distributed', label: 'Distributed', render: (r) => `${r.distributed.toLocaleString()} L` },
        { key: 'used', label: 'Used', render: (r) => `${r.used.toLocaleString()} L` },
        { key: 'closingExpected', label: 'Closing Expected', render: (r) => (r.closingExpected === null ? '—' : `${r.closingExpected.toLocaleString()} L`) },
        { key: 'closingReported', label: 'Physical Tank Reading', render: (r) => (r.closingReported === null ? '—' : `${r.closingReported.toLocaleString()} L`) },
        {
          key: 'discrepancy',
          label: 'Discrepancy',
          render: (r) => {
            if (r.discrepancy === null) return '—';
            const label = `${r.discrepancy > 0 ? '+' : ''}${r.discrepancy.toLocaleString()} L`;
            return el('strong', { class: r.status === 'Variance' ? 'text-critical' : (r.status === 'Minor Variance' ? 'text-warning' : 'text-good') }, label);
          },
        },
        { key: 'status', label: 'Status', render: (r) => statusPill(r.status) },
      ],
      rows,
      emptyText: 'No fleet assets yet.',
      rowClass: (r) => (r.status === 'Variance' ? 'row-critical' : r.status === 'Minor Variance' ? 'row-warning' : undefined),
    });
  }

  equipmentSelect.addEventListener('change', refresh);
  refresh();
}

export function renderDieselManagement(container) {
  container.innerHTML = '';

  const canViewFinance = ['Admin','Accounts'].includes(getCurrentTier());
  let tab = canViewFinance ? 'station' : 'site', tabVersion = 0;
  const tabBar = el('div', { class: 'tab-bar' });
  const stationTabBtn = el('button', { class: 'tab-btn', type: 'button', onClick: () => setTab('station') }, 'Station Ledger');
  const siteTabBtn = el('button', { class: 'tab-btn', type: 'button', onClick: () => setTab('site') }, 'Site Distribution');
  const reportTabBtn = el('button', { class: 'tab-btn', type: 'button', onClick: () => setTab('report') }, 'Variances');
  const reconcileTabBtn = el('button', { class: 'tab-btn', type: 'button', onClick: () => setTab('reconcile') }, 'Daily Reconciliation');
  const trackingTabBtn = el('button', { class: 'tab-btn', type: 'button', onClick: () => setTab('tracking') }, 'Tracking');
  const vouchersTabBtn = el('button', { class: 'tab-btn', type: 'button', onClick: () => setTab('vouchers') }, 'Vouchers');
  const workflowTabBtn=el('button',{class:'tab-btn',type:'button',onClick:()=>setTab('workflow')},'Fuel Workflow');
  tabBar.appendChild(workflowTabBtn);
  const plannerTabBtn = el('button', { class: 'tab-btn', type: 'button', onClick: () => setTab('planner') }, 'Planner');
  tabBar.appendChild(plannerTabBtn);
  tabBar.appendChild(vouchersTabBtn);
  if (canViewFinance) tabBar.appendChild(stationTabBtn);
  tabBar.appendChild(siteTabBtn);
  tabBar.appendChild(reconcileTabBtn);
  tabBar.appendChild(trackingTabBtn);
  tabBar.appendChild(reportTabBtn);
  container.appendChild(tabBar);

  const body = el('div');
  const statementTab=el('button',{class:'tab-btn',type:'button',onClick:()=>setTab('statement')},'Daily Statement');
  tabBar.appendChild(statementTab);
  const rangeStatementTab=el('button',{class:'tab-btn',type:'button',onClick:()=>setTab('rangeStatement')},'Diesel Statement');
  tabBar.appendChild(rangeStatementTab);
  container.appendChild(body);

  function setTab(next) {
    if (next === 'station' && !canViewFinance) return;
    tab = next;
    const version = ++tabVersion;
    statementTab.classList.toggle('active',tab==='statement');
    rangeStatementTab.classList.toggle('active',tab==='rangeStatement');
    workflowTabBtn.classList.toggle('active',tab==='workflow');
    stationTabBtn.classList.toggle('active', tab === 'station');
    siteTabBtn.classList.toggle('active', tab === 'site');
    reportTabBtn.classList.toggle('active', tab === 'report');
    reconcileTabBtn.classList.toggle('active', tab === 'reconcile');
    trackingTabBtn.classList.toggle('active', tab === 'tracking');
    vouchersTabBtn.classList.toggle('active', tab === 'vouchers');
    plannerTabBtn.classList.toggle('active', tab === 'planner');
    const loaders = {
      rangeStatement: () => loadDataView('views/dieselStatement.js',() => import('./dieselStatement.js').then(m => m.renderDieselStatement)),
      statement: () => loadDataView('views/projectWorkspace.js',() => import('./projectWorkspace.js').then(m => m.renderProjectDieselStatement)),
      workflow: () => loadDataView('views/fuelWorkflow.js',() => import('./fuelWorkflow.js').then(m => m.renderFuelWorkflow)),
      tracking: () => loadDataView('views/dieselTracking.js',() => import('./dieselTracking.js').then(m => m.renderDieselTracking)),
      planner: () => loadDataView('views/agoPlanner.js',() => import('./agoPlanner.js').then(m => m.renderAgoPlanner)),
      vouchers: () => loadDataView('views/fuelingVouchers.js',() => import('./fuelingVouchers.js').then(m => m.renderFuelingVouchers)),
    };
    if(loaders[tab]) {
      body.replaceChildren(el('p', {role:'status'}, 'Loading…'));
      loaders[tab]().then(render => { if(version === tabVersion && body.isConnected) render(body); })
        .catch(() => { if(version === tabVersion && body.isConnected) body.replaceChildren(el('p', {}, 'Could not load this tab.'), el('button', {type:'button',class:'btn btn-ghost',onClick:()=>setTab(next)}, 'Retry')); });
    }
    else if (tab === 'station') renderStationLedgerTab(body);
    else if (tab === 'site') renderSiteDistributionTab(body);
    else if (tab === 'reconcile') renderDailyReconciliationTab(body);
    else if (tab === 'report') renderDiscrepancyReportTab(body);
  }

  setTab(tab);
}




