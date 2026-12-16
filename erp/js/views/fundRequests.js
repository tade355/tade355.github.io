import { loadRequestReminders, requestReminderPanel } from '../requestReminders.js';
import { compareRequestSubmissions, formatRequestSubmission, requestSubmittedAt } from '../requestReminderRules.js';
import { isOperatorAccount } from '../operatorPortalData.js';
import { attachLogisticsFields } from '../logisticsForm.js';
import { requestCategoryLabel } from '../requestCostClassification.js';
import { attachBeneficiarySuggestions } from '../beneficiarySuggestions.js';
import { buildRequestEntryHistory } from '../requestEntryHistory.js';
import { attachRequestTextSuggestions, requestCategoryReview } from '../requestEntrySuggestions.js';
import { requestItemSupplier } from '../requestEntryMetadata.js';
import { requestEntryStorageAvailable } from '../requestEntrySupport.js';
import { loadSignatureStates, signatureSummary, decideSignature, canEditRequestBeforeApproval } from '../fundSignatures.js';
import { selectableProjects, selectableEmployees, selectableMachines } from '../selectionOptions.js';
import { requestSubmissionDate } from '../dateUtils.js';
import { store } from '../store.js';
import { todayISOString } from '../dateUtils.js';
import { formatCurrency, formatDate, el, ico } from '../utils.js';
import { renderTable, actionButtons, statusPill, sectionHeader, openCustomModal, openModal, closeModal, confirmDelete, statCard } from '../ui.js';
import { supabase } from '../supabaseClient.js';
import { printFundRequest } from '../print.js';
import { filterLeaveRequests, filterByProject, filterFundRequests, getCurrentUserId, getCurrentTier } from '../session.js';
import { createAttachmentPicker } from '../attachments.js';
import { notifyNewFundRequest, notifyFundRequestDecision } from '../notifications.js';
import { EXPENSE_CATEGORIES } from '../constants.js';
import { renderApprovals,signatureBadges } from './approvals.js';
import { openEarlierCostForm, renderFuelWorkflow } from './fuelWorkflow.js';
import { renderManagerImprests } from './managerImprests.js';
import { findDuplicateRequests, requestTotal } from '../requestDuplicates.js';
import { canDecideFundRequests, canDecideLeave } from '../access.js';

function costHeadOptions() {
  return [{ value: '', label: '— Select request category —' }, ...EXPENSE_CATEGORIES.filter(c=>c!=='Salary and Allowance'||!isOperatorAccount(store.find('employees',getCurrentUserId()))).map((c) => ({ value: c, label: c === 'Administration' ? 'Admin / office' : c === 'Maintenance' ? 'Bulldozer maintenance' : c === 'Vehicle Maintenance' ? 'Vehicle maintenance' : c }))];
}

function projectOptions() {
  return selectableProjects(store.get('projects')).map((p) => ({ value: p.name, label: p.name }));
}

function employeeOptions() {
  return selectableEmployees(store.get('employees')).filter((e) => e.status !== 'Disengaged' && !e.archivedAt).map((e) => ({ value: e.id, label: `${e.name} (${e.role})` }));
}

function employeeName(id) {
  return store.get('employees').find((e) => e.id === id)?.name || 'Unknown';
}

function requestSummary(request, limit = 90) {
  const full = String(request.description || `${request.items?.length || 0} item(s)`).trim();
  const text = full.length > limit ? `${full.slice(0, limit - 1).trim()}…` : full;
  return el('span', { class: 'request-summary', title: full }, text);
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
  const input = el('input', { type: type || 'text', name, required: required ? 'required' : undefined });
  input.value = value || '';
  return el('label', { class: 'field' }, [el('span', { class: 'field-label' }, label + (required ? ' *' : '')), input]);
}

