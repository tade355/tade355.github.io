import { openModal } from './ui.js';
import { todayISOString } from './dateUtils.js';
import { remainingAuthorizedPayment, canConfirmApproverPayment, validateCompletedPayment } from './fundSignatureRules.js';
export { canConfirmApproverPayment };
import { supabase } from './supabaseClient.js';
import { store } from './store.js';
import { getCurrentUserId, getCurrentTier } from './session.js';
import { el, formatCurrency } from './utils.js';
import { paymentAuthorization, awaitingSignature, canEditRequestBeforeApproval, canRejectFundRequestAsCOO } from './fundSignatureRules.js';
export { paymentAuthorization, awaitingSignature, canEditRequestBeforeApproval, canRejectFundRequestAsCOO };

const missing = error => ['PGRST202','42883'].includes(error?.code);
export async function loadSignatureStates() {
  const { data, error } = await supabase.rpc('fund_request_signature_states');
  if (error) { if (missing(error)) return null; throw new Error(error.message); }
  return new Map((data || []).map(s => [s.request_id, s]));
}
const when = value => value ? new Date(value).toLocaleString('en-GB',{timeZone:'Africa/Lagos'})+' WAT' : '';
const person = id => store.find('employees',id)?.name || id || '';
export function signatureSummary(request, signature) {
  if (!signature) return el('p',{},'A/B signatures are not yet activated.');
  return el('div',{class:'signature-summary'},[
    el('p',{},(signature.b_status==='Legacy'?'Historical authorization · ':'B · ')+signature.b_status+(signature.b_by ? ' · '+person(signature.b_by)+' · '+when(signature.b_at) : '')),
    el('p',{},'A · '+signature.a_status+(signature.a_by ? ' · '+person(signature.a_by)+' · '+when(signature.a_at) : '')),
    el('p',{},'Payment · '+paymentAuthorization(request,signature).reason+' · Paid '+formatCurrency(request.paidAmount||0)),
    signature.note ? el('p',{},'Decision note: '+signature.note) : null,
  ]);
}
export async function decideSignature(request, signature, action) {
  if (!signature || (signature.current_updated_at && new Date(signature.current_updated_at).getTime() !== new Date(request.updatedAt).getTime())) {
    throw new Error('This request changed. Refresh and review its current details first.');
  }
  let amount = signature.authorized_amount ?? (request.items||[]).reduce((sum,i)=>sum+Number(i.amount||0),0);
  if (['recommend','approve'].includes(action) && (request.status === 'Pending' || (request.status==='Rejected' && signature.b_status==='Rejected' && action==='approve'))) {
    const typed=window.prompt('Requested '+formatCurrency(amount)+'\nAmount '+(action==='recommend'?'recommended':'approved')+' for payment:',String(amount));
    if(typed===null)return false;
    amount=Number(typed);
    if(!Number.isFinite(amount)||amount<=0)throw new Error('Enter a positive amount.');
  }
  const requiresReason=['hold','reject','reject_b','reopen'].includes(action) || (action==='approve' && request.status==='Rejected' && signature.b_status==='Rejected');
  const note=window.prompt(requiresReason?'Reason (required):':'Decision note (optional):','');
  if(note===null)return false;
  if(requiresReason&&!note.trim())throw new Error('A reason is required.');
  const {error}=await supabase.rpc('decide_fund_request_signature',{
    p_id:request.id,p_action:action,p_amount:amount,p_note:note.trim(),
    p_hash:signature.current_hash,p_revision:signature.revision,
  });
  if(error)throw new Error(error.message);
  await store.refreshCollection('fundRequests');
  return true;
}
export function signatureActions(request, signature, onRefresh, onEdit = null, {compact=false}={}) {
  const actor=getCurrentUserId(), buttons=[];
  const labels={'B · Recommend for payment':'B · Recommend','A · Approve for payment':'A · Approve','A · Override rejection and approve':'A · Override & approve','A · Hold further payment':'Hold','A · Cancel authorization':'Cancel approval','Return for correction':'Return'};
  const add=(label,action,primary=false)=>buttons.push(el('button',{type:'button',class:primary?'btn btn-primary btn-sm':'btn btn-ghost btn-sm',onClick:async(event)=>{
    const button=event.currentTarget;button.disabled=true;
    try{if(await decideSignature(request,signature,action))await onRefresh();}
    catch(error){window.alert(error.message);}finally{button.disabled=false;}
  },...(compact?{'aria-label':label,title:label}:{})},compact?(labels[label]||label):label));
  if(actor==='EMP-26' && awaitingSignature(request,signature,actor))add('B · Recommend for payment','recommend',true);
  if(canRejectFundRequestAsCOO(request,signature,actor))add('Reject','reject_b');
  if(actor==='EMP-28'){
    if(signature?.a_status!=='Approved' && (request.status!=='Rejected' || (signature?.b_status==='Rejected' && signature?.a_status==='Pending')))add(signature?.b_status==='Rejected' && request.status==='Rejected'?'A · Override rejection and approve':'A · Approve for payment','approve',true);
    if(signature?.a_status!=='Held')add('A · Hold further payment','hold');
    if(signature?.a_status!=='Rejected')add('A · Cancel authorization','reject');
  }
  if(['EMP-26','EMP-28'].includes(actor)&&request.status!=='Paid'&&!Number(request.paidAmount||0)
    &&(actor==='EMP-28'||signature?.a_status==='Pending')&&request.status!=='Pending')add('Return for correction','reopen');
  if(onEdit && canEditRequestBeforeApproval(request,signature,actor))buttons.push(el('button',{type:'button',class:'btn btn-ghost btn-sm',onClick:onEdit},'Edit'));
  if(canConfirmApproverPayment(request,signature,actor))buttons.push(el('button',{
    type:'button',class:'btn btn-primary btn-sm',...(compact?{'aria-label':'Confirm payment made',title:'Confirm payment made'}:{}),onClick:async(event)=>{
      const button=event.currentTarget;button.disabled=true;
      try{await openSignedPaymentForm(request,onRefresh);}catch(error){window.alert(error.message);}finally{button.disabled=false;}
    },
  },compact?'Confirm paid':'Confirm payment made'));
  const history=el('details',{},[el('summary',{},'Signature history')]);
  history.addEventListener('toggle',async()=>{
    if(!history.open||history.dataset.loaded)return;
    const {data,error}=await supabase.from('fund_request_signature_events').select('action,actor,note,amount,acted_at').eq('request_id',request.id).order('acted_at',{ascending:false}).limit(100);
    if(error){history.appendChild(el('p',{},'History unavailable: '+error.message));return;}
    history.dataset.loaded='true';
    history.append(...(data?.length?data.map(e=>el('p',{},when(e.acted_at)+' · '+person(e.actor)+' · '+e.action+(e.amount!=null?' · '+formatCurrency(e.amount):'')+(e.note?' · '+e.note:''))):[el('p',{},'No new A/B decisions yet. Earlier approval history is retained separately.')]));
  });
  return el('div',{class:compact?'compact-signature-actions':''},[el('div',{class:'row-actions'},buttons),history]);
}
export async function recordSignaturePayment(request, data, token) {
  const {error}=await supabase.rpc('record_signed_fund_request_payment',{
    p_id:request.id,p_amount:Number(data.amount),p_date:data.paidAt,p_reference:data.paymentReference,p_token:token,
  });
  if(error)throw new Error(error.message);
  await Promise.all([store.refreshCollection('fundRequests'),store.refreshCollection('fundRequestPayments')]);
}


