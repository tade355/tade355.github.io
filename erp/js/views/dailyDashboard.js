import { EXPECTED_OUTPUT_NOTE } from '../rules.js';
import { RENTED_RENTAL_COST_BASIS_TEXT, OWNED_RENTAL_COST_BASIS_TEXT } from '../dashboardBasis.js';
import { renderOperatorDashboard } from './operatorDashboard.js';
import { isOperatorAccount } from '../operatorPortalData.js';
// Daily Operations Dashboard — the ERP version of the daily HTML dashboards:
// 1 Operations, 2 Diesel, 3 Fleet, 4 Requests & Expenses, 5 Profitability,
// 6 Staff Performance, with the Actions/Flags list on top. Everything is
// derived live from ERP records (see dailyDashboardData.js).
import { el, formatCurrency, formatDate } from '../utils.js';
import { getCurrentTier, getCurrentUser, filterByProject } from '../session.js';
import { store } from '../store.js';
import { statCard, statusPill } from '../ui.js';
import { renderBarChart, CATEGORICAL_COLORS } from '../charts.js';
import { todayISOString, addDays, rexFortnightStart } from '../dateUtils.js';
import { projectNames } from './profitability.js';
import { selectableProjects } from '../selectionOptions.js';
import { DASHBOARD_BASIS_FROM, SUNDAY_BONUS_BASIS_TEXT } from '../dashboardBasis.js';
import { buildDashboardHtml, dashboardFileName } from '../dashboardHtml.js';
import { ICONS } from '../icons.js';
import { askCard, reportBuilderCard } from './ddTools.js';
import { dailyDashboardForCurrentUser } from '../reportContext.js';
import {
  minutesToClock, EXPECTED_HA_PER_8HRS, IDEAL_START, DIESEL_FILL_LITRES,
} from '../dailyDashboardData.js';

const money = (n) => `${n < 0 ? '−' : ''}₦${Math.round(Math.abs(n)).toLocaleString()}`;
const num = (n, d = 1) => (n === null || n === undefined ? '—' : Number(n).toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d }));
const lit = (n) => (n === null || n === undefined ? '—' : num(n, Number.isInteger(n) ? 0 : 1));
const pctText = (n) => (n === null || n === undefined ? '—' : `${n.toFixed(1)}%`);
const tone = (n) => (n >= 0 ? 'text-good' : 'text-critical');

// A small table builder with click-to-sort headers (numeric columns sort by
// `sortValue`, text columns alphabetically) and an optional row highlight.
function sortableTable(columns, rows, { rowClass, footer, compact = !footer, variant = '', tableClass = '', widths = null } = {}) {
  const table = el('table', { class: 'data-table dd-table compact-record-table' + (compact ? ' table-responsive-list' : '') + (variant ? ' dd-register-table dd-register-'+variant : '') + (tableClass ? ' ' + tableClass : '') });
  // Fixed column widths (percent) keep two tables on one page on the same vertical lines.
  if (widths) table.appendChild(el('colgroup', {}, widths.map((w) => el('col', { style: `width:${w}%` }))));
  const tbody = el('tbody');
  let sortKey = null;
  let asc = true;
  const headCells = columns.map((c, idx) => {
    const th = el('th', { class: [c.sort===false?'':'dd-sortable',c.num?'dd-num table-cell-metric':''].filter(Boolean).join(' '),scope:'col','aria-sort':'none' }, variant ? [] : c.label);
    const target=variant?el('button',{type:'button',class:'dd-register-sort'},c.label):th;
    if(variant)th.append(target);
    if (c.sort !== false) {
      target.addEventListener('click', () => {
        asc = sortKey === idx ? !asc : true;
        sortKey = idx;
        headCells.forEach((h, i) => { h.dataset.sort = i === idx ? (asc ? 'asc' : 'desc') : '';h.setAttribute('aria-sort',i===idx?(asc?'ascending':'descending'):'none'); });
        draw();
      });
    }
    return th;
  });
  table.appendChild(el('thead', {}, [el('tr', {}, headCells)]));
  table.appendChild(tbody);
  function draw() {
    tbody.innerHTML = '';
    let list = rows.slice();
    if (sortKey !== null) {
      const c = columns[sortKey];
      const val = (r) => (c.sortValue ? c.sortValue(r) : (c.text ? c.text(r) : ''));
      list.sort((a, b) => {
        const va = val(a); const vb = val(b);
        const na = typeof va === 'number'; const nb = typeof vb === 'number';
        let cmp;
        if (na || nb) cmp = (na ? va : -Infinity) - (nb ? vb : -Infinity);
        else cmp = String(va).localeCompare(String(vb));
        return asc ? cmp : -cmp;
      });
    }
    list.forEach((r) => {
      tbody.appendChild(el('tr', { class: rowClass ? rowClass(r) : undefined }, columns.map((c) => {
        const td = el('td', { class: c.num ? 'dd-num table-cell-metric' : undefined, 'data-label': c.label });
        const content = c.render(r);
        if (content instanceof Node) td.appendChild(content); else td.textContent = content ?? '—';
        return td;
      })));
    });
    if (footer) tbody.appendChild(footer());
  }
  draw();
  const wrap=el('div', { class: 'table-wrap'+(variant?' dd-register-wrap':'') }, [table]);
  if(!variant)return wrap;
  const sort=el('select',{'aria-label':variant==='balance'?'Sort diesel balances':'Sort diesel efficiency'},[el('option',{value:''},'Default order'),...columns.flatMap((c,i)=>c.sort===false?[]:[el('option',{value:i+':asc'},c.label+' ↑'),el('option',{value:i+':desc'},c.label+' ↓')])]);
  sort.addEventListener('change',()=>{if(sort.value){const [key,direction]=sort.value.split(':');sortKey=Number(key);asc=direction==='asc';}else{sortKey=null;asc=true;}headCells.forEach((h,i)=>h.setAttribute('aria-sort',sortKey===i?(asc?'ascending':'descending'):'none'));draw();});
  const toggle=el('button',{type:'button',class:'btn btn-ghost btn-sm','aria-pressed':'false'},'Table view');
  toggle.addEventListener('click',()=>{const comparison=table.classList.toggle('table-phone-comparison');toggle.textContent=comparison?'Card view':'Table view';toggle.setAttribute('aria-pressed',String(comparison));});
  return el('div',{class:'dd-register'},[el('div',{class:'dd-register-phone-controls'},[sort,toggle]),wrap]);
}

