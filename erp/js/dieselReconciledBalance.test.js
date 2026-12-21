import test from 'node:test';
import assert from 'node:assert/strict';
import {buildDieselStatement} from './dieselStatement.js';
import {buildDailyDashboard} from './dailyDashboardData.js';
import {reconciledDieselDay} from './dieselReportChain.js';
import {buildDieselStatementHtml} from './dieselStatementHtml.js';

const name='Test dozer',project='Test site';
const operation=(date,opening,fuel,closing,extra={})=>({id:date,date,equipment:name,siteName:project,
 operationType:'Phase 1',hoursWorked:fuel/25,fuelUsed:fuel,openingDiesel:opening,closingDiesel:closing,
 dieselSafeguardVersion:1,dieselFinalized:true,...extra});
const issue=(date,litres,extra={})=>({date,equipment:name,project,litres,purpose:'Dozer',...extra});
function fixture(){return {
 project,date:'2026-12-15',since:'2026-12-01',today:'2026-12-21',
 inventory:[{name,category:'Heavy Equipment',ownership:'Rented',currentProject:project,fleetStatus:'Active'}],employees:[],
 operations:[operation('2026-11-15',245,50,195,{dieselSafeguardVersion:null}),
  operation('2026-11-17',345,150,195,{dieselSafeguardVersion:null,dieselSupplied:150}),
  operation('2026-12-11',360,202,158),operation('2026-12-12',158,153.25,4.75),
  operation('2026-12-13',424.75,200,224.75),operation('2026-12-14',434.75,237.6,197.15),
  operation('2026-12-15',197.15,186.25,10.9,{measuredClosingDiesel:10.8})],
 distributions:[issue('2026-11-17',0),issue('2026-11-19',150,{purpose:'Tank Drill'}),
  issue('2026-12-09',45,{purpose:'Tank Drill',notes:'[TANK LOSS] Recorded loss'}),issue('2026-12-10',210),
  issue('2026-12-11',150),issue('2026-12-13',420),issue('2026-12-14',210)],
 fuelCreditCollections:[],fundRequests:[],maintenanceLogs:[],dieselStockCounts:[],
 hourlyRateAsOf:()=>0,dieselRateAsOf:()=>0,projectRateAsOf:()=>({rate:0}),operatorAllowanceForRows:()=>0,
 statsFor:()=>({opsProfit:0,totalProfit:0,areaCleared:0,pmsCost:0,pmsUnexplained:0,supervisorSundayAllowance:0,dieselLogistics:0}),stationBalance:0,
};}
const statement=(ctx,from='2026-12-01',to='2026-12-16')=>buildDieselStatement(ctx,{from,to,project,dozers:[name]});
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,`${a} != ${b}`);

test('historical gap remains auditable but never replaces reconciled daily or carried closing',()=>{
 const ctx=fixture(),before=structuredClone({operations:ctx.operations,distributions:ctx.distributions});
 const model=statement(ctx),rows=model.groups[0].rows,long=statement(ctx,'2026-11-15').groups[0].rows;
 for(const date of ['2026-12-11','2026-12-12','2026-12-13','2026-12-14','2026-12-15','2026-12-16']){
  const row=rows.find(r=>r.date===date),dashboard=buildDailyDashboard({...ctx,date}).diesel.rows.find(r=>r.equipment===name);
  near(row.closing,dashboard.closing);near(row.opening,dashboard.opening);
  near(row.closing,long.find(r=>r.date===date).closing);
 }
 const last=rows.find(r=>r.date==='2026-12-15');near(last.closing,10.9);near(last.basis.ledgerClosing,-139.1);
 near(last.basis.sourceGap,-150);near(last.physical,10.8);near(last.difference,.1);
 assert.match(last.remarks,/first difference 2026-11-17/);assert.match(last.remarks,/Source supplies and usage are unchanged/);
 const firstGap=long.find(r=>r.date==='2026-11-17');near(firstGap.correction,150);near(firstGap.suppliedDrilled,0);near(firstGap.used,150);
 near(rows.at(-1).closing,10.9);near(rows.find(r=>r.date==='2026-12-11').correction,0);
 assert.match(buildDieselStatementHtml(model),/Historical ledger review/);assert.match(buildDieselStatementHtml(model),/10\.9/);
 assert.ok(model.groups[0].exceptions.some(e=>e.text.includes('2026-11-17')));
 assert.deepEqual({operations:ctx.operations,distributions:ctx.distributions},before);
});

test('post-checkpoint tank deductions apply once, pre-checkpoint and superseded rows do not apply twice',()=>{
 const saved=operation('2026-12-15',100,50,50,{updatedAt:'2026-12-15T12:00:00Z'});
 const moves=[issue('2026-12-15',20,{purpose:'Tank Drill',createdAt:'2026-12-15T13:00:00Z'}),
  issue('2026-12-15',10,{purpose:'Tank Drill',createdAt:'2026-12-15T11:00:00Z'}),
  issue('2026-12-15',200,{purpose:'Tank Drill',createdAt:'2026-12-15T14:00:00Z',dieselSuperseded:true})];
 const result=reconciledDieselDay({reports:[saved],distributions:moves,equipment:name,date:saved.date,fallbackOpening:100,used:50});
 near(result.closing,30);near(result.tankMovementToday,-20);
 const ctx={...fixture(),operations:[saved],distributions:moves};
 near(statement(ctx,'2026-12-15','2026-12-15').groups[0].rows[0].closing,30);
 near(buildDailyDashboard(ctx).diesel.rows.find(r=>r.equipment===name).closing,30);
});

test('physical reading stays separate, physical zero does not replace a saved calculated balance',()=>{
 const ctx=fixture();ctx.operations.at(-1).measuredClosingDiesel=0;
 near(statement(ctx).groups[0].rows.find(r=>r.date===ctx.date).closing,10.9);
 near(buildDailyDashboard(ctx).diesel.rows.find(r=>r.equipment===name).closing,10.9);
});

test('without a checkpoint the shared rule calculates from opening minus usage; saved zero remains zero',()=>{
 const options={equipment:name,date:'2026-12-15',fallbackOpening:100,used:50};
 near(reconciledDieselDay(options).closing,50);
 near(reconciledDieselDay({...options,reports:[operation(options.date,100,50,0)]}).closing,0);
 assert.equal(reconciledDieselDay({...options,fallbackOpening:null}).closing,null);
});
