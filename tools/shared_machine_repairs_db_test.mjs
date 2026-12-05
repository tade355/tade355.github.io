// Isolated PostgreSQL/WASM verification. No production connection.
import fs from 'node:fs';import assert from 'node:assert/strict';import {pathToFileURL} from 'node:url';
const {PGlite}=await import(process.env.PGLITE_MODULE?pathToFileURL(process.env.PGLITE_MODULE).href:'@electric-sql/pglite');
const db=new PGlite();
try{
 await db.exec(`create role authenticated;create role anon;create schema auth;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 grant usage on schema public,auth to authenticated,anon;grant execute on function auth.uid() to authenticated,anon;
 create table employees(id text primary key,auth_user_id uuid,status text,access_tier text,role text,can_manage_all_projects boolean default false,assigned_project text,assigned_dozer text);
 insert into employees values
 ('ADMIN','00000000-0000-0000-0000-000000000001','Active','Admin','COO',false,null,null),
 ('MANAGER','00000000-0000-0000-0000-000000000002','Active','Supervisor','Maintenance Manager',false,'Site A',null),
 ('OPERATOR','00000000-0000-0000-0000-000000000003','Active','Staff','Operator',false,'Site A','EMG-004'),
 ('OTHER','00000000-0000-0000-0000-000000000004','Active','Supervisor','Site Manager',false,'Site B',null),
 ('STAFF','00000000-0000-0000-0000-000000000005','Active','Staff','Office Assistant',false,'Site A',null);
 insert into employees values('EMP-8','00000000-0000-0000-0000-000000000008','Active','Staff','Mechanic 1',false,null,null);
 alter table employees add column name text;update employees set name=id;
 create function current_employee_id() returns text language sql stable security definer as $$select id from employees where auth_user_id=auth.uid()$$;
 create function current_employee_tier() returns text language sql stable security definer as $$select access_tier from employees where auth_user_id=auth.uid()$$;
 create function erp_my_operator_assignment(p text,m text) returns boolean language sql stable security definer as $$select exists(select 1 from employees where id=current_employee_id() and status='Active' and assigned_project=p and assigned_dozer=m and role='Operator')$$;
 create sequence job_ids;
 create function next_record_id(p text) returns text language sql as $$select p||'-'||nextval('job_ids')$$;
 create table maintenance_logs(id text primary key,date date,equipment text,project text,type text,description text,cost numeric,status text,work_done text);
 create table operations(id text primary key,date date,site_name text,equipment text,notes text,business_amount numeric);
 insert into operations values('OP-1',current_date,'Site A','EMG-004','Reported fault',123456);
 create table machine_status_reports(id text primary key,date date,project text,submitted_by text,notes text);
 create table machine_status_report_lines(id uuid primary key default gen_random_uuid(),report_id text references machine_status_reports(id),equipment text,status text,notes text);
 alter table machine_status_reports enable row level security;alter table machine_status_report_lines enable row level security;
 grant select,insert,update,delete on machine_status_reports,machine_status_report_lines to authenticated;
 create table dozer_issues(id uuid primary key default gen_random_uuid(),project text,equipment text,reported_by text,description text,priority text default 'Normal',severity text default 'Medium',safety_risk boolean default false,status text default 'Open',response text,created_at timestamptz default now(),updated_at timestamptz default now());
 create function protect_issue() returns trigger language plpgsql as $$begin if new.description is distinct from old.description or new.reported_by is distinct from old.reported_by or new.equipment is distinct from old.equipment or new.project is distinct from old.project then raise exception 'Original report is immutable';end if;new.updated_at=clock_timestamp();return new;end$$;
 create trigger protect_issue before update on dozer_issues for each row execute function protect_issue();
 alter table dozer_issues enable row level security;
 grant select,insert,update on dozer_issues to authenticated;
 create policy dozer_issue_read on dozer_issues for select to authenticated using(reported_by=current_employee_id() or current_employee_tier() in ('Admin','Supervisor','Accounts'));
 create policy dozer_issue_submit on dozer_issues for insert to authenticated with check(reported_by=current_employee_id() and status='Open');`);
 const sql=fs.readFileSync(new URL('../erp/supabase/20261205_shared_machine_repairs.sql',import.meta.url),'utf8');await db.exec(sql);await db.exec(sql);
 async function actor(n){await db.exec('reset role');await db.query(`select set_config('request.jwt.claim.sub',$1,false)`,[`00000000-0000-0000-0000-${String(n).padStart(12,'0')}`]);await db.exec('set role authenticated');}
 await actor(3);
 const original='Steering is stiff after the morning inspection';
 const created=(await db.query(`insert into dozer_issues(project,equipment,reported_by,description) values('Site A','EMG-004','OPERATOR',$1) returning id,updated_at::text as updated_at`,[original])).rows[0];
 await assert.rejects(()=>db.exec(`insert into dozer_issues(project,equipment,reported_by,description) values('Site A','EMG-006','OPERATOR','Another machine issue')`),/row-level security/);
 await assert.rejects(()=>db.query(`select erp_update_machine_issue($1,'Resolved','Pretend repair',$2)`,[created.id,created.updated_at]),/Not authorised/);
 assert.equal((await db.query('select * from dozer_issue_updates')).rows.length,1);
 await actor(2);
 await db.query(`select erp_update_machine_issue($1,'Acknowledged','Inspection assigned to mechanic',$2)`,[created.id,created.updated_at]);
 const job=(await db.query(`select erp_link_machine_repair($1,null) as job`,[created.id])).rows[0].job;
 assert.equal((await db.query(`select erp_link_machine_repair($1,null) as job`,[created.id])).rows[0].job,job);
 await assert.rejects(()=>db.query(`select erp_update_machine_issue($1,'Resolved','Repair tested and steering verified',$2)`,[created.id,created.updated_at]),/case changed/);
 const current=(await db.query('select updated_at::text as updated_at from dozer_issues where id=$1',[created.id])).rows[0].updated_at;
 const second=(await db.query(`insert into dozer_issues(project,equipment,reported_by,description) values('Site A','EMG-004','MANAGER','Separate hydraulic hose fault') returning id,updated_at::text as updated_at`)).rows[0];
 await db.query('select erp_link_machine_repair($1,$2)',[second.id,job]);
 await assert.rejects(()=>db.query(`select erp_update_machine_issue($1,'Resolved','done',$2)`,[created.id,current]),/Describe the repair/);
 await db.query(`select erp_update_machine_issue($1,'Resolved','Steering repaired and tested with operator',$2)`,[created.id,current]);
 await db.exec('reset role');assert.equal((await db.query('select status from maintenance_logs where id=$1',[job])).rows[0].status,'In Progress','Resolving one fault must not close a job with another open case');await actor(2);
 await db.query(`select erp_update_machine_issue($1,'Resolved','Hose replaced and pressure tested',$2)`,[second.id,second.updated_at]);
 assert.equal((await db.query('select description from dozer_issues where id=$1',[created.id])).rows[0].description,original);
 assert.equal((await db.query('select * from dozer_issue_updates where issue_id=$1',[created.id])).rows.length,3);
 await assert.rejects(()=>db.query(`update dozer_issues set description='Changed original' where id=$1`,[created.id]),/Original report is immutable/);
 await actor(4);assert.equal((await db.query('select * from dozer_issue_updates')).rows.length,0);await assert.rejects(()=>db.query('select erp_link_machine_repair($1,null)',[created.id]),/Not authorised/);
 await actor(3);const personal=(await db.query('select erp_my_machine_issues() as data')).rows[0].data;
 const own=personal.find(i=>i.id===created.id);assert.equal(own.status,'Resolved');assert.equal(own.description,original);assert.equal(own.updates.length,3);assert.ok(!JSON.stringify(personal).includes('cost'));
 await actor(5);await assert.rejects(()=>db.query('select erp_my_machine_issues()'),/assignment/);
 await actor(8);
 const safeOps=(await db.query(`select erp_machine_operational_data('operations') as data`)).rows[0].data;
 assert.equal(safeOps[0].notes,'Reported fault');assert.ok(!JSON.stringify(safeOps).includes('business_amount'));
 const safeJobs=(await db.query(`select erp_machine_operational_data('maintenanceLogs') as data`)).rows[0].data;assert.ok(!JSON.stringify(safeJobs).includes('cost'));
 await db.exec(`insert into machine_status_reports values('MSR-8',current_date,'Site A','EMP-8','Verified by maintenance manager');insert into machine_status_report_lines(report_id,equipment,status) values('MSR-8','EMG-004','Active');`);
 assert.equal((await db.query('select * from machine_status_reports')).rows.length,1);
 await assert.rejects(()=>db.exec(`insert into machine_status_reports values('FORGED',current_date,'Site A','OPERATOR','Wrong author')`),/row-level security/);
 assert.equal((await db.query('select can_manage_machine_issue($1) as ok',['Site B'])).rows[0].ok,true);
 const reportDay=(await db.query(`select (now() at time zone 'Africa/Lagos')::date::text as d`)).rows[0].d;
 const snapshot={date:reportDay,project:'All projects',rows:[{project:'Site A'}],groups:[{project:'Site A'}],warning:''};
 await db.query(`insert into daily_machine_handover_reports(report_date,project_scope,snapshot) values($1,'*',$2::jsonb)`,[reportDay,JSON.stringify(snapshot)]);
 await db.exec('reset role');const repair=(await db.query('select * from maintenance_logs where id=$1',[job])).rows[0];assert.equal(repair.status,'Completed');assert.equal(Number(repair.cost),0);assert.ok(repair.completed_date);
 await db.exec('set role anon');await assert.rejects(()=>db.query('select * from dozer_issue_updates'),/permission denied/);
 console.log('PASS: operator assignment, immutable original report, manager response history, stale-response protection, scoped access, idempotent job links and explicit verified resolution.');
}catch(e){console.error(e.message,e.code,e.position);process.exitCode=1;}finally{await db.close();}
