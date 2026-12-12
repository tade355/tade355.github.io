-- Run once in Supabase SQL Editor. Keeps existing operations and their IDs.
-- Requires 0042 integrity controls and 20261208 diesel safeguards.
begin;
alter table public.operations add column if not exists report_group_id uuid;
alter table public.operations add column if not exists activity_sequence integer;
create unique index if not exists operation_report_activity_number
 on public.operations(report_group_id,activity_sequence) where report_group_id is not null;

create or replace function public.multi_activity_reports_version() returns integer
language sql stable security invoker set search_path=public,pg_temp as $$
 select case when public.current_employee_id() is not null then 1 else 0 end
$$;

-- Security INVOKER retains existing project/role RLS, field guards and audit.
-- One RPC transaction: a rejected line rolls back the entire report.
create or replace function public.save_activity_report(
 p_group_id uuid,p_rows jsonb,p_previous jsonb default '[]',p_delete boolean default false
) returns void language plpgsql security invoker set search_path=public,pg_temp as $$
declare entry jsonb; first_row jsonb; old_row public.operations;
 expected jsonb; seq integer:=0; total numeric:=0; count_before integer:=0;
 changed integer; clock_start text; clock_end text;
begin
 if public.current_employee_id() is null then raise exception 'Sign in first';end if;
 if p_group_id is null or jsonb_typeof(p_rows) is distinct from 'array'
  or jsonb_typeof(p_previous) is distinct from 'array' then raise exception 'Invalid report';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_group_id::text,0));
 if jsonb_array_length(p_previous)>12 then raise exception 'Too many previous activities';end if;
 if (select count(distinct x->>'id') from jsonb_array_elements(p_previous) x)<>jsonb_array_length(p_previous)
 then raise exception 'Duplicate previous activity';end if;
 -- Lock and check every version BEFORE the first diesel trigger recalculates.
 for old_row in select * from public.operations where report_group_id=p_group_id
  or id in(select x->>'id' from jsonb_array_elements(p_previous) x) order by id for update loop
  count_before:=count_before+1;
  select x into expected from jsonb_array_elements(p_previous) x where x->>'id'=old_row.id;
  if expected is null or (expected->>'updated_at')::timestamptz is distinct from old_row.updated_at
  then raise exception 'Report changed or was already saved. Refresh before retrying';end if;
  if old_row.report_group_id is distinct from p_group_id and
    (old_row.report_group_id is not null or jsonb_array_length(p_previous)<>1)
  then raise exception 'An activity belongs to another report';end if;
 end loop;
 if count_before<>jsonb_array_length(p_previous) then raise exception 'A previous activity is missing or not authorized';end if;
 if p_delete then
  if count_before=0 or jsonb_array_length(p_rows)<>0 then raise exception 'Invalid report deletion';end if;
 else
  if jsonb_array_length(p_rows) not between 1 and 12 then raise exception 'Use 1 to 12 activities';end if;
  if (select count(distinct x->>'id') from jsonb_array_elements(p_rows) x)<>jsonb_array_length(p_rows)
  then raise exception 'Duplicate activity ID';end if;
  first_row:=p_rows->0;
  -- Serialize other report saves for this machine/day as well as this group.
  perform pg_advisory_xact_lock(hashtextextended((first_row->>'equipment')||':'||(first_row->>'date'),0));
  for entry in select value from jsonb_array_elements(p_rows) loop
   if (entry->>'report_group_id')::uuid is distinct from p_group_id
    or (entry->>'activity_sequence')::integer is distinct from seq then raise exception 'Invalid activity order';end if;
   if entry->>'equipment' is distinct from first_row->>'equipment'
    or entry->>'date' is distinct from first_row->>'date'
    or entry->>'site_name' is distinct from first_row->>'site_name'
    or entry->>'operator_id' is distinct from first_row->>'operator_id'
    or entry->>'supervisor_id' is distinct from first_row->>'supervisor_id'
    or entry->>'work_type' is distinct from first_row->>'work_type'
    then raise exception 'Activities must belong to the same dozer, day, project and staff';end if;
   if entry->>'equipment' is null or entry->>'site_name' is null or entry->>'date' is null
    or entry->>'operator_id' is null or entry->>'supervisor_id' is null then raise exception 'Complete the report header';end if;
   if entry->>'hours_worked' is null or entry->>'hours_worked' in('NaN','Infinity','-Infinity')
    or (entry->>'hours_worked')::numeric<0 or (entry->>'hours_worked')::numeric>24
    or (jsonb_array_length(p_rows)>1 and (entry->>'hours_worked')::numeric=0)
    then raise exception 'Enter valid hours for each activity';end if;
   if entry->>'quantity' is null or entry->>'quantity' in('NaN','Infinity','-Infinity')
    or (entry->>'quantity')::numeric<0 then raise exception 'Enter valid output';end if;
   if coalesce((entry->>'diesel_manual_override')::boolean,false) then raise exception 'Use automatic diesel for activity reports';end if;
   if seq>0 and (coalesce((entry->>'diesel_supplied')::numeric,0)<>0 or coalesce((entry->>'manager_diesel_supplied')::numeric,0)<>0
     or jsonb_array_length(coalesce(entry->'attachments','[]'))>0)
    then raise exception 'Supply and attachments belong on the report once';end if;
   if seq<jsonb_array_length(p_rows)-1 and (entry->>'measured_closing_diesel' is not null
     or coalesce((entry->>'downtime_hours')::numeric,0)<>0 or coalesce((entry->>'downtime_minutes')::numeric,0)<>0)
    then raise exception 'Record the tank reading and downtime once at the end';end if;
   total:=total+(entry->>'hours_worked')::numeric;
   seq:=seq+1;
  end loop;
  if total>24 then raise exception 'Daily report exceeds 24 hours';end if;
 end if;
 -- Delete removed activities first; FK guards retain records already claimed.
 for expected in select value from jsonb_array_elements(p_previous) loop
  if p_delete or not exists(select 1 from jsonb_array_elements(p_rows) x where x->>'id'=expected->>'id') then
   delete from public.operations where id=expected->>'id';
   get diagnostics changed=row_count;
   if changed<>1 then raise exception 'Activity removal denied';end if;
  end if;
 end loop;
 for entry in select value from jsonb_array_elements(p_rows) loop
  select x into expected from jsonb_array_elements(p_previous) x where x->>'id'=entry->>'id';
  -- Triggers can advance versions during this same transaction; the initial
  -- locked snapshot above is the authoritative concurrency check.
  select * into old_row from public.operations where id=entry->>'id';
  if expected is null and found then raise exception 'Activity ID already exists';end if;
  perform public.save_record_checked('operations',entry,null,null,'[]',expected is null,
    case when expected is null then null else old_row.updated_at end);
 end loop;
