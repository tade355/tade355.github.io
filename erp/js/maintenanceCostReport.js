import { linkedMaintenanceAllocations, maintenanceSources } from './maintenanceJobs.js';
import { maintenanceFuelDetails } from './fuelLedger.js';
import { isLowbedCost } from './projectLogistics.js';
import { requestLineCategory, requestLineDescription } from './requestCostClassification.js';
export const UNALLOCATED_MAINTENANCE='Unallocated / shared — review';
const sum=rows=>rows.reduce((s,r)=>s+r.amount,0);
const validAmount=value=>Number.isFinite(Number(value))&&Number(value)>0;
function component(item) {
 if(/\b(oil|grease|lubricant|fluid)\b/i.test(item))return 'Oil / lubricants';
 if(/\b(workmanship|labou?r|mechanic fee|service fee|welding)\b/i.test(item))return 'Labour / workmanship';
 if(/\b(transport|delivery|fare|waybill)\b/i.test(item))return 'Transport';
 if(/\b(part|filter|bolt|nut|seal|bearing|hose|pump|track|battery|belt)\b/i.test(item))return 'Parts';
 return 'Other / unclassified';
}
export function buildMaintenanceCostReport(ctx,{from='',to='',dozers=[]}={}) {
 if(from&&to&&from>to)throw new Error('Start date must be on or before end date.');
 const inRange=date=>!!date&&(!from||date>=from)&&(!to||date<=to);
 const links=ctx.maintenanceJobLinks||[],jobs=ctx.maintenanceLogs||[];
 const sources=maintenanceSources({fundRequests:ctx.fundRequests||[],expenses:ctx.expenses||[]});
 const rows=[],warnings=[];
 const requests=(ctx.fundRequests||[]).filter(r=>(r.items||[]).some(item=>requestLineCategory(r,item)==='Maintenance')&&(['Approved','Partially Approved','Paid'].includes(r.status)||/\bincurred\b/i.test([r.description,r.notes].join(' '))));
 const canonicalRequests=new Set(requests.map(r=>r.id));
 function add(record,description,value,source,collection,index=0,explicitComponent) {
  if(!validAmount(value))return;
  const amount=Number(value),tag=/^\[([^\]]+)\]\s*(.*)$/.exec(description||'');
  const item=(tag?tag[2]:description)||'Unitemised maintenance';
  const reference=record.id;
  const allocations=collection?linkedMaintenanceAllocations(collection,reference,index,amount,links,jobs,sources):[];
  const base={date:record.date,item,source,reference,project:record.project||record.siteName||'',component:explicitComponent||component(item)};
  if(allocations.length) {
   allocations.forEach(a=>{
    const link=links.find(l=>l.active!==false&&l.sourceCollection===collection&&l.sourceId===reference&&l.lineIndex===index&&l.jobId===a.jobId);
    rows.push({...base,dozer:a.dozer,amount:a.amount,jobId:a.jobId,component:explicitComponent||({'Oil / lubricant':'Oil / lubricants',Other:'Other / unclassified'}[link?.component]||link?.component)||base.component});
   });
  } else {
   const name=tag?tag[1]:String(record.equipment||'').trim();
   rows.push({...base,dozer:name&&!name.includes(',')?name:UNALLOCATED_MAINTENANCE,amount,jobId:null});
   if(collection&&links.some(l=>l.active!==false&&l.sourceCollection===collection&&l.sourceId===reference&&l.lineIndex===index))warnings.push('Review changed or missing job allocation: '+reference+' line '+(index+1));
  }
 }
 requests.filter(r=>inRange(r.date)).forEach(r=>(r.items||[]).forEach((item,index)=>{
  const description=requestLineDescription(item);
  if(requestLineCategory(r,item)==='Maintenance'&&!isLowbedCost({description:description||r.description}))add(r,description,item.amount,'Maintenance request', 'fundRequests',index);
 }));
 (ctx.expenses||[]).filter(r=>r.category==='Maintenance'&&inRange(r.date)&&!isLowbedCost(r)&&!canonicalRequests.has(r.fundRequestId)&&!String(r.id||'').startsWith('FUEL-WF:'))
  .forEach(r=>add(r,r.description,r.amount,'Direct expense','expenses'));
 (ctx.fuelWorkflows||[]).filter(r=>r.kind==='Cost'&&r.data?.category==='Maintenance'&&!canonicalRequests.has(r.data.linkedFundRequestId)).forEach(r=>{
  const start=r.data.incurredDate,end=r.data.incurredTo||start;
  if(!start||!end||end<start||(from&&end<from)||(to&&start>to))return;
  const first=from&&from>start?from:start,last=to&&to<end?to:end;
  const totalDays=Math.round((new Date(end+'T00:00:00Z')-new Date(start+'T00:00:00Z'))/86400000)+1;
  const days=Math.round((new Date(last+'T00:00:00Z')-new Date(first+'T00:00:00Z'))/86400000)+1;
  if(!(totalDays>0&&days>0))return;
  const description=r.data.description||r.data.reason||'Earlier maintenance cost';
  if(!isLowbedCost({description}))add({...r,date:first,equipment:r.data.equipment,project:r.project},description,Number(r.data.amount)*days/totalDays,'Earlier incurred cost (period allocation)');
 });
 (ctx.dieselSiteDistributions||[]).filter(r=>inRange(r.date)).forEach(r=>{
  const fuel=maintenanceFuelDetails(r);
  if(fuel)add(r,'Maintenance diesel — '+fuel.kind+' ('+fuel.hours+' hrs)',fuel.cost,'Maintenance fuel consumption',null,0,'Maintenance diesel');
 });
 const selected=new Set(dozers);
 const visible=rows.filter(r=>!selected.size||selected.has(r.dozer)).sort((a,b)=>a.date.localeCompare(b.date)||a.dozer.localeCompare(b.dozer)||a.reference.localeCompare(b.reference));
 const byDozer=new Map(),byComponent=new Map();
 for(const r of visible) {
  if(!byDozer.has(r.dozer))byDozer.set(r.dozer,{dozer:r.dozer,amount:0,records:0,components:{}});
  const d=byDozer.get(r.dozer);d.amount+=r.amount;d.records++;d.components[r.component]=(d.components[r.component]||0)+r.amount;
  byComponent.set(r.component,(byComponent.get(r.component)||0)+r.amount);
 }
 // Include selected dozers with no recorded cost so a zero is explicit.
 for(const name of dozers)if(!byDozer.has(name))byDozer.set(name,{dozer:name,amount:0,records:0,components:{}});
 const logs=jobs.filter(r=>inRange(r.completedDate||r.date)&&(!selected.size||selected.has(r.equipment)));
 const unallocated=rows.filter(r=>r.dozer===UNALLOCATED_MAINTENANCE);
 return {from,to,dozers:[...dozers],rows:visible,total:sum(visible),byDozer:[...byDozer.values()].sort((a,b)=>b.amount-a.amount||a.dozer.localeCompare(b.dozer)),
  byComponent:[...byComponent].map(([component,amount])=>({component,amount})).sort((a,b)=>b.amount-a.amount),
  unallocated,unallocatedTotal:sum(unallocated),supportingLogs:logs,loggedTotal:logs.reduce((s,r)=>s+(Number(r.cost)||0),0),warnings:[...new Set(warnings)]};
}
