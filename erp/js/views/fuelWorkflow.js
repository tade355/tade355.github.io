import { compareRequestSubmissions, formatRequestSubmission } from '../requestReminderRules.js';
import { buildLogisticsRegister, LOGISTICS_COMPONENTS, validateCostBasis } from '../logisticsRegister.js';
import { selectableProjects, selectableMachines } from '../selectionOptions.js';
import { store } from '../store.js';
import { supabase } from '../supabaseClient.js';
import { IMPREST_COLUMNS, managerIsImprestEligible } from '../imprestWorkbook.js';
import { el, formatCurrency, formatDate } from '../utils.js';
import { openModal, openCustomModal, statusPill, renderTable } from '../ui.js';
import { getCurrentUser, getCurrentTier, filterByProject, filterFundRequests } from '../session.js';
import { todayISOString, addDays } from '../dateUtils.js';
import { FUEL_PURPOSES, lineBalance, workflowOutstanding, stationRelease } from '../fuelWorkflow.js';

const uuid = () => crypto.randomUUID();
export async function fuelCommand(id, action, payload, token = uuid()) {
  const { data, error } = await supabase.rpc('fuel_workflow_command',{p_id:id,p_action:action,p_payload:payload,p_token:token});
  if (error) throw new Error(error.code === 'PGRST202' ? 'Fuel workflow setup has not been enabled by the administrator yet.' : error.message);
  await Promise.all(['fuelWorkflows','fuelCreditCollections','fuelCreditPayments','dieselSiteDistributions','expenses'].map(k=>store.refreshCollection(k)));
  return data;
}
export function submitFuelPlan(data, onSaved) {
  const id='FP-'+uuid(); const token=uuid();
  openModal({title:'Submit fuel plan for approval',initial:{...data,expiresOn:data.supplyDate,supplyMethod:'Station credit'},
    fields:[
      {name:'station',label:'Station / stock custodian',required:true},
      {name:'collector',label:'Authorised collector / site custodian',required:true},
      {name:'supplyDate',label:'Supply date',type:'date',required:true},
      {name:'expiresOn',label:'Release valid until',type:'date',required:true},
      {name:'supplyMethod',label:'Supply method',type:'select',options:['Station credit','Immediate payment','Site stock'].map(x=>({value:x,label:x}))},
      {name:'note',label:'Manager explanation / adjustments',type:'textarea',required:true},
      {name:'duplicateReason',label:'If another request exists for this station and day, explain why another is needed',type:'textarea'},
    ],submitLabel:'Submit for COO approval',
    onSubmit:async values=>{await fuelCommand(id,'submit',{...data,...values,kind:'Fuel'},token);onSaved?.();}
  });
}
export function openEarlierCostForm(onSaved, record = null) {
  const managers = store.get('employees').filter(managerIsImprestEligible).sort((a,b)=>a.name.localeCompare(b.name));
  const legacyCategory = { 'Diesel transport':'Diesel Transport', 'Worker transport':'Staff Site Logistics', Maintenance:'Dozer Maintenance', Other:'MSc' };
  const id=record?.id||'COST-'+uuid();const token=uuid();
  const d=record?.data||{};
  const transportFieldsVisible = values => !!values.transportComponent || ['Diesel Transport','Staff Site Logistics','Local Transport'].includes(values.imprestCategory);
  openModal({title:record?'Edit Earlier Cost / Reimbursement Request':'Earlier Cost / Reimbursement Request',initial:{
    project:record?.project||d.project||'',incurredDate:d.incurredDate||todayISOString(),incurredTo:d.incurredTo||d.incurredDate||todayISOString(),category:d.category||'Other',equipment:d.equipment||'',costTargetType:d.costTargetType||'Project',costTargetName:d.costTargetName||'',
    costTreatment:d.costTreatment||'Incurred',transportComponent:LOGISTICS_COMPONENTS.includes(d.category)?d.category:d.category==='Worker transport'?'Staff transport':'',sourceRef:d.sourceRef||'',serviceRef:d.serviceRef||'',reconciliationNote:d.reconciliationNote||'',description:d.description||'',amount:d.amount||'',imprestManagerId:d.imprestManagerId||managers.find(person=>person.name===d.payee)?.id||'',imprestCategory:d.imprestCategory||legacyCategory[d.category]||'MSc',serviceProviders:d.serviceProviders||'',evidence:d.evidence||'',lateReason:d.lateReason||'',linkedFundRequestId:d.linkedFundRequestId||''
  },fields:[
    {name:'project',label:'Project',type:'select',required:true,options:selectableProjects(store.get('projects')).map(p=>({value:p.name,label:p.name}))},
    {name:'incurredDate',label:'Cost period start',type:'date',required:true},
    {name:'incurredTo',label:'Cost period end',type:'date',required:true},
    {name:'imprestCategory',label:'Imprest cost column',type:'select',required:true,options:IMPREST_COLUMNS.map(x=>({value:x,label:x}))},
    {name:'costTargetType',label:'Expense relates to',type:'select',required:true,options:['Project','Dozer','Vehicle','Errand'].map(value=>({value,label:value}))},
    {name:'costTargetName',label:'Vehicle name / errand / other reference (when applicable)'},
    {name:'equipment',label:'Dozer code (required for dozer costs)',type:'select',options:[{value:'',label:'— Not a dozer maintenance cost —'},...selectableMachines(store.get('inventory')).filter(i=>i.category==='Heavy Equipment').map(i=>({value:i.name,label:[i.assetCode||i.sku,i.name].filter(Boolean).join(' — ')}))]},
    {name:'transportComponent',label:'Transport component (for logistics only)',type:'select',options:[{value:'',label:'— Other type of cost —'},...LOGISTICS_COMPONENTS.map(value=>({value,label:value}))]},
    {name:'costTreatment',visibleWhen:transportFieldsVisible,label:'Logistics cost treatment',type:'select',options:[
      {value:'Incurred',label:'Actual cost incurred'},{value:'Additional',label:'Additional trip / separate cost'},
      {value:'Linked',label:'Pay an existing recorded cost'},{value:'Settlement',label:'Previous balance / settlement only'},
      {value:'Estimate',label:'Planned / estimate'}]},
    {name:'sourceRef',visibleWhen:v=>transportFieldsVisible(v)&&['Linked','Settlement'].includes(v.costTreatment),label:'Existing cost reference (from logistics register; for linked payments)'},
    {name:'serviceRef',visibleWhen:v=>transportFieldsVisible(v)&&v.costTreatment==='Additional',label:'Trip / receipt reference (required for an additional trip)'},
    {name:'reconciliationNote',visibleWhen:v=>transportFieldsVisible(v)&&['Additional','Settlement'].includes(v.costTreatment),label:'Reason for additional trip or balance',type:'textarea'},
    {name:'description',label:'Cost details (include each date, provider and amount)',type:'textarea',required:true},
    {name:'amount',label:'Accumulated amount owed (₦)',type:'number',min:0,required:true},
    {name:'imprestManagerId',label:'Site / maintenance manager receiving payment',type:'select',required:true,options:[{value:'',label:'— Select manager —'},...managers.map(person=>({value:person.id,label:person.name+' ('+person.role+')'}))]},
    {name:'serviceProviders',label:'Service providers the manager will pay (and amounts)',type:'textarea'},
    {name:'evidence',label:'Receipt / service reference',required:true},
    {name:'lateReason',label:'Reason for later submission',type:'textarea'},
    {name:'linkedFundRequestId',label:'Existing fund request for this same cost (leave blank if none)'},
  ],submitLabel:record?'Update reimbursement request':'Submit reimbursement request',onSubmit:async data=>{
    if(data.incurredTo<data.incurredDate) throw new Error('The cost period end cannot be before the start date.');
    const manager = managers.find(person=>person.id===data.imprestManagerId);
    if(!manager) throw new Error('Select an active site or maintenance manager.');
    data.payee = manager.name;
    data.category = data.imprestCategory==='Diesel Transport' ? 'Diesel transport'
      : ['Staff Site Logistics','Local Transport'].includes(data.imprestCategory) ? 'Worker transport'
      : ['Vehicle Maintenance','Dozer Maintenance'].includes(data.imprestCategory) ? 'Maintenance' : 'Other';
    if(data.transportComponent) data.category=data.transportComponent==='Staff transport'?'Worker transport':data.transportComponent;
    if(['Diesel transport','Worker transport','Bike fuel'].includes(data.category)) {
      const basis={component:data.category==='Worker transport'?'Staff transport':data.category,
        incurredDate:data.incurredDate,treatment:data.costTreatment,sourceRef:data.sourceRef,serviceRef:data.serviceRef,note:data.reconciliationNote};
      const problem=validateCostBasis(basis,todayISOString());if(problem)throw new Error(problem);
      if(data.incurredTo!==data.incurredDate)throw new Error('Enter transport for one service date. For several days use dated lines in the Fund Request form.');
      const context={fundRequests:filterFundRequests(store.get('fundRequests')),expenses:['Admin','Accounts'].includes(getCurrentTier())?store.get('expenses'):[],
        fuelWorkflows:store.get('fuelWorkflows').filter(r=>r.id!==id&&(['Admin','Accounts'].includes(getCurrentTier())||r.requestedBy===getCurrentUser().id)),inventory:store.get('inventory')};
      const existing=buildLogisticsRegister(context,data.project,data.incurredDate,data.incurredDate).rows
        .filter(r=>r.counted&&r.status==='Actual'&&r.component===basis.component);
      if(data.costTreatment==='Incurred'&&existing.length)throw new Error('This cost is already recorded. Link '+existing[0].ref+' or identify an additional trip.');
      if(data.costTreatment==='Additional'&&existing.some(r=>r.serviceRef&&r.serviceRef.trim().toLowerCase()===String(data.serviceRef||'').trim().toLowerCase()))
        throw new Error('This trip or receipt is already recorded. Link the existing cost instead.');
      if(data.costTreatment==='Linked'&&!existing.some(r=>r.ref===data.sourceRef))throw new Error('Choose a recorded cost matching this project, service date and component.');
    } else {
      delete data.costTreatment;delete data.sourceRef;delete data.serviceRef;delete data.reconciliationNote;
    }
    if((data.imprestCategory==='Dozer Maintenance'||data.costTargetType==='Dozer')&&!data.equipment) throw new Error('Select the dozer code for this reimbursement.');
    if(['Vehicle','Errand'].includes(data.costTargetType)&&!data.costTargetName?.trim()) throw new Error('Enter the vehicle or errand this cost relates to.');
    data.costTargetName = data.costTargetType==='Dozer' ? data.equipment : data.costTargetType==='Project' ? data.project : data.costTargetName.trim();
    if(record){
      const {error}=await supabase.rpc('update_earlier_cost_request',{p_id:id,p_payload:{...data,kind:'Cost'},p_token:token});
      if(error) throw new Error(error.code==='PGRST202'?'Reimbursement editing has not been enabled by the administrator yet.':error.message);
      await store.refreshCollection('fuelWorkflows');
    } else await fuelCommand(id,'submit',{...data,kind:'Cost'},token);
    onSaved?.();
  }});
}