function buildItemRow(item, onChange, dozerNames, logisticsConfig, entryHistory, storageReady=false) {
  const tagged = /^\[([^\]]+)\]\s*(.*)$/.exec(item.description || '');
  const description = el('input', { type: 'text', class: 'li-description', placeholder: 'What is this for?' });
  description.value = tagged && dozerNames.includes(tagged[1]) ? tagged[2] : item.description || '';
  const target = el('select', { class: 'li-dozer-target', 'aria-label': 'Cost allocation' }, [
    el('option', { value: '' }, 'No dozer / general'),
    el('option', { value: '__shared__' }, 'Share equally among selected dozers'),
    ...dozerNames.map((name) => el('option', { value: name }, name)),
  ]);
  target.value = tagged && dozerNames.includes(tagged[1]) ? tagged[1] : '';
  const quantity = el('input', { type: 'number', class: 'li-quantity', min: 0, step: '0.01', placeholder: 'Qty' });
  quantity.value = item.quantity ?? 1;
  const unit = el('input', { type: 'text', class: 'li-unit', placeholder: 'Unit (keg, item, day)' });
  unit.value = item.unit || '';
  const rate = el('input', { type: 'number', class: 'li-rate', min: 0, step: '0.01', placeholder: 'Rate' });
  rate.value = item.rate ?? (Number(item.quantity ?? 1) > 0 && item.amount != null ? Number(item.amount) / Number(item.quantity ?? 1) : item.amount ?? '');
  const amount = el('input', { type: 'number', class: 'li-amount', min: 0, placeholder: 'Amount', readOnly: true });
  amount.value = (Number(quantity.value) || 0) * (Number(rate.value) || 0);
  const removeBtn = el('button', { type: 'button', class: 'btn btn-ghost', title: 'Remove item' }, 'Remove item');
  const field = (label, input) => {
    input.id ||= 'request-field-'+crypto.randomUUID();
    return el('div', { class: 'field' }, [el('label', { class: 'field-label',for:input.id }, label), input]);
  };
  const supplier=el('input',{type:'text',class:'li-supplier-name',maxlength:160,placeholder:'Supplier or service provider (optional)'});
  supplier.value=requestItemSupplier(null,item);
  supplier.disabled=!storageReady;
  const supplierField=field('Supplier / service provider (optional)',supplier);supplierField.classList.add('request-supplier-field');
  const itemName = field('Item / description', description);
  itemName.classList.add('request-item-name');
  const row = el('div', { class: 'request-item-card' }, [
    itemName, field('Applies to', target), field('Quantity', quantity), field('Unit (optional)', unit),
    field('Unit price (₦)', rate), field('Amount (₦)', amount), supplierField, removeBtn,
  ]);
  row.requestEntryOriginalBasis=item.costBasis||null;
  if(entryHistory){
    attachRequestTextSuggestions(description,entryHistory.items,{label:'Previous item names'});
    attachRequestTextSuggestions(unit,entryHistory.units,{label:'Unit suggestions',empty:true});
    attachRequestTextSuggestions(supplier,entryHistory.suppliers,{label:'Supplier suggestions'});
  }
  for(const input of [description,unit,supplier])input.addEventListener('input',onChange);
  target.addEventListener('change',onChange);
  const itemHeading=el('div',{class:'request-item-heading'},[el('strong',{class:'request-item-number'},'Item'),removeBtn]);
  row.prepend(itemHeading);
  const recalculate = () => { amount.value = ((Number(quantity.value) || 0) * (Number(rate.value) || 0)).toFixed(2); onChange(); };
  quantity.addEventListener('input', recalculate);
  rate.addEventListener('input', recalculate);
  recalculate();
  removeBtn.addEventListener('click', () => { row.remove(); onChange(); });
  if (logisticsConfig) {
    attachLogisticsFields(row, item, logisticsConfig);
    const detailed=el('input',{type:'checkbox',style:'width:18px;height:18px;min-height:0;padding:0;flex:none','aria-label':'Use quantity and unit price'});
    detailed.checked=Number(item.quantity||1)!==1||!!item.unit;
    const toggle=field('Use quantity × unit price (optional)',detailed);toggle.classList.add('request-quantity-toggle');
    toggle.style.cssText='display:flex;align-items:center;gap:10px;flex-direction:row-reverse;justify-content:flex-end';
    row.insertBefore(toggle,quantity.parentElement);
    const refreshBasis=row.refreshLogistics;
    let wasLogistics=false;
    const refreshAmounts=()=>{
      if(logisticsConfig.enabled()&&!wasLogistics&&(Number(quantity.value)!==1||unit.value.trim()))detailed.checked=true;
      wasLogistics=logisticsConfig.enabled();
      const simple=logisticsConfig.enabled()&&!detailed.checked;
      toggle.hidden=!logisticsConfig.enabled();toggle.style.display=logisticsConfig.enabled()?'flex':'none';
      for(const control of [quantity,unit,rate]){control.parentElement.hidden=simple;control.parentElement.style.display=simple?'none':'';}
      amount.readOnly=!simple;
      if(simple){quantity.value=1;rate.value=amount.value;}
      else recalculate();
    };
    amount.addEventListener('input',()=>{
      if(logisticsConfig.enabled()&&!detailed.checked){quantity.value=1;rate.value=amount.value;onChange();}
    });
    detailed.addEventListener('change',()=>{refreshAmounts();onChange();});
    row.refreshLogistics=()=>{refreshAmounts();refreshBasis();};
    row.refreshLogistics();
  }
  return row;
}

export async function editFundRequestForApproval(id, onSaved = () => {}) {
  if (!canDecideFundRequests()) throw new Error('Only Olumide and Gideon can edit requests from Approvals.');
  await store.refreshCollection('fundRequests');
  let record = store.find('fundRequests', id);
  const signatures = await loadSignatureStates();
  const signature = signatures?.get(id);
  if (!canEditRequestBeforeApproval(record, signature, getCurrentUserId())) {
    throw new Error(record?.status === 'Paid' || Number(record?.paidAmount || 0) > 0
      ? 'Payments exist. Use a documented correction to preserve the payment history.'
      : 'This request cannot be edited at its current approval stage.');
  }
  if (record.status !== 'Pending') {
    if (!signature) throw new Error('Refresh signature status before editing this request.');
    if (!await decideSignature(record, signature, 'reopen')) return;
    record = store.find('fundRequests', id);
  }
  openRequestForm(record, onSaved);
}

