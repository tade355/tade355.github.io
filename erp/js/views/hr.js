import {loadDataView} from '../pageModules.js';
import { renderLazyPanel } from '../lazyPanel.js';
import { canManageRecruitment } from '../recruitmentRules.js';
import { getCurrentUser } from '../session.js';
import { selectableProjects, selectableEmployees } from '../selectionOptions.js';
import { employmentCategory } from '../employmentCategory.js';
import { store } from '../store.js';
import { todayISOString } from '../dateUtils.js';
import { formatCurrency, formatDate, el } from '../utils.js';
import { renderTable, actionButtons, statusPill, sectionHeader, openModal as openBaseModal, confirmDelete } from '../ui.js';
import { ACCESS_TIERS, ACCESS_TIER_LABELS } from '../constants.js';
import { printStaffMemo } from '../print.js';
import { getCurrentUserId } from '../session.js';
import { notifyNewMemo } from '../notifications.js';

// Presentation wrapper: keep the shared form's validation, draft and save handlers.
function openModal(config) {
  openBaseModal(config);
  const form=document.querySelector('#modalRoot .modal-form');
  if(!form)return;
  form.classList.add('hr-record-form');
  if(!config.fields.some(field=>field.name==='accessTier'))return;
  const groups=[['Staff details',['name','role','department','phone','email']],['Pay & employment',['salary','dayRate','dateHired','leaveEntitlement']],['Assignments & training',['assignedProject','assignedDozer','trainingProgramId']],['Status & access',['status','accessTier']]];
  const actions=form.querySelector('.modal-actions');
  for(const [title,names]of groups){const section=el('fieldset',{class:'hr-form-section'},[el('legend',{},title)]);for(const name of names){const input=form.querySelector('[name="'+name+'"]');if(input)section.append(input.closest('.field'));}form.insertBefore(section,actions);}
}

const MEMO_TYPES = ['Memo', 'Notice', 'Warning Letter', 'Query Letter', 'Commendation Letter', 'Confirmation Letter', 'Other'];

function projectOptions() {
  return selectableProjects(store.get('projects')).filter((p) => p.status !== 'Completed').map((p) => ({ value: p.name, label: p.name }));
}

function trainingProgramOptions() {
  return store.get('trainingPrograms').map((p) => ({ value: p.id, label: p.name }));
}

function employeeOptions() {
  return selectableEmployees(store.get('employees')).filter((e) => e.status !== 'Disengaged' && !e.archivedAt).map((e) => ({ value: e.id, label: `${e.name} (${e.role})` }));
}


function employeeName(id) {
  return store.get('employees').find((e) => e.id === id)?.name || 'Unknown';
}

function fields() {
  return [
    { name: 'name', label: 'Full Name', required: true },
    { name: 'role', label: 'Job Role', required: true },
    { name: 'department', label: 'Department', type: 'select', required: true, options: [
      { value: 'Operations', label: 'Operations' },
      { value: 'Finance', label: 'Finance' },
      { value: 'Human Resources', label: 'Human Resources' },
      { value: 'Maintenance', label: 'Maintenance' },
      { value: 'Administration', label: 'Administration' },
    ] },
    { name: 'phone', label: 'Phone' },
    { name: 'email', label: 'Email', type: 'email' },
    { name: 'salary', label: 'Monthly Salary (₦)', type: 'number', min: 0 },
    { name: 'dayRate', label: 'Day Rate (₦) — for dozer operators paid per day worked instead of monthly salary', type: 'number', min: 0 },
    { name: 'dateHired', label: 'Date Hired', type: 'date' },
    { name: 'leaveEntitlement', label: 'Annual Leave Entitlement (days/year)', type: 'number', min: 0 },
    { name: 'status', label: 'Status', type: 'select', required: true, options: [
      { value: 'Active', label: 'Active' },
      { value: 'Suspended', label: 'Suspended' },
      { value: 'Disengaged', label: 'Disengaged' },
    ] },
    { name: 'accessTier', label: 'ERP Access Level', type: 'select', required: true, options: ACCESS_TIERS.map((t) => ({ value: t, label: t === 'Staff' ? 'Staff / Operators — personal records' : ACCESS_TIER_LABELS[t] })) },
    { name: 'assignedProject', label: 'Assigned Project', type: 'select', options: [
      { value: '', label: '— No project assigned —' },
      ...projectOptions(),
    ] },
    { name: 'assignedDozer', label: 'Assigned Dozer (Operators)', type: 'select', options: [
      { value: '', label: '— No dozer assigned —' },
      ...store.get('inventory').filter(item => item.category === 'Heavy Equipment').map(item => ({ value: item.name, label: item.name })),
    ] },
    { name: 'trainingProgramId', label: 'Training Currently Administered — what shows on their Training tab', type: 'select', options: [
      { value: '', label: '— None —' },
      ...trainingProgramOptions(),
    ] },
  ];
}

