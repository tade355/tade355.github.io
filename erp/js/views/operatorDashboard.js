import { supabase } from '../supabaseClient.js';
import { el, formatDate, formatCurrency } from '../utils.js';
import { sectionHeader, statCard, renderTable, statusPill } from '../ui.js';
import { todayISOString, rexFortnightStart } from '../dateUtils.js';
import { formatClock, formatDateTime } from '../clockFormat.js';
import { unitForOperationType } from '../constants.js';
import { operatorPeriod } from '../operatorPortalData.js';
import { DOZER_OVERTIME_RATE_DEFAULT } from '../constants.js';
import { buildPersonalPayEntries } from '../personalPayLedger.js';
import { payStatementPeriod } from '../payStatement.js';

const number = value => Number(value || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });

// Every displayed field comes from the server's explicit personal projection.
// Never substitute a full store collection if this call fails.
export async function renderOperatorDashboard(container, { issuesOnly = false } = {}) {
  container.replaceChildren(sectionHeader(issuesOnly ? 'My Dozer Issues' : 'My Work & Dozer', 'Your assigned machine and your own reported work.'));
  const body = el('div', { role: 'status' }, 'Loading your records…');
  container.appendChild(body);
  try {
    const { data, error } = await supabase.rpc('erp_operator_portal');
    if (error) throw new Error('Your records could not be loaded. Please refresh or contact your administrator.');
    if (!data || data.assignmentStatus !== 'Ready') {
      body.replaceChildren(el('p', { class: 'backup-warning' }, data?.assignmentStatus === 'Needs review'
        ? 'Your dozer and project assignment need to be checked by your administrator.'
        : 'Ask your administrator to assign both your project and your dozer in your employee record. Your records will appear here after assignment.'));
      return;
    }
    body.replaceChildren(el('div', { class: 'card' }, [el('h3', {}, data.employee.name),
      el('p', {}, `${data.dozer.name} · ${data.project}`), statusPill(data.dozer.status || 'Not reported')]));

    if (!issuesOnly) {
      const { data: pay, error: payError } = await supabase.rpc('erp_personal_pay');
      if (payError || !pay || pay.employeeId !== data.employee.id) {
        throw new Error('Your pay records could not be loaded. Please refresh or contact your administrator.');
      }
      const { data: allowanceRates } = await supabase.rpc('erp_operator_allowance');
      const payEntries = buildPersonalPayEntries(pay, data.employee.id);
      const allPeriodPay = payStatementPeriod(payEntries, '');
      const paymentRows = payEntries.filter(row => Number(row.paid) > 0).map(row => ({
        date: row.date, amount: row.paid, source: row.type, reference: row.id,
      })).reverse();
      const today = todayISOString();
      const from = el('input', { type: 'date', value: rexFortnightStart(data.project, today) || today, 'aria-label': 'My work from' });
      const to = el('input', { type: 'date', value: today, max: today, 'aria-label': 'My work to' });
      const all = el('button', { type: 'button', class: 'btn btn-ghost' }, 'All recorded dates');
      body.appendChild(el('div', { class: 'filter-bar' }, [
        el('label', { class: 'field' }, [el('span', { class: 'field-label' }, 'From'), from]),
        el('label', { class: 'field' }, [el('span', { class: 'field-label' }, 'To'), to]), all,
      ]));
      const summary = el('div', { class: 'stats-grid' });
      const allowanceSummary = el('div', { class: 'stats-grid' });
      const allowanceLedger = el('div');
      const allowancePayments = el('div');
      const reports = el('div');
      body.append(summary, el('h3', {}, 'My allowance'), allowanceSummary,
        el('p', { class: 'section-subtitle' }, 'Your first 8 hours each day are prorated against your daily rate. Hours above 8 are overtime. Payments recorded by Accounts reduce the balance owed.'),
        allowanceLedger, el('h3', {}, 'Payments recorded by Accounts'), allowancePayments,
        el('h3', {}, 'My work records'), reports);
      function refreshPeriod() {
        if (from.value && to.value && from.value > to.value) {
          renderTable(allowancePayments, { columns: [
          { key: 'date', label: 'Payment date', render: row => formatDate(row.date) },
          { key: 'amount', label: 'Amount paid', render: row => formatCurrency(row.amount) },
          { key: 'source', label: 'Recorded from' },
          { key: 'reference', label: 'Reference' },
        ], rows: paymentRows, emptyText: 'No payment or credit has been recorded yet.' });
        summary.replaceChildren(el('p', { role: 'alert' }, 'The From date must be on or before the To date.'));
          reports.replaceChildren(); return;
        }
        const period = operatorPeriod(data.reports || [], from.value, to.value);
        const rate = Number(allowanceRates?.dayRate || pay.dayRate || 30000);
        const overtimeRate = Number(allowanceRates?.overtimeRate || pay.overtimeRate || DOZER_OVERTIME_RATE_DEFAULT);
        const allowanceRows = period.rows.map(row => {
          const hours = Number(row.hours || 0);
          const baseHours = Math.min(hours, 8);
          const overtimeHours = Math.max(0, hours - 8);
          const earned = (baseHours / 8) * rate + overtimeHours * overtimeRate;
          return { ...row, baseHours, overtimeHours, earned };
        });
        const periodEarned = allowanceRows.reduce((sum, row) => sum + row.earned, 0);
        const totalPaid = allPeriodPay.paid;
        const balance = allPeriodPay.closing;
        allowanceSummary.replaceChildren(
          statCard({ label: 'Daily rate (8 hrs)', value: formatCurrency(rate) }),
          statCard({ label: 'Estimated from selected work', value: formatCurrency(periodEarned) }),
          statCard({ label: 'Paid to date', value: formatCurrency(totalPaid), tone: 'good' }),
          statCard({ label: 'Balance including estimates', value: formatCurrency(balance), tone: balance > 0 ? 'warning' : 'good' }),
        );
        renderTable(allowanceLedger, { columns: [
          { key: 'date', label: 'Date', render: row => formatDate(row.date) },
          { key: 'hours', label: 'Hours', render: row => number(row.hours) },
          { key: 'baseHours', label: 'Regular hrs', render: row => number(row.baseHours) },
          { key: 'overtimeHours', label: 'Extra hrs', render: row => number(row.overtimeHours) },
          { key: 'earned', label: 'Allowance earned', render: row => formatCurrency(row.earned) },
        ], rows: allowanceRows, emptyText: 'No allowance has accrued in this period.' });
        summary.replaceChildren(statCard({ label: 'My reported hours', value: `${number(period.hours)} hrs` }),
          statCard({ label: 'Days reported', value: String(period.days) }),
          ...period.stages.map(stage => statCard({ label: stage.name, value: `${number(stage.quantity)} ${stage.unit}` })));
        renderTable(reports, { columns: [
          { key: 'date', label: 'Date', render: row => formatDate(row.date) },
          { key: 'milestone', label: 'Milestone' },
          { key: 'hours', label: 'My hours', render: row => number(row.hours) },
          { key: 'quantity', label: 'Output', render: row => `${number(row.quantity)} ${unitForOperationType(row.milestone)}` },
          { key: 'started', label: 'Resumed', render: row => formatClock(row.started) },
          { key: 'stopped', label: 'Stopped', render: row => formatClock(row.stopped) },
          { key: 'supervisor', label: 'Supervisor' },
        ], rows: period.rows, emptyText: 'No work has been reported for you in this period.' });
      }
      from.addEventListener('change', refreshPeriod); to.addEventListener('change', refreshPeriod);
      all.addEventListener('click', () => { from.value = ''; to.value = today; refreshPeriod(); });
      refreshPeriod();
      renderTable(allowancePayments, { columns: [
        { key: 'date', label: 'Payment date', render: row => formatDate(row.date) },
        { key: 'amount', label: 'Amount paid', render: row => formatCurrency(row.amount) },
        { key: 'source', label: 'Recorded from' },
        { key: 'reference', label: 'Reference' },
      ], rows: paymentRows, emptyText: 'No payment or credit has been recorded yet.' });
      const serviceHours = data.dozer.hoursSinceService;
      const interval = Number(data.dozer.serviceIntervalHours) || 250;
      body.appendChild(el('div', { class: 'card' }, [el('h3', {}, 'Dozer servicing'),
        el('p', {}, data.dozer.lastServiceDate ? `Last service: ${formatDate(data.dozer.lastServiceDate)}` : 'No confirmed service date recorded.'),
        el('p', {}, serviceHours == null ? 'Hours since service cannot be calculated until a service date is confirmed.'
          : `Recorded machine hours since service: ${number(serviceHours)} of ${number(interval)} hrs · ${serviceHours >= interval ? 'Overdue' : `${number(interval - serviceHours)} hrs remaining`}`),
      ]));
      const maintenance = el('div');
      body.appendChild(el('h3', {}, 'Dozer maintenance status'));
      body.appendChild(maintenance);
      renderTable(maintenance, { columns: [
        { key: 'date', label: 'Date', render: row => formatDate(row.date) },
        { key: 'type', label: 'Work' }, { key: 'status', label: 'Status', render: row => statusPill(row.status) },
      ], rows: data.maintenance || [], emptyText: 'No maintenance records for your dozer.' });
    }
    const shared=await supabase.rpc('erp_my_machine_issues');
    if(shared.error&&shared.error.code!=='PGRST202')throw new Error('Your repair case history could not be loaded. Refresh before reporting again.');
    body.appendChild(el('h3', {}, 'Shared repair cases on my dozer'));
    const issues = shared.error ? data.issues || [] : shared.data || [];
    if (!issues.length) body.appendChild(el('p', {}, 'No issues have been reported for this dozer.'));
    for (const issue of issues) body.appendChild(el('div', { class: 'card',style:'padding:16px;margin:14px 0;border:1px solid var(--border);border-radius:12px;background:var(--surface-1);overflow-wrap:anywhere' }, [
      el('strong', {}, `${issue.priority} · ${issue.status}`), el('p', {}, formatDateTime(issue.createdAt)),
      el('p',{class:'section-subtitle'},`${issue.reporterName?issue.reporterName+' · ':''}${/operator/i.test(issue.reporterRole||'')?'Operator report':'Reported fault'} · Case ${issue.id}`),
      el('p', {}, issue.description), issue.response ? el('p', {}, `Response: ${issue.response}`) : null,
      issue.safetyRisk ? el('p',{class:'backup-warning'},'Safety risk reported') : null,
      ...(issue.updates?.length?[el('details',{},[el('summary',{},'Maintenance responses'),...issue.updates.map(u=>el('p',{style:'white-space:pre-wrap'},`${formatDateTime(u.createdAt)} · ${u.actor||'Maintenance team'} · ${u.status}${u.response?'\n'+u.response:''}`))])]:[]),
    ]));
    const form = el('form', { class: 'card operator-issue-form',style:'padding:18px;margin:18px 0;display:grid;gap:14px;max-width:760px' });
    const description = el('textarea', { required: true, minlength: 10, maxlength: 2000, rows: 3, 'aria-label': 'Dozer concern' });
    const priority = el('select', { 'aria-label': 'Issue priority' }, ['Normal','Urgent'].map(value => el('option', { value }, value)));
    const severity = el('select', { 'aria-label': 'Issue severity' }, ['Low','Medium','High','Critical'].map(value => el('option', { value }, value)));
    severity.value = 'Medium';
    const safety = el('input', { type: 'checkbox', 'aria-label': 'Safety risk' });
    const submit = el('button', { type: 'submit', class: 'btn btn-primary' }, 'Submit to maintenance');
    const message = el('p', { role: 'status' });
    form.append(el('h3', {}, 'Report an issue on my dozer'), el('p', {}, `${data.dozer.name} · ${data.project}`),
      el('p',{class:'section-subtitle'},'Tell maintenance what you noticed. Your original report is kept separately from the manager’s response. You can follow the repair status here.'),
      el('label', { class: 'field' }, [el('span', {}, 'Concern or fault'), description]),
      el('label', { class: 'field' }, [el('span', {}, 'Priority'), priority]),
      el('label', { class: 'field' }, [el('span', {}, 'Severity'), severity]),
      el('label', { class: 'checkbox-field',style:'display:flex;align-items:center;gap:10px' }, [safety, el('span', {}, 'Safety risk')]), submit, message);
    safety.style.cssText='width:18px;height:18px;min-height:18px;flex:0 0 18px';
    description.placeholder='Describe the fault, when you noticed it, and whether it is safe to operate.';
    let pendingId=null;let pendingPayload='';
    form.addEventListener('submit', async event => {
      event.preventDefault();if(description.value.trim().length<10){message.textContent='Describe the issue in at least 10 characters.';return;}
      if(issues.some(i=>i.status!=='Resolved'&&i.description.trim().toLowerCase()===description.value.trim().toLowerCase())){message.textContent='This issue already has an open repair case above. Check the maintenance response instead of submitting it twice.';return;}
      const signature=JSON.stringify([description.value.trim(),priority.value,severity.value,safety.checked]);
      if(signature!==pendingPayload){pendingId=crypto.randomUUID();pendingPayload=signature;}
      submit.disabled = true; message.textContent = 'Saving…';
      const { error: saveError } = await supabase.from('dozer_issues').insert({
        id:pendingId,
        project: data.project, equipment: data.dozer.name, reported_by: data.employee.id,
        description: description.value.trim(), priority: priority.value, severity: severity.value, safety_risk: safety.checked,
      });
      if (saveError&&saveError.code!=='23505') { message.textContent = 'The issue was not saved. Your text is kept here. Check your connection and assignment, then try again.'; submit.disabled = false; }
      else await renderOperatorDashboard(container, { issuesOnly });
    });
    if(issuesOnly)body.insertBefore(form,body.children[1]||null);else body.appendChild(form);
  } catch (error) {
    body.replaceChildren(el('p', { role: 'alert', class: 'backup-warning' }, error.message));
  }
}
