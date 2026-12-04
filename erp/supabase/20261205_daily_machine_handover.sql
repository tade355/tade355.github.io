-- Run the entire file once in Supabase SQL Editor.
-- Enables immutable finalised operational reports. Live preview and exports
-- work without this migration. No expense, payment or machine data is changed.
begin;
create table if not exists public.daily_machine_handover_reports (
 id uuid primary key default gen_random_uuid(),
 report_date date not null,
 project_scope text not null check(length(btrim(project_scope))>0),
 revision integer not null check(revision>0),
 snapshot jsonb not null check(jsonb_typeof(snapshot)='object'),
 created_by uuid not null default auth.uid(),
 created_at timestamptz not null default now(),
 unique(report_date,project_scope,revision)
);
alter table public.daily_machine_handover_reports enable row level security;

create or replace function public.can_read_machine_handover(scope text)
returns boolean language sql stable security definer set search_path=public,pg_temp as $$
 select auth.uid() is not null and exists(
  select 1 from public.employees e where e.auth_user_id=auth.uid() and e.status='Active'
  and (e.access_tier in ('Admin','Accounts') or e.can_manage_all_projects
    or (scope<>'*' and e.assigned_project=scope and
      (e.access_tier='Supervisor' or e.role ~* '(maintenance|mechanical|manager|supervisor)')))
 );
$$;
revoke all on function public.can_read_machine_handover(text) from public;
grant execute on function public.can_read_machine_handover(text) to authenticated;

create or replace function public.prepare_machine_handover_revision()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if tg_op<>'INSERT' then raise exception 'Finalised reports are immutable. Create a new revision.'; end if;
 if auth.uid() is null or not public.can_read_machine_handover(new.project_scope)
  or not exists(select 1 from public.employees e where e.auth_user_id=auth.uid()
    and e.status='Active' and (e.access_tier in ('Admin','Supervisor')
      or e.role ~* '(secretary|maintenance|mechanical|manager|supervisor)'))
 then raise exception 'Not authorised to finalise this project report.'; end if;
 if new.report_date>(now() at time zone 'Africa/Lagos')::date then raise exception 'Cannot finalise a future report.'; end if;
 if new.snapshot->>'date' is distinct from new.report_date::text
  or new.snapshot->>'project' is distinct from (case when new.project_scope='*' then 'All projects' else new.project_scope end)
  or jsonb_typeof(new.snapshot->'rows') is distinct from 'array'
  or jsonb_array_length(new.snapshot->'rows')=0
  or jsonb_typeof(new.snapshot->'groups') is distinct from 'array'
  or coalesce(new.snapshot->>'warning','')<>''
 then raise exception 'Report date, scope or machine rows do not match.'; end if;
 if exists(select 1 from jsonb_array_elements(new.snapshot->'rows') r
   where (new.project_scope<>'*' and r->>'project' is distinct from new.project_scope)
     or not public.can_read_machine_handover(r->>'project'))
 then raise exception 'Snapshot contains a project outside your access.'; end if;
 if exists(select 1 from jsonb_array_elements(new.snapshot->'groups') g
   where (new.project_scope<>'*' and g->>'project' is distinct from new.project_scope)
     or not public.can_read_machine_handover(g->>'project'))
 then raise exception 'Report groups contain a project outside your access.'; end if;
 perform pg_advisory_xact_lock(hashtextextended('machine-handover:'||new.report_date||':'||new.project_scope,0));
 select coalesce(max(revision),0)+1 into new.revision from public.daily_machine_handover_reports
  where report_date=new.report_date and project_scope=new.project_scope;
 new.created_by:=auth.uid();new.created_at:=now();
 new.snapshot:=new.snapshot || jsonb_build_object('finalised',true,'revision',new.revision,'finalisedAt',new.created_at);
 return new;
end;
$$;
revoke all on function public.prepare_machine_handover_revision() from public;
drop trigger if exists machine_handover_revision on public.daily_machine_handover_reports;
create trigger machine_handover_revision before insert or update or delete on public.daily_machine_handover_reports
 for each row execute function public.prepare_machine_handover_revision();
drop policy if exists machine_handover_read on public.daily_machine_handover_reports;
create policy machine_handover_read on public.daily_machine_handover_reports for select to authenticated
 using(public.can_read_machine_handover(project_scope));
drop policy if exists machine_handover_insert on public.daily_machine_handover_reports;
create policy machine_handover_insert on public.daily_machine_handover_reports for insert to authenticated
 with check(created_by=auth.uid() and public.can_read_machine_handover(project_scope));
revoke all on public.daily_machine_handover_reports from anon,authenticated;
grant select,insert on public.daily_machine_handover_reports to authenticated;
notify pgrst,'reload schema';
commit;
