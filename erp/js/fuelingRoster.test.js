import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFuelingRoster } from './fuelingRoster.js';
const date='2026-12-02',project='Test Site';
const inventory=()=>Array.from({length:5},(_,i)=>({name:'EMG-'+String(i+1).padStart(3,'0'),category:'Heavy Equipment',currentProject:project,fleetStatus:i<3?'Active':'Under Maintenance'}));
const report=(date,statuses)=>({date,project,lines:statuses.map((status,i)=>({equipment:inventory()[i].name,status}))});
test('five active tomorrow replace the three-active-today roster',()=>{
 const ctx={inventory:inventory(),machineStatusReports:[report('2026-12-01',['Active','Active','Active','Breakdown','Not Active']),report(date,['Active','Active','Active','Active','Active'])]};
 const r=buildFuelingRoster(ctx,{project,planDate:date});assert.equal(r.rows.length,5);assert.ok(r.rows.every(m=>m.explicit));assert.ok(r.rows.every(m=>m.basis.includes(date)));
});
test('submitted fuel planning rows can bring idle machines into tomorrow planning',()=>{
 const ctx={inventory:inventory(),machineStatusReports:[report('2026-12-01',['Active','Active','Active','Breakdown','Not Active'])],fuelWorkflows:[{id:'PLAN-A',project,kind:'Fuel',status:'Submitted',data:{supplyDate:date,planningRows:inventory().map(i=>({name:i.name,active:true}))}}]};
 assert.equal(buildFuelingRoster(ctx,{project,planDate:date}).rows.length,5);
});
test('exact planning-day maintenance/idle status wins over an older fuel-plan selection',()=>{
 const ctx={inventory:inventory(),machineStatusReports:[report(date,['Active','Active','Active','Breakdown','Not Active'])],fuelWorkflows:[{id:'PLAN-A',project,kind:'Fuel',status:'Submitted',data:{supplyDate:date,planningRows:inventory().map(i=>({name:i.name,active:true}))}}]};
 const r=buildFuelingRoster(ctx,{project,planDate:date});assert.equal(r.rows.length,3);assert.equal(r.warnings.length,2);
});
test('reports and plans after the requested date do not affect its roster',()=>{
 const ctx={inventory:inventory(),machineStatusReports:[report('2026-12-03',['Active','Active','Active','Active','Active'])]};
 assert.equal(buildFuelingRoster(ctx,{project,planDate:date}).rows.length,3);
});
test('exact dated project assignment overrides stale current assignment for planning',()=>{
 const ctx={inventory:[{name:'EMG-001',category:'Heavy Equipment',currentProject:'Old Site',fleetStatus:'Active'}],today:'2026-12-01',machineStatusReports:[report(date,['Active'])]};
 assert.equal(buildFuelingRoster(ctx,{project,planDate:date}).rows.length,1);
 assert.equal(buildFuelingRoster(ctx,{project:'Old Site',planDate:date}).rows.length,0);
});
test('demobilized dozers and rejected fuel plans cannot add machines',()=>{
 const items=inventory();items[4].demobilizedAt=date;
 const ctx={inventory:items,machineStatusReports:[report(date,['Active','Active','Active','Active','Active'])],fuelWorkflows:[{project,kind:'Fuel',status:'Rejected',data:{supplyDate:date,planningRows:items.map(i=>({name:i.name,active:true}))}}]};
 assert.equal(buildFuelingRoster(ctx,{project,planDate:date}).rows.length,4);
});
test('unknown planned machines are surfaced for review instead of invented tank balances',()=>{
 const ctx={inventory:inventory(),fuelWorkflows:[{id:'PLAN-A',project,kind:'Fuel',status:'Submitted',data:{supplyDate:date,planningRows:[{name:'UNKNOWN',active:true}]}}]};
 const r=buildFuelingRoster(ctx,{project,planDate:date});assert.ok(r.warnings.some(w=>w.includes('UNKNOWN')));assert.ok(!r.rows.some(r=>r.equipment==='UNKNOWN'));
});
test('known machine aliases and latest edited same-day report are handled consistently',()=>{
 const ctx={inventory:[{name:'EMG-005',category:'Heavy Equipment',currentProject:project,fleetStatus:'Under Maintenance'}],machineStatusReports:[{date,project,updatedAt:'2026-12-01T10:00:00Z',lines:[{equipment:'BIG-001',status:'Breakdown'}]},{date,project,updatedAt:'2026-12-01T12:00:00Z',lines:[{equipment:'Big Fish',status:'Active'}]}]};
 assert.equal(buildFuelingRoster(ctx,{project,planDate:date}).rows[0].equipment,'EMG-005');
});

test('manual-selection roster includes idle and maintenance machines but excludes other projects',()=>{
 const items=inventory();items.push({name:'OTHER',category:'Heavy Equipment',currentProject:'Other Site',fleetStatus:'Active'});
 const ctx={inventory:items};
 const r=buildFuelingRoster(ctx,{project,planDate:date,includeInactive:true});
 assert.equal(r.rows.length,5);assert.equal(r.rows.filter(r=>r.status==='Under Maintenance').length,2);
 assert.ok(!r.rows.some(r=>r.equipment==='OTHER'));
});

test('saved manual selection does not relabel the machine physical status',()=>{
 const ctx={inventory:[{name:'TEST-MANUAL',category:'Heavy Equipment',currentProject:project,fleetStatus:'Under Maintenance'}],fuelWorkflows:[{id:'PLAN',project,kind:'Fuel',status:'Submitted',data:{supplyDate:date,planningRows:[{name:'TEST-MANUAL',active:true}]}}]};
 const r=buildFuelingRoster(ctx,{project,planDate:date,includeInactive:true});
 assert.equal(r.rows[0].selectedByPlan,true);assert.equal(r.rows[0].status,'Under Maintenance');
});


test('dated deployment cannot be undone by an old-project status report or saved fuel plan',()=>{
 const old='REX Kangidi',current='Elimech Project';
 const ctx={today:'2026-12-11',inventory:[{name:'EMG-005',category:'Heavy Equipment',currentProject:current,currentProjectSince:'2026-11-18',fleetStatus:'Active'}],machineStatusReports:[{date:'2026-12-11',project:old,lines:[{equipment:'BIG-001',status:'Active'}]}],fuelWorkflows:[{id:'OLD-PLAN',kind:'Fuel',status:'Submitted',project:old,data:{supplyDate:'2026-12-11',planningRows:[{name:'EMG-005',active:true}]}}]};
 assert.equal(buildFuelingRoster(ctx,{project:old,planDate:'2026-12-11',includeInactive:true}).rows.length,0);
 const actual=buildFuelingRoster(ctx,{project:current,planDate:'2026-12-11',includeInactive:true});
 assert.equal(actual.rows.length,1);assert.equal(actual.rows[0].project,current);assert.equal(actual.rows[0].selectedByPlan,undefined);
 assert.ok(actual.warnings.some(w=>w.includes('fleet assignment')));
 assert.equal(buildFuelingRoster(ctx,{project:'all',planDate:'2026-12-11',includeInactive:true}).rows.length,1);
});
