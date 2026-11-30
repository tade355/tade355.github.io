-- COO can reject pending requests; CEO can override the B rejection.
-- No existing decisions, requests or payments are removed.
begin;
alter table public.fund_request_signatures drop constraint if exists fund_request_signatures_b_status_check;
alter table public.fund_request_signatures add constraint fund_request_signatures_b_status_check
 check(b_status in ('Pending','Recommended','Legacy','Rejected'));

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
notify pgrst,'reload schema';
commit;
