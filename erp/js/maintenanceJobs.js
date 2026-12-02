// Traceability only: linking evidence never posts an expense, payment or stock movement.
import { requestLineCategory, requestLineDescription } from './requestCostClassification.js';
export const JOB_SOURCE_COLLECTIONS=['fundRequests','purchaseOrders','expenses','dozerPartWithdrawals','inventoryWithdrawals','maintenanceLogs'];
export const JOB_COMPONENTS=['Parts','Oil / lubricant','Labour / workmanship','Transport','Other'];
export function stagesForSource(collection) {
 return ({fundRequests:['Requested','Received','Reference'],purchaseOrders:['Requested','Received','Reference'],expenses:['Reference'],dozerPartWithdrawals:['Issued','Installed / used'],inventoryWithdrawals:['Issued','Installed / used'],maintenanceLogs:['Reference','Service completed']})[collection] || [];
}
export function maintenanceSources(ctx) {
 const result=[];
 for(const collection of JOB_SOURCE_COLLECTIONS)for(const record of ctx[collection] || []) {
  const lines=['fundRequests','purchaseOrders'].includes(collection)?record.items || []:[record];
  lines.forEach((line,index)=>{
   const description=line.description || line.partName || line.itemName || '';
   const classifiedDescription=collection==='fundRequests'?requestLineDescription(line):description;
   const tagged=/^\[([^\]]+)\]\s*(.*)$/.exec(classifiedDescription);
   const equipment=tagged?tagged[1]:record.equipment || '';
   const amount=collection==='purchaseOrders'?Number(line.qty)*Number(line.price):line.amount;
   const quantity=line.quantity ?? line.qty ?? null;
   const snapshot={date:record.date || null,description,quantity,unit:line.unit || null,amount:amount ?? null,equipment:record.equipment || null,project:record.project || record.siteName || null,status:record.status || null};
   result.push({key:collection+':'+record.id+':'+index,collection,id:record.id,index,date:record.date,description,equipment,project:record.project || record.siteName || '',quantity,unit:line.unit || '',amount:amount == null?null:Number(amount),status:record.status || '',fundRequestId:record.fundRequestId || null,snapshot,category:collection==='fundRequests'?requestLineCategory(record,line):record.category || '',record});
  });
 }
 return result;
}
function signature(snapshot) {
 const s=snapshot || {};
 return JSON.stringify(['date','description','quantity','unit','amount','equipment','project'].map(k=>s[k]??null));
}
export function linkState(link,sources) {
 const source=sources.find(s=>s.key===link.sourceCollection+':'+link.sourceId+':'+link.lineIndex);
 return {source,missing:!source,changed:!!source&&signature(link.sourceSnapshot)!==signature(source.snapshot)};
}
export function jobHistory(job,links,sources) {
 return links.filter(l=>l.jobId===job.id&&l.active!==false).map(link=>({link,...linkState(link,sources)})).sort((a,b)=>(a.link.eventDate||'').localeCompare(b.link.eventDate||''));
}
export function jobCandidates(job,links,sources) {
 const linked=new Set(links.filter(l=>l.jobId===job.id&&l.active!==false).map(l=>l.sourceCollection+':'+l.sourceId+':'+l.lineIndex));
 return sources.filter(s=>s.id!==job.id && !linked.has(s.key) && s.equipment===job.equipment).sort((a,b)=>(b.date||'').localeCompare(a.date||''));
}
export function unallocatedSources(links,sources) {
 const linked=new Set(links.filter(l=>l.active!==false).map(l=>l.sourceCollection+':'+l.sourceId+':'+l.lineIndex));
 return sources.filter(s=>!linked.has(s.key) && s.collection!=='maintenanceLogs' &&
  (['dozerPartWithdrawals','inventoryWithdrawals'].includes(s.collection)||s.category==='Maintenance'||/\b(engine oil|hydraulic oil|gear oil|grease|filter|workmanship|repair)\b/i.test(s.description)));
}
export function validateJobCompletion(job) {
 if(job.status!=='Completed')return;
 if(!job.completedDate || job.completedDate<job.date)throw new Error('Enter the completion date on or after the job date.');
 if(!String(job.workDone||'').trim())throw new Error('Describe the work actually completed.');
 if(!job.performedBy&&!String(job.vendorName||job.contractorName||'').trim())throw new Error('Record the mechanic or vendor.');
 if(job.type==='Service' && (job.hourMeter==null || job.hourMeter==='' || job.nextServiceHours==null || job.nextServiceHours==='' || Number(job.nextServiceHours)<=Number(job.hourMeter)))throw new Error('Enter the service hour meter and a later next-service reading.');
}
export function validateJobLink(job,source,link,allLinks) {
 if(!source)throw new Error('Select an existing source record.');
 if(!stagesForSource(source.collection).includes(link.stage))throw new Error('Choose a valid stage for this source.');
 if(['dozerPartWithdrawals','inventoryWithdrawals','maintenanceLogs'].includes(source.collection)&&source.equipment!==job.equipment)throw new Error('This source belongs to another dozer.');
 if(source.collection==='maintenanceLogs'&&source.id===job.id)throw new Error('The job already contains its own service log.');
 if(link.stage==='Received'&&source.collection==='purchaseOrders'&&source.status!=='Received')throw new Error('Mark the purchase order received first.');
 if(link.stage==='Service completed'&&source.status!=='Completed')throw new Error('Complete the service log first.');
 if(['Received','Installed / used','Service completed'].includes(link.stage)&&!link.notes.trim())throw new Error('Describe the installation, use or completed service.');
 if(['Received','Installed / used'].includes(link.stage)&&!(Number(link.quantity)>0))throw new Error('Enter the quantity installed or used.');
 if(!/^\d{4}-\d{2}-\d{2}$/.test(link.eventDate||''))throw new Error('Enter the event date.');
 const peers=allLinks.filter(l=>l.active!==false&&(!link.id||l.id!==link.id)&&l.sourceCollection===source.collection&&l.sourceId===source.id&&l.lineIndex===source.index);
 if(peers.some(l=>l.jobId===job.id))throw new Error('This source is already linked to this job. Update the existing link.');
 const financial=['fundRequests','purchaseOrders','expenses'].includes(source.collection);
 if(financial&&(link.allocationAmount==null||!Number.isFinite(Number(link.allocationAmount))||Number(link.allocationAmount)<0))throw new Error('Enter this dozer’s allocated amount.');
 if(financial&&(source.amount==null||peers.reduce((s,l)=>s+Number(l.allocationAmount||0),0)+Number(link.allocationAmount)>source.amount+0.01))throw new Error('Allocations exceed the source amount.');
 if(!financial&&link.allocationAmount!=null)throw new Error('Stock and service evidence do not create another financial allocation.');
 if(link.quantity!=null && (!(Number(link.quantity)>0)||source.quantity==null||peers.reduce((s,l)=>s+Number(l.quantity||0),0)+Number(link.quantity)>Number(source.quantity)+0.0001))throw new Error('Allocations exceed the source quantity.');
 if(financial&&source.snapshot.equipment!==job.equipment&&!link.notes.trim())throw new Error('Explain this dozer’s share of the cost.');
}

export function linkedMaintenanceAllocations(collection,recordId,index,total,links,jobs,sources) {
 const allocations=links.filter(l=>l.active!==false&&l.sourceCollection===collection&&l.sourceId===recordId&&l.lineIndex===index&&l.allocationAmount!=null)
  .filter(l=>{const s=linkState(l,sources);return !s.missing&&!s.changed;})
  .map(l=>({job:jobs.find(j=>j.id===l.jobId),amount:Number(l.allocationAmount)}))
  .filter(a=>a.job&&Number.isFinite(a.amount)&&a.amount>=0);
 const allocated=allocations.reduce((s,a)=>s+a.amount,0);
 if(!allocations.length||allocated>total+0.01)return [];
 const rows=allocations.map(a=>({dozer:a.job.equipment,amount:a.amount,jobId:a.job.id}));
 if(total-allocated>0.01)rows.push({dozer:'Unallocated / shared — review',amount:total-allocated,jobId:null});
 return rows;
}
