import { getCurrentUser } from '../session.js';
import { canRequestOperatorAllowance } from '../roleAccess.js';
import { sectionHeader } from '../ui.js';
import { supabase } from '../supabaseClient.js';
import { el, formatDate, formatCurrency } from '../utils.js';
import { statCard, renderTable } from '../ui.js';
import { allowanceClaimBlock, allowanceClaimStatus, allowanceLedgerRows } from '../allowanceClaims.js';
import { attachBeneficiarySuggestions } from '../beneficiarySuggestions.js';
import { permittedBeneficiaryHistory } from '../beneficiaryAccountAccess.js';

const cardStyle='padding:20px;margin:16px 0;border:1px solid var(--border);border-radius:12px;overflow-wrap:anywhere';
async function rpc(name,args){try{return await supabase.rpc(name,args);}catch(error){return {data:null,error};}}
export async function renderMyAllowanceCycles(container,employee,{requestFor=false}={}) {
  const host=el('section',{class:'allowance-cycles','aria-label':requestFor?'Operator allowance request':'My operator allowance'});container.appendChild(host);
  let current=null,sequence=0,token=crypto.randomUUID();
  let beneficiary=null;
  async function load(end=null,notice='') {
    const seq=++sequence;host.replaceChildren(el('p',{role:'status'},'Loading your allowance…'));
    const result=await rpc(requestFor?'erp_operator_allowance_request_preview':'erp_my_allowance_cycles',requestFor?{p_employee:employee.id,p_end:end}:{p_end:end});
    if(seq!==sequence)return;
    if(result.error||!result.data||result.data.employeeId!==employee.id){
      const setup=result.error?.code==='PGRST202';
      host.replaceChildren(el('p',{class:'backup-warning',role:'alert'},setup
        ? 'Allowance requests are awaiting database setup by your administrator. No claim has been submitted.'
        : 'Your allowance could not be loaded. Refresh or contact Accounts. No new claim was submitted.'),
        el('button',{type:'button',class:'btn btn-ghost',onClick:()=>load(end)},'Retry'));return;
    }
    current=result.data;token=crypto.randomUUID();
    if(!beneficiary&&current.beneficiary)beneficiary=current.beneficiary;
    const state=current;host.replaceChildren();
    if(notice)host.appendChild(el('p',{class:'backup-success',role:'status'},notice));
    const endInput=el('input',{type:'date',value:state.through,max:state.latestCompletedDate||state.through,'aria-label':'Claim earnings through'});
    const refresh=el('button',{type:'button',class:'btn btn-ghost',onClick:()=>load(endInput.value)},'Refresh balance');
    endInput.addEventListener('change',()=>load(endInput.value));
    host.appendChild(el('div',{class:'filter-bar'},[el('label',{class:'field'},[el('span',{},'Earnings through (completed day)'),endInput]),refresh]));
    host.appendChild(el('p',{},'Current cycle starts '+formatDate(state.cycleStart)+'. Payments are updated through today.'));
    host.appendChild(el('div',{class:'stats-grid allowance-cycle-summary'},[
      statCard({label:'Earlier claims unpaid · B/F',value:formatCurrency(state.broughtForward)}),
      statCard({label:'Earned this cycle',value:formatCurrency(state.cycleEarned)}),
      statCard({label:'Payments this cycle',value:formatCurrency(state.cyclePaid)}),
      statCard({label:'Total allowance outstanding',value:formatCurrency(state.outstanding)}),
      statCard({label:requestFor?'Available for a new request':'Not yet requested',value:formatCurrency(state.claimable),tone:'good'})]));
    host.appendChild(el('p',{class:'section-subtitle'},'Earlier unpaid claims stay as B/F and are excluded from a new request. Trekking, maintenance, repair testing and idling earn no allowance. Work not yet covered by approved payroll is an estimate for approval. A request does not mean payment.'));
    if(requestFor&&state.canRequest===true){
    const block=allowanceClaimBlock(state);
    const request=el('button',{type:'button',class:'btn btn-primary'},'Request outstanding allowance');request.disabled=!!block;
    const preview=el('div');
    request.style.opacity=block?'0.55':'1';
    host.appendChild(el('div',{class:'card allowance-request-card'},[el('h3',{},state.cycleStart>state.through?'Next allowance cycle':'Request '+formatCurrency(state.claimable)),
      el('p',{},state.cycleStart>state.through?'Starts '+formatDate(state.cycleStart):formatDate(state.cycleStart)+' – '+formatDate(state.through)),block?el('p',{role:'status'},block):null,request,preview]));
    request.addEventListener('click',()=>{
      request.disabled=true;
      const form=el('form',{class:'allowance-beneficiary-form'});
      const reviewer=getCurrentUser()?.id;
      const name=el('input',{required:true,minlength:3,maxlength:120,value:beneficiary?.name||employee.name||'',autocomplete:'name'});
      const account=el('input',{required:true,pattern:'[0-9]{10}',inputmode:'numeric',maxlength:10,value:beneficiary?.number||'',autocomplete:'off'});
      const bank=el('input',{required:true,minlength:2,maxlength:120,value:beneficiary?.bank||'',autocomplete:'off'});
      const reviewed=el('input',{type:'checkbox',required:true,'aria-label':'I have cross-checked this allowance request'});
      const confirm=el('button',{type:'submit',class:'btn btn-primary'},'Submit '+formatCurrency(state.claimable)+' request');
      const cancel=el('button',{type:'button',class:'btn btn-ghost',onClick:()=>{preview.replaceChildren();request.disabled=false;}},'Cancel');
      const message=el('p',{role:'status'});
      form.append(el('strong',{},'Review operator payment details'),el('p',{},'The amount and period are calculated automatically. Confirm the operator’s bank details; Accounts will verify them before payment.'),
        el('label',{class:'field'},['Account name',name]),
        attachBeneficiarySuggestions({name,number:account,bank,history:async()=>{
          const previous=beneficiary ? [{items:[{accountName:beneficiary.name,accountNumber:beneficiary.number,bankName:beneficiary.bank}]}] : [];
          try{return [...await permittedBeneficiaryHistory(),...previous];}
          catch(error){if(getCurrentUser()?.id===reviewer&&previous.length)return previous;throw error;}
        }}),
        el('label',{class:'field'},['10-digit account number',account]),el('label',{class:'field'},['Bank',bank]),
        el('label',{class:'allowance-review-confirm'},[reviewed,el('span',{},'I have cross-checked the work hours, earnings, recorded payments and outstanding balance for this period. Earlier requested amounts are excluded.')]),
        el('div',{class:'filter-bar'},[confirm,cancel]),message);
      preview.replaceChildren(form);name.focus();
      let busy=false;
      form.addEventListener('submit',async event=>{
        event.preventDefault();if(busy||!form.reportValidity())return;busy=true;
        confirm.disabled=true;cancel.disabled=true;endInput.disabled=true;refresh.disabled=true;
        message.textContent='Submitting…';
        beneficiary={name:name.value.trim(),number:account.value.trim(),bank:bank.value.trim()};
        const saved=await rpc('submit_operator_allowance_claim',{p_employee:employee.id,p_end:state.through,p_version:state.version,p_token:token,
          p_account_name:beneficiary.name,p_account_number:beneficiary.number,p_bank_name:beneficiary.bank});
        if(saved.error){busy=false;message.textContent='Submission not confirmed. '+(saved.error.message||'Check your connection and retry; the same submission token prevents a duplicate.');confirm.disabled=false;cancel.disabled=false;endInput.disabled=false;refresh.disabled=false;return;}
        await load(null,saved.data.requestId+' submitted for '+formatCurrency(saved.data.amount)+'. Your next cycle has started; this unpaid claim is carried forward.');
      });
    });
    }else{host.appendChild(el('p',{class:'section-subtitle'},'View only. Your supervisor, HR, Olumide or Gladness can submit an allowance request for you.'));}
    const claims=el('div');host.append(el('h3',{},requestFor?'Requests for '+employee.name:'Allowance requests for me'),claims);
    renderTable(claims,{tableClass:'allowance-claims-table',mobileColumns:['requestId','amount','paid','status'],columns:[{key:'requestId',label:'Request'},{key:'from',label:'From',render:r=>formatDate(r.from)},
      {key:'to',label:'Through',render:r=>formatDate(r.to)},{key:'amount',label:'Requested',render:r=>formatCurrency(r.amount)},
      {key:'paid',label:'Paid',render:r=>formatCurrency(r.paid)},{key:'status',label:'Status',wrap:true,render:allowanceClaimStatus}],
      rows:state.claims,emptyText:'No allowance claims have been submitted.'});
    const ledger=el('div');const rows=allowanceLedgerRows(state.rows);
    const print=el('button',{type:'button',class:'btn btn-ghost',onClick:()=>printAllowance(employee.name,rows,state)},'Print / Save PDF');
    host.appendChild(el('details',{class:'allowance-ledger-panel'},[el('summary',{},'Allowance statement and payments'),print,ledger]));
    renderTable(ledger,{tableClass:'allowance-ledger-table',mobileColumns:['date','earned','paid','balance'],columns:[{key:'date',label:'Date',render:r=>formatDate(r.date)},{key:'kind',label:'Entry',wrap:true},
      {key:'opening',label:'Opening B/F',render:r=>Number(r.opening)?formatCurrency(r.opening):'—'},
      {key:'earned',label:'Earned',render:r=>formatCurrency(r.earned)},{key:'paid',label:'Paid',render:r=>formatCurrency(r.paid)},
      {key:'balance',label:'Running balance',render:r=>formatCurrency(r.balance)}],rows});
  }
  await load();
}
function printAllowance(name,rows,state){
  const win=window.open('','_blank');if(!win){window.alert('Allow pop-ups to print your statement.');return;}
  win.opener=null;
  const doc=win.document;doc.title='Operator allowance statement';
  const style=doc.createElement('style');style.textContent=':root{color-scheme:light}html,body{background:#fff}body{font:14px Arial;margin:28px;color:#17251c}table{width:100%;border-collapse:collapse}th,td{border:1px solid #ccc;padding:8px;text-align:right}th:first-child,td:first-child{text-align:left}th{background:#176137;color:white}@page{size:A4;margin:14mm}';doc.head.appendChild(style);
  const heading=doc.createElement('h2');heading.textContent=name+' — Operator allowance statement';doc.body.appendChild(heading);
  const subtitle=doc.createElement('p');subtitle.textContent='Earnings through '+formatDate(state.through)+' · payments through today · outstanding '+formatCurrency(state.outstanding);doc.body.appendChild(subtitle);
  const table=doc.createElement('table');
  const header=table.createTHead().insertRow();['Date','Opening B/F','Allowance earned','Payment made','Running balance'].forEach(t=>{const th=doc.createElement('th');th.textContent=t;header.appendChild(th);});
  const body=table.createTBody();rows.forEach(r=>{const tr=body.insertRow();[formatDate(r.date),Number(r.opening)?formatCurrency(r.opening):'—',formatCurrency(r.earned),formatCurrency(r.paid),formatCurrency(r.balance)].forEach(t=>{tr.insertCell().textContent=t;});});doc.body.appendChild(table);win.print();
}

