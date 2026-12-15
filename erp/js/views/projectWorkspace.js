import {dataForModule} from '../dataRequirements.js';
import { store } from '../store.js';
import { el, formatDate } from '../utils.js';
import { sectionHeader, renderTable, statusPill, openCustomModal } from '../ui.js';
import { filterByProject, filterFundRequests, getCurrentTier, getCurrentUserId } from '../session.js';
import { dailyDashboardFor } from '../reportContext.js';
import { buildProjectDayWorkspace, projectDayToday } from '../projectDayWorkspace.js';
import { openProjectOperationReport } from './operations.js';
import { renderSiteDistributionTab, renderDailyReconciliationTab } from './dieselManagement.js';
import { renderMachineStatusReport } from './machineStatusReport.js';
import { renderAgoPlanner } from './agoPlanner.js';
import { openProjectFundRequest } from './fundRequests.js';
import { openProjectPreparationAction } from './actionCenter.js';

const litres=value=>value===null||value===undefined?'Not recorded':Number(value).toLocaleString('en-GB',{maximumFractionDigits:2})+' L';
const button=(label,action,primary=false)=>el('button',{type:'button',class:primary?'btn btn-primary':'btn btn-ghost',onClick:action},label);
const field=(label,input)=>el('label',{class:'field'},[el('span',{class:'field-label'},label),input]);
const message=text=>el('p',{class:'section-subtitle'},text);
const frame=(number,title,description,extra='')=>{
  const body=el('div',{class:'workspace-section-body'});
  const node=el('section',{class:'workspace-section '+extra},[
    el('header',{class:'workspace-section-heading'},[el('span',{class:'workspace-step','aria-hidden':'true'},number),el('div',{},[el('h3',{},title),message(description)])]),body,
  ]);
  return {node,body};
};

