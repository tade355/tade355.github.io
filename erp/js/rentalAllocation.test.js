import test from 'node:test';import assert from 'node:assert/strict';import {rentalAllocationPlan} from './rentalAllocation.js';
const inventory=[{name:'A',ownership:'Rented',ownerName:'Vendor Ltd'},{name:'B',ownership:'Rented',ownerName:'Vendor'},{name:'C',ownership:'Rented',ownerName:'Other'}];
const ctx={request:{id:'FR-TEST',status:'Paid',paidAmount:1320000},inventory,vendor:'vendor',paymentDate:'2026-12-14',lines:[{equipment:'A',daysPaid:2,dailyRate:440000},{equipment:'B',daysPaid:1,dailyRate:440000}]};
test('unequal days split one existing payment without adding a new cash payment',()=>{const rows=rentalAllocationPlan(ctx);assert.deepEqual(rows.map(r=>r.daysPaid),[2,1]);assert.equal(rows.reduce((s,r)=>s+r.amountPaid,0),1320000);assert.ok(rows.every(r=>r.fundRequestId==='FR-TEST'));});
test('previous allocations and partial payments cap the available amount',()=>{assert.throws(()=>rentalAllocationPlan({...ctx,credits:[{fundRequestId:'FR-TEST',amountPaid:1}]}),/exceeds/);assert.equal(rentalAllocationPlan({...ctx,request:{id:'FR-TEST',status:'Approved',paidAmount:880000},lines:[ctx.lines[0]]}).length,1);assert.throws(()=>rentalAllocationPlan({...ctx,request:{id:'FR-TEST',status:'Approved',approvedAmount:1320000}}),/recorded/);});
test('reject duplicate, mixed-vendor, invalid or overprecise day allocations',()=>{for(const lines of [[ctx.lines[0],ctx.lines[0]],[{...ctx.lines[0],equipment:'C'}],[{...ctx.lines[0],daysPaid:0}],[{...ctx.lines[0],daysPaid:0.125}],[{...ctx.lines[0],dailyRate:Infinity}]])assert.throws(()=>rentalAllocationPlan({...ctx,lines}));});

test('reserved vendor credit cannot also be allocated to dozer paid days',()=>{
 assert.throws(()=>rentalAllocationPlan({...ctx,vendorCredits:[{fundRequestId:'FR-TEST',amount:1}]}),/reserved vendor credit/);
 assert.equal(rentalAllocationPlan({...ctx,vendorCredits:[{fundRequestId:'FR-OTHER',amount:9999999}]}).length,2);
});
