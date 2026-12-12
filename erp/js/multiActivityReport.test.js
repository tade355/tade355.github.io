import test from 'node:test';
import assert from 'node:assert/strict';
import {activityFuel,validateActivities,splitActivityReport,groupActivityReports} from './multiActivityReport.js';
import {createDozerCostLookup} from './dashboardBasis.js';
import {calculateOperatorAllowance} from './operatorAllowanceCalculation.js';
const shared={date:'2026-12-12',equipment:'EMG-007',operatorId:'operator',hoursWorked:8,
 timeResumed:'08:00',timeClosed:'16:00',openingDiesel:350,dieselSupplied:350,managerDieselSupplied:350,
 measuredClosingDiesel:165,downtimeHours:0,downtimeMinutes:0,attachments:[{name:'boundary.kml'}],notes:'One report'};
const lines=[{operationType:'Trekking',hoursWorked:3,quantity:0},{operationType:'Phase 1',hoursWorked:5,quantity:1.2}];
test('3 trekking and 5 clearing hours use 185 litres with one supply and tank reading',()=>{
 const rows=splitActivityReport(shared,lines,{groupId:'group'});
 assert.deepEqual(rows.map(r=>r.fuelUsed),[60,125]);
 assert.equal(rows.reduce((s,r)=>s+r.hoursWorked,0),8);
 assert.equal(rows.reduce((s,r)=>s+r.dieselSupplied,0),350);
 assert.equal(rows.reduce((s,r)=>s+r.managerDieselSupplied,0),350);
 assert.equal(rows.at(-1).closingDiesel,165);
 assert.deepEqual(rows.map(r=>r.measuredClosingDiesel),[null,165]);
 assert.deepEqual(rows.map(r=>r.timeResumed),['08:00','08:00']);
 assert.equal(rows.flatMap(r=>r.attachments).length,1);
});
test('diesel regular-hour threshold continues across activity lines and earlier work',()=>{
 const activities=[{operationType:'Felling',hoursWorked:5},{operationType:'Trekking',hoursWorked:1},{operationType:'Stacking',hoursWorked:5}];
 assert.deepEqual(activityFuel(activities),[125,20,115]);
 assert.deepEqual(activityFuel(activities,null,2),[125,20,105]);
});
test('activity totals reject incomplete, negative and over-day allocations',()=>{
 assert.throws(()=>validateActivities(lines,9),/add up/);
 assert.throws(()=>validateActivities([{operationType:'Phase 1',hoursWorked:-1,quantity:1}],-1),/valid/);
 assert.throws(()=>validateActivities([{operationType:'Phase 1',hoursWorked:25,quantity:1}],25),/valid/);
 assert.throws(()=>validateActivities([{operationType:'Unknown',hoursWorked:8,quantity:1}],8),/Choose/);
});
test('grouped display is one report and never fed back as extra accounting rows',()=>{
 const rows=splitActivityReport(shared,lines,{groupId:'group'}).map((r,i)=>({...r,id:'op'+i}));
 const grouped=groupActivityReports(rows);
 assert.equal(grouped.length,1);assert.equal(grouped[0].hoursWorked,8);assert.equal(grouped[0].fuelUsed,185);
 assert.equal(grouped[0]._activities.length,2);assert.equal(grouped[0].closingDiesel,165);
 const lookup=createDozerCostLookup(rows,()=> 'Rented',()=>55000,()=>440000);
 assert.equal(rows.reduce((s,r)=>s+lookup(r).cost,0),440000);
});
test('splitting clearing work does not reset rental overtime or operator allowances',()=>{
 const activities=[{operationType:'Felling',hoursWorked:5,quantity:1},{operationType:'Stacking',hoursWorked:5,quantity:1}];
 const rows=splitActivityReport({...shared,hoursWorked:10,timeClosed:'18:00'},activities,{groupId:'group'}).map((r,i)=>({...r,id:'op'+i}));
 const unsplit=[{...shared,hoursWorked:10,operationType:'Felling'}];
 const cost=entries=>{const lookup=createDozerCostLookup(entries,()=> 'Rented',()=>55000,()=>440000);return entries.reduce((s,r)=>s+lookup(r).cost,0);};
 assert.equal(cost(rows),cost(unsplit));
 const allowance=entries=>calculateOperatorAllowance(entries,()=>30000,new Set(['EMG-007']));
 assert.equal(allowance(rows),allowance(unsplit));
 assert.equal(allowance(rows),50000);
});
test('private business amount is allocated once across activity lines',()=>{
 const rows=splitActivityReport({...shared,workType:'Business',businessAmount:400000},lines,{groupId:'group'});
 assert.equal(rows.reduce((s,r)=>s+r.businessAmount,0),400000);
});
