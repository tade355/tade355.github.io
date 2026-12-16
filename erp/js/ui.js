import { prioritizeTableColumns, primaryColumnIndexes, isMetricColumn, compactColumnPlan, defaultCompactColumns } from './tablePresentation.js';
import { el, ico, statusPillClass } from './utils.js';
import { ICONS } from './icons.js';
import { createAttachmentPicker } from './attachments.js';
import { renderSparkline } from './charts.js';
import { todayISOString, addDays, mondayOf } from './dateUtils.js';
import { downloadCSV } from './csv.js';
import { getCurrentUserId } from './session.js';
import { sortRows } from './tableSort.js';
import { readPreference, writePreference } from './navigationState.js';

let modalRoot = null;
let modalDraftSaver = null;
const DRAFT_PREFIX = 'emagrims_erp_form_draft_v1';

function modalDraftKey(title, initial) {
  if (!getCurrentUserId() || /password/i.test(title || '')) return '';
  const route = (window.location.hash || '').replace(/^#\/?/, '').split('?')[0] || 'home';
  const name = String(title || 'form').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return [DRAFT_PREFIX, getCurrentUserId(), route, name, initial?.id || 'new'].join(':');
}

function readModalDraft(key) {
  if (!key) return null;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const saved = JSON.parse(raw);
    if (!saved.savedAt || Date.now() - saved.savedAt > 7 * 24 * 60 * 60 * 1000) { localStorage.removeItem(key); return null; }
    return saved;
  } catch { return null; }
}

export function initModalRoot() {
  modalRoot = document.getElementById('modalRoot');
}

export function disposeTableObservers(root) {
  root?.querySelectorAll('.table-wrap').forEach(wrap=>wrap.parentElement?._tableScrollbarCleanup?.());
}

export function closeModal() {
  if (modalDraftSaver) modalDraftSaver();
  modalDraftSaver = null;
  if (modalRoot) { disposeTableObservers(modalRoot); modalRoot.innerHTML = ''; }
}

let toastRoot = null;

export function initToastRoot() {
  toastRoot = document.getElementById('toastRoot');
}

// Corner-anchored, auto-dismissing confirmation — e.g. "Loan saved." after
// a successful add/edit. tone: 'good' | 'warning' | 'critical'.
export function showToast(message, tone = 'good', duration = 3200) {
  if (!toastRoot) return;
  const toast = el('div', { class: `toast toast-${tone}` }, message);
  toastRoot.appendChild(toast);
  setTimeout(() => {
    toast.classList.add('toast-leaving');
    setTimeout(() => toast.remove(), 200);
  }, duration);
}

export function openCustomModal({ title, build, wide }) {
  if (!modalRoot) return;
  if (modalDraftSaver) modalDraftSaver();
  modalDraftSaver = null;
  modalRoot.innerHTML = '';

  const bodyContainer = el('div', { class: 'modal-form' });
  build(bodyContainer, closeModal);

  const dialog = el('div', { class: wide ? 'modal-dialog modal-dialog-wide' : 'modal-dialog' }, [
    el('div', { class: 'modal-header' }, [
      el('h3', {}, title),
      el('button', { type: 'button', class: 'modal-close', 'aria-label': 'Close', onClick: closeModal }, '×'),
    ]),
    bodyContainer,
  ]);

  const backdrop = el('div', { class: 'modal-backdrop', onClick: (evt) => { if (evt.target === backdrop) closeModal(); } }, [dialog]);
  modalRoot.appendChild(backdrop);

  const firstInput = bodyContainer.querySelector('input, select, textarea');
  if (firstInput) firstInput.focus();
}