export function renderProjectWorkspace(container,{statementOnly=false}={}) {
  const root=el('div',{class:'project-workspace','data-project-context':'true'});container.replaceChildren(root);container=root;
  if(!['Admin','Accounts','Supervisor'].includes(getCurrentTier())){container.append(message('Project workspace access is required.'));return;}
  const permitted=filterByProject(store.get('projects'),'name').filter(row=>row.name);
  const projects=permitted.filter(row=>row.status==='Active');
  if(!projects.length){container.append(message('No active project is assigned to this account.'));return;}
  const params=new URLSearchParams(location.hash.split('?')[1]||'');
  const project=el('select',{'aria-label':'Workspace project'},projects.map(row=>el('option',{value:row.name},row.name)));
  if(projects.some(row=>row.name===params.get('project')))project.value=params.get('project');
  const date=el('input',{type:'date','aria-label':'Workspace date',value:/^\d{4}-\d{2}-\d{2}$/.test(params.get('date')||'')?params.get('date'):projectDayToday()});
  const summary=el('div'),taskPane=el('section',{class:'workspace-task',style:'display:none'}),taskBody=el('div');
  let model,dirty=false,selection={project:project.value,date:date.value};
  const canReport=['Admin','Supervisor'].includes(getCurrentTier());
  const error=el('p',{role:'alert',class:'text-critical'});
  const actions=el('div',{class:'row-actions'},[button('Refresh records',async(event)=>{
    const b=event.currentTarget;b.disabled=true;error.textContent='';
    try{await Promise.all(['operations','machineStatusReports','dieselSiteDistributions','dieselReceipts','fuelCreditCollections','dieselStockCounts','fuelWorkflows','staffActionItems','fundRequests'].map(key=>store.refreshCollection(key)));refresh();}
    catch(e){error.textContent='Could not refresh all project records. '+e.message;}finally{b.disabled=false;}
  })]);
  container.append(sectionHeader(statementOnly?'Daily Diesel Statement':'Daily Project Workspace','One project, one date: review work, fuel, machine status and tomorrow’s preparation.',actions),
    el('div',{class:'filter-bar workspace-filters'},[field('Project / site',project),field('Working date',date),button('Today',()=>changeDate(projectDayToday()))]),error,summary,taskPane);
  taskPane.append(button('Back to daily checklist',()=>{
    if(dirty&&!window.confirm('Leave this task? Unsaved entries may be lost.'))return;
    taskPane.style.display='none';summary.hidden=false;taskBody.replaceChildren();dirty=false;refresh();container.scrollIntoView({behavior:'auto',block:'start'});
  }),taskBody);
  taskBody.addEventListener('input',()=>{dirty=true;});
  function saved(){dirty=false;refresh();}
  function openTask(label,render){
    if(dirty&&!window.confirm('Switch task? Unsaved entries may be lost.'))return;
    dirty=false;summary.hidden=true;taskBody.replaceChildren(el('h3',{},label));taskPane.style.display='block';
    const host=el('div');taskBody.append(host);render(host);taskPane.scrollIntoView({behavior:'auto',block:'start'});
  }
  function changeDate(next){date.value=next;change();}
  function change(){
    if(dirty&&!window.confirm('Change project or date? Unsaved task entries may be lost.')){project.value=selection.project;date.value=selection.date;return;}
    if(!date.value)return;
    selection={project:project.value,date:date.value};dirty=false;summary.hidden=false;taskPane.style.display='none';taskBody.replaceChildren();
    const q=new URLSearchParams({project:project.value,date:date.value});
    if(!statementOnly)history.replaceState(null,'',`#/projectWorkspace?${q}`);
    refresh();
  }
  project.addEventListener('change',change);date.addEventListener('change',change);
  function dataContext(){return {today:projectDayToday(),inventory:store.get('inventory'),operations:store.get('operations'),
    machineStatusReports:store.get('machineStatusReports'),distributions:store.get('dieselSiteDistributions'),
    dieselReceipts:store.get('dieselReceipts'),fuelCreditCollections:store.get('fuelCreditCollections'),dieselStockCounts:store.get('dieselStockCounts'),
    fuelWorkflows:store.get('fuelWorkflows'),staffActionItems:store.get('staffActionItems'),fundRequests:filterFundRequests(store.get('fundRequests'))};}
  function report(equipment,reportId){
    if(!canReport)return;
    openProjectOperationReport({project:project.value,date:date.value,equipment,reportId},saved).catch(e=>{error.textContent=e.message;});
  }
  function refresh(){
    try{
      store.assertComplete(dataForModule('views/projectWorkspace.js'));
      const ledger=dailyDashboardFor(project.value,date.value).diesel.rows;
      model=buildProjectDayWorkspace(dataContext(),{project:project.value,date:date.value,ledgerRows:ledger});
      summary.replaceChildren();
      summary.append(el('div',{class:'workspace-context'},[el('strong',{},model.project),el('span',{},formatDate(model.date)+' · Nigeria time')]));
      if(!statementOnly)summary.append(el('nav',{class:'row-actions workspace-shortcuts','aria-label':'Workspace sections'},[
        button('Review today',()=>summary.querySelector('.workspace-review-heading')?.scrollIntoView({block:'start'})),
        button('Diesel statement',()=>summary.querySelector('.workspace-diesel')?.scrollIntoView({block:'start'})),
        button('Prepare tomorrow',()=>summary.querySelector('.workspace-preparation-heading')?.scrollIntoView({block:'start'})),
      ]));
      if(!statementOnly)renderChecklist();
      renderStatements();
      if(!statementOnly)renderPreparation();
      error.textContent='';
    }catch(e){summary.replaceChildren(message('Project data could not be verified. Refresh successfully before relying on this statement.'));error.textContent=e.message;}
  }
  function renderChecklist(){
    const review=frame('01','Today’s checklist',model.future?'Future date: use this workspace for planning. Reports and counts are not yet evidence of today’s work.':model.readyForReview?'All displayed checks are complete. Review the source records and issue your daily handover.':'Complete the missing items below. This checklist does not close or lock an accounting period.','workspace-review-heading');summary.append(review.node);
    const act={status:()=>openTask('Daily machine status',host=>renderMachineStatusReport(host,{project:model.project,date:model.date,onSaved:saved})),
      reports:()=>report(),confirmation:()=>openTask('Confirm daily diesel',host=>renderSiteDistributionTab(host,{project:model.project,date:model.date,confirmOnly:true,onSaved:saved})),
      count:()=>renderDailyReconciliationTab(el('div'),{project:model.project,date:model.date,countOnly:true,onSaved:saved}),
      tanks:()=>summary.querySelector('.workspace-diesel')?.scrollIntoView({behavior:'smooth'})};
    review.body.append(el('div',{class:'workspace-checks'},model.checks.map(check=>el('article',{class:'card workspace-check'},[
      el('div',{},[el('strong',{},check.label),statusPill(check.done?'Completed':'Pending')]),message(check.detail),
      check.missing?.length?message('Missing: '+check.missing.join(', ')):null,
      (canReport||check.key==='tanks')&&!model.future?button(check.key==='tanks'?'Review tank statements':'Open '+check.label.toLowerCase(),act[check.key],!check.done):null,
    ]))));
    const work=frame('02','Dozers & work reports','Review the status, work and remarks recorded for this project and date.');summary.append(work.node);const roster=el('div');work.body.append(roster);
    renderTable(roster,{columns:[{key:'equipment',label:'Dozer'},{key:'dailyStatus',label:'Status for this date',render:r=>r.dailyStatus||'Not submitted'},
      {key:'hours',label:'Hours',render:r=>r.hours.toLocaleString()},{key:'hectares',label:'Hectares',render:r=>r.hectares.toLocaleString()},
      {key:'reports',label:'Work report',render:r=>r.reportIds.length?`${r.reportIds.length} entry/entries`:r.expectedReport?'Needed':'No work reported'},
      {key:'actions',label:'',render:r=>canReport&&!model.future?button(r.reportIds.length?'Open report':'Add report',()=>report(r.equipment,r.reportIds[0])):'View only'}],rows:model.roster,emptyText:'No assigned dozers or daily reports for this project/date.'});
    const remarks=model.reports.filter(row=>String(row.notes||'').trim());
    if(remarks.length){const d=el('details',{class:'workspace-remarks'},[el('summary',{},`Daily report remarks (${remarks.length})`)]);for(const row of remarks)d.append(el('p',{class:'workspace-note'},`${row.equipment} · ${row.id}: ${row.notes}`));work.body.append(d);}
  }
  function renderStatements(){
    const diesel=frame(statementOnly?'01':'03','Clear diesel statement','Supply is shown separately from drilling, transfers, tank losses and maintenance use. Calculated balances are estimates; only an explicitly recorded tank reading is shown as physical.','workspace-diesel');summary.append(diesel.node);const section=diesel.body;
    section.append(el('div',{class:'workspace-site card'},[
      el('strong',{},'Site storage — '+model.site.status),
      message(`Opening ${litres(model.site.opening)} + receipts/recoveries ${litres(model.site.supplied)} − issues ${litres(model.site.distributed)} = expected ${litres(model.site.expected)}.`),
      message(`Physical site count: ${litres(model.site.measured)} · Difference: ${litres(model.site.variance)}${model.site.verified?'':' · Opening is provisional; earlier physical count not available.'}`),
      button('View site source records',()=>openCustomModal({title:'Site sources · '+model.project,build:body=>{
        for(const source of model.siteSources)body.append(el('p',{class:'workspace-note'},`${source.id} · ${source.type} · ${formatDate(source.date)} · ${litres(source.litres)} · ${source.station||''} ${source.notes||''}`));
        if(!model.siteSources.length)body.append(message('No station collection or site count for this date.'));
      }})),
    ]));
    const table=el('div');section.append(table);
    renderTable(table,{compactColumns:['equipment','carryover','confirmed','otherMovement','used','recordedClosing','status'],columns:[{key:'equipment',label:'Dozer / statement',render:r=>el('button',{type:'button',class:'btn btn-ghost btn-sm','aria-label':'Open statement for '+r.equipment,onClick:()=>showStatement(r)},r.equipment)},
      {key:'carryover',label:'Carried forward',render:r=>litres(r.carryover)},
      {key:'confirmed',label:'Confirmed supply',render:r=>litres(r.confirmed)+(r.provisional?` · ${litres(r.provisional)} provisional`:'' )},
      {key:'otherMovement',label:'Other tank movements',render:r=>litres(r.otherMovement)},
      {key:'used',label:'Operating use',render:r=>litres(r.used)},
      {key:'recordedClosing',label:'ERP closing',render:r=>litres(r.recordedClosing)},
      {key:'status',label:'Review',wrap:true}],mobileColumns:['equipment','carryover','confirmed','otherMovement','used','recordedClosing','status'],rows:model.statement,emptyText:'No dozer tank records for this project/date.'});
    section.append(message('Select a dozer to view its full statement and source records. ERP closing remains the existing carry-forward figure.'));
  }
  function showStatement(row){
    openCustomModal({title:`${row.equipment} · ${formatDate(model.date)}`,wide:true,build:body=>{
      body.classList.add('workspace-statement');body.append(el('p',{},row.status));
      const lines=[['Carried forward',row.carryover],['Site-confirmed supply (+)',row.confirmed],['Legacy provisional supply (+)',row.provisional],
        ['Transfers into tank (+)',row.transferIn],['Drilled / transferred out (−)',row.drilledOut],['Documented tank loss (−)',row.tankLoss],['Maintenance idling / testing (−)',row.maintenance],
        ['Operating use (−)',row.used],['Movement-check closing',row.movementClosing],['ERP calculated closing',row.expected],['Opening-basis difference — review',row.basisDifference],
        ['ERP closing used for carry-forward',row.recordedClosing],['Explicit physical tank reading',row.physical],['Physical − ERP calculated',row.variance]];
      const dl=el('dl',{class:'workspace-statement-lines'});for(const [label,value]of lines)dl.append(el('div',{},[el('dt',{},label),el('dd',{},litres(value))]));body.append(dl);
      if(row.basisDifference&&Math.abs(row.basisDifference)>0.5)body.append(message('The recorded opening basis differs from the movement breakdown. This displayed difference is not a new fuel adjustment. Review the source opening and any prior corrections.'));
      if(row.laterMovements)body.append(message('Tank movement was saved after the physical reading. Record a later closing reading before comparing final balances.'));
      if(row.reportedClosing!==null&&row.physical===null)body.append(message('A closing value exists in the report, but no separate physical tank reading is recorded. It has not been treated as a verified dip.'));
      if(row.carryoverSource)body.append(message(`Carryover source: ${row.carryoverSource.id} · ${formatDate(row.carryoverSource.date)} · ${litres(row.carryoverSource.closing)}${row.carryoverSource.project!==model.project?' · Previous project tank history':''}.`));
      if(row.openingSource)body.append(message('Recorded opening source: '+row.openingSource));
      body.append(el('h4',{},'Source records'));
      for(const source of row.sources)body.append(el('article',{class:'workspace-source'},[el('strong',{},`${source.id} · ${source.type} · ${litres(source.litres)}`),message(`${formatDate(source.date)} · ${source.field}${source.hours!=null?' · '+source.hours+' hours':''}`),el('p',{class:'workspace-note'},source.notes)]));
      if(!row.sources.length)body.append(message('No movements or work reports for this date.'));
      if(canReport&&!model.future)body.append(button(row.reportIds.length?'Open report / record tank reading':'Add work report',()=>report(row.equipment,row.reportIds.at(-1))));
    }});
  }
  function renderPreparation(){
    const health=store.getHealth(),plansAvailable=!health.fuelWorkflows?.optionalUnavailable,actionsAvailable=!health.staffActionItems?.optionalUnavailable;
    const prep=frame('04','Prepare '+formatDate(model.tomorrow),'A submitted fuel plan is not proof of delivery or payment. Transport arrangements should have a responsible person and a completed preparation action.','workspace-preparation-heading');summary.append(prep.node);const panel=el('div',{class:'workspace-prepare'});prep.body.append(panel);
    panel.append(message(plansAvailable?(model.plan?`Saved fuel plan ${model.plan.id} · ${model.plan.status}`:'No submitted fuel plan for tomorrow.'):'Fuel-plan setup is unavailable; saved planning could not be checked.'),
      message(actionsAvailable?`${model.tasks.filter(row=>row.status==='Completed').length} of ${model.tasks.length} preparation actions completed.`:'Preparation-action setup is unavailable. Check Action Center setup before recording arrangements.'),
      message(`Visible project requests: ${model.requests.filter(r=>r.status==='Pending').length} await approval; ${model.requests.filter(r=>['Approved','Partially Approved'].includes(r.status)).length} have payment still to review.`),
      el('div',{class:'row-actions workspace-preparation-actions'},[plansAvailable?button('Plan tomorrow’s fuel',()=>openTask('Tomorrow’s fuel plan',host=>renderAgoPlanner(host,{project:model.project,date:model.date,planDate:model.tomorrow,onSaved:saved}))):null,
        button('Submit fund request',()=>openProjectFundRequest({project:model.project,date:model.date},saved)),
        actionsAvailable?button('Assign transport / preparation',()=>openProjectPreparationAction({title:'Arrange transport for '+model.project,description:'Confirm staff transport, bike fuel and diesel transport for '+formatDate(model.tomorrow)+'. Record the arrangement and responsible person.',dueDate:model.tomorrow,sourceTitle:model.preparationSource},saved)):null,
        el('a',{class:'btn btn-ghost',href:'#/actionCenter'},'Update preparation actions')]),
    );
    for(const task of model.tasks)panel.append(message(`${task.title} · ${task.status} · ${store.find('employees',task.assigneeId)?.name||task.assigneeId}`));
    for(const warning of model.warnings)panel.append(message(warning));
    const handover=button('Review / print machine handover',()=>openTask('Daily machine status and handover',host=>renderMachineStatusReport(host,{project:model.project,date:model.date,onSaved:saved})));
    if(canReport){const final=frame('05','Daily handover','Use the daily machine report to review and publish the handover. Checklist completion does not automatically approve or finalise records.');final.body.append(handover);summary.append(final.node);}
  }
  refresh();
}

export function renderProjectDieselStatement(container){return renderProjectWorkspace(container,{statementOnly:true});}
