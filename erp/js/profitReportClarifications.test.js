import test from 'node:test';
import assert from 'node:assert/strict';
import { buildProfitClarifications } from './profitReportClarifications.js';
test('diesel differences stay unresolved without stock evidence', () => {
 const n=buildProfitClarifications({diesel:{collected:100,distributed:130,drilled:40,used:80,daily:[{date:'2026-11-01',collected:100,distributed:130}]}});
 assert.equal(n[0].status,'Needs confirmation'); assert.match(n[0].explanation,/-30 L/); assert.match(n[0].explanation,/40 L/); assert.match(n[0].check,/neither a confirmed loss/);
});
test('recovery reconciles profit with maintenance',()=>{
 const n=buildProfitClarifications({totals:{opsProfit:100,totalProfit:130,mcRecovered:50,maintenanceIncurred:20}});
 assert.equal(n.find(x=>x.id==='profit-recovery').status,'Explained from records');
});
test('unexplained recovery adjustment is flagged',()=>{
 assert.equal(buildProfitClarifications({totals:{opsProfit:100,totalProfit:140,mcRecovered:50,maintenanceIncurred:20}})[0].status,'Needs confirmation');
});
test('estimated and disputed logistics require confirmation',()=>{
 const n=buildProfitClarifications({logistics:{actualTotal:200,estimateTotal:50,reviewCount:2}});
 assert.match(n[0].explanation,/₦200/); assert.match(n[0].check,/2 logistics/);
});
test('negative days cite figures without assigning cause',()=>{
 const n=buildProfitClarifications({daily:[{date:'2026-11-02',opsProfit:-50,revenue:100,cost:150,outputPct:40}]});
 assert.match(n[0].explanation,/2026-11-02/); assert.match(n[0].check,/do not establish the cause/);
});
test('missing data does not become zero evidence',()=>{
 assert.equal(buildProfitClarifications({})[0].id,'limited-data');
 assert.equal(buildProfitClarifications({diesel:{collected:NaN,distributed:100}})[0].id,'limited-data');
});
test('request activity is distinct from incurred cost',()=>{
 const n=buildProfitClarifications({requests:{requested:100,paid:50}});
 assert.match(n[0].explanation,/must not create it again/);
});
