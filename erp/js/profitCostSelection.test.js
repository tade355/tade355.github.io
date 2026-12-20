import test from 'node:test';
import assert from 'node:assert/strict';
import {applyProfitCostSelection,ALL_PROFIT_COST_IDS,profitCostRows,normalizeProfitCosts} from './profitCostSelection.js';
import {buildProfitabilityPrintHtml} from './profitabilityPrintHtml.js';
const source=()=>({project:'Test project',areaCleared:2,provisionalRevenue:1000,revenue:800,
 dozerCost:100,dozerOwned:60,dozerRented:40,dozerPartnership:0,ownedDozerRental:60,dieselCost:200,
 operatorAllowanceCost:10,logisticsCost:40,dieselLogistics:5,actualDieselTransport:7,
 supervisorSundayAllowance:8,manualOperationsCost:12,otherCost:25,pmsCost:15,
 lowbedCost:30,vehicleMaintenanceCost:20,totalCost:440,mcRecovered:60,maintenanceIncurred:11,
 opsProfit:560,profit:360,totalProfit:609,netMcRecovered:49});
test('the default retains the full-cost results and the three meanings remain distinct',()=>{
 const raw=source(),before=JSON.stringify(raw),s=applyProfitCostSelection(raw);
 assert.deepEqual([s.totalCost,s.opsProfit,s.verifiedProfit,s.totalProfit],[440,560,360,609]);
 assert.equal(profitCostRows(s).filter(r=>r.operating).reduce((a,r)=>a+r.amount,0),440);
 assert.equal(JSON.stringify(raw),before);
});
test('requested presets separate actual/estimated diesel transport from other logistics without overlaps',()=>{
 let s=applyProfitCostSelection(source(),['rental','diesel']);
 assert.deepEqual([s.totalCost,s.opsProfit,s.verifiedProfit,s.totalProfit],[300,700,500,760]);
 s=applyProfitCostSelection(source(),['rental','dieselTransport','operator']);
 assert.deepEqual([s.totalCost,s.opsProfit,s.verifiedProfit],[122,878,678]);
 s=applyProfitCostSelection(source(),['diesel','dieselTransport','otherLogistics']);
 assert.deepEqual([s.totalCost,s.opsProfit,s.verifiedProfit,s.totalProfit],[240,760,560,760]);
 assert.equal(s.mcRecovered,0,'no rental add-back when rental was never subtracted');
});
test('all 4096 selections reconcile, including no costs, credits and changing back to all costs',()=>{
 const raw=source(),rows=profitCostRows(raw);
 for(let mask=0;mask<2**ALL_PROFIT_COST_IDS.length;mask++){
  const ids=ALL_PROFIT_COST_IDS.filter((_,i)=>mask&(1<<i)),s=applyProfitCostSelection(raw,ids);
  const operating=rows.filter(r=>r.operating&&ids.includes(r.id)).reduce((a,r)=>a+r.amount,0);
  assert.equal(s.totalCost,operating);assert.equal(s.opsProfit,1000-operating);assert.equal(s.verifiedProfit,800-operating);
  assert.equal(s.totalProfit,s.opsProfit+(ids.includes('rental')?60:0)-(ids.includes('maintenance')?11:0));
 }
 const restored=applyProfitCostSelection(applyProfitCostSelection(raw,['diesel']),undefined);
 assert.equal(restored.totalProfit,609);assert.equal(restored.totalCost,440);
 const credit=applyProfitCostSelection({...raw,otherCost:15},['other']);assert.equal(credit.totalCost,-5);
 assert.throws(()=>normalizeProfitCosts(['unknown']),/valid profitability/);
});
test('printed output clearly shows all three profits and never hides the selected-cost basis',()=>{
 const s=applyProfitCostSelection(source(),['rental','diesel']);
 const html=buildProfitabilityPrintHtml([s],{from:'2026-12-01',to:'2026-12-19'});
 for(const label of ['Operations Profit','Verified Profit','Total Profit','Selected-cost analysis','Excluded:','Dozer rental','Diesel'])assert.ok(html.includes(label),label);
 for(const value of ['₦700','₦500','₦760'])assert.ok(html.includes(value),value);
 assert.throws(()=>buildProfitabilityPrintHtml([s,applyProfitCostSelection(source(),['diesel'])]),/same cost selection/);
});
