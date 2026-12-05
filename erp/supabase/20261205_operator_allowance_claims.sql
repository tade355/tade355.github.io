-- Manual setup. No historical earnings/payments are changed.
begin;
do $$ begin
 if to_regprocedure('public.record_signed_fund_request_payment(text,numeric,date,text,uuid)') is null then
  raise exception 'Install the existing A/B signatures and Accounts payment setup before allowance claims';
 end if;
end $$;
alter table public.dozer_payroll_lines add column if not exists entry_kind text not null default 'Earnings';
alter table public.dozer_payroll_lines add column if not exists source_reference text;
alter table public.dozer_payroll_lines add column if not exists source_note text;
alter table public.fund_requests add column if not exists operator_allowance_claim_id uuid;
create table if not exists public.operator_allowance_claims (
 id uuid primary key, employee_id text not null references public.employees(id),
 request_id text not null unique references public.fund_requests(id),
 period_start date not null, period_end date not null check(period_end>=period_start),
 amount numeric(16,2) not null check(amount>0), snapshot jsonb not null,
 created_at timestamptz not null default now(), unique(employee_id,period_end)
);
create table if not exists public.operator_allowance_claim_releases (
 claim_id uuid primary key references public.operator_allowance_claims(id),
 reason text not null check(length(btrim(reason))>=10),
 released_by uuid not null, created_at timestamptz not null default now()
);
-- A marker cannot be forged by the normal request form/API. The reverse link
-- is checked at commit because parent and claim are inserted atomically.
alter table public.fund_requests drop constraint if exists fund_requests_allowance_claim_fk;
alter table public.fund_requests add constraint fund_requests_allowance_claim_fk foreign key(operator_allowance_claim_id)
 references public.operator_allowance_claims(id) deferrable initially deferred;
create unique index if not exists fund_requests_allowance_claim_once on public.fund_requests(operator_allowance_claim_id) where operator_allowance_claim_id is not null;
create or replace function public.verify_allowance_claim_link() returns trigger
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
begin
 if new.operator_allowance_claim_id is not null and not exists(select 1 from operator_allowance_claims c where c.id=new.operator_allowance_claim_id and c.request_id=new.id and c.employee_id=new.submitted_by) then raise exception 'Invalid allowance claim link';end if;
 return new;
end $$;
drop trigger if exists verify_allowance_claim_link on public.fund_requests;
create constraint trigger verify_allowance_claim_link after insert or update on public.fund_requests deferrable initially deferred for each row execute function public.verify_allowance_claim_link();
revoke all on function public.verify_allowance_claim_link() from public,anon,authenticated;
alter table public.operator_allowance_claims enable row level security;
alter table public.operator_allowance_claim_releases enable row level security;
revoke all on public.operator_allowance_claims,public.operator_allowance_claim_releases from anon,authenticated;

-- Private allowance-only ledger. Evidenced opening checkpoints replace all
-- earlier earnings/payments. Salary and owner rental income never enter here.
create or replace function public.operator_allowance_ledger(p_employee text,p_through date)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare e employees; ids text[]; opening_date date; opening_id uuid; covered date;
 rows jsonb; bad_rates boolean; overlapping boolean; records_review boolean;
