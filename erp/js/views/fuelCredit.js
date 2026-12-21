import { requireFinanceAccess } from './financeGuard.js';
import { store } from '../store.js';
import { todayISOString } from '../dateUtils.js';
import { formatCurrency, formatDate, el, dateInRange, ico } from '../utils.js';
import { sectionHeader, statCard, statusPill, renderTable, actionButtons, openModal, confirmDelete, dateRangeFields } from '../ui.js';
import { FUEL_STATIONS, FUEL_TYPES } from '../constants.js';
import { printFuelCreditStatement } from '../print.js';
import { pmsKind } from '../dashboardBasis.js';
import { selectableProjects } from '../selectionOptions.js';

function collectionFields() {
  return [
    { name: 'date', label: 'Date', type: 'date', required: true },
    { name: 'project', label: 'Project / Site', type: 'select', required: true, options: [{ value: '', label: '— Select project —' }, ...selectableProjects(store.get('projects')).map((p) => ({ value: p.name, label: p.name }))] },
    { name: 'station', label: 'Filling Station', type: 'select', required: true, options: FUEL_STATIONS.map((s) => ({ value: s, label: s })) },
    { name: 'fuelType', label: 'Fuel Type', type: 'select', required: true, options: FUEL_TYPES.map((t) => ({ value: t, label: t })) },
    { name: 'pmsUse', label: 'PMS used for (required for PMS)', type: 'select', options: [
      { value: '', label: '— Select PMS use —' },
      { value: 'Tacoma', label: 'Tacoma vehicle' }, { value: 'Bikes', label: 'Bikes / motorcycles' },
      { value: 'Maintenance', label: 'Repairs / maintenance' }, { value: 'Other', label: 'Other / specify in notes' },
    ] },
    { name: 'litres', label: 'Litres Collected', type: 'number', required: true, min: 0 },
    { name: 'unitPrice', label: 'Unit Price (₦/litre)', type: 'number', required: true, min: 0 },
    { name: 'reference', label: 'Reference (waybill, invoice #, etc.)' },
    { name: 'notes', label: 'Notes', type: 'textarea' },
  ];
}

function paymentFields() {
  return [
    { name: 'date', label: 'Date', type: 'date', required: true },
    { name: 'station', label: 'Filling Station', type: 'select', required: true, options: FUEL_STATIONS.map((s) => ({ value: s, label: s })) },
    { name: 'amount', label: 'Amount Paid (₦)', type: 'number', required: true, min: 0 },
    { name: 'reference', label: 'Reference (receipt #, transfer ref, etc.)' },
    { name: 'notes', label: 'Notes', type: 'textarea' },
  ];
}

// A collection whose notes start with "UNCONFIRMED:" has been reported by a
// manager but not yet confirmed by the station. Its litres still count for
// site stock, but it is left out of what we owe until the station confirms.
export function isUnconfirmedCollection(c) {
  return /^\s*UNCONFIRMED:/i.test(c?.notes || '');
}

function collectionAmount(c) {
  if (isUnconfirmedCollection(c)) return 0;
  return (c.litres || 0) * (c.unitPrice || 0);
}

// The balance owed to a station is derived live from every collection and
// payment on record — never stored — so it's always correct with no
// separate reconciliation step, the same "derive, don't persist" approach
// used for diesel stock reconciliation and dozer owner settlements.
export function stationBalances() {
  const collections = store.get('fuelCreditCollections');
  const payments = store.get('fuelCreditPayments');
  const stations = [...new Set([...collections.map((c) => c.station), ...payments.map((p) => p.station)])];

  return stations.map((station) => {
    const stationCollections = collections.filter((c) => c.station === station);
    const totalCollected = stationCollections.reduce((sum, c) => sum + collectionAmount(c), 0);
    const totalPaid = payments.filter((p) => p.station === station).reduce((sum, p) => sum + p.amount, 0);
    const balance = totalCollected - totalPaid;
    const dieselLitres = stationCollections.filter((c) => c.fuelType === 'Diesel').reduce((sum, c) => sum + c.litres, 0);
    const pmsLitres = stationCollections.filter((c) => c.fuelType === 'PMS').reduce((sum, c) => sum + c.litres, 0);
    let status = 'Outstanding';
    if (balance <= 0) status = 'Fully Settled';
    else if (totalPaid > 0) status = 'Partially Settled';
    return { station, dieselLitres, pmsLitres, totalCollected, totalPaid, balance, status };
  }).sort((a, b) => b.balance - a.balance);
}