export function openModal({ title, fields, initial = {}, onSubmit, submitLabel = 'Save', paymentAccounts }) {
  if (!modalRoot) return;
  if (modalDraftSaver) modalDraftSaver();
  modalDraftSaver = null;
  modalRoot.innerHTML = '';

  const draftable = fields.filter((field) => field.type !== 'attachments' && field.type !== 'readonly' && field.type !== 'password');
  const key = modalDraftKey(title, initial);
  const savedDraft = readModalDraft(key);
  const values = { ...initial, ...(savedDraft?.values || {}) };
  const form = el('form', { class: 'modal-form' });
  const attachmentPickers = {};
  const visibilityFields = [];

  fields.forEach((f) => {
    const fieldWrap = el('label', { class: 'field' }, [
      el('span', { class: 'field-label' }, f.label + (f.required ? ' *' : '')),
    ]);

    let input;
    if (f.type === 'select') {
      input = el('select', { name: f.name, required: f.required ? 'required' : undefined });
      (f.options || []).forEach((opt) => {
        const optionEl = el('option', { value: opt.value }, opt.label);
        if (String(values[f.name]) === String(opt.value)) optionEl.setAttribute('selected', 'selected');
        input.appendChild(optionEl);
      });
    } else if (f.type === 'textarea') {
      input = el('textarea', { name: f.name, rows: f.rows || 3 });
      input.value = values[f.name] ?? '';
    } else if (f.type === 'attachments') {
      const picker = createAttachmentPicker(initial[f.name] || []);
      attachmentPickers[f.name] = picker;
      fieldWrap.appendChild(picker.element);
      form.appendChild(fieldWrap);
      return;
    } else if (f.type === 'readonly') {
      // Displays the current value as plain text instead of an editable
      // control, while still submitting it unchanged via a hidden input —
      // for a field only some tiers are allowed to set (e.g. Status on a
      // request only an approver can decide).
      fieldWrap.appendChild(el('p', {}, f.displayValue ?? (initial[f.name] || '—')));
      fieldWrap.appendChild(el('input', { type: 'hidden', name: f.name, value: initial[f.name] ?? '' }));
      form.appendChild(fieldWrap);
      return;
    } else {
      input = el('input', {
        type: f.type || 'text',
        name: f.name,
        required: f.required ? 'required' : undefined,
        step: f.step,
        min: f.min,
      });
      input.value = values[f.name] ?? (f.type === 'number' ? 0 : '');
    }
    fieldWrap.appendChild(input);
    form.appendChild(fieldWrap);
    if (f.visibleWhen) visibilityFields.push({field:f,wrap:fieldWrap});
  });
  const refreshFieldVisibility = () => {
    if(!visibilityFields.length) return;
    const current = Object.fromEntries(new FormData(form));
    visibilityFields.forEach(({field,wrap}) => { wrap.hidden = !field.visibleWhen(current); });
  };
  form.addEventListener('change',refreshFieldVisibility);
  refreshFieldVisibility();

  if(paymentAccounts){
    const lookup=el('div');form.append(lookup);
    import('./paymentAccountLookup.js').then(({paymentAccountLookup})=>{
      if(!lookup.isConnected)return;
      const input=paymentAccounts.nameField ? form.elements[paymentAccounts.nameField] : null;
      const panel=paymentAccountLookup({...paymentAccounts,initialName:input?.value||paymentAccounts.initialName||''});
      lookup.replaceChildren(panel);
      input?.addEventListener('input',()=>panel.setQuery(input.value));
    }).catch(()=>{if(lookup.isConnected)lookup.textContent='Account lookup unavailable. Check the payment instruction.';});
  }

  const draftStatus = el('span', { class: 'form-draft-status', role: 'status' }, savedDraft ? 'Draft restored from this device.' : (key ? 'Entries save automatically on this device.' : ''));
  if (fields.some((field) => field.type === 'attachments') && key) draftStatus.textContent += ' Attachments may need to be added again after a refresh.';
  const actions = el('div', { class: 'modal-actions' }, [
    draftStatus,
    el('button', { type: 'button', class: 'btn btn-ghost', onClick: closeModal }, key ? 'Close and keep draft' : 'Cancel'),
    el('button', { type: 'submit', class: 'btn btn-primary' }, submitLabel),
  ]);
  form.appendChild(actions);

  const submitBtn = actions.lastChild;

  form.addEventListener('submit', async (evt) => {
    evt.preventDefault();
    const data = new FormData(form);
    const record = {};
    fields.forEach((f) => {
      if (f.type === 'attachments') {
        record[f.name] = attachmentPickers[f.name].getAttachments();
        return;
      }
      let val = data.get(f.name);
      if (f.type === 'number') val = Number(val);
      record[f.name] = val;
    });
    try {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Saving…';
      await onSubmit(record);
      clearTimeout(draftTimer);
      if (key) { try { localStorage.removeItem(key); } catch { /* storage may be disabled */ } }
      modalDraftSaver = null;
      closeModal();
    } catch (err) {
      window.alert(err.message || 'Something went wrong while saving. Please try again.');
      submitBtn.disabled = false;
      submitBtn.textContent = submitLabel;
    }
  });

  function saveDraft() {
    if (!key || !draftable.length || !form.isConnected) return;
    try {
      const submitted = new FormData(form);
      const draftValues = {};
      draftable.forEach((field) => {
        const value = submitted.get(field.name);
        if (value !== null) draftValues[field.name] = value;
      });
      const raw = JSON.stringify({ savedAt: Date.now(), values: draftValues });
      if (raw.length > 180000) { draftStatus.textContent = 'This form is too large to save here. Copy your entries before refreshing.'; return; }
      localStorage.setItem(key, raw);
      draftStatus.textContent = 'Draft saved on this device.';
    } catch {
      draftStatus.textContent = 'Draft could not be saved here. Copy your entries before refreshing.';
    }
  }
  let draftTimer = null;
  const scheduleDraft = () => {
    if (!key) return;
    draftStatus.textContent = 'Saving draft…';
    clearTimeout(draftTimer);
    draftTimer = setTimeout(saveDraft, 250);
  };
  form.addEventListener('input', scheduleDraft);
  form.addEventListener('change', scheduleDraft);
  modalDraftSaver = () => { clearTimeout(draftTimer); saveDraft(); };

  const dialog = el('div', { class: 'modal-dialog' }, [
    el('div', { class: 'modal-header' }, [
      el('h3', {}, title),
      el('button', { type: 'button', class: 'modal-close', 'aria-label': 'Close', onClick: closeModal }, '×'),
    ]),
    form,
  ]);

  const backdrop = el('div', { class: 'modal-backdrop', onClick: (evt) => { if (evt.target === backdrop) closeModal(); } }, [dialog]);
  modalRoot.appendChild(backdrop);

  const firstInput = form.querySelector('input, select, textarea');
  if (firstInput) firstInput.focus();
}