function section(id, number, title, children) {
  return el('section', { id: `dd-${id}`, class: 'dd-section' }, [
    el('h3', { class: 'subsection-title' }, `${number}. ${title}`),
    ...children,
  ]);
}

function flagsBanner(flags) {
  const items = flags.slice(0, 12).map((f) => el('li', { class: `dd-flag dd-flag-${f.tone}` }, [
    f.text, f.action ? el('span', {}, [' ', el('strong', {}, 'Action:'), ` ${f.action}`]) : null,
  ]));
  const critical = flags.filter((f) => f.tone === 'critical').length;
  const summary = el('summary', {}, [
    el('h4', {}, `Actions/Flags (${flags.length})`),
    critical ? el('span', { class: 'dd-banner-critical' }, `${critical} critical`) : null,
    el('span', { class: 'dd-banner-hint' }, ''),
  ]);
  const banner = el('details', { class: 'dd-banner' }, [
    summary,
    items.length ? el('ul', {}, items) : el('p', { class: 'section-subtitle' }, 'Nothing to flag for this day.'),
  ]);
  // Folded by default; the choice is remembered on this device.
  try { banner.open = localStorage.getItem('ddFlagsOpen') === '1'; } catch (_) { /* private window: stay folded */ }
  banner.addEventListener('toggle', () => { try { localStorage.setItem('ddFlagsOpen', banner.open ? '1' : '0'); } catch (_) { /* ignore */ } });
  return banner;
}

// Prints the dashboard page itself: body.print-page keeps the page content and
// drops the app chrome (see the @media print rules), and is removed again once
// the print dialog closes.
// Saves the dashboard as the same single-file HTML report that is shared daily:
// the current Fueling Request selection and on-ground figure are included.
function downloadHtml(d, link, event) {
  if (!d) { event.preventDefault(); return; }
  const html = buildDashboardHtml(d, { fueling: d.diesel.fuelingState });
  // Let the browser handle the user's direct link click. Synthetic clicks on
  // detached links can be ignored by embedded browsers and download blockers.
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.download = dashboardFileName(d.date);
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
}

