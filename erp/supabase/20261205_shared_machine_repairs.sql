-- Run in Supabase SQL Editor. Extends existing dozer_issues; no second fault
-- register, no payments, no historical faults auto-resolved.
begin;
-- Include the handover revision setup so this is a single setup step.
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
  and ((e.access_tier in ('Admin','Accounts') or e.id='EMP-8') or e.can_manage_all_projects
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
    and e.status='Active' and ((e.access_tier in ('Admin','Supervisor') or e.id='EMP-8')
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

alter table public.maintenance_logs add column if not exists completed_date date;
create or replace function public.can_manage_machine_issue(p_project text)
returns boolean language sql stable security definer set search_path=public,pg_temp as $$
 select auth.uid() is not null and exists(select 1 from public.employees e
 where e.auth_user_id=auth.uid() and e.status='Active' and
 (e.id='EMP-8' or e.access_tier='Admin' or ((e.access_tier='Supervisor')
 and (e.can_manage_all_projects or e.assigned_project=p_project))));
$$;
create or replace function public.can_read_machine_issue(p_issue uuid)
returns boolean language sql stable security definer set search_path=public,pg_temp as $$
 select auth.uid() is not null and exists(select 1 from public.dozer_issues i where i.id=p_issue and
 (public.can_manage_machine_issue(i.project) or public.current_employee_tier()='Accounts' or public.erp_my_operator_assignment(i.project,i.equipment)
 or i.reported_by=public.current_employee_id()));
$$;
revoke all on function public.can_manage_machine_issue(text),public.can_read_machine_issue(uuid) from public;
grant execute on function public.can_manage_machine_issue(text),public.can_read_machine_issue(uuid) to authenticated;

-- Only the explicitly assigned maintenance manager needs this Staff exception.
-- Financial rows remain restricted by the field-finance boundary.
create or replace function public.erp_machine_operational_data(p_collection text)
returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare e public.employees%rowtype;answer jsonb;
begin
 select * into e from public.employees where id=public.current_employee_id() and status='Active';
 if not found then return '[]'::jsonb;end if;
 if p_collection not in ('operations','maintenanceLogs') then raise exception 'Unsupported machine reference collection';end if;
 if e.access_tier in ('Admin','Accounts','Supervisor') then return null;end if;
 if e.id<>'EMP-8' then return '[]'::jsonb;end if;
 if p_collection='operations' then
  select coalesce(jsonb_agg((select jsonb_object_agg(k,v) from jsonb_each(to_jsonb(o)) x(k,v)
   where k=any(array['id','date','site_name','equipment','operator_id','supervisor_id','operation_type','hours_worked','quantity','notes','attachments','created_at','updated_at']))),'[]'::jsonb)
  into answer from public.operations o;
 else
  select coalesce(jsonb_agg((select jsonb_object_agg(k,v) from jsonb_each(to_jsonb(m)) x(k,v)
   where k=any(array['id','date','equipment','project','type','description','work_done','status','completed_date','performed_by','vendor_name','contractor_name','created_at','updated_at']))),'[]'::jsonb)
  into answer from public.maintenance_logs m;
 end if;
 return answer;
end;
$$;
revoke all on function public.erp_machine_operational_data(text) from public;
grant execute on function public.erp_machine_operational_data(text) to authenticated;

do $policies$
declare t text;
begin
 foreach t in array array['machine_status_reports','machine_status_report_lines'] loop
  if to_regclass('public.'||t) is not null then
   execute format('drop policy if exists operator_private_rows on public.%I',t);
   execute format('create policy operator_private_rows on public.%I as restrictive for all to authenticated using (public.current_employee_tier()<>''Staff'' or public.current_employee_id()=''EMP-8'') with check(public.current_employee_tier()<>''Staff'' or public.current_employee_id()=''EMP-8'')',t);
  end if;
 end loop;
 if to_regclass('public.machine_status_reports') is not null then
  execute 'drop policy if exists maintenance_manager_status_read on public.machine_status_reports';
  execute 'create policy maintenance_manager_status_read on public.machine_status_reports for select to authenticated using(public.current_employee_id()=''EMP-8'')';
  execute 'drop policy if exists maintenance_manager_status_insert on public.machine_status_reports';
  execute 'create policy maintenance_manager_status_insert on public.machine_status_reports for insert to authenticated with check(public.current_employee_id()=''EMP-8'' and submitted_by=''EMP-8'')';
  execute 'drop policy if exists maintenance_manager_status_update on public.machine_status_reports';
  execute 'create policy maintenance_manager_status_update on public.machine_status_reports for update to authenticated using(public.current_employee_id()=''EMP-8'') with check(public.current_employee_id()=''EMP-8'' and submitted_by=''EMP-8'')';
 end if;
 if to_regclass('public.machine_status_report_lines') is not null then
  execute 'drop policy if exists maintenance_manager_status_lines on public.machine_status_report_lines';
  execute 'create policy maintenance_manager_status_lines on public.machine_status_report_lines for all to authenticated using(public.current_employee_id()=''EMP-8'') with check(public.current_employee_id()=''EMP-8'' and exists(select 1 from public.machine_status_reports r where r.id=report_id and r.submitted_by=''EMP-8''))';
 end if;
end;
$policies$;

-- Operators remain restricted to their actual assigned machine. Maintenance
-- managers use Supervisor access with explicitly assigned project(s).
drop policy if exists operator_issue_assignment on public.dozer_issues;
create policy operator_issue_assignment on public.dozer_issues as restrictive for all to authenticated
 using(public.can_manage_machine_issue(project) or public.current_employee_tier()='Accounts' or public.erp_my_operator_assignment(project,equipment))
 with check(public.can_manage_machine_issue(project) or (public.erp_my_operator_assignment(project,equipment)
 and reported_by=public.current_employee_id() and status='Open'));
drop policy if exists dozer_issue_manage on public.dozer_issues;
create policy dozer_issue_manage on public.dozer_issues for update to authenticated
 using(public.can_manage_machine_issue(project)) with check(public.can_manage_machine_issue(project));
drop policy if exists machine_issue_manager_read on public.dozer_issues;
create policy machine_issue_manager_read on public.dozer_issues for select to authenticated using(public.can_manage_machine_issue(project));
drop policy if exists machine_issue_manager_submit on public.dozer_issues;
create policy machine_issue_manager_submit on public.dozer_issues for insert to authenticated
 with check(public.can_manage_machine_issue(project) and reported_by=public.current_employee_id() and status='Open');

create table if not exists public.dozer_issue_updates(
 id uuid primary key default gen_random_uuid(),
 issue_id uuid not null references public.dozer_issues(id) on delete restrict,
 status text not null,response text,actor_id text references public.employees(id),
 created_at timestamptz not null default now()
);
create table if not exists public.dozer_issue_jobs(
 issue_id uuid primary key references public.dozer_issues(id) on delete restrict,
 maintenance_log_id text not null references public.maintenance_logs(id) on delete restrict,
 linked_by text not null references public.employees(id),created_at timestamptz not null default now()
);
alter table public.dozer_issue_updates enable row level security;
alter table public.dozer_issue_jobs enable row level security;
drop policy if exists issue_updates_read on public.dozer_issue_updates;
create policy issue_updates_read on public.dozer_issue_updates for select to authenticated using(public.can_read_machine_issue(issue_id));
drop policy if exists issue_jobs_read on public.dozer_issue_jobs;
create policy issue_jobs_read on public.dozer_issue_jobs for select to authenticated using(public.can_read_machine_issue(issue_id));
revoke all on public.dozer_issue_updates,public.dozer_issue_jobs from anon,authenticated;
grant select on public.dozer_issue_updates,public.dozer_issue_jobs to authenticated;

create or replace function public.record_machine_issue_update()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if tg_op='INSERT' or new.status is distinct from old.status or new.response is distinct from old.response then
  insert into public.dozer_issue_updates(issue_id,status,response,actor_id)
  values(new.id,new.status,new.response,coalesce(public.current_employee_id(),new.reported_by));
 end if;
 return new;
end;
$$;
drop trigger if exists machine_issue_history on public.dozer_issues;
create trigger machine_issue_history after insert or update of status,response on public.dozer_issues
 for each row execute function public.record_machine_issue_update();

create or replace function public.erp_update_machine_issue(p_issue_id uuid,p_status text,p_response text,p_expected_updated_at timestamptz)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare issue public.dozer_issues%rowtype;
begin
 select * into issue from public.dozer_issues where id=p_issue_id for update;
 if not found or not public.can_manage_machine_issue(issue.project) then raise exception 'Not authorised to manage this repair case'; end if;
 if p_expected_updated_at is null or issue.updated_at is distinct from p_expected_updated_at then raise exception 'This case changed. Refresh before responding.'; end if;
 if p_status not in ('Open','Acknowledged','In Progress','Resolved') then raise exception 'Choose a valid case status'; end if;
 if p_status='Resolved' and length(btrim(coalesce(p_response,'')))<10 then raise exception 'Describe the repair and verification before resolving this case'; end if;
 update public.dozer_issues set status=p_status,response=nullif(btrim(p_response),'') where id=p_issue_id;
 if p_status='Resolved' then
  update public.maintenance_logs m set status='Completed',completed_date=(now() at time zone 'Africa/Lagos')::date,
    work_done=concat_ws(E'\n',nullif(m.work_done,''),'Repair case resolved and verified: '||btrim(p_response))
   from public.dozer_issue_jobs l where l.issue_id=p_issue_id and m.id=l.maintenance_log_id
    and m.type in ('Repair','Breakdown') and m.status<>'Completed'
    and not exists(select 1 from public.dozer_issue_jobs other_link join public.dozer_issues other_issue on other_issue.id=other_link.issue_id
      where other_link.maintenance_log_id=m.id and other_issue.status<>'Resolved');
 end if;
 return jsonb_build_object('id',p_issue_id,'status',p_status);
end;
$$;

create or replace function public.erp_link_machine_repair(p_issue_id uuid,p_job_id text default null)
returns text language plpgsql security definer set search_path=public,pg_temp as $$
declare issue public.dozer_issues%rowtype;job text;existing text;
begin
 select * into issue from public.dozer_issues where id=p_issue_id for update;
 if not found or not public.can_manage_machine_issue(issue.project) then raise exception 'Not authorised to link this case'; end if;
 if issue.status='Resolved' then raise exception 'This case is resolved. Reopen it explicitly before starting more repair work.'; end if;
 select maintenance_log_id into existing from public.dozer_issue_jobs where issue_id=p_issue_id;
 if existing is not null then
  if p_job_id is not null and p_job_id<>existing then raise exception 'This case already has a linked repair job';end if;
  return existing;
 end if;
 job:=nullif(btrim(p_job_id),'');
 if job is not null then
  if not exists(select 1 from public.maintenance_logs m where m.id=job and m.equipment=issue.equipment
    and m.project=issue.project and m.status<>'Completed') then raise exception 'Choose an open job for this dozer and project';end if;
 else
  loop job:=public.next_record_id('MNT');exit when not exists(select 1 from public.maintenance_logs where id=job);end loop;
  insert into public.maintenance_logs(id,date,equipment,project,type,description,cost,status)
   values(job,(now() at time zone 'Africa/Lagos')::date,issue.equipment,issue.project,'Repair',
    'Repair case '||issue.id||': '||issue.description,0,'In Progress');
 end if;
 insert into public.dozer_issue_jobs(issue_id,maintenance_log_id,linked_by) values(p_issue_id,job,public.current_employee_id());
 return job;
end;
$$;

-- Non-financial personal projection: operators see reports and replies only
-- for the dozer AND project confirmed by their server-side assignment.
create or replace function public.erp_my_machine_issues()
returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare e public.employees%rowtype;answer jsonb;
begin
 select * into e from public.employees where id=public.current_employee_id();
 if not found or not public.erp_my_operator_assignment(e.assigned_project,e.assigned_dozer) then raise exception 'Confirm your operator assignment first';end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'createdAt',i.created_at,'priority',i.priority,
  'severity',i.severity,'safetyRisk',i.safety_risk,'status',i.status,'description',i.description,'response',i.response,
  'reportedBy',i.reported_by,'reporterName',r.name,'reporterRole',r.role,
  'updates',(select coalesce(jsonb_agg(jsonb_build_object('status',u.status,'response',u.response,'createdAt',u.created_at,'actor',a.name)
   order by u.created_at),'[]'::jsonb) from public.dozer_issue_updates u left join public.employees a on a.id=u.actor_id where u.issue_id=i.id)
 ) order by i.created_at desc),'[]'::jsonb) into answer
 from public.dozer_issues i left join public.employees r on r.id=i.reported_by
 where i.project=e.assigned_project and i.equipment=e.assigned_dozer;
 return answer;
end;
$$;
revoke all on function public.record_machine_issue_update(),public.erp_update_machine_issue(uuid,text,text,timestamptz),public.erp_link_machine_repair(uuid,text),public.erp_my_machine_issues() from public;
grant execute on function public.erp_update_machine_issue(uuid,text,text,timestamptz),public.erp_link_machine_repair(uuid,text),public.erp_my_machine_issues() to authenticated;
notify pgrst,'reload schema';
commit;
