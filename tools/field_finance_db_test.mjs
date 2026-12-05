import fs from 'node:fs';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
const {PGlite}=await import(pathToFileURL(process.env.PGLITE_MODULE).href);
const db=new PGlite();
try {
 await db.exec(`create role authenticated; create role anon; create schema auth;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 grant usage on schema public,auth to authenticated,anon;
 create table employees(id text,auth_user_id uuid,status text,access_tier text,canonical_employee_id text,assigned_project text,assigned_dozer text,can_manage_all_projects boolean);
 create table projects(id text,name text,rate_per_ha numeric);
 create table inventory(id text,name text,current_project text,hourly_rate numeric);
 create table invoices(id text,amount numeric);
 create table erp_schema_migrations(version text primary key);
 create function current_employee_tier() returns text language sql stable security definer as $$select access_tier from employees where auth_user_id=auth.uid() and status='Active'$$;
 insert into employees values('A','00000000-0000-0000-0000-000000000001','Active','Admin',null,null,null,false),('S','00000000-0000-0000-0000-000000000002','Active','Supervisor',null,'Site A',null,false),('O','00000000-0000-0000-0000-000000000003','Active','Staff',null,'Site A','EMG-A',false),('AC','00000000-0000-0000-0000-000000000004','Active','Accounts',null,null,null,false);
 insert into projects values('P1','Site A',845000),('P2','Site B',900000);
 insert into inventory values('I1','EMG-A','Site A',55000),('I2','EMG-B','Site B',55000);
 insert into invoices values('INV',10000);
 grant select,insert,update,delete on employees,projects,inventory,invoices to authenticated;
 alter table employees enable row level security; create policy old_open on employees for all to authenticated using(true) with check(true);
 alter table projects enable row level security; create policy old_open on projects for all to authenticated using(true) with check(true);
 alter table inventory enable row level security; create policy old_open on inventory for all to authenticated using(true) with check(true);
 alter table invoices enable row level security; create policy old_open on invoices for all to authenticated using(true) with check(true);`);
 const sql=fs.readFileSync(new URL('../erp/supabase/20261205_field_finance_boundary.sql',import.meta.url),'utf8');await db.exec(sql);await db.exec(sql);
 const actor=async n=>{await db.exec('reset role');await db.query(`select set_config('request.jwt.claim.sub',$1,false)`,[`00000000-0000-0000-0000-${String(n).padStart(12,'0')}`]);await db.exec('set role authenticated');};
 for(const n of [2,3]) {
  await actor(n);
  for(const t of ['invoices','projects','inventory']) assert.equal((await db.query(`select * from ${t}`)).rows.length,0);
  assert.equal((await db.query('select * from employees')).rows.length,1);
  await assert.rejects(()=>db.exec(`insert into invoices values('BAD',100)`),/row-level security/);
  for(const collection of ['projects','inventory']) {const result=(await db.query('select erp_field_reference_data($1) as data',[collection])).rows[0].data;assert.equal(result.length,1);assert.equal(result[0].rate_per_ha,undefined);assert.equal(result[0].hourly_rate,undefined);}
 }
 for(const n of [1,4]) {await actor(n);assert.equal((await db.query('select * from invoices')).rows.length,1);assert.equal((await db.query(`select erp_field_reference_data('inventory') as data`)).rows[0].data,null);}
 await db.exec('reset role;set role anon');await assert.rejects(()=>db.query(`select erp_field_reference_data('projects')`),/permission denied/);
 console.log('PASS: finance blocked despite old permissive policies, no invoice creation, own employee only, scoped references without rates, finance retained, anonymous denied; migration idempotent.');
} finally {await db.close();}