function printPage() {
  document.body.classList.add('print-page');
  // A folded Actions/Flags list would print as a single line: open it for the print.
  const folded = [...document.querySelectorAll('details.dd-banner:not([open])')];
  folded.forEach((node) => { node.open = true; });
  const done = () => { document.body.classList.remove('print-page'); folded.forEach((node) => { node.open = false; }); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  window.print();
}

function onGroundNote(x, fmtDate) {
  if (!x.onGroundDate) return `Provisional: ${Math.round(x.onGroundIn)} L received − ${Math.round(x.onGroundOut)} L distributed. Physical count needed.`;
  const base = `Stock count of ${fmtDate(x.onGroundDate)}`;
  if (!x.onGroundIn && !x.onGroundOut) return base;
  return `${base} (${Math.round(x.onGroundBase)} L) + ${Math.round(x.onGroundIn)} L collected − ${Math.round(x.onGroundOut)} L distributed since`;
}

export function renderDailyDashboard(container) {
  if (isOperatorAccount(getCurrentUser())) return renderOperatorDashboard(container);
  container.innerHTML = '';
  const realToday = todayISOString();
  const projects = selectableProjects(store.get('projects')).map((p) => p.name);
  const canSeeAllProjects = ['Admin', 'Accounts'].includes(getCurrentTier());
  const defaultProject = canSeeAllProjects ? 'all' : (projects.find((p) => /kangidi/i.test(p)) || projects[0] || '');

  const projectSelect = el('select', {}, [
    ...(canSeeAllProjects ? [el('option', { value: 'all' }, 'All Projects')] : []),
    ...projects.map((p) => el('option', { value: p }, p)),
  ]);
  projectSelect.value = defaultProject;
  const dateInput = el('input', { type: 'date', max: realToday, value: realToday });
  const defaultSince = rexFortnightStart(defaultProject, realToday) || DASHBOARD_BASIS_FROM;
  const sinceInput = el('input', {
    type: 'date',
    value: defaultSince,
    max: realToday,
    title: 'Select the first date to include in cumulative calculations',
    'aria-label': 'Cumulative since date',
  });
  const prevBtn = el('button', { type: 'button', class: 'btn btn-ghost', title: 'Previous day' }, [el('span', { html: ICONS.chevronLeft }), 'Prev day']);
  const nextBtn = el('button', { type: 'button', class: 'btn btn-ghost', title: 'Next day' }, ['Next day', el('span', { html: ICONS.chevronRight })]);
  const todayBtn = el('button', { type: 'button', class: 'btn btn-ghost' }, 'Today');
  // Open the native calendar when the field itself is clicked. Browsers that
  // do not expose showPicker still open it through their normal date control.
  sinceInput.addEventListener('click', () => {
    try { sinceInput.showPicker?.(); } catch (_) { /* native control remains usable */ }
  });
  const printBtn = el('button', { type: 'button', class: 'btn btn-ghost', onClick: printPage }, [el('span', { html: ICONS.printer }), 'Print']);
  let current = null;
  const downloadBtn = el('a', { href: '#', download: 'daily-dashboard.html', class: 'btn btn-primary', title: 'Download this dashboard as a single HTML file (same format as the daily dashboard report)', onClick: (event) => downloadHtml(current, downloadBtn, event) }, [el('span', { html: ICONS.download }), 'Download HTML']);

  container.appendChild(el('div', { class: 'section-header' }, [el('div', {}, [
    el('h2', {}, 'Daily Operations Dashboard'),
    el('p', { class: 'section-subtitle' }, "Daily site operations, diesel, fleet, requests and staff performance."),
  ])]));
  container.appendChild(el('div', { class: 'filter-bar' }, [
    el('label', { class: 'filter-field' }, [el('span', {}, 'Project'), projectSelect]),
    el('label', { class: 'filter-field' }, [el('span', {}, 'Viewing'), dateInput]),
    el('div', { class: 'seg', role: 'group', 'aria-label': 'Change day' }, [prevBtn, todayBtn, nextBtn]),
    el('label', { class: 'filter-field' }, [el('span', {}, 'Cumulative since'), sinceInput]),
    el('div', { class: 'filter-actions' }, ['Admin','Accounts'].includes(getCurrentTier()) ? [printBtn, downloadBtn] : []),
  ]));
  // Ask the ERP is open to everyone who can see this page; the profitability
  // report builder/download is shown to Olumide only.
  if (['Admin','Accounts'].includes(getCurrentTier())) {
    container.appendChild(askCard(() => projectSelect.value));
    const reportPanel = reportBuilderCard(() => projectSelect.value);
    if (reportPanel) container.appendChild(reportPanel);
  }
  const body = el('div', { class: 'dd-body' });
  container.appendChild(body);

  function go(d) { dateInput.value = d; refresh(); }
  prevBtn.addEventListener('click', () => go(addDays(dateInput.value || realToday, -1)));
  nextBtn.addEventListener('click', () => go(addDays(dateInput.value || realToday, 1)));
  todayBtn.addEventListener('click', () => go(realToday));
  [projectSelect, dateInput, sinceInput].forEach((i) => i.addEventListener('change', refresh));

  function refresh() {
    body.innerHTML = '';
    const project = projectSelect.value;
    const date = dateInput.value || realToday;
    // The REX Wednesday-to-Tuesday fortnight remains the initial default, but
    // users can choose any earlier date and recalculate the whole dashboard.
    sinceInput.max = date;
    if (!sinceInput.value) sinceInput.value = rexFortnightStart(project, date) || DASHBOARD_BASIS_FROM;
    if (sinceInput.value > date) sinceInput.value = date;
    const since = sinceInput.value;
    const d = dailyDashboardForCurrentUser(project, date, since);

    current = d;
    if (!['Admin', 'Accounts'].includes(getCurrentTier())) {
      body.appendChild(el('p', { class: 'backup-warning' }, getCurrentTier() === 'Supervisor'
        ? 'Project view: operations, machine status and staff records for your assigned project.'
        : 'Personal view: only your reported hours, assigned dozer records and operational information are shown. Financial and stock information is hidden.'));
      body.appendChild(operationsSection(d));
      body.appendChild(staffSection(d));
      return;
    }
    const projectLabel = project === 'all' ? 'All Projects' : project;
    body.appendChild(el('p', { class: 'section-subtitle' }, `${projectLabel} — ${formatDate(date)}. ${EXPECTED_OUTPUT_NOTE} Ideal start ${IDEAL_START} AM; cumulative figures since ${formatDate(since)}.`));
    body.appendChild(flagsBanner(d.flags));
    const reportRemarks = filterByProject(store.get('operations'), 'siteName')
      .filter(row => row.date === date && (project === 'all' || row.siteName === project) && String(row.notes || '').trim());
    if (reportRemarks.length) {
      const remarks = el('section', { 'aria-label': 'Manager report remarks' }, [
        el('h3', {}, `Manager report remarks (${reportRemarks.length})`),
      ]);
      reportRemarks.forEach(row => {
        const text = el('p', {}, row.notes);
        text.style.cssText = 'white-space:pre-wrap;overflow-wrap:anywhere;margin:6px 0 12px;';
        remarks.append(el('strong', {}, `${row.equipment} — ${row.siteName} — ${row.id}`), text);
      });
      remarks.style.cssText = 'border-left:4px solid #d69e20;padding:12px 16px;margin:12px 0;background:#fff9eb;';
      body.appendChild(remarks);
    }
    body.appendChild(el('div', { class: 'dd-jump' }, ['operations:1. Operations', 'diesel:2. Diesel', 'fleet:3. Fleet', 'requests:4. Requests & Expenses', 'profit:5. Profitability', 'staff:6. Staff Performance']
      .map((t) => { const [id, label] = t.split(':'); return el('a', { href: `#/dailyDashboard`, onClick: (e) => { e.preventDefault(); document.getElementById(`dd-${id}`)?.scrollIntoView({ behavior: 'smooth' }); } }, label); })));

    body.appendChild(operationsSection(d));
    body.appendChild(dieselSection(d));
    body.appendChild(fleetSection(d));
    body.appendChild(requestsSection(d, refresh));
    body.appendChild(profitSection(d));
    body.appendChild(staffSection(d));
    body.appendChild(el('p', { class: 'dd-footer' }, 'Prepared by ERP Software'));
  }
  refresh();
}

// ---------------------------------------------------------------- 1 Operations
function operationsSection(d) {
  const o = d.operations;
  const tiles = el('div', { class: 'stats-grid' }, [
    statCard({ label: 'Dozers reporting', value: `${o.reporting} of ${o.fleetCount}`, tone: o.reporting < o.fleetCount / 2 ? 'warning' : undefined }),
    statCard({ label: 'Ha cleared today', value: `${num(o.todayHa)} ha` }),
    statCard({ label: 'Hours worked today', value: `${num(o.todayHours)} hrs` }),
    statCard({ label: 'Site cumulative', value: `${num(o.cumulativeHa)} ha`, tone: 'good', hint: `since ${formatDate(d.since)}` }),
  ]);
  const table = sortableTable([
    { label: 'Dozer', render: (r) => el('span', {}, [el('strong', {}, r.equipment), r.assignmentNote ? el('small', { class:'dd-muted', style:'display:block;max-width:280px;white-space:normal' }, r.assignmentNote) : null, r.operator ? el('span', { class: 'dd-muted' }, ` · ${r.operator}`) : null]), text: (r) => r.equipment },
    { label: 'Supervisor', render: (r) => r.supervisor || '—', text: (r) => r.supervisor || '' },
    { label: 'Block', render: (r) => r.block || '—', text: (r) => r.block || '' },
    { label: 'Hrs Worked', num: true, render: (r) => (r.reported ? num(r.hours) : '0'), sortValue: (r) => r.hours },
    { label: 'Ha Cleared', num: true, render: (r) => (r.reported ? num(r.ha) : '0'), sortValue: (r) => r.ha },
    { label: 'Expected Ha', num: true, render: (r) => (r.reported ? num(r.expected, 2) : '—'), sortValue: (r) => r.expected },
    { label: '% of Expected', num: true, render: (r) => pctText(r.pctExpected), sortValue: (r) => r.pctExpected ?? -1 },
    { label: 'Cumulative Ha', num: true, render: (r) => num(r.cumulativeHa), sortValue: (r) => r.cumulativeHa },
  ], o.rows, { compact: true, rowClass: (r) => (!r.reported ? 'dd-missing' : (r.pctExpected !== null && r.pctExpected < 71.9 ? 'row-warning' : undefined)) });
  return section('operations', 1, 'Operation Reports — Hours Worked & Hectares Cleared', [
    el('p', { class: 'section-subtitle' }, `${d.expectedOutputNote || EXPECTED_OUTPUT_NOTE} Cumulative Ha = each dozer's total since ${formatDate(d.since)}, including transferred, demobilised and archived machines. The reporting count uses the roster for the viewed day.`),
    tiles, table,
  ]);
}

// -------------------------------------------------------------------- 2 Diesel
function dieselSection(d) {
  const x = d.diesel;
  const supplyCard=el('div',{class:'stat-card supplied-today-card'},[
    el('span',{class:'stat-head'},el('span',{class:'stat-label'},'Supplied today')),
    el('dl',{class:'supplied-today-totals'},[['AGO',x.collectedAgo],['PMS',x.collectedPms]].map(([fuel,quantity])=>el('div',{},[el('dt',{},fuel),el('dd',{},lit(quantity)+' L')]))),
    el('div',{class:'supplied-station-lines'},(x.stationSupplies||[]).length?(x.stationSupplies||[]).map(row=>el('div',{class:'supplied-station-line'},[el('span',{},row.station),el('strong',{},[row.ago?'AGO '+lit(row.ago)+' L':'',row.pms?'PMS '+lit(row.pms)+' L':''].filter(Boolean).join(' · ')||'0 L')])):el('span',{class:'supplied-empty'},'No station collections recorded today'))
  ]);
  const tiles = el('div', { class: 'stats-grid' }, [
    supplyCard,
    x.soldAgo ? statCard({ label: 'Sold to CEO', value: `${num(x.soldAgo, 0)} L`, hint: 'Not site diesel; left out of the supply' }) : null,
    statCard({ label: 'Distributed to dozers', value: `${num(x.distributedToday, 0)} L` }),
    statCard({ label: 'Other site uses', value: `${num(x.otherUseToday, 0)} L`, hint: 'Repair, vehicles, generators, debris or other approved uses' }),
    statCard({ label: 'Used today', value: `${num(x.usedToday, 0)} L`, hint: `@ ${money(x.dieselRate)}/L = ${money(x.usedCost)}` }),
    statCard({ label: 'On ground, undistributed', value: x.onGround === null ? '—' : `${num(x.onGround, 0)} L`, tone: x.onGround < 0 ? 'critical' : undefined, hint: onGroundNote(x, formatDate) }),
  ]);

  const chartBox = el('div', { class: 'chart-card' });
  renderBarChart(chartBox, {
    title: `Distribution per dozer, ${formatDate(d.date)}`,
    bars: x.distributionChart.length ? x.distributionChart.map((b, i) => ({ label: b.label, value: b.value, colorVar: CATEGORICAL_COLORS[0] })) : [],
    formatValue: (v) => `${v.toLocaleString()} L`,
  });
  if (!x.distributionChart.length) chartBox.appendChild(el('p', { class: 'section-subtitle' }, 'No diesel distributed today.'));

  const fuelBox = fuelingRequestCard(d);
  const table = sortableTable([
    { label: 'Dozer', render: (r) => el('strong', {}, r.equipment), text: (r) => r.equipment },
    { label: 'Opening (L)', num: true, render: (r) => lit(r.opening), sortValue: (r) => r.opening },
    { label: 'Distributed (L)', num: true, render: (r) => lit(r.distributed), sortValue: (r) => r.distributed },
    { label: 'Used (L)', num: true, render: (r) => lit(r.used), sortValue: (r) => r.used },
    { label: 'Closing (L)', num: true, render: (r) => lit(r.reportedClosing ?? r.closing), sortValue: (r) => r.reportedClosing ?? r.closing },
    { label: 'Efficiency (L/ha)', num: true, render: (r) => num(r.efficiency), sortValue: (r) => r.efficiency ?? -1 },
    { label: 'Status', render: (r) => statusPill(r.status === 'Closing restated' ? `Closing restated (reported ${num(r.reportedClosing, 0)}L)` : r.status), text: (r) => r.status },
  ], x.rows, { compact: true, variant:'balance', rowClass: (r) => (r.status === 'Closing restated' ? 'row-warning' : undefined) });

  return section('diesel', 2, 'Diesel Management', [
    tiles,
    el('div', { class: 'dd-grid-2' }, [chartBox, fuelBox]),
    el('div',{class:'dd-register-heading'},[el('h4',{},'Daily diesel balance'),el('span',{},formatDate(d.date)+' · Litres')]),
    table,
    el('details',{class:'dd-register-help'},[el('summary',{},'How the balance is calculated'),el('p',{},`Sorted by activity: worked today (highest hours first), active with no recorded work, idle, under maintenance, then unreported. Distributed shows tank issues less any litres drilled from that dozer (negative when only drilling occurred). Opening = previous closing + tank issues and transfers; used = standard litres from daily reports. Chain starts ${formatDate(d.diesel.chainSince)}.`)]),
    el('div',{class:'dd-register-heading'},[el('h4',{},'Diesel against work'),el('span',{},formatDate(d.since)+' – '+formatDate(d.date))]),
    el('p',{class:'dd-register-note'},`Benchmarks follow each dozer’s phase-specific output target. Amber rows exceed 125% of their benchmark; comparisons require at least 1 ha.`),
    sortableTable([
      { label: 'Dozer', render: (r) => el('strong', {}, r.equipment), text: (r) => r.equipment },
      { label: 'Hours', num: true, render: (r) => num(r.hours), sortValue: (r) => r.hours },
      { label: 'Hectares', num: true, render: (r) => num(r.ha, 2), sortValue: (r) => r.ha },
      { label: 'Diesel used (L)', num: true, render: (r) => lit(r.litres), sortValue: (r) => r.litres },
      { label: 'L per hour', num: true, render: (r) => num(r.litresPerHour), sortValue: (r) => r.litresPerHour ?? -1 },
      { label: 'L per hectare', num: true, render: (r) => num(r.litresPerHa, 0), sortValue: (r) => r.litresPerHa ?? -1 },
      { label: 'Norm L/ha', num: true, render: r => num(r.normLitresPerHa,0), sortValue: r => r.normLitresPerHa },
      { label: '% of norm', num: true, render: (r) => el('span',{class:'dd-norm-value'+(r.high?' is-high':'')},pctText(r.vsNorm)), sortValue: (r) => r.vsNorm ?? -1 },
    ], x.efficiency, { compact: true, variant:'efficiency', rowClass: (r) => (r.high ? 'row-warning' : undefined) }),
    el('h4', { class: 'subsection-title' }, 'Diesel Balance at Stations'),
    el('p', { class: 'section-subtitle' }, `Owed to stations (fuel credit) — ${money(x.stationBalance)}`),
  ]);
}

function fuelingRequestCard(d) {
  const x = d.diesel;
  const chosen = new Set(x.fuelingRequest.map((r) => r.equipment));
  // A closing reported by the site is the physical tank level, so it wins over the calculated one.
  const closingOf = (name) => x.fuelingChoices.find((row) => row.equipment === name)?.closing ?? 0;
  const names = x.fuelingChoices.map((row) => row.equipment);
  const onGroundInput = el('input', { type: 'number', min: '0', step: '1', value: x.onGround ?? 0, class: 'dd-small-input' });
  const list = el('div', { class: 'dd-kv' });
  const totals = el('div', { class: 'dd-kv' });

  function redraw() {
    list.innerHTML = '';
    let total = 0;
    names.forEach((name) => {
      const closing = closingOf(name);
      const need = Math.max(0, DIESEL_FILL_LITRES - closing);
      const box = el('input', { type: 'checkbox' });
      box.checked = chosen.has(name);
      box.addEventListener('change', () => { if (box.checked) chosen.add(name); else chosen.delete(name); redraw(); });
      if (chosen.has(name)) total += need;
      list.appendChild(el('label', { class: 'dd-kv-row' }, [el('span', {}, [box, ` ${name}${x.fuelingRoster?.find(r=>r.equipment===name)?.status?' · '+x.fuelingRoster.find(r=>r.equipment===name).status:''}`]), el('span', {}, `closing ${lit(closing)}L → needs ${lit(need)}L`)]));
    });
    const onGround = Number(onGroundInput.value) || 0;
    const actual = Math.max(0, total - onGround);
    d.diesel.fuelingState = { rows: names.filter((n) => chosen.has(n)).map((n) => ({ equipment: n, closing: closingOf(n), need: Math.max(0, DIESEL_FILL_LITRES - closingOf(n)) })), onGround };
    totals.innerHTML = '';
    [['Total to balance', `${lit(total)} L`], ['Less on ground', `${lit(onGround)} L`], ['Actually needed', `${lit(actual)} L (${money(actual * x.dieselRate)})`]]
      .forEach(([k, v], i) => totals.appendChild(el('div', { class: 'dd-kv-row' }, [el('span', {}, k), el('strong', {}, v)])));
  }
  onGroundInput.addEventListener('input', redraw);
  redraw();
  return el('div', { class: 'chart-card' }, [
    el('h4', { class: 'chart-title' }, `Fueling Request — ${formatDate(x.fuelingPlanDate||addDays(d.date, 1))}`),
    el('p', { class: 'section-subtitle' }, `Need = ${DIESEL_FILL_LITRES}L − closing diesel as at ${formatDate(d.date)}. All assigned project dozers are available for manual selection, including idle and under-maintenance machines. Suggested selections use status for ${formatDate(x.fuelingPlanDate||addDays(d.date,1))}; dated machine-status reports take priority, then submitted fuel plans, then the latest known status. Tick or untick any dozer to choose your plan.`),
    x.fuelingRoster?.length?el('details',{},[el('summary',{},'Planning roster sources'),...x.fuelingRoster.map(r=>el('p',{},r.equipment+' · '+r.basis))]):null,
    ...(x.fuelingWarnings||[]).map(text=>el('p',{class:'text-warning'},text)),
    list,
    el('label', { class: 'dd-kv-row' }, [el('span', {}, 'On ground (L)'), onGroundInput]),
    totals,
  ]);
}

// --------------------------------------------------------------------- 3 Fleet
function fleetSection(d) {
  const table = sortableTable([
    { label: 'Dozer', render: (r) => el('strong', {}, r.equipment), text: (r) => r.equipment },
    { label: 'Ownership', render: (r) => el('span', {}, [r.ownership, el('span', { class: 'dd-muted' }, ` · ${r.ownerName ? `${r.ownerName}, ` : ''}${money(r.hourlyRate)}/hr`)]), text: (r) => r.ownership },
    { label: 'Status', render: (r) => statusPill(r.status), text: (r) => r.status },
    { label: 'Hrs Worked', num: true, render: (r) => (r.hours ? num(r.hours) : '—'), sortValue: (r) => r.hours },
    { label: 'Optimization', num: true, render: (r) => pctText(r.optimization), sortValue: (r) => r.optimization ?? -1 },
    { label: 'Remarks', sort: false, render: (r) => r.remarks },
  ], d.fleet, { rowClass: (r) => (r.fleetStatus === 'Down' ? 'row-critical' : r.fleetStatus === 'Under Maintenance' ? 'row-warning' : undefined) });
  const vendors = sortableTable([
    { label: 'Vendor', render: (r) => r.vendor, text: (r) => r.vendor },
    { label: 'Dozer(s)', render: (r) => r.dozers.join(', '), text: (r) => r.dozers.join(', ') },
    { label: `Accrued since ${formatDate(d.since)} (₦)`, num: true, render: (r) => num(r.accrued, 0), sortValue: (r) => r.accrued },
  ], d.vendorAccrual);
  return section('fleet', 3, 'Fleet Management — Status, Productivity & Remarks', [
    table,
    el('h4', { class: 'subsection-title' }, 'Vendor Accrual — 2nd & 3rd Party Dozers'),
    vendors,
  ]);
}

// -------------------------------------------------------- 4 Requests & Expenses
function requestsSection(d, onRefresh) {
  const r = d.requests;
  const tiles = el('div', { class: 'stats-grid' }, [
    statCard({ label: 'Requested today', value: money(r.requestedToday), hint: `${money(r.requestedCumulative)} since ${formatDate(r.since > d.since ? r.since : d.since)}` }),
    statCard({ label: 'Paid today', value: money(r.paidToday), tone: r.paidToday ? 'good' : undefined, hint: `${money(r.paidCumulative)} cumulative` }),
    statCard({ label: 'Pending', value: money(r.pending), tone: 'warning' }),
    statCard({ label: 'Approved, payment unconfirmed', value: money(r.approved), tone: 'warning' }),
  ]);
  const columns = [
    { label: 'Submission Date', render: (x) => formatDate(x.submittedDate), text: (x) => x.submittedDate },
    { label: 'Description', render: (x) => el('span', {}, [x.description, x.isNew ? el('span', { class: 'dd-muted' }, ' · new today') : null]), text: (x) => x.description },
    { label: 'Category', render: (x) => x.category, text: (x) => x.category },
    { label: 'Amount (₦)', num: true, render: (x) => num(x.amount, 0), sortValue: (x) => x.amount },
    { label: 'Status', render: (x) => statusPill(x.status), text: (x) => x.status },
  ];
  if (getCurrentTier() === 'Admin') columns.push({
    label: 'Action', sort: false, render: (x) => {
      if (!['Pending', 'Approved'].includes(x.status)) return '—';
      const button = el('button', { class: 'btn btn-ghost btn-sm', type: 'button', onClick: async () => {
        if (getCurrentTier() !== 'Admin' || !window.confirm(`Reject/cancel request ${x.id}?`)) return;
        button.disabled = true;
        try {
          const current = store.get('fundRequests').find((row) => row.id === x.id);
          if (!current || !['Pending', 'Approved'].includes(current.status)) throw new Error('This request is no longer available to cancel. Refresh the dashboard.');
          await store.update('fundRequests', x.id, { status: 'Rejected' });
          onRefresh();
        } catch (err) {
          window.alert(err.message || 'Could not cancel the request.');
          button.disabled = false;
        }
      } }, 'Reject / Cancel');
      return button;
    },
  });
  const table = sortableTable(columns, r.rows);
  const chartBox = el('div', { class: 'chart-card' });
  if (r.paidByCategory.length) {
    renderBarChart(chartBox, { title: `Paid today, by category (${money(r.paidToday)})`, bars: r.paidByCategory.map((b) => ({ label: b.label, value: b.value, colorVar: CATEGORICAL_COLORS[1] })), formatValue: money });
  } else {
    chartBox.appendChild(el('h4', { class: 'chart-title' }, 'Paid today, by category'));
    chartBox.appendChild(el('p', { class: 'section-subtitle' }, 'No payments made today.'));
  }
  return section('requests', 4, 'Requests & Expenses', [
    el('p', { class: 'section-subtitle' }, `Requests recorded on ${formatDate(d.date)} only. Cumulative amounts remain in the summary cards.`),
    tiles, el('div', { class: 'table-wrap dd-requests-table' }, table), chartBox,
  ]);
}

// ------------------------------------------------------------- 5 Profitability
function profitSection(d) {
  const t = d.profit.today; const c = d.profit.cumulative;
  const tiles = el('div', { class: 'stats-grid' }, [
    statCard({ label: 'Revenue, cumulative', value: money(c.provisionalRevenue), hint: `${money(t.provisionalRevenue)} today` }),
    statCard({ label: 'Total Cost, cumulative', value: money(c.totalCost), hint: `${money(t.totalCost)} today` }),
    statCard({ label: 'Operations Profit, cumulative', value: money(c.opsProfit), tone: c.opsProfit >= 0 ? 'good' : 'critical', hint: `${money(t.opsProfit)} today` }),
  ]);
  const lines = [
    ['Revenue', 'provisionalRevenue', 'Ha × contract rate'],
    ['Diesel Cost', 'dieselCost', 'Litres used × diesel price'],
    ['Vehicle maintenance', 'vehicleMaintenanceCost', 'Approved repairs assigned to this project; counted once, regardless of payment'],
    ['Manual Operations', 'manualOperationsCost', 'Root picking, cross cutting and manual fieldwork; dated incurred costs'],
    ['Logistics', 'logisticsCost', 'Staff/diesel transport, bike fuel and hotel/accommodation and bike/Tacoma repairs and servicing; actual dated costs'],
    ['Operator Allowance', 'operatorAllowanceCost', 'Owned EMG operators, day rate per 8 hrs'],
    ['Supervisor Sunday Allowance', 'supervisorSundayAllowance', SUNDAY_BONUS_BASIS_TEXT],
    ['Dozer Cost — Owned', 'dozerOwned', OWNED_RENTAL_COST_BASIS_TEXT],
    ['Dozer Cost — Rented', 'dozerRented', RENTED_RENTAL_COST_BASIS_TEXT],
    ['Dozer Cost — Partnership', 'dozerPartnership', 'Hours × hourly rate'],
    ['PMS — Tacoma', 'pmsTacoma', 'Station PMS assigned to Tacoma'],
    ['PMS — Bikes', 'pmsBikes', 'Station PMS assigned to bikes'],
    ['PMS — Unallocated / other', 'pmsUnexplained', 'Older or other PMS; review collection notes'],
    ['PMS — Fuel requests', 'pmsWorkflow', 'PMS issued through the fuel workflow'],
  ];
  const otherT = t.otherCost - t.supervisorSundayAllowance - (t.manualOperationsCost || 0); const otherC = c.otherCost - c.supervisorSundayAllowance - (c.manualOperationsCost || 0);
  const lineRows = lines.map(([label, key, basis]) => ({ label, today: t[key], cumulative: c[key], basis }));
  if (Math.abs(otherT) > 0.5 || Math.abs(otherC) > 0.5) lineRows.splice(4, 0, { label: 'Other costs (earlier rules)', today: otherT, cumulative: otherC, basis: 'Requests, manager Sunday allowance (before 10 Oct 2026)' });
  const lineTable = sortableTable([
    { label: 'Line', sort: false, render: (r) => r.label },
    { label: 'Today (₦)', sort: false, num: true, render: (r) => num(r.today, 0) },
    { label: 'Cumulative (₦)', sort: false, num: true, render: (r) => num(r.cumulative, 0) },
    { label: 'Basis', sort: false, render: (r) => r.basis },
  ], lineRows, {
    rowClass: (r) => (r.label === 'PMS — unexplained' && r.cumulative ? 'row-warning' : undefined),
    footer: () => el('tr', { class: 'row-cumulative' }, [el('td', {}, el('strong', {}, 'Operations Profit')), el('td', { class: 'dd-num' }, el('strong', { class: tone(t.opsProfit) }, num(t.opsProfit, 0))), el('td', { class: 'dd-num' }, el('strong', { class: tone(c.opsProfit) }, num(c.opsProfit, 0))), el('td', {}, 'Revenue less all costs above')]),
  });

  const contribution = d.profit.contribution;
  const contribTable = sortableTable([
    { label: 'Dozer', render: (r) => el('span', {}, [el('strong', {}, r.equipment), r.operator ? el('span', { class: 'dd-muted' }, ` · ${r.operator}`) : null]), text: (r) => r.equipment },
    { label: 'Hrs', num: true, render: (r) => num(r.hours), sortValue: (r) => r.hours },
    { label: 'Ha', num: true, render: (r) => num(r.ha), sortValue: (r) => r.ha },
    { label: 'Output vs expected', num: true, render: (r) => pctText(r.outputPct), sortValue: (r) => r.outputPct ?? -1 },
    { label: 'Break-even', num: true, render: (r) => pctText(r.breakEvenPct), sortValue: (r) => r.breakEvenPct ?? -1 },
    { label: 'Revenue (₦)', num: true, render: (r) => num(r.revenue, 0), sortValue: (r) => r.revenue },
    { label: 'Cost (₦)', num: true, render: (r) => num(r.cost, 0), sortValue: (r) => r.cost },
    { label: 'Net (₦)', num: true, render: (r) => el('span', { class: tone(r.net) }, num(r.net, 0)), sortValue: (r) => r.net },
  ], contribution, {
    rowClass: (r) => (r.outputPct !== null && r.breakEvenPct !== null && r.outputPct < r.breakEvenPct ? 'row-warning' : undefined),
    footer: () => {
      const extras = d.profit.extraRows.map((e) => el('tr', {}, [el('td', {}, e.label), el('td', {}), el('td', {}), el('td', {}), el('td', {}), el('td', { class: 'dd-num' }, '0'), el('td', { class: 'dd-num' }, num(e.cost, 0)), el('td', { class: 'dd-num' }, el('span', { class: 'text-critical' }, num(-e.cost, 0)))]));
      const totalRow = el('tr', { class: 'row-cumulative' }, [el('td', {}, el('strong', {}, 'Operations Profit')), el('td', { class: 'dd-num' }, num(contribution.reduce((s, r) => s + r.hours, 0))), el('td', { class: 'dd-num' }, num(contribution.reduce((s, r) => s + r.ha, 0))), el('td', {}), el('td', {}), el('td', { class: 'dd-num' }, num(t.provisionalRevenue, 0)), el('td', { class: 'dd-num' }, num(t.totalCost, 0)), el('td', { class: 'dd-num' }, el('strong', { class: tone(t.opsProfit) }, num(t.opsProfit, 0)))]);
      const frag = document.createDocumentFragment();
      extras.forEach((e) => frag.appendChild(e));
      frag.appendChild(totalRow);
      return frag;
    },
  });

  const recovery = sortableTable([
    { label: 'Line', sort: false, render: (r) => r.label },
    { label: 'Today (₦)', sort: false, num: true, render: (r) => num(r.today, 0) },
    { label: 'Cumulative (₦)', sort: false, num: true, render: (r) => el('span', { class: r.tone ? tone(r.cumulative) : undefined }, num(r.cumulative, 0)) },
    { label: 'Basis', sort: false, render: (r) => r.basis },
  ], [
    { label: 'M/c Recovered', today: t.mcRecovered, cumulative: c.mcRecovered, basis: 'Company dozers, cost avoided vs. renting' },
    { label: 'Maintenance Incurred', today: t.maintenanceIncurred, cumulative: c.maintenanceIncurred, basis: 'Approved/Paid maintenance requests and expenses, maintenance PMS' },
    { label: 'Net M/c Recovered', today: t.netMcRecovered, cumulative: c.netMcRecovered, basis: '', tone: true },
  ]);
  const total = sortableTable([
    { label: 'Line', sort: false, render: (r) => r.label },
    { label: 'Today (₦)', sort: false, num: true, render: (r) => num(r.today, 0) },
    { label: 'Cumulative (₦)', sort: false, num: true, render: (r) => num(r.cumulative, 0) },
  ], [
    { label: 'Operations Profit', today: t.opsProfit, cumulative: c.opsProfit },
    { label: 'Net M/c Recovered', today: t.netMcRecovered, cumulative: c.netMcRecovered },
    { label: 'Total Profit', today: t.totalProfit, cumulative: c.totalProfit },
  ], { rowClass: (r) => (r.label === 'Total Profit' ? 'row-cumulative' : undefined) });

  return section('profit', 5, 'Profitability', [
    el('p', { class: 'section-subtitle' }, `Revenue at the contract rate per Ha. Today vs. cumulative since ${formatDate(d.since)}. Rules apply from ${formatDate(DASHBOARD_BASIS_FROM)}.`),
    tiles, lineTable,
    el('h4', { class: 'subsection-title' }, 'Contribution by Dozer — Today'),
    contribution.length ? contribTable : el('p', { class: 'section-subtitle' }, 'No dozer reported today.'),
    el('p', { class: 'section-subtitle' }, 'Cost = dozer rate + diesel (litres used × dated station collection rate) + diesel logistics + operator allowance. Break-even = output needed to cover cost.'),
    el('h4', { class: 'subsection-title' }, 'Machine Recovery'), recovery,
    el('h4', { class: 'subsection-title' }, 'Total Profit'), total,
  ]);
}

// ------------------------------------------------------- 6 Staff Performance
function staffSection(d) {
  const rk = d.staffRank;
  const makeTable = (rows) => sortableTable([
    { label: 'Rank', num: true, render: (r) => (r.rolling === null ? '—' : String(rows.filter((x) => x.rolling !== null).indexOf(r) + 1)), sortValue: (r) => (r.rolling === null ? 9999 : rows.filter((x) => x.rolling !== null).indexOf(r)) },
    { label: 'Name', render: (r) => el('span', {}, [el('strong', {}, r.name), el('br'), el('span', { class: 'dd-muted' }, r.role)]), text: (r) => r.name },
    { label: `Resumption (last 3 days${rows[0] ? `, ${formatDate(rows[0].days[0])} →` : ''})`, sort: false, render: (r) => r.resumption.join(' → ') },
    { label: 'Late vs 7:00 AM', render: (r) => r.lateToday, text: (r) => r.lateToday },
    { label: 'Hrs Today', num: true, render: (r) => num(r.hoursToday), sortValue: (r) => r.hoursToday },
    { label: 'Productivity trend (last 3 days)', sort: false, render: (r) => r.productivity.map((p) => (p === null ? '—' : `${p.toFixed(1)}%`)).join(' → ') },
    { label: `Rank score (${rk.windowDays} days)`, num: true, render: (r) => (r.rolling === null ? el('span', { class: 'dd-muted', title: `Under ${rk.minHours} recorded hours: not ranked` }, `— (${num(r.rankHours)} hrs)`) : pctText(r.rolling)), sortValue: (r) => r.rolling ?? -1 },
    { label: `Since ${formatDate(d.since)}`, num: true, render: (r) => pctText(r.cumulative), sortValue: (r) => r.cumulative ?? -1 },
  ], rows, { rowClass: (r) => (r.lateMinutesToday !== null && r.lateMinutesToday >= 60 ? 'row-warning' : undefined), tableClass: 'dd-staff-table', widths: [6, 15, 17, 9, 8, 17, 14, 14] });
  const operators = d.staff.filter((r) => r.role !== 'Supervisor');
  const supervisors = d.staff.filter((r) => r.role === 'Supervisor');
  return section('staff', 6, 'Staff Performance', [
    el('p', { class: 'section-subtitle' }, `Operators and supervisors are shown separately. Ranked on productivity over the last ${rk.windowDays} days (from ${formatDate(rk.from)}) and only with at least ${rk.minHours} recorded hours; anyone with fewer hours is shown without a rank. The 3-day columns are a trend, not the rank. The last column is the whole period since ${formatDate(d.since)}, for context.`),
    el('h3', {}, 'Operators'), operators.length ? makeTable(operators) : el('p', { class: 'section-subtitle' }, 'No operator reports in this period.'),
    el('h3', {}, 'Supervisors'), supervisors.length ? makeTable(supervisors) : el('p', { class: 'section-subtitle' }, 'No supervisor reports in this period.'),
  ]);
}


