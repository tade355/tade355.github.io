-- A/B signatures: B recommends; A approves or holds. Apply once in Supabase SQL Editor.
-- No existing request, expense or payment is deleted. Run the whole transaction.
begin;
alter table public.fund_requests drop constraint if exists fund_requests_status_check;
alter table public.fund_requests add constraint fund_requests_status_check
 check (status in ('Pending','Approved','Partially Approved','Rejected','Paid'));
create table if not exists public.fund_request_signatures (
 request_id text primary key references public.fund_requests(id),
 b_status text not null default 'Pending' check(b_status in ('Pending','Recommended','Legacy','Rejected')),
 b_by text, b_at timestamptz,
 a_status text not null default 'Pending' check(a_status in ('Pending','Approved','Held','Rejected')),
 a_by text, a_at timestamptz,
 authorized_amount numeric, signed_hash text,
 baseline_paid numeric not null default 0 check(baseline_paid>=0),
 note text, revision bigint not null default 0, updated_at timestamptz not null default now()
);
alter table public.fund_request_signatures drop constraint if exists fund_request_signatures_b_status_check;
alter table public.fund_request_signatures add constraint fund_request_signatures_b_status_check
 check(b_status in ('Pending','Recommended','Legacy','Rejected'));

create table if not exists public.fund_request_signature_events (
 id uuid primary key default gen_random_uuid(),
 request_id text not null references public.fund_requests(id),
 action text not null, actor text not null, note text, amount numeric,
 snapshot jsonb not null, acted_at timestamptz not null default now()
);
alter table public.fund_request_signatures enable row level security;
alter table public.fund_request_signature_events enable row level security;
revoke all on public.fund_request_signatures, public.fund_request_signature_events from anon, authenticated;
grant select on public.fund_request_signatures, public.fund_request_signature_events to authenticated;
drop policy if exists signatures_read on public.fund_request_signatures;
create policy signatures_read on public.fund_request_signatures for select to authenticated
 using(exists(select 1 from public.fund_requests r where r.id=request_id));
drop policy if exists signature_events_read on public.fund_request_signature_events;
create policy signature_events_read on public.fund_request_signature_events for select to authenticated
 using(exists(select 1 from public.fund_requests r where r.id=request_id));

-- Stable material content, including beneficiary, quantity, rate, category and allocations.
create or replace function public.fund_request_content_hash(p_id text) returns text
language sql stable set search_path=public as $$
 select md5(jsonb_build_object('request',
  to_jsonb(r)-array['updated_at','created_at','status','approved_by','approved_amount',
    'approval_note','remainder_decision','paid_at','paid_amount','payment_reference'],
  'items',coalesce((select jsonb_agg(to_jsonb(i)-array['id','fund_request_id','sort_order']
    order by i.sort_order,i.id) from fund_request_items i where i.fund_request_id=r.id),'[]'::jsonb))::text)
 from fund_requests r where r.id=p_id;
$$;

insert into public.fund_request_signatures
 (request_id,b_status,b_by,b_at,authorized_amount,signed_hash,baseline_paid,note)
select r.id,case when r.status in ('Approved','Partially Approved','Paid') then 'Legacy' else 'Pending' end,
 r.approved_by,case when r.status in ('Approved','Partially Approved','Paid') then r.updated_at end,
 case when r.status in ('Approved','Partially Approved','Paid') then coalesce(r.approved_amount,t.total) end,
 case when r.status in ('Approved','Partially Approved','Paid') then public.fund_request_content_hash(r.id) end,
 greatest(coalesce(r.paid_amount,case when r.status='Paid' then coalesce(r.approved_amount,t.total) else 0 end)
   -coalesce(p.total,0),0),
 case when r.status in ('Approved','Partially Approved','Paid') then 'Existing authorization retained; A validation pending' end
from public.fund_requests r
cross join lateral(select coalesce(sum(amount),0) total from public.fund_request_items where fund_request_id=r.id) t
left join lateral(select sum(amount) total from public.fund_request_payments where request_id=r.id) p on true
on conflict(request_id) do nothing;

create or replace function public.fund_request_signature_states() returns jsonb
language sql stable set search_path=public as $$
 select coalesce(jsonb_agg(coalesce(to_jsonb(s),jsonb_build_object('request_id',r.id,'b_status','Pending','a_status','Pending','revision',0))||jsonb_build_object('current_hash',public.fund_request_content_hash(r.id),'current_updated_at',r.updated_at)
 order by r.id),'[]'::jsonb) from public.fund_requests r left join public.fund_request_signatures s on s.request_id=r.id;
$$;

