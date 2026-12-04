// Optional isolated Postgres/WASM test. Never connects to the production database.
// PGLITE_MODULE points to an installed @electric-sql/pglite entry point.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
const {PGlite}=await import(process.env.PGLITE_MODULE?pathToFileURL(process.env.PGLITE_MODULE).href:'@electric-sql/pglite');
const db=new PGlite();
try{
 await db.exec(`create role authenticated;create role anon;create schema auth;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 grant usage on schema public,auth to authenticated,anon;grant execute on function auth.uid() to authenticated,anon;
 create table public.employees(id text,auth_user_id uuid,status text,access_tier text,can_manage_all_projects boolean default false,assigned_project text,role text);
 insert into employees values
 ('A','00000000-0000-0000-0000-000000000001','Active','Admin',false,null,'COO'),
 ('S1','00000000-0000-0000-0000-000000000002','Active','Supervisor',false,'Site A','Site Manager'),
 ('S2','00000000-0000-0000-0000-000000000003','Active','Supervisor',false,'Site B','Site Manager'),
 ('AC','00000000-0000-0000-0000-000000000004','Active','Accounts',false,null,'Accountant');`);
 const sql=fs.readFileSync(new URL('../erp/supabase/20261205_daily_machine_handover.sql',import.meta.url),'utf8');
 await db.exec(sql);await db.exec(sql);
 const day=(await db.query(`select (now() at time zone 'Africa/Lagos')::date::text as day`)).rows[0].day;
 const report=(project)=>({date:day,project:project==='*'?'All projects':project,rows:[{project:project==='*'?'Site A':project,equipment:'TEST'}],groups:[{project:project==='*'?'Site A':project,rows:[]}],warning:''});
 async function actor(n){await db.exec('reset role');await db.query(`select set_config('request.jwt.claim.sub',$1,false)`,[`00000000-0000-0000-0000-${String(n).padStart(12,'0')}`]);await db.exec('set role authenticated');}
 async function save(scope,snapshot=report(scope)){return (await db.query(`insert into public.daily_machine_handover_reports(report_date,project_scope,snapshot) values($1,$2,$3::jsonb) returning revision,created_by,snapshot`,[day,scope,JSON.stringify(snapshot)])).rows[0];}
 await actor(2);const first=await save('Site A');assert.equal(first.revision,1);assert.equal(first.snapshot.finalised,true);assert.equal((await save('Site A')).revision,2);
 await assert.rejects(()=>save('Site B'),/Not authorised/);await assert.rejects(()=>save('*'),/Not authorised/);
 const forged=report('Site A');forged.rows[0].project='Site B';await assert.rejects(()=>save('Site A',forged),/outside your access/);
 const forgedGroup=report('Site A');forgedGroup.groups[0].project='Site B';await assert.rejects(()=>save('Site A',forgedGroup),/outside your access/);
 await assert.rejects(()=>save('Site A',{...report('Site A'),warning:'Missing issue source'}),/do not match/);
 await assert.rejects(()=>db.exec(`update daily_machine_handover_reports set revision=9`),/permission denied/);
 await assert.rejects(()=>db.exec(`delete from daily_machine_handover_reports`),/permission denied/);
 await actor(3);assert.equal((await db.query('select * from daily_machine_handover_reports')).rows.length,0);
 await actor(4);assert.equal((await db.query('select * from daily_machine_handover_reports')).rows.length,2);await assert.rejects(()=>save('Site A'),/Not authorised/);
 await actor(1);assert.equal((await save('*')).revision,1);assert.equal((await db.query('select * from daily_machine_handover_reports')).rows.length,3);
 await db.exec('reset role;set role anon');await assert.rejects(()=>db.query('select * from daily_machine_handover_reports'),/permission denied/);
 console.log('PASS: migration rerun, fixed revisions, scoped supervisor access, Accounts read-only, immutable records, missing-source guard and anonymous denial.');
}catch(e){console.error(e.message,e.code,e.position);process.exitCode=1;}finally{await db.close();}
