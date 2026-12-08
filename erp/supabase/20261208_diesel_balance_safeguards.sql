-- Run in the Supabase SQL editor. Work hours and source movements remain intact.
-- Valid pre-6-Dec tank readings become explicit opening anchors. Later movements
-- and reports rebuild automatically; physical measurements remain independent.
-- A late-entered earlier work report invalidates an unverified calculated anchor;
-- the engine then starts earlier and corrects those downstream historical balances.
begin;
set local lock_timeout='15s';
lock table public.operations, public.diesel_site_distributions in share row exclusive mode;
alter table public.operations
 add column if not exists manager_diesel_supplied numeric,
 add column if not exists measured_closing_diesel numeric,
 add column if not exists diesel_measurement_note text,
 add column if not exists diesel_manual_override boolean not null default false,
 add column if not exists diesel_override_reason text,
 add column if not exists diesel_override_by text,
 add column if not exists diesel_override_at timestamptz,
 add column if not exists diesel_state text,
 add column if not exists diesel_finalized boolean not null default false,
 add column if not exists diesel_safeguard_version integer;
alter table public.diesel_site_distributions add column if not exists diesel_superseded boolean not null default false;

create table if not exists public.diesel_balance_anchors (
 equipment text primary key, anchor_date date not null, closing_litres numeric not null,
 source_report_id text, reading_saved_at timestamptz, created_at timestamptz not null default now()
);
create table if not exists public.diesel_balance_changes (
 id bigint generated always as identity primary key, report_id text not null,
 equipment text not null, changed_by text, old_figures jsonb, new_figures jsonb,
 reason text, changed_at timestamptz not null default now()
);
alter table public.diesel_balance_anchors enable row level security;
alter table public.diesel_balance_changes enable row level security;
drop policy if exists diesel_anchor_read on public.diesel_balance_anchors;
create policy diesel_anchor_read on public.diesel_balance_anchors for select to authenticated
 using(public.current_employee_tier() in ('Admin','Accounts'));
drop policy if exists diesel_change_read on public.diesel_balance_changes;
create policy diesel_change_read on public.diesel_balance_changes for select to authenticated
 using(public.current_employee_tier() in ('Admin','Accounts'));
revoke all on public.diesel_balance_anchors,public.diesel_balance_changes from anon,authenticated;
grant select on public.diesel_balance_anchors,public.diesel_balance_changes to authenticated;

create or replace function public.diesel_machine_name(p_name text) returns text
language sql immutable set search_path=public as $$
 select case btrim(p_name) when 'Ogbomo Dozer (Pastor)' then 'Pastor (Osaro)'
 when 'Ogbomo (Saheed)' then 'Saheed (Osaro)' when 'BIG-001' then 'EMG-005' else btrim(p_name) end
$$;

-- Serialize all diesel changes, including multi-machine moves. This transaction
-- lock prevents two concurrent submissions from calculating against stale fuel.
create or replace function public.diesel_write_lock() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin perform pg_advisory_xact_lock(820261208);return null;end $$;
drop trigger if exists diesel_00_lock on public.operations;
create trigger diesel_00_lock before insert or update or delete on public.operations
 for each statement execute function public.diesel_write_lock();
drop trigger if exists diesel_00_lock on public.diesel_site_distributions;
create trigger diesel_00_lock before insert or update or delete on public.diesel_site_distributions
 for each statement execute function public.diesel_write_lock();

-- Capture the original reading timestamp before backfilling report metadata.
insert into public.diesel_balance_anchors(equipment,anchor_date,closing_litres,source_report_id,reading_saved_at)
select distinct on(public.diesel_machine_name(equipment)) public.diesel_machine_name(equipment),date,closing_diesel,id,coalesce(updated_at,created_at)
from public.operations o where date<date '2026-12-06' and closing_diesel is not null and equipment is not null
 and (o.measured_closing_diesel is not null or o.diesel_manual_override or
  ((o.opening_diesel is null or o.fuel_used is null or abs(o.opening_diesel-o.fuel_used-o.closing_diesel)<=0.5)
   and not exists(select 1 from public.operations late_report
    where public.diesel_machine_name(late_report.equipment)=public.diesel_machine_name(o.equipment)
    and late_report.date<o.date and late_report.hours_worked>0
    and late_report.created_at>coalesce(o.updated_at,o.created_at))))