begin
 select * into strict e from employees where id=p_employee;
 select array_agg(id) into ids from employees where id=e.id or canonical_employee_id=e.id;
 select r.period_end,l.id into opening_date,opening_id from dozer_payroll_runs r
 join dozer_payroll_lines l on l.dozer_payroll_run_id=r.id
 where l.employee_id=any(ids) and r.status in ('Approved','PartiallyPaid','Paid')
 and l.entry_kind='Opening balance' and r.period_end<=p_through
 order by r.period_end desc,r.id desc,l.id limit 1;
 select max(r.period_end) into covered from dozer_payroll_runs r
 join dozer_payroll_lines l on l.dozer_payroll_run_id=r.id
 where l.employee_id=any(ids) and r.status in ('Approved','PartiallyPaid','Paid') and r.period_end<=p_through;
 select exists(select 1 from dozer_payroll_runs r join dozer_payroll_lines l on l.dozer_payroll_run_id=r.id
 where l.employee_id=any(ids) and r.status in ('Approved','PartiallyPaid','Paid')
 and r.period_start<=p_through and r.period_end>p_through) into overlapping;
 select exists(select 1 from operations o where o.operator_id=any(ids)
 and o.date>coalesce(covered,'0001-01-01'::date) and o.date<=p_through and o.hours_worked>0
 and exists(select 1 from inventory i where (i.name=o.equipment or i.id=o.equipment) and i.ownership='Company')
 and concat_ws(' ',o.operation_type,o.work_type)!~* '\m(trek(king)?|maintenance|repairs?|test[[:space:]-]*running|idling)\M'
 and coalesce(e.day_rate,0)<=0) into bad_rates;
 select exists(select 1 from dozer_payroll_runs a join dozer_payroll_runs b on a.id<b.id and a.period_start<=b.period_end and b.period_start<=a.period_end
 where a.status in ('Approved','PartiallyPaid','Paid') and b.status in ('Approved','PartiallyPaid','Paid')
 and a.period_end>coalesce(opening_date,'0001-01-01'::date) and b.period_end>coalesce(opening_date,'0001-01-01'::date)
 and a.period_end<=p_through and b.period_end<=p_through
 and exists(select 1 from dozer_payroll_lines l where l.dozer_payroll_run_id=a.id and l.employee_id=any(ids))
 and exists(select 1 from dozer_payroll_lines l where l.dozer_payroll_run_id=b.id and l.employee_id=any(ids)))
 or exists(select 1 from operations o where o.operator_id=any(ids) and o.date>coalesce(covered,'0001-01-01'::date) and o.date<=p_through and o.hours_worked<0)
 into records_review;
 with payroll as (
 select r.period_end date,r.id ref,
 case when l.id=opening_id then 'Opening balance B/F' else 'Approved allowance' end kind,
 case when l.id=opening_id then 0 else l.days_worked*l.day_rate+l.overtime_hours*l.overtime_rate+l.business_earnings-l.deductions end earned,
 case when l.id=opening_id then 0 else l.amount_paid end paid,
 case when l.id=opening_id then l.days_worked*l.day_rate+l.overtime_hours*l.overtime_rate+l.business_earnings-l.deductions-l.amount_paid else 0 end opening,
 false estimated
 from dozer_payroll_runs r join dozer_payroll_lines l on l.dozer_payroll_run_id=r.id
 where l.employee_id=any(ids) and r.status in ('Approved','PartiallyPaid','Paid') and r.period_end<=p_through
 and (r.period_end>coalesce(opening_date,'0001-01-01'::date) or l.id=opening_id)
 ), work_days as (
 select o.date,sum(greatest(o.hours_worked,0)) hours from operations o
 where o.operator_id=any(ids) and o.date>coalesce(covered,'0001-01-01'::date) and o.date<=p_through
 and exists(select 1 from inventory i where (i.name=o.equipment or i.id=o.equipment) and i.ownership='Company')
 and concat_ws(' ',o.operation_type,o.work_type)!~* '\m(trek(king)?|maintenance|repairs?|test[[:space:]-]*running|idling)\M'
 group by o.date
 ), payments as (
 select x.date,x.id ref,'Allowance payment'::text kind,0::numeric earned,x.amount paid,0::numeric opening,false estimated
 from expenses x where x.category='Salary and Allowance' and x.date<=(now() at time zone 'Africa/Lagos')::date
 and x.date>coalesce(opening_date,'0001-01-01'::date)
 and not exists(select 1 from operator_allowance_claims c where c.request_id=x.fund_request_id)
 and (regexp_replace(lower(coalesce(x.payee,'')),'[^a-z0-9]+','','g')=regexp_replace(lower(e.name),'[^a-z0-9]+','','g')
 or(e.id='EMP-12' and lower(coalesce(x.payee,''))~'(paul.*joshua|joshua.*paul)')
 or(e.id='EMP-11' and lower(coalesce(x.payee,''))~'(temitope|adebayo.*tope)')
 or(e.id='EMP-20' and lower(coalesce(x.payee,''))~'(jenom.*jessie|jessie.*jenom)')
 or(e.id='EMP-34' and lower(coalesce(x.payee,''))~'ephraim'))
 union all
 select p.date,p.id,'Claim payment',0,p.amount,0,false from fund_request_payments p
 join operator_allowance_claims c on c.request_id=p.request_id where c.employee_id=e.id
 and p.date<=(now() at time zone 'Africa/Lagos')::date and p.date>coalesce(opening_date,'0001-01-01'::date)
 ), ledger as (
 select * from payroll union all select * from payments union all
 select date,'Work '||date,'Work allowance estimate',
 round(least(hours,8)/8*(case when extract(dow from date)=0 then 50000 else coalesce(e.day_rate,0) end)+greatest(hours-8,0)*10000,2),0,0,true from work_days where hours>0
 )
 select coalesce(jsonb_agg(to_jsonb(ledger) order by date,ref),'[]') into rows from ledger;
 return jsonb_build_object('rows',rows,'openingDate',opening_date,'recordsReview',records_review,'rateMissing',bad_rates,'cutoffInsidePayroll',overlapping,
 'balance',coalesce((select sum((x->>'earned')::numeric-(x->>'paid')::numeric+(x->>'opening')::numeric) from jsonb_array_elements(rows) x),0));