function memoFields() {
  return [
    { name: 'date', label: 'Date', type: 'date', required: true },
    { name: 'type', label: 'Document Type', type: 'select', required: true, options: MEMO_TYPES.map((t) => ({ value: t, label: t })) },
    { name: 'employeeId', label: 'Addressed To', type: 'select', options: [
      { value: '', label: '— All Staff —' },
      ...employeeOptions(),
    ] },
    { name: 'subject', label: 'Subject', required: true },
    { name: 'body', label: 'Body', type: 'textarea', required: true },
    { name: 'issuedBy', label: 'Issued By', type: 'select', options: [
      { value: '', label: '— Not specified —' },
      ...employeeOptions(),
    ] },
  ];
}

function queryCommendFields() {
  return [
    { name: 'date', label: 'Date', type: 'date', required: true },
    { name: 'type', label: 'Type', type: 'select', required: true, options: [
      { value: 'Query Letter', label: 'Query' },
      { value: 'Commendation Letter', label: 'Commendation' },
    ] },
    { name: 'employeeId', label: 'Staff Member', type: 'select', required: true, options: employeeOptions() },
    { name: 'subject', label: 'Subject', required: true },
    { name: 'body', label: 'Reason / Details', type: 'textarea', required: true },
    { name: 'issuedBy', label: 'Issued By', type: 'select', options: [
      { value: '', label: '— Not specified —' },
      ...employeeOptions(),
    ] },
  ];
}

function assetFields() {
  return [
    { name: 'name', label: 'Asset Name', required: true },
    { name: 'category', label: 'Category (e.g. Furniture, Electronics, Generator)' },
    { name: 'serialNumber', label: 'Serial / Tag Number' },
    { name: 'assignedType', label: 'Assigned To', type: 'select', required: true, options: [
      { value: 'Project', label: 'A Project' },
      { value: 'Staff', label: 'A Staff Member' },
      { value: 'Unassigned', label: 'Unassigned / General Use' },
    ] },
    { name: 'project', label: 'Project (if assigned to a Project)', type: 'select', options: [
      { value: '', label: '— Not applicable —' },
      ...projectOptions(),
    ] },
    { name: 'employeeId', label: 'Staff Member (if assigned to a Staff member)', type: 'select', options: [
      { value: '', label: '— Not applicable —' },
      ...employeeOptions(),
    ] },
    { name: 'dateAssigned', label: 'Date Assigned', type: 'date' },
    { name: 'status', label: 'Status', type: 'select', required: true, options: [
      { value: 'Deployed', label: 'Deployed' },
      { value: 'Returned', label: 'Returned' },
      { value: 'Damaged', label: 'Damaged' },
      { value: 'Lost', label: 'Lost' },
    ] },
    { name: 'notes', label: 'Notes' },
  ];
}