create or replace function public.decide_fund_request_signature(
 p_id text,p_action text,p_amount numeric,p_note text,p_hash text,p_revision bigint)
returns jsonb language plpgsql security definer set search_path=public as $$
declare r fund_requests; s fund_request_signatures; actor text:=current_employee_id();
 total numeric; paid numeric; h text; ev uuid; recipient text;
begin
 if auth.uid() is null or actor is null then raise exception 'Sign in to decide a request'; end if;
 if (p_action in ('recommend','reject_b') and actor<>'EMP-26') or
    (p_action in ('approve','hold','reject') and actor<>'EMP-28') or
    (p_action='reopen' and actor not in ('EMP-26','EMP-28')) or
    p_action not in ('recommend','approve','hold','reject','reject_b','reopen') then
  raise exception 'Only COO signs B; only CEO signs A'; end if;
 select * into r from fund_requests where id=p_id for update;
 if not found then raise exception 'Request not found'; end if;
 insert into fund_request_signatures(request_id) values(p_id) on conflict do nothing;
 select * into s from fund_request_signatures where request_id=p_id for update;
 h:=fund_request_content_hash(p_id);
 if h is distinct from p_hash or s.revision<>p_revision then
  raise exception 'Request or signature changed. Refresh and review again'; end if;
 select coalesce(sum(amount),0) into total from fund_request_items where fund_request_id=p_id;
 select greatest(coalesce(r.paid_amount,0),s.baseline_paid+coalesce(sum(amount),0)) into paid
 from fund_request_payments where request_id=p_id;
 if p_action in ('hold','reject','reject_b','reopen') and nullif(trim(p_note),'') is null then
  raise exception 'Enter a reason for this decision'; end if;
 if p_action='approve' and r.status='Rejected' and s.b_status='Rejected' and nullif(trim(p_note),'') is null then
  raise exception 'Enter a reason for overriding the COO rejection'; end if;
 if p_action in ('recommend','approve') then
  if (r.status='Rejected' and not (p_action='approve' and s.b_status='Rejected' and s.a_status='Pending')) or (s.a_status in ('Held','Rejected') and p_action='recommend') then
   raise exception 'CEO must reopen or approve the held request'; end if;
  if p_amount is null or p_amount<=0 or p_amount>total or p_amount<paid then
   raise exception 'Authorization must be positive, within requested total, and cover payments already made'; end if;
  if r.status in ('Approved','Partially Approved','Paid') and
    p_amount is distinct from coalesce(r.approved_amount,total) then
   raise exception 'Reopen an unpaid request before changing its authorized amount'; end if;
  if p_action='recommend' then
   if s.a_status='Approved' then raise exception 'CEO already approved; B cannot replace A'; end if;
   s.b_status:='Recommended'; s.b_by:=actor; s.b_at:=now();
  else s.a_status:='Approved'; s.a_by:=actor; s.a_at:=now();
  end if;
  s.authorized_amount:=p_amount; s.signed_hash:=h;
 elsif p_action='reject_b' then
  if r.status<>'Pending' or s.a_status<>'Pending' or paid>0 then
   raise exception 'COO may reject only an unpaid pending request before CEO approval'; end if;
  s.b_status:='Rejected'; s.b_by:=actor; s.b_at:=now();
  s.authorized_amount:=null; s.signed_hash:=null;
 elsif p_action in ('hold','reject') then
  s.a_status:=case when p_action='hold' then 'Held' else 'Rejected' end;
  s.a_by:=actor; s.a_at:=now();
 else
  if paid>0 or r.status='Paid' then raise exception 'Payments exist. Use a documented correction; do not reopen'; end if;
  if actor='EMP-26' and s.a_status<>'Pending' then raise exception 'CEO must return this request for correction'; end if;
  s.b_status:='Pending'; s.b_by:=null; s.b_at:=null;
  s.a_status:='Pending'; s.a_by:=null; s.a_at:=null;
  s.authorized_amount:=null; s.signed_hash:=null;
 end if;
 update fund_request_signatures set b_status=s.b_status,b_by=s.b_by,b_at=s.b_at,
  a_status=s.a_status,a_by=s.a_by,a_at=s.a_at,authorized_amount=s.authorized_amount,
  signed_hash=s.signed_hash,note=trim(p_note),revision=revision+1,updated_at=now()
 where request_id=p_id returning * into s;
 -- Keep existing request statuses for all accounting and reporting consumers.
 if p_action in ('recommend','approve') and (r.status='Pending' or (p_action='approve' and r.status='Rejected' and s.b_status='Rejected')) then
  update fund_requests set status=case when p_amount<total then 'Partially Approved' else 'Approved' end,
   approved_amount=p_amount,approved_by=actor,approval_note=nullif(trim(p_note),''),
   remainder_decision=case when p_amount<total then 'Pending' else 'None' end where id=p_id;
 elsif p_action='reject_b' then
  update fund_requests set status='Rejected',approved_by=actor,approval_note=trim(p_note) where id=p_id;
 elsif p_action='reject' and r.status='Pending' then
  update fund_requests set status='Rejected',approval_note=trim(p_note) where id=p_id;
 elsif p_action='reopen' then
  update fund_requests set status='Pending' where id=p_id;
 end if;
 insert into fund_request_signature_events(request_id,action,actor,note,amount,snapshot)
 values(p_id,p_action,actor,trim(p_note),s.authorized_amount,to_jsonb(s)) returning id into ev;
 for recipient in
  select distinct id from (
   select 'EMP-26'::text id union all select 'EMP-28' union all select r.submitted_by
   union all select id from employees where status='Active' and access_tier='Accounts'
  ) x where id is not null
 loop
  insert into erp_notifications(recipient_id,event_key,title,message,target_path)
  values(recipient,'signature:'||ev::text,
   case p_action when 'recommend' then 'B: recommended for payment'
    when 'reject_b' then 'B: request rejected'
    when 'approve' then 'A: approved for payment' when 'hold' then 'A: payment held'
    when 'reject' then 'A: authorization cancelled' else 'Request returned for correction' end,
   p_id||' — '||coalesce(left(r.description,100),'Fund request')||coalesce(' · '||nullif(trim(p_note),''),''),
   '#/fundRequests?tab=Approvals') on conflict(recipient_id,event_key) do nothing;
 end loop;
 return to_jsonb(s);