end $$;
revoke all on function public.operator_allowance_ledger(text,date) from public,anon,authenticated;

create or replace function public.operator_allowance_claim_state(p_employee text,p_end date)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare e employees; ledger jsonb; previous_end date; reserved numeric; history jsonb; blocked boolean; first_date date; result jsonb;
begin
 select * into strict e from employees where id=p_employee;
 ledger:=operator_allowance_ledger(e.id,p_end);
 select max(period_end) into previous_end from operator_allowance_claims where employee_id=e.id;
 select min((x->>'date')::date) into first_date from jsonb_array_elements(ledger->'rows') x;
 select coalesce(sum(greatest(c.amount-coalesce((select sum(p.amount) from fund_request_payments p where p.request_id=c.request_id and p.date<=(now() at time zone 'Africa/Lagos')::date),0),0)),0)
 into reserved from operator_allowance_claims c where c.employee_id=e.id and c.period_end<=p_end
 and not exists(select 1 from operator_allowance_claim_releases z where z.claim_id=c.id);
 select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'requestId',c.request_id,'from',c.period_start,'to',c.period_end,
 'amount',c.amount,'paid',coalesce((select sum(p.amount) from fund_request_payments p where p.request_id=c.request_id and p.date<=(now() at time zone 'Africa/Lagos')::date),0),
 'status',r.status,'released',exists(select 1 from operator_allowance_claim_releases z where z.claim_id=c.id)) order by c.created_at desc),'[]')
 into history from operator_allowance_claims c join fund_requests r on r.id=c.request_id where c.employee_id=e.id;
 -- Unallocated legacy operator requests may already claim these earnings.
 select exists(select 1 from fund_requests r where r.cost_head='Salary and Allowance' and r.status<>'Rejected'
 and (r.status<>'Paid' or (coalesce(r.paid_at,r.date)>coalesce((ledger->>'openingDate')::date,'0001-01-01'::date) and not exists(select 1 from expenses x where x.fund_request_id=r.id)))
 and not exists(select 1 from operator_allowance_claims c where c.request_id=r.id)
 and (r.submitted_by=e.id or e.id=any(r.concerned_staff)
 or (r.project=e.assigned_project and concat_ws(' ',r.description,(select string_agg(i.description,' ') from fund_request_items i where i.fund_request_id=r.id))~* '(operator|allowance)')
 or exists(select 1 from fund_request_items i where i.fund_request_id=r.id and regexp_replace(lower(coalesce(i.account_name,'')),'[^a-z0-9]+','','g')=regexp_replace(lower(e.name),'[^a-z0-9]+','','g')))) into blocked;
 result:=jsonb_build_object('employeeId',e.id,'name',e.name,'through',p_end,'latestCompletedDate',(now() at time zone 'Africa/Lagos')::date-1,
 'beneficiary',(select jsonb_build_object('name',i.account_name,'number',i.account_number,'bank',i.bank_name) from operator_allowance_claims c join fund_request_items i on i.fund_request_id=c.request_id where c.employee_id=e.id order by c.created_at desc limit 1),
 'cycleStart',coalesce(previous_end+1,first_date,p_end),'previousEnd',previous_end,
 'outstanding',(ledger->>'balance')::numeric,'broughtForward',reserved,
 'claimable',greatest(round((ledger->>'balance')::numeric-reserved,2),0),
 'claims',history,'rows',ledger->'rows','recordsReview',ledger->'recordsReview','rateMissing',ledger->'rateMissing','cutoffInsidePayroll',ledger->'cutoffInsidePayroll',
 'legacyRequestReview',blocked,'balanceReview',(ledger->>'balance')::numeric<reserved,
 'asOf',(now() at time zone 'Africa/Lagos')::date,
 'cycleEarned',coalesce((select sum((x->>'earned')::numeric) from jsonb_array_elements(ledger->'rows') x where (x->>'date')::date>coalesce(previous_end,'0001-01-01'::date)),0),
 'cyclePaid',coalesce((select sum((x->>'paid')::numeric) from jsonb_array_elements(ledger->'rows') x where (x->>'date')::date>coalesce(previous_end,'0001-01-01'::date)),0));
 return result||jsonb_build_object('version',md5(result::text));
