// In-memory PostgreSQL only: never connects to the ERP database.
import fs from 'node:fs';import assert from 'node:assert/strict';import {pathToFileURL} from 'node:url';
const {PGlite}=await import(pathToFileURL(process.env.PGLITE_MODULE).href);const db=new PGlite();
try{
await db.exec(`create role authenticated;create role anon;create schema auth;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
grant usage on schema public,auth to authenticated,anon;
create table employees(id text primary key,name text,auth_user_id uuid,status text,canonical_employee_id text,role text,access_tier text,assigned_dozer text,assigned_project text,day_rate numeric);
insert into employees values('OP','Test Operator','00000000-0000-0000-0000-000000000001','Active',null,'Operator','Staff','EMG-004','Site',30000),
('OTHER','Other Operator','00000000-0000-0000-0000-000000000002','Active',null,'Operator','Staff','EMG-006','Site',25000),
('ADMIN','Finance','00000000-0000-0000-0000-000000000003','Active',null,'Accounts','Accounts',null,null,null),
('STAFF','Office staff','00000000-0000-0000-0000-000000000004','Active',null,'Clerk','Staff',null,null,null);
create table inventory(id text,name text,ownership text);insert into inventory values('I1','EMG-004','Company'),('I2','EMG-006','Company'),('I3','Rented','Rented');
create table operations(id text primary key,operator_id text,date date,equipment text,hours_worked numeric,operation_type text,work_type text);
create table dozer_payroll_runs(id text primary key,period_start date,period_end date,status text);
create table dozer_payroll_lines(id uuid primary key default gen_random_uuid(),dozer_payroll_run_id text,employee_id text,days_worked numeric default 0,day_rate numeric default 0,overtime_hours numeric default 0,overtime_rate numeric default 10000,business_earnings numeric default 0,deductions numeric default 0,amount_paid numeric default 0,equipment text);
create table fund_requests(id text primary key,date date,project text,submitted_by text,concerned_staff text[],description text,cost_head text,status text,paid_amount numeric,paid_at date,approved_amount numeric,approval_note text,remainder_decision text,approved_by text,payment_reference text,updated_at timestamptz);
create table fund_request_items(id uuid primary key default gen_random_uuid(),fund_request_id text,description text,amount numeric,account_name text,account_number text,bank_name text,sort_order int,quantity numeric default 1,unit text,rate numeric default 0);
create table fund_request_payments(id text primary key,request_id text,date date,amount numeric);
create table expenses(id text primary key,date date,category text,payee text,amount numeric,fund_request_id text);
create table erp_schema_migrations(version text primary key);
create sequence request_ids;
create function next_record_id(text) returns text language sql as $$select $1||'-'||nextval('request_ids')$$;
-- Dependency stub for the isolated calculations. The real A/B migration is
-- installed and exercised later in this same test.
create function record_signed_fund_request_payment(p_id text,p_amount numeric,p_date date,p_reference text,p_token uuid) returns jsonb language sql as $$select '{}'::jsonb$$;
insert into operations values('WORK1','OP',current_date-4,'EMG-004',5,'Phase 1','Office'),('WORK2','OP',current_date-4,'EMG-004',5,'Phase 2','Office'),
('TREK','OP',current_date-3,'EMG-004',3,'Trekking','Office'),('REPAIR','OP',current_date-3,'EMG-004',6,'Maintenance','Office'),
('OTHERWORK','OTHER',current_date-4,'EMG-006',8,'Phase 1','Office'),('FUTURE','OP',current_date+2,'EMG-004',8,'Phase 1','Office');`);
const sql=fs.readFileSync(new URL('../erp/supabase/20261205_operator_allowance_claims.sql',import.meta.url),'utf8');await db.exec(sql);await db.exec(sql);
async function actor(n){await db.exec('reset role');await db.query(`select set_config('request.jwt.claim.sub',$1,false)`,[`00000000-0000-0000-0000-00000000000${n}`]);await db.exec('set role authenticated');}
async function preview(end=null){return (await db.query('select erp_my_allowance_cycles($1) s',[end])).rows[0].s;}
async function submit(s,token='00000000-0000-0000-0001-000000000001'){return (await db.query(`select submit_my_allowance_claim($1,$2,$3,'Test Operator','0000000000','Test bank') s`,[s.through,s.version,token])).rows[0].s;}
await actor(1);let s=await preview();assert.equal(s.outstanding,50000);assert.equal(s.claimable,50000);assert.equal(s.rows.length,1);assert.equal(s.rows[0].earned,50000);
await assert.rejects(db.query(`select operator_allowance_ledger('OTHER',current_date)`),/permission denied/);
await assert.rejects(db.query('select * from operator_allowance_claims'),/permission denied/);
let claim=await submit(s);assert.ok(claim.requestId);assert.equal((await submit(s)).alreadySubmitted,true);
await assert.rejects(submit(s,'00000000-0000-0000-0001-000000000002'),/changed/);
s=await preview();assert.equal(s.claimable,0);assert.equal(s.broughtForward,50000);assert.ok(s.cycleStart>s.through);
await actor(2);let other=await preview();assert.equal(other.claims.length,0);assert.equal(other.outstanding,25000);
await assert.rejects(db.query('select review_operator_allowance_claims()'),/Accounts access/);
await actor(4);await assert.rejects(preview(),/Operator access/);
await db.exec('reset role');
await assert.rejects(db.query(`update fund_request_items set amount=1 where fund_request_id=$1`,[claim.requestId]),/frozen/);
await assert.rejects(db.query(`delete from fund_requests where id=$1`,[claim.requestId]),/cannot be deleted/);
// Today's payments reduce the requestable balance immediately, even though
// earnings are only claimable through yesterday. The linked expense is not a second credit.
await db.query(`insert into fund_request_payments values('PAY1',$1,current_date,20000)`,[claim.requestId]);
await db.query(`insert into expenses values('LINKED',current_date,'Salary and Allowance','Test Operator',20000,$1)`,[claim.requestId]);
await actor(1);s=await preview();assert.equal(s.outstanding,30000);assert.equal(s.broughtForward,30000);assert.equal(s.claimable,0);
await db.exec('reset role');await assert.rejects(db.query(`insert into fund_request_payments values('OVER',$1,current_date,30001)`,[claim.requestId]),/exceeds current/);
// New earnings become a new request, while unpaid earlier amounts remain reserved.
await db.exec(`update operator_allowance_claims set period_end=current_date-3;insert into operations values('NEW','OP',current_date-1,'EMG-004',8,'Phase 1','Office');`);
await actor(1);s=await preview();assert.equal(s.claimable,30000);assert.equal(s.broughtForward,30000);
// A payment arriving after preview invalidates the version.
await db.exec('reset role');await db.exec(`insert into expenses values('EXTRA',current_date,'Salary and Allowance','Test Operator',1000,null)`);
await actor(1);await assert.rejects(submit(s,'00000000-0000-0000-0001-000000000003'),/changed/);
await actor(3);let review=(await db.query('select review_operator_allowance_claims() s')).rows[0].s;assert.equal(review.length,1);
await assert.rejects(db.query(`select release_operator_allowance_claim($1,'Correct mistaken claim')`,[review[0].id]),/Only rejected/);
// Missing rates fail closed; no default rate is invented.
await db.exec(`reset role;update employees set day_rate=0 where id='OTHER';`);await actor(2);s=await preview();assert.equal(s.rateMissing,true);await assert.rejects(submit(s,'00000000-0000-0000-0001-000000000004'),/Accounts must review/);
// Evidenced opening replaces history, including older payments.
await db.exec(`reset role;insert into dozer_payroll_runs values('OPEN',current_date-3,current_date-3,'Approved');
insert into dozer_payroll_lines(dozer_payroll_run_id,employee_id,days_worked,day_rate,entry_kind) values('OPEN','OP',1,12345,'Opening balance');`);
await actor(1);s=await preview();assert.equal(s.outstanding,12345+30000-20000-1000);
// Exercise the real A/B signatures and payment triggers with a fresh claim.
await db.exec(`reset role;
create function current_employee_id() returns text language sql stable security definer as $$select id from employees where auth_user_id=auth.uid()$$;
create function current_employee_tier() returns text language sql stable security definer as $$select access_tier from employees where auth_user_id=auth.uid()$$;
create table erp_notifications(recipient_id text,event_key text,title text,message text,target_path text,unique(recipient_id,event_key));
alter table fund_request_payments add column reference text;alter table fund_request_payments add column notes text;
insert into employees(id,name,auth_user_id,status,role,access_tier) values('EMP-26','COO','00000000-0000-0000-0000-000000000026','Active','COO','Admin'),('EMP-28','CEO','00000000-0000-0000-0000-000000000028','Active','CEO','Admin');
update employees set day_rate=30000 where id='OTHER';
grant select on fund_requests,fund_request_items,fund_request_payments to authenticated;`);
await db.exec(fs.readFileSync(new URL('../erp/supabase/20261129_ab_fund_request_signatures.sql',import.meta.url),'utf8'));
await actor(2);s=await preview();const second=await submit(s,'00000000-0000-0000-0001-000000000006');
await db.exec(`reset role;select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000026',false);set role authenticated;`);
await db.query(`select decide_fund_request_signature($1,'recommend',$2,'Reviewed operator claim',fund_request_content_hash($1),0)`,[second.requestId,second.amount]);
await actor(3);
await db.query(`select record_signed_fund_request_payment($1,10000,current_date,'Test transfer',$2)`,[second.requestId,'00000000-0000-0000-0002-000000000001']);
await actor(2);s=await preview();assert.equal(s.outstanding,20000);assert.equal(s.broughtForward,20000);assert.equal(s.claims[0].paid,10000);
// Neither a new expense nor a new payroll line was created by claiming/payment.
await db.exec('reset role');assert.equal(Number((await db.query(`select count(*) n from expenses where fund_request_id=$1`,[second.requestId])).rows[0].n),0);
// Rejected unpaid claims can be explicitly released, then cannot be reopened.
await db.exec(`insert into operations values('NEWOTHER','OTHER',current_date-1,'EMG-006',8,'Phase 1','Office');update operator_allowance_claims set period_end=current_date-3 where request_id='${second.requestId}';`);
await actor(2);s=await preview();const third=await submit(s,'00000000-0000-0000-0001-000000000007');
await db.exec(`reset role;select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000028',false);set role authenticated;`);
await db.query(`select decide_fund_request_signature($1,'reject',null,'Incorrect supporting period',fund_request_content_hash($1),0)`,[third.requestId]);
await actor(3);await db.query(`select release_operator_allowance_claim($1,'Release rejected claim for corrected submission')`,['00000000-0000-0000-0001-000000000007']);
await db.exec('reset role');await assert.rejects(db.query(`update fund_requests set status='Pending' where id=$1`,[third.requestId]),/Released/);
await actor(2);s=await preview();assert.equal(s.claims[0].released,true);assert.equal(s.claimable,30000);
await db.exec('reset role');
await assert.rejects(db.exec(`insert into fund_requests(id,operator_allowance_claim_id) values('FORGED','00000000-0000-0000-0001-000000000099')`),/Invalid allowance claim link|foreign key/);
await db.exec(`insert into fund_requests(id,date,project,submitted_by,cost_head,status,description) values('LEGACY',current_date,'Site','ADMIN','Salary and Allowance','Pending','Operators allowance');`);
await actor(2);s=await preview();assert.equal(s.legacyRequestReview,true);
await assert.rejects(submit(s,'00000000-0000-0000-0001-000000000009'),/Accounts must review/);
// Revised authority: only scoped supervisors, explicit HR and Olumide initiate.
await db.exec(`reset role;alter table employees add column can_manage_all_projects boolean default false;
insert into employees(id,name,auth_user_id,status,role,access_tier,assigned_project) values
('SUP','Supervisor','00000000-0000-0000-0000-000000000005','Active','Site Supervisor','Supervisor','Site'),
('SUP-OTHER','Other supervisor','00000000-0000-0000-0000-000000000006','Active','Site Supervisor','Supervisor','Other Site'),
('EMP-27','HR','00000000-0000-0000-0000-000000000007','Active','HR','Accounts',null);
insert into employees(id,name,auth_user_id,status,role,access_tier,assigned_project,assigned_dozer,day_rate) values
('FRESH','New Operator','00000000-0000-0000-0000-000000000008','Active','Operator','Staff','Site','EMG-004',30000);
insert into operations values('FRESHWORK','FRESH',current_date-1,'EMG-004',8,'Phase 1','Office');
update fund_requests set status='Rejected' where id='LEGACY';`);
const rolesSql=fs.readFileSync(new URL('../erp/supabase/20261205_allowance_requester_roles.sql',import.meta.url),'utf8');await db.exec(rolesSql);await db.exec(rolesSql);
// Previously valid A/B signatures still authorize payment after the metadata update.
await actor(3);await db.query(`select record_signed_fund_request_payment($1,20000,current_date,'Final test transfer',$2)`,[second.requestId,'00000000-0000-0000-0002-000000000003']);
await actor(8);s=await preview();assert.equal(s.employeeId,'FRESH');
await assert.rejects(submit(s,'00000000-0000-0000-0001-000000000100'),/permission denied/);
await assert.rejects(db.query(`select erp_operator_allowance_request_preview('FRESH',null)`),/Only supervisors/);
await assert.rejects(db.query(`select erp_allowance_request_operators()`),/Only supervisors/);
async function managedPreview(){return (await db.query(`select erp_operator_allowance_request_preview('FRESH',null) s`)).rows[0].s;}
async function managedSubmit(state,token){return (await db.query(`select submit_operator_allowance_claim('FRESH',$1,$2,$3,'New Operator','0000000000','Test bank') s`,[state.through,state.version,token])).rows[0].s;}
for(const n of [3,4,6]){await actor(n);await assert.rejects(managedPreview(),/Only supervisors/);}
await actor(5);const targets=(await db.query('select erp_allowance_request_operators() s')).rows[0].s;assert.ok(targets.some(e=>e.id==='FRESH'));assert.ok(targets.every(e=>e.project==='Site'));
s=await managedPreview();assert.equal(s.canRequest,true);const managed=await managedSubmit(s,'00000000-0000-0000-0001-000000000101');assert.equal(managed.amount,30000);
assert.equal((await managedSubmit(s,'00000000-0000-0000-0001-000000000101')).alreadySubmitted,true);
await db.exec('reset role');const parent=(await db.query('select submitted_by,concerned_staff from fund_requests where id=$1',[managed.requestId])).rows[0];assert.equal(parent.submitted_by,'SUP');assert.deepEqual(parent.concerned_staff,['FRESH']);
assert.equal((await db.query(`select requested_by from operator_allowance_claims where request_id=$1`,[managed.requestId])).rows[0].requested_by,'SUP');
await actor(8);s=await preview();assert.equal(s.claimable,0);assert.equal(s.broughtForward,30000);
// Existing general request forms cannot bypass the operator view-only rule.
await db.exec(`reset role;grant insert on fund_requests to authenticated;`);await actor(8);
await assert.rejects(db.query(`insert into fund_requests(id,date,submitted_by,cost_head,status,description) values('BYPASS',current_date,'FRESH','Salary and Allowance','Pending','My allowance')`),/Operators can view/);
await actor(7);assert.equal((await managedPreview()).employeeId,'FRESH');
await db.exec(`reset role;select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000026',false);set role authenticated;`);
assert.equal((await managedPreview()).employeeId,'FRESH');
console.log('Requester authority passed: operators view only; own-project supervisors, HR and Olumide request; Accounts and cross-project callers denied; creator and beneficiary separated.');
console.log('Allowance claims: self-only access, retries, reservations, carry-forward, changed previews, payment caps, exclusions and opening checkpoints passed.');
}finally{await db.close();}