export function statusPill(status) {
  return el('span', { class: `pill ${statusPillClass(status)}` }, status);
}

// `exportFilename` is optional — every table gets an Export CSV button
// regardless, so this doesn't need to be threaded through the ~60 call
// sites across the app individually; it just gets a nicer filename than
// the generic timestamped default where the caller has one to give.
export function renderTable(container, { columns, rows, emptyText = 'No records yet.', rowClass, exportFilename, tableClass = '', exportColumns = columns, priorityColumns = [], mobileColumns, mobileCards = true, compactColumns, pageSize = 50 }) {
  columns = prioritizeTableColumns(columns, priorityColumns);
  if (compactColumns === undefined && !tableClass.includes('request-register-table')) compactColumns = defaultCompactColumns(columns, priorityColumns.length ? priorityColumns : mobileColumns);
  if (compactColumns) {
    const plan = compactColumnPlan(columns, compactColumns);
    columns = plan.visible;
    if (plan.details.length) {
      const details = { key: 'recordDetails', label: 'Details', sort: false, render: row => {
        const disclosure = el('details', {class:'compact-record-details'}, [
          el('summary', {}, plan.details.some(c=>/^(notes|remarks)$/i.test(c.key) && String(row[c.key] || '').trim()) ? 'View details · Remarks' : 'View details'),
        ]);
        let populated = false;
        const populate = () => {
          if (populated) return;
          disclosure.append(el('dl', {}, plan.details.flatMap(c => [el('dt', {}, c.label || c.key), el('dd', {}, (() => { const value = c.render ? c.render(row) : row[c.key]; return value instanceof Node ? value : String(value ?? '—'); })())])));
          populated = true;
        };
        disclosure.addEventListener('click', event => {
          if (event.target.closest?.('summary') === disclosure.firstElementChild && !disclosure.open) populate();
        });
        disclosure.addEventListener('toggle', () => { if(disclosure.open)populate(); });
        disclosure._populateForPrint = populate;
        return disclosure;
      } };
      const index = columns.findIndex(c => /^(actions|action)$/.test(c.key));
      columns.splice(index < 0 ? columns.length : index, 0, details);
    }
    tableClass += ' compact-record-table';
    mobileColumns = columns.map(c => c.key);
  }
  let pageIndex=0,limit=pageSize;
  const paged=pageSize>0&&rows.length>pageSize,pagers=[];
  const responsive = mobileCards && !tableClass.includes('request-register-table');
  const primary = primaryColumnIndexes(columns, mobileColumns);
  container._tableScrollbarCleanup?.();
  container._tableScrollbarCleanup = null;
  container.innerHTML = '';
  if (!rows.length) {
    container.appendChild(el('p', { class: 'table-empty' }, emptyText));
    return;
  }
  const activeTabs = [...document.querySelectorAll('#view .tab-bar .tab-btn.active')].map(button => button.dataset.tabLabel || button.textContent.trim());
  const scope = location.hash.split('?')[0] + ':' + activeTabs.join('/') + ':' + columns.map(c => c.key || c.label).join('|');
  let sorting = readPreference('sort', scope);
  let displayedRows = rows;
  const valueFor = (column, row) => {
    if (column.sortValue) return column.sortValue(row);
    const raw = row[column.key];
    if (typeof raw === 'number' || (typeof raw === 'string' && (/^\d{4}-\d{2}(?:-\d{2}(?:T.*)?)?$/.test(raw) || (raw.trim() && Number.isFinite(Number(raw)))))) return raw;
    if (!column.render) return raw;
    const rendered = column.render ? column.render(row) : '';
    const value = rendered instanceof Node ? rendered.textContent : rendered;
    return value === '—' ? null : value;
  };
  const exportBtn = el('button', {
    type: 'button',
    class: 'btn btn-ghost btn-sm table-export-btn',
    title: 'Download this table as a CSV file (opens in Excel)',
    onClick: () => downloadCSV(exportFilename || `emagrims-export-${todayISOString()}`, exportColumns, displayedRows),
  }, [ico('download'), 'Export CSV']);
  const toolbar = el('div', { class: 'table-toolbar' });
  const sortSelect = el('select', { class:'table-phone-sort', 'aria-label':'Sort records' });
  sortSelect.append(el('option',{value:''},'Default order'));
  columns.forEach((column,index)=>{
    if(column.sort===false || !column.label || column.key==='actions')return;
    sortSelect.append(el('option',{value:index+':asc'},column.label+' ↑'),el('option',{value:index+':desc'},column.label+' ↓'));
  });
  const viewToggle = el('button', { type:'button', class:'btn btn-ghost btn-sm table-phone-view', 'aria-pressed':'false' }, 'Table view');
  if(responsive)toolbar.append(sortSelect,viewToggle);
  toolbar.append(exportBtn);container.append(toolbar);

  const table = el('table', { class: `data-table ${responsive ? 'table-responsive-list' : ''} ${tableClass}`.trim() });
  const savedView = responsive && readPreference('tableView',scope)==='table';
  const setTableView = enabled => {
    table.classList.toggle('table-phone-comparison',enabled);
    viewToggle.textContent=enabled?'Card view':'Table view';
    viewToggle.setAttribute('aria-pressed',String(enabled));
  };
  setTableView(savedView);
  viewToggle.addEventListener('click',()=>{const enabled=!table.classList.contains('table-phone-comparison');setTableView(enabled);writePreference('tableView',scope,enabled?'table':'cards');requestAnimationFrame(updateFloatingScrollbar);});
  sortSelect.addEventListener('change',()=>{const [index,direction]=sortSelect.value.split(':');sorting=sortSelect.value?{index:Number(index),direction}:null;writePreference('sort',scope,sorting);pageIndex=0;draw();});
  const numericColumn = c => typeof c.numeric === 'boolean' ? c.numeric : (isMetricColumn(c)||(compactColumns&&/^(opening|closing|issued|used|expected|reported|confirmed|difference|distributed|discrepancy|closingExpected|closingReported|newInRange|distributedInRange|usedInRange|tomorrowNeed|nextDayNeed|tankLoss|carryover|otherMovement|recordedClosing)$/.test(c.key)));
  const headers = columns.map((c, index) => {
    const th = el('th', { class: [c.className,numericColumn(c) ? 'table-cell-metric' : ''].filter(Boolean).join(' ') || undefined, scope: 'col' });
    if (c.sort === false || !c.label || c.key === 'actions') { th.textContent = c.label; return th; }
    th.appendChild(el('button', { class: 'table-sort', type: 'button', title: `Sort by ${c.label}`, onClick: () => {
      sorting = { index, direction: sorting?.index === index && sorting.direction === 'asc' ? 'desc' : 'asc' };
      writePreference('sort', scope, sorting); pageIndex=0;draw();
    } }, c.shortLabel || c.label));
    return th;
  });
  const thead = el('thead', {}, [el('tr', {}, headers)]);
  const tbody = el('tbody');
  function draw() {
    const column = sorting && columns[sorting.index];
    displayedRows = column && column.sort !== false && column.label && column.key !== 'actions' ? sortRows(rows, row => valueFor(column,row), sorting.direction) : rows;
    headers.forEach((header,index) => header.setAttribute('aria-sort', sorting?.index === index ? sorting.direction === 'asc' ? 'ascending' : 'descending' : 'none'));
    sortSelect.value=sorting?sorting.index+':'+sorting.direction:'';
    const size=limit||displayedRows.length,totalPages=Math.max(1,Math.ceil(displayedRows.length/size));
    pageIndex=Math.min(pageIndex,totalPages-1);
    const start=paged?pageIndex*size:0,visibleRows=paged?displayedRows.slice(start,start+size):displayedRows;
    for(const pager of pagers){pager.label.textContent='Showing '+(start+1)+'–'+(start+visibleRows.length)+' of '+displayedRows.length;pager.previous.disabled=pageIndex===0;pager.next.disabled=pageIndex>=totalPages-1;pager.select.value=String(limit);}
    tbody.replaceChildren(...visibleRows.map(row => {
      const tr=el('tr',{class:rowClass?rowClass(row):undefined});
      columns.forEach((c,index)=>{
        const classes=[c.wrap?'cell-wrap':'',c.className||'',numericColumn(c)?'table-cell-metric':'',responsive&&!primary.has(index)?'table-cell-secondary':'',/^(actions|action)$/.test(c.key)?'table-cell-actions':'',compactColumns?'record-'+c.key:''].filter(Boolean).join(' ');
        const cell=el('td',{class:classes||undefined,'data-label':c.label||(c.key==='actions'?'Actions':'Details')});
        const renderer=c.displayRender || c.render;
        const content=renderer?renderer(row):row[c.key];
        if(content instanceof Node)cell.append(content);
        else if(typeof content==='string' && content.length>180){
          cell.append(el('details',{class:'table-long-text'},[el('summary',{},content.slice(0,140).trim()+'…'),el('div',{},content)]));
        } else cell.textContent=content??'—';
        tr.append(cell);
      });
      if(responsive&&primary.size<columns.length){
        const toggle=el('button',{type:'button',class:'btn btn-ghost btn-sm','aria-expanded':'false'},'More details');
        toggle.addEventListener('click',()=>{const expanded=!tr.classList.contains('table-record-expanded');tr.classList.toggle('table-record-expanded',expanded);toggle.setAttribute('aria-expanded',String(expanded));toggle.textContent=expanded?'Fewer details':'More details';});
        tr.append(el('td',{class:'table-phone-details',colspan:String(columns.length)},[toggle]));
      }
      return tr;
    }));
  }
  function makePager(){
    const label=el('span',{class:'table-page-range',role:'status','aria-live':'polite'});
    const change=delta=>{pageIndex+=delta;draw();requestAnimationFrame(updateFloatingScrollbar);};
    const previous=el('button',{type:'button',class:'btn btn-ghost btn-sm',onClick:()=>change(-1)},'Previous');
    const next=el('button',{type:'button',class:'btn btn-ghost btn-sm',onClick:()=>change(1)},'Next');
    const select=el('select',{'aria-label':'Rows per page'},[...new Set([pageSize,100,250,0])].map(value=>el('option',{value:String(value)},value?String(value)+' rows':'All rows')));
    select.addEventListener('change',()=>{limit=Number(select.value);pageIndex=0;draw();requestAnimationFrame(updateFloatingScrollbar);});
    pagers.push({label,previous,next,select});return el('div',{class:'table-pagination'},[label,select,previous,next]);
  }
  const bottomPager=paged?makePager():null;
  if(paged){toolbar.prepend(makePager());exportBtn.title='Export all matching records, including other pages';}
  draw();
  table.appendChild(thead);
  table.appendChild(tbody);
  // Keep a second, synchronized horizontal scrollbar above long tables. The
  // browser's native scrollbar remains below the final row, while this one is
  // available as soon as the user reaches the table controls.
  const tableWrap = el('div', { class: 'table-wrap' }, [table]);
  const topScrollInner = el('div', { class: 'table-scrollbar-inner' });
  const topScroll = el('div', {
    class: 'table-scrollbar-top',
    role: 'region',
    'aria-label': 'Scroll table left or right',
    tabindex: '0',
  }, [topScrollInner]);
  let syncingScroll = false;
  const syncScroll = (source, target) => {
    if (syncingScroll) return;
    syncingScroll = true;
    target.scrollLeft = source.scrollLeft;
    syncingScroll = false;
  };
  topScroll.addEventListener('scroll', () => syncScroll(topScroll, tableWrap), { passive: true });
  tableWrap.addEventListener('scroll', () => syncScroll(tableWrap, topScroll), { passive: true });
  const updateFloatingScrollbar = () => {
    if (!tableWrap.isConnected) { container._tableScrollbarCleanup?.(); return; }
    topScrollInner.style.width = `${table.scrollWidth}px`;
    const rect = tableWrap.getBoundingClientRect();
    const overflows = table.scrollWidth > tableWrap.clientWidth + 1;
    const tableIsVisible = rect.bottom > 0 && rect.top < window.innerHeight;
    const normalBottomIsBelowScreen = rect.bottom > window.innerHeight - 24;
    const floating = overflows && tableIsVisible && normalBottomIsBelowScreen;
    topScroll.hidden = !floating;
    topScroll.classList.toggle('table-scrollbar-floating', floating);
    if (floating) {
      const left = Math.max(0, rect.left);
      topScroll.style.left = `${left}px`;
      topScroll.style.width = `${Math.min(rect.width, window.innerWidth - left)}px`;
    } else {
      topScroll.style.removeProperty('left');
      topScroll.style.removeProperty('width');
    }
  };
  let scrollbarFrame = null;
  const scheduleScrollbar = () => {
    if(scrollbarFrame!==null)return;
    scrollbarFrame=requestAnimationFrame(()=>{scrollbarFrame=null;updateFloatingScrollbar();});
  };
  const resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(scheduleScrollbar) : null;
  resizeObserver?.observe(tableWrap);
  resizeObserver?.observe(table);
  const scrollbarEvents = new AbortController();
  let printPage = null;
  if(paged) {
    window.addEventListener('beforeprint', () => {
      if(!table.isConnected || printPage || (!document.body.classList.contains('print-page') && !table.closest('#printArea')))return;
      printPage={pageIndex,limit};pageIndex=0;limit=0;draw();
      table.querySelectorAll('.compact-record-details').forEach(details => { details._populateForPrint(); details.open=true; });
    }, {signal:scrollbarEvents.signal});
    window.addEventListener('afterprint', () => {
      if(!printPage)return;
      ({pageIndex,limit}=printPage);printPage=null;draw();scheduleScrollbar();
    }, {signal:scrollbarEvents.signal});
  }
  window.addEventListener('scroll', scheduleScrollbar, { passive: true, signal: scrollbarEvents.signal });
  window.addEventListener('resize', scheduleScrollbar, { passive: true, signal: scrollbarEvents.signal });
  container._tableScrollbarCleanup = () => {
    scrollbarEvents.abort();
    resizeObserver?.disconnect();
    if(scrollbarFrame!==null)cancelAnimationFrame(scrollbarFrame);
    container._tableScrollbarCleanup = null;
  };
  requestAnimationFrame(updateFloatingScrollbar);
  container.append(topScroll, tableWrap);
  if(bottomPager)container.append(bottomPager,el('p',{class:'table-pagination-note'},'Totals and exports include all matching records.'));
}

