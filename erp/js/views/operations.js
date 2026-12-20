import {dieselReportBalances} from '../dieselTankLedger.js';
import {activityFuel, validateActivities, splitActivityReport, groupActivityReports} from '../multiActivityReport.js';
import { reportDieselPreview, previousDayDieselClosing } from '../reportDieselPreview.js';
import { recentReportRemarks } from '../reportRemarks.js';
import { DIESEL_READING_VARIANCE_LITRES } from '../rules.js';
import { dozerRatesAsOf } from '../rateHistory.js';
import { businessDealEntitlement } from '../dozerRentalPolicy.js';
import { previousDieselClosing, precedingDieselReports, unallocatedDieselSupply } from '../dieselReportChain.js';
import { tankTransferDelta } from '../fuelLedger.js';
import { selectableProjects, selectableEmployees, selectableMachines } from '../selectionOptions.js';
import { operationMilestones } from '../operationMilestones.js';
import { store } from '../store.js';
import { todayISOString } from '../dateUtils.js';
import { formatDate, el, ico } from '../utils.js';
import { renderTable, actionButtons, statusPill, sectionHeader, openCustomModal, closeModal, confirmDelete, statCard } from '../ui.js';
import { OPERATION_TYPES, unitForOperationType, isHaOperationType,isCorrectionOperationType, dieselUsedFor, DEFAULT_DIESEL_RATES } from '../constants.js';
import { filterByProject, getAssignedProject, getCurrentUserId, getCurrentTier } from '../session.js';
import { createAttachmentPicker } from '../attachments.js';
import { formatClock, clockToStorage } from '../clockFormat.js';

function projectOptions() {
  return selectableProjects(store.get('projects')).map((p) => ({ value: p.name, label: p.name }));
}

function employeeOptions() {
  return selectableEmployees(store.get('employees')).filter((e) => e.status !== 'Disengaged' && !e.archivedAt).map((e) => ({ value: e.id, label: `${e.name} (${e.role})` }));
}

function customerOptions() {
  return [{ value: '', label: '— None —' }, ...store.get('customers').map((c) => ({ value: c.id, label: c.name }))];
}

function equipmentOptions() {
  const items = selectableMachines(store.get('inventory')).filter((i) => ['Heavy Equipment', 'Tools', 'Vehicles'].includes(i.category));
  return items.length
    ? items.map((i) => ({ value: i.name, label: i.name }))
    : [{ value: '', label: 'No equipment in inventory' }];
}

function equipmentOwnership(name) {
  return store.get('inventory').find((i) => i.name === name)?.ownership || 'Company';
}

function needsWorkType(name) {
  const ownership = equipmentOwnership(name);
  return ownership === 'Partnership' || ownership === 'Rented';
}

function selectField(name, label, options, value) {
  const select = el('select', { name }, options.map((o) => {
    const opt = el('option', { value: o.value }, o.label);
    if (String(o.value) === String(value ?? '')) opt.setAttribute('selected', 'selected');
    return opt;
  }));
  return el('label', { class: 'field' }, [el('span', { class: 'field-label' }, label), select]);
}

function textField(name, label, type, value, required) {
  if (type === 'time') {
    const stored = el('input', { type: 'hidden', name });
    stored.value = value ? String(value).slice(0, 5) : '';
    const [rawHour, rawMinute] = stored.value ? stored.value.split(':').map(Number) : [null, 0];
    const hour = el('select', { 'aria-label': `${label} hour` }, [el('option', { value: '' }, 'Hour'), ...Array.from({ length: 12 }, (_, i) => el('option', { value: String(i + 1) }, String(i + 1)))]);
    const minute = el('select', { 'aria-label': `${label} minute` }, Array.from({ length: 60 }, (_, i) => el('option', { value: String(i).padStart(2, '0') }, String(i).padStart(2, '0'))));
    const period = el('select', { 'aria-label': `${label} AM or PM` }, ['AM', 'PM'].map((v) => el('option', { value: v }, v)));
    if (rawHour !== null) hour.value = String(rawHour % 12 || 12);
    minute.value = String(rawMinute || 0).padStart(2, '0');
    period.value = rawHour !== null && rawHour >= 12 ? 'PM' : 'AM';
    const sync = () => { stored.value = clockToStorage(hour.value, minute.value, period.value); stored.dispatchEvent(new Event('input', { bubbles: true })); };
    [hour, minute, period].forEach((part) => part.addEventListener('change', sync));
    return el('div', { class: 'field' }, [el('span', { class: 'field-label' }, label), stored, el('div', { class: 'clock-entry' }, [hour, minute, period])]);
  }
  const input = el('input', { type: type || 'text', name, required: required ? 'required' : undefined, step: type === 'number' ? '0.1' : undefined, min: type === 'number' ? 0 : undefined });
  input.value = value ?? '';
  return el('label', { class: 'field' }, [el('span', { class: 'field-label' }, label + (required ? ' *' : '')), input]);
}

function timeStringToMinutes(hhmm) {
  if (!hhmm) return null;
  const [h, m] = hhmm.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  return h * 60 + m;
}

// Most of a daily report repeats yesterday's: the same operator stays on
// the same dozer, a site keeps the same client, and a crew works the same
// operation type for days at a stretch. So rather than making someone
// re-pick all of it every evening, a new report pre-fills each of these
// from the most recent matching report and lets them change what differs.
// Only ever used to seed a NEW report — editing an existing one always
// shows exactly what was saved.
function mostRecent(predicate) {
  return store.get('operations')
    .filter(predicate)
    .sort((a, b) => (a.date < b.date ? 1 : -1))[0] || null;
}

function lastOperatorFor(equipment) {
  if (!equipment) return '';
  return mostRecent((o) => o.equipment === equipment && o.operatorId)?.operatorId || '';
}

function lastCustomerFor(siteName) {
  if (!siteName) return '';
  return mostRecent((o) => o.siteName === siteName && o.customerId)?.customerId || '';
}

function lastOperationTypeFor(equipment, siteName) {
  if (!equipment && !siteName) return '';
  return mostRecent((o) => (!equipment || o.equipment === equipment) && (!siteName || o.siteName === siteName) && o.operationType)?.operationType || '';
}

// A supervisor filing the day's reports is almost always the supervisor on
// them, so default to whoever is logged in — but only if they actually
// exist as an employee record (the dropdown is employee-backed).
function defaultSupervisorId() {
  const id = getCurrentUserId();
  return store.get('employees').some((e) => e.id === id) ? id : '';
}

