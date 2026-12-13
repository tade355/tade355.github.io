// Private pay SQL integration test. Synthetic in-memory database only.
const fs=require('fs'),assert=require('node:assert/strict');const {PGlite}=require('@electric-sql/pglite');
(async()=>{const db=new PGlite();try{
await db.exec(`create role anon;create role authenticated;create schema auth;create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create table employees(id text,name text,auth_user_id uuid,status text,canonical_employee_id text,day_rate numeric);
insert into employees values('OP','Synthetic Operator','00000000-0000-4000-8000-000000000001','Active',null,30000),('OTHER','Other operator','00000000-0000-4000-8000-000000000002','Active',null,30000);
create table operations(id text,date date,equipment text,operator_id text,hours_worked numeric,operation_type text,work_type text);
insert into operations values('A','2026-12-10','EMG-001','OP',6,'Phase 1','Office'),('B','2026-12-10','EMG-002','OP',4,'Phase 1','Office'),('C','2026-12-11','EMG-003','OP',8,'Phase 1','Office'),('T','2026-12-11','EMG-003','OP',3,'Trekking','Office'),('R','2026-12-11','Rented','OP',8,'Phase 1','Office'),('OTHER','2026-12-11','EMG-001','OTHER',8,'Phase 1','Office');
create table payroll_runs(id text,month text,status text);create table payroll_lines(payroll_run_id text,employee_id text,base_salary numeric,bonus numeric,deductions numeric,amount_paid numeric);
create table dozer_payroll_runs(id text,period_start date,period_end date,status text);create table dozer_payroll_lines(dozer_payroll_run_id text,employee_id text,days_worked numeric,day_rate numeric,overtime_hours numeric,overtime_rate numeric,business_earnings numeric,deductions numeric,amount_paid numeric,equipment text);
create table expenses(id text,date date,amount numeric,payee text,category text);
`);
for(const [file,name] of [['0062_operator_allowance_portal.sql','erp_operator_allowance'],['0073_payroll_handoff_payments.sql','erp_personal_pay']]){const s=fs.readFileSync('erp/supabase/'+file,'utf8'),a=s.indexOf('create or replace function public.'+name+'('),b=s.indexOf('end $$;',a)+7;await db.exec(s.slice(a,b));}
const patch=fs.readFileSync('erp/supabase/20261213_operator_allowance_fleet.sql','utf8');await db.exec(patch);await db.exec(patch); // safe repeated setup
await db.exec("select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',false)");
const allowance=(await db.query('select erp_operator_allowance() a')).rows[0].a;
assert.ok(Object.values(allowance).some(v=>Number(v)===80000),'new three machines earn 50k + 30k; Trekking excluded');
const personal=(await db.query('select erp_personal_pay() a')).rows[0].a;
assert.equal(personal.operations.length,4);assert.ok(personal.operations.every(o=>o.operatorId==='OP'));assert.ok(personal.operations.some(o=>o.operationType==='Trekking'));
await db.exec("select set_config('request.jwt.claim.sub','',false)");await assert.rejects(db.query('select erp_personal_pay()'),/Sign in/);
const flags=(await db.query("select proconfig,prosecdef from pg_proc where proname='erp_personal_pay'")).rows[0];assert.equal(flags.prosecdef,true);assert.ok(flags.proconfig.some(s=>s.includes('search_path')));
console.log('PASS: private RPCs include EMG-001/002/003, preserve own-record access, exclude unpaid work in totals, retain security and repeat safely.');
}finally{await db.close();}})().catch(e=>{console.error(e.message);process.exitCode=1});