// Only finance users can call this RPC. Releasing is not an approval/payment:
// it preserves rejection/history and allows corrected, unclaimed liability.
export async function renderAllowanceClaimReview(container){
  const host=el('details',{style:cardStyle},[el('summary',{},'Operator allowance claim corrections')]);container.appendChild(host);
  const body=el('div');host.appendChild(body);let loaded=false;
  host.addEventListener('toggle',async()=>{if(!host.open||loaded)return;loaded=true;await refresh();});
  async function refresh(){
    body.replaceChildren(el('p',{role:'status'},'Loading claims…'));
    const result=await rpc('review_operator_allowance_claims');
    if(result.error){body.replaceChildren(el('p',{},'Claim review is unavailable until the allowance-cycle database setup is installed.'));return;}
    body.replaceChildren(el('p',{},'Approve, reject or pay in Fund Requests. Release only a rejected, wholly unpaid claim for a corrected submission. Earlier paid/part-paid claims stay reserved for Accounts review.'));
    for(const claim of result.data||[]){
      const row=el('div',{style:'padding:12px 0;border-bottom:1px solid var(--border)'},[el('strong',{},claim.requestId+' · '+claim.name),el('p',{},formatDate(claim.from)+' – '+formatDate(claim.to)+' · '+formatCurrency(claim.amount)+' · '+(claim.released?'Released':claim.status))]);body.appendChild(row);
      if(claim.status==='Rejected'&&!claim.released){
        const reason=el('input',{placeholder:'Reason for correction (at least 10 characters)','aria-label':'Release reason for '+claim.requestId});
        const message=el('p',{role:'status'});
        const button=el('button',{type:'button',class:'btn btn-ghost'},'Release for correction');
        button.addEventListener('click',async()=>{if(reason.value.trim().length<10){message.textContent='Enter a clear reason of at least 10 characters.';return;}button.disabled=true;
          const result=await rpc('release_operator_allowance_claim',{p_claim:claim.id,p_reason:reason.value.trim()});
          if(result.error){message.textContent=result.error.message;button.disabled=false;}else await refresh();});row.append(reason,button,message);
      }
    }
  }
}


