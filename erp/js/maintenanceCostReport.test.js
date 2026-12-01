import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMaintenanceCostReport, UNALLOCATED_MAINTENANCE } from './maintenanceCostReport.js';
import { maintenanceCostReportHtml } from './maintenanceCostReportHtml.js';
const request=(id,date,equipment,amount,description='Filters')=>({id,date,equipment,costHead:'Maintenance',status:'Approved',items:[{description,amount,quantity:1,unit:'item'}]});
test('request, payment-related expense, purchase order, stock issue and log are not added twice',()=>{
 const ctx={fundRequests:[request('REQ','2020-01-01','TEST-A',100)],expenses:[{id:'EXP',date:'2020-01-01',category:'Maintenance',fundRequestId:'REQ',equipment:'TEST-A',amount:100}],purchaseOrders:[{amount:100}],dozerPartWithdrawals:[{quantity:1}],maintenanceLogs:[{id:'JOB',equipment:'TEST-A',date:'2020-01-01',cost:100}]};
 const r=buildMaintenanceCostReport(ctx,{from:'2020-01-01',to:'2020-01-02'});
 assert.equal(r.total,100);assert.equal(r.loggedTotal,100);assert.equal(r.rows.length,1);
});
test('one or several selected dozers have individual and combined totals including zero-cost selections',()=>{
 const ctx={fundRequests:[request('A','2020-01-01','TEST-A',100),request('B','2020-01-01','TEST-B',200),request('C','2020-01-01','TEST-C',300)]};
 const r=buildMaintenanceCostReport(ctx,{dozers:['TEST-A','TEST-B','TEST-Z']});
 assert.equal(r.total,300);assert.equal(r.byDozer.find(d=>d.dozer==='TEST-Z').amount,0);assert.equal(r.byDozer.length,3);
});
test('date boundaries are inclusive',()=>{
 const ctx={fundRequests:[request('A','2020-01-01','TEST-A',100),request('B','2020-01-02','TEST-A',200),request('C','2020-01-03','TEST-A',300)]};
 assert.equal(buildMaintenanceCostReport(ctx,{from:'2020-01-02',to:'2020-01-02'}).total,200);
});
test('unallocated costs are visible but not assigned to selected machines',()=>{
 const ctx={fundRequests:[request('A','2020-01-01','TEST-A',100),request('SHARED','2020-01-01','TEST-A, TEST-B',200)]};
 const one=buildMaintenanceCostReport(ctx,{dozers:['TEST-A']});assert.equal(one.total,100);assert.equal(one.unallocatedTotal,200);
 const all=buildMaintenanceCostReport(ctx);assert.equal(all.total,300);assert.ok(all.byDozer.some(d=>d.dozer===UNALLOCATED_MAINTENANCE));
});
test('reviewed job allocations split the original amount once',()=>{
 const req=request('SHARED','2020-01-01','',100);
 const snapshot={date:req.date,description:'Filters',quantity:1,unit:'item',amount:100,equipment:null,project:null,status:'Approved'};
 const ctx={fundRequests:[req],maintenanceLogs:[{id:'JOB-A',equipment:'TEST-A'},{id:'JOB-B',equipment:'TEST-B'}],maintenanceJobLinks:[
  {id:'L-A',jobId:'JOB-A',sourceCollection:'fundRequests',sourceId:'SHARED',lineIndex:0,allocationAmount:60,component:'Parts',sourceSnapshot:snapshot},
  {id:'L-B',jobId:'JOB-B',sourceCollection:'fundRequests',sourceId:'SHARED',lineIndex:0,allocationAmount:40,component:'Parts',sourceSnapshot:snapshot},
 ]};
 const r=buildMaintenanceCostReport(ctx);assert.equal(r.total,100);assert.equal(r.byDozer.find(d=>d.dozer==='TEST-A').amount,60);
});
test('source changes cannot silently reassign costs',()=>{
 const req=request('R','2020-01-01','',100);
 const ctx={fundRequests:[req],maintenanceLogs:[{id:'JOB-A',equipment:'TEST-A'}],maintenanceJobLinks:[{jobId:'JOB-A',sourceCollection:'fundRequests',sourceId:'R',lineIndex:0,allocationAmount:100,sourceSnapshot:{amount:99}}]};
 const r=buildMaintenanceCostReport(ctx);assert.equal(r.total,100);assert.equal(r.unallocatedTotal,100);assert.equal(r.warnings.length,1);
});
test('earlier costs spanning days are prorated over the selected period',()=>{
 const ctx={fuelWorkflows:[{id:'COST',kind:'Cost',data:{category:'Maintenance',equipment:'TEST-A',amount:400,incurredDate:'2020-01-01',incurredTo:'2020-01-04'}}]};
 assert.equal(buildMaintenanceCostReport(ctx,{from:'2020-01-02',to:'2020-01-03'}).total,200);
});
test('maintenance test-running fuel is included once',()=>{
 const ctx={dieselSiteDistributions:[{id:'FUEL',date:'2020-01-01',equipment:'TEST-A',purpose:'Tank Drill',litres:40,notes:'[MAINTENANCE FUEL] '+JSON.stringify({kind:'Test running',hours:2,unitPrice:10})}]};
 const r=buildMaintenanceCostReport(ctx);assert.equal(r.total,400);assert.equal(r.byComponent[0].component,'Maintenance diesel');
});
test('lowbed is excluded while mixed-request repair lines remain visible',()=>{
 const r=request('MIX','2020-01-01','TEST-A',100);r.items.push({description:'Lowbed mobilisation',amount:1000});
 assert.equal(buildMaintenanceCostReport({fundRequests:[r]}).total,100);
});
test('pending costs need an incurred marker and linked duplicates use the canonical source date',()=>{
 const pending={...request('P','2020-01-01','TEST-A',100),status:'Pending'};
 assert.equal(buildMaintenanceCostReport({fundRequests:[pending]}).total,0);
 pending.notes='Cost incurred';assert.equal(buildMaintenanceCostReport({fundRequests:[pending]}).total,100);
 const ctx={fundRequests:[request('OLD','2020-01-01','TEST-A',100)],expenses:[{id:'PAYMENT',category:'Maintenance',date:'2020-01-02',equipment:'TEST-A',amount:100,fundRequestId:'OLD'}]};
 assert.equal(buildMaintenanceCostReport(ctx,{from:'2020-01-02',to:'2020-01-02'}).total,0);
});
test('HTML contains selected group totals and escaped item text',()=>{
 const r=buildMaintenanceCostReport({fundRequests:[request('A','2020-01-01','TEST-A',100,'<script>bad</script>')]},{dozers:['TEST-A','TEST-Z']});
 const h=maintenanceCostReportHtml(r);assert.ok(h.includes('Totals by dozer'));assert.ok(h.includes('TEST-Z'));assert.ok(h.includes('&lt;script&gt;bad&lt;/script&gt;'));assert.ok(!h.includes('<script>bad</script>'));
});
test('invalid date order is rejected',()=>{
 assert.throws(()=>buildMaintenanceCostReport({},{from:'2020-02-01',to:'2020-01-01'}),/Start date/);
});
