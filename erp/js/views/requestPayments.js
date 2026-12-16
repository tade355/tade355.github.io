import { loadRequestReminders, requestReminderPanel } from '../requestReminders.js';
import { formatRequestSubmission,activeRequestReminder } from '../requestReminderRules.js';
import { loadSignatureStates, signatureSummary, paymentAuthorization, recordSignaturePayment, openSignedPaymentForm } from '../fundSignatures.js';
import { renderAllowanceClaimReview } from './operatorAllowanceClaims.js';
import { store } from '../store.js';
import { el, formatCurrency, formatDate } from '../utils.js';
import { openModal } from '../ui.js';
import { getCurrentTier, filterFundRequests } from '../session.js';
import { paymentCard,compactSignatureStatus } from './approvals.js';
import {requestCategoryLabel} from '../requestCostClassification.js';
import { todayISOString, requestSubmissionDate } from '../dateUtils.js';
import { supabase } from '../supabaseClient.js';
import { fetchAllPages } from '../storeHelpers.js';
import { approvalTimesByRequest, groupApprovedPayments } from '../approvalQueue.js';
import { notifyFundRequestDecision } from '../notifications.js';

export function renderRequestPayments(container) {
  container.replaceChildren();
  if (!['Admin','Accounts'].includes(getCurrentTier())) { container.appendChild(el('p', {}, 'Accounts access is required.')); return; }
  renderAllowanceClaimReview(container);
  const search = el('input', {class:'approval-search',type:'search',placeholder:'Search approved requests…','aria-label':'Search payments'});
  const cards = el('div',{class:'request-payment-queues'});
  const historyStatus = el('p', { role: 'status' }, 'Loading approval dates…');
  container.append(el('p', {}, 'Newest submissions first · grouped by submission date in Nigeria time. Payment reminders appear first in a separate group.'), search, historyStatus, cards);
  let signatures;
  let signatureError = '';
  let reminders;
  let approvalTimes = new Map();
  const expanded = new Map();
  const approvalDateText = value => new Date(value).toLocaleString('en-GB', { timeZone: 'Africa/Lagos', day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
  async function loadApprovalHistory() {
    try {
      signatures=await loadSignatureStates(); signatureError='';
      try { reminders=await loadRequestReminders(); } catch { reminders=null; }
      const audit = await fetchAllPages(async (from, to) => {
        const { data, error } = await supabase.from('fund_request_approval_audit')
          .select('id,request_id,to_status,acted_at').in('to_status', ['Approved', 'Partially Approved'])
          .order('acted_at', { ascending: false }).order('id').range(from, to);
        if (error) throw error;
        return data || [];
      });
      approvalTimes = approvalTimesByRequest(audit);
      historyStatus.textContent = '';
    } catch(error) {
      signatureError=error.message;
      historyStatus.replaceChildren(el('span', {}, 'Approval dates could not be loaded. Undated approvals are listed under Older. '),
        el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onClick: loadApprovalHistory }, 'Retry'));
    }
    refresh();
  }
  function refresh() {
    const q=search.value.trim().toLowerCase();
    const rows=filterFundRequests(store.get('fundRequests')).filter(r=>['Approved','Partially Approved'].includes(r.status))
      .filter(r=>[r.id,r.description,r.project].join(' ').toLowerCase().includes(q));
    const renderCard = r => {
      const total=(r.items||[]).reduce((s,i)=>s+Number(i.amount||0),0);
      const approved=Number(r.approvedAmount??total);
      const paid=Number(r.paidAmount||0);
      const due=Math.max(0,approved-paid);
      const recipient=r.items?.[0]||{};
      const signature=signatures?.get(r.id),activeReminder=activeRequestReminder(r,signature,reminders?.get(r.id));
      const incomplete=!(r.items||[]).length||(r.items||[]).some(i=>!i.accountName||!i.accountNumber||!i.bankName);
      return el('article',{class:'approval-request-card request-payment-card','data-request-id':r.id},[
        el('header',{class:'approval-card-heading'},[el('strong',{},'Payment · '+r.id),el('div',{class:'payment-due'},[el('h3',{},formatCurrency(due)),el('small',{},'Remaining to pay')])]),
        el('div',{class:'approval-card-meta'},[el('strong',{},store.find('employees',r.submittedBy)?.name||r.submittedBy||'Requester not recorded'),el('span',{},r.project||'No project'),el('time',{},'Submitted '+formatRequestSubmission(r))]),
        el('p',{class:'approval-card-category'},requestCategoryLabel(r)+(r.equipment?' · '+r.equipment:'')),
        el('div',{class:'approval-card-description'},[el('span',{class:'request-summary',title:r.description||''},r.description||'Fund request')]),
        el('dl',{class:'payment-card-amounts'},[['Requested',total],['Approved',approved],['Recorded paid',paid]].map(([label,value])=>el('div',{},[el('dt',{},label),el('dd',{},formatCurrency(value))]))),
        signatures?compactSignatureStatus(r,signature,{showPaid:false}):el('p',{class:'approval-card-alert'},signatureError?'Signature status unavailable — refresh before payment.':'A/B signature setup pending.'),
        incomplete?el('p',{class:'approval-card-alert'},'Beneficiary details incomplete — review before payment.'):null,
        activeReminder?el('p',{class:'approval-card-alert'},'Payment reminder · existing request'):null,
        r.approvalNote?el('p',{class:'approval-card-feedback'},'Approval note: '+r.approvalNote):null,
        el('details',{class:'approval-card-details'},[el('summary',{},'Full request, items & beneficiary'),el('p',{},r.description||'Fund request'),
          el('p',{},r.queueApprovedAt?'Authorized '+approvalDateText(r.queueApprovedAt)+' WAT':'Approval date unavailable'),
          ...(r.items||[]).map(i=>el('p',{},i.description+' — '+formatCurrency(i.amount))),
          paymentCard(signatures&&!paymentAuthorization(r,signature).allowed?{...r,status:'Held'}:r),signatures?signatureSummary(r,signature):null]),
        el('details',{class:'approval-card-followup'},[el('summary',{},'Payment reminders'),requestReminderPanel(r,signature,reminders?.get(r.id),loadApprovalHistory,!!reminders)]),
        el('footer',{class:'approval-card-footer'},[el('button',{type:'button',class:'btn btn-primary',...((!!signatureError || signatures && !paymentAuthorization(r,signatures.get(r.id)).allowed)?{disabled:true}:{}),onClick:()=>{
          if(signatures){openSignedPaymentForm(r,loadApprovalHistory).catch(error=>window.alert(error.message));return;}
          const token=crypto.randomUUID();
          if(!recipient.accountNumber||!recipient.bankName){window.alert('Recipient bank details are incomplete. Resolve these before payment.');return;}
          openModal({title:'Record completed payment · '+r.id,paymentAccounts:{history:[{...r,items:[recipient]}],initialName:recipient.accountName,approved:true},fields:[
            {name:'amount',label:'Amount actually transferred (₦)',type:'number',min:0,required:true},
            {name:'paidAt',label:'Payment date',type:'date',required:true},
            {name:'paymentReference',label:'Bank transfer reference / receipt reference',required:true},
          ],initial:{amount:due,paidAt:todayISOString()},submitLabel:'Confirm payment recorded',
          onSubmit:async(data)=>{
            if(signatureError)throw new Error('Refresh signature status before payment.');
            if(signatures){
              await recordSignaturePayment(r,data,token);
              await loadApprovalHistory();
              return;
            }
            const current=store.find('fundRequests',r.id);
            if(!current||!['Approved','Partially Approved'].includes(current.status)) throw new Error('This request has already changed. Refresh before recording payment.');
            const totalApproved=Number(current.approvedAmount??(current.items||[]).reduce((sum,item)=>sum+Number(item.amount||0),0));
            const previousPaid=Number(current.paidAmount||0);
            const amount=Number(data.amount);
            if(!Number.isFinite(amount)||amount<=0||amount>totalApproved-previousPaid+0.005) throw new Error('Enter a positive amount no greater than the remaining approved balance.');
            await store.add('fundRequestPayments',{requestId:r.id,date:data.paidAt,amount,reference:data.paymentReference,notes:'Payment recorded in Finance & Accounts'});
            const totalPaid=previousPaid+amount;
            const saved=await store.update('fundRequests',r.id,{
              status:totalPaid+0.005>=totalApproved?'Paid':'Approved',
              paidAt:data.paidAt,paidAmount:totalPaid,paymentReference:data.paymentReference,
            });
            notifyFundRequestDecision(saved,'Accounts').catch(()=>{});
            refresh();
          }});
        }},'Record payment made')]),
      ]);
    };
    cards.replaceChildren();
    const groups = groupApprovedPayments(rows, approvalTimes, new Date(), { sortBySubmission:true, signatures, reminders }).filter(group => group.rows.length);
    for (const group of groups) {
      const due = group.rows.reduce((sum, r) => {
        const total = (r.items || []).reduce((s, item) => s + Number(item.amount || 0), 0);
        return sum + Math.max(0, Number(r.approvedAmount ?? total) - Number(r.paidAmount || 0));
      }, 0);
      const open = q || (expanded.has(group.label) ? expanded.get(group.label) : group.label !== 'Older' || groups.length === 1);
      const section = el('details', { class: 'payment-age-group', ...(open ? { open: true } : {}) }, [
        el('summary', {class:'payment-group-heading'},[el('span',{},group.label+' · '+group.rows.length+' request(s)'),el('strong',{},formatCurrency(due)+' to pay')]),
        el('div', { class: 'approval-card-list' }, group.rows.map(renderCard)),
      ]);
      section.addEventListener('toggle', () => { if (!search.value.trim()) expanded.set(group.label, section.open); });
      cards.appendChild(section);
    }
    if(!rows.length)cards.appendChild(el('p',{},'No approved requests awaiting payment.'));
  }
  search.addEventListener('input',refresh);
  loadApprovalHistory();
}
