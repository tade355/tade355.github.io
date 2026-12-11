-- Run the complete script once in Supabase SQL Editor after the A/B signature setup.
-- Adds reminders only. No request, signature, payment, amount or submission date is changed.
begin;
create table if not exists public.fund_request_reminders (
 id uuid primary key default gen_random_uuid(),
 request_id text not null references public.fund_requests(id),
 kind text not null check(kind in ('approval','payment')),
 actor text not null references public.employees(id),
 note text not null default '' check(length(note)<=500),
 token uuid not null unique,
 sent_at timestamptz not null default now()
);
create index if not exists fund_request_reminders_recent on public.fund_request_reminders(request_id,kind,sent_at desc);
alter table public.fund_request_reminders enable row level security;
revoke all on public.fund_request_reminders from anon,authenticated;
grant select on public.fund_request_reminders to authenticated;
drop policy if exists request_reminders_read on public.fund_request_reminders;
create policy request_reminders_read on public.fund_request_reminders for select to authenticated using (
 exists(select 1 from public.fund_requests r where r.id=request_id and
  (r.submitted_by=public.current_employee_id() or public.current_employee_tier() in ('Admin','Accounts')))
);

create or replace function public.fund_request_reminder_states() returns jsonb
language sql stable set search_path=public as $$
 select coalesce(jsonb_agg(to_jsonb(g)),'[]'::jsonb) from (
  select request_id,jsonb_object_agg(kind,jsonb_build_object('kind',kind,'actor',actor,'note',note,'sent_at',sent_at)) as latest
  from (select distinct on(request_id,kind) * from public.fund_request_reminders order by request_id,kind,sent_at desc,id) e
  group by request_id
 ) raw cross join lateral (select raw.request_id,raw.latest->'approval' as approval,raw.latest->'payment' as payment) g;
$$;
revoke all on function public.fund_request_reminder_states() from public,anon;
grant execute on function public.fund_request_reminder_states() to authenticated;

create or replace function public.send_fund_request_reminder(p_id text,p_kind text,p_note text,p_token uuid) returns uuid
language plpgsql security definer set search_path=public as $$
declare r public.fund_requests; s public.fund_request_signatures;
 actor_id text:=public.current_employee_id(); event_id uuid; last_sent timestamptz;
 approved numeric; already_paid numeric; recipient text;
begin
 if auth.uid() is null or actor_id is null or not exists(select 1 from employees where id=actor_id and status='Active') then
  raise exception 'Sign in with an active staff account'; end if;
 if p_kind is null or p_kind not in ('approval','payment') or p_token is null then raise exception 'Choose an approval or payment reminder'; end if;
 if length(coalesce(p_note,''))>500 then raise exception 'Keep the reminder note within 500 characters'; end if;
 select * into r from fund_requests where id=p_id for update;
 if not found then raise exception 'Request not found'; end if;
 if actor_id is distinct from r.submitted_by and actor_id not in ('EMP-26','EMP-28') then
  raise exception 'Only the requester, COO or CEO can send a reminder'; end if;
 select id into event_id from fund_request_reminders where token=p_token and actor=actor_id and request_id=p_id and kind=p_kind;
 if found then return event_id; end if;
 if exists(select 1 from fund_request_reminders where token=p_token) then raise exception 'This reminder reference has already been used'; end if;
 select * into s from fund_request_signatures where request_id=p_id;
 if r.status in ('Paid','Rejected') or s.a_status in ('Held','Rejected') or (s.b_status='Rejected' and s.a_status<>'Approved') then
  raise exception 'This request is paid, rejected or held; a reminder cannot bypass that decision'; end if;
 if p_kind='approval' then
  if not (r.status='Pending' or (r.status in ('Approved','Partially Approved') and coalesce(s.a_status,'Pending')='Pending')) then
   raise exception 'This request does not need approval'; end if;
 else
  if r.status not in ('Approved','Partially Approved') or
   not coalesce((s.b_status in ('Recommended','Legacy') or s.a_status='Approved') and s.signed_hash=public.fund_request_content_hash(p_id),false) then
   raise exception 'Payment reminders require a current B recommendation or A approval'; end if;
  select coalesce(s.authorized_amount,r.approved_amount,sum(amount),0) into approved from fund_request_items where fund_request_id=p_id;
  select greatest(coalesce(r.paid_amount,0),coalesce(s.baseline_paid,0)+coalesce(sum(amount),0)) into already_paid from fund_request_payments where request_id=p_id;
  if approved<=already_paid then raise exception 'No authorized balance remains for payment'; end if;
 end if;
 select max(sent_at) into last_sent from fund_request_reminders where request_id=p_id and kind=p_kind;
 if last_sent>now()-interval '1 hour' then raise exception 'A reminder has already been sent. Wait one hour between reminders of the same type'; end if;
 insert into fund_request_reminders(request_id,kind,actor,note,token) values(p_id,p_kind,actor_id,trim(coalesce(p_note,'')),p_token) returning id into event_id;
 for recipient in select distinct id from employees where status='Active' and
   (id in ('EMP-26','EMP-28') or (p_kind='payment' and access_tier='Accounts')) and id<>actor_id
 loop
  insert into erp_notifications(recipient_id,event_key,title,message,target_path)
  values(recipient,'request-reminder:'||event_id::text,
   case when p_kind='approval' then 'Approval reminder' else 'Payment reminder' end||' · '||p_id,
   'Existing request, not a new submission · '||coalesce((select name from employees where id=actor_id),actor_id)||' · '||left(coalesce(r.description,p_id),120)||case when nullif(trim(p_note),'') is not null then ' · '||trim(p_note) else '' end,
   case when p_kind='payment' and (select access_tier from employees where id=recipient)='Accounts'
    then '#/accounting?tab=Request+Payments' else '#/fundRequests?tab=Approvals&reminder=1' end)
  on conflict(recipient_id,event_key) do nothing;
 end loop;
 return event_id;
end $$;
revoke all on function public.send_fund_request_reminder(text,text,text,uuid) from public,anon;
grant execute on function public.send_fund_request_reminder(text,text,text,uuid) to authenticated;
commit;