order by public.diesel_machine_name(equipment),date desc,coalesce(time_resumed,'23:59') desc,created_at desc,id desc
on conflict(equipment) do nothing;
-- A previously installed anchor can itself predate a late report. Do not
-- preserve that stale calculated closing as though it were a physical dip.
do $$
declare a public.diesel_balance_anchors%rowtype; replacement public.operations%rowtype;
begin
 for a in select b.* from public.diesel_balance_anchors b join public.operations source on source.id=b.source_report_id
  where source.measured_closing_diesel is null and not source.diesel_manual_override and
   ((source.opening_diesel is not null and source.fuel_used is not null
     and abs(source.opening_diesel-source.fuel_used-source.closing_diesel)>0.5)
    or exists(select 1 from public.operations late_report where
     public.diesel_machine_name(late_report.equipment)=b.equipment and late_report.date<b.anchor_date
     and late_report.hours_worked>0 and late_report.created_at>b.reading_saved_at)) loop
  select * into replacement from public.operations candidate
   where public.diesel_machine_name(candidate.equipment)=a.equipment and candidate.date<date '2026-12-06'
    and candidate.closing_diesel is not null and
    (candidate.measured_closing_diesel is not null or candidate.diesel_manual_override or
     ((candidate.opening_diesel is null or candidate.fuel_used is null
       or abs(candidate.opening_diesel-candidate.fuel_used-candidate.closing_diesel)<=0.5)
      and not exists(select 1 from public.operations late_report where
       public.diesel_machine_name(late_report.equipment)=a.equipment and late_report.date<candidate.date
       and late_report.hours_worked>0 and late_report.created_at>
        case when candidate.id=a.source_report_id then a.reading_saved_at else coalesce(candidate.updated_at,candidate.created_at) end)))
   order by candidate.date desc,coalesce(candidate.time_resumed,'23:59') desc,candidate.created_at desc limit 1;
  if not found then raise exception 'Opening balance for % requires manual verification; no safe anchor found.',a.equipment;end if;
  update public.diesel_balance_anchors set anchor_date=replacement.date,closing_litres=replacement.closing_diesel,
   source_report_id=replacement.id,reading_saved_at=coalesce(replacement.updated_at,replacement.created_at)
   where equipment=a.equipment;
 end loop;
end $$;
-- Retain manager proposals separately before confirmed amounts replace them.
update public.operations set manager_diesel_supplied=diesel_supplied
 where manager_diesel_supplied is null and diesel_safeguard_version is null;

-- Collapse existing daily physical issues to one effective total without deleting
-- records. Superseded rows retain their original litres in the database.
with ranked as (
 select id,first_value(id) over(partition by project,public.diesel_machine_name(equipment),date order by id) keep_id,
 sum(litres) over(partition by project,public.diesel_machine_name(equipment),date) total
 from public.diesel_site_distributions where coalesce(purpose,'Dozer')='Dozer' and not diesel_superseded
) update public.diesel_site_distributions d set litres=case when r.id=r.keep_id then r.total else d.litres end,
 diesel_superseded=(r.id<>r.keep_id) from ranked r where r.id=d.id;
create unique index if not exists diesel_one_confirmed_total
 on public.diesel_site_distributions(project,public.diesel_machine_name(equipment),date)
 where coalesce(purpose,'Dozer')='Dozer' and not diesel_superseded;

create or replace function public.rebuild_diesel_machine(p_machine text) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
declare anchor public.diesel_balance_anchors%rowtype; day date; op public.operations%rowtype;
 balance numeric:=0; issued numeric; movement numeric; used numeric; before_hours numeric;
 h numeric; rate_first numeric:=25; rate_extra numeric:=20; rate_trek numeric:=20;
 proposed numeric; confirmed boolean; state text; initial_opening numeric; next_close numeric;
 first_row boolean; old_values jsonb; new_values jsonb;