export function actionButtons({ onEdit, onDelete, onPrint, onPayment }) {
  return el('div', { class: 'row-actions' }, [
    onPrint ? el('button', { class: 'icon-btn', type: 'button', title: 'Print', onClick: onPrint }, [ico('printer')]) : null,
    onPayment ? el('button', { class: 'icon-btn', type: 'button', title: 'Log Payment', onClick: onPayment }, [ico('banknote')]) : null,
    el('button', { class: 'icon-btn', type: 'button', title: 'Edit', onClick: onEdit }, [ico('edit')]),
    el('button', { class: 'icon-btn icon-btn-danger', type: 'button', title: 'Delete', onClick: onDelete }, [ico('trash')]),
  ]);
}

// `href` makes the card a clickable link to another module (e.g. from a
// dashboard KPI to the screen that owns that data). `trend` is optional:
// { direction: 'up'|'down'|'flat', label, tone }, tone chosen by the caller
// since "up" isn't always good (e.g. Expenses This Month rising is bad).
// `sparkline` is an optional recent-history number array (oldest first) —
// a compact trend glyph, not a full chart. `target` is an optional plain
// string shown under the value (e.g. "Target: 85%").
export function statCard({ label, value, hint, tone, href, trend, icon, sparkline, target }) {
  const sparklineSvg = sparkline ? renderSparkline({ values: sparkline, colorVar: tone ? `var(--${tone})` : undefined }) : null;
  // Fixed zones so every card in a row lines up: heading (icon + label, two
  // lines reserved) / figure / supporting lines / sparkline pinned to the bottom.
  const meta = [
    trend ? el('span', { class: `stat-trend stat-trend-${trend.tone || 'neutral'}` }, `${trend.direction === 'up' ? '▲' : trend.direction === 'down' ? '▼' : '▬'} ${trend.label}`) : null,
    target ? el('span', { class: 'stat-target' }, target) : null,
    hint ? el('span', { class: 'stat-hint' }, hint) : null,
  ].filter(Boolean);
  const content = [
    el('span', { class: 'stat-head' }, [
      icon && ICONS[icon] ? el('span', { class: 'stat-icon', html: ICONS[icon] }) : null,
      el('span', { class: 'stat-label' }, label),
    ]),
    el('span', { class: 'stat-value' }, value),
    meta.length ? el('span', { class: 'stat-meta' }, meta) : null,
    sparklineSvg ? el('span', { class: 'stat-sparkline' }, [sparklineSvg]) : null,
  ];
  const classes = `stat-card${tone ? ' stat-' + tone : ''}${href ? ' stat-card-link' : ''}`;
  return href
    ? el('a', { class: classes, href }, content)
    : el('div', { class: classes }, content);
}

