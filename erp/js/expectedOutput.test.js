import test from 'node:test';
import assert from 'node:assert/strict';
import { expectedHaForOperation, isWeeWoodDozer } from './rules.js';
import { buildDailyDashboard } from './dailyDashboardData.js';
import { economicsByOp } from './opEconomics.js';
import { buildProfitReport } from './profitReportData.js';
import { buildDashboardHtml } from './dashboardHtml.js';
import { fuelEfficiency } from './fuelEfficiency.js';

const P='Test clearing project', date='2026-12-19';
function report(equipment,hoursWorked,quantity,operationType='Phase 1') {
 return {id:equipment+operationType,siteName:P,date,equipment,hoursWorked,quantity,operationType,
   operatorId:equipment,supervisorId:'manager',timeResumed:'08:00',timeClosed:'16:00',fuelUsed:100};
}
function context(operations) {
 return {project:P,date,since:date,operations,
 inventory:['Shaibu','Muhammed','Francis','EMG-008'].map(name=>({name,category:'Heavy Equipment',ownership:'Rented',currentProject:P,ownerName:name.startsWith('EMG')?'Other vendor':'WeeWood Ltd'})),
 employees:['Shaibu','Muhammed','Francis','EMG-008','manager'].map(id=>({id,name:id})),
 distributions:[],fuelCreditCollections:[],fundRequests:[],maintenanceLogs:[],dieselStockCounts:[],
 hourlyRateAsOf:()=>10000,dieselRateAsOf:()=>1775,projectRateAsOf:()=>({rate:100000}),operatorAllowanceForRows:()=>0,
 statsFor:()=>({areaCleared:operations.reduce((s,o)=>s+o.quantity,0),provisionalRevenue:300000,totalCost:200000,opsProfit:100000,totalProfit:100000,pmsCost:0,pmsUnexplained:0,supervisorSundayAllowance:0,dieselLogistics:0}),stationBalance:0};
}
test('WeeWood targets follow phase and hours; explicit other owners retain the standard target',()=>{
 for(const name of ['Shaibu','Muhammed','Francis']){
  assert.equal(expectedHaForOperation(report(name,8,1)),1);
  assert.equal(expectedHaForOperation(report(name,8,3.5,'Phase 2')),3.5);
 }
 assert.equal(expectedHaForOperation(report('Muhammed',3,.3)),.375);
 assert.equal(expectedHaForOperation(report('Francis',6,.7)),.75);
 assert.equal(expectedHaForOperation(report('New dozer',4,1,'Phase 2'),{ownerName:'WeeWood Ltd'}),1.75);
 assert.equal(expectedHaForOperation(report('Francis',8,1),{ownerName:'Other vendor'}),1.3);
 assert.equal(expectedHaForOperation(report('EMG-008',8,1)),1.3);
 assert.equal(expectedHaForOperation(report('Francis',0,0)),0);
 assert.equal(expectedHaForOperation(report('Francis',3,0,'Trekking')),0);
 assert.equal(isWeeWoodDozer({name:'Francis unrelated'}),false);
});
test('dashboard, staff rankings and economics share the screenshot targets without changing money',()=>{
 const ops=[report('Shaibu',8,.6),report('Muhammed',3,.3),report('Francis',6,.7),report('EMG-008',8,1)];
 const ctx=context(ops),d=buildDailyDashboard(ctx),economics=economicsByOp(ctx,P,ops);
 for(const [name,expected,pct]of [['Shaibu',1,60],['Muhammed',.375,80],['Francis',.75,93.33333333333333],['EMG-008',1.3,100/1.3]]){
  const row=d.operations.rows.find(r=>r.equipment===name);
  assert.equal(row.expected,expected);assert.ok(Math.abs(row.pctExpected-pct)<1e-8);
  assert.equal(economics.find(r=>r.op.equipment===name).expected,expected);
 }
 const staff=d.staff.find(r=>r.id==='Shaibu');assert.equal(staff.productivity.at(-1),60);
 assert.equal(economics[0].revenue,60000);assert.equal(economics[0].diesel,177500);
 const html=buildDashboardHtml(d);assert.match(html,/WeeWood D7-equivalent/);assert.match(html,/Phase 2: 3.5 ha/);
});
test('mixed phases and fleet totals sum each activity target instead of repricing all hours at 1.3',()=>{
 const ops=[report('Francis',4,.5),report('Francis',4,1.75,'Phase 2'),report('EMG-008',8,1.3)];
 const ctx=context(ops),d=buildDailyDashboard(ctx),r=buildProfitReport(ctx,{project:P,from:date,to:date});
 assert.equal(d.operations.rows.find(r=>r.equipment==='Francis').expected,2.25);
 assert.equal(d.operations.rows.find(r=>r.equipment==='Francis').pctExpected,100);
 assert.equal(r.overall.expected,3.55);assert.equal(r.overall.outputPct,100);
 assert.equal(r.byDozer.find(r=>r.key==='Francis').expected,2.25);
 assert.match(r.expectedOutputNote,/Phase 1: 1 ha/);
});

test('WeeWood fuel-per-hectare benchmarks follow its output target, not the stronger-dozer norm',()=>{
 const a=report('Shaibu',8,1);a.fuelUsed=200;
 const b=report('Francis',8,3.5,'Phase 2');b.fuelUsed=200;
 const rows=fuelEfficiency([a,b]);
 assert.equal(rows.find(r=>r.equipment==='Shaibu').normLitresPerHa,200);
 assert.equal(rows.find(r=>r.equipment==='Shaibu').vsNorm,100);
 assert.ok(Math.abs(rows.find(r=>r.equipment==='Francis').normLitresPerHa-200/3.5)<1e-8);
 assert.equal(rows.find(r=>r.equipment==='Francis').high,false);
});