end $$;

-- Prevent an older client/API from bypassing signatures or erasing paid balances.
create or replace function public.guard_fund_request_signatures() returns trigger
language plpgsql security definer set search_path=public as $$
declare s fund_request_signatures; ledger numeric;
begin
 if auth.uid() is null then return new; end if;
 select * into s from fund_request_signatures where request_id=new.id;
 if tg_op='UPDATE' then
  if (coalesce(old.paid_amount,0)>0 or old.status='Paid') and new.status='Pending' then
   raise exception 'Paid balances cannot be reset by reopening'; end if;
  if new.status='Pending' and old.status<>'Pending' and
    (s.b_status<>'Pending' or s.a_status<>'Pending') then
   raise exception 'Use Return for correction to clear signatures first'; end if;
  if new.paid_amount is distinct from old.paid_amount then
   select coalesce(sum(amount),0)+coalesce(s.baseline_paid,0) into ledger
   from fund_request_payments where request_id=new.id;
   if coalesce(new.paid_amount,0)<>ledger then raise exception 'Record payments through Accounts; balance must match the payment ledger'; end if;
  end if;
 end if;
 if tg_op='UPDATE' and new.status in ('Approved','Partially Approved') and old.status='Pending' and
   (to_jsonb(new)-array['updated_at','status','approved_by','approved_amount','approval_note','remainder_decision'])
    is distinct from (to_jsonb(old)-array['updated_at','status','approved_by','approved_amount','approval_note','remainder_decision']) then
  raise exception 'Save request changes before signing'; end if;
 if new.status='Paid' then
  select coalesce(sum(amount),0)+coalesce(s.baseline_paid,0) into ledger from fund_request_payments where request_id=new.id;
  if s.request_id is null or s.a_status in ('Held','Rejected') or ledger<>s.authorized_amount
    or new.paid_amount<>ledger then raise exception 'Paid status must match the authorized payment ledger'; end if;
 end if;
 if new.status in ('Approved','Partially Approved') then
  if s.request_id is null or s.a_status in ('Held','Rejected') or
    (s.b_status not in ('Recommended','Legacy') and s.a_status<>'Approved') or
    s.signed_hash is distinct from fund_request_content_hash(new.id) or
    s.authorized_amount is distinct from new.approved_amount then
   -- Holds preserve the current accounting status; ordinary unchanged fields may still be read/saved.
   if tg_op='INSERT' or new.status is distinct from old.status or
      new.approved_amount is distinct from old.approved_amount or new.paid_amount is distinct from old.paid_amount then
    raise exception 'Current COO recommendation or CEO approval is required; held requests cannot be paid';
   end if;
  end if;
 end if;
 return new;
end $$;
drop trigger if exists zz_fund_request_signatures on public.fund_requests;
create trigger zz_fund_request_signatures before insert or update on public.fund_requests
 for each row execute function public.guard_fund_request_signatures();