end $$;
revoke all on function public.operator_allowance_claim_state(text,date) from public,anon,authenticated;

create or replace function public.erp_my_allowance_cycles(p_end date default null)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare e employees; cutoff date:=coalesce(p_end,(now() at time zone 'Africa/Lagos')::date-1);
begin
 if auth.uid() is null then raise exception 'Sign in to view your allowance';end if;
 if (select count(*) from employees where auth_user_id=auth.uid() and status='Active' and canonical_employee_id is null)<>1 then raise exception 'Your employee login needs review';end if;
 select * into e from employees where auth_user_id=auth.uid() and status='Active' and canonical_employee_id is null;
 if coalesce(e.role,'')!~* 'operator' and nullif(e.assigned_dozer,'') is null then raise exception 'Operator access required';end if;
 if cutoff>=(now() at time zone 'Africa/Lagos')::date then raise exception 'Select a completed day, no later than yesterday';end if;
 return operator_allowance_claim_state(e.id,cutoff);
end $$;
revoke all on function public.erp_my_allowance_cycles(date) from public,anon;
grant execute on function public.erp_my_allowance_cycles(date) to authenticated;

create or replace function public.submit_my_allowance_claim(p_end date,p_version text,p_token uuid,p_account_name text,p_account_number text,p_bank_name text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare state jsonb; e employees; c operator_allowance_claims; rid text; amount numeric;
begin
 state:=erp_my_allowance_cycles(p_end);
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
 values(rid,(now() at time zone 'Africa/Lagos')::date,nullif(e.assigned_project,''),e.id,array[e.id],
 'Operator allowance claim: '||e.name||' | '||(state->>'cycleStart')||' to '||p_end||'. Earlier claims unpaid B/F: '||(state->>'broughtForward')||'; total outstanding: '||(state->>'outstanding')||'. B/F is excluded from this request. Work estimates require approval.','Salary and Allowance','Pending',p_token);
 insert into fund_request_items(fund_request_id,description,amount,account_name,account_number,bank_name,sort_order)
 values(rid,'Outstanding unrequested operator allowance through '||p_end,amount,btrim(p_account_name),p_account_number,btrim(p_bank_name),0);
 insert into operator_allowance_claims(id,employee_id,request_id,period_start,period_end,amount,snapshot)
 values(p_token,e.id,rid,(state->>'cycleStart')::date,p_end,amount,state);
 return jsonb_build_object('requestId',rid,'amount',amount,'alreadySubmitted',false);
end $$;
revoke all on function public.submit_my_allowance_claim(date,text,uuid,text,text,text) from public,anon;
grant execute on function public.submit_my_allowance_claim(date,text,uuid,text,text,text) to authenticated;

-- Freeze submitted content, preserving existing A/B approval/partial approval.
create or replace function public.guard_allowance_claim_records() returns trigger
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare rid text; claim operator_allowance_claims;
begin
 if tg_table_name='fund_requests' then rid:=old.id;
 elsif tg_op='DELETE' then rid:=old.fund_request_id;else rid:=new.fund_request_id;end if;
 select * into claim from operator_allowance_claims where request_id=rid;
 if not found then if tg_op='DELETE' then return old;else return new;end if;end if;
 if tg_op='DELETE' then raise exception 'Allowance claim history cannot be deleted; reject the request instead';end if;
 if tg_table_name='fund_request_items' then raise exception 'Allowance claim items are frozen; reject and release for correction';end if;
 if (to_jsonb(new)-array['updated_at','status','approved_by','approved_amount','approval_note','remainder_decision','paid_amount','paid_at','payment_reference']) is distinct from
    (to_jsonb(old)-array['updated_at','status','approved_by','approved_amount','approval_note','remainder_decision','paid_amount','paid_at','payment_reference']) then raise exception 'Allowance claim details are frozen; reject and release for correction';end if;
 if exists(select 1 from operator_allowance_claim_releases where claim_id=claim.id) and new.status<>'Rejected' then raise exception 'Released allowance claims cannot be reopened or paid';end if;
 return new;
end $$;
drop trigger if exists guard_allowance_claim_parent on public.fund_requests;
create trigger guard_allowance_claim_parent before update or delete on public.fund_requests for each row execute function public.guard_allowance_claim_records();
drop trigger if exists guard_allowance_claim_items on public.fund_request_items;
create trigger guard_allowance_claim_items before insert or update or delete on public.fund_request_items for each row execute function public.guard_allowance_claim_records();
create or replace function public.guard_allowance_claim_payment() returns trigger
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare c operator_allowance_claims; balance numeric;
begin
 select * into c from operator_allowance_claims where request_id=new.request_id;
 if not found then return new;end if;
 perform pg_advisory_xact_lock(hashtextextended('operator-allowance:'||c.employee_id,0));
 if exists(select 1 from operator_allowance_claim_releases where claim_id=c.id) then raise exception 'This claim was released and cannot be paid';end if;
 balance:=(operator_allowance_ledger(c.employee_id,(now() at time zone 'Africa/Lagos')::date)->>'balance')::numeric;
 if new.date>(now() at time zone 'Africa/Lagos')::date or new.date<c.period_end or new.amount>greatest(balance,0) then raise exception 'Payment exceeds current allowance liability or has an invalid date; review Accounts records';end if;
 return new;
end $$;
drop trigger if exists guard_allowance_claim_payment on public.fund_request_payments;
create trigger guard_allowance_claim_payment before insert on public.fund_request_payments for each row execute function public.guard_allowance_claim_payment();
-- A claimed period must be settled through its request payment ledger, not
-- paid again in Payroll Preparation. Earnings can still be approved/corrected.
create or replace function public.guard_claimed_payroll_payment() returns trigger
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare previous_paid numeric:=0; emp text;
begin
 if tg_op='UPDATE' then previous_paid:=coalesce(old.amount_paid,0);end if;
 if coalesce(new.amount_paid,0)<=previous_paid then return new;end if;
 select coalesce(canonical_employee_id,id) into emp from employees where id=new.employee_id;
 perform pg_advisory_xact_lock(hashtextextended('operator-allowance:'||emp,0));
 if exists(select 1 from operator_allowance_claims c join dozer_payroll_runs r on r.id=new.dozer_payroll_run_id
 where c.employee_id=emp and r.period_start<=c.period_end and r.period_end>=c.period_start
 and not exists(select 1 from operator_allowance_claim_releases z where z.claim_id=c.id)) then
  raise exception 'This allowance period was claimed. Record its payment against the existing fund request, not again in payroll';
 end if;
 return new;
end $$;
drop trigger if exists guard_claimed_payroll_payment on public.dozer_payroll_lines;
create trigger guard_claimed_payroll_payment before insert or update on public.dozer_payroll_lines for each row execute function public.guard_claimed_payroll_payment();
revoke all on function public.guard_claimed_payroll_payment() from public,anon,authenticated;
create or replace function public.review_operator_allowance_claims() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
begin
 if auth.uid() is null or not exists(select 1 from employees where auth_user_id=auth.uid() and status='Active' and access_tier in ('Admin','Accounts')) then raise exception 'Accounts access required';end if;
 return coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'requestId',c.request_id,'name',e.name,'from',c.period_start,'to',c.period_end,'amount',c.amount,'status',r.status,'released',z.claim_id is not null) order by c.created_at desc)
 from operator_allowance_claims c join employees e on e.id=c.employee_id join fund_requests r on r.id=c.request_id left join operator_allowance_claim_releases z on z.claim_id=c.id),'[]');