async function openForm(record, refresh, defaults={}) {
  if (record?.reportGroupId) record = groupActivityReports(store.get('operations').filter(r => r.reportGroupId === record.reportGroupId))[0];
  let multiAvailable = false;
  try { multiAvailable = await store.multiActivityReportsAvailable(); } catch (error) { window.alert(error.message); return; }
  const groupId = record?.reportGroupId || crypto.randomUUID();
  const reportRows = () => store.get('operations').filter(r => !record?.reportGroupId || r.reportGroupId !== record.reportGroupId);
  let safeguards = false;
  try { safeguards = await store.dieselSafeguardsAvailable(); }
  catch (error) { window.alert(error.message); return; }
  if (!employeeOptions().length) {
    window.alert('Add employees first before logging an operations report.');
    return;
  }

  openCustomModal({
    title: record ? 'Edit Daily Report' : 'Log Daily Report',
    wide: true,
    build: (container) => {
      container.classList.add('daily-report-form');
      const today = todayISOString();
      const isNew = !record;
      const seedSite = record?.siteName ?? defaults.project ?? getAssignedProject();

      const dateField = textField('date', 'Date', 'date', record?.date || defaults.date || today, true);
      const siteField = selectField('siteName', 'Project / site', projectOptions(), seedSite);
      const equipmentField = selectField('equipment', 'Dozer', equipmentOptions(), record?.equipment||defaults.equipment);
      const operatorField = selectField('operatorId', 'Operator', employeeOptions(), record?.operatorId);
      const supervisorField = selectField('supervisorId', 'Supervisor', employeeOptions(), isNew ? defaultSupervisorId() : record?.supervisorId);
      const blockNumberField = textField('blockNumber', 'Block / Plot No. (optional)', 'text', record?.blockNumber);
      const customerField = selectField('customerId', 'Client (optional)', customerOptions(), isNew ? lastCustomerFor(seedSite) : record?.customerId);

      const timeResumedField = textField('timeResumed', 'Start time', 'time', record?.timeResumed);
      const timeClosedField = textField('timeClosed', 'Finish time', 'time', record?.timeClosed);
      const downtimeReasonField = selectField('downtimeReason', 'Reason for downtime', [
        { value: '', label: '— None —' },
        { value: 'Dozer Breakdown', label: 'Dozer Breakdown' },
        { value: 'Community Disturbance', label: 'Community Disturbance' },
        { value: 'Operator Delay / Infringement', label: 'Operator Delay / Infringement — deducted hours count against the operator' },
        { value: 'Other', label: 'Other' },
      ], record?.downtimeReason);
      // One box of minutes instead of the old hrs + mins pair — the two
      // columns still exist in the database and are written back out as
      // whole hours + remainder, so old reports and anything reading them
      // keep working unchanged.
      const recordDowntimeMinutes = record
        ? ((Number(record.downtimeHours) || 0) * 60 + (Number(record.downtimeMinutes) || 0)) || null
        : null;
      const downtimeField = textField('downtimeTotalMinutes', 'Downtime (minutes)', 'number', recordDowntimeMinutes);
      const hoursField = textField('hoursWorked', 'Hours worked', 'number', record?.hoursWorked, true);

      let activityRows = [];
      const readActivities = () => activityRows.length ? activityRows.map(row => ({
        id:row.original?.id, updatedAt:row.original?.updatedAt,
        operationType:row.type.querySelector('select').value,
        hoursWorked:activityRows.length === 1 ? Number(hoursField.querySelector('input').value) : Number(row.hours.querySelector('input').value),
        quantity:isCorrectionOperationType(row.type.querySelector('select').value)?0:Number(row.quantity.querySelector('input').value),
      })) : [{operationType:operationTypeField.querySelector('select').value,hoursWorked:Number(hoursField.querySelector('input').value),quantity:Number(quantityField.querySelector('input').value)}];
      const operationTypeField = selectField('operationType', 'Activity', OPERATION_TYPES.map((t) => ({ value: t.value, label: `${t.value} (${t.unit})` })), isNew ? lastOperationTypeFor('', seedSite) : record?.operationType);
      const quantityField = textField('quantity', 'Quantity (unit shown next to the selected Operation Type)', 'number', record?.quantity, true);
      const statusField = selectField('status', 'Work status', [
        { value: 'Completed', label: 'Completed' },
        { value: 'Ongoing', label: 'Ongoing' },
        { value: 'Halted', label: 'Halted' },
      ], record?.status || 'Completed');

      const dieselSuppliedField = textField('dieselSupplied', 'Supplied today (L)', 'number', record?.managerDieselSupplied ?? record?.dieselSupplied);
      dieselSuppliedField.querySelector('input').min = '0';
      const openingDieselField = textField('openingDiesel', 'Opening incl. confirmed supply (L)', 'number', record?.openingDiesel);
      const fuelField = textField('fuelUsed', 'Diesel used (L)', 'number', record?.fuelUsed, true);
      const closingDieselField = textField('closingDiesel', 'Calculated closing (L)', 'number', record?.closingDiesel);
      // Correction mode is local to this form and belongs only to Olumide.
      // Other accounts retain the existing calculated diesel fields.
      let dieselCorrectionMode = false;
      let clearDieselOverride = false;
      const canCorrectDiesel = getCurrentUserId() === 'EMP-26' && safeguards;
      const overrideReasonField = textField('dieselOverrideReason', 'Reason for correction (required)', 'text', record?.dieselOverrideReason);
      overrideReasonField.hidden = true;
      overrideReasonField.style.display = 'none';
      const measuredClosingField = textField('measuredClosingDiesel', 'Closing tank reading (L)', 'number', record?.measuredClosingDiesel, isNew);
      measuredClosingField.querySelector('input').min = '0';
      const measurementNoteField = textField('dieselMeasurementNote', 'Reason for tank-reading difference', 'text', record?.dieselMeasurementNote);
      const expectedClosingText = el('strong', { 'data-testid': 'expected-diesel-closing' });
      const pendingSupplyText = el('span', { 'data-testid': 'pending-diesel-supply' });
      const previousDayText=el('strong',{'data-testid':'previous-day-diesel-closing'});
      const usedDieselText=el('span',{class:'report-diesel-used'});
      const dieselPreview = el('div', { role:'status', 'aria-live':'polite', class:'report-diesel-preview' }, [
        el('dl',{class:'report-erp-figures'},[
          el('div',{},[el('dt',{},'Previous day’s closing (L)'),el('dd',{},previousDayText)]),
          el('div',{class:'report-expected-figure'},[el('dt',{},'Today’s expected closing (L)'),el('dd',{},expectedClosingText)])
        ]),usedDieselText,pendingSupplyText
      ]);
      const calculationDetails = el('details', { class:'report-diesel-details' }, [el('summary', {}, 'Detailed calculation')]);
      let currentDieselPreview = null;
      let physicalVariance = null;
      function updateDieselPreview() {
        const manual = dieselCorrectionMode || (record?.dieselManualOverride && !clearDieselOverride);
        const measured = measuredClosingField.querySelector('input').value;
        currentDieselPreview = safeguards && !manual ? reportDieselPreview({reports:reportRows(), distributions:store.get('dieselSiteDistributions'),inventory:store.get('inventory'),draft:dieselDraft(),reportedSupply:dieselSuppliedField.querySelector('input').value,used:fuelField.querySelector('input').value,measuredClosing:measured}) : null;
        // Display and compare the exact same rounded balance as the detailed
        // field that is saved. Physical readings must not reset this preview.
        const expected = Number(closingDieselField.querySelector('input').value);
        physicalVariance = measured === '' ? null : Number(measured)-expected;
        expectedClosingText.textContent = `${expected.toFixed(1)} L`;
        const previousDay=previousDayDieselClosing(reportRows(),dieselDraft(),store.get('dieselSiteDistributions'),store.get('inventory'));
        previousDayText.textContent=previousDay===null?'Not recorded':previousDay.toFixed(1)+' L';
        usedDieselText.textContent='Diesel used for this report: '+Number(fuelField.querySelector('input').value||0).toFixed(1)+' L';
        const pending = currentDieselPreview?.pendingTotal || 0;
        pendingSupplyText.textContent = pending > 0 ? `${pending.toFixed(1)} L awaiting confirmation; not included in calculated closing` : manual ? 'Approved correction figures' : 'Using site-confirmed supply';
        if (currentDieselPreview?.previousClosing === null) pendingSupplyText.textContent += ' · No earlier balance recorded; estimate starts at 0 L';
        if (physicalVariance !== null && Math.abs(physicalVariance) > 0.05) pendingSupplyText.textContent += ` · Actual reading ${Math.abs(physicalVariance).toFixed(1)} L ${physicalVariance > 0 ? 'higher' : 'lower'}`;
        measurementNoteField.hidden = !(physicalVariance !== null && Math.abs(physicalVariance) > DIESEL_READING_VARIANCE_LITRES) && !measurementNoteField.querySelector('input').value;
        measurementNoteField.style.display = measurementNoteField.hidden ? 'none' : '';
      }
      measuredClosingField.querySelector('input').addEventListener('input', updateDieselPreview);
      const dieselFields = [openingDieselField, fuelField, closingDieselField];
      dieselFields.forEach(field => { field.querySelector('input').disabled = true; });
      const dieselEditSwitch = canCorrectDiesel ? el('input', {
        type: 'checkbox', role: 'switch', 'aria-label': 'Edit diesel figures',
      }) : null;
      const dieselEditControl = dieselEditSwitch ? el('div', { class: 'diesel-edit-control' }) : null;
      if (dieselEditControl) {
        const switchLabel = el('label', {}, [dieselEditSwitch, el('strong', {}, 'Edit diesel figures')]);
        switchLabel.style.cssText = 'display:flex;align-items:center;gap:10px;margin:0;cursor:pointer;';
        dieselEditSwitch.style.cssText = 'width:18px;height:18px;min-width:18px;margin:0;flex:0 0 18px;accent-color:#166534;';
        const help = el('small', {}, 'Olumide only. Turn off to restore automatic calculations. Each form opens locked.');
        help.style.cssText = 'display:block;margin:6px 0 0 28px;line-height:1.5;color:#526458;';
        dieselEditControl.style.cssText = 'padding:12px 14px;margin:12px 0 16px;border:1px solid #c9dfd0;border-radius:10px;background:#f2f8f4;';
        dieselEditControl.append(switchLabel, help);
      }
      dieselEditSwitch?.addEventListener('change', () => {
        dieselCorrectionMode = canCorrectDiesel && dieselEditSwitch.checked;
        calculationDetails.open = dieselCorrectionMode;
        if (!dieselCorrectionMode && record?.dieselManualOverride) clearDieselOverride = true;
        overrideReasonField.hidden = !dieselCorrectionMode;
        overrideReasonField.style.display = dieselCorrectionMode ? '' : 'none';
        dieselFields.forEach(field => { field.querySelector('input').disabled = !dieselCorrectionMode; });
        if (dieselCorrectionMode && record) {
          [[openingDieselField, record.openingDiesel], [fuelField, record.fuelUsed],
            [closingDieselField, record.closingDiesel]].forEach(([field, value]) => {
              if (value != null) field.querySelector('input').value = value;
            });
        }
        if (!dieselCorrectionMode) {
          recomputeOpeningDiesel(); recomputeDieselUsed(); recomputeClosingDiesel();
        }
        updateDieselPreview();
      });

      function dieselDraft() {
        return { id: record?.id, equipment: equipmentField.querySelector('select').value,
          date: dateField.querySelector('input').value, siteName: siteField.querySelector('select').value,
          timeResumed: timeResumedField.querySelector('input').value, timeClosed: timeClosedField.querySelector('input').value };
      }

      function recomputeOpeningDiesel() {
        if (dieselCorrectionMode || (record?.dieselManualOverride && !clearDieselOverride)) return;
        const equipment = equipmentField.querySelector('select').value;
        const date = dateField.querySelector('input').value;
        const prevClosing = previousDieselClosing(reportRows(), dieselDraft(), store.get('dieselSiteDistributions'),store.get('inventory'));
        const confirmed = unallocatedDieselSupply(reportRows(), dieselDraft(), store.get('dieselSiteDistributions'));
        const supplied = safeguards ? Number(confirmed || 0) : Number(dieselSuppliedField.querySelector('input').value) || 0;
        if (prevClosing === null && !supplied && !safeguards) return;
        const firstToday = !precedingDieselReports(reportRows(), dieselDraft()).some(row => row.date === date);
        const movements = safeguards && firstToday ? tankTransferDelta(store.get('dieselSiteDistributions').filter(row => row.date === date), equipment, date) : 0;
        openingDieselField.querySelector('input').value = ((prevClosing || 0) + supplied + movements).toFixed(1);
      }

      // Diesel Supplied auto-fills from any Resource Management -> Diesel
      // Management -> Site Distribution rows logged for this exact
      // equipment/date/site (Level 2 -> Level 3 link) — still a plain
      // editable input, so it's just a starting point when nothing was
      // logged there yet, or when a hand count differs.
      function recomputeDieselSupplied() {
        const equipment = equipmentField.querySelector('select').value;
        const date = dateField.querySelector('input').value;
        const project = siteField.querySelector('select').value;
        if (!equipment || !date || !project) return;
        const supplied = unallocatedDieselSupply(reportRows(), dieselDraft(), store.get('dieselSiteDistributions'));
        if (supplied !== null && (!safeguards || dieselSuppliedField.querySelector('input').value === '')) dieselSuppliedField.querySelector('input').value = supplied.toFixed(1);
      }

      // Always computes now — dieselUsedFor falls back to the fleet-wide
      // D8K rates when a dozer has no override of its own, so Fuel Used no
      // longer depends on anyone having configured that machine first.
      function recomputeDieselUsed() {
        if (dieselCorrectionMode || (record?.dieselManualOverride && !clearDieselOverride)) return;
        const asset = store.get('inventory').find((i) => i.name === equipmentField.querySelector('select').value);
        const opType = operationTypeField.querySelector('select').value;
        const hours = Number(hoursField.querySelector('input').value) || 0;
        const draft = dieselDraft();
        const priorHours = precedingDieselReports(reportRows(), draft)
          .filter(row => row.date === draft.date && row.operationType !== 'Trekking')
          .reduce((sum,row) => sum + Number(row.hoursWorked || 0),0);
        const used = activityFuel(readActivities(), asset, priorHours).reduce((sum,value) => sum+value,0);
        fuelField.querySelector('input').value = used.toFixed(1);
      }

      function recomputeClosingDiesel() {
        if (!dieselCorrectionMode && !(record?.dieselManualOverride && !clearDieselOverride)) {
          const opening = openingDieselField.querySelector('input').value;
          if (opening !== '') closingDieselField.querySelector('input').value = (Number(opening) - Number(fuelField.querySelector('input').value || 0)).toFixed(1);
        }
        updateDieselPreview();
      }

      openingDieselField.querySelector('input').addEventListener('input', recomputeClosingDiesel);
      fuelField.querySelector('input').addEventListener('input', recomputeClosingDiesel);
      dieselSuppliedField.querySelector('input').addEventListener('input', () => { recomputeOpeningDiesel(); recomputeClosingDiesel(); });
      dateField.querySelector('input').addEventListener('input', () => { recomputeDieselSupplied(); recomputeOpeningDiesel(); recomputeDieselUsed(); recomputeClosingDiesel(); });
      siteField.querySelector('select').addEventListener('change', () => { applyHistoryDefaults({ fromSite: true }); recomputeDieselSupplied(); recomputeOpeningDiesel(); recomputeDieselUsed(); recomputeClosingDiesel(); });
      equipmentField.querySelector('select').addEventListener('change', () => { applyHistoryDefaults({ fromEquipment: true }); recomputeDieselSupplied(); recomputeOpeningDiesel(); recomputeDieselUsed(); recomputeClosingDiesel(); });
      operationTypeField.querySelector('select').addEventListener('change', () => { recomputeDieselUsed(); recomputeClosingDiesel(); });
      hoursField.querySelector('input').addEventListener('input', () => { recomputeDieselUsed(); recomputeClosingDiesel(); });

      // Hours Worked auto-fills the moment both Time In and Time Out are set
      // — the raw shift span, minus any logged Downtime (breakdown, community
      // disturbance, or an operator's own delay/infringement). Deducting
      // downtime here is what actually "punishes" an at-fault operator: this
      // same hoursWorked figure is what Operator Allowance pays against and
      // what Profitability charges as dozer cost, so fewer credited hours
      // means less day-rate pay, automatically, with no separate penalty
      // step needed. Still a plain editable input when times aren't tracked.
      function recomputeHoursWorked() {
        const resumedMin = timeStringToMinutes(timeResumedField.querySelector('input').value);
        const closedMin = timeStringToMinutes(timeClosedField.querySelector('input').value);
        if (resumedMin === null || closedMin === null) return;
        let span = closedMin - resumedMin;
        if (span < 0) span += 24 * 60; // shift crossing midnight
        const downMins = Number(downtimeField.querySelector('input').value) || 0;
        const netMinutes = Math.max(0, span - downMins);
        hoursField.querySelector('input').value = (netMinutes / 60).toFixed(2);
        // Setting .value directly doesn't fire hoursField's own 'input'
        // listener, so Diesel Used (which depends on Hours Worked) needs
        // an explicit nudge here too.
        recomputeDieselSupplied();
        recomputeOpeningDiesel();
        recomputeDieselUsed();
        recomputeClosingDiesel();
      }
      [timeResumedField, timeClosedField, downtimeField].forEach((field) => {
        field.querySelector('input').addEventListener('input', recomputeHoursWorked);
      });

      // Picking a dozer or a site pulls forward whoever/whatever was on the
      // last matching report, so the common case is "check it, don't type
      // it". Only on a new report, and only into fields still untouched —
      // never clobbers something already chosen.
      function applyHistoryDefaults({ fromEquipment, fromSite }) {
        if (!isNew) return;
        const equipment = equipmentField.querySelector('select').value;
        const site = siteField.querySelector('select').value;
        const operatorSelect = operatorField.querySelector('select');
        const customerSelect = customerField.querySelector('select');
        const opTypeSelect = operationTypeField.querySelector('select');

        if (fromEquipment && equipment) {
          const op = lastOperatorFor(equipment);
          if (op) operatorSelect.value = op;
        }
        if (fromSite && site && !customerSelect.value) {
          const cust = lastCustomerFor(site);
          if (cust) customerSelect.value = cust;
        }
        const opType = lastOperationTypeFor(equipment, site);
        if (opType) opTypeSelect.value = opType;
      }

      // Grouped so the eye goes to the handful of fields that genuinely
      // need typing, and the computed block reads as "check, don't fill".
      const whoGrid = el('div', { class: 'form-grid-2 report-location-grid' }, [
        dateField, siteField, equipmentField, operatorField, supervisorField, blockNumberField, customerField,
      ]);

      const timeGrid = el('div', { class: 'form-grid-2 report-time-grid' }, [
        timeResumedField, timeClosedField, downtimeReasonField, downtimeField, hoursField,
      ]);

      const workGrid = el('div', {class:'activity-report-list'});
      const activityList = el('div', {class:'activity-report-list'});
      const activitySummary = el('p', {class:'section-subtitle',role:'status','aria-live':'polite'});
      function updateActivities() {
        const lines=readActivities(), total=lines.reduce((sum,line)=>sum+Number(line.hoursWorked||0),0);
        activitySummary.textContent = lines.length > 1 ? total.toFixed(2)+' of '+Number(hoursField.querySelector('input').value||0).toFixed(2)+' hours allocated' : 'One activity uses the total hours above.';
        activityRows.forEach((row,index) => {
          row.heading.textContent='Activity '+(index+1);
          row.card.classList.toggle('has-split-hours',activityRows.length>1);
          row.hours.hidden=activityRows.length===1; row.hours.style.display=row.hours.hidden?'none':'';
          row.remove.hidden=activityRows.length===1;
          const correction=isCorrectionOperationType(row.type.querySelector('select').value);
          const noOutput=row.type.querySelector('select').value==='Trekking'||correction;
          row.quantity.hidden=noOutput;row.quantity.style.display=noOutput?'none':'';
          row.quantity.querySelector('input').required=!noOutput;
          if(correction)row.quantity.querySelector('input').value='0';
          row.correctionNote.hidden=!correction;
          row.quantity.querySelector('.field-label').textContent='Output ('+unitForOperationType(row.type.querySelector('select').value)+')';
        });
        recomputeDieselUsed(); recomputeClosingDiesel();
      }
      function addActivity(line={},first=false) {
        const type=first?operationTypeField:selectField('activityType','Activity',OPERATION_TYPES.map(t=>({value:t.value,label:`${t.value} (${t.unit})`})),line.operationType||'Trekking');
        const quantity=first?quantityField:textField('activityQuantity','Output','number',line.quantity??0);
        const hours=textField('activityHours','Hours','number',line.hoursWorked??0);
        Object.assign(hours.querySelector('input'),{min:'0',max:'24',step:'0.25'});
        const heading=el('strong',{});
        const remove=el('button',{type:'button',class:'btn btn-ghost','aria-label':'Remove activity'},'Remove');
        const correctionNote=el('p',{class:'section-subtitle'},'Corrections count toward work hours, diesel and rental costs. No new hectares or revenue are added.');
        const card=el('section',{class:'activity-report-card'},[el('div',{class:'activity-report-heading'},[heading,remove]),el('div',{class:'form-grid-2'},[type,hours,quantity]),correctionNote]);
        const row={original:line.id?line:null,type,quantity,hours,heading,remove,card,correctionNote};
        activityRows.push(row);activityList.appendChild(card);
        remove.addEventListener('click',()=>{activityRows=activityRows.filter(r=>r!==row);card.remove();updateActivities();});
        type.querySelector('select').addEventListener('change',updateActivities);
        [hours,quantity].forEach(field=>field.querySelector('input').addEventListener('input',updateActivities));
      }
      const initialLines=record?._activities || [record || {}];
      initialLines.forEach((line,index)=>addActivity(line,index===0));
      const addActivityButton=el('button',{type:'button',class:'btn btn-ghost'},'+ Add activity');
      addActivityButton.addEventListener('click',()=>{
        if(!multiAvailable){window.alert('Run the multi-activity SQL setup first. Single-activity reports still work.');return;}
        if(activityRows.length>=12){window.alert('Use up to 12 activities in one report.');return;}
        if(dieselCorrectionMode || record?.dieselManualOverride){window.alert('Multi-activity reports use automatic diesel calculations. Resolve the manual correction first.');return;}
        if(activityRows.length===1)activityRows[0].hours.querySelector('input').value=hoursField.querySelector('input').value;
        addActivity();updateActivities();
      });
      hoursField.querySelector('input').addEventListener('input',updateActivities);
      [timeResumedField,timeClosedField,downtimeField].forEach(field=>field.querySelector('input').addEventListener('input',updateActivities));
      workGrid.append(activityList,el('div',{class:'report-activity-footer'},[addActivityButton,statusField]),activitySummary);

      const dieselGrid = el('div', { class:'form-grid-2' }, [dieselSuppliedField, ...(safeguards ? [measuredClosingField] : [])]);
      calculationDetails.appendChild(el('div', {class:'form-grid-2'}, [openingDieselField,fuelField,closingDieselField]));
      calculationDetails.appendChild(el('p', {class:'section-subtitle'}, 'Both sections use the same calculation: previous calculated closing + confirmed supply and transfers − diesel used. Physical readings stay separate. Supply awaiting confirmation is not included.'));
      const refreshDieselPreview = () => {
        if (!container.isConnected) { window.removeEventListener('erp-data-health',refreshDieselPreview); return; }
        recomputeDieselSupplied(); recomputeOpeningDiesel(); recomputeDieselUsed(); recomputeClosingDiesel();
      };
      window.addEventListener('erp-data-health',refreshDieselPreview);

      // Only Partnership/Rented dozers need the Office/Business question —
      // Company-owned dozers have no owner to keep a formal ledger for.
      const workTypeField = selectField('workType', 'Work Type', [
        { value: 'Office', label: 'Office — formal, goes on the ledger shared with the owner' },
        { value: 'Business', label: 'Business — private arrangement, never shown to the owner' },
      ], record?.workType || 'Office');
      const businessAmountField = textField('businessAmount', "Business Amount (₦) — operator's additional earning for this day", 'number', record?.businessAmount);
      const workTypeWrap = el('div', { class: 'form-grid-2' }, [workTypeField, businessAmountField]);
      function updateBusinessEntitlement() {
        const equipment = equipmentField.querySelector('select').value;
        const input = businessAmountField.querySelector('input');
        const calculated = equipmentOwnership(equipment) === 'Rented';
        input.readOnly = calculated;
        if (calculated) {
          const rates = dozerRatesAsOf(equipment, dateField.querySelector('input').value);
          input.value = workTypeField.querySelector('select').value === 'Business'
            ? businessDealEntitlement(equipment, hoursField.querySelector('input').value, rates.rentalRatePerDay, rates.hourlyRate).toFixed(2) : '';
        }
      }
      [equipmentField, workTypeField].forEach(field => field.querySelector('select').addEventListener('change', updateBusinessEntitlement));
      [dateField, hoursField, timeResumedField, timeClosedField, downtimeField].forEach(field => field.querySelector('input').addEventListener('input', updateBusinessEntitlement));
      updateBusinessEntitlement();

      function updateWorkTypeVisibility() {
        workTypeWrap.style.display = needsWorkType(equipmentField.querySelector('select').value) ? '' : 'none';
      }
      equipmentField.querySelector('select').addEventListener('change', updateWorkTypeVisibility);
      updateWorkTypeVisibility();

      // Seed the computed fields for whatever the form opened with (a
      // pre-selected site/dozer on a new report), so they're already
      // filled rather than waiting for the first change event.
      if (isNew) {
        applyHistoryDefaults({ fromEquipment: true, fromSite: true });
        recomputeDieselSupplied();
        recomputeOpeningDiesel();
        recomputeDieselUsed();
        recomputeClosingDiesel();
      } else {
        recomputeOpeningDiesel();
        recomputeDieselUsed();
        recomputeClosingDiesel();
      }

      updateActivities();
      const notesInput = el('textarea', { name: 'notes', rows: 2 });
      notesInput.value = record?.notes || '';
      const notesField = el('label', { class: 'field' }, [el('span', { class: 'field-label' }, 'Remarks / site observations'), notesInput]);

      const attachmentPicker = createAttachmentPicker(record?.attachments || []);
      const attachmentField = el('label', { class: 'field' }, [
        el('span', { class: 'field-label' }, 'Photos or boundary file'),
        attachmentPicker.element,
      ]);

      const actions = el('div', { class: 'modal-actions' }, [
        el('button', { type: 'button', class: 'btn btn-ghost', onClick: closeModal }, 'Cancel'),
        el('button', { type: 'button', class: 'btn btn-primary' }, record ? 'Save Changes' : 'Log Report'),
      ]);
      const submitBtn = actions.lastChild;

      submitBtn.addEventListener('click', async () => {
        updateBusinessEntitlement();
        recomputeOpeningDiesel();
        recomputeDieselUsed();
        recomputeClosingDiesel();
        if (dieselCorrectionMode && dieselFields.some(field => {
          const value = field.querySelector('input').value;
          return value === '' || !Number.isFinite(Number(value)) || Number(value) < 0;
        })) {
          window.alert('Enter valid non-negative opening, used and closing diesel figures.'); return;
        }
        if (dieselCorrectionMode && overrideReasonField.querySelector('input').value.trim().length < 10) {
          window.alert('Explain the diesel correction in at least 10 characters. Later balances will be recalculated.'); return;
        }
        if (safeguards) {
          const measured = measuredClosingField.querySelector('input').value;
          if ((isNew && measured === '') || (measured !== '' && (!Number.isFinite(Number(measured)) || Number(measured) < 0))) {
            window.alert('Enter the actual tank reading in litres, including 0 for an empty tank.'); return;
          }
          if (physicalVariance !== null && Math.abs(physicalVariance) > DIESEL_READING_VARIANCE_LITRES && !measurementNoteField.querySelector('input').value.trim()) {
            window.alert('Add a brief reason for the difference between the actual and expected tank reading.'); return;
          }
        }
        const lines=readActivities();
        try { validateActivities(lines,Number(hoursField.querySelector('input').value)); }
        catch(error){window.alert(error.message);return;}
        if(lines.length>1 && dieselCorrectionMode){window.alert('Use automatic diesel calculations for a multi-activity report.');return;}
        const equipment = equipmentField.querySelector('select').value;
        const relevant = needsWorkType(equipment);
        const workType = relevant ? workTypeField.querySelector('select').value : null;
        const downtimeRaw = downtimeField.querySelector('input').value;
        const downtimeTotal = Math.max(0, Number(downtimeRaw) || 0);

        const payload = {
          date: dateField.querySelector('input').value,
          siteName: siteField.querySelector('select').value,
          blockNumber: blockNumberField.querySelector('input').value || null,
          customerId: customerField.querySelector('select').value,
          equipment,
          operatorId: operatorField.querySelector('select').value,
          supervisorId: supervisorField.querySelector('select').value,
          hoursWorked: Number(hoursField.querySelector('input').value) || 0,
          timeResumed: timeResumedField.querySelector('input').value || null,
          timeClosed: timeClosedField.querySelector('input').value || null,
          downtimeReason: downtimeReasonField.querySelector('select').value || null,
          // The form collects one total in minutes; the two original
          // columns are still what gets stored, so every existing reader
          // of downtimeHours/downtimeMinutes keeps working.
          downtimeHours: downtimeRaw === '' ? null : Math.floor(downtimeTotal / 60),
          downtimeMinutes: downtimeRaw === '' ? null : downtimeTotal % 60,
          operationType: lines[0].operationType,
          quantity: lines[0].quantity,
          openingDiesel: openingDieselField.querySelector('input').value === '' ? null : Number(openingDieselField.querySelector('input').value),
          dieselSupplied: dieselSuppliedField.querySelector('input').value === '' ? null : Number(dieselSuppliedField.querySelector('input').value),
          closingDiesel: closingDieselField.querySelector('input').value === '' ? null : Number(closingDieselField.querySelector('input').value),
          fuelUsed: Number(fuelField.querySelector('input').value) || 0,
          status: statusField.querySelector('select').value,
          notes: notesInput.value,
          workType,
          businessAmount: workType === 'Business' ? (Number(businessAmountField.querySelector('input').value) || 0) : null,
          attachments: attachmentPicker.getAttachments(),
        };
        if (safeguards) Object.assign(payload, {
          managerDieselSupplied: payload.dieselSupplied,
          measuredClosingDiesel: measuredClosingField.querySelector('input').value === '' ? null : Number(measuredClosingField.querySelector('input').value),
          dieselMeasurementNote: measurementNoteField.querySelector('input').value || null,
          dieselManualOverride: dieselCorrectionMode || Boolean(record?.dieselManualOverride && !clearDieselOverride),
          dieselOverrideReason: dieselCorrectionMode ? overrideReasonField.querySelector('input').value.trim() : record?.dieselOverrideReason || null,
        });
        if (!safeguards && payload.closingDiesel < 0) {
          window.alert('Confirmed fuel is insufficient. Correct the supply or hours; a negative closing cannot be hidden as zero.'); return;
        }

        if (!payload.date) { window.alert('Date is required.'); return; }
        if (!payload.siteName) { window.alert('Site / Project is required.'); return; }
        if (!payload.equipment) { window.alert('Equipment is required.'); return; }
        if (!payload.operatorId) { window.alert('Operator is required.'); return; }
        if (!payload.supervisorId) { window.alert('Supervisor is required.'); return; }
        if (!payload.operationType) { window.alert('Operation Type is required.'); return; }

        try {
          submitBtn.disabled = true;
          submitBtn.textContent = 'Saving…';
          if (multiAvailable && !payload.dieselManualOverride) {
            const priorHours=precedingDieselReports(reportRows(),dieselDraft()).filter(r=>r.date===payload.date && r.operationType!=='Trekking').reduce((sum,r)=>sum+Number(r.hoursWorked||0),0);
            const entries=splitActivityReport(payload,lines,{groupId,asset:store.get('inventory').find(i=>i.name===equipment),hoursBefore:priorHours});
            await store.saveActivityReport(groupId,entries,record?._activities || (record?[record]:[]));
          } else if (record) await store.update('operations', record.id, payload);
          else await store.add('operations', payload);
          closeModal();
          refresh();
        } catch (err) {
          window.alert(err.message || 'Could not save this report.');
          submitBtn.disabled = false;
          submitBtn.textContent = record ? 'Save Changes' : 'Log Report';
        }
      });

      const section=(number,title,hint,children)=>el('section',{class:'daily-report-section'},[
        el('div',{class:'report-section-heading'},[el('span',{class:'report-section-number','aria-hidden':'true'},number),el('div',{},[el('h3',{},title),hint?el('p',{},hint):null])]),...children
      ]);
      const managerPanel=el('section',{class:'report-diesel-panel report-manager-panel'},[
        el('h4',{},'Manager’s records'),el('p',{class:'report-panel-hint'},'Enter the supply received and the actual tank reading at the end of work.'),dieselGrid,
        ...(safeguards?[measurementNoteField]:[])
      ]);
      const erpPanel=el('section',{class:'report-diesel-panel report-erp-panel'},[
        el('div',{class:'report-panel-heading'},[el('h4',{},'ERP calculation'),el('span',{},'Calculated automatically')]),
        dieselPreview,calculationDetails,
        ...(dieselEditControl?[dieselEditControl]:[]),overrideReasonField
      ]);
      container.append(
        section('1','Report details',isNew?'Check the pre-filled details before continuing.':null,[whoGrid]),
        section('2','Working time','Hours are calculated from start and finish times, less downtime.',[timeGrid]),
        section('3','Work completed','Add activities in the order they happened. Split hours must match the total above.',[workGrid,workTypeWrap]),
        section('4','Diesel','Compare the manager’s tank reading with the ERP estimate.',[managerPanel,erpPanel]),
        section('5','Remarks & files','Include faults, site challenges and any supporting photos.',[notesField,attachmentField]),
        actions
      );
    },
  });
}

