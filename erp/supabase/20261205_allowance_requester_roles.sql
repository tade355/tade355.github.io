-- Corrected request authority. Run after the allowance-cycle setup.
-- Operators view their own records; supervisors/HR/Olumide initiate claims.
begin;
-- Adding a non-financial link column must not invalidate existing approvals.
-- Preserve only signatures whose content was already valid; never repair a
-- genuinely changed request or grant a new authorization.
do $$ declare definition text; valid_ids jsonb; begin
 select coalesce(jsonb_agg(s.request_id),'[]') into valid_ids from public.fund_request_signatures s
 where s.signed_hash=public.fund_request_content_hash(s.request_id);
 select pg_get_functiondef('public.fund_request_content_hash(text)'::regprocedure) into definition;
 if definition not like '%operator_allowance_claim_id%' then
  definition:=replace(definition,'''payment_reference'']','''payment_reference'',''operator_allowance_claim_id'']');
  if definition not like '%operator_allowance_claim_id%' then raise exception 'Approval content hash changed; review its definition before installing';end if;
  execute definition;
  update public.fund_request_signatures s set signed_hash=public.fund_request_content_hash(s.request_id)
  where s.request_id in (select jsonb_array_elements_text(valid_ids));
 end if;
end $$;
alter table public.operator_allowance_claims add column if not exists requested_by text references public.employees(id);
create or replace function public.can_request_operator_allowance(p_employee text) returns boolean
language sql stable security definer set search_path=pg_catalog,public,pg_temp as $$
 select auth.uid() is not null and
 (select count(*) from employees where auth_user_id=auth.uid() and status='Active' and canonical_employee_id is null)=1
 and exists(select 1 from employees actor join employees target on target.id=p_employee
 where actor.auth_user_id=auth.uid() and actor.status='Active' and actor.canonical_employee_id is null
 and target.status='Active' and target.canonical_employee_id is null
 and (coalesce(target.role,'')~* 'operator' or nullif(target.assigned_dozer,'') is not null)
 and (actor.id in ('EMP-26','EMP-27') or (actor.access_tier='Supervisor'
   and (actor.can_manage_all_projects or (nullif(actor.assigned_project,'') is not null and actor.assigned_project=target.assigned_project)))));
$$;
revoke all on function public.can_request_operator_allowance(text) from public,anon,authenticated;
create or replace function public.erp_allowance_request_operators() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
begin
 if not exists(select 1 from employees where auth_user_id=auth.uid() and status='Active' and canonical_employee_id is null and (id in ('EMP-26','EMP-27') or access_tier='Supervisor')) then raise exception 'Only supervisors, HR and Olumide can request operator allowance';end if;
 return coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name,'project',assigned_project) order by name) from employees where can_request_operator_allowance(id)),'[]');
end $$;
create or replace function public.erp_operator_allowance_request_preview(p_employee text,p_end date default null) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare cutoff date:=coalesce(p_end,(now() at time zone 'Africa/Lagos')::date-1);
begin
 if not can_request_operator_allowance(p_employee) then raise exception 'Only supervisors for this project, HR and Olumide can request this operator allowance';end if;
 if cutoff>=(now() at time zone 'Africa/Lagos')::date then raise exception 'Select a completed day, no later than yesterday';end if;
 return operator_allowance_claim_state(p_employee,cutoff)||jsonb_build_object('canRequest',true);
