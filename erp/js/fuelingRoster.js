import { machineProjectAsOf, datedMachineProject } from './selectionOptions.js';
import { workReportMachineKey } from './workReportCoverage.js';
const statusName=value=>{
 const s=String(value||'').trim().toLowerCase();
 return s==='active'?'Active':['idle','not active'].includes(s)?'Idle':['breakdown','down','under maintenance'].includes(s)?'Under Maintenance':'Unreported';
};
export function buildFuelingRoster(ctx,{project,planDate,knownRedeployments={},includeInactive=false}) {
 const key=workReportMachineKey;
 const registry=new Map();
 for(const item of ctx.inventory||[]) {
  if(item.category!=='Heavy Equipment')continue;
  const inactive=[item.demobilizedAt,item.archivedAt,item.withdrawnAt,item.disengagedAt].filter(Boolean).some(d=>String(d).slice(0,10)<=planDate);
  if(inactive||(['demobilized','archived','withdrawn','disengaged','retired'].includes(String(item.fleetStatus||'').toLowerCase())&&!item.demobilizedAt&&!item.archivedAt&&!item.withdrawnAt&&!item.disengagedAt))continue;
  const k=key(item.name);if(!k)continue;
  if(!registry.has(k)||item.name===k)registry.set(k,item);
 }
 const latestPlans=new Map();
 for(const plan of (ctx.fuelWorkflows||[]).filter(p=>p.kind==='Fuel'&&p.data?.supplyDate===planDate&&!['Draft','Rejected','Cancelled','Canceled'].includes(p.status)&&Array.isArray(p.data?.planningRows))
  .sort((a,b)=>String(b.updatedAt||b.createdAt||'').localeCompare(String(a.updatedAt||a.createdAt||'')))) {
  if(!latestPlans.has(plan.project))latestPlans.set(plan.project,plan);
 }
 const rows=[],warnings=[];
 for(const [canonical,item] of registry) {
  const aliases=new Set([item.name,item.assetCode,item.sku].filter(Boolean).map(key));
  const reports=(ctx.machineStatusReports||[]).filter(r=>r.date<=planDate)
   .flatMap(r=>(r.lines||[]).filter(l=>aliases.has(key(l.equipment))).map(l=>({...l,project:r.project,date:r.date,stamp:r.updatedAt||r.createdAt||'',reportId:r.id})))
   .sort((a,b)=>b.date.localeCompare(a.date)||b.stamp.localeCompare(a.stamp));
  const exact=reports.find(r=>r.date===planDate&&statusName(r.status)!=='Unreported');
  const planMatches=[...latestPlans.values()].flatMap(p=>p.data.planningRows.filter(r=>key(r.name||r.equipment)===canonical).map(row=>({plan:p,row})));
  const datedProject=datedMachineProject(item,planDate,knownRedeployments[item.name]);
  const eligiblePlans=datedProject?planMatches.filter(p=>p.plan.project===datedProject):planMatches;
  const matchingPlan=eligiblePlans.filter(p=>project==='all'||p.plan.project===project)[0];
  const fallbackProject=machineProjectAsOf(item,planDate,ctx.operations||[],ctx.machineStatusReports||[],ctx.today||'',knownRedeployments[item.name]);
  if(exact?.project&&matchingPlan&&exact.project!==matchingPlan.plan.project)warnings.push(item.name+': the dated machine-status project differs from the submitted fuel plan. Review the planned project before fueling.');
  if(datedProject&&exact?.project&&exact.project!==datedProject)warnings.push(item.name+': the status report lists '+exact.project+' but the dated fleet assignment is '+datedProject+'. Review the report; the fleet assignment controls the roster.');
  if(datedProject&&planMatches.some(p=>p.plan.project!==datedProject))warnings.push(item.name+': a saved fuel plan lists another project. The dated assignment to '+datedProject+' takes priority; review the saved plan.');
  const assignedProject=datedProject||exact?.project||matchingPlan?.plan.project||fallbackProject;
  if(project!=='all'&&assignedProject!==project)continue;
  let status,basis,explicit=false;
  if(exact) {
   status=statusName(exact.status);basis='Machine status for '+planDate;explicit=true;
   if(matchingPlan&&!!matchingPlan.row.active!==(status==='Active'))warnings.push(item.name+': the submitted fuel plan differs from the machine status for '+planDate+'. Status is shown for reference; review the saved manual fuel selection.');
  } else if(matchingPlan) {
   status=matchingPlan.row.active===true?'Active':'Idle';basis='Submitted fuel plan '+matchingPlan.plan.id;explicit=true;
  } else {
   status=reports.length?statusName(reports[0].status):statusName(item.fleetStatus||'Active');
   basis=reports.length?'Latest machine status '+reports[0].date:'Fleet assignment fallback';
  }
  const displayStatus=exact?status:reports.length?statusName(reports[0].status):statusName(item.fleetStatus||'Active');
  if(includeInactive||status==='Active')rows.push({equipment:item.name,project:assignedProject,status:includeInactive?displayStatus:status,basis,explicit,selectedByPlan:matchingPlan?.row.active});
 }
 for(const plan of latestPlans.values()) {
  if(project!=='all'&&plan.project!==project)continue;
  for(const row of plan.data.planningRows.filter(r=>r.active===true))if(!registry.has(key(row.name||row.equipment)))warnings.push('Submitted plan lists '+(row.name||row.equipment)+' outside the eligible fleet. Review its fleet record.');
 }
 return {planDate,rows:rows.sort((a,b)=>a.equipment.localeCompare(b.equipment)),warnings:[...new Set(warnings)]};
}