export function openProjectOperationReport({project,date,equipment,reportId},onSaved=()=>{}) {
  if(!['Admin','Supervisor'].includes(getCurrentTier()))throw new Error('Daily report editing access is required.');
  if(!filterByProject(store.get('projects'),'name').some(row=>row.name===project))throw new Error('Choose an assigned project.');
  const record=reportId?store.find('operations',reportId):null;
  if(reportId&&(!record||record.siteName!==project||record.date!==date))throw new Error('Refresh and select the report for this project/date.');
  return openForm(record,onSaved,{project,date,equipment});
}

export function renderOperations(container) {
  container.innerHTML = '';

  const assignedProject = getAssignedProject();
  container.appendChild(sectionHeader(
    'Daily Land Clearing Operations',
    assignedProject ? `Showing ${assignedProject} only — site activity, equipment usage, and progress logs` : 'Site activity, equipment usage, and progress logs',
    el('button', { class: 'btn btn-primary', onClick: () => openForm(null, refresh) }, '+ Log Daily Report'),
  ));

  const visibleProjects = [...new Set(filterByProject(store.get('operations'), 'siteName').map((row) => row.siteName).filter(Boolean))].sort();
  const projectFilter = el('select', { 'aria-label': 'Project' }, [el('option', { value: '' }, 'All assigned projects'), ...visibleProjects.map((name) => el('option', { value: name }, name))]);
  if (visibleProjects.includes(assignedProject)) projectFilter.value = assignedProject;
  const milestoneFilter = el('select', { 'aria-label': 'Milestone' }, [el('option', { value: '' }, 'All milestones'), ...[...new Set(store.get('operations').map((row) => row.operationType).filter(Boolean))].sort().map((name) => el('option', { value: name }, name))]);
  const fromDate = el('input', { type: 'date', 'aria-label': 'From date' });
  const toDate = el('input', { type: 'date', 'aria-label': 'To date' });
  const field = (label, input) => el('label', { class: 'field' }, [el('span', { class: 'field-label' }, label), input]);
  container.appendChild(el('div', { class: 'filter-bar' }, [field('Project', projectFilter), field('Milestone', milestoneFilter), field('From', fromDate), field('To', toDate)]));
  [projectFilter, milestoneFilter, fromDate, toDate].forEach((input) => input.addEventListener('change', refresh));
  const summaryGrid = el('div', { class: 'stats-grid compact-record-stats' });
  container.appendChild(summaryGrid);

  const milestoneSummary = el('div');
  container.appendChild(milestoneSummary);
  let searchQuery = '';
  const searchInput = el('input', { type: 'search', placeholder: 'Search by site, equipment, operator, or notes…' });
  const searchBar = el('div', { class: 'search-bar' }, [searchInput]);
  searchInput.addEventListener('input', () => {
    searchQuery = searchInput.value.trim().toLowerCase();
    refresh();
  });

  const remarksPanel = el('div', { 'aria-label': 'Daily report remarks' });
  container.appendChild(remarksPanel);
  container.appendChild(searchBar); // directly above the report table it filters
  const tableContainer = el('div');
  container.appendChild(tableContainer);

  function refresh() {
    const employees = store.get('employees');
    const customers = store.get('customers');
    let rows = filterByProject(store.get('operations'), 'siteName').slice().sort((a, b) => (a.date < b.date ? 1 : -1));

    rows = rows.filter((row) => (!projectFilter.value || row.siteName === projectFilter.value)
      && (!milestoneFilter.value || row.operationType === milestoneFilter.value)
      && (!fromDate.value || row.date >= fromDate.value)
      && (!toDate.value || row.date <= toDate.value));

    if (searchQuery) {
      rows = rows.filter((r) => {
        const operatorName = employees.find((e) => e.id === r.operatorId)?.name || '';
        const haystack = [r.siteName, r.blockNumber, r.equipment, r.operationType, operatorName, r.notes].join(' ').toLowerCase();
        return haystack.includes(searchQuery);
      });
    }

    const withRemarks = recentReportRemarks(rows);
    remarksPanel.replaceChildren();
    remarksPanel.append(el('h3', {}, `Reports with remarks — today and yesterday (${withRemarks.length})`));
    if (withRemarks.length) {
      const list = el('div');
      withRemarks.forEach(row => {
        const text = el('p', {}, row.notes);
        text.style.cssText = 'white-space:pre-wrap;overflow-wrap:anywhere;margin:6px 0 0;';
        const card = el('article', {}, [
          el('strong', {}, `${formatDate(row.date)} — ${row.equipment} — ${row.siteName}`), text,
        ]);
        card.style.cssText = 'border-left:4px solid #d69e20;padding:10px 12px;margin:8px 0;background:#fff9eb;';
        list.appendChild(card);
      });
      remarksPanel.append(el('p', {}, 'Only remarks dated today or yesterday, matching the selected filters. Older remarks remain in the report table below.'), list);
    } else remarksPanel.append(el('p', {}, 'No remarks for today or yesterday match the selected filters. Older remarks remain in the report table below.'));
    const milestones = operationMilestones(rows);
    const totalFuel = rows.reduce((sum, row) => sum + (Number(row.fuelUsed) || 0), 0);
    const totalHours = rows.reduce((sum, row) => sum + (Number(row.hoursWorked) || 0), 0);
    const ongoing = new Set(rows.filter((row) => row.status === 'Ongoing').map((row) => row.siteName)).size;
    const totalDowntimeMinutes = rows.reduce((sum, row) => sum + ((Number(row.downtimeHours) || 0) * 60 + (Number(row.downtimeMinutes) || 0)), 0);
    summaryGrid.replaceChildren(
      statCard({ label: 'Hours Worked', value: totalHours.toLocaleString() + ' hrs' }),
      statCard({ label: 'Fuel Used', value: totalFuel.toLocaleString() + ' L' }),
      statCard({ label: 'Downtime', value: Math.floor(totalDowntimeMinutes / 60) + 'h ' + (totalDowntimeMinutes % 60) + 'm' }),
      statCard({ label: 'Ongoing Projects', value: String(ongoing) }),
      statCard({ label: 'Reports', value: String(groupActivityReports(rows).length) }),
    );
    renderTable(milestoneSummary, {pageSize:50,
      compactColumns: ['project', 'milestone', 'quantity', 'hours', 'fuel', 'reports'],
      columns: [
        { key: 'project', label: 'Project' }, { key: 'milestone', label: 'Milestone' },
        { key: 'quantity', label: 'Output', numeric: true, render: (row) => row.quantity.toLocaleString(undefined, { maximumFractionDigits: 2 }) + ' ' + row.unit },
        { key: 'hours', label: 'Hours', numeric: true, render: (row) => row.hours.toLocaleString() },
        { key: 'fuel', label: 'Fuel (L)', numeric: true, render: (row) => row.fuel.toLocaleString() },
        { key: 'reports', label: 'Reports', numeric: true },
      ], rows: milestones, emptyText: 'No milestones for the selected project and dates.',
    });

    const tankBalances=dieselReportBalances({operations:store.get('operations'),distributions:store.get('dieselSiteDistributions'),inventory:store.get('inventory')});
    renderTable(tableContainer, {pageSize:50,
      compactColumns: ["date","equipment","operationType","hoursWorked","quantity","fuelUsed","closingDiesel","dieselState","actions"],
      priorityColumns: ["date","equipment","operator","hoursWorked","quantity","status","actions"],
      mobileColumns: ["date","equipment","hoursWorked","quantity","status","actions"],
      columns: [
        { key: 'date', label: 'Date', render: (r) => formatDate(r.date) },
        { key: 'siteName', label: 'Site' },
        { key: 'blockNumber', label: 'Block/Plot', render: (r) => r.blockNumber || '—' },
        { key: 'customer', label: 'Client', render: (r) => customers.find((c) => c.id === r.customerId)?.name || '—' },
        { key: 'equipment', label: 'Equipment', displayRender: r => el('div', {class:'record-identity'}, [el('strong', {}, r.equipment), el('small', {}, employees.find(e=>e.id===r.operatorId)?.name || 'Unknown'), String(r.notes || '').trim() ? el('span', {class:'record-remarks-flag'}, 'Remarks · see details') : null]) },
        { key: 'notes', label: 'Remarks', wrap: true, render: (r) => {
          if (!String(r.notes || '').trim()) return '—';
          const text = el('span', {}, r.notes);
          text.style.cssText = 'display:block;white-space:pre-wrap;overflow-wrap:anywhere;';
          return text;
        } },
        { key: 'operator', label: 'Operator', render: (r) => employees.find((e) => e.id === r.operatorId)?.name || 'Unknown' },
        { key: 'hoursWorked', label: 'Hours', numeric: true, render: (r) => `${r.hoursWorked} h` },
        { key: 'timeResumed', label: 'Resumed', render: (r) => formatClock(r.timeResumed) },
        { key: 'timeClosed', label: 'Closed', render: (r) => formatClock(r.timeClosed) },
        { key: 'downtime', label: 'Downtime', render: (r) => {
          const hrs = Number(r.downtimeHours) || 0;
          const mins = Number(r.downtimeMinutes) || 0;
          if (!hrs && !mins) return '—';
          const parts = [];
          if (hrs) parts.push(`${hrs}h`);
          if (mins) parts.push(`${mins}m`);
          return `${parts.join(' ')}${r.downtimeReason ? ` — ${r.downtimeReason}` : ''}`;
        } },
        { key: 'operationType', label: 'Activities', wrap:true, render:r=>r._activities ? r._activities.map(line=>line.operationType+' · '+line.hoursWorked+' h').join(' / ') : r.operationType },
        { key: 'quantity', label: 'Quantity', render: (r) => r._activities ? r._activities.map(line=>line.operationType+': '+(isCorrectionOperationType(line.operationType)?'No new area':line.quantity+' '+unitForOperationType(line.operationType))).join(' / ') : isCorrectionOperationType(r.operationType)?'No new area':`${r.quantity} ${unitForOperationType(r.operationType)}` },
        { key: 'fuelUsed', label: 'Diesel used', shortLabel: 'Used', numeric: true, render: (r) => `${r.fuelUsed} L` },
        { key: 'closingDiesel', label: 'Closing diesel', shortLabel: 'Closing', numeric: true, render: (r) => (() => {const last=r._activities?.at(-1)||r;const value=tankBalances.get(last.id)?.closing;return value==null?'—':`${Number(value.toFixed(1))} L`;})() },
        { key: 'dieselState', label: 'Diesel check', shortLabel: 'Check', render: (r) => r.dieselState ? statusPill(r.dieselState) : 'Legacy report' },
        { key: 'measuredClosingDiesel', label: 'Measured tank', render: (r) => r.measuredClosingDiesel == null ? '—' : `${r.measuredClosingDiesel} L` },
        { key: 'workType', label: 'Work Type', render: (r) => (r.workType ? statusPill(r.workType) : '—') },
        { key: 'status', label: 'Status', render: (r) => statusPill(r.status) },
        { key: 'attachments', label: 'Files', render: (r) => (r.attachments?.length ? el('span', { class: 'attach-count' }, [ico('paperclip'), String(r.attachments.length)]) : '—') },
        {
          key: 'actions',
          label: '',
          render: (r) => actionButtons({
            onEdit: () => openForm(r, refresh),
            onDelete: async () => {
              if (!confirmDelete(`${r.siteName} — ${formatDate(r.date)}`)) return;
              try {
                if(r.reportGroupId) await store.deleteActivityReport(r.reportGroupId,r._activities);
                else await store.remove('operations', r.id);
                refresh();
              } catch (err) {
                window.alert(err.message || 'Could not delete this report.');
              }
            },
          }),
        },
      ],
      rows:groupActivityReports(rows),
      emptyText: 'No operations logged yet.',
    });
  }

  refresh();
}
