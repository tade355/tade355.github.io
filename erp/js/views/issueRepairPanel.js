import { supabase } from '../supabaseClient.js';
import { store } from '../store.js';
import { el } from '../utils.js';
import { formatDateTime } from '../clockFormat.js';

export async function appendIssueRepairPanel(card,issue,{canManage=false}={}){
  const panel=el('details',{class:'issue-repair-panel'},[el('summary',{},'Repair job & response history')]);card.appendChild(panel);
  const body=el('div',{class:'issue-repair-body'});panel.appendChild(body);
  const [events,links]=await Promise.all([
    supabase.from('dozer_issue_updates').select('id,status,response,actor_id,created_at').eq('issue_id',issue.id).order('created_at',{ascending:true}),
    supabase.from('dozer_issue_jobs').select('maintenance_log_id').eq('issue_id',issue.id),
  ]);
  if(!panel.isConnected)return;
  if(events.error||links.error){body.appendChild(el('p',{class:'section-subtitle'},'Current status and replies are available. Install the shared machine repairs SQL to enable permanent response history and job links.'));return;}
  if(!events.data?.length)body.appendChild(el('p',{class:'section-subtitle'},'No response history has been recorded yet. The original report and latest response are shown above; permanent history starts after setup.'));
  for(const update of events.data||[]){const actor=store.get('employees').find(e=>e.id===update.actor_id)?.name||'Maintenance team';body.appendChild(el('p',{class:'repair-history-entry',style:'white-space:pre-wrap'},`${formatDateTime(update.created_at)} · ${actor} · ${update.status}${update.response?'\n'+update.response:''}`));}
  const linked=links.data?.[0]?.maintenance_log_id;
  if(linked){body.appendChild(el('p',{},`Linked maintenance job: ${linked}`));return;}
  if(!canManage||issue.status==='Resolved')return;
  const jobs=store.get('maintenanceLogs').filter(j=>j.equipment===issue.equipment&&j.project===issue.project&&j.status!=='Completed');
  const choice=el('select',{'aria-label':`Repair job for ${issue.equipment}`},[el('option',{value:''},'Create a new repair job'),...jobs.map(j=>el('option',{value:j.id},`${j.id} — ${j.description}`))]);
  const message=el('p',{role:'status'});
  const link=el('button',{type:'button',class:'btn btn-ghost',onClick:async()=>{
    link.disabled=true;const result=await supabase.rpc('erp_link_machine_repair',{p_issue_id:issue.id,p_job_id:choice.value||null});
    if(result.error){message.textContent=result.error.message||'Repair job could not be linked.';link.disabled=false;}
    else{message.textContent=`Linked maintenance job: ${result.data}. No payment was created.`;choice.disabled=true;}
  }},'Link / start repair job');
  body.append(el('p',{},'Link an existing open job to avoid creating the same repair twice.'),choice,link,message);
}
