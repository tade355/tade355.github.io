import test from 'node:test';
import assert from 'node:assert/strict';
import { buildProjectDayWorkspace, projectDieselStatement, projectDayToday, projectPreparationSource } from './projectDayWorkspace.js';

const date='2026-12-11',project='Site A';
const base=()=>({today:date,inventory:[{id:'M1',name:'EMG-001',category:'Heavy Equipment',fleetStatus:'Active',currentProject:project}],operations:[],distributions:[],machineStatusReports:[],fuelWorkflows:[],dieselReceipts:[],fuelCreditCollections:[],dieselStockCounts:[],staffActionItems:[],fundRequests:[]});
const ledger={equipment:'EMG-001',opening:360,calculatedClosing:160,closing:160,used:200,statementBasis:{carryover:250,carryoverSource:{id:'OP-OLD',date:'2026-12-10',closing:250,project},openingSource:null}};
test('statement separates supply, drilling, loss and maintenance without altering saved closing',()=>{
 const ctx=base();
 ctx.distributions=[{id:'S1',date,project,equipment:'EMG-001',purpose:'Dozer',litres:300},
 {id:'D1',date,project,equipment:'EMG-001',purpose:'Tank Drill',litres:190},
 {id:'L1',date,project,equipment:'EMG-001',purpose:'Tank Drill',litres:100,notes:'[TANK LOSS] Leak'},
 {id:'M1',date,project,equipment:'EMG-001',purpose:'Tank Drill',litres:20,notes:'[MAINTENANCE FUEL] '+JSON.stringify({kind:'Test running',hours:1,unitPrice:1150})}];
 const l={...ledger,opening:240,calculatedClosing:40,closing:40};
 const r=projectDieselStatement(ctx,{project,date,ledgerRows:[l]})[0];
 assert.deepEqual([r.confirmed,r.drilledOut,r.tankLoss,r.maintenance,r.used],[300,190,100,20,200]);
 assert.equal(r.movementClosing,40);assert.equal(r.basisDifference,0);assert.equal(r.recordedClosing,40);
 assert.equal(ctx.distributions.length,4);assert.equal(l.closing,40);
});
test('site confirmation including zero replaces manager proposal instead of adding to it',()=>{
 const ctx=base();ctx.operations=[{id:'OP1',siteName:project,date,equipment:'EMG-001',managerDieselSupplied:240,dieselSupplied:240,fuelUsed:200}];
 ctx.distributions=[{id:'S1',date,project,equipment:'EMG-001',purpose:'Dozer',litres:0}];
 const row=projectDieselStatement(ctx,{project,date,ledgerRows:[ledger]})[0];
 assert.equal(row.confirmed,0);assert.equal(row.provisional,0);assert.equal(row.hasConfirmation,true);
 assert.equal(row.physical,null,'legacy calculated closing is not a physical dip');
});
test('direct transfers show outgoing and incoming once and never become tank loss',()=>{
 const ctx=base();ctx.distributions=[{id:'T1',date,project,equipment:'EMG-001',recipient:'EMG-002',purpose:'Tank Transfer',litres:60}];
 const rows=projectDieselStatement(ctx,{project,date,ledgerRows:[ledger,{...ledger,equipment:'EMG-002'}]});
 assert.equal(rows.find(r=>r.equipment==='EMG-001').drilledOut,60);
 assert.equal(rows.find(r=>r.equipment==='EMG-002').transferIn,60);
 assert.equal(rows.reduce((sum,r)=>sum+r.otherMovement,0),0);
});
test('an explicit physical zero is preserved; absent reading is never converted to zero',()=>{
 const ctx=base();ctx.operations=[{id:'OP1',siteName:project,date,equipment:'EMG-001',measuredClosingDiesel:0,closingDiesel:160,dieselSafeguardVersion:1,dieselFinalized:true}];
 const r=projectDieselStatement(ctx,{project,date,ledgerRows:[ledger]})[0];
 assert.equal(r.physical,0);assert.equal(r.variance,-160);assert.equal(r.status,'Physical variance — investigate');
 delete ctx.operations[0].measuredClosingDiesel;
 assert.equal(projectDieselStatement(ctx,{project,date,ledgerRows:[ledger]})[0].physical,null);
});
test('movements after a physical reading prevent a misleading final variance',()=>{
 const ctx=base();ctx.operations=[{id:'OP1',siteName:project,date,equipment:'EMG-001',measuredClosingDiesel:160,updatedAt:date+'T14:00:00Z'}];
 ctx.distributions=[{id:'T1',date,project,equipment:'EMG-001',purpose:'Tank Drill',litres:20,createdAt:date+'T15:00:00Z'}];
 const r=projectDieselStatement(ctx,{project,date,ledgerRows:[ledger]})[0];
 assert.equal(r.laterMovements,1);assert.equal(r.variance,null);assert.equal(r.needsReview,true);
});
test('opening basis differences remain visible as checks rather than invented adjustments',()=>{
 const ctx=base(),r=projectDieselStatement(ctx,{project,date,ledgerRows:[ledger]})[0];
 assert.equal(r.movementClosing,50);assert.equal(r.expected,160);assert.equal(r.basisDifference,110);
 assert.equal(r.sources.some(s=>s.type==='Adjustment'),false);assert.equal(r.needsReview,true);
});
test('workspace counts unique dozers and requires daily status rather than stale active status',()=>{
 const ctx=base();ctx.operations=[1,2].map(i=>({id:'OP'+i,siteName:project,date,equipment:'EMG-001',hoursWorked:4,operationType:'Phase 1',quantity:0.5}));
 const m=buildProjectDayWorkspace(ctx,{project,date,today:date,ledgerRows:[ledger]});
 assert.equal(m.roster.length,1);assert.equal(m.roster[0].reportIds.length,2);assert.equal(m.roster[0].hours,8);assert.equal(m.roster[0].hectares,1);
 assert.equal(m.checks.find(c=>c.key==='status').done,false);assert.equal(m.readyForReview,false);
});
test('idle machine needs a daily status but does not require fictitious hours',()=>{
 const ctx=base();ctx.machineStatusReports=[{id:'MS1',date,project,lines:[{equipment:'EMG-001',status:'Not Active'}]}];
 const m=buildProjectDayWorkspace(ctx,{project,date,today:date});
 assert.equal(m.roster[0].expectedReport,false);assert.equal(m.checks.find(c=>c.key==='reports').done,true);
 assert.equal(m.checks.find(c=>c.key==='status').done,true);assert.equal(m.statement[0].carryover,null);
});
test('past-date roster survives a later demobilization; retired machines do not reappear today',()=>{
 const ctx=base();ctx.inventory[0].demobilizedAt='2026-12-10';
 assert.equal(buildProjectDayWorkspace(ctx,{project,date:'2026-12-09',today:date}).roster.length,1);
 assert.equal(buildProjectDayWorkspace(ctx,{project,date,today:date}).roster.length,0);
});
test('tomorrow preparation uses submitted plans and saved project-specific tasks, not inferred approval',()=>{
 const ctx=base();ctx.fuelWorkflows=[{id:'PLAN1',kind:'Fuel',project,status:'Submitted',data:{supplyDate:'2026-12-12',planningRows:[]}}];
 ctx.staffActionItems=[{id:'TASK1',title:'Arrange transport',status:'Open',sourceTitle:projectPreparationSource(project,'2026-12-12')}];
 const m=buildProjectDayWorkspace(ctx,{project,date,today:date});
 assert.equal(m.plan.status,'Submitted');assert.equal(m.tasks[0].status,'Open');assert.equal(m.readyForReview,false);
});
test('workspace business dates follow Nigeria midnight',()=>{
 assert.equal(projectDayToday(new Date('2026-12-10T23:01:00Z')),'2026-12-11');
});
test('a first site count does not silently verify the earlier opening balance',()=>{
 const ctx=base();ctx.dieselStockCounts=[{id:'COUNT1',project,date,countedLitres:0}];
 const m=buildProjectDayWorkspace(ctx,{project,date,today:date});
 assert.equal(m.site.measured,0);assert.equal(m.checks.find(c=>c.key==='count').done,false);
 assert.match(m.checks.find(c=>c.key==='count').detail,/opening basis/);
});
test('negative available fuel is flagged even before a physical dip is recorded',()=>{
 const row=projectDieselStatement(base(),{project,date,ledgerRows:[{...ledger,calculatedClosing:-150,closing:-150}]})[0];
 assert.equal(row.status,'Consumption exceeds available fuel');assert.equal(row.needsReview,true);
});