function openRequestForm(record, onSaved, defaults={}) {
  if (!employeeOptions().length) {
    window.alert('Add employees first before submitting a fund request.');
    return;
  }

  openCustomModal({
    title: record ? 'Edit Fund Request' : 'Submit Fund Request',
    wide: true,
    build: (container) => {
      container.classList.add('fund-request-form');
      let categoryReview=null;
      const permittedHistory=filterFundRequests(store.get('fundRequests'));
      const entryHistory=buildRequestEntryHistory(permittedHistory.filter(row=>row.id!==record?.id));
      let entryStorageReady=false;
      const entryStorageStatus=el('small',{class:'beneficiary-hint',role:'status'},'Checking supplier history availability…');
      const today = todayISOString();
      const dateField = textField('date', 'Date', 'date', record?.date || defaults.date || today, true);
      const projectField = selectField('project', 'Project (optional)', [
        { value: '', label: '— Not specified —' },
        ...projectOptions(),
      ], record?.project||defaults.project);
      const submittedByField = selectField('submittedBy', 'Submitted By', employeeOptions(), record?.submittedBy || getCurrentUserId());
      if (!['Admin', 'Accounts'].includes(getCurrentTier())) submittedByField.querySelector('select').disabled = true;
      const selectedStaff = new Set(record?.concernedStaff || []);
      const staffSearch = el('input', { type: 'search', placeholder: 'Type a staff name…', 'aria-label': 'Search staff to tag', autocomplete: 'off' });
      const staffTags = el('div', { class: 'staff-tag-chips' });
      const staffSuggestions = el('div', { class: 'staff-tag-suggestions' });
      const people = employeeOptions();
      function renderStaffTags() {
        staffTags.replaceChildren(...[...selectedStaff].map((id) => {
          const person = people.find((p) => String(p.value) === String(id));
          return el('button', { type: 'button', class: 'btn btn-ghost', 'aria-label': 'Remove tag ' + (person?.label || id), onClick: () => {
            selectedStaff.delete(id); renderStaffTags(); renderStaffSuggestions();
          } }, (person?.label || id) + ' ×');
        }));
      }
      function renderStaffSuggestions() {
        const query = staffSearch.value.trim().replace(/^@/, '').toLowerCase();
        staffSuggestions.replaceChildren();
        if (!query) return;
        const matches = people.filter((p) => !selectedStaff.has(p.value) && p.label.toLowerCase().includes(query)).slice(0, 6);
        if (!matches.length) { staffSuggestions.appendChild(el('span', {}, 'No matching staff')); return; }
        matches.forEach((person) => staffSuggestions.appendChild(el('button', {
          type: 'button', class: 'btn btn-ghost', onClick: () => {
            selectedStaff.add(person.value); staffSearch.value = ''; renderStaffTags(); renderStaffSuggestions(); staffSearch.focus();
          },
        }, person.label)));
      }
      staffSearch.addEventListener('input', renderStaffSuggestions);
      staffSearch.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') { staffSearch.value = ''; renderStaffSuggestions(); }
      });
      renderStaffTags();
      const concernedField = el('div', { class: 'field' }, [
        el('span', { class: 'field-label' }, 'Tag staff (optional)'),
        staffTags, staffSearch, staffSuggestions,
      ]);
      const costHeadField = selectField('costHead', 'Request category *', costHeadOptions(), record?.costHead);
      const dozers = selectableMachines(store.get('inventory')).filter(item => item.category === 'Heavy Equipment');
      const recordedDozers = String(record?.equipment || '').split(',').map((name) => name.trim()).filter(Boolean);
      const itemDozers = (record?.items || []).map(item => /^\[([^\]]+)\]/.exec(item.description || '')?.[1]).filter(name=>name&&!/^Category:/i.test(name));
      const dozerNames = [...new Set([...dozers.map((item) => item.name), ...recordedDozers, ...itemDozers])];
      const selectedDozers = new Set(recordedDozers);
      const dozerSelectionText = () => selectedDozers.size
        ? selectedDozers.size+' selected: '+[...selectedDozers].slice(0,3).join(', ')+(selectedDozers.size>3?' +'+(selectedDozers.size-3)+' more':'')
        : 'None selected — tap to choose';
      const dozerCount=el('small',{class:'request-dozer-count',role:'status'},dozerSelectionText());
      const equipmentChoices = el('div', { class: 'request-dozer-choices' }, dozerNames.map((name) => {
        const checkbox = el('input', { type: 'checkbox', value: name });
        checkbox.checked = selectedDozers.has(name);
        checkbox.addEventListener('change', () => {
          if (checkbox.checked) selectedDozers.add(name);
          else selectedDozers.delete(name);
          dozerCount.textContent=dozerSelectionText();
        });
        return el('label', { class: 'request-dozer-choice' }, [checkbox, ' ', name]);
      }));
      const equipmentField = el('details', { class: 'request-dozer-picker' }, [
        el('summary', {}, [el('span', { class: 'field-label' }, 'Dozers involved (optional)'), dozerCount]),
        el('small', {class:'request-dozer-hint'}, 'Select dozers, then close this list. Allocate each item below.'),
        equipmentChoices,
      ]);
      const descriptionInput = el('textarea', { name: 'description', rows: 2,id:'request-description-'+crypto.randomUUID() });
      descriptionInput.value = record?.description || '';
      const descriptionField = el('div', { class: 'field' }, [el('label', { class: 'field-label',for:descriptionInput.id }, 'Description'), descriptionInput]);
      attachRequestTextSuggestions(descriptionInput,entryHistory.descriptions,{label:'Common request descriptions'});
      descriptionInput.addEventListener('input',()=>categoryReview?.invalidate());

      container.classList.add('request-form-mobile');
      const topGrid = el('div', { class: 'form-grid-2 request-details-grid' }, [dateField, projectField,costHeadField]);

      const itemsContainer = el('div', { class: 'line-items-container' });
      const totalDisplay = el('strong', {}, formatCurrency(0));
      let footerTotalDisplay=null;

      function recomputeTotal() {
        const amounts = [...itemsContainer.querySelectorAll('.li-amount')].map((inp) => Number(inp.value) || 0);
        totalDisplay.textContent = formatCurrency(amounts.reduce((a, b) => a + b, 0));
        if(footerTotalDisplay)footerTotalDisplay.textContent=totalDisplay.textContent;
        categoryReview?.invalidate();
        [...itemsContainer.children].forEach((row,index)=>{const number=row.querySelector('.request-item-number');if(number)number.textContent='Item '+(index+1);});
      }

      const logisticsConfig = {
        requestId: record?.id, enabled: () => costHeadField.querySelector('select').value === 'Logistics',
        date: () => dateField.querySelector('input').value, today: todayISOString,
        project: () => projectField.querySelector('select').value,
        context: () => ({
          fundRequests: filterFundRequests(store.get('fundRequests')),
          expenses: ['Admin','Accounts'].includes(getCurrentTier()) ? store.get('expenses') : [],
          fuelWorkflows: store.get('fuelWorkflows').filter(r => ['Admin','Accounts'].includes(getCurrentTier()) || r.requestedBy === getCurrentUserId()),
          inventory: store.get('inventory'), distributions: [],
        }),
      };
      const refreshLogistics = () => [...itemsContainer.children].forEach(row => row.refreshLogistics?.());
      for (const control of [costHeadField.querySelector('select'),projectField.querySelector('select'),dateField.querySelector('input')])
        control.addEventListener('change',refreshLogistics);
      const initialItems = record?.items?.length ? record.items : [{}];
      initialItems.forEach((item) => itemsContainer.appendChild(buildItemRow(item, recomputeTotal, dozerNames, logisticsConfig, entryHistory, entryStorageReady)));
      recomputeTotal();

      const addLineBtn = el('button', { type: 'button', class: 'btn btn-ghost' }, '+ Add another item');
      addLineBtn.addEventListener('click', () => {
        itemsContainer.appendChild(buildItemRow({}, recomputeTotal, dozerNames, logisticsConfig, entryHistory, entryStorageReady));
        recomputeTotal();
      });

      const totalRow = el('div', { class: 'line-items-total' }, [el('span', {}, 'Total Amount:'), totalDisplay]);
      requestEntryStorageAvailable([...permittedHistory,...(record?[record]:[])]).then(available=>{
        if(!container.isConnected)return;
        entryStorageReady=available;
        for(const input of itemsContainer.querySelectorAll('.li-supplier-name'))input.disabled=!available;
        entryStorageStatus.textContent=available?'Supplier names are separate from the payment account. Confirm the supplier or service provider.':'Supplier history is unavailable or awaiting administrator setup. Other suggestions remain available.';
      });
      categoryReview=requestCategoryReview({history:entryHistory,select:costHeadField.querySelector('select'),
        itemNames:()=>[...itemsContainer.querySelectorAll('.li-description')].map(input=>input.value)});

      const recipient = record?.items?.[0] || {};
      const accountNameField = textField('recipientName', 'Account name', 'text', recipient.accountName || '', true);
      const accountNumberField = textField('recipientNumber', 'Account number', 'text', recipient.accountNumber || '', true);
      accountNumberField.querySelector('input').inputMode = 'numeric';
      const bankField = textField('recipientBank', 'Bank', 'text', recipient.bankName || '', true);
      const recipientGrid = el('div', { class: 'form-grid-2' }, [accountNameField, accountNumberField, bankField]);
      accountNameField.classList.add('beneficiary-name-field');
      recipientGrid.insertBefore(attachBeneficiarySuggestions({
        name:accountNameField.querySelector('input'),number:accountNumberField.querySelector('input'),bank:bankField.querySelector('input'),
        history:filterFundRequests(store.get('fundRequests')),
      }),accountNumberField);
      const moreDetails = el('details', { class: 'request-more-details' }, [
        el('summary', {}, 'More details (optional)'), submittedByField, concernedField,
      ]);

      const isAdmin = getCurrentTier() === 'Admin';
      let statusField;
      let approvedByField;
      if (isAdmin) {
        statusField = selectField('status', 'Status', [
          { value: 'Pending', label: 'Pending' },
          { value: 'Approved', label: 'Approved' },
          { value: 'Partially Approved', label: 'Partially Approved' },
          { value: 'Rejected', label: 'Rejected' },

        ], record?.status || 'Pending');
        // Not a dropdown: Approved By is always whoever actually makes the
        // decision (set automatically on save), the same rule the Approvals
        // inbox uses — not something this form lets you hand-pick.
        approvedByField = el('div', { class: 'field' }, [
          el('span', { class: 'field-label' }, 'Approved By'),
          el('p', {}, record?.approvedBy ? employeeName(record.approvedBy) : 'Set automatically to you when you approve or reject'),
        ]);
      } else {
        statusField = el('div', { class: 'field' }, [
          el('span', { class: 'field-label' }, 'Status'),
          el('p', {}, `${record?.status || 'Pending'} — only an Admin can approve or reject a fund request.`),
        ]);
        approvedByField = el('div', { class: 'field' }, [
          el('span', { class: 'field-label' }, 'Approved By'),
          el('p', {}, record?.approvedBy ? employeeName(record.approvedBy) : '— Not yet approved —'),
        ]);
      }
      const bottomGrid = el('div', { class: 'form-grid-2' }, [statusField, approvedByField]);

      const attachmentPicker = createAttachmentPicker(record?.attachments || []);
      const attachmentField = el('label', { class: 'field' }, [el('span', { class: 'field-label' }, 'Receipts / Photos'), attachmentPicker.element]);

      const actions = el('div', { class: 'modal-actions' }, [
        el('button', { type: 'button', class: 'btn btn-ghost', onClick: closeModal }, 'Cancel'),
        el('button', { type: 'button', class: 'btn btn-primary' }, record ? 'Save Changes' : 'Submit Request'),
      ]);
      const submitBtn = actions.lastChild;
      footerTotalDisplay=el('strong',{'data-testid':'request-footer-total'},totalDisplay.textContent);
      actions.prepend(el('div',{class:'request-footer-total'},[el('span',{},'Request total'),footerTotalDisplay]));

      submitBtn.addEventListener('click', async () => {
        for (const row of itemsContainer.children) {
          const error = row.validateLogistics?.();
          if (error) { window.alert(error); return; }
        }
        const items = [...itemsContainer.children].map((row) => ({
          costBasis: logisticsConfig.enabled() ? row.readLogisticsBasis?.() || null : row.requestEntryOriginalBasis,
          ...(entryStorageReady?{supplierName:row.querySelector('.li-supplier-name').value.trim(),
            categoryReview:{confirmed:true,category:costHeadField.querySelector('select').value}}:{}),
          description: row.querySelector('.li-description').value,
          allocation: row.querySelector('.li-dozer-target').value,
          quantity: Number(row.querySelector('.li-quantity').value) || 0,
          unit: row.querySelector('.li-unit').value,
          rate: Number(row.querySelector('.li-rate').value) || 0,
          amount: Number(row.querySelector('.li-amount').value) || 0,
          accountName: accountNameField.querySelector('input').value.trim(),
          accountNumber: accountNumberField.querySelector('input').value.trim(),
          bankName: bankField.querySelector('input').value.trim(),
        })).filter((it) => it.description || it.amount);

        if (!costHeadField.querySelector('select').value) { window.alert('Select a request category.'); return; }
        if (categoryReview.error()) { window.alert(categoryReview.error()); return; }
        if (!dateField.querySelector('input').value) { window.alert('Date is required.'); return; }
        if (!items.length) { window.alert('Add at least one item.'); return; }
        if (!accountNameField.querySelector('input').value.trim() || !accountNumberField.querySelector('input').value.trim() || !bankField.querySelector('input').value.trim()) { window.alert('Enter the recipient account name, number and bank.'); return; }
        if (items.some((item) => !item.description.trim())) { window.alert('Give each item a name or description.'); return; }
        if (items.some((item) => item.quantity <= 0 || item.rate < 0)) { window.alert('Each line needs a quantity and a valid rate.'); return; }
        if (items.some((item) => item.allocation === '__shared__') && selectedDozers.size < 2) {
          window.alert('Select at least two dozers to share transport or workmanship costs.'); return;
        }
        // Keep one fund request and its original total. Split shared charges
        // into dozer-labelled item rows so every machine has an auditable cost.
        if (logisticsConfig.enabled()) {
          const keys = new Set();
          for (const item of items) {
            const b=item.costBasis;
            if (b?.treatment !== 'Incurred') continue;
            const key=b.incurredDate+'|'+b.component;
            if(keys.has(key)) { window.alert('Combine this day’s component into one cost line, or classify a separate trip as Additional with its reference and reason.'); return; }
            keys.add(key);
          }
        }
        const allocatedItems = items.flatMap((item) => {
          const { allocation, ...base } = item;
          if (!allocation) return [base];
          if (allocation !== '__shared__') return [{ ...base, description: `[${allocation}] ${item.description}` }];
          const names = [...selectedDozers];
          const totalKobo = Math.round(item.amount * 100);
          const eachKobo = Math.floor(totalKobo / names.length);
          return names.map((name, index) => {
            const amount = (eachKobo + (index < totalKobo % names.length ? 1 : 0)) / 100;
            return { ...base, description: `[${name}] ${item.description} (shared ${index + 1}/${names.length})`,
              quantity: 1, rate: amount, amount };
          });
        });
                const accountNumbers = [...new Set(items.map((item) => String(item.accountNumber || '').trim()).filter(Boolean))];
        if (accountNumbers.length > 1) { window.alert('A single request can only use one account number. Submit separate requests for different recipients.'); return; }
        const calculatedTotal = allocatedItems.reduce((sum, item) => sum + item.amount, 0);
        if (!Number.isFinite(calculatedTotal) || calculatedTotal <= 0) { window.alert('The calculated total must be greater than zero.'); return; }

        if (!record) {
          // The site manager resends requests: ask before adding one that matches an existing request.
          const candidate = { date: dateField.querySelector('input').value, description: descriptionInput.value || items[0].description, items };
          const dups = findDuplicateRequests(candidate, store.get('fundRequests'));
          if (dups.length) {
            const lines = dups.slice(0, 3).map((r) => `${r.id}: ${r.description || r.items?.[0]?.description || ''}, ${formatDate(r.date)}, ${r.status}, ${formatCurrency(requestTotal(r))}`).join('\n');
            if (!window.confirm(`An existing request looks the same:\n\n${lines}\n\nSubmit this one anyway?`)) return;
          }
        }

        const newStatus = record?.status || 'Pending';
        // A "decision" is Admin actually moving it to Approved/Rejected just
        // now — not re-saving an already-decided request (e.g. later marking
        // it Paid), which keeps whoever originally decided it as-is.
        const isNewDecision = isAdmin && (newStatus === 'Approved' || newStatus === 'Rejected') && newStatus !== (record?.status || 'Pending');

        const payload = {
          date: dateField.querySelector('input').value,
          paidAt: record?.paidAt || null,
          paidAmount: record?.paidAmount ?? null,
          paymentReference: record?.paymentReference || null,
          project: projectField.querySelector('select').value,
          submittedBy: submittedByField.querySelector('select').value,
          concernedStaff: [...selectedStaff],
          costHead: costHeadField.querySelector('select').value,
          equipment: [...new Set([...selectedDozers, ...items.map((item) => item.allocation).filter((value) => value && value !== '__shared__')])].join(', ') || null,
          description: descriptionInput.value,
          items: allocatedItems,
          status: newStatus,
          approvedBy: isNewDecision ? getCurrentUserId() : (record?.approvedBy || ''),
          attachments: attachmentPicker.getAttachments(),
        };

        try {
          submitBtn.disabled = true;
          submitBtn.textContent = 'Saving…';
          if (record) {
            const saved = await store.update('fundRequests', record.id, payload);
            if (newStatus === 'Paid' && record.status !== 'Paid') {
              await store.add('fundRequestPayments', { requestId: record.id, date: saved.paidAt, amount: saved.paidAmount, reference: saved.paymentReference || '', notes: 'Payment recorded from Fund Requests' });
            }
            if (isNewDecision) {
              notifyFundRequestDecision({ ...record, ...payload }, employeeName(getCurrentUserId()))
                .catch((err) => console.warn('Fund request decision notification failed:', err));
            }
          } else {
            const saved = await store.add('fundRequests', payload);
            if (newStatus === 'Paid') {
              await store.add('fundRequestPayments', { requestId: saved.id, date: payload.paidAt, amount: payload.paidAmount, reference: payload.paymentReference || '', notes: 'Payment recorded from Fund Requests' });
            }
            notifyNewFundRequest(saved).catch((err) => console.warn('Fund request notification failed:', err));
          }
          closeModal();
          onSaved();
        } catch (err) {
          window.alert(err.message || 'Could not save the fund request. Please try again.');
          submitBtn.disabled = false;
          submitBtn.textContent = record ? 'Save Changes' : 'Submit Request';
        }
      });

      const section=(number,title,hint,children)=>el('section',{class:'workflow-form-section'},[
        el('div',{class:'workflow-section-heading'},[el('span',{class:'workflow-step','aria-hidden':'true'},number),el('div',{},[el('h3',{},title),hint?el('p',{},hint):null])]),...children
      ]);
      const guide=el('details',{class:'request-category-guide'},[el('summary',{},'Help choosing a category'),el('p',{},'Manual Operations: root picking, cross cutting and manual fieldwork. Bulldozer maintenance: machine oils, pumps, heater parts and welding. Logistics: hotel/accommodation, bike/Tacoma repairs, servicing and oils, plus staff and diesel transport. Allocate hotel bills to actual stay dates.')]);
      moreDetails.appendChild(attachmentField);
      container.append(
        section('1','Request details','Choose the category and explain what the request is for.',[topGrid,descriptionField,categoryReview.suggestions,guide]),
        section('2','Dozers & cost allocation','Optional. Select dozers here, then choose who each item applies to below.',[equipmentField]),
        section('3','Items & total','Check quantities, unit prices and each item’s allocation.',[entryStorageStatus,itemsContainer,el('div',{class:'request-items-footer'},[addLineBtn,totalRow])]),
        section('4','Pay to','Check the beneficiary details before submitting.',[recipientGrid]),
        section('5','Supporting details','Optional attachments, staff tags and submission details.',[moreDetails]),categoryReview.confirmation,actions
      );
    },
  });
}

