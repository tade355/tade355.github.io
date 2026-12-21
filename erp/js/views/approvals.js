import { loadRequestReminders, requestReminderPanel } from '../requestReminders.js';
import { compareRequestSubmissions, compareReminderQueue, formatRequestSubmission, activeRequestReminder } from '../requestReminderRules.js';
import { loadSignatureStates, signatureSummary, signatureActions, awaitingSignature, paymentAuthorization } from '../fundSignatures.js';
import { requestCategoryLabel } from '../requestCostClassification.js';
import { requestItemSupplier } from '../requestEntryMetadata.js';
import { renderFuelWorkflow } from './fuelWorkflow.js';
import { requestSubmissionDate } from '../dateUtils.js';
import { store } from '../store.js';
import { formatCurrency, formatDate, el, ico } from '../utils.js';
import { renderTable, sectionHeader, statCard, statusPill } from '../ui.js';
import { getCurrentTier, getCurrentUserId, filterFundRequests, filterByProject, filterLeaveRequests } from '../session.js';
import { printFundRequest, printFuelingVoucher } from '../print.js';
import { notifyFundRequestDecision, notifyLeaveRequestDecision } from '../notifications.js';
import { findDuplicateRequests } from '../requestDuplicates.js';
import { canDecideFundRequests, canDecideLeave } from '../access.js';
import { bulkActionFor, requestAgeDays, reviewFlags, isCleanForBulk, batchSummary } from '../bulkApprovalRules.js';
import { decideBatch } from '../bulkApprovals.js';

function employeeName(id) {
  return store.get('employees').find((e) => e.id === id)?.name || 'Unknown';
}

function shortSummary(value, limit = 90) {
  const full = String(value || '').trim();
  const text = full.length > limit ? `${full.slice(0, limit - 1).trim()}…` : full;
  return el('span', { class: 'request-summary', title: full }, text);
}
function signatureBadge(role,status){
  const badge=statusPill(status||'Unavailable');badge.textContent=role+' · '+(status||'Unavailable');return badge;
}
export function signatureBadges(signature){return el('div',{class:'approval-signature-badges'},[signatureBadge('B',signature?.b_status),signatureBadge('A',signature?.a_status)]);}
export function compactSignatureStatus(request,signature,{showPaid=true}={}){
  return el('div',{class:'approval-card-status'},[signatureBadges(signature),el('p',{},paymentAuthorization(request,signature).reason+(showPaid&&Number(request.paidAmount||0)>0?' · Paid '+formatCurrency(request.paidAmount):''))]);
}

function copyPaymentButton(label, value) {
  const button = el('button', { type: 'button', class: 'btn btn-ghost btn-sm', title: 'Copy ' + label }, label);
  button.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(String(value || '')); button.textContent = 'Copied'; setTimeout(() => { button.textContent = label; }, 1200); }
    catch { window.alert('Copy failed. ' + label + ': ' + (value || 'not provided')); }
  });
  return button;
}
export function paymentCard(request) {
  const canCopy = ['Approved', 'Partially Approved'].includes(request.status) && ['Admin', 'Accounts'].includes(getCurrentTier());
  const recipients = [...new Map((request.items || []).map(item => {
    const payee = {
      accountName: String(item.accountName || '').trim(),
      accountNumber: String(item.accountNumber || '').trim(),
      bankName: String(item.bankName || '').trim(),
    };
    return [JSON.stringify(payee), payee];
  })).values()];
  if (!recipients.length) recipients.push({ accountName: '', accountNumber: '', bankName: '' });
  const approvedAmount = Number(request.approvedAmount ?? (request.items || []).reduce((sum, row) => sum + Number(row.amount || 0), 0));
  const paidAmount = Math.max(0, Number(request.paidAmount || 0));
  const amount = Math.max(0, approvedAmount - paidAmount);
  return el('section', { class: 'payment-card', 'aria-label': 'Beneficiary account details' }, [
    el('strong', {}, 'Pay to — beneficiary details'),
    paidAmount > 0 ? el('p', {}, `Already paid: ${formatCurrency(paidAmount)}. Remaining to pay: ${formatCurrency(amount)}.`) : null,
    ...recipients.map(item => {
      const missing = !item.accountName || !item.accountNumber || !item.bankName;
      const all = 'Amount: ₦' + amount.toLocaleString() + '\nAccount Number: ' + item.accountNumber + '\nAccount Name: ' + item.accountName + '\nBank: ' + item.bankName + '\nNarration: ' + (request.description || request.id) + '\nReference: ' + request.id;
      const value = (label, text) => el('p', { style: 'margin:0.4rem 0;overflow-wrap:anywhere;user-select:text;' }, [
        el('strong', {}, label + ': '), el('span', {}, text || 'Not provided'),
      ]);
      return el('div', {}, [
        value('Account name', item.accountName),
        value('Account number', item.accountNumber),
        value('Bank', item.bankName),
        missing ? el('p', { class: 'text-critical' }, 'Account details are incomplete — ask the requester to clarify before approval or payment.') : null,
        canCopy ? el('div', { class: 'payment-card-actions' }, [
          item.accountNumber ? copyPaymentButton('Copy account no.', item.accountNumber) : null,
          item.accountName ? copyPaymentButton('Copy account name', item.accountName) : null,
          item.bankName ? copyPaymentButton('Copy bank', item.bankName) : null,
          copyPaymentButton('Copy remaining amount', amount),
          copyPaymentButton('Copy all', all),
        ]) : null,
      ]);
    }),
  ]);
}