create or replace function public.lock_signed_fund_request_items() returns trigger
language plpgsql security definer set search_path=public as $$
declare rid text;
begin
 rid:=case when tg_op='DELETE' then old.fund_request_id else new.fund_request_id end;
 perform 1 from fund_requests where id=rid for update;
 if auth.uid() is not null and exists(select 1 from fund_requests where id=rid and status<>'Pending') then
  raise exception 'Return the request for correction before changing its items'; end if;
 if tg_op='UPDATE' and new.fund_request_id is distinct from old.fund_request_id then
  raise exception 'Line items cannot be moved between requests'; end if;
 if tg_op='DELETE' then return old; end if; return new;
end $$;
drop trigger if exists guard_signed_request_items on public.fund_request_items;
create trigger guard_signed_request_items before insert or update or delete on public.fund_request_items
 for each row execute function public.lock_signed_fund_request_items();

-- Enforce the same rules even through older SECURITY DEFINER save functions.
create or replace function public.guard_signed_request_payment_rows() returns trigger
language plpgsql security definer set search_path=public as $$
declare r fund_requests; s fund_request_signatures; paid numeric;
begin
 if auth.uid() is null then
  if tg_op='DELETE' then return old; end if; return new;
 end if;
 if tg_op<>'INSERT' then raise exception 'Payment history is immutable; use a documented correction'; end if;
 if coalesce(current_employee_tier(),'') not in ('Admin','Accounts') then raise exception 'Accounts access required'; end if;
 select * into r from fund_requests where id=new.request_id for update;
 select * into s from fund_request_signatures where request_id=new.request_id for update;
 if not found or r.status not in ('Approved','Partially Approved') or s.a_status in ('Held','Rejected')
  or (s.b_status not in ('Recommended','Legacy') and s.a_status<>'Approved')
  or s.signed_hash is distinct from fund_request_content_hash(new.request_id) then
  raise exception 'Payment blocked: current B recommendation or A approval required, with no CEO hold'; end if;
 select s.baseline_paid+coalesce(sum(amount),0) into paid from fund_request_payments where request_id=new.request_id;
 if new.amount is null or new.amount<=0 or new.amount>s.authorized_amount-paid or new.date is null or nullif(trim(new.reference),'') is null then
  raise exception 'Valid payment details within the remaining authorized balance are required'; end if;
 return new;
end $$;
create or replace function public.sync_signed_request_payment() returns trigger
language plpgsql security definer set search_path=public as $$
declare paid numeric; s fund_request_signatures;
begin
 if auth.uid() is null then return new; end if;
 select * into s from fund_request_signatures where request_id=new.request_id;
 select s.baseline_paid+coalesce(sum(amount),0) into paid from fund_request_payments where request_id=new.request_id;
 update fund_requests set paid_amount=paid,paid_at=new.date,payment_reference=new.reference,
  status=case when paid>=s.authorized_amount then 'Paid' else status end where id=new.request_id;
 return new;
end $$;
drop trigger if exists guard_signed_payment_rows on public.fund_request_payments;
create trigger guard_signed_payment_rows before insert or update or delete on public.fund_request_payments
 for each row execute function public.guard_signed_request_payment_rows();
drop trigger if exists sync_signed_payment on public.fund_request_payments;
create trigger sync_signed_payment after insert on public.fund_request_payments
 for each row execute function public.sync_signed_request_payment();

