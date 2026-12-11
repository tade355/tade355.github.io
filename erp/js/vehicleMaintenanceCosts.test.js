import test from 'node:test';
import assert from 'node:assert/strict';
import {vehicleMaintenanceCosts} from './vehicleMaintenanceCosts.js';
const project='Test project',date='2026-12-10',today='2026-12-11';
const request=(patch={})=>({id:'V1',project,date,status:'Approved',costHead:'Vehicle Maintenance',description:'Pickup repairs',items:[{description:'Repairs',amount:20000}],...patch});
const total=(ctx,from=date,to=today)=>vehicleMaintenanceCosts(ctx,project,from,to,today).total;

test('approval cost stays constant through partial and full payment, including linked expenses',()=>{
 const original=request();
 assert.equal(total({fundRequests:[original]}),20000);
 for(const paidAmount of [5000,20000])assert.equal(total({fundRequests:[{...original,status:'Paid',paidAmount}],fundRequestPayments:[{requestId:'V1',amount:paidAmount}],expenses:[{id:'PAY',fundRequestId:'V1',project,date,category:'Vehicle Maintenance',amount:paidAmount}]}),20000);
});
test('a payment in a later reporting window cannot become a second repair cost',()=>{
 const ctx={fundRequests:[request({date:'2026-12-01',status:'Paid'})],expenses:[{id:'PAY',fundRequestId:'V1',project,date,category:'Vehicle Maintenance',amount:20000}]};
 assert.equal(total(ctx),0);assert.equal(total(ctx,'2026-12-01'),20000);
});
test('partial approval uses authorized cost, while pending, rejected and other projects are excluded',()=>{
 assert.equal(total({fundRequests:[request({status:'Partially Approved',approvedAmount:8000,paidAmount:3000})]}),8000);
 for(const patch of [{status:'Pending'},{status:'Rejected'},{project:'Another project'},{date:'2026-12-12'},{approvedAmount:0}])assert.equal(total({fundRequests:[request(patch)]}),0);
});
test('standalone expenses count once and linked payment entries do not change the original project',()=>{
 const expense={id:'DIRECT',project,date,category:'Vehicle Maintenance',amount:5000};
 const ctx={fundRequests:[request()],expenses:[expense,expense,{...expense,id:'PAY',requestId:'V1',amount:20000}]};
 assert.equal(total(ctx),25000);
 assert.equal(total({fundRequests:[request({project:'Another project'})],expenses:[{...expense,fundRequestId:'V1'}]}),0);
});
test('separate vehicle costs are not mixed into dozer repairs or recounted from duplicated request IDs',()=>{
 assert.equal(total({fundRequests:[request(),request(),request({id:'DOZER',costHead:'Maintenance'})]}),20000);
 assert.equal(total({fundRequests:[request({date:'2026-10-01'})]},'2026-10-01'),20000);
});
