import { el } from '../utils.js';
import { getCurrentUser } from '../session.js';
import { isOperatorAccount } from '../operatorPortalData.js';
import { supabase } from '../supabaseClient.js';
import { renderOperatorDashboard } from './operatorDashboard.js';
import { renderMachineStatusReport } from './machineStatusReport.js';
import { renderDozerIssues } from './dozerIssues.js';
import { loadDataView } from '../pageModules.js';
import { renderLazyPanel } from '../lazyPanel.js';
import { canManageMachineCases } from '../machineScope.js';

export function renderMachineWorkspace(container, {issues=false}={}) {
  if(isOperatorAccount(getCurrentUser()))return renderOperatorDashboard(container,{issuesOnly:true});
  container.replaceChildren();
  const workspace=el('section',{class:'maintenance-workspace'});container.append(workspace);container=workspace;
  if(getCurrentUser()?.id==='EMP-8'&&getCurrentUser()?.accessTier==='Staff'){
    const notice=el('p',{class:'backup-warning',role:'status',style:'display:none;padding:12px'});container.appendChild(notice);
    supabase.rpc('can_manage_machine_issue',{p_project:'*'}).then(result=>{
      if(!notice.isConnected)return;
      if(result.error||!result.data){notice.textContent='Machine-management setup is pending. Ask the administrator to run the shared machine repairs SQL so your reporting and response permissions are activated.';notice.style.display='block';}
    }).catch(()=>{if(notice.isConnected){notice.textContent='Machine-management readiness could not be checked. Refresh or ask your administrator.';notice.style.display='block';}});
  }
  const tabs=el('div',{class:'tab-bar','aria-label':'Machine status and maintenance'});
  const body=el('div');
  const overview=el('button',{type:'button',class:'tab-btn',onClick:()=>show(false)},'Daily overview');
  const faults=el('button',{type:'button',class:'tab-btn',onClick:()=>show(true)},'Faults & repairs');
  const suggested=el('button',{type:'button',class:'tab-btn',onClick:()=>show('suggested')},'Suggested problems');
  tabs.append(overview,faults);if(canManageMachineCases(getCurrentUser()))tabs.append(suggested);container.append(tabs,body);
  function show(view){const isIssues=view===true;const isSuggested=view==='suggested';overview.classList.toggle('active',!isIssues&&!isSuggested);faults.classList.toggle('active',isIssues);suggested.classList.toggle('active',isSuggested);body.replaceChildren();
    if(isSuggested)renderLazyPanel(body,()=>loadDataView('views/dozerProblemSuggestions.js',()=>import('./dozerProblemSuggestions.js').then(m=>m.renderDozerProblemSuggestions)));
    else if(isIssues)renderDozerIssues(body);else renderMachineStatusReport(body);
  }
  const wanted=new URLSearchParams(location.hash.split('?')[1]||'').get('tab');
  show(wanted==='Suggested problems'&&canManageMachineCases(getCurrentUser())?'suggested':(issues||wanted==='Faults & repairs'));
}
export function renderMachineFaults(container){return renderMachineWorkspace(container,{issues:true});}