-- Browser callers can only record a payment through the atomic, locked RPC below.
revoke insert,update,delete on public.fund_request_payments from authenticated,anon;
create or replace function public.record_signed_fund_request_payment(
 p_id text,p_amount numeric,p_date date,p_reference text,p_token uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare r fund_requests; s fund_request_signatures; paid numeric; pid text; existing fund_request_payments;
begin
 if auth.uid() is null or coalesce(current_employee_tier(),'') not in ('Admin','Accounts') then
  raise exception 'Only Admin or Accounts can record payments'; end if;
 if p_token is null or nullif(trim(p_reference),'') is null or p_date is null or p_amount is null or p_amount<=0 then
  raise exception 'Positive amount, payment date, reference and submission token are required'; end if;
 select * into r from fund_requests where id=p_id for update;
 if not found then raise exception 'Request not found'; end if;
 pid:='FRP-'||p_token::text;
 select * into existing from fund_request_payments where id=pid;
 if found then
  if existing.request_id<>p_id or existing.amount<>p_amount or existing.date<>p_date or existing.reference<>trim(p_reference) then
   raise exception 'This submission token belongs to another payment'; end if;
  return to_jsonb(existing);
 end if;
 select * into s from fund_request_signatures where request_id=p_id for update;
 if not found or r.status not in ('Approved','Partially Approved') or
   s.a_status in ('Held','Rejected') or (s.b_status not in ('Recommended','Legacy') and s.a_status<>'Approved') or
   s.signed_hash is distinct from fund_request_content_hash(p_id) then
  raise exception 'Payment blocked: current B recommendation or A approval required, with no CEO hold'; end if;
 select s.baseline_paid+coalesce(sum(amount),0) into paid from fund_request_payments where request_id=p_id;
 if p_amount>s.authorized_amount-paid then raise exception 'Payment exceeds the remaining authorized balance'; end if;
 insert into fund_request_payments(id,request_id,date,amount,reference,notes)
 values(pid,p_id,p_date,p_amount,trim(p_reference),'Recorded against A/B payment authorization') returning * into existing;
 return to_jsonb(existing);
end $$;
revoke all on function public.decide_fund_request_signature(text,text,numeric,text,text,bigint) from public,anon;
revoke all on function public.record_signed_fund_request_payment(text,numeric,date,text,uuid) from public,anon;
revoke all on function public.fund_request_signature_states() from public,anon;
grant execute on function public.decide_fund_request_signature(text,text,numeric,text,text,bigint) to authenticated;
grant execute on function public.record_signed_fund_request_payment(text,numeric,date,text,uuid) to authenticated;
grant execute on function public.fund_request_signature_states() to authenticated;
CREATE OR REPLACE FUNCTION public.guard_fund_request_status()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  tier text := current_employee_tier();
  actor text;
  requested numeric := coalesce((select sum(amount) from fund_request_items where fund_request_id = new.id), 0);
  approved numeric := new.approved_amount;
begin
  if auth.uid() is null then return new; end if;
  select id into actor from employees where auth_user_id = auth.uid();
  if tg_op = 'INSERT' then
    if new.status <> 'Pending' then raise exception 'New requests must start Pending'; end if;
    if tier not in ('Admin', 'Accounts') and new.submitted_by is distinct from actor then raise exception 'Submit only your own request'; end if;
    new.approved_by := null; new.paid_at := null; new.approved_amount := null; new.paid_amount := null;
    return new;
  end if;
  if old.status = 'Paid' and (to_jsonb(new) - 'updated_at') is distinct from (to_jsonb(old) - 'updated_at') then raise exception 'Paid requests are immutable; use a documented correction'; end if;
  if old.status in ('Approved', 'Partially Approved') then
    if (to_jsonb(new) - array['updated_at','status','paid_at','paid_amount','payment_reference']) is distinct from (to_jsonb(old) - array['updated_at','status','paid_at','paid_amount','payment_reference']) then raise exception 'Approved details are locked. Return to Pending before amending'; end if;
    if new.status not in ('Approved','Partially Approved','Pending','Paid') then raise exception 'Invalid approved request transition'; end if;
  end if;
  if new.status is distinct from old.status then
    if new.status in ('Approved','Partially Approved') then
      if tier <> 'Admin' then raise exception 'Only Admin can approve a fund request'; end if;
      approved := coalesce(approved, requested);
      if approved <= 0 or approved > requested then raise exception 'Approved amount must be positive and no greater than the request'; end if;
      if new.status = 'Partially Approved' and approved >= requested then raise exception 'Use Approved when the full request is authorized'; end if;
      if new.status = 'Approved' and approved < requested then raise exception 'Use Partially Approved when the approval is below the request'; end if;
      new.approved_amount := approved; new.approved_by := actor;
    elsif new.status = 'Paid' then
      if old.status not in ('Approved','Partially Approved') or tier not in ('Admin','Accounts') then raise exception 'Only Admin/Accounts can settle an approved request'; end if;
      if new.paid_at is null then raise exception 'Payment date is required'; end if;
      new.approved_amount := coalesce(old.approved_amount, requested);
      new.paid_amount := coalesce(new.paid_amount, new.approved_amount);
      if new.paid_amount <= 0 or new.paid_amount > new.approved_amount then raise exception 'Payment cannot exceed the approved amount'; end if;
    elsif new.status in ('Rejected','Pending') then
      if tier <> 'Admin' then raise exception 'Only Admin can reject or reopen requests'; end if;
      if new.status = 'Pending' then new.approved_by := null; new.paid_at := null; new.approved_amount := null; new.paid_amount := null; end if;
    end if;
  elsif new.approved_by is distinct from old.approved_by then raise exception 'Approval and payment fields require a state transition';
  end if;
  return new;
end $function$
;
notify pgrst,'reload schema';
commit;