begin
 p_machine:=public.diesel_machine_name(p_machine);
 if p_machine is null or p_machine='' then return;end if;
 select * into anchor from public.diesel_balance_anchors where equipment=p_machine;
 balance:=coalesce(anchor.closing_litres,0);
 -- A drill/transfer recorded after the baseline reading belongs to the next
 -- opening even when it has the same business date as that physical reading.
 select balance+coalesce(sum(case when public.diesel_machine_name(recipient)=p_machine then litres else 0 end
  -case when public.diesel_machine_name(equipment)=p_machine then litres else 0 end),0) into balance
 from public.diesel_site_distributions where date=anchor.anchor_date and purpose in('Tank Drill','Tank Transfer')
 and not diesel_superseded and created_at>anchor.reading_saved_at;
 select coalesce(nullif(i.diesel_rate_first8h,0),25),coalesce(nullif(i.diesel_rate_after8h,0),20),
 coalesce(nullif(i.diesel_rate_trekking,0),20) into rate_first,rate_extra,rate_trek
 from public.inventory i where public.diesel_machine_name(i.name)=p_machine order by (i.name=p_machine) desc limit 1;
 rate_first:=coalesce(rate_first,25);rate_extra:=coalesce(rate_extra,20);rate_trek:=coalesce(rate_trek,20);
 for day in select d from (
  select date d from public.operations where public.diesel_machine_name(equipment)=p_machine
  union select date from public.diesel_site_distributions where not diesel_superseded and
   (public.diesel_machine_name(equipment)=p_machine or public.diesel_machine_name(recipient)=p_machine)
 ) dates where d>coalesce(anchor.anchor_date,date '2026-10-09') order by d loop
  select coalesce(sum(litres),0),count(*)>0 into issued,confirmed from public.diesel_site_distributions
   where date=day and public.diesel_machine_name(equipment)=p_machine and coalesce(purpose,'Dozer')='Dozer'
   and not diesel_superseded and coalesce(notes,'') !~* 'not tank fuel|maintenance diesel';
  select coalesce(sum(case when public.diesel_machine_name(recipient)=p_machine then litres else 0 end
    - case when public.diesel_machine_name(equipment)=p_machine then litres else 0 end),0) into movement
   from public.diesel_site_distributions where date=day and purpose in('Tank Drill','Tank Transfer') and not diesel_superseded;
  balance:=balance+issued+movement;before_hours:=0;first_row:=true;
  for op in select * from public.operations where date=day and public.diesel_machine_name(equipment)=p_machine
   order by coalesce(time_resumed,'23:59'),coalesce(time_closed,'23:59'),created_at,id loop
   h:=greatest(0,coalesce(op.hours_worked,0));initial_opening:=balance;
   used:=case when op.operation_type='Trekking' then h*rate_trek
    else (least(8,before_hours+h)-least(8,before_hours))*rate_first
      +(greatest(0,before_hours+h-8)-greatest(0,before_hours-8))*rate_extra end;
   if op.operation_type is distinct from 'Trekking' then before_hours:=before_hours+h;end if;
   proposed:=coalesce(op.manager_diesel_supplied,0);
   if op.diesel_manual_override then
    initial_opening:=op.opening_diesel;used:=op.fuel_used;next_close:=op.closing_diesel;
    if initial_opening is null or used is null or next_close is null or least(initial_opening,used,next_close)<0
     or abs(initial_opening-used-next_close)>0.05 then raise exception 'Manual diesel correction must balance (opening minus used equals closing).';end if;
   else next_close:=initial_opening-used;end if;
   state:=case when next_close<0 then 'Insufficient fuel — review'
    when proposed>0 and not confirmed then 'Supply awaiting review'
    when op.measured_closing_diesel is not null and abs(op.measured_closing_diesel-next_close)>0.5 then 'Physical reading differs'
    when op.diesel_manual_override then 'Approved correction' else 'Reconciled' end;
   old_values:=jsonb_build_object('opening',op.opening_diesel,'confirmedSupply',op.diesel_supplied,'used',op.fuel_used,'closing',op.closing_diesel,'state',op.diesel_state);
   new_values:=jsonb_build_object('opening',initial_opening,'confirmedSupply',case when first_row then issued else 0 end,'used',used,'closing',next_close,'state',state);
   if old_values is distinct from new_values or op.diesel_safeguard_version is distinct from 1 then
    update public.operations set opening_diesel=initial_opening,diesel_supplied=case when first_row then issued else 0 end,
     fuel_used=used,closing_diesel=next_close,diesel_state=state,diesel_finalized=(state in('Reconciled','Approved correction')),
     diesel_safeguard_version=1 where id=op.id;
    insert into public.diesel_balance_changes(report_id,equipment,changed_by,old_figures,new_figures,reason)
     values(op.id,p_machine,public.current_employee_id(),old_values,new_values,
      coalesce(op.diesel_override_reason,'Automatic forward recalculation from confirmed movements'));
   end if;
   balance:=next_close;first_row:=false;
  end loop;
 end loop;