// A running-balance statement for one station: a single Brought Forward
// figure (every collection/payment dated before `from`, netted down to one
// opening number — same "derive, don't persist" balance as stationBalances)
// followed by one row per day inside [from, to] that actually had activity,
// each carrying the balance forward. A day where the only "collection" is a
// litres=1 placeholder (an opening-balance/gap-fill adjustment entered
// directly against the ledger, not a real fuel pickup — see Fuel Credit
// Tracking's notes on those) is flagged isAdjustment so the printout can
// show it as a plain balance adjustment instead of a nonsensical "1 L".
export function stationStatement(station, from, to) {
  const collections = store.get('fuelCreditCollections').filter((c) => c.station === station);
  const payments = store.get('fuelCreditPayments').filter((p) => p.station === station);
  const before = (iso) => iso < from;

  const broughtForward = collections.filter((c) => before(c.date)).reduce((sum, c) => sum + collectionAmount(c), 0)
    - payments.filter((p) => before(p.date)).reduce((sum, p) => sum + p.amount, 0);

  const inRange = (iso) => dateInRange(iso, from, to);
  const dates = [...new Set([
    ...collections.filter((c) => inRange(c.date)).map((c) => c.date),
    ...payments.filter((p) => inRange(p.date)).map((p) => p.date),
  ])].sort();

  let running = broughtForward;
  const rows = dates.map((date) => {
    const dayCollections = collections.filter((c) => c.date === date);
    const dayPayments = payments.filter((p) => p.date === date);
    const dieselLitres = dayCollections.filter((c) => c.fuelType === 'Diesel').reduce((sum, c) => sum + c.litres, 0);
    const pmsLitres = dayCollections.filter((c) => c.fuelType === 'PMS').reduce((sum, c) => sum + c.litres, 0);
    const collectedAmount = dayCollections.reduce((sum, c) => sum + collectionAmount(c), 0);
    const paidAmount = dayPayments.reduce((sum, p) => sum + p.amount, 0);
    running += collectedAmount - paidAmount;
    return {
      date,
      dieselLitres,
      pmsLitres,
      collectedAmount,
      paidAmount,
      runningBalance: running,
      isAdjustment: dayCollections.length > 0 && dayCollections.every((c) => c.litres === 1),
    };
  });

  return { broughtForward, rows, closingBalance: running };
}

