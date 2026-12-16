import { renderTable } from '../ui.js';
import { operatorClaimPayments, isClaimLinkedExpense } from '../allowanceClaims.js';
import { allowanceOpening } from '../allowanceOpening.js';
import { addDays } from '../dateUtils.js';
import { store } from '../store.js';
import { isOperatorAllowanceWork } from '../rules.js';
import { todayISOString } from '../dateUtils.js';
import { el, formatCurrency, formatDate } from '../utils.js';
import { ALLOWANCE_EQUIPMENT, operatorAllowanceForRows, isOwnedOperatorAllowancePaymentFor } from '../ownedOperatorAllowance.js';

const roundMoney = (value) => Math.round((Number(value) + Number.EPSILON) * 100) / 100;
const clean = (value) => String(value == null ? '' : value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function allowanceEquipment() {
  return new Set([...ALLOWANCE_EQUIPMENT,...store.get('inventory').filter(i=>i.ownership==='Company').map(i=>i.name)]);
}
function operatorIds() {
  const fromRuns = store.get('dozerPayrollRuns').flatMap((run) => (run.lines || []).map((line) => line.employeeId));
  const fromWork = store.get('operations').filter((row) => allowanceEquipment().has(row.equipment) && row.operatorId).map((row) => row.operatorId);
  return [...new Set([...fromRuns, ...fromWork])].filter(Boolean)
    .sort((a, b) => operatorName(a).localeCompare(operatorName(b)));
}

function operatorName(id) {
  return store.get('employees').find((person) => person.id === id)?.name || id;
}

export function buildOperatorAllowanceStatement(employeeId, from, to) {
  if (!employeeId || !from || !to || from > to) throw new Error('Choose an operator and a valid date range.');
  const checkpoint = allowanceOpening(store.get('dozerPayrollRuns'), employeeId);
  if (checkpoint && from <= checkpoint.date) from = addDays(checkpoint.date, 1);
  const events = [];
  if (checkpoint) events.push({date:checkpoint.date,hours:0,earned:0,paid:0,adjustment:0,openingAmount:checkpoint.amount,note:'Opening balance B/F — '+(checkpoint.line.sourceReference || 'approved record')});
  let coveredThrough = checkpoint?.date || '';
  store.get('dozerPayrollRuns').filter((run) => run.status !== 'Draft').forEach((run) => {
    (run.lines || []).filter((line) => line.employeeId === employeeId).forEach((line) => {
      if (checkpoint && run.periodEnd <= checkpoint.date) return;
      if (run.periodEnd > coveredThrough) coveredThrough = run.periodEnd;
      const dayPay = Number(line.daysWorked || 0) * Number(line.dayRate || 0);
      const overtimePay = Number(line.overtimeHours || 0) * Number(line.overtimeRate || 0);
      const businessPay = Number(line.businessEarnings || 0);
      const deduction = Number(line.deductions || 0);
      const paid = Number(line.amountPaid || 0);
      const reconciliation = String(line.equipment || '').startsWith('Imported allowance reconciliation');
      events.push({
        date: run.periodEnd,
        hours: run.periodStart === run.periodEnd && !reconciliation
          ? Number(line.daysWorked || 0) * 8 + Number(line.overtimeHours || 0) : 0,
        earned: reconciliation ? 0 : dayPay + overtimePay + businessPay,
        paid,
        adjustment: reconciliation ? dayPay + overtimePay + businessPay - deduction : -deduction,
        note: reconciliation ? 'Statement balance reconciliation' : (run.periodStart === run.periodEnd ? 'Approved allowance' : 'Approved allowance run through this date'),
      });
    });
  });
  const claimContext={fundRequests:store.get('fundRequests'),fundRequestPayments:store.get('fundRequestPayments')};
  operatorClaimPayments(claimContext,employeeId).filter(p=>!checkpoint||p.date>checkpoint.date).forEach(p=>events.push({date:p.date,hours:0,earned:0,paid:p.amount,adjustment:0,note:'Allowance claim payment '+p.requestId}));
  store.get('expenses').filter(e=>!isClaimLinkedExpense(claimContext,e)).filter(expense => !checkpoint || expense.date > checkpoint.date).filter((expense) =>
    isOwnedOperatorAllowancePaymentFor(employeeId, expense.payee, expense.category)
  ).forEach((expense) => events.push({
    date: expense.date, hours: 0, earned: 0, paid: Number(expense.amount || 0),
    adjustment: 0, note: expense.description || 'Accounts allowance payment',
  }));
  const uncovered = store.get('operations').filter((row) =>
    row.operatorId === employeeId && allowanceEquipment().has(row.equipment) && isOperatorAllowanceWork(row)
    && (!coveredThrough || row.date > coveredThrough)
  );
  const workByDate = new Map();
  uncovered.forEach((row) => {
    if (!workByDate.has(row.date)) workByDate.set(row.date, []);
    workByDate.get(row.date).push(row);
  });
  workByDate.forEach((work, date) => events.push({
    date, hours: work.reduce((sum, row) => sum + Number(row.hoursWorked || 0), 0),
    earned: operatorAllowanceForRows(work,allowanceEquipment()), paid: 0, adjustment: 0,
    note: 'Daily work after last approved allowance run',
  }));

  // Informational only, including dates covered by saved runs. Never accrue pay.
  store.get('operations').filter(row => row.operatorId === employeeId
    && allowanceEquipment().has(row.equipment) && !isOperatorAllowanceWork(row)
    && row.date >= from && row.date <= to).forEach(row => {
    const activity = [row.operationType, row.workType].filter(Boolean).join(' / ');
    const hours = Number(row.hoursWorked || 0);
    events.push({date:row.date,hours:0,excludedHours:hours,earned:0,paid:0,adjustment:0,
      note: `${row.equipment}: ${activity} (${hours} recorded hours) — no allowance for this activity.`
        + (row.notes ? ' Remark: ' + row.notes : '')});
  });

  const opening = roundMoney(events.filter((event) => event.date < from)
    .reduce((sum, event) => sum + event.earned - event.paid + event.adjustment + Number(event.openingAmount || 0), 0));
  const grouped = new Map();
  events.filter((event) => event.date >= from && event.date <= to)
    .sort((a, b) => a.date.localeCompare(b.date)).forEach((event) => {
      if (!grouped.has(event.date)) grouped.set(event.date, {
        date: event.date, hours: 0, excludedHours: 0, earned: 0, paid: 0, adjustment: 0, notes: [],
      });
      const row = grouped.get(event.date);
      row.hours += event.hours;
      row.excludedHours += Number(event.excludedHours || 0);
      row.earned += event.earned;
      row.paid += event.paid;
      row.adjustment += event.adjustment;
      if (!row.notes.includes(event.note)) row.notes.push(event.note);
    });
  let balance = opening;
  const rows = [...grouped.values()].map((row) => {
    balance = roundMoney(balance + row.earned - row.paid + row.adjustment);
    return { ...row, earned: roundMoney(row.earned), paid: roundMoney(row.paid),
      adjustment: roundMoney(row.adjustment), balance };
  });
  return {
    employeeId, name: operatorName(employeeId), from, to, opening, rows,
    earned: roundMoney(rows.reduce((sum, row) => sum + row.earned, 0)),
    paid: roundMoney(rows.reduce((sum, row) => sum + row.paid, 0)),
    adjustments: roundMoney(rows.reduce((sum, row) => sum + row.adjustment, 0)),
    closing: balance,
  };
}

function previewStatement(container, statement) {
  const hasAdjustments=statement.rows.some(row=>row.adjustment!==0);
  container.replaceChildren();
  container.append(el('h4',{class:'allowance-statement-title'},statement.name+' — '+formatDate(statement.from)+' to '+formatDate(statement.to)));
  const metrics=[['Opening balance',statement.opening],['Earned in period',statement.earned],['Paid in period',statement.paid],...(hasAdjustments?[['Adjustments',statement.adjustments]]:[]),['Closing balance',statement.closing]];
  container.append(el('div',{class:'allowance-summary'},metrics.map(([label,value])=>el('div',{class:'allowance-summary-item'},[el('span',{},label),el('strong',{},formatCurrency(value))]))));
  container.append(el('p',{class:'section-subtitle'},'Balance = opening + earnings'+(hasAdjustments?' + adjustments':'')+' − recorded payments.'));
  const table=el('div');container.append(table);
  renderTable(table,{tableClass:'allowance-statement-table',compactColumns:null,mobileColumns:['date','hours','earned','balance','notes'],columns:[
    {key:'date',label:'Date',render:r=>r.opening?'Balance B/F':formatDate(r.date)},
    {key:'hours',label:'Hours (payable / excluded)',numeric:true,render:r=>r.excludedHours?`${Math.round(r.hours*100)/100} / ${Math.round(r.excludedHours*100)/100}`:(r.hours?String(Math.round(r.hours*100)/100):'—')},
    {key:'earned',label:'Allowance earned',render:r=>r.earned||r.excludedHours?formatCurrency(r.earned):'—'},
    {key:'paid',label:'Payment made',render:r=>r.paid?formatCurrency(r.paid):'—'},
    ...(hasAdjustments?[{key:'adjustment',label:'Adjustment',render:r=>r.adjustment?formatCurrency(r.adjustment):'—'}]:[]),
    {key:'balance',label:'Running balance',render:r=>formatCurrency(r.balance)},
    {key:'notes',label:'Details',wrap:true,render:r=>r.notes.join('; ')}
  ],rows:[{opening:true,hours:0,earned:0,paid:0,adjustment:0,balance:statement.opening,notes:['Before selected period']},...statement.rows]});
}

function statementHtml(statement) {
  const hasAdjustments = statement.rows.some(row => row.adjustment !== 0);
  const body = statement.rows.map((row) => '<tr><td>' + clean(formatDate(row.date)) + '</td><td>'
    + (row.excludedHours ? clean(`${Math.round(row.hours*100)/100} / ${Math.round(row.excludedHours*100)/100}`) : (row.hours ? clean(String(Math.round(row.hours * 100) / 100)) : '—')) + '</td><td>'
    + (row.earned || row.excludedHours ? clean(formatCurrency(row.earned)) : '—') + '</td><td>'
    + (row.paid ? clean(formatCurrency(row.paid)) : '—') + '</td>'
    + (hasAdjustments ? '<td>' + (row.adjustment ? clean(formatCurrency(row.adjustment)) : '—') + '</td>' : '') + '<td>'
    + clean(formatCurrency(row.balance)) + '</td><td>' + clean(row.notes.join('; ')) + '</td></tr>').join('');
  return '<section style="break-after:page"><div class="print-header"><img src="assets/logo.png" alt="Emagrims Ltd" class="print-logo">'
    + '<div class="print-company"><h1>Emagrims Ltd</h1><p>Your Dependable Agricultural Partner</p></div>'
    + '<div class="print-doc-meta"><div class="print-doc-title">OPERATOR ALLOWANCE STATEMENT</div></div></div>'
    + '<div class="print-meta-grid"><div><strong>Operator:</strong> ' + clean(statement.name)
    + '</div><div><strong>Period:</strong> ' + clean(formatDate(statement.from)) + ' – ' + clean(formatDate(statement.to))
    + '</div><div><strong>Printed:</strong> ' + clean(formatDate(todayISOString())) + '</div></div>'
    + '<table class="print-table"><thead><tr><th>Date</th><th>Hours (payable / excluded)</th><th>Allowance earned</th><th>Payment made</th>'
    + (hasAdjustments ? '<th>Adjustment</th>' : '') + '<th>Running balance</th><th>Details</th></tr></thead><tbody>'
    + '<tr><td>Balance B/F</td><td>—</td><td>—</td><td>—</td>' + (hasAdjustments ? '<td>—</td>' : '') + '<td>'
    + clean(formatCurrency(statement.opening)) + '</td><td>Before selected period</td></tr>'
    + body + '</tbody><tfoot><tr><td colspan="2">Period totals</td><td>' + clean(formatCurrency(statement.earned))
    + '</td><td>' + clean(formatCurrency(statement.paid)) + '</td>'
    + (hasAdjustments ? '<td>' + clean(formatCurrency(statement.adjustments)) + '</td>' : '') + '<td>'
    + clean(formatCurrency(statement.closing)) + '</td><td></td></tr></tfoot></table>'
    + '<p>Balance = opening + approved earnings' + (hasAdjustments ? ' + adjustments' : '') + ' − recorded allowance payments.</p></section>';
}

export function renderOperatorAllowanceStatements(container) {
  const card = el('div', { class: 'dd-tool dd-static allowance-statements' });
  card.appendChild(el('h3', { class: 'subsection-title' }, 'Period allowance statement'));
  card.appendChild(el('p', { class: 'section-subtitle' },
    'Select an operator and period to see the opening balance, dated earnings, Accounts payments and running balance. Excluded activities remain visible with recorded hours, zero allowance and the reason. Payable and excluded hours are shown separately. Print and choose Save as PDF.'));
  const selector = el('select',{'aria-label':'Allowance statement operator'});
  selector.appendChild(el('option', { value: 'all' }, 'All operators'));
  operatorIds().forEach((id) => selector.appendChild(el('option', { value: id }, operatorName(id))));
  const from = el('input', { type: 'date','aria-label':'Allowance statement from' });
  const to = el('input', { type: 'date','aria-label':'Allowance statement to' });
  const today = todayISOString();
  from.value = today.slice(0, 7) + '-01';
  to.value = today;
  const printButton = el('button', { type: 'button', class: 'btn btn-primary' }, 'Print / Save PDF');
  const status = el('p', { class: 'section-subtitle',role:'status' }, '');
  const preview = el('div',{class:'allowance-preview'});
  const controls = el('div', { class: 'allowance-filter-grid' });
  const field=(label,input)=>el('label',{class:'field'},[el('span',{class:'field-label'},label),input]);
  controls.append(field('Operator',selector),field('From',from),field('To',to),printButton);
  card.appendChild(controls);
  card.appendChild(status);
  card.appendChild(preview);
  container.appendChild(card);
  function selectedStatements() {
    if (!from.value || !to.value || from.value > to.value) throw new Error('Choose a valid From and To date.');
    const ids = selector.value === 'all' ? operatorIds() : [selector.value];
    return ids.map((id) => buildOperatorAllowanceStatement(id, from.value, to.value));
  }
  function refresh() {
    try {
      const statements = selectedStatements();
      status.textContent = statements.length + ' operator statement(s) for ' + formatDate(from.value) + ' to ' + formatDate(to.value) + '.';
      preview.innerHTML = '';
      if (statements.length === 1) previewStatement(preview, statements[0]);
      else {
        renderTable(preview,{tableClass:'allowance-operators-table',compactColumns:null,mobileColumns:['name','earned','paid','closing','actions'],columns:[
          {key:'name',label:'Operator',wrap:true},{key:'opening',label:'Opening balance',numeric:true,render:r=>formatCurrency(r.opening)},
          {key:'earned',label:'Earned',render:r=>formatCurrency(r.earned)},{key:'paid',label:'Paid',render:r=>formatCurrency(r.paid)},
          {key:'closing',label:'Closing balance',numeric:true,render:r=>formatCurrency(r.closing)},
          {key:'actions',label:'',render:r=>el('button',{type:'button',class:'btn btn-ghost','aria-label':'View statement for '+r.name,onClick:()=>{selector.value=r.employeeId;refresh();}},'View statement')}
        ],rows:statements,emptyText:'No operators with allowance records in this data.'});
      }
      printButton.disabled = !statements.length;
    } catch (error) {
      status.textContent = error.message;
      preview.innerHTML = '';
      printButton.disabled = true;
    }
  }
  [selector, from, to].forEach((input) => input.addEventListener('change', refresh));
  printButton.addEventListener('click', () => {
    try {
      const area = document.getElementById('printArea');
      area.innerHTML = selectedStatements().map(statementHtml).join('');
      const logo = area.querySelector('img');
      if (logo && !logo.complete) {
        Promise.race([new Promise((resolve) => { logo.onload = resolve; logo.onerror = resolve; }),
          new Promise((resolve) => setTimeout(resolve, 4000))]).then(() => window.print());
      } else window.print();
    } catch (error) { status.textContent = error.message; }
  });
  refresh();
}
