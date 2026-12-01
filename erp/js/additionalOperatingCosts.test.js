import test from 'node:test';
import assert from 'node:assert/strict';
import { additionalOperatingCosts, isVehicleLogisticsCost } from './additionalOperatingCosts.js';
import { buildLogisticsRegister } from './logisticsRegister.js';
const project='Test site', date='2026-11-18', today='2026-12-01';
const request=(id,category,amount,description,status='Pending')=>({id,project,date,costHead:category,status,description,items:[{description,amount,quantity:1,rate:amount}]});
test('manual work is incurred without waiting for payment, excluding rejected, future and other sites',()=>{
 const rows=[request('M1','Manual Operations',100,'Root picking'),request('M2','Manual Operations',999,'Root picking','Rejected'),
 {...request('M3','Manual Operations',777,'Cross cutting'),date:'2026-12-02'},
 {...request('M4','Manual Operations',555,'Root picking'),project:'Elsewhere'}];
 const result=additionalOperatingCosts({fundRequests:rows},project,date,today,today);
 assert.equal(result.manualOperations,100);assert.equal(result.provisional,100);
 assert.equal(additionalOperatingCosts({fundRequests:rows},project,'2026-11-19',today,today).manualOperations,0);
});
test('linked payment expense does not add a second cost',()=>{
 const source=request('M1','Manual Operations',100,'Root picking','Paid');
 const result=additionalOperatingCosts({fundRequests:[source],expenses:[{id:'E1',project,date,category:'Manual Operations',amount:100,fundRequestId:'M1'}]},project,date,today,today);
 assert.equal(result.manualOperations,100);
});
test('vehicle repairs are logistics; matching paid and unpaid copies count once with a review flag',()=>{
 const source=request('V1','Logistics',70,'Tacoma repairs','Paid');
 const copy={...source,id:'V2',status:'Approved',items:source.items.map(i=>({...i,unit:'Pieces'}))};
 const result=buildLogisticsRegister({fundRequests:[copy,source]},project,date,today);
 assert.equal(result.vehicleRepairs,70);assert.equal(result.rows.find(row=>row.counted).source,'V1');assert.equal(result.rows.filter(row=>!row.counted).length,1);
 assert.equal(isVehicleLogisticsCost(request('D1','Maintenance',5,'Dozer oil')),false);
 assert.equal(isVehicleLogisticsCost(request('V3','Logistics',5,'Bike servicing oil')),true);
});
test('bike repair bundle is not also counted as bike fuel in the transport register',()=>{
 const source=request('V1','Logistics',24,'Bike servicing oil, workmanship and fuel','Paid');
 const result=buildLogisticsRegister({fundRequests:[source]},project,date,today);
 assert.equal(result.total,24);assert.equal(result.vehicleRepairs,24);assert.equal(result.bikeFuel,0);
});
test('additional costs do not change pre-dashboard-basis calculations',()=>{
 assert.equal(additionalOperatingCosts({fundRequests:[{...request('OLD','Manual Operations',100,'Root picking','Paid'),date:'2026-10-01'}]},project,'2026-10-01',today,today).manualOperations,0);
});

test('vehicle servicing can be entered with a dated cost basis in the request form',()=>{
 const row=request('V3','Logistics',70,'Tacoma repair','Pending');
 row.items[0].costBasis={component:'Vehicle repairs / servicing',treatment:'Incurred',incurredDate:date,eventRef:'repair-test'};
 const result=buildLogisticsRegister({fundRequests:[row]},project,date,today);
 assert.equal(result.vehicleRepairs,70);assert.equal(result.provisional,70);
});
test('different vehicles are not treated as overlapping jobs on the same date',()=>{
 const result=buildLogisticsRegister({fundRequests:[request('B1','Logistics',20,'Bike 001 repairs','Paid'),request('B2','Logistics',30,'Bike 002 repairs','Paid')]},project,date,today);
 assert.equal(result.vehicleRepairs,50);
});
