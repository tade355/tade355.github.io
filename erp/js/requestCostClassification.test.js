import test from 'node:test';
import assert from 'node:assert/strict';
import { requestLineCategory, requestLineDescription, requestCategoryLabel } from './requestCostClassification.js';
import { buildMaintenanceCostReport } from './maintenanceCostReport.js';
import { additionalOperatingCosts } from './additionalOperatingCosts.js';
import { maintenanceSources, jobCandidates } from './maintenanceJobs.js';
import { maintenanceBasis } from './dashboardBasis.js';
import { financialActivity, expenseLedgerRows } from './financialActivity.js';
const date='2026-11-18',project='Test project';
const mixed=()=>({id:'TEST-MIXED',date,project,costHead:'Other',status:'Paid',paidAmount:100,
  items:[{description:'[Category: Maintenance] [TEST-DOZER] Pump',quantity:1,rate:40,amount:40},
    {description:'[Category: Manual Operations] Root picking',quantity:1,rate:60,amount:60}]});
test('mixed paid request splits reporting costs without changing its financial total',()=>{
 const request=mixed(),before=JSON.stringify(request),ctx={fundRequests:[request]};
 const maintenance=buildMaintenanceCostReport(ctx,{from:date,to:date});
 const operations=additionalOperatingCosts(ctx,project,date,date,date);
 assert.equal(maintenance.total,40);assert.equal(maintenance.byDozer[0].dozer,'TEST-DOZER');
 assert.equal(operations.manualOperations,60);assert.equal(operations.provisional,0);
 assert.equal(maintenance.total+operations.manualOperations,request.paidAmount);
 assert.equal(maintenanceBasis({fundRequests:[request],expenses:[],fundRequestTotal:r=>r.items.reduce((s,i)=>s+i.amount,0),pms:{maintenance:0}}),40);
 assert.equal(JSON.stringify(request),before);
 assert.equal(requestCategoryLabel(request),'Mixed: Bulldozer maintenance / Manual Operations');
});
test('line tag overrides the parent, while untagged legacy items retain their category',()=>{
 const r={costHead:'Maintenance'};
 assert.equal(requestLineCategory(r,{description:'[Category: Manual Operations] Root picking'}),'Manual Operations');
 assert.equal(requestLineCategory(r,{description:'Oil'}),'Maintenance');
 assert.equal(requestLineDescription({description:'[Category: Maintenance] [TEST-DOZER] Oil'}),'[TEST-DOZER] Oil');
 assert.equal(requestLineCategory(r,{description:'[Category: Unknown] Oil'}),'Maintenance');
});
test('job evidence retains original snapshots and stable line indexes',()=>{
 const request=mixed(),sources=maintenanceSources({fundRequests:[request]});
 assert.equal(sources[0].equipment,'TEST-DOZER');assert.equal(sources[0].category,'Maintenance');
 assert.equal(sources[0].snapshot.description,request.items[0].description);
 assert.equal(sources[1].index,1);assert.equal(sources[1].category,'Manual Operations');
 assert.equal(jobCandidates({id:'JOB',equipment:'TEST-DOZER'},[],sources).length,1);
});
test('mixed linked payment expenses do not duplicate either classified cost',()=>{
 const request=mixed(),ctx={fundRequests:[request],expenses:[
  {id:'EXP-M',date,project,category:'Maintenance',equipment:'TEST-DOZER',amount:40,fundRequestId:request.id},
  {id:'EXP-O',date,project,category:'Manual Operations',amount:60,fundRequestId:request.id}]};
 assert.equal(buildMaintenanceCostReport(ctx,{from:date,to:date}).total,40);
 assert.equal(additionalOperatingCosts(ctx,project,date,date,date).manualOperations,60);
});
test('rejected, other-project and out-of-period manual lines do not enter profit',()=>{
 const r=mixed();
 assert.equal(additionalOperatingCosts({fundRequests:[{...r,status:'Rejected'}]},project,date,date,date).manualOperations,0);
 assert.equal(additionalOperatingCosts({fundRequests:[r]},'Elsewhere',date,date,date).manualOperations,0);
 assert.equal(additionalOperatingCosts({fundRequests:[r]},project,'2026-11-19','2026-11-20','2026-11-20').manualOperations,0);
});
test('cash and commitments classify mixed costs while preserving paid and authorized totals',()=>{
 const request=mixed();
 const cash=financialActivity({fundRequests:[request]});
 assert.deepEqual(cash.map(r=>[r.costHead,r.amount]),[['Maintenance',40],['Manual Operations',60]]);
 assert.equal(cash.reduce((s,r)=>s+r.amount,0),100);
 const commitment=financialActivity({fundRequests:[{...request,status:'Partially Approved',approvedAmount:50}]},'commitments');
 assert.deepEqual(commitment.map(r=>r.amount),[20,30]);
});
test('linked cash payment and residual split once, with the same original references',()=>{
 const request=mixed(),ctx={fundRequests:[request],expenses:[{id:'EXP-TEST',date,project,category:'Other',description:'Payment',amount:50,fundRequestId:request.id}]};
 const rows=financialActivity(ctx),ledger=expenseLedgerRows(ctx);
 assert.equal(rows.reduce((s,r)=>s+r.amount,0),100);
 assert.equal(rows.filter(r=>r.costHead==='Maintenance').reduce((s,r)=>s+r.amount,0),40);
 assert.equal(ledger.reduce((s,r)=>s+r.amount,0),100);
 assert.equal(ledger.filter(r=>r.category==='Maintenance').reduce((s,r)=>s+r.amount,0),40);
 assert.deepEqual([...new Set(ledger.map(r=>r.sourceId))].sort(),['EXP-TEST','TEST-MIXED']);
});


test('vehicle maintenance remains separate from dozer maintenance and reaches accounting',async()=>{
 const {EXPENSE_CATEGORIES}=await import('./constants.js');
 assert.ok(EXPENSE_CATEGORIES.includes('Vehicle Maintenance'));
 const request={id:'TEST-VEHICLE',date,project,costHead:'Vehicle Maintenance',status:'Paid',paidAmount:15000,items:[{description:'Pickup repair',amount:15000}]};
 assert.equal(requestCategoryLabel(request),'Vehicle maintenance');
 assert.equal(requestLineCategory(request,request.items[0]),'Vehicle Maintenance');
 const cash=financialActivity({fundRequests:[request]});
 assert.equal(cash[0].costHead,'Vehicle Maintenance');
 assert.equal(cash[0].amount,15000);
 assert.equal(maintenanceBasis({fundRequests:[request],expenses:[],fundRequestTotal:r=>r.items.reduce((s,i)=>s+i.amount,0),pms:{maintenance:0}}),0);
});
