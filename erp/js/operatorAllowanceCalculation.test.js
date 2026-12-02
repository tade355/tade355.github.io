import test from 'node:test';
import assert from 'node:assert/strict';
import {calculateOperatorAllowance} from './operatorAllowanceCalculation.js';
import {isOperatorAllowanceWork} from './rules.js';
const equipment=new Set(['EMG-004','EMG-006']);
const row=(type,hours,more={})=>({equipment:'EMG-004',operatorId:'TEST-A',date:'2026-11-24',operationType:type,hoursWorked:hours,...more});
const pay=rows=>calculateOperatorAllowance(rows,id=>id==='TEST-B'?25000:30000,equipment);
test('trekking and maintenance earn no allowance and do not push work into overtime',()=>{
 assert.equal(pay([row('Phase 1',5),row('Trekking',3)]),18750);
 assert.equal(pay([row('Phase 1',8),row('Trekking',2),row('Maintenance',4)]),30000);
 assert.equal(pay([row('Phase 1',6),row('Repairs',4)]),22500);
 assert.equal(pay([row('Trekking',9)]),0);
});
test('work overtime and Sunday rates remain based on eligible work only',()=>{
 assert.equal(pay([row('Phase 1',10),row('Maintenance',2)]),50000);
 assert.equal(pay([row('Phase 1',10,{date:'2026-11-29'})]),70000);
 assert.equal(pay([row('Trekking',8,{date:'2026-11-29'})]),0);
});
test('all operators retain their own rate and grouped daily working-hour limit',()=>{
 assert.equal(pay([row('Phase 1',6),row('Phase 2',4),row('Trekking',5),row('Phase 1',8,{operatorId:'TEST-B'})]),75000);
 assert.equal(pay([row('Phase 1',8,{equipment:'RENTED-TEST'})]),0);
});
test('explicit maintenance activity is excluded; mentioning it in a work note is not enough',()=>{
 for(const type of ['MAINTENANCE','Repair','Test-running','Idling'])assert.equal(isOperatorAllowanceWork(row(type,4)),false);
 assert.equal(isOperatorAllowanceWork(row('Phase 1',4,{notes:'Maintenance completed before work'})),true);
 assert.equal(isOperatorAllowanceWork(row('Phase 1',4,{workType:'Maintenance'})),false);
});