end $$;
revoke all on function public.erp_allowance_request_operators(),public.erp_operator_allowance_request_preview(text,date) from public,anon;
grant execute on function public.erp_allowance_request_operators(),public.erp_operator_allowance_request_preview(text,date) to authenticated;
-- Revoke and replace the old self-submission entry point, including old clients.
create or replace function public.submit_my_allowance_claim(p_end date,p_version text,p_token uuid,p_account_name text,p_account_number text,p_bank_name text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
begin raise exception 'Operators may view allowances only. Ask your supervisor, HR or Olumide to submit the request';end $$;
revoke all on function public.submit_my_allowance_claim(date,text,uuid,text,text,text) from public,anon,authenticated;
create or replace function public.submit_operator_allowance_claim(p_employee text,p_end date,p_version text,p_token uuid,p_account_name text,p_account_number text,p_bank_name text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare state jsonb; e employees; c operator_allowance_claims; rid text; amount numeric; actor text;
begin
 state:=erp_operator_allowance_request_preview(p_employee,p_end);
 select id into strict actor from employees where auth_user_id=auth.uid() and status='Active' and canonical_employee_id is null;
 select * into strict e from employees where id=state->>'employeeId';
 perform pg_advisory_xact_lock(hashtextextended('operator-allowance:'||e.id,0));
 if p_token is null then raise exception 'Submission token required';end if;
 select * into c from operator_allowance_claims where id=p_token;
 if found then
  if c.employee_id<>e.id or c.period_end<>p_end then raise exception 'Submission token already used';end if;
  return jsonb_build_object('requestId',c.request_id,'amount',c.amount,'alreadySubmitted',true);
 end if;
 state:=operator_allowance_claim_state(e.id,p_end);
 if state->>'version' is distinct from p_version then raise exception 'Your allowance records changed. Refresh and review before submitting';end if;
 if (state->>'recordsReview')::boolean or (state->>'rateMissing')::boolean or (state->>'cutoffInsidePayroll')::boolean or (state->>'legacyRequestReview')::boolean or (state->>'balanceReview')::boolean then raise exception 'Accounts must review your allowance records before a new claim';end if;
 if p_end is null or p_end>=(now() at time zone 'Africa/Lagos')::date or p_end<(state->>'cycleStart')::date then raise exception 'This period has already been requested; choose a later completed day';end if;
 amount:=(state->>'claimable')::numeric;
 if amount<=0 then raise exception 'No unrequested allowance is outstanding';end if;
 if length(btrim(coalesce(p_account_name,'')))<3 or coalesce(p_account_number,'')!~'^[0-9]{10}$' or length(btrim(coalesce(p_bank_name,'')))<2 then raise exception 'Provide your account name, 10-digit account number and bank';end if;
 loop rid:=next_record_id('FR');exit when not exists(select 1 from fund_requests where id=rid);end loop;
 insert into fund_requests(id,date,project,submitted_by,concerned_staff,description,cost_head,status,operator_allowance_claim_id)
 values(rid,(now() at time zone 'Africa/Lagos')::date,nullif(e.assigned_project,''),actor,array[e.id],
 'Operator allowance claim: '||e.name||' | '||(state->>'cycleStart')||' to '||p_end||'. Earlier claims unpaid B/F: '||(state->>'broughtForward')||'; total outstanding: '||(state->>'outstanding')||'. B/F is excluded from this request. Work estimates require approval.','Salary and Allowance','Pending',p_token);
 insert into fund_request_items(fund_request_id,description,amount,quantity,unit,rate,account_name,account_number,bank_name,sort_order)
 values(rid,'Outstanding unrequested operator allowance through '||p_end,amount,1,'Claim',amount,btrim(p_account_name),p_account_number,btrim(p_bank_name),0);
 insert into operator_allowance_claims(id,employee_id,request_id,period_start,period_end,amount,snapshot,requested_by)
 values(p_token,e.id,rid,(state->>'cycleStart')::date,p_end,amount,state,actor);
 return jsonb_build_object('requestId',rid,'amount',amount,'alreadySubmitted',false);
end $$;
revoke all on function public.submit_operator_allowance_claim(text,date,text,uuid,text,text,text) from public,anon;
grant execute on function public.submit_operator_allowance_claim(text,date,text,uuid,text,text,text) to authenticated;


-- The general request form/older clients must not provide an alternate
-- self-claim route. Approval/payment-only updates remain available to Accounts/CEO.
create or replace function public.guard_operator_allowance_requester() returns trigger
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare actor employees; relevant boolean;
begin
 if auth.uid() is null then return new;end if;
 if tg_op='UPDATE' and new.cost_head is not distinct from old.cost_head and new.description is not distinct from old.description
 and new.concerned_staff is not distinct from old.concerned_staff and new.submitted_by is not distinct from old.submitted_by and new.project is not distinct from old.project then return new;end if;
 if new.cost_head is distinct from 'Salary and Allowance' then return new;end if;
 select * into actor from employees where auth_user_id=auth.uid() and status='Active' and canonical_employee_id is null;
 relevant:=new.operator_allowance_claim_id is not null or coalesce(actor.role,'')~* 'operator' or nullif(actor.assigned_dozer,'') is not null
 or coalesce(new.description,'')~* 'operator.*allowance|allowance.*operator'
 or exists(select 1 from employees e where e.id=any(new.concerned_staff) and (coalesce(e.role,'')~* 'operator' or nullif(e.assigned_dozer,'') is not null));
 if not relevant then return new;end if;
 if actor.id in ('EMP-26','EMP-27') then return new;end if;
 if actor.access_tier is distinct from 'Supervisor' then raise exception 'Operators can view allowances only. Requests must be submitted by a supervisor, HR or Olumide';end if;
 if exists(select 1 from employees e where e.id=any(new.concerned_staff)
 and (coalesce(e.role,'')~* 'operator' or nullif(e.assigned_dozer,'') is not null) and not can_request_operator_allowance(e.id)) then raise exception 'Request only for operators in your permitted projects';end if;
 if actor.can_manage_all_projects or new.project=actor.assigned_project and nullif(actor.assigned_project,'') is not null then return new;end if;
 if exists(select 1 from employees e where e.id=any(new.concerned_staff) and can_request_operator_allowance(e.id)) then return new;end if;
 raise exception 'Select an operator or project within your supervisor assignment';
end $$;
drop trigger if exists guard_operator_allowance_requester on public.fund_requests;
create trigger guard_operator_allowance_requester before insert or update on public.fund_requests for each row execute function public.guard_operator_allowance_requester();
revoke all on function public.guard_operator_allowance_requester() from public,anon,authenticated;

-- A request's initiator is separate from the operator being paid.
create or replace function public.verify_allowance_claim_link() returns trigger
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
begin
 if new.operator_allowance_claim_id is not null and not exists(select 1 from operator_allowance_claims c
 where c.id=new.operator_allowance_claim_id and c.request_id=new.id and c.employee_id=any(new.concerned_staff)
 and coalesce(c.requested_by,c.employee_id)=new.submitted_by) then raise exception 'Invalid allowance claim link';end if;
 return new;
end $$;
insert into public.erp_schema_migrations(version) values('20261205_allowance_requester_roles') on conflict do nothing;
notify pgrst,'reload schema';
commit;