export function renderHR(container) {
  const page=el('section',{class:'hr-workspace'});container.replaceChildren(page);container=page;

  let tab = 'employees';
  const tabBar = el('div', { class: 'tab-bar' });
  const employeesTabBtn = el('button', { class: 'tab-btn', type: 'button', onClick: () => setTab('employees') }, 'Employees');
  const memosTabBtn = el('button', { class: 'tab-btn', type: 'button', onClick: () => setTab('memos') }, 'Letters');
  const assetsTabBtn = el('button', { class: 'tab-btn', type: 'button', onClick: () => setTab('assets') }, 'Assets');
  const payrollTabBtn = el('button', { class: 'tab-btn', type: 'button', onClick: () => setTab('payroll') }, 'Payroll Preparation');
  const operatorAllowanceTabBtn = el('button', { class: 'tab-btn', type: 'button', onClick: () => setTab('operatorAllowance') }, 'Operator Allowance');
  const trainingProgramsTabBtn = el('button', { class: 'tab-btn', type: 'button', onClick: () => setTab('trainingPrograms') }, 'Training Programs');
  const personHistoryTabBtn = el('button', { class: 'tab-btn', type: 'button', onClick: () => setTab('personHistory') }, 'Person History');
  const recruitmentTabBtn = el('button', { class: 'tab-btn', type: 'button', onClick: () => setTab('recruitment') }, 'Recruitment');
  if (canManageRecruitment(getCurrentUser())) tabBar.appendChild(recruitmentTabBtn);
  tabBar.appendChild(employeesTabBtn);
  tabBar.appendChild(personHistoryTabBtn);
  tabBar.appendChild(payrollTabBtn);
  tabBar.appendChild(operatorAllowanceTabBtn);
  tabBar.appendChild(memosTabBtn);
  tabBar.appendChild(assetsTabBtn);
  tabBar.appendChild(trainingProgramsTabBtn);

  const actionSlot = el('div',{class:'hr-page-actions'});
  container.appendChild(sectionHeader('HR & Employees', 'Staff records, roles, employment categories, payroll preparation, operator allowance, training programs, and person history', actionSlot));
  container.appendChild(tabBar);

  const body = el('div');
  container.appendChild(body);

  function setTab(next) {
    tab = next;
    recruitmentTabBtn.classList.toggle('active', tab === 'recruitment');
    employeesTabBtn.classList.toggle('active', tab === 'employees');
    memosTabBtn.classList.toggle('active', tab === 'memos');
    assetsTabBtn.classList.toggle('active', tab === 'assets');
    payrollTabBtn.classList.toggle('active', tab === 'payroll');
    operatorAllowanceTabBtn.classList.toggle('active', tab === 'operatorAllowance');
    trainingProgramsTabBtn.classList.toggle('active', tab === 'trainingPrograms');
    personHistoryTabBtn.classList.toggle('active', tab === 'personHistory');
    if (tab === 'recruitment') { actionSlot.replaceChildren(); body.replaceChildren(); renderLazyPanel(body, () => loadDataView('views/recruitment.js',() => import('./recruitment.js').then(m => m.renderRecruitment))); }
    else if (tab === 'employees') renderEmployeesTab();
    else if (tab === 'memos') renderMemosTab();
    else if (tab === 'assets') renderAssetsTab();
    else if (tab === 'payroll') renderPayrollTab();
    else if (tab === 'operatorAllowance') renderOperatorAllowanceTab();
    else if (tab === 'personHistory') renderPersonHistoryTab();
    else renderTrainingProgramsTab();
  }

  function renderPayrollTab() {
    actionSlot.innerHTML = '';
    body.innerHTML = '';
    renderLazyPanel(body, () => loadDataView('views/payroll.js',() => import('./payroll.js').then(m => m.renderPayroll)));
  }

  function renderPersonHistoryTab() {
    actionSlot.innerHTML = '';
    body.innerHTML = '';
    renderLazyPanel(body, () => loadDataView('views/personHistory.js',() => import('./personHistory.js').then(m => m.renderPersonHistory)));
  }

  function renderTrainingProgramsTab() {
    actionSlot.innerHTML = '';
    body.innerHTML = '';
    renderLazyPanel(body, () => loadDataView('views/trainingPrograms.js',() => import('./trainingPrograms.js').then(m => m.renderTrainingPrograms)));
  }

  function renderOperatorAllowanceTab() {
    actionSlot.innerHTML = '';
    body.innerHTML = '';
    // Each part fetches its own data first (payments, payroll runs, operations).
    // Without this the tab only had records if another page had loaded them.
    renderLazyPanel(body, () => Promise.all([
      loadDataView('views/dozerPayroll.js', () => import('./dozerPayroll.js').then(m => m.renderDozerPayroll)),
      loadDataView('views/operatorAllowanceClaims.js', () => import('./operatorAllowanceClaims.js').then(m => m.renderAllowanceClaimReview)),
    ]).then(([renderPayroll, renderClaims]) => host => { renderPayroll(host); renderClaims(host); }));
  }

  function renderEmployeesTab() {
    actionSlot.innerHTML = '';
    actionSlot.appendChild(el('button', { class: 'btn btn-primary', onClick: () => openForm() }, '+ Add Employee'));

    body.innerHTML = '';
    const listMode = el('select', { 'aria-label': 'Employee list' }, [
      el('option', { value: 'current' }, 'Current staff'),
      el('option', { value: 'archived' }, 'Archived staff'),
    ]);
    const categoryFilter = el('select', { 'aria-label': 'Employment category' }, [
      el('option', { value: '' }, 'All employment categories'),
      el('option', { value: 'Monthly Staff' }, 'Monthly Staff'),
      el('option', { value: 'Daily Allowance Staff' }, 'Daily Allowance Staff'),
      el('option', { value: 'External Staff' }, 'External Staff'),
    ]);
    const count = el('span', { role: 'status' });
    body.appendChild(el('div', { class: 'filter-bar' }, [
      el('label', { class: 'field' }, [el('span', { class: 'field-label' }, 'Staff list'), listMode]),
      el('label', { class: 'field' }, [el('span', { class: 'field-label' }, 'Employment category'), categoryFilter]), count,
    ]));
    const tableContainer = el('div');
    body.appendChild(tableContainer);

    const STATUS_ORDER = ['Active', 'Suspended', 'Disengaged'];
    function refresh() {
      const CATEGORY_ORDER = ['Monthly Staff', 'Daily Allowance Staff', 'External Staff'];
      const rows = store.get('employees')
        .filter(r => listMode.value === 'archived' ? !!r.archivedAt : !r.archivedAt)
        .filter(r => !categoryFilter.value || employmentCategory(r) === categoryFilter.value)
        .sort((a, b) => CATEGORY_ORDER.indexOf(employmentCategory(a)) - CATEGORY_ORDER.indexOf(employmentCategory(b)) || STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) || a.name.localeCompare(b.name, undefined, { numeric: true }));
      count.textContent = `${rows.length} ${listMode.value === 'archived' ? 'archived staff' : 'current staff'}`;
      renderTable(tableContainer, {
      priorityColumns: ["name","role","status","assignedProject","actions"],
        columns: [
          { key: 'name', label: 'Name' },
          { key: 'role', label: 'Role' },
          { key: 'department', label: 'Department' },
          { key: 'employmentCategory', label: 'Employment Category', render: (r) => employmentCategory(r) },
          { key: 'phone', label: 'Phone', render: (r) => r.phone || '—' },
          { key: 'salary', label: 'Salary', render: (r) => (r.salary ? formatCurrency(r.salary) : '—') },
          { key: 'dayRate', label: 'Day Rate', render: (r) => (r.dayRate ? formatCurrency(r.dayRate) : '—') },
          { key: 'dateHired', label: 'Hired', render: (r) => formatDate(r.dateHired) },
          { key: 'status', label: 'Status', render: (r) => statusPill(r.status) },
          { key: 'accessTier', label: 'ERP Access', render: (r) => r.accessTier || 'Staff' },
          {
            key: 'actions',
            label: '',
            render: (r) => el('div', { class: 'row-actions' }, [
              !r.archivedAt ? el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onClick: () => openForm(r) }, 'Edit') : null,
              r.archivedAt || r.status === 'Disengaged' ? el('button', {
                type: 'button', class: 'btn btn-ghost btn-sm', onClick: async () => {
                  try {
                    await store.update('employees', r.id, { archivedAt: r.archivedAt ? null : new Date().toISOString() });
                    refresh();
                  } catch (err) { window.alert(err.message || 'Could not update this employee.'); }
                },
              }, r.archivedAt ? 'Restore' : 'Archive') : null,
            ]),
          },
        ],
        rows,
        emptyText: listMode.value === 'archived' ? 'No archived staff.' : 'No current staff.',
      });
    }

    function openForm(record) {
      openModal({
        title: record ? 'Edit Employee' : 'Add Employee',
        fields: fields(),
        initial: record || { status: 'Active', accessTier: 'Staff', leaveEntitlement: 21 },
        submitLabel: record ? 'Save Changes' : 'Add Employee',
        onSubmit: async (data) => {
          if (record) await store.update('employees', record.id, data);
          else await store.add('employees', data);
          refresh();
        },
      });
    }

    listMode.addEventListener('change', refresh);
    categoryFilter.addEventListener('change', refresh);
    refresh();
  }

  function renderAssetsTab() {
    actionSlot.innerHTML = '';
    actionSlot.appendChild(el('button', { class: 'btn btn-primary', onClick: () => openAssetForm() }, '+ Add Asset'));

    body.innerHTML = '';
    body.appendChild(el('p', { class: 'section-subtitle' }, 'Movable assets and items — deployed to a project, assigned to a staff member, or kept as general-use/unassigned.'));
    const tableContainer = el('div');
    body.appendChild(tableContainer);

    function assignedToLabel(r) {
      if (r.assignedType === 'Project') return r.project ? `Project: ${r.project}` : 'Project (not set)';
      if (r.assignedType === 'Staff') return r.employeeId ? employeeName(r.employeeId) : 'Staff (not set)';
      return 'General Use';
    }

    function refresh() {
      const rows = store.get('assets').slice().sort((a, b) => (a.name < b.name ? -1 : 1));
      renderTable(tableContainer, {
        columns: [
          { key: 'name', label: 'Asset' },
          { key: 'category', label: 'Category', render: (r) => r.category || '—' },
          { key: 'assignedTo', label: 'Assigned To', render: (r) => assignedToLabel(r) },
          { key: 'dateAssigned', label: 'Date Assigned', render: (r) => (r.dateAssigned ? formatDate(r.dateAssigned) : '—') },
          { key: 'status', label: 'Status', render: (r) => statusPill(r.status) },
          {
            key: 'actions',
            label: '',
            render: (r) => actionButtons({
              onEdit: () => openAssetForm(r),
              onDelete: async () => {
                if (!confirmDelete(r.name)) return;
                try {
                  await store.remove('assets', r.id);
                  refresh();
                } catch (err) {
                  window.alert(err.message || 'Could not delete this asset.');
                }
              },
            }),
          },
        ],
        rows,
        emptyText: 'No assets tracked yet.',
      });
    }

    function openAssetForm(record) {
      openModal({
        title: record ? 'Edit Asset' : 'Add Asset',
        fields: assetFields(),
        initial: record || { assignedType: 'Unassigned', status: 'Deployed', dateAssigned: todayISOString() },
        submitLabel: record ? 'Save Changes' : 'Add Asset',
        onSubmit: async (data) => {
          if (record) await store.update('assets', record.id, data);
          else await store.add('assets', data);
          refresh();
        },
      });
    }

    refresh();
  }

  function renderMemosTab() {
    actionSlot.innerHTML = '';
    actionSlot.appendChild(el('button', { class: 'btn btn-primary', onClick: () => openMemoForm() }, '+ New Memo / Notice'));
    actionSlot.appendChild(el('button', { class: 'btn btn-ghost', onClick: () => openQueryCommendForm() }, '+ Issue Query / Commendation'));

    body.innerHTML = '';
    const tableContainer = el('div');
    body.appendChild(tableContainer);

    function refresh() {
      const rows = store.get('staffMemos').slice().sort((a, b) => (a.date < b.date ? 1 : -1));
      renderTable(tableContainer, {
        columns: [
          { key: 'date', label: 'Date', render: (r) => formatDate(r.date) },
          { key: 'type', label: 'Type', render: (r) => statusPill(r.type) },
          { key: 'employeeId', label: 'Addressed To', render: (r) => (r.employeeId ? employeeName(r.employeeId) : 'All Staff') },
          { key: 'subject', label: 'Subject' },
          { key: 'issuedBy', label: 'Issued By', render: (r) => (r.issuedBy ? employeeName(r.issuedBy) : '—') },
          {
            key: 'actions',
            label: '',
            render: (r) => actionButtons({
              onPrint: () => printStaffMemo(r, {
                employeeName: r.employeeId ? employeeName(r.employeeId) : '',
                issuedByName: r.issuedBy ? employeeName(r.issuedBy) : '',
              }),
              onEdit: () => openMemoForm(r),
              onDelete: async () => {
                if (!confirmDelete(r.subject)) return;
                try {
                  await store.remove('staffMemos', r.id);
                  refresh();
                } catch (err) {
                  window.alert(err.message || 'Could not delete this record.');
                }
              },
            }),
          },
        ],
        rows,
        emptyText: 'No memos or notices issued yet.',
      });
    }

    function openMemoForm(record) {
      openModal({
        title: record ? 'Edit Memo / Notice' : 'New Memo / Notice',
        fields: memoFields(),
        initial: record || { date: todayISOString(), type: 'Memo', issuedBy: getCurrentUserId() || '' },
        submitLabel: record ? 'Save Changes' : 'Save',
        onSubmit: async (data) => {
          if (record) {
            await store.update('staffMemos', record.id, data);
          } else {
            const saved = await store.add('staffMemos', data);
            notifyNewMemo(saved).catch((err) => console.warn('Memo notification failed:', err));
          }
          refresh();
        },
      });
    }

    function openQueryCommendForm(record) {
      openModal({
        title: record ? 'Edit Query / Commendation' : 'Issue Query / Commendation',
        fields: queryCommendFields(),
        initial: record || { date: todayISOString(), type: 'Query Letter', issuedBy: getCurrentUserId() || '' },
        submitLabel: record ? 'Save Changes' : 'Issue',
        onSubmit: async (data) => {
          if (record) {
            await store.update('staffMemos', record.id, data);
          } else {
            const saved = await store.add('staffMemos', data);
            notifyNewMemo(saved).catch((err) => console.warn('Memo notification failed:', err));
          }
          refresh();
        },
      });
    }

    refresh();
  }

  setTab('employees');
}