end $$;
create or replace function public.release_operator_allowance_claim(p_claim uuid,p_reason text) returns void
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare c operator_allowance_claims; r fund_requests;
begin
 perform review_operator_allowance_claims();
 select * into strict c from operator_allowance_claims where id=p_claim;
 select * into strict r from fund_requests where id=c.request_id for update;
 perform pg_advisory_xact_lock(hashtextextended('operator-allowance:'||c.employee_id,0));
 if r.status<>'Rejected' or coalesce(r.paid_amount,0)>0 or exists(select 1 from fund_request_payments where request_id=r.id) then raise exception 'Only rejected, wholly unpaid claims can be released';end if;
 insert into operator_allowance_claim_releases(claim_id,reason,released_by) values(c.id,btrim(p_reason),auth.uid());
end $$;
revoke all on function public.review_operator_allowance_claims(),public.release_operator_allowance_claim(uuid,text) from public,anon;
grant execute on function public.review_operator_allowance_claims(),public.release_operator_allowance_claim(uuid,text) to authenticated;
revoke all on function public.guard_allowance_claim_records(),public.guard_allowance_claim_payment() from public,anon,authenticated;
insert into public.erp_schema_migrations(version) values('20261205_operator_allowance_claims') on conflict do nothing;
notify pgrst,'reload schema';
commit;