// Records an already completed transfer through the same atomic ledger as Accounts.
export async function openSignedPaymentForm(request, onSaved = () => {}) {
  if(!['Admin','Accounts'].includes(getCurrentTier()))throw new Error('Payment recording access is required.');
  await store.refreshCollection('fundRequests');
  const states=await loadSignatureStates();
  const current=store.find('fundRequests',request.id), signature=states?.get(request.id);
  if(!current||!paymentAuthorization(current,signature).allowed)throw new Error('Refresh and confirm that this request is still authorized for payment.');
  const due=remainingAuthorizedPayment(current,signature);
  if(!(due>0))throw new Error('This request has no remaining authorized balance.');
  const recipient=current.items?.[0]||{};
  if(!recipient.accountNumber||!recipient.bankName)throw new Error('Recipient bank details are incomplete. Resolve these before recording payment.');
  const token=crypto.randomUUID();
  openModal({title:'Record payment already made · '+current.id,paymentAccounts:{history:[{...current,items:[recipient]}],initialName:recipient.accountName,approved:true},fields:[
    {name:'amount',label:'Amount actually paid (NGN)',type:'number',min:0,step:'0.01',required:true},
    {name:'paidAt',label:'Actual payment date',type:'date',required:true},
    {name:'paymentReference',label:'Transfer / receipt reference',required:true},
    {name:'paymentConfirmed',label:'This records a completed payment; it does not transfer money',type:'select',required:true,options:[
      {value:'',label:'— Confirm payment —'},{value:'yes',label:'Yes, payment has already been made'},
    ]},
  ],initial:{amount:due,paidAt:todayISOString(),paymentConfirmed:''},submitLabel:'Confirm payment recorded',onSubmit:async data=>{
    await store.refreshCollection('fundRequests');
    const latestStates=await loadSignatureStates();
    const latest=store.find('fundRequests',current.id);
    if(!latest)throw new Error('Request no longer available. Refresh first.');
    const error=validateCompletedPayment(latest,latestStates?.get(current.id),data,todayISOString());
    if(error)throw new Error(error);
    await recordSignaturePayment(latest,{...data,paymentReference:data.paymentReference.trim()},token);
    await onSaved();
  }});
}