end $$;
revoke all on function public.rebuild_diesel_machine(text) from public,anon,authenticated;

create or replace function public.guard_diesel_report() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if pg_trigger_depth()>1 then return new;end if;
 if tg_op='DELETE' then
  if old.diesel_manual_override or exists(select 1 from public.diesel_balance_anchors where source_report_id=old.id) then
   raise exception 'An opening anchor or approved correction cannot be deleted. Correct it with an audited reason.';end if;
  return old;
 end if;
 if new.measured_closing_diesel<0 then raise exception 'Physical tank reading cannot be negative.';end if;
 if new.hours_worked<0 or new.hours_worked::text in('NaN','Infinity','-Infinity') then raise exception 'Enter finite, non-negative work hours.';end if;
 if new.measured_closing_diesel::text in('NaN','Infinity','-Infinity')
  or new.diesel_supplied::text in('NaN','Infinity','-Infinity')
  or new.manager_diesel_supplied::text in('NaN','Infinity','-Infinity') then raise exception 'Enter finite diesel figures.';end if;
 if new.date<date '2026-12-06' then
  if tg_op='UPDATE' and new.diesel_manual_override and public.current_employee_id()='EMP-26'
   and length(btrim(coalesce(new.diesel_override_reason,'')))>=10 then
   if new.date is distinct from old.date or new.equipment is distinct from old.equipment
    or new.opening_diesel is null or new.fuel_used is null or new.closing_diesel is null
    or least(new.opening_diesel,new.fuel_used,new.closing_diesel)<0
    or abs(new.opening_diesel-new.fuel_used-new.closing_diesel)>0.05 then
    raise exception 'Historical correction must retain the report date/machine and have balanced non-negative diesel figures.';end if;
   update public.diesel_balance_anchors set closing_litres=new.closing_diesel,reading_saved_at=now() where source_report_id=new.id;
   new.diesel_override_by:=public.current_employee_id();new.diesel_override_at:=now();
   new.diesel_state:='Approved correction';new.diesel_finalized:=true;new.diesel_safeguard_version:=1;
   insert into public.diesel_balance_changes(report_id,equipment,changed_by,old_figures,new_figures,reason)
    values(new.id,new.equipment,public.current_employee_id(),jsonb_build_object('opening',old.opening_diesel,'used',old.fuel_used,'closing',old.closing_diesel),
     jsonb_build_object('opening',new.opening_diesel,'used',new.fuel_used,'closing',new.closing_diesel),new.diesel_override_reason);
   return new;
  end if;
  if new.diesel_manual_override is distinct from old.diesel_manual_override
   or new.diesel_override_reason is distinct from old.diesel_override_reason then
   raise exception 'Historical diesel corrections require Olumide and an explanation.';end if;
  if tg_op='INSERT' or new.opening_diesel is distinct from old.opening_diesel or new.closing_diesel is distinct from old.closing_diesel
   or new.fuel_used is distinct from old.fuel_used or new.hours_worked is distinct from old.hours_worked
   or new.diesel_supplied is distinct from old.diesel_supplied or new.site_name is distinct from old.site_name
   or new.date is distinct from old.date or new.equipment is distinct from old.equipment then
   raise exception 'Historical diesel anchor: use an audited anchor correction before changing reports before 6 Dec.';end if;
  new.diesel_state:=old.diesel_state;new.diesel_finalized:=old.diesel_finalized;new.diesel_safeguard_version:=old.diesel_safeguard_version;
  new.diesel_override_by:=old.diesel_override_by;new.diesel_override_at:=old.diesel_override_at;
  return new;
 end if;
 if new.measured_closing_diesel<0 then raise exception 'Physical tank reading cannot be negative.';end if;
 if new.manager_diesel_supplied is null then new.manager_diesel_supplied:=new.diesel_supplied;end if;
 if tg_op='UPDATE' and new.manager_diesel_supplied is not distinct from old.manager_diesel_supplied
  and new.diesel_supplied is distinct from old.diesel_supplied then new.manager_diesel_supplied:=new.diesel_supplied;end if;
 if new.manager_diesel_supplied<0 then raise exception 'Supply cannot be negative; use drilling or tank loss.';end if;
 if new.diesel_manual_override then
  if tg_op='INSERT' or not old.diesel_manual_override or new.diesel_override_reason is distinct from old.diesel_override_reason
   or new.opening_diesel is distinct from old.opening_diesel or new.closing_diesel is distinct from old.closing_diesel
   or new.fuel_used is distinct from old.fuel_used then
   if public.current_employee_id() is distinct from 'EMP-26' then raise exception 'Only Olumide may override diesel calculations.';end if;
   if length(btrim(coalesce(new.diesel_override_reason,'')))<10 then raise exception 'Explain the diesel correction (at least 10 characters).';end if;
   new.diesel_override_by:=public.current_employee_id();new.diesel_override_at:=now();
  else
   new.diesel_override_by:=old.diesel_override_by;new.diesel_override_at:=old.diesel_override_at;
  end if;
 elsif tg_op='UPDATE' and old.diesel_manual_override and public.current_employee_id() is distinct from 'EMP-26' then
  raise exception 'Only Olumide may remove a diesel correction.';
 else new.diesel_override_by:=null;new.diesel_override_at:=null;new.diesel_override_reason:=null;end if;
 -- Clients cannot certify their own report or retain stale derived values.
 new.diesel_state:=null;new.diesel_finalized:=false;new.diesel_safeguard_version:=null;
 return new;