export function sectionHeader(title, subtitle, actionButton) {
  return el('div', { class: 'section-header' }, [
    el('div', {}, [
      el('h2', {}, title),
      subtitle ? el('p', { class: 'section-subtitle' }, subtitle) : null,
    ]),
    actionButton || null,
  ]);
}

export function confirmDelete(label) {
  return window.confirm(`Delete "${label}"? This cannot be undone.`);
}

// A From/To date-range pair for a filter bar — the same two inputs were
// being hand-built, identically, in roughly a dozen views (diesel tracking
// & management, dozer economics, operations gallery & map, income &
// expenditure, profitability, revenue reconciliation, fuel credit
// statements...). Callers drop `fromField`/`toField` into their own
// filter-bar alongside whatever other selects they already have (project,
// station, site...); `fromInput`/`toInput` are the raw <input> elements for
// reading `.value`. `onChange` fires on either input changing AND on every
// preset click, so callers only need to wire refresh logic once.
//
// `presets`, on by default, adds a row of quick-pick buttons: before this,
// every one of these started blank, requiring the user to manually pick
// both dates just to see anything. `todayISOString`/`mondayOf`/`addDays`
// come from dateUtils.js, the same shared date logic used everywhere else,
// so a preset's idea of "today" can never drift from any other page's.
export function dateRangeFields({ from = '', to = '', onChange, presets = true, fromLabel = 'From', toLabel = 'To' } = {}) {
  const fromInput = el('input', { type: 'date', value: from || undefined });
  const toInput = el('input', { type: 'date', value: to || undefined });
  if (onChange) {
    fromInput.addEventListener('change', onChange);
    toInput.addEventListener('change', onChange);
  }
  const fromField = el('label', { class: 'filter-field' }, [el('span', {}, fromLabel), fromInput]);
  const toField = el('label', { class: 'filter-field' }, [el('span', {}, toLabel), toInput]);

  const elements = [fromField, toField];
  let presetBar = null;
  if (presets) {
    const setRange = (f, t) => {
      fromInput.value = f;
      toInput.value = t;
      if (onChange) onChange();
    };
    const today = todayISOString();
    presetBar = el('div', { class: 'filter-presets' }, [
      el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onClick: () => setRange(mondayOf(today), today) }, 'This Week'),
      el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onClick: () => setRange(`${today.slice(0, 7)}-01`, today) }, 'This Month'),
      el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onClick: () => setRange(addDays(today, -29), today) }, 'Last 30 Days'),
      el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onClick: () => setRange('', '') }, 'All Time'),
    ]);
    elements.push(presetBar);
  }

  return { fromInput, toInput, fromField, toField, presetBar, elements };
}