end $$;
revoke all on function public.multi_activity_reports_version(),public.save_activity_report(uuid,jsonb,jsonb,boolean) from public,anon;
grant execute on function public.multi_activity_reports_version(),public.save_activity_report(uuid,jsonb,jsonb,boolean) to authenticated;

-- The existing diesel chain already allocates confirmed daily supply once.
-- Preserve its implementation; make no-time activity ordering deterministic.
do $$
declare definition text;
begin
 select pg_get_functiondef('public.rebuild_diesel_machine(text)'::regprocedure) into definition;
 if position('activity_sequence' in definition)=0 then
  if position('coalesce(time_closed,''23:59''),created_at,id loop' in definition)=0
   then raise exception 'Diesel safeguards differ: review before applying this migration';end if;
  definition:=replace(definition,'coalesce(time_closed,''23:59''),created_at,id loop',
   'coalesce(time_closed,''23:59''),coalesce(activity_sequence,0),created_at,id loop');
  execute definition;
 end if;
end $$;
-- Notify once for a grouped report, retaining legacy single-row alerts.
drop trigger if exists trg_notify_operation_submission on public.operations;
create trigger trg_notify_operation_submission after insert on public.operations
 for each row when(new.report_group_id is null or new.activity_sequence=0)
 execute function public.notify_report_submission();
notify pgrst,'reload schema';
commit;