end $$;
drop trigger if exists diesel_10_guard on public.operations;
create trigger diesel_10_guard before insert or update or delete on public.operations for each row execute function public.guard_diesel_report();

create or replace function public.guard_confirmed_diesel_issue() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if new.date>=date '2026-12-06' and (new.litres is null or new.litres<0 or new.litres::text in('NaN','Infinity','-Infinity')) then
  raise exception 'Confirmed litres must be finite and non-negative. Record deductions as drilling or tank loss.';end if;
 return new;
end $$;
drop trigger if exists diesel_10_guard on public.diesel_site_distributions;
create trigger diesel_10_guard before insert or update on public.diesel_site_distributions
 for each row execute function public.guard_confirmed_diesel_issue();

create or replace function public.refresh_diesel_after_change() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare names text[]; machine text;
begin
 if pg_trigger_depth()>1 then return null;end if;
 names:=array[]::text[];
 if tg_op<>'DELETE' then names:=array_append(names,new.equipment);end if;
 if tg_op<>'INSERT' then names:=array_append(names,old.equipment);end if;
 if tg_table_name='diesel_site_distributions' then
  if tg_op<>'DELETE' then names:=array_append(names,new.recipient);end if;
  if tg_op<>'INSERT' then names:=array_append(names,old.recipient);end if;
 end if;
 for machine in select distinct public.diesel_machine_name(n) from unnest(names) n where n is not null order by 1 loop
  perform public.rebuild_diesel_machine(machine);
 end loop;
 return null;
end $$;
drop trigger if exists diesel_90_refresh on public.operations;
create trigger diesel_90_refresh after insert or update or delete on public.operations for each row execute function public.refresh_diesel_after_change();
drop trigger if exists diesel_90_refresh on public.diesel_site_distributions;
create trigger diesel_90_refresh after insert or update or delete on public.diesel_site_distributions for each row execute function public.refresh_diesel_after_change();

create or replace function public.diesel_safeguards_version() returns integer
language sql stable security definer set search_path=public,pg_temp as $$
 select case when public.current_employee_id() is not null then 1 else 0 end
$$;
revoke all on function public.diesel_safeguards_version() from public,anon;
grant execute on function public.diesel_safeguards_version() to authenticated;

-- Trigger-depth protection permits one initial rebuild inside this private trigger.
create temporary table diesel_initial_rebuild(equipment text) on commit drop;
create trigger diesel_initial_rebuild after insert on diesel_initial_rebuild
 for each row execute function public.refresh_diesel_after_change();
insert into diesel_initial_rebuild select distinct public.diesel_machine_name(equipment)
 from public.operations where date>=date '2026-12-06' and equipment is not null;
revoke all on function public.diesel_write_lock(),public.guard_diesel_report(),public.guard_confirmed_diesel_issue(),public.refresh_diesel_after_change() from public,anon,authenticated;
-- Export this result after setup to review calculated and measured figures.
select id,date,equipment,manager_diesel_supplied,diesel_supplied as confirmed_supply,
 opening_diesel,fuel_used,closing_diesel,measured_closing_diesel,diesel_state,diesel_finalized
from public.operations where diesel_safeguard_version=1 order by date,equipment,id;
commit;