export function renderFuelCredit(container) {
  if (!requireFinanceAccess(container)) return;
  container.innerHTML = '';

  const actionSlot = el('div');
  container.appendChild(sectionHeader(
    'Fuel Credit Tracking',
    'Diesel and PMS collected on credit from filling stations, kept on record until the balance is partly or fully settled',
    actionSlot,
  ));
  actionSlot.appendChild(el('button', { class: 'btn btn-primary', onClick: () => import('./stationCollectionWizard.js').then((m) => m.openStationCollection(refresh)) }, '+ Collect, deliver and issue'));
  actionSlot.appendChild(el('button', { class: 'btn btn-ghost', onClick: () => openCollectionForm() }, '+ Log Collection'));
  actionSlot.appendChild(el('button', { class: 'btn btn-ghost', onClick: () => openPaymentForm() }, '+ Log Payment'));

  const filterBar = el('div', { class: 'filter-bar' });
  const stationSelect = el('select', {}, [
    el('option', { value: '' }, 'All Stations'),
    ...FUEL_STATIONS.map((s) => el('option', { value: s }, s)),
  ]);
  const today = todayISOString();
  const { fromInput: statementFrom, toInput: statementTo, elements: statementRangeElements } = dateRangeFields({
    from: `${today.slice(0, 7)}-01`, to: today, fromLabel: 'Statement From', toLabel: 'Statement To', presets: false,
  });
  filterBar.appendChild(el('label', { class: 'filter-field' }, [el('span', {}, 'Station'), stationSelect]));
  statementRangeElements.forEach((e) => filterBar.appendChild(e));
  const printStatementBtn = el('button', { type: 'button', class: 'btn btn-ghost' }, [ico('printer'), 'Print Statement']);
  printStatementBtn.addEventListener('click', () => {
    if (!stationSelect.value) {
      window.alert('Choose a specific station first — a statement (with a Brought Forward balance) only makes sense for one station at a time.');
      return;
    }
    const statement = stationStatement(stationSelect.value, statementFrom.value, statementTo.value);
    printFuelCreditStatement(stationSelect.value, statement, { from: statementFrom.value, to: statementTo.value });
  });
  filterBar.appendChild(printStatementBtn);
  container.appendChild(filterBar);

  const summarySlot = el('div');
  container.appendChild(summarySlot);

  const balancesContainer = el('div');
  container.appendChild(balancesContainer);

  container.appendChild(el('h3', { class: 'subsection-title' }, 'Collections'));
  const collectionsContainer = el('div');
  container.appendChild(collectionsContainer);

  container.appendChild(el('h3', { class: 'subsection-title' }, 'Payments / Settlements'));
  const paymentsContainer = el('div');
  container.appendChild(paymentsContainer);

  function refresh() {
    const station = stationSelect.value;
    const balances = stationBalances();
    const totalOwed = balances.reduce((sum, b) => sum + Math.max(0, b.balance), 0);
    const outstandingCount = balances.filter((b) => b.status !== 'Fully Settled').length;

    summarySlot.innerHTML = '';
    summarySlot.appendChild(el('div', { class: 'stats-grid' }, [
      statCard({ label: 'Total We Owe Stations', value: formatCurrency(totalOwed), tone: totalOwed ? 'critical' : 'good' }),
      statCard({ label: 'Stations With a Balance', value: String(outstandingCount), tone: outstandingCount ? 'warning' : 'good' }),
    ]));

    renderTable(balancesContainer, {
      columns: [
        { key: 'station', label: 'Station' },
        { key: 'dieselLitres', label: 'Diesel Collected', render: (r) => `${r.dieselLitres.toLocaleString()} L` },
        { key: 'pmsLitres', label: 'PMS Collected', render: (r) => `${r.pmsLitres.toLocaleString()} L` },
        { key: 'totalCollected', label: 'Total Collected', render: (r) => formatCurrency(r.totalCollected) },
        { key: 'totalPaid', label: 'Total Paid', render: (r) => formatCurrency(r.totalPaid) },
        { key: 'balance', label: 'We Owe Station', render: (r) => el('strong', { class: r.balance > 0 ? 'text-critical' : 'text-good' }, formatCurrency(r.balance)) },
        { key: 'status', label: 'Status', render: (r) => statusPill(r.status) },
      ],
      rows: balances,
      emptyText: 'No fuel collected on credit yet.',
      rowClass: (r) => (r.status === 'Outstanding' ? 'row-critical' : r.status === 'Partially Settled' ? 'row-warning' : undefined),
    });

    let collectionRows = store.get('fuelCreditCollections').slice().sort((a, b) => (a.date < b.date ? 1 : -1));
    if (station) collectionRows = collectionRows.filter((r) => r.station === station);
    renderTable(collectionsContainer, {
      columns: [
        { key: 'date', label: 'Date', render: (r) => formatDate(r.date) },
        { key: 'station', label: 'Station' },
        { key: 'fuelType', label: 'Fuel Type' },
        { key: 'project', label: 'Project', render: (r) => r.project || 'Unassigned (older record)' },
        { key: 'pmsUse', label: 'PMS Used For', render: (r) => r.fuelType === 'PMS' ? ({ tacoma: 'Tacoma', bikes: 'Bikes', maintenance: 'Maintenance', unexplained: 'Unallocated / other' }[pmsKind(r)]) : '—' },
        { key: 'litres', label: 'Litres', render: (r) => `${r.litres.toLocaleString()} L` },
        { key: 'unitPrice', label: 'Unit Price', render: (r) => formatCurrency(r.unitPrice) },
        { key: 'amount', label: 'Amount', render: (r) => formatCurrency(collectionAmount(r)) },
        { key: 'reference', label: 'Reference', render: (r) => r.reference || '—' },
        {
          key: 'actions',
          label: '',
          render: (r) => actionButtons({
            onEdit: () => openCollectionForm(r),
            onDelete: async () => {
              if (!confirmDelete(`${r.station} collection on ${formatDate(r.date)}`)) return;
              try {
                await store.remove('fuelCreditCollections', r.id);
                refresh();
              } catch (err) {
                window.alert(err.message || 'Could not delete this collection.');
              }
            },
          }),
        },
      ],
      rows: collectionRows,
      emptyText: 'No collections logged yet.',
    });

    let paymentRows = store.get('fuelCreditPayments').slice().sort((a, b) => (a.date < b.date ? 1 : -1));
    if (station) paymentRows = paymentRows.filter((r) => r.station === station);
    renderTable(paymentsContainer, {
      columns: [
        { key: 'date', label: 'Date', render: (r) => formatDate(r.date) },
        { key: 'station', label: 'Station' },
        { key: 'amount', label: 'Amount Paid', render: (r) => formatCurrency(r.amount) },
        { key: 'reference', label: 'Reference', render: (r) => r.reference || '—' },
        {
          key: 'actions',
          label: '',
          render: (r) => actionButtons({
            onEdit: () => openPaymentForm(r),
            onDelete: async () => {
              if (!confirmDelete(`Payment to ${r.station} on ${formatDate(r.date)}`)) return;
              try {
                await store.remove('fuelCreditPayments', r.id);
                refresh();
              } catch (err) {
                window.alert(err.message || 'Could not delete this payment.');
              }
            },
          }),
        },
      ],
      rows: paymentRows,
      emptyText: 'No payments logged yet.',
    });
  }

  function openCollectionForm(record) {
    openModal({
      title: record ? 'Edit Collection' : 'Log Collection',
      fields: collectionFields(),
      initial: record ? {
        ...record,
        pmsUse: record.fuelType === 'PMS' ? ({ tacoma: 'Tacoma', bikes: 'Bikes', maintenance: 'Maintenance', unexplained: /^\[PMS use: Other\]/i.test(record.notes || '') ? 'Other' : '' }[pmsKind(record)] || '') : '',
        notes: String(record.notes || '').replace(/^\[PMS use: (?:Tacoma|Bikes|Maintenance|Other)\]\s*/i, ''),
      } : { date: todayISOString(), fuelType: 'Diesel' },
      submitLabel: record ? 'Save Changes' : 'Log Collection',
      onSubmit: async (data) => {
        if (data.fuelType === 'PMS' && !data.pmsUse) throw new Error('Choose what this PMS was used for.');
        if (data.fuelType === 'PMS' && data.pmsUse === 'Other' && !String(data.notes || '').trim()) throw new Error('Describe the other PMS use in Notes.');
        const { pmsUse, ...collection } = data;
        collection.notes = data.fuelType === 'PMS'
          ? `[PMS use: ${pmsUse}] ${String(data.notes || '').trim()}`.trim()
          : String(data.notes || '').trim();
        if (record) await store.update('fuelCreditCollections', record.id, collection);
        else await store.add('fuelCreditCollections', collection);
        refresh();
      },
    });
  }

  function openPaymentForm(record) {
    openModal({
      title: record ? 'Edit Payment' : 'Log Payment',
      fields: paymentFields(),
      initial: record || { date: todayISOString() },
      submitLabel: record ? 'Save Changes' : 'Log Payment',
      onSubmit: async (data) => {
        if (record) await store.update('fuelCreditPayments', record.id, data);
        else await store.add('fuelCreditPayments', data);
        refresh();
      },
    });
  }

  stationSelect.addEventListener('change', refresh);
  refresh();
}
