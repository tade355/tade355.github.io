import test from 'node:test';
import assert from 'node:assert/strict';
import { maintenanceSources, jobHistory, jobCandidates, unallocatedSources, validateJobLink, validateJobCompletion, linkedMaintenanceAllocations } from './maintenanceJobs.js';
import { engineServiceStatus } from './serviceTracking.js';
const job={id:'JOB-A',equipment:'TEST-A',date:'2020-01-01'};
const ctx=()=>({fundRequests:[{id:'REQ-A',date:'2020-01-02',status:'Approved',costHead:'Maintenance',items:[{description:'[TEST-A] Filters',quantity:10,unit:'piece',amount:100}]}],dozerPartWithdrawals:[{id:'ISS-A',date:'2020-01-03',equipment:'TEST-A',partName:'Filters',quantity:2}]});
const ref=(source,extra={})=>({jobId:job.id,sourceCollection:source.collection,sourceId:source.id,lineIndex:source.index,stage:'Requested',component:'Parts',eventDate:'2020-01-02',allocationAmount:60,quantity:6,notes:'Shared allocation',sourceSnapshot:source.snapshot,...extra});
test('source lines retain dozer tags and original financial reference',()=>{
 const s=maintenanceSources(ctx());assert.equal(s[0].equipment,'TEST-A');assert.equal(s[0].amount,100);assert.equal(s[1].amount,null);assert.equal(s[0].snapshot.description,'[TEST-A] Filters');
});
test('shared amounts and quantities cannot exceed the original source',()=>{
 const s=maintenanceSources(ctx())[0],peer=ref(s,{id:'LINK-A',jobId:'JOB-B'});
 assert.throws(()=>validateJobLink(job,s,ref(s,{allocationAmount:50}),[peer]),/amount/);
 assert.throws(()=>validateJobLink(job,s,ref(s,{allocationAmount:40,quantity:5}),[peer]),/quantity/);
 assert.doesNotThrow(()=>validateJobLink(job,s,ref(s,{allocationAmount:40,quantity:4}),[peer]));
});
test('same source is linked once per job and inactive links release allocations',()=>{
 const s=maintenanceSources(ctx())[0];assert.throws(()=>validateJobLink(job,s,ref(s),[ref(s)]),/already linked/);
 assert.doesNotThrow(()=>validateJobLink(job,s,ref(s),[ref(s,{active:false})]));
});
test('purchase/payment does not establish installation or service completion',()=>{
 const s=maintenanceSources(ctx())[0];
 assert.throws(()=>validateJobLink(job,s,ref(s,{stage:'Installed / used'}),[]),/valid stage/);
 assert.throws(()=>validateJobLink(job,s,ref(s,{stage:'Received',notes:''}),[]),/Describe/);
 assert.throws(()=>validateJobLink(job,s,ref(s,{stage:'Received',quantity:null}),[]),/quantity/);
});
test('physical stock evidence requires the correct dozer and cannot add costs',()=>{
 const s=maintenanceSources(ctx())[1],l=ref(s,{stage:'Installed / used',quantity:1,allocationAmount:null,notes:'Installed'});
 assert.doesNotThrow(()=>validateJobLink(job,s,l,[]));
 assert.throws(()=>validateJobLink({...job,equipment:'TEST-B'},s,l,[]),/another dozer/);
 assert.throws(()=>validateJobLink(job,s,{...l,allocationAmount:20},[]),/another financial/);
});
test('source changes are flagged, while payment status changes preserve links',()=>{
 const s=maintenanceSources(ctx()),l=ref(s[0]);l.id='LINK-A';
 const paid=s.map(x=>({...x,snapshot:{...x.snapshot,status:'Paid'}}));
 assert.equal(jobHistory(job,[l],paid)[0].changed,false);
 const changed=s.map(x=>({...x,snapshot:{...x.snapshot,amount:999}}));
 assert.equal(jobHistory(job,[l],changed)[0].changed,true);
 assert.equal(jobHistory(job,[l],[])[0].missing,true);
});
test('candidates match a dozer but are never auto-linked',()=>{
 const s=maintenanceSources(ctx()),links=[];
 assert.equal(jobCandidates(job,links,s).length,2);assert.equal(links.length,0);
 assert.equal(jobCandidates({...job,equipment:'OTHER'},links,s).length,0);
});
test('review queue retains shared/unassigned maintenance records',()=>{
 const c=ctx();c.fundRequests[0].items[0].description='Shared repair';
 assert.equal(unallocatedSources([],maintenanceSources(c)).length,2);
});
test('completed service requires work, mechanic, completion date and service readings',()=>{
 const complete={...job,status:'Completed',type:'Service',completedDate:'2020-01-04',workDone:'Service carried out',vendorName:'Example mechanic',hourMeter:200,nextServiceHours:450};
 assert.doesNotThrow(()=>validateJobCompletion(complete));
 for(const patch of [{completedDate:null},{workDone:''},{vendorName:''},{nextServiceHours:100}])assert.throws(()=>validateJobCompletion({...complete,...patch}));
});
test('allocations split costs once and preserve an unallocated remainder',()=>{
 const sources=maintenanceSources(ctx()),links=[ref(sources[0])];
 const rows=linkedMaintenanceAllocations('fundRequests','REQ-A',0,100,links,[job],sources);
 assert.equal(rows.reduce((s,r)=>s+r.amount,0),100);assert.equal(rows[0].amount,60);assert.equal(rows[1].amount,40);
});
test('changed or missing evidence cannot silently reallocate reporting costs',()=>{
 const sources=maintenanceSources(ctx()),l=ref(sources[0]);l.sourceSnapshot.amount=120;
 assert.deepEqual(linkedMaintenanceAllocations('fundRequests','REQ-A',0,100,[l],[job],maintenanceSources(ctx())),[]);
});
test('servicing interval starts at actual completion date',()=>{
 const logs=[{equipment:'TEST-A',date:'2020-01-01',completedDate:'2020-01-04',type:'Service',status:'Completed',description:'Engine service completed'}];
 const ops=[{equipment:'TEST-A',date:'2020-01-02',hoursWorked:8},{equipment:'TEST-A',date:'2020-01-05',hoursWorked:6}];
 assert.equal(engineServiceStatus({name:'TEST-A'},logs,ops,'2020-01-05').hours,6);
 assert.equal(engineServiceStatus({name:'TEST-A'},logs,ops,'2020-01-03').since,null);
});
