import { openMaintenanceCostReport } from './maintenanceCostReportUi.js';
import { store } from './store.js';
import { supabase } from './supabaseClient.js';
import { getCurrentTier, getCurrentUserId } from './session.js';
import { selectableMachines, selectableProjects } from './selectionOptions.js';
import { todayISOString } from './dateUtils.js';
import { el, formatDate, formatCurrency } from './utils.js';
import { renderTable, openModal, openCustomModal } from './ui.js';
import { JOB_SOURCE_COLLECTIONS, JOB_COMPONENTS, stagesForSource, maintenanceSources, jobHistory, jobCandidates, unallocatedSources, validateJobLink, validateJobCompletion } from './maintenanceJobs.js';

const SOURCE_LABELS={fundRequests:'Request / purchase',purchaseOrders:'Purchase order',expenses:'Direct expense',dozerPartWithdrawals:'Parts stock issue',inventoryWithdrawals:'Oil / consumable issue',maintenanceLogs:'Supporting service log'};
const allowed=()=>['Admin','Accounts'].includes(getCurrentTier());
const amount=value=>value==null?'—':formatCurrency(value);
const ready=()=>{const h=store.getHealth().maintenanceJobLinks;return !!h?.ok&&!h.optionalUnavailable;};
const context=()=>Object.fromEntries(JOB_SOURCE_COLLECTIONS.map(key=>[key,store.get(key)]));
export function renderMaintenanceJobs(container) {
 container.replaceChildren();
 if(!allowed()){container.appendChild(el('p',{},'Linked maintenance history is available to Admin and Accounts.'));return;}
 const page=el('section',{class:'maintenance-jobs-page'});container.append(page);container=page;
 const machines=selectableMachines(store.get('inventory')).filter(i=>i.category==='Heavy Equipment');
 const dozer=el('select',{'aria-label':'Maintenance history dozer'},[el('option',{value:''},'All dozers'),...machines.map(i=>el('option',{value:i.name},i.name))]);
 const search=el('input',{type:'search',placeholder:'Search job, fault, part or reference…','aria-label':'Search maintenance history'});
 const from=el('input',{type:'date','aria-label':'Maintenance history from'});
 const to=el('input',{type:'date','aria-label':'Maintenance history to'});
 const costButton=getCurrentUserId()==='EMP-26'?el('button',{type:'button',class:'btn btn-ghost',onClick:()=>openMaintenanceCostReport({dozers:dozer.value?[dozer.value]:[],from:from.value,to:to.value})},'Repair Cost Summary'):null;
 const refreshButton=el('button',{type:'button',class:'btn btn-ghost',onClick:async()=>{
  refreshButton.disabled=true;try{await Promise.all([...JOB_SOURCE_COLLECTIONS,'maintenanceJobLinks'].map(k=>store.refreshCollection(k)));draw();}catch(e){window.alert(e.message);}finally{refreshButton.disabled=false;}
 }},'Refresh history');
 const field=(label,input)=>el('label',{class:'filter-field'},[el('span',{},label),input]);
 container.append(el('h3',{},'Maintenance Jobs & Dozer History'),
  el('p',{},'A maintenance log reference is the job number. Link existing requests, purchases and stock issues to the job; confirm installed parts or oil used separately from purchase/payment. Linking never creates another expense or stock movement.'),
  el('div',{class:'filter-bar'},[field('Dozer',dozer),field('Search',search),field('From',from),field('To',to),el('button',{type:'button',class:'btn btn-primary',onClick:()=>openJob()},'+ New Maintenance Job'),refreshButton,costButton]));
 const setup=el('div'),jobs=el('div'),detail=el('section',{class:'maintenance-job-detail'}),unlinked=el('details',{class:'maintenance-unlinked-records'});
 container.append(setup,jobs,detail,unlinked);
 let selected='';
 const inRange=date=>(!from.value||date>=from.value)&&(!to.value||date<=to.value);
 function openJob(record) {
  if(!allowed())return;
  const options=[...new Set([...machines.map(i=>i.name),record?.equipment].filter(Boolean))];
  openModal({title:record?'Update maintenance job '+record.id:'New Maintenance Job',fields:[
   {name:'date',label:'Job date',type:'date',required:true},
   {name:'equipment',label:'Dozer',type:'select',required:true,options:options.map(name=>({value:name,label:name}))},
   {name:'project',label:'Project',type:'select',options:[{value:'',label:'Unassigned'},...selectableProjects(store.get('projects')).map(p=>({value:p.name,label:p.name}))]},
   {name:'type',label:'Job type',type:'select',required:true,options:['Repair','Service','Inspection','Breakdown'].map(value=>({value,label:value}))},
   {name:'description',label:'Fault / reason for job',type:'textarea',required:true},
   {name:'workDone',label:'Work actually completed / findings',type:'textarea'},
   {name:'vendorName',label:'Mechanic / vendor'},
   {name:'hourMeter',label:'Hour meter',type:'number',min:0},
   {name:'nextServiceHours',label:'Next service due at hour meter',type:'number',min:0},
   ...(ready()?[{name:'completedDate',label:'Actual completion date (when completed)',type:'date'}]:[]),
   {name:'status',label:'Status',type:'select',required:true,options:['Scheduled','In Progress','Completed'].map(value=>({value,label:value}))},
  ],initial:record||{date:todayISOString(),equipment:dozer.value,type:'Repair',status:'Scheduled'},submitLabel:'Save job',onSubmit:async data=>{
   validateJobCompletion({...record,...data,...(!ready()?{completedDate:data.date}:{})});
   const patch={...data};
   if(!record)Object.assign(patch,{partsCost:0,laborCost:0,cost:0});
   const saved=record?await store.update('maintenanceLogs',record.id,patch):await store.add('maintenanceLogs',patch);
   selected=saved.id;draw();
  }});
  document.querySelector('#modalRoot .modal-form')?.classList.add('maintenance-job-form');
 }
 function openLink(job,suggested,existing) {
  if(!allowed()||!ready())return;
  openCustomModal({title:existing?'Update linked evidence':'Link an existing record to '+job.id,wide:true,build:(body,close)=>{
   body.classList.add('maintenance-link-form');
   const sources=maintenanceSources(context()).filter(s=>!(s.collection==='maintenanceLogs'&&s.id===job.id));
   const finder=el('input',{type:'search',placeholder:'Search source by part, oil, request number…','aria-label':'Find maintenance source'});
   const pick=el('select',{'aria-label':'Existing source record',required:true,style:'width:100%;'});
   const info=el('p'),stage=el('select',{'aria-label':'Evidence stage'});
   const component=el('select',{'aria-label':'Maintenance component'},JOB_COMPONENTS.map(v=>el('option',{value:v},v)));
   component.value=existing?.component||'Parts';
   const date=el('input',{type:'date','aria-label':'Evidence date'});date.value=existing?.eventDate||todayISOString();
   const qty=el('input',{type:'number',min:0,step:'any','aria-label':'Quantity allocated'});
   const unit=el('input',{type:'text','aria-label':'Source unit',placeholder:'Use the recorded source unit'});
   const allocated=el('input',{type:'number',min:0,step:'0.01','aria-label':'Amount allocated to this dozer'});
   const notes=el('textarea',{'aria-label':'Allocation or completion evidence',placeholder:'Explain shared costs, receipt, installation or work completed.'});notes.value=existing?.notes||'';
   const error=el('p',{role:'alert',class:'text-critical'});
   let source;
   function selectSource() {
    source=sources.find(s=>s.key===pick.value);
    stage.replaceChildren(...stagesForSource(source?.collection).map(v=>el('option',{value:v},v)));
    if(existing)stage.value=existing.stage;
    const financial=['fundRequests','purchaseOrders','expenses'].includes(source?.collection);
    allocated.disabled=!financial;
    allocated.value=existing?.allocationAmount??'';
    qty.value=existing?.quantity??'';unit.value=existing?.unit||source?.unit||'';
    info.textContent=source?SOURCE_LABELS[source.collection]+' · '+formatDate(source.date)+' · '+source.description+' · Source amount '+amount(source.amount)+' · Source quantity '+(source.quantity??'not recorded')+' '+source.unit+' · Dozer '+(source.equipment||'unassigned/shared')+' · Status '+(source.status||'recorded'):'Select a source.';
   }
   function populate() {
    const term=finder.value.trim().toLowerCase();
    const matches=sources.filter(s=>(!existing||s.key===existing.sourceCollection+':'+existing.sourceId+':'+existing.lineIndex)&&(!term||[s.id,s.description,s.equipment].join(' ').toLowerCase().includes(term))).slice(0,150);
    pick.replaceChildren(el('option',{value:''},'Select a record (first 150 matches; narrow the search)'),...matches.map(s=>el('option',{value:s.key},s.id+' · '+s.date+' · '+s.description.slice(0,100))));
    const pre=existing?existing.sourceCollection+':'+existing.sourceId+':'+existing.lineIndex:suggested?.key;
    if(pre&&matches.some(s=>s.key===pre))pick.value=pre;
    selectSource();
   }
   finder.addEventListener('input',populate);pick.addEventListener('change',selectSource);populate();
   const save=el('button',{type:'button',class:'btn btn-primary',onClick:async()=>{
    save.disabled=true;error.textContent='';
    try{
     if(!source)throw new Error('Select a source.');
     const link={jobId:job.id,sourceCollection:source.collection,sourceId:source.id,lineIndex:source.index,component:component.value,stage:stage.value,eventDate:date.value,quantity:qty.value===''?null:Number(qty.value),unit:unit.value.trim()||null,allocationAmount:allocated.disabled||allocated.value===''?null:Number(allocated.value),notes:notes.value.trim(),sourceSnapshot:source.snapshot,active:true};
     validateJobLink(job,source,{...link,id:existing?.id},store.get('maintenanceJobLinks'));
     if(existing)await store.update('maintenanceJobLinks',existing.id,link);else await store.add('maintenanceJobLinks',{...link,id:'MJL-'+crypto.randomUUID()});
     close();selected=job.id;draw();
    }catch(e){error.textContent=e.message;}finally{save.disabled=false;}
   }},'Save link');
   body.append(field('Find source',finder),field('Existing record / line',pick),info,field('Component',component),field('Evidence stage',stage),field('Date received / issued / installed / referenced',date),field('Quantity allocated (required for received or installed)',qty),field('Unit',unit),field('Source amount allocated to this dozer (financial references only)',allocated),field('Explanation / physical confirmation',notes),
    el('p',{},'This records a link and physical confirmation only. It does not add stock, issue stock, pay money or post a cost. Use the existing purchase/stock forms for those actions. Split shared source amounts between jobs without exceeding the original line total.'),error,save);
  }});
 }
 async function unlink(link) {
  const reason=window.prompt('Why should this link be removed? The original record and link audit will be retained.');
  if(!reason?.trim())return;
  try{await store.update('maintenanceJobLinks',link.id,{active:false,notes:reason.trim()});draw();}catch(e){window.alert(e.message);}
 }
 async function showAudit(link) {
  const {data,error}=await supabase.from('maintenance_job_link_audit').select('action,happened_at,before_record,after_record').eq('link_id',link.id).order('happened_at');
  if(error){window.alert(error.message);return;}
  openCustomModal({title:'Link change history — '+link.id,wide:true,build:body=>{
   (data||[]).forEach(e=>body.appendChild(el('section',{},[el('strong',{},e.happened_at+' · '+e.action),el('p',{},'Previous: '+(e.before_record?.stage||'None')+' · New: '+(e.after_record?.stage||'None')+' · Quantity '+(e.after_record?.quantity??'—')+' · Amount '+amount(e.after_record?.allocation_amount)),el('p',{},e.after_record?.notes||'')])));
  }});
 }
 function draw() {
  setup.replaceChildren();
  const isReady=ready();
  if(!isReady)setup.appendChild(el('p',{role:'status'},[el('strong',{},'Linking setup required. '),'Existing maintenance records remain available. Run the reviewed SQL migration, then click Refresh history. ',el('a',{href:'./supabase/20261201_maintenance_job_links.sql',target:'_blank',rel:'noopener'},'Open SQL setup script')]));
  const sources=maintenanceSources(context()),links=store.get('maintenanceJobLinks');
  const term=search.value.trim().toLowerCase();
  const allJobs=store.get('maintenanceLogs');
  const rows=allJobs.filter(j=>(!dozer.value||j.equipment===dozer.value)&&inRange(j.date)&&(!term||[j.id,j.description,j.workDone,j.equipment,...jobHistory(j,links,sources).map(x=>x.source?.description||x.link.sourceId)].join(' ').toLowerCase().includes(term)));
  renderTable(jobs,{columns:[
   {key:'id',label:'Job'}, {key:'date',label:'Date',render:r=>formatDate(r.date)},{key:'equipment',label:'Dozer'},{key:'type',label:'Type'},
   {key:'description',label:'Fault / work',wrap:true},{key:'status',label:'Work status'},
   {key:'links',label:'Evidence',render:r=>{const history=jobHistory(r,links,sources);return history.length+' linked'+(history.some(x=>x.changed||x.missing)?' · source needs review':'');}},
   {key:'actions',label:'History',render:r=>el('button',{type:'button',class:'btn btn-ghost',onClick:()=>{selected=r.id;draw();detail.scrollIntoView({behavior:'smooth',block:'start'});}},'Open job')},
  ],rows,emptyText:'No maintenance jobs in these filters.'});
  detail.replaceChildren();
  const job=allJobs.find(j=>j.id===selected);
  if(job){
   detail.append(el('h3',{},job.id+' — '+job.equipment),el('p',{},job.description||''),el('p',{},'Work completed / findings: '+(job.workDone||'Not confirmed')+' · Mechanic/vendor: '+(job.vendorName||job.contractorName||job.performedBy||'Not recorded')+' · Status: '+job.status),
    el('p',{},'Completion date: '+(job.completedDate?formatDate(job.completedDate):job.status==='Completed'?'Legacy log date '+formatDate(job.date)+' (actual date not recorded)':'Not recorded')+' · Hour meter: '+(job.hourMeter??'Not recorded')+' · Next service at: '+(job.nextServiceHours??'Not recorded')),
    el('button',{type:'button',class:'btn btn-ghost',onClick:()=>openJob(job)},'Update job / confirm completion'));
   const add=el('button',{type:'button',class:'btn btn-primary',onClick:()=>openLink(job)},'Link request / purchase / issue');add.disabled=!isReady;detail.appendChild(add);
   const timeline=el('div');detail.appendChild(timeline);
   const history=jobHistory(job,links,sources);
   detail.appendChild(el('p',{},'Financial columns are source allocations, not extra expenses. A request, purchase order and expense may describe the same cost; they are not added together. Job-log costs are also supporting records. Existing maintenance expense reporting remains the cost authority.'));
   renderTable(timeline,{columns:[
    {key:'date',label:'Event date',render:r=>formatDate(r.link.eventDate)},{key:'stage',label:'Stage',render:r=>r.link.stage},
    {key:'source',label:'Source / item',wrap:true,render:r=>r.link.sourceId+' · '+(r.source?.description||r.link.sourceSnapshot?.description||'Missing source')},
    {key:'quantity',label:'Quantity / unit',render:r=>(r.link.quantity??'—')+' '+(r.link.unit||'')},
    {key:'allocation',label:'Allocated source amount',render:r=>amount(r.link.allocationAmount)},
    {key:'status',label:'Source status / checks',render:r=>r.missing?'Missing source — review':r.changed?'Source changed — review link':r.source.status||'Recorded'},
    {key:'notes',label:'Evidence / allocation notes',wrap:true,render:r=>r.link.notes},
    {key:'actions',label:'Actions',render:r=>el('div',{class:'row-actions'},[
     !r.changed&&!r.missing?el('button',{type:'button',class:'btn btn-ghost btn-sm',onClick:()=>openLink(job,r.source,r.link)},'Update stage'):null,
     el('button',{type:'button',class:'btn btn-ghost btn-sm',onClick:()=>showAudit(r.link)},'Audit'),
     el('button',{type:'button',class:'btn btn-ghost btn-sm',onClick:()=>unlink(r.link)},'Unlink'),
    ])},
   ],rows:history,emptyText:isReady?'No linked evidence yet.':'Linking will be available after SQL setup.'});
   const candidates=jobCandidates(job,links,sources);
   const review=el('details',{},el('summary',{},'Possible existing records for this dozer ('+candidates.length+') — review before linking'));
   detail.appendChild(review);
   const candidateTable=el('div');review.appendChild(candidateTable);
   renderTable(candidateTable,{columns:[
    {key:'date',label:'Date',render:r=>formatDate(r.date)},{key:'id',label:'Reference'},{key:'description',label:'Item / work',wrap:true},{key:'amount',label:'Source amount',render:r=>amount(r.amount)},
    {key:'link',label:'Link',render:r=>{const b=el('button',{type:'button',class:'btn btn-ghost',onClick:()=>openLink(job,r)},'Review & link');b.disabled=!isReady;return b;}},
   ],rows:candidates.slice(0,100),emptyText:'No matching unlinked records. Use Link request / purchase / issue for shared or unassigned sources.'});
  }
  unlinked.replaceChildren(el('summary',{},'Unlinked maintenance / oil / stock records — review queue'));
  const pending=unallocatedSources(links,sources).filter(s=>(!dozer.value||!s.equipment||s.equipment===dozer.value)&&inRange(s.date)&&(!term||[s.id,s.description,s.equipment].join(' ').toLowerCase().includes(term)));
  const queue=el('div');unlinked.appendChild(queue);
  renderTable(queue,{columns:[{key:'date',label:'Date',render:r=>formatDate(r.date)},{key:'id',label:'Reference'},{key:'equipment',label:'Dozer / allocation',render:r=>r.equipment||'Unassigned / shared'},{key:'description',label:'Item / service',wrap:true},{key:'status',label:'Status'},{key:'amount',label:'Source amount',render:r=>amount(r.amount)}],rows:pending,emptyText:'No unlinked records found in this view.'});
 }
 [dozer,from,to].forEach(input=>input.addEventListener('change',draw));search.addEventListener('input',draw);draw();
}