export function openProjectFundRequest({project,date},onSaved=()=>{}) {
  if(!filterByProject(store.get('projects'),'name').some(row=>row.name===project))throw new Error('Choose an assigned project.');
  return openRequestForm(null,onSaved,{project,date});
}

export function renderFundRequests(container) {
  container.innerHTML = '';

  const canApprove = canDecideFundRequests() || canDecideLeave() || getCurrentTier() === 'Supervisor';

  let tab = canApprove ? 'approvals' : 'requests';
  const tabBar = el('div', { class: 'tab-bar' });
  const requestsTabBtn = el('button', { class: 'tab-btn', type: 'button', onClick: () => setTab('requests') }, ['Staff','Supervisor'].includes(getCurrentTier()) ? 'My Requests' : 'Requests');
  requestsTabBtn.dataset.tabLabel = 'Requests';
  tabBar.appendChild(requestsTabBtn);
  const imprestTabBtn = el('button', { class: 'tab-btn', type: 'button', onClick: () => setTab('imprests') }, 'Manager Imprests');
  tabBar.appendChild(imprestTabBtn);
  let approvalsTabBtn;
  if (canApprove) {
    approvalsTabBtn = el('button', { class: 'tab-btn', type: 'button', onClick: () => setTab('approvals') }, 'Approvals');
    approvalsTabBtn.dataset.tabLabel = 'Approvals';
    approvalsTabBtn.appendChild(el('span', { class: 'tab-count' }));
    tabBar.appendChild(approvalsTabBtn);
  }

  container.appendChild(sectionHeader('Fund Requests and Approvals', 'Staff requests for funds, plus everything waiting on your decision'));
  container.appendChild(tabBar);

  const body = el('div');
  container.appendChild(body);
  function updatePendingCount() {
    const badge = approvalsTabBtn?.querySelector('.tab-count');
    if (!badge) return;
    const pending = (canDecideFundRequests() ? filterFundRequests(store.get('fundRequests')).filter(r=>r.status==='Pending').length : 0) + (canDecideLeave() ? filterLeaveRequests(store.get('leaveRequests')).filter(r=>r.status==='Pending').length : 0) + filterByProject(store.get('fuelingVouchers'), 'project').filter(r=>r.status==='Pending Approval').length;
    badge.textContent = String(pending);
    badge.setAttribute('aria-label', `${pending} pending`);
  }

  function setTab(next) {
    tab = next;
    requestsTabBtn.classList.toggle('active', tab === 'requests');
    imprestTabBtn.classList.toggle('active', tab === 'imprests');
    if (approvalsTabBtn) approvalsTabBtn.classList.toggle('active', tab === 'approvals');
    body.innerHTML = '';
    if (tab === 'requests') renderRequestsTab(body, updatePendingCount);
    else if (tab === 'imprests') renderManagerImprests(body);
    else renderApprovals(body, updatePendingCount);
  }

  setTab(tab);
}

