import { store } from '../store.js';
import { supabase } from '../supabaseClient.js';
import { el, formatDate } from '../utils.js';
import { sectionHeader, statusPill } from '../ui.js';
import { getCurrentUser, canAccessRoute, filterFundRequests } from '../session.js';
import { ROUTES } from '../router.js';
import { loadSignatureStates } from '../fundSignatures.js';
import { projectDayToday } from '../projectDayWorkspace.js';
import { homeRole, buildRoleHome } from '../roleHome.js';
import { machineProjectRows } from '../machineScope.js';
import { canManageRecruitment } from '../recruitmentRules.js';
import { fetchAllPages } from '../storeHelpers.js';
import {dataForRoute} from '../dataRequirements.js';

const allowed=href=>{const route=ROUTES.find(row=>row.path===href.replace(/^#\//,'').split('?')[0]);return route&&canAccessRoute(route)&&(!route.guard||route.guard());};
const link=(label,href,primary=false)=>allowed(href)?el('a',{href,class:primary?'btn btn-primary':'btn btn-ghost'},label):null;

export function renderHome(container){
  const root=el('div',{class:'role-home'});container.replaceChildren(root);
  const user=getCurrentUser();
  if(!user||user.status!=='Active'){root.append(el('p',{role:'alert'},'An active staff account is required.'));return;}
  const role=homeRole(user),content=el('div'),notice=el('p',{class:'home-load-status',role:'status','aria-live':'polite'});
  let generation=0,loading=0;
  let signatures,signatureState='loading',issues=[],issueState='loading',applications=[],applicationState='loading';
  const refresh=el('button',{type:'button',class:'btn btn-ghost',onClick:async()=>{
    refresh.disabled=true;
    try{
      const keys=['staffActionItems','fundRequests'];
      if(['coo','ceo','supervisor','management','maintenance'].includes(role.key))keys.push('projects','inventory','operations','machineStatusReports','dieselSiteDistributions','dieselStockCounts','fuelWorkflows');
      if(role.key==='hr')keys.push('leaveRequests');
      const results=await Promise.allSettled([...new Set(keys)].map(key=>store.refreshCollection(key)));
      if(results.some(r=>r.status==='rejected'))notice.textContent='Some records could not be refreshed. Affected queues are marked unavailable.';
      await loadExtras();
    }finally{refresh.disabled=false;}
  }},'Refresh my work');
  const pageHeading=sectionHeader('My Work Today',`${user.name||'My account'} · ${role.label} · ${formatDate(projectDayToday())} (Nigeria time)`,refresh);
  pageHeading.classList.add('home-page-heading');
  root.append(pageHeading,notice,content);
  function context(){return {user,today:projectDayToday(),health:store.getHealth(),tasks:store.get('staffActionItems'),
    requests:filterFundRequests(store.get('fundRequests')),projects:store.get('projects'),inventory:store.get('inventory'),
    operations:store.get('operations'),machineStatusReports:store.get('machineStatusReports'),distributions:store.get('dieselSiteDistributions'),
    counts:store.get('dieselStockCounts'),fuelWorkflows:store.get('fuelWorkflows'),leaveRequests:store.get('leaveRequests'),
    signatures,signatureState,issues,issueState,operatorProjection:role.key==='operator'&&issueState==='ready',applications,applicationState};}
  function rowsList(rows,limit=5){
    return el('div',{class:'home-record-list'},[
      el('ul',{class:'home-records'},rows.slice(0,limit).map(row=>el('li',{},[
        el('div',{},[el('span',{class:'home-row-id'},row.id),el('strong',{class:'home-row-title'},row.label)]),
        el('p',{class:'home-row-detail'+(/^Overdue/.test(row.detail||'')?' is-overdue':'')},row.detail),link('Open',row.href),
      ]))),rows.length>limit?el('p',{class:'home-list-limit'},'Showing '+limit+' of '+rows.length+' · open the full queue to see all'):null
    ]);
  }
  function render(){
    if(!root.isConnected)return;
    const model=buildRoleHome(context());content.replaceChildren();
    notice.textContent=store.isLoading()?'Loading your project and financial records…':loading?'Checking your work queues…':model.unavailable?'Some queues could not be checked. Their counts are unavailable; refresh or open the linked section.':'Counts come from saved records. Pending reporting entries are not automatically overdue.';
    notice.classList.toggle('is-unavailable',!!model.unavailable&&!loading&&!store.isLoading());
    const attention=model.queues.filter(q=>!q.available||q.count>0),clear=model.queues.filter(q=>q.available&&q.count===0);
    const overview=el('div',{class:'home-overview','aria-label':'Your work at a glance'},[
      ['Assigned actions',model.tasksAvailable?String(model.tasks.length):'—','Actions assigned directly to you.'],
      ['Pending work queues',model.queues.every(q=>q.available)?String(attention.length):'—','Role-based queues that need attention.'],
      ['Requests waiting',model.waitingAvailable?String(model.waiting.length):'—','Your requests waiting on other people.']
    ].map(([label,value,hint])=>el('div',{class:'home-overview-card'},[el('span',{class:'home-overview-label'},label),el('strong',{},value),el('small',{},hint)])));
    content.append(overview);
    const quick=el('nav',{class:'home-shortcuts','aria-label':'Role shortcuts'},model.shortcuts.map(([label,href])=>link(label,href)));
    content.append(quick);
    if(model.allowanceReview)content.append(el('section',{class:'home-section home-allowance-review'},[
      el('h3',{},'Operator allowance cross-check'),
      el('p',{},'Cross-check hours, earnings, payments and outstanding balances before requesting allowance.'),
      el('div',{class:'home-shortcuts'},[link('Operator allowances & balances','#/operatorReview?tab=Allowances',true),link('Operator work records','#/operatorReview?tab=Work+records'),link('Request checked allowance','#/operatorAllowances')]),
      el('p',{class:'section-subtitle'},'Previously requested periods stay reserved. Unpaid earlier claims remain brought forward.'),
    ]));
    const own=el('section',{class:'home-section home-assigned','aria-labelledby':'home-assigned-title'},[
      el('div',{class:'home-section-heading'},[el('h3',{id:'home-assigned-title'},'Assigned to me'),statusPill(model.tasksAvailable?`${model.tasks.length} pending`:store.isLoading()?'Checking…':'Unavailable')]),
      el('p',{class:'section-subtitle'},'Your assigned actions, with overdue items first.'),
    ]);
    own.append(!model.tasksAvailable?el('p',{},store.isLoading()?'Loading your assigned actions…':'Assigned actions could not be checked. Open Action Center or refresh.'):model.tasks.length?rowsList(model.tasks,6):el('p',{class:'home-empty'},'No open assigned actions are recorded for you.'),el('div',{class:'home-section-footer'},link('Open Action Center','#/actionCenter')));
    content.append(own);
    const heading=el('h3',{class:'home-queues-title'},'Next actions for your role');content.append(heading);
    if(attention.length){
      const grid=el('div',{class:'home-queue-grid'});content.append(grid);
      for(const queue of attention){
        const card=el('article',{class:'home-queue-card'+(!queue.available?' is-unavailable':'')},[
          el('div',{class:'home-section-heading'},[el('h4',{},queue.title),el('strong',{class:'home-count'},queue.count===null?'—':String(queue.count))]),
          el('p',{class:'section-subtitle'},queue.description),
          !queue.available?el('p',{class:'home-unavailable'},loading||store.isLoading()?'Checking…':'Could not verify this queue. It has not been treated as empty.'):rowsList(queue.rows,3),
          link(queue.action,queue.href,true),
        ]);grid.append(card);
      }
    }else content.append(el('p',{class:'home-empty home-empty-queues'},'No additional pending actions were found in the checked queues.'));
    if(clear.length){const d=el('details',{class:'home-clear'},[el('summary',{},`${clear.length} checked queue(s) with no pending entries`)]);for(const q of clear)d.append(el('p',{},[el('span',{},q.title+' · '),link('Open',q.href)]));content.append(d);}
    const waiting=el('details',{class:'home-section home-waiting'},[el('summary',{},'My requests waiting on others'+(model.waitingAvailable?' ('+model.waiting.length+')':''))]);
    waiting.append(el('p',{},'These requests await someone else’s approval or payment; they are separate from actions assigned to you.'),model.waitingAvailable?rowsList(model.waiting,6):el('p',{},store.isLoading()?'Loading request status…':'Request status could not be checked.'),link('View my requests','#/fundRequests?tab=Requests'));
    content.append(waiting);
  }
  async function loadExtras(){
    refresh.disabled=true;
    const token=++generation,jobs=[];signatures=undefined;signatureState='loading';issues=[];issueState='loading';applications=[];applicationState='loading';
    if(['coo','ceo','accounts'].includes(role.key))jobs.push(async()=>{try{signatures=await loadSignatureStates();signatureState=signatures?'ready':'missing';}catch{signatureState='error';}});
    if(['maintenance','operator'].includes(role.key))jobs.push(async()=>{
      try{
        if(role.key==='operator'){
          const result=await supabase.rpc('erp_my_machine_issues');if(result.error)throw result.error;
          if(!Array.isArray(result.data))throw new Error('No personal issue projection');issues=result.data;
        }else{
          const projects=machineProjectRows(store.get('projects'),user).map(p=>p.name);
          issues=projects.length?await fetchAllPages(async(from,to)=>{const result=await supabase.from('dozer_issues').select('id,equipment,project,status,description,safety_risk,reported_by,created_at').in('project',projects).neq('status','Resolved').order('created_at').order('id').range(from,to);if(result.error)throw result.error;return result.data||[];}):[];
        }
        issueState='ready';
      }catch{issueState='error';}
    });
    if(role.key==='hr'&&canManageRecruitment(user))jobs.push(async()=>{try{applications=await fetchAllPages(async(from,to)=>{const r=await supabase.from('recruitment_applications').select('id,reference,status,submitted_at').in('status',['Received','Under review']).order('submitted_at').order('id').range(from,to);if(r.error)throw r.error;return r.data||[];});applicationState='ready';}catch{applicationState='error';}});
    loading=jobs.length;render();
    await Promise.allSettled(jobs.map(async job=>{await job();if(token!==generation||!root.isConnected)return;loading--;render();}));
    if(token===generation){loading=0;refresh.disabled=false;render();}
  }
  refresh.disabled=store.isLoading();
  render();
  void store.ensureCollections(dataForRoute('home')).then(()=>{if(root.isConnected)return loadExtras();}).catch(()=>{if(root.isConnected){refresh.disabled=false;render();}});
}
