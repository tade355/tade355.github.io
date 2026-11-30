import { financialActivity } from './financialActivity.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { incurredLogisticsCosts, ordinaryProjectLogistics } from './projectLogistics.js';
import { workflowCosts } from './fuelWorkflow.js';
import { rollingTransportCosts } from './dashboardBasis.js';

const expense = (date, kind, amount) => ({date, category:'Logistics', description:'Daily logistics — '+kind, amount});
test('daily transport includes staff, diesel delivery and bike fuel on incurred date only', () => {
  const rows = [expense('2026-11-01','Staff transport',100),expense('2026-11-01','Diesel transport',200),
    expense('2026-11-01','Bike fuel',30),expense('2026-11-02','Staff transport',400),
    expense('2026-11-01','Lowbed',5000), {...expense('2026-11-01','Staff transport',900),category:'Maintenance'}];
  const one = incurredLogisticsCosts(rows,'2026-11-01','2026-11-01');
  assert.equal(one.total,330);
  assert.equal(one.operator,100); assert.equal(one.diesel,200); assert.equal(one.bikeFuel,30);
  assert.deepEqual([...one.dates],['2026-11-01']);
  assert.equal(incurredLogisticsCosts(rows,'2026-11-01','2026-11-02').total,730);
});
test('incurred day replaces bundled payment request instead of stacking', () => {
  const r = {id:'FR-EXAMPLE',date:'2026-11-02',costHead:'Logistics',status:'Paid',
    description:'Staff and diesel transportation',items:[{description:'Earlier balance and transport',amount:900}]};
  const actual = incurredLogisticsCosts([expense('2026-11-02','Staff transport',100),
    expense('2026-11-02','Diesel transport',200)],'2026-11-02','2026-11-02');
  const requests = ordinaryProjectLogistics([r],'2026-11-02','2026-11-02',new Set(),actual.dates);
  assert.equal(requests.total,0); assert.equal(actual.total,300);
  assert.equal(ordinaryProjectLogistics([r],'2026-11-02','2026-11-02').total,900);
});
test('override removes only covered workflow dates, preserving unrelated costs', () => {
  const r = {kind:'Cost',project:'Site A',status:'Submitted',data:{
    category:'Diesel transport',incurredDate:'2026-11-01',incurredTo:'2026-11-03',amount:900}};
  const out = workflowCosts([r],'Site A','2026-11-01','2026-11-03',new Set(['2026-11-02']));
  assert.equal(out.dieselTransport,600); assert.equal(out.provisional,600);
  assert.deepEqual(out.dieselDates,['2026-11-01','2026-11-03']);
  r.data.category='Maintenance';
  assert.equal(workflowCosts([r],'Site A','2026-11-01','2026-11-03',new Set(['2026-11-02'])).maintenance,900);
});
test('zero confirmed logistics suppresses estimates and negative entries are ignored', () => {
 const out=incurredLogisticsCosts([expense('2026-11-01','Staff transport',0),
   expense('2026-11-01','Diesel transport',-5)],'2026-11-01','2026-11-01');
 assert.equal(out.total,0); assert.ok(out.dates.has('2026-11-01')); assert.equal(out.rows.length,1);
});
test('rolling settlements skip overridden service days without moving other days',()=>{
 const r={date:'2026-11-03',status:'Paid',costHead:'Logistics',description:'Operator and diesel transport',
 items:[{description:'Carried balance',amount:5000},{description:'1 Nov operator transport',amount:100},
 {description:'2 Nov diesel transport',amount:200}]};
 const out=rollingTransportCosts([r],'2026-11-01','2026-11-03',new Set(['2026-11-02']));
 assert.equal(out.operator,100);assert.equal(out.diesel,0);assert.equal(out.datesWithDiesel.size,0);
});

test('incurred cost records do not create another cash outflow or reduce the original payment',()=>{
 const ctx={expenses:[expense('2026-11-01','Staff transport',100),expense('2026-11-01','Diesel transport',200),
 {id:'EXP-OTHER',date:'2026-11-02',category:'Other',amount:10}],fundRequests:[
 {id:'FR-EXAMPLE',date:'2026-11-03',paidAt:'2026-11-04',status:'Paid',paidAmount:900,items:[{amount:900}]}]};
 const cash=financialActivity(ctx);
 assert.equal(cash.reduce((s,r)=>s+r.amount,0),910);
 assert.equal(cash.find(r=>r.id==='FR-EXAMPLE').date,'2026-11-04');
 assert.equal(incurredLogisticsCosts(ctx.expenses,'2026-11-01','2026-11-01').total,300);
});