function renderRequestsTab(container, onRefresh = () => {}) {
  const requestActions = el('div', { class: 'row-actions' }, [
    el('button', { class: 'btn btn-primary', onClick: () => openRequestForm(null, refresh) }, '+ Submit Fund Request'),
    el('button', { class: 'btn btn-secondary', onClick: () => openEarlierCostForm(refresh) }, '+ Earlier Cost / Reimbursement Request'),
  ]);
  container.appendChild(el('div', { class: 'request-register-toolbar' }, [requestActions]));

  const summarySlot = el('div', { class: 'request-register-metrics' });
  container.appendChild(summarySlot);

  let requestView = 'active';
  let searchQuery = '';
  let statusFilter = '';
  const searchInput = el('input', { type: 'search', placeholder: 'Search by description, project, or submitter…' });
  const statusSelect = el('select', {}, [
    el('option', { value: '' }, 'All Statuses'),
    ...['Pending', 'Approved', 'Partially Approved', 'Rejected', 'Paid'].map((s) => el('option', { value: s }, s)),
  ]);
  const activeBtn = el('button', { type: 'button', class: 'tab-btn active' }, 'Awaiting Action');
  const historyBtn = el('button', { type: 'button', class: 'tab-btn' }, 'History');
  const setRequestView = (next) => {
    requestView = next;
    activeBtn.classList.toggle('active', next === 'active');
    historyBtn.classList.toggle('active', next === 'history');
    statusSelect.style.display = next === 'history' ? '' : 'none';
    draw();
  };
  activeBtn.addEventListener('click', () => setRequestView('active'));
  historyBtn.addEventListener('click', () => setRequestView('history'));
  container.appendChild(el('div', { class: 'tab-bar request-view-tabs', role: 'tablist', 'aria-label': 'Request view' }, [activeBtn, historyBtn]));
  container.appendChild(el('div', { class: 'search-bar' }, [searchInput, statusSelect]));
  statusSelect.style.display = 'none';
  searchInput.addEventListener('input', () => { searchQuery = searchInput.value.trim().toLowerCase(); draw(); });
  statusSelect.addEventListener('change', () => { statusFilter = statusSelect.value; draw(); });

  const tableContainer = el('div', { class: 'request-register' });
  container.appendChild(tableContainer);

  const earlierCosts = el('div');
  container.appendChild(earlierCosts);
  renderFuelWorkflow(earlierCosts, { costsOnly: true, allowCreate: false });

  function totalOf(request) {
    return request.items.reduce((sum, it) => sum + it.amount, 0);
  }

  function showDetails(r) {
    openCustomModal({title:'Fund request · '+r.id,build(body){
      body.classList.add('request-record-details');
      body.append(el('div',{class:'request-record-total'},[el('strong',{},formatCurrency(totalOf(r))),statusPill(r.status)]));
      const meta=el('dl',{class:'request-record-meta'});
      for(const [label,value] of [['Submitted',formatDate(requestSubmissionDate(r))],['Submitted by',employeeName(r.submittedBy)],['Project',r.project||'—'],['Category',requestCategoryLabel(r)],['Dozer',r.equipment||'—'],['Approved',r.approvedAmount!=null?formatCurrency(r.approvedAmount):'—'],['Paid',r.paidAmount!=null?formatCurrency(r.paidAmount):'—'],['Payment date',r.paidAt?formatDate(r.paidAt):'—']])meta.append(el('div',{},[el('dt',{},label),el('dd',{},value)]));
      body.append(meta,el('h4',{},'Description'),el('p',{class:'request-record-text'},r.description||'—'),el('h4',{},'Items'));
      for(const item of r.items||[])body.append(el('div',{class:'request-record-item'},[el('span',{},(item.description||'Item')+(requestItemSupplier(r,item)?' · Supplier: '+requestItemSupplier(r,item):'')),el('strong',{},formatCurrency(item.amount))]));
      body.append(el('h4',{},'Approval & payment'),signatureError?el('p',{},'Signature status unavailable. Refresh to try again.'):signatures?signatureSummary(r,signatures.get(r.id)):el('p',{},'A/B setup pending'));
      body.append(el('h4',{},'Reminders'),requestReminderPanel(r,signatures?.get(r.id),reminders?.get(r.id),refresh,!!reminders));
      if(r.approvalNote)body.append(el('h4',{},'Feedback'),el('p',{class:'request-record-text'},r.approvalNote));
      if(r.attachments?.length)body.append(el('p',{},String(r.attachments.length)+' attached file(s). Open Edit to view the attachments.'));
    }});
  }

  let signatures;
  let signatureError='';
  let reminders;
  let refreshVersion=0,verified=false;
  async function refresh() {
    const version=++refreshVersion;
    const [signatureResult,reminderResult]=await Promise.allSettled([loadSignatureStates(),loadRequestReminders()]);
    if(version!==refreshVersion||!tableContainer.isConnected)return;
    signatures=signatureResult.status==='fulfilled'?signatureResult.value:undefined;
    signatureError=signatureResult.status==='rejected'?signatureResult.reason.message:'';
    reminders=reminderResult.status==='fulfilled'?reminderResult.value:null;verified=true;
    draw();
  }
  function draw() {
    if(!verified)return;
    onRefresh();
    const allRows = filterFundRequests(store.get('fundRequests')).slice().sort(compareRequestSubmissions);
    let rows = allRows.filter((r) => requestView === 'active' ? r.status === 'Pending' : r.status !== 'Pending');
    const pending = allRows.filter((r) => r.status === 'Pending').length;
    const totalPending = allRows.filter((r) => r.status === 'Pending').reduce((sum, r) => sum + totalOf(r), 0);

    if (statusFilter) rows = rows.filter((r) => r.status === statusFilter);
    if (searchQuery) {
      rows = rows.filter((r) => [r.description, r.project, r.costHead, r.equipment, employeeName(r.submittedBy)].join(' ').toLowerCase().includes(searchQuery));
    }

    summarySlot.innerHTML = '';
    summarySlot.appendChild(el('div', { class: 'stats-grid' }, [
      statCard({ label: requestView === 'active' ? 'Pending Approval' : 'History Records', value: String(requestView === 'active' ? pending : rows.length) }),
      statCard({ label: 'Pending Amount', value: formatCurrency(totalPending) }),
    ]));

    const fullColumns = [
        { key: 'submittedDate', label: 'Submitted date / time', render: formatRequestSubmission, sortValue:r=>requestSubmittedAt(r)||requestSubmissionDate(r) },
        { key: 'status', label: 'Status', render: (r) => statusPill(r.status) },
        { key: 'signatures', label: 'A/B and payment', wrap:true, render:r=>signatureError ? 'Signature status unavailable' : signatures ? signatureSummary(r,signatures.get(r.id)) : 'A/B setup pending' },
        { key: 'total', label: 'Amount', render: (r) => formatCurrency(totalOf(r)) },
        { key: 'submittedBy', label: 'Submitted By', render: (r) => employeeName(r.submittedBy) },
        {
          key: 'actions',
          label: 'Actions',
          render: (r) => actionButtons({
            onPrint: () => printFundRequest(r, {
              submittedByName: employeeName(r.submittedBy),
              approvedByName: r.approvedBy ? employeeName(r.approvedBy) : '',
            }),
            onEdit: async () => {
              if(canDecideFundRequests()){
                try { await editFundRequestForApproval(r.id,refresh); } catch(error){ window.alert(error.message); }
                return;
              }
              if(signatureError){window.alert('Refresh signature status before editing.');return;}
              if(signatures && r.status!=='Pending'){
                if(r.status==='Paid'||Number(r.paidAmount||0)>0){window.alert('Payments exist. A documented correction is required; paid history cannot be erased.');return;}
                try { if(!await decideSignature(r,signatures.get(r.id),'reopen'))return;
                  await refresh();openRequestForm(store.find('fundRequests',r.id),refresh);
                } catch(error){window.alert(error.message);}return;
              }
              openRequestForm(r, refresh);
            },
            onDelete: async () => {
              if (!confirmDelete(`Fund request from ${employeeName(r.submittedBy)}`)) return;
              try {
                await store.remove('fundRequests', r.id);
                refresh();
              } catch (err) {
                window.alert(err.message || 'Could not delete the fund request.');
              }
            },
          }),
        },
        { key: 'approvalNote', label: 'Feedback', render: (r) => r.approvalNote || '—' },
        { key: 'description', label: 'Description', wrap: true, render: requestSummary },
        { key: 'project', label: 'Project', render: (r) => r.project || '—' },
        { key: 'approvedAmount', label: 'Approved', render: (r) => r.approvedAmount != null ? formatCurrency(r.approvedAmount) : '—' },
        { key: 'paidAmount', label: 'Paid', render: (r) => r.paidAmount != null ? formatCurrency(r.paidAmount) : '—' },
        { key: 'costHead', label: 'Category', render: requestCategoryLabel },
        { key: 'equipment', label: 'Dozer code', render: (r) => r.equipment || '—' },
        { key: 'paidAt', label: 'Payment Date', render: (r) => r.paidAt ? formatDate(r.paidAt) : '—' },
        { key: 'attachments', label: 'Files', render: (r) => (r.attachments?.length ? el('span', { class: 'attach-count' }, [ico('paperclip'), String(r.attachments.length)]) : '—') },
      ];
    renderTable(tableContainer, {pageSize:50,
      tableClass: 'request-register-table'+(requestView==='history'?' request-history-table':''), exportColumns: fullColumns,
      columns: [
        {key:'submittedDate',label:'Date / Ref',className:'request-register-date',sortValue:r=>requestSubmittedAt(r)||requestSubmissionDate(r),render:r=>{const stamp=formatRequestSubmission(r),parts=stamp.split(', ');return el('div',{},[el('strong',{class:'request-record-ref'},r.id),el('span',{},parts.length>1?parts[0]:formatDate(requestSubmissionDate(r))),el('small',{},parts.length>1?parts.slice(1).join(', '):'Time unavailable')]);}},
        {key:'description',label:'Request',className:'request-register-request',render:r=>el('div',{class:'request-register-description'},[el('strong',{class:'request-register-title',title:r.description||''},r.description||'Fund request'),el('span',{},r.project||'No project specified'),el('small',{},requestCategoryLabel(r))])},
        {key:'total',label:'Amount',className:'request-register-amount',sortValue:totalOf,render:r=>el('div',{},[el('strong',{},formatCurrency(totalOf(r))),requestView==='history'&&r.paidAmount!=null?el('small',{class:'request-record-paid'},'Recorded paid '+formatCurrency(r.paidAmount)):null])},
        {key:'submittedBy',label:'Submitted by',className:'request-register-person',render:r=>employeeName(r.submittedBy)},
        {key:'status',label:'Status',className:'request-register-status',render:r=>el('div',{class:'request-register-status-stack'},[statusPill(r.status),signatureError?el('small',{},'Status details unavailable'):signatures?.get(r.id)?signatureBadges(signatures.get(r.id)):null])},
        {key:'actions',label:'Actions',className:'request-register-action-cell',sort:false,render:r=>el('div',{class:'request-register-actions'},[el('button',{type:'button',class:'btn btn-ghost btn-sm',onClick:()=>showDetails(r)},'View details'),fullColumns.find(c=>c.key==='actions').render(r)])},
      ],
      rows,
      emptyText: requestView === 'active' ? 'Nothing is awaiting action.' : 'No request history yet.',
      rowClass: (r) => (r.status === 'Pending' ? 'row-warning' : undefined),
    });
  }

  refresh();
}



