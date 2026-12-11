-- Run after 20261205_operator_allowance_claims.sql and
-- 20261205_allowance_requester_roles.sql. No work, payment or claim rows change.
begin;

-- Fail closed if the original atomic claim safeguards are not installed.
do $check$
declare definition text;
begin
 select pg_get_functiondef('public.submit_operator_allowance_claim(text,date,text,uuid,text,text,text)'::regprocedure) into definition;
 if position('pg_advisory_xact_lock' in definition)=0
 or position('operator_allowance_claim_state' in definition)=0
 or position('legacyRequestReview' in definition)=0
 or position('p_version' in definition)=0
 or position('alreadySubmitted' in definition)=0 then
  raise exception 'Existing allowance-cycle safeguards are missing. Install the allowance claims and requester roles setup first.';
 end if;
end $check$;

create or replace function public.can_request_operator_allowance(p_employee text) returns boolean
language sql stable security definer set search_path=pg_catalog,public,pg_temp as $function$
 select auth.uid() is not null and
 (select count(*) from employees where auth_user_id=auth.uid() and status='Active' and canonical_employee_id is null)=1
 and exists(select 1 from employees actor join employees target on target.id=p_employee
 where actor.auth_user_id=auth.uid() and actor.status='Active' and actor.canonical_employee_id is null
 and target.status='Active' and target.canonical_employee_id is null
 and (coalesce(target.role,'')~* 'operator' or nullif(target.assigned_dozer,'') is not null)
 and (actor.id in ('EMP-26','EMP-27')
   or (actor.id='EMP-35' and actor.access_tier in ('Admin','Accounts'))
   or (actor.access_tier='Supervisor' and (actor.can_manage_all_projects
     or (nullif(actor.assigned_project,'') is not null and actor.assigned_project=target.assigned_project)))));
$function$;
revoke all on function public.can_request_operator_allowance(text) from public,anon,authenticated;

create or replace function public.erp_allowance_request_operators() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $function$
begin
 if not exists(select 1 from employees where auth_user_id=auth.uid() and status='Active' and canonical_employee_id is null
 and (id in ('EMP-26','EMP-27') or access_tier='Supervisor' or (id='EMP-35' and access_tier in ('Admin','Accounts')))) then
  raise exception 'Only designated allowance requesters can submit operator allowance claims';
 end if;
 return coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name,'project',assigned_project) order by name)
 from employees where can_request_operator_allowance(id)),'[]');
end $function$;
revoke all on function public.erp_allowance_request_operators() from public,anon;
grant execute on function public.erp_allowance_request_operators() to authenticated;

-- Keep all existing generic-request guards. Gladness must use the reserved
-- allowance-cycle flow, never a manually typed parallel allowance request.
do $patch$
declare definition text; needle text:='if actor.id in (''EMP-26'',''EMP-27'') then return new;end if;';
begin
 select pg_get_functiondef('public.guard_operator_allowance_requester()'::regprocedure) into definition;
 if position('GLADNESS_ALLOWANCE_CYCLE_ONLY' in definition)=0 then
  if position(needle in definition)=0 then raise exception 'Allowance requester guard differs from the expected setup. No changes applied.';end if;
  definition:=replace(definition,needle,$branch$
 -- GLADNESS_ALLOWANCE_CYCLE_ONLY
 if actor.id='EMP-35' and actor.access_tier in ('Admin','Accounts') then
  if new.operator_allowance_claim_id is null then
   raise exception 'Use Operator Allowances > Request outstanding allowance to reserve the period and prevent duplicates';
  end if;
  return new;
 end if;
 if actor.id in ('EMP-26','EMP-27') then return new;end if;
 $branch$);
  execute definition;
 end if;
end $patch$;

insert into public.erp_schema_migrations(version) values('20261211_gladness_allowance_requester') on conflict do nothing;
notify pgrst,'reload schema';
commit;

-- Expected result: the migration version below; no balances are reset.
select version from public.erp_schema_migrations where version='20261211_gladness_allowance_requester';