export async function renderOperatorAllowanceRequests(container){
  const page=el('section',{class:'allowance-requests-page'});container.replaceChildren(page);container=page;
  container.replaceChildren(sectionHeader('Operator Allowances','Review an operator’s balance and submit the unrequested allowance. Earlier unpaid claims remain B/F.'));
  if(!canRequestOperatorAllowance(getCurrentUser())){container.appendChild(el('p',{role:'alert'},'Only supervisors, HR, Olumide and the designated Gladness account can request operator allowances.'));return;}
  const status=el('p',{role:'status'},'Loading operators…');container.appendChild(status);
  const result=await rpc('erp_allowance_request_operators');
  if(result.error){status.textContent='Allowance requests need the updated database setup. Contact your administrator.';return;}
  const operators=result.data||[];status.textContent=operators.length?'Choose an operator. Supervisors see only operators in their permitted projects.':'No eligible operators are assigned to your projects. Ask HR to check assignments.';
  const project=el('select',{'aria-label':'Operator project'},[el('option',{value:''},'All my permitted projects'),...[...new Set(operators.map(e=>e.project||''))].sort().map(p=>el('option',{value:p},p||'Unassigned'))]);
  const selector=el('select',{'aria-label':'Operator'});const body=el('div');
  function options(){selector.replaceChildren(el('option',{value:''},'Select operator'),...operators.filter(e=>!project.value||e.project===project.value).map(e=>el('option',{value:e.id},e.name+' · '+(e.project||'Unassigned'))));body.replaceChildren();}
  project.addEventListener('change',options);selector.addEventListener('change',()=>{body.replaceChildren();const employee=operators.find(e=>e.id===selector.value);if(employee)renderMyAllowanceCycles(body,employee,{requestFor:true});});
  options();container.append(el('div',{class:'filter-bar'},[el('label',{class:'field'},['Project',project]),el('label',{class:'field'},['Operator',selector])]),body);
}
