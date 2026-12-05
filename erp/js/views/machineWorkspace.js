import { el } from '../utils.js';
import { getCurrentUser } from '../session.js';
import { isOperatorAccount } from '../operatorPortalData.js';
import { renderOperatorDashboard } from './operatorDashboard.js';
import { renderMachineStatusReport } from './machineStatusReport.js';
import { renderDozerIssues } from './dozerIssues.js';

export function renderMachineWorkspace(container, {issues=false}={}) {
  if(isOperatorAccount(getCurrentUser()))return renderOperatorDashboard(container,{issuesOnly:true});
  container.replaceChildren();
  const tabs=el('div',{class:'tab-bar','aria-label':'Machine status and maintenance'});
  const body=el('div');
  const overview=el('button',{type:'button',class:'tab-btn',onClick:()=>show(false)},'Daily overview');
  const faults=el('button',{type:'button',class:'tab-btn',onClick:()=>show(true)},'Faults & repairs');
  tabs.append(overview,faults);container.append(tabs,body);
  function show(isIssues){overview.classList.toggle('active',!isIssues);faults.classList.toggle('active',isIssues);body.replaceChildren();
    if(isIssues)renderDozerIssues(body);else renderMachineStatusReport(body);
  }
  show(issues||new URLSearchParams(location.hash.split('?')[1]||'').get('tab')==='Faults & repairs');
}
export function renderMachineFaults(container){return renderMachineWorkspace(container,{issues:true});}