function lineOptions(r) {return r.data.lines.map(l=>({value:l.id,label:l.product+(l.oilType?' · '+l.oilType:'')+' · '+l.purpose+' · '+(l.equipment||'Site') }));}
export function renderFuelWorkflow(container,{approvalsOnly=false,costsOnly=false,allowCreate=true}={}) {
  container.innerHTML='';
  const heading=el('h3',{},approvalsOnly?'Fuel plans and earlier costs awaiting review':costsOnly?'Earlier Cost / Reimbursement Requests':'Fuel requests, station releases and earlier costs');
  const controls=el('div',{class:'filter-bar'});
  const project=el('select',{'aria-label':'Workflow project'},[el('option',{value:''},'All permitted projects'),
    ...filterByProject(selectableProjects(store.get('projects')),'name').map(p=>el('option',{value:p.name},p.name))]);
  const state=el('select',{'aria-label':'Workflow status'},['Open requests','All statuses','Submitted','Reviewed','Approved','Partially Collected','Collected','Partially Paid','Paid','Rejected'].map(x=>el('option',{value:x},x)));
  const message=el('p',{role:'status',class:'section-subtitle'});
  const list=el('div',{class:'approval-card-list'});
  const reload=el('button',{class:'btn btn-ghost',type:'button',onClick:()=>load()},'Refresh workflow');
  controls.append(project,state,reload);
  if(!approvalsOnly&&allowCreate) controls.append(el('button',{class:'btn btn-primary',type:'button',onClick:()=>openEarlierCostForm(draw)},'+ Earlier Cost / Reimbursement Request'));
  container.append(heading,controls,message,list);
  async function load(){try{await store.refreshCollection('fuelWorkflows');draw();}catch(e){message.textContent=e.message;}}
  function button(label,fn){const b=el('button',{class:'btn btn-ghost btn-sm',type:'button',onClick:async()=>{b.disabled=true;try{await fn();}catch(e){message.textContent=e.message;}finally{b.disabled=false;}}},label);return b;}
  function approval(r){
    if(r.kind==='Cost') openModal({title:'Approve reported cost',initial:{amount:r.data.amount},fields:[
      {name:'amount',label:'Approved amount (₦)',type:'number',required:true,min:0},
      {name:'note',label:'COO comment',type:'textarea'}],submitLabel:'Approve',onSubmit:async p=>{await fuelCommand(r.id,'approve',p);draw();}});
    else openModal({title:'Approve fuel quantities',initial:Object.fromEntries(r.data.lines.map(l=>[l.id,l.quantity])),
      fields:[...r.data.lines.map(l=>({name:l.id,label:l.product+' · '+l.purpose+' (litres)',type:'number',min:0,required:true})),{name:'note',label:'COO comment',type:'textarea'}],
      submitLabel:'Approve fuel release',onSubmit:async p=>{const {note,...quantities}=p;await fuelCommand(r.id,'approve',{quantities,note});draw();}});
  }
  function collection(r){
    const token=uuid();
    openModal({title:'Confirm station collection and site receipt',initial:{date:todayISOString()},fields:[
      {name:'lineId',label:'Approved product / purpose',type:'select',options:lineOptions(r)},
      {name:'date',label:'Actual collection / delivery date',type:'date',required:true},
      {name:'quantity',label:'Litres actually collected / allocated',type:'number',min:0,required:true},
      {name:'delivered',label:'Litres received on site',type:'number',min:0,required:true},
      {name:'unitPrice',label:'Actual price (₦ per litre)',type:'number',min:0,required:true},
      {name:'reference',label:'Station receipt / waybill reference',required:true},
      {name:'note',label:'Receipt details / explanation of any quantity or price variance',type:'textarea'},
    ],submitLabel:'Confirm actual collection',onSubmit:async p=>{await fuelCommand(r.id,'collection',p,token);draw();}});
  }
  function issue(r){
    const token=uuid();
    openModal({title:'Record fuel / oil issued',initial:{date:todayISOString()},fields:[
      {name:'lineId',label:'Approved product / purpose',type:'select',options:lineOptions(r)},
      {name:'date',label:'Actual usage date',type:'date',required:true},
      {name:'quantity',label:'Quantity issued (litres)',type:'number',min:0,required:true},
      {name:'equipment',label:'Dozer code / vehicle / bike / use',required:true},
      {name:'note',label:'Usage / job details',type:'textarea',required:true},
    ],submitLabel:'Record issue',onSubmit:async p=>{const line=r.data.lines.find(l=>l.id===p.lineId);await fuelCommand(r.id,'issue',{...p,purpose:line.purpose},token);draw();}});
  }
  function payment(r){
    const token=uuid();
    openModal({title:'Record payment actually made',initial:{date:todayISOString()},fields:[
      {name:'amount',label:'Amount paid (₦) — outstanding '+formatCurrency(workflowOutstanding(r)),type:'number',min:0,required:true},
      {name:'date',label:'Actual payment date',type:'date',required:true},
      {name:'reference',label:'Bank / payment reference',required:true},
      {name:'note',label:'Payment note',type:'textarea'},
    ],submitLabel:'Record payment',onSubmit:async p=>{await fuelCommand(r.id,'payment',p,token);draw();}});
  }
  function view(r){
    openCustomModal({title:r.id+' · '+r.project,wide:true,build:body=>{
      body.append(el('p',{},r.status+' · Submitted '+formatRequestSubmission(r)));
      if(r.kind==='Fuel') {
        const table=el('div');body.append(table);
        renderTable(table,{columns:[{key:'product',label:'Product'},{key:'equipment',label:'Equipment'},{key:'purpose',label:'Purpose'},
          {key:'quantity',label:'Requested litres'},{key:'approvedQuantity',label:'Approved litres'},
          {key:'collected',label:'Collected'},{key:'delivered',label:'Delivered'},{key:'issued',label:'Issued'},{key:'stock',label:'Stock remaining'}],
          rows:r.data.lines.map(l=>{const b=lineBalance(r,l.id);return {...l,...b,stock:b.delivered-b.issued,approvedQuantity:l.approvedQuantity??'Awaiting approval'};})});
      } else body.append(el('p',{},r.data.description+' · Incurred '+formatDate(r.data.incurredDate)+(r.data.incurredTo&&r.data.incurredTo!==r.data.incurredDate?' to '+formatDate(r.data.incurredTo):'')+(r.data.equipment?' · '+r.data.equipment:'')+' · '+formatCurrency(r.data.approvedAmount??r.data.amount)),
          el('p',{},'Evidence: '+r.data.evidence+' · Late submission: '+(r.data.lateReason||'Same day')));
      body.append(el('p',{},'Outstanding payable: '+formatCurrency(workflowOutstanding(r))));
      for(const e of r.events) body.append(el('p',{},new Date(e.at).toLocaleString()+' · '+e.type+' · '+(store.find('employees',e.actor)?.name||e.actor)
        +' · '+(e.date?formatDate(e.date)+' · ':'')+(e.amount?formatCurrency(e.amount):e.quantity?e.quantity+' L':'')+' '+(e.reference||'')+' '+(e.note||'')));
    }});
  }
  function draw(){
    const user=getCurrentUser()||{};
    let rows=filterByProject(store.get('fuelWorkflows'),'project');
    if(approvalsOnly) rows=rows.filter(r=>['Submitted','Reviewed'].includes(r.status));
    if(costsOnly) rows=rows.filter(r=>r.kind==='Cost');
    if(project.value) rows=rows.filter(r=>r.project===project.value);
    if(state.value==='Open requests') rows=rows.filter(r=>!['Rejected','Paid'].includes(r.status));
    else if(state.value!=='All statuses') rows=rows.filter(r=>r.status===state.value);
    rows=rows.slice().sort(compareRequestSubmissions);
    list.replaceChildren();
    message.textContent=costsOnly?'You can update your reimbursement request while it awaits approval. Once approved or paid, submit a new request for any additional cost.':'Reported costs affect the date incurred. Unapproved costs are provisional; later payments reduce the payable without adding the cost again.';
    for(const r of rows){
      const actions=el('div',{class:'row-actions'},[button('View details',()=>view(r))]);
      const hasPayment=(r.events||[]).some(e=>e.type==='payment');
      if(r.kind==='Cost'&&r.requestedBy===user.id&&['Submitted','Reviewed'].includes(r.status)&&!hasPayment){
        actions.append(button('Edit request',()=>openEarlierCostForm(draw,r)));
      }
      if(user.id==='EMP-26' && ['Submitted','Reviewed'].includes(r.status)){
        actions.append(button('Approve',()=>approval(r)));
        actions.append(button('Reject',()=>{openModal({title:'Reject request',fields:[{name:'note',label:'Reason',required:true,type:'textarea'}],onSubmit:async p=>{await fuelCommand(r.id,'reject',p);draw();}});}));
      }
      if(r.kind==='Fuel' && ['Approved','Partially Collected','Collected'].includes(r.status)){
        if(r.data.supplyMethod!=='Site stock') actions.append(button('Copy station instruction',async()=>{await navigator.clipboard.writeText(stationRelease(r));message.textContent='Instruction copied. Send it to the station, then record who received it.';}));
        actions.append(button('Record instruction sent',()=>{openModal({title:'Record instruction sent',fields:[{name:'recipient',label:'Station contact / recipient',required:true},{name:'note',label:'Channel / note'}],onSubmit:async p=>{await fuelCommand(r.id,'message',p);draw();}});}));
        actions.append(button('Confirm collection / site receipt',()=>collection(r)),button('Record issue / usage',()=>issue(r)));
      }
      if(!r.data.linkedFundRequestId&&['Admin','Accounts'].includes(getCurrentTier())&&!['Submitted','Reviewed','Rejected'].includes(r.status)&&workflowOutstanding(r)>0&&r.data.supplyMethod!=='Site stock') actions.append(button('Record payment',()=>payment(r)));
      if(r.data.linkedFundRequestId) actions.append(el('a',{href:'#/fundRequests'},'Payment handled in '+r.data.linkedFundRequestId));
      list.append(el('article',{class:'approval-request-card'},[
        el('strong',{},r.id+' · '+r.kind),statusPill(r.status),
        r.kind==='Fuel'&&(r.events||[]).some(e=>e.type==='collection')?statusPill(workflowOutstanding(r)===0?'Fully Paid':(r.events||[]).some(e=>e.type==='payment')?'Partially Paid':'Awaiting Payment'):null,
        el('p',{},r.project),
        el('p',{},'Submitted '+formatRequestSubmission(r)),
        el('p',{},r.kind==='Fuel'?r.data.station+' · '+formatDate(r.data.supplyDate)+' · '+r.data.supplyMethod:r.data.description+' · Incurred '+formatDate(r.data.incurredDate)+(r.data.incurredTo&&r.data.incurredTo!==r.data.incurredDate?' to '+formatDate(r.data.incurredTo):'')+(r.data.equipment?' · '+r.data.equipment:'')),
        el('p',{},'Outstanding: '+formatCurrency(r.data.supplyMethod==='Site stock'?0:workflowOutstanding(r))),actions]));
    }
    if(!rows.length)list.append(el('p',{},(state.value==='Open requests'?'No open requests. Choose Rejected or All statuses to see earlier ones.':'No matching workflow records.')));
  }
  project.addEventListener('change',draw);state.addEventListener('change',draw);load();
}


