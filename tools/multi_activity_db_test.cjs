const fs=require('fs'),assert=require('node:assert/strict');const {PGlite}=require('@electric-sql/pglite');
(async()=>{
const db=new PGlite();
await db.exec(`create role anon;create role authenticated;
create function current_employee_id() returns text language sql as $$select 'manager'::text$$;
create function erp_save_mapping(text) returns jsonb language sql as $$select '[null,null]'::jsonb$$;
create table operations(id text primary key,date date,site_name text,equipment text,operator_id text,supervisor_id text,
operation_type text check(operation_type in('Trekking','Phase 1','Felling','Stacking')),quantity numeric,hours_worked numeric,
time_resumed text,time_closed text,opening_diesel numeric,diesel_supplied numeric,manager_diesel_supplied numeric,
fuel_used numeric,closing_diesel numeric,measured_closing_diesel numeric,diesel_measurement_note text,
diesel_manual_override boolean default false,diesel_override_reason text,diesel_state text,diesel_finalized boolean,
diesel_safeguard_version integer,attachments jsonb,notes text,downtime_hours numeric,downtime_minutes numeric,downtime_reason text,
work_type text,business_amount numeric,created_at timestamptz default now(),updated_at timestamptz default clock_timestamp());
create function stamp() returns trigger language plpgsql as $$begin new.updated_at=clock_timestamp();return new;end$$;
create trigger stamp before update on operations for each row execute function stamp();
create table inventory(name text,diesel_rate_first8h numeric,diesel_rate_after8h numeric,diesel_rate_trekking numeric);
create table diesel_balance_anchors(equipment text,anchor_date date,closing_litres numeric,reading_saved_at timestamptz);
create table diesel_site_distributions(date date,equipment text,recipient text,litres numeric,purpose text,notes text,diesel_superseded boolean default false,created_at timestamptz default now());
create table diesel_balance_changes(report_id text,equipment text,changed_by text,old_figures jsonb,new_figures jsonb,reason text);
create function diesel_machine_name(text) returns text language sql immutable as $$select $1$$;
create table notifications(id text);
create function notify_report_submission() returns trigger language plpgsql security definer as $$begin insert into notifications values(new.id);return new;end$$;
insert into inventory values('Test dozer',25,20,20);
`);
const base=fs.readFileSync('erp/supabase/0042_integrity_controls.sql','utf8');
await db.exec(base.slice(base.indexOf('create or replace function save_record_checked('),base.indexOf('revoke all on function save_record_checked(')));
const diesel=fs.readFileSync('erp/supabase/20261208_diesel_balance_safeguards.sql','utf8');
for(const name of ['rebuild_diesel_machine','refresh_diesel_after_change']){const a=diesel.indexOf('create or replace function public.'+name+'(');const b=diesel.indexOf('end $$;',a)+7;await db.exec(diesel.slice(a,b));}
await db.exec(`create trigger diesel_90_refresh after insert or update or delete on operations for each row execute function refresh_diesel_after_change();
create trigger diesel_90_refresh after insert or update or delete on diesel_site_distributions for each row execute function refresh_diesel_after_change();`);
await db.exec(fs.readFileSync('erp/supabase/20261212_multi_activity_reports.sql','utf8'));
await db.exec(`grant usage on schema public to authenticated;grant select,insert,update,delete on operations to authenticated;
alter table operations enable row level security;create policy assigned on operations to authenticated using(site_name='Assigned') with check(site_name='Assigned');set role authenticated;`);
const group='11111111-1111-4111-8111-111111111111';
const row=(id,seq,activity,hours)=>({id,date:'2026-12-12',site_name:'Assigned',equipment:'Test dozer',operator_id:'op',supervisor_id:'manager',operation_type:activity,quantity:activity==='Trekking'?hours:1.2,hours_worked:hours,time_resumed:'08:00',time_closed:'16:00',report_group_id:group,activity_sequence:seq,diesel_manual_override:false,diesel_supplied:0,manager_diesel_supplied:seq===0?350:0,measured_closing_diesel:seq===1?165:null,attachments:[],downtime_hours:0,downtime_minutes:0,work_type:'Office'});
const save=(rows,prev=[],del=false)=>db.query('select save_activity_report($1,$2::jsonb,$3::jsonb,$4)',[group,JSON.stringify(rows),JSON.stringify(prev),del]);
const rows=[row('A',0,'Trekking',3),row('B',1,'Phase 1',5)];
await save(rows);
assert.equal((await db.query('select count(*)::int n from operations')).rows[0].n,2);
await assert.rejects(save(rows),/already saved|changed/i);
await db.exec('reset role');
await db.exec("insert into diesel_site_distributions(date,equipment,litres,purpose) values('2026-12-12','Test dozer',350,'Dozer')");
let results=(await db.query('select * from operations order by activity_sequence')).rows;
assert.equal(results.reduce((s,r)=>s+Number(r.fuel_used),0),185);
assert.equal(results.reduce((s,r)=>s+Number(r.diesel_supplied),0),350);
assert.equal(Number(results[1].closing_diesel),165);
assert.equal((await db.query('select count(*)::int n from notifications')).rows[0].n,1);
await db.exec('set role authenticated');
const previous=()=>db.query('select id,updated_at from operations order by activity_sequence').then(r=>r.rows);
const before=await previous();
await save(rows,before); // real diesel triggers advance sibling timestamps
const current=await previous();
await assert.rejects(save(rows,before),/changed/i);
const bad=[{...rows[0],hours_worked:4},{...rows[1],operation_type:'INVALID'}];
await assert.rejects(save(bad,current),/check constraint/);
assert.equal(Number((await db.query("select hours_worked from operations where id='A'")).rows[0].hours_worked),3,'failed second activity rolls back first');
await assert.rejects(save(rows.map(r=>({...r,site_name:'Other'})),current),/row-level security|denied/);
await assert.rejects(save([rows[0],{...rows[1],manager_diesel_supplied:350}],current),/once/);
await assert.rejects(save([rows[0],{...rows[1],equipment:'Other'}],current),/same dozer/);
await save([],await previous(),true);
assert.equal((await db.query('select count(*)::int n from operations')).rows[0].n,0);
console.log('PASS: real PostgreSQL atomic create/edit/delete, stale edits, retry protection, RLS, diesel confirmation once, rollback and one notification.');await db.close();
})().catch(e=>{console.error(e);process.exitCode=1});
