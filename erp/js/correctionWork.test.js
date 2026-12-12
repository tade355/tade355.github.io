import test from 'node:test';
import assert from 'node:assert/strict';
import {splitActivityReport} from './multiActivityReport.js';
import {economicsByOp} from './opEconomics.js';
import {buildDailyDashboard} from './dailyDashboardData.js';
import {buildProfitReport} from './profitReportData.js';
import {operatorPeriod} from './operatorPortalData.js';

const project='Site A',date='2026-12-12';
const asset={name:'Francis',ownership:'Rented',category:'Heavy Equipment',currentProject:project,fleetStatus:'Active',dieselRateFirst8h:18.75,dieselRateAfter8h:15,dieselRateTrekking:15};
const shared={date,siteName:project,equipment:'Francis',operatorId:'OP',supervisorId:'SUP',hoursWorked:8,openingDiesel:200,dieselSupplied:200,workType:'Office'};
const activities=[{operationType:'Phase 1',hoursWorked:5,quantity:1},{operationType:'Corrections',hoursWorked:3,quantity:2.5}];
function context(){
 const operations=splitActivityReport(shared,activities,{asset,groupId:'R'}).map((r,i)=>({...r,id:'OP-'+i}));
 // A historical correction can retain its originally entered area. It must
 // still contribute zero new production/revenue without deleting that source.
 operations[1].quantity=2.5;
 const stats={provisionalRevenue:845000,totalCost:612500,opsProfit:232500,totalProfit:232500,areaCleared:1,pmsCost:0,pmsUnexplained:0,supervisorSundayAllowance:0,dieselLogistics:0};
 return {project,date,today:date,since:date,operations,inventory:[asset],employees:[{id:'OP',name:'Francis'},{id:'SUP',name:'Supervisor'}],distributions:[],fuelCreditCollections:[],fuelCreditPayments:[],fundRequests:[],expenses:[],maintenanceLogs:[],dieselStockCounts:[],projects:[],invoices:[],purchaseOrders:[],loans:[],
  hourlyRateAsOf:()=>55000,dozerRatesAsOf:()=>({rentalRatePerDay:440000}),dieselRateAsOf:()=>1150,projectRateAsOf:()=>({rate:845000}),operatorAllowanceForRows:()=>0,statsFor:()=>stats,stationBalance:0};
}
test('mixed clearing and corrections retain all hours, fuel and rental but only one hectare of revenue',()=>{
 const ctx=context(),rows=economicsByOp(ctx,project,ctx.operations);
 assert.equal(ctx.operations.reduce((s,r)=>s+r.hoursWorked,0),8);
 assert.equal(ctx.operations.reduce((s,r)=>s+r.fuelUsed,0),150);
 assert.equal(rows.reduce((s,r)=>s+r.dozer,0),440000);
 assert.equal(rows.reduce((s,r)=>s+r.diesel,0),172500);
 assert.equal(rows.reduce((s,r)=>s+r.revenue,0),845000);
 assert.equal(rows[1].revenue,0);assert.ok(rows[1].dozer>0&&rows[1].diesel>0);
 assert.equal(ctx.operations[1].quantity,2.5);
});
test('dashboard, contribution, efficiency and profit-report totals do not count old correction area twice',()=>{
 const ctx=context(),dashboard=buildDailyDashboard(ctx),report=buildProfitReport(ctx,{project,from:date,to:date,sections:['summary','daily','dozers','diesel']});
 assert.equal(dashboard.operations.todayHours,8);assert.equal(dashboard.operations.todayHa,1);
 assert.equal(dashboard.diesel.usedToday,150);assert.equal(dashboard.diesel.efficiency[0].ha,1);
 assert.equal(dashboard.profit.contribution.reduce((s,r)=>s+r.revenue,0),845000);
 assert.equal(dashboard.profit.contribution.reduce((s,r)=>s+r.ha,0),1);
 assert.equal(report.overall.ha,1);assert.equal(report.overall.hours,8);assert.equal(report.overall.revenue,845000);assert.equal(report.overall.cost,612500);
 assert.equal(report.byDozer[0].ha,1);
});
test('new correction entries store zero new output but retain recorded hours and fuel',()=>{
 const rows=splitActivityReport(shared,activities,{asset,groupId:'R'});
 assert.equal(rows[1].quantity,0);assert.equal(rows[1].hoursWorked,3);assert.equal(rows[1].fuelUsed,56.25);
 const period=operatorPeriod([{date,milestone:'Corrections',hours:3,quantity:2.5}],date,date);
 assert.equal(period.hours,3);assert.deepEqual(period.stages,[{name:'Corrections',quantity:3,unit:'hrs'}]);
});
