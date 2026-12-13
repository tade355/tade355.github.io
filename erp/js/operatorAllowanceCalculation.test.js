import test from 'node:test';
import assert from 'node:assert/strict';
import {calculateOperatorAllowance,createOperatorAllowanceLookup,ALLOWANCE_EQUIPMENT} from './operatorAllowanceCalculation.js';
import {buildPayStatement} from './payStatement.js';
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

test('all seven eligible EMG dozers earn allowance; rented dozers remain outside it',()=>{
 const rows=[...ALLOWANCE_EQUIPMENT].map((equipment,i)=>row('Phase 1',8,{equipment,operatorId:'OP-'+i}));
 assert.deepEqual([...ALLOWANCE_EQUIPMENT],['EMG-001','EMG-002','EMG-003','EMG-004','EMG-006','EMG-007','EMG-008']);
 assert.equal(calculateOperatorAllowance(rows,()=>30000,ALLOWANCE_EQUIPMENT),210000);
 assert.equal(calculateOperatorAllowance([row('Phase 1',8,{equipment:'Rented'})],()=>30000,ALLOWANCE_EQUIPMENT),0);
});

test('split activities and projects share one eight-hour allowance threshold',()=>{
 const a=row('Phase 1',6,{id:'A',equipment:'EMG-001',siteName:'Project A',timeResumed:'08:00'});
 const b=row('Phase 2',4,{id:'B',equipment:'EMG-002',siteName:'Project B',timeResumed:'14:00'});
 const lookup=createOperatorAllowanceLookup([a,b],()=>30000);
 assert.equal(lookup(a),22500);assert.equal(lookup(b),27500);
 assert.equal(lookup(a)+lookup(b),50000);
 assert.equal(lookup({...b}),27500);
 const repeated=createOperatorAllowanceLookup([a,a,b],()=>30000);
 assert.equal(repeated(a)+repeated(b),50000);
});

test('new fleet keeps Sunday, overtime and non-working exclusions',()=>{
 const work=row('Phase 1',10,{id:'W',equipment:'EMG-003',date:'2026-12-13'});
 const trek=row('Trekking',4,{id:'T',equipment:'EMG-003',date:'2026-12-13'});
 const lookup=createOperatorAllowanceLookup([trek,work],()=>30000);
 assert.equal(lookup(work),70000);assert.equal(lookup(trek),0);
});

test('new operators do not earn covered payroll twice or subtract a claim transfer twice',()=>{
 const ctx={operations:[row('Phase 1',8,{equipment:'EMG-001',date:'2026-12-10'}),row('Phase 1',8,{equipment:'EMG-001',date:'2026-12-11'})],
  payrollRuns:[],dozerPayrollRuns:[{id:'RUN',status:'Approved',periodStart:'2026-12-10',periodEnd:'2026-12-10',lines:[{employeeId:'TEST-A',daysWorked:1,dayRate:30000,amountPaid:0}]}],
  fundRequests:[{id:'FR',operatorAllowanceClaimId:'claim',concernedStaff:['TEST-A']}],
  fundRequestPayments:[{id:'PAY',requestId:'FR',date:'2026-12-12',amount:30000}],
  expenses:[{id:'EXP',fundRequestId:'FR',date:'2026-12-12',category:'Salary and Allowance',payee:'Operator',amount:30000}]};
 const result=buildPayStatement(ctx,'TEST-A',rows=>calculateOperatorAllowance(rows,()=>30000,ALLOWANCE_EQUIPMENT),()=>true);
 assert.equal(result.reduce((s,r)=>s+r.earned,0),60000);
 assert.equal(result.reduce((s,r)=>s+r.paid,0),30000);
 assert.equal(result.at(-1).balance,30000);
});