function daysBetween(start, end) {
  if (!start || !end) return 0;
  const ms = new Date(end + 'T00:00:00') - new Date(start + 'T00:00:00');
  return Math.max(0, Math.round(ms / 86400000) + 1);
}

function decisionButtons({ onPrint, onApprove, onReject, onEdit }) {
  return el('div', { class: 'row-actions' }, [
    onPrint ? el('button', { class: 'icon-btn', type: 'button', title: 'Print', onClick: onPrint }, [ico('printer')]) : null,
    el('button', { class: 'btn btn-primary btn-sm', type: 'button', onClick: onApprove }, 'Approve'),
    el('button', { class: 'btn btn-ghost btn-sm', type: 'button', onClick: onReject }, 'Reject'),
    onEdit ? el('button', {class:'btn btn-ghost btn-sm',type:'button',onClick:onEdit},'Edit') : null,
  ]);
}

export function renderApprovals(container, onRefresh = () => {}) {
  container.innerHTML = '';
  container.appendChild(sectionHeader('Approvals', 'Everything waiting on your decision — fund requests, leave, and fueling vouchers'));

  const fuelPanel=el('div'); container.appendChild(fuelPanel); renderFuelWorkflow(fuelPanel,{approvalsOnly:true});
  const summarySlot = el('div');
  container.appendChild(summarySlot);
  let signatures;
  let signatureError = '';
  let reminders;
  const signatureStatus = el('p', {role:'status'}, 'Loading A/B signatures…');
  const signatureView = el('select', {class:'approval-queue-select','aria-label':'Signature queue'}, [el('option',{value:'mine'},'Awaiting my signature'),el('option',{value:'payments'},'Approved / recommended — record payment'),el('option',{value:'reminders'},'Reminders — existing requests'),el('option',{value:'all'},'All signatures and payment statuses')]);
  if(new URLSearchParams(location.hash.split('?')[1]||'').get('reminder'))signatureView.value='reminders';
  const requestedQueue=new URLSearchParams(location.hash.split('?')[1]||'').get('queue');
  if(['mine','payments','reminders','all'].includes(requestedQueue))signatureView.value=requestedQueue;
  container.append(signatureStatus,signatureView);
  signatureView.addEventListener('change',refresh);
  const tableContainer = el('div');
  container.appendChild(tableContainer);

  async function editRequest(record) {
    try {
      const { editFundRequestForApproval } = await import('./fundRequests.js');
      await editFundRequestForApproval(record.id, refresh);
    } catch(error) { window.alert(error.message || 'Could not open the request form.'); }
  }

  async function decide(row, newStatus) {
    if (newStatus === 'Rejected' && !window.confirm(`Reject this ${row.type.toLowerCase()}?`)) return;
    if (row.collection === 'fundRequests' && !canDecideFundRequests()) { window.alert('Only the CEO and COO can decide fund requests.'); return; }
    try {
      const decidedByName = employeeName(getCurrentUserId());
      let patch = { status: newStatus, approvedBy: getCurrentUserId() };
      if (row.collection === 'fundRequests' && newStatus === 'Rejected') {
        const reason = window.prompt('Reason for rejecting this request:');
        if (!reason?.trim()) return;
        patch.approvalNote = reason.trim();
      }
      if (row.collection === 'fundRequests' && newStatus === 'Approved') {
        const requested = (row.record.items || []).reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
        const typed = window.prompt(`Requested: ${formatCurrency(requested)}\nEnter the amount approved:`, String(requested));
        if (typed === null) return;
        const approvedAmount = Number(typed);
        if (!Number.isFinite(approvedAmount) || approvedAmount <= 0 || approvedAmount > requested) {
          window.alert('Approved amount must be greater than zero and cannot exceed the requested amount.');
          return;
        }
        if (approvedAmount < requested) {
          const remainderDecision = window.prompt(`The remaining ${formatCurrency(requested - approvedAmount)} is not approved. Type REJECT to reject it, or PENDING to leave it for further review:`, 'PENDING');
          if (!remainderDecision || !['REJECT', 'PENDING'].includes(remainderDecision.trim().toUpperCase())) return;
          const note = window.prompt('Reason for reducing the approved amount:');
          if (!note?.trim()) return;
          patch = { ...patch, approvalNote: note.trim(), status: 'Partially Approved', approvedAmount, remainderDecision: remainderDecision.trim().toUpperCase() === 'REJECTED' ? 'Rejected' : remainderDecision.trim().toUpperCase() === 'REJECT' ? 'Rejected' : 'Pending' };
        } else patch = { ...patch, approvedAmount, remainderDecision: 'None' };
      }
      const updated = await store.update(row.collection, row.record.id, patch);
      if (row.collection === 'fundRequests') {
        notifyFundRequestDecision(updated, decidedByName).catch((err) => console.warn('Fund request decision notification failed:', err));
      } else if (row.collection === 'leaveRequests') {
        notifyLeaveRequestDecision(updated, decidedByName).catch((err) => console.warn('Leave request decision notification failed:', err));
      }
      refresh();
    } catch (err) {
      window.alert(err.message || 'Could not save that decision. Please try again.');
    }
  }

  let refreshVersion=0;
  async function refresh() {
    const version=++refreshVersion;
    const [signatureResult,reminderResult]=await Promise.allSettled([loadSignatureStates(),loadRequestReminders()]);
    if(version!==refreshVersion||!tableContainer.isConnected)return;
    signatures=signatureResult.status==='fulfilled'?signatureResult.value:undefined;
    signatureError=signatureResult.status==='rejected'?signatureResult.reason.message:'';
    reminders=reminderResult.status==='fulfilled'?reminderResult.value:null;
    signatureStatus.textContent=signatureError ? 'Could not verify signatures: '+signatureError : signatures ? 'B: COO recommends · A: CEO approves. Accounts may pay after either signature. Olumide and Gideon can also record completed payments here. CEO holds block further payment.' : 'A/B setup is pending. Existing approval rules remain active.';
    signatureView.hidden=!signatures;
    onRefresh();
    const tier = getCurrentTier();

    let fundRequests = [];
    let leaveRequests = [];
    let vouchers = [];

    if (canDecideFundRequests()) {
      fundRequests = filterFundRequests(store.get('fundRequests')).filter((r) => signatures ? signatureView.value==='all' || (signatureView.value==='reminders' ? !!activeRequestReminder(r,signatures.get(r.id),reminders?.get(r.id)) : signatureView.value==='payments' ? paymentAuthorization(r,signatures.get(r.id)).allowed : awaitingSignature(r,signatures.get(r.id),getCurrentUserId())) : !signatureError && r.status==='Pending');
    }
    if (canDecideLeave() && signatureView.value!=='reminders') {
      leaveRequests = filterLeaveRequests(store.get('leaveRequests')).filter((r) => r.status === 'Pending');
    }
    if ((tier === 'Admin' || tier === 'Supervisor') && signatureView.value!=='reminders') {
      vouchers = filterByProject(store.get('fuelingVouchers'), 'project').filter((r) => r.status === 'Pending Approval');
    }

    const rows = [
      ...fundRequests.map((r) => ({
        type: 'Fund Request', date: r.date,
        summary: r.description || `${r.items.length} item(s)`,
        by: employeeName(r.submittedBy),
        amount: r.items.reduce((sum, it) => sum + it.amount, 0),
        record: r, collection: 'fundRequests',
      })),
      ...leaveRequests.map((r) => ({
        type: 'Leave Request', date: r.startDate,
        summary: `${r.leaveType} leave, ${daysBetween(r.startDate, r.endDate)} day(s)`,
        by: employeeName(r.employeeId),
        amount: null,
        record: r, collection: 'leaveRequests',
      })),
      ...vouchers.map((r) => ({
        type: 'Fueling Voucher', date: r.date,
        summary: `${r.litresRequested.toLocaleString()} L at ${r.station} for ${r.equipment}`,
        by: employeeName(r.requestedBy),
        amount: r.estimatedCost,
        record: r, collection: 'fuelingVouchers',
      })),
    ].sort((a,b)=>compareRequestSubmissions(a.record,b.record));

    summarySlot.innerHTML = '';
    summarySlot.appendChild(el('div', { class: 'stats-grid' }, [
      statCard({ label: 'Requests in view', value: String(rows.length), tone: rows.length ? 'warning' : 'good' }),
      statCard({ label: 'Fund Requests', value: String(fundRequests.length) }),
      statCard({ label: 'Leave Requests', value: String(leaveRequests.length) }),
      statCard({ label: 'Vouchers', value: String(vouchers.length) }),
    ]));
    const reminderCount=filterFundRequests(store.get('fundRequests')).filter(r=>activeRequestReminder(r,signatures?.get(r.id),reminders?.get(r.id))).length;
    if(reminderCount)summarySlot.append(el('button',{type:'button',class:'btn btn-ghost',onClick:()=>{signatureView.value='reminders';refresh();}},`${reminderCount} existing request(s) have reminders — open reminder queue`));

    tableContainer.replaceChildren();
    if(signatureView.value==='reminders')rows.sort((a,b)=>compareReminderQueue(a.record,b.record,signatures,reminders));
    const search = el('input', {class:'approval-search', type: 'search', placeholder: 'Search project, requester or request…', 'aria-label': 'Search approvals' });
    tableContainer.appendChild(search);
    const actor = getCurrentUserId();
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });
    const allFund = store.get('fundRequests');
    const bulkOn = !!signatures && canDecideFundRequests() && signatureView.value === 'mine';
    const selected = new Set();
    const heads = [...new Set(rows.filter(r => r.collection === 'fundRequests').map(r => requestCategoryLabel(r.record)))].sort();
    const headFilter = el('select', { class: 'approval-queue-select', 'aria-label': 'Filter by category' }, [el('option', { value: '' }, 'All categories'), ...heads.map(h => el('option', { value: h }, h))]);
    const ageFilter = el('select', { class: 'approval-queue-select', 'aria-label': 'Filter by age' }, [el('option', { value: '0' }, 'Any age'), el('option', { value: '14' }, 'Waiting 14+ days'), el('option', { value: '30' }, 'Waiting 30+ days')]);
    const sortOrder = el('select', { class: 'approval-queue-select', 'aria-label': 'Sort requests' }, [el('option', { value: 'default' }, 'Default order'), el('option', { value: 'oldest' }, 'Oldest first')]);
    const bulkInfo = el('strong', { class: 'bulk-bar-info', role: 'status' }, '');
    const approveLabel = actor === 'EMP-26' ? 'Recommend selected' : 'Approve selected';
    const approveBtn = el('button', { type: 'button', class: 'btn btn-primary btn-sm' }, approveLabel);
    const rejectBtn = el('button', { type: 'button', class: 'btn btn-ghost btn-sm' }, 'Reject selected');
    const cleanBtn = el('button', { type: 'button', class: 'btn btn-ghost btn-sm' }, 'Select clean requests');
    const clearBtn = el('button', { type: 'button', class: 'btn btn-ghost btn-sm' }, 'Clear');
    const bulkBar = el('div', { class: 'bulk-bar' }, [bulkInfo, cleanBtn, clearBtn, approveBtn, rejectBtn]);
    bulkBar.hidden = !bulkOn;
    tableContainer.append(el('div', { class: 'approval-filters' }, [headFilter, ageFilter, sortOrder]), bulkBar);
    const cards = el('div', { class: 'approval-card-list' });
    tableContainer.appendChild(cards);
    const flagsFor = (r) => reviewFlags(r.record, allFund, today);
    const pickFor = (r, intent) => ({ request: r.record, signature: signatures?.get(r.record.id), action: bulkActionFor(actor, r.record, signatures?.get(r.record.id), intent) });
    let visibleRows = [];
    const updateBar = () => {
      const chosen = visibleRows.filter(r => selected.has(r.record.id));
      const sum = batchSummary(chosen.map(r => r.record));
      bulkInfo.textContent = chosen.length ? `${sum.count} selected · ${formatCurrency(sum.total)}` : 'Select requests to decide them together';
      approveBtn.disabled = !chosen.some(r => pickFor(r, 'approve').action);
      rejectBtn.disabled = !chosen.some(r => pickFor(r, 'reject').action);
      clearBtn.disabled = !chosen.length;
      cards.querySelectorAll('input.bulk-check').forEach(box => { box.checked = selected.has(box.value); });
    };
    async function runBulk(intent) {
      const picks = visibleRows.filter(r => selected.has(r.record.id)).map(r => pickFor(r, intent)).filter(p => p.action);
      if (!picks.length) return;
      const sum = batchSummary(picks.map(p => p.request));
      const skipped = selected.size - picks.length;
      const flagged = picks.filter(p => !isCleanForBulk(reviewFlags(p.request, allFund, today)));
      const verb = intent === 'reject' ? 'REJECT' : approveLabel.split(' ')[0].toUpperCase();
      const text = `${verb} ${sum.count} request(s), total ${formatCurrency(sum.total)}?\n\nEach is decided at its full requested amount.`
        + (flagged.length ? `\n\n${flagged.length} of them carry a warning (possible duplicate, incomplete beneficiary, or over ₦500,000): ${flagged.map(p => p.request.id).join(', ')}.` : '')
        + (skipped > 0 ? `\n\n${skipped} selected request(s) cannot take this action for you and will be left alone.` : '');
      if (!window.confirm(text)) return;
      const note = window.prompt(intent === 'reject' ? 'Reason for rejecting (required, applied to every request):' : 'Decision note for every request (optional):', '');
      if (note === null || (intent === 'reject' && !note.trim())) return;
      [approveBtn, rejectBtn, cleanBtn, clearBtn].forEach(b => { b.disabled = true; });
      bulkInfo.textContent = `Working on ${picks.length} request(s)…`;
      const result = await decideBatch(picks, note);
      window.alert(`${result.done.length} done.` + (result.failed.length ? `\n\n${result.failed.length} could not be saved:\n` + result.failed.map(f => `${f.id}: ${f.message}`).join('\n') : ''));
      refresh();
    }
    approveBtn.addEventListener('click', () => runBulk('approve'));
    rejectBtn.addEventListener('click', () => runBulk('reject'));
    clearBtn.addEventListener('click', () => { selected.clear(); updateBar(); });
    cleanBtn.addEventListener('click', () => {
      selected.clear();
      visibleRows.filter(r => r.collection === 'fundRequests' && pickFor(r, 'approve').action && isCleanForBulk(flagsFor(r))).forEach(r => selected.add(r.record.id));
      updateBar();
    });
    const draw = () => {
      const query = search.value.trim().toLowerCase();
      const minAge = Number(ageFilter.value) || 0;
      let visible = rows.filter(r => [r.summary,r.by,r.record.project,r.record.id].join(' ').toLowerCase().includes(query))
        .filter(r => !headFilter.value || (r.collection === 'fundRequests' && requestCategoryLabel(r.record) === headFilter.value))
        .filter(r => !minAge || (requestAgeDays(r.record, today) ?? 0) >= minAge);
      if (sortOrder.value === 'oldest') visible = [...visible].sort((a, b) => String(a.record.date || '').localeCompare(String(b.record.date || '')) || String(a.record.id).localeCompare(String(b.record.id), undefined, { numeric: true }));
      visibleRows = visible;
      for (const id of [...selected]) if (!visible.some(r => r.record.id === id)) selected.delete(id);
      cards.replaceChildren(...visible.map(r => {
        const signature=signatures?.get(r.record.id),fund=r.collection==='fundRequests';
        const activeReminder=fund?activeRequestReminder(r.record,signature,reminders?.get(r.record.id)):null;
        const incomplete=fund&&(!(r.record.items||[]).length||(r.record.items||[]).some(i=>!String(i.accountName||'').trim()||!String(i.accountNumber||'').trim()||!String(i.bankName||'').trim()));
        const breakdown = el('details', {class:'approval-card-details'}, [el('summary', {}, fund?'Full request, items & beneficiary':'View full request'),
          el('p', {}, r.summary),
          ...(r.record.items || []).map(item => {
            const basis=item.costBasis,supplier=requestItemSupplier(r.record,item);
            return el('p', {}, (item.description || 'Item') + ' — ' + (item.quantity ?? 1) + ' × ' + formatCurrency(item.rate ?? item.amount) + ' = ' + formatCurrency(item.amount)
              +(supplier?' · Supplier: '+supplier:'')+(basis?' · '+(basis.component||'Balance')+' · Incurred '+formatDate(basis.incurredDate)+' · '+basis.treatment+(basis.sourceRef?' · Linked to '+basis.sourceRef:'')+(basis.note?' · '+basis.note:'') : ''));
          }),
          fund?paymentCard(signatures&&!paymentAuthorization(r.record,signature).allowed?{...r.record,status:'Held'}:r.record):null,
          fund&&signatures?signatureSummary(r.record,signature):null,
        ]);
        const followup=el('details',{class:'approval-card-followup'},[el('summary',{},'Reminders & clarification'),
          fund?requestReminderPanel(r.record,signature,reminders?.get(r.record.id),refresh,!!reminders):null,
          fund&&r.record.status==='Pending'?el('button',{type:'button',class:'btn btn-ghost btn-sm',onClick:async()=>{
            const message=window.prompt('What should the requester clarify?'); if(!message?.trim())return;
            try{const updated=await store.update('fundRequests',r.record.id,{approvalNote:'Clarification requested: '+message.trim()});await notifyFundRequestDecision(updated,employeeName(getCurrentUserId()));refresh();}
            catch(error){window.alert(error.message||'Could not send clarification.');}
          }},'Ask for clarification'):null,
        ]);
        return el('article', { class: 'approval-request-card' }, [
          el('header',{class:'approval-card-heading'},[el('strong',{},r.type+' · '+r.record.id),el('h3',{},r.amount===null?'':formatCurrency(r.amount))]),
          el('div',{class:'approval-card-meta'},[el('strong',{},r.by),el('span',{},r.record.project||'No project'),el('time',{},'Submitted '+formatRequestSubmission(r.record))]),
          fund?el('p',{class:'approval-card-category'},requestCategoryLabel(r.record)+(r.record.equipment?' · '+r.record.equipment:'')):null,
          el('div',{class:'approval-card-description'},[shortSummary(r.summary,140)]),
          fund&&signatures?compactSignatureStatus(r.record,signature):null,
          fund&&bulkOn&&(pickFor(r,'approve').action||pickFor(r,'reject').action)?el('label',{class:'bulk-select'},[(()=>{const box=el('input',{type:'checkbox',class:'bulk-check',value:r.record.id,'aria-label':'Select '+r.record.id});box.checked=selected.has(r.record.id);box.addEventListener('change',()=>{if(box.checked)selected.add(r.record.id);else selected.delete(r.record.id);updateBar();});return box;})(),' Select for bulk action']):null,
          fund&&(requestAgeDays(r.record,today)??0)>=14?el('p',{class:'approval-card-age'},'Waiting '+requestAgeDays(r.record,today)+' days'):null,
          fund&&findDuplicateRequests(r.record,store.get('fundRequests').filter(other=>other.id!==r.record.id)).length?el('p',{class:'approval-card-alert'},'Possible duplicate — review related requests before deciding.'):null,
          incomplete?el('p',{class:'approval-card-alert'},'Beneficiary details incomplete — review before approval.'):null,
          activeReminder?el('p',{class:'approval-card-alert'},(activeReminder.kind==='payment'?'Payment':'Approval')+' reminder · existing request'):null,
          r.record.approvalNote?el('p',{class:'approval-card-feedback'},'Latest feedback: '+r.record.approvalNote):null,
          breakdown,
          fund?followup:null,
          el('footer',{class:'approval-card-footer'},[fund&&signatures?signatureActions(r.record,signature,()=>{if(['Approved','Partially Approved'].includes(store.find('fundRequests',r.record.id)?.status))signatureView.value='payments';return refresh();},()=>editRequest(r.record),{compact:true}):decisionButtons({onApprove:()=>decide(r,'Approved'),onReject:()=>decide(r,'Rejected'),onEdit:fund&&canDecideFundRequests()?()=>editRequest(r.record):null})]),
        ]);
      }));
      if (!visible.length) cards.appendChild(el('p', {}, 'No requests awaiting your decision.'));
      updateBar();
    };
    search.addEventListener('input', draw); [headFilter, ageFilter, sortOrder].forEach(c => c.addEventListener('change', draw)); draw();

  }

  refresh();
}

