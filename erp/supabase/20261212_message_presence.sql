-- Run AFTER 20261211_private_messages.sql. No existing messages or ERP records change.
begin;
create table if not exists public.erp_chat_preferences (
 employee_id text primary key references public.employees(id),
 status text not null default 'available' check(status in ('available','busy','dnd','away','offline'))
);
create table if not exists public.erp_chat_sessions (
 session_id uuid primary key, employee_id text not null references public.employees(id),
 last_seen timestamptz not null default now(), active boolean not null default true,
 typing_conversation uuid references public.erp_conversations(id), typing_until timestamptz
);
create index if not exists erp_chat_sessions_employee_seen on public.erp_chat_sessions(employee_id,last_seen desc);
alter table public.erp_chat_preferences enable row level security;
alter table public.erp_chat_sessions enable row level security;
revoke all on public.erp_chat_preferences,public.erp_chat_sessions from public,anon,authenticated;

create or replace function public.erp_chat_heartbeat(p_session uuid,p_active boolean default true,
 p_conversation uuid default null,p_typing boolean default false,p_status text default null) returns text
language plpgsql security definer set search_path=public,pg_temp as $$
declare me text:=current_employee_id(); chosen text;
begin
 if me is null or not exists(select 1 from employees where id=me and status='Active' and archived_at is null) then raise exception 'Active staff sign-in required.';end if;
 if p_session is null then raise exception 'Session required.';end if;
 if p_status is not null and p_status not in ('available','busy','dnd','away','offline') then raise exception 'Invalid presence status.';end if;
 if p_conversation is not null and not erp_chat_allowed(p_conversation) then raise exception 'Conversation unavailable.';end if;
 insert into erp_chat_preferences(employee_id,status) values(me,coalesce(p_status,'available'))
 on conflict(employee_id) do update set status=coalesce(p_status,erp_chat_preferences.status);
 select status into chosen from erp_chat_preferences where employee_id=me;
 insert into erp_chat_sessions(session_id,employee_id,last_seen,active,typing_conversation,typing_until)
 values(p_session,me,now(),coalesce(p_active,false),case when p_typing and p_active and chosen<>'offline' then p_conversation end,
 case when p_typing and p_active and chosen<>'offline' and p_conversation is not null then now()+interval '6 seconds' end)
 on conflict(session_id) do update set last_seen=now(),active=excluded.active,
 typing_conversation=excluded.typing_conversation,typing_until=excluded.typing_until
 where erp_chat_sessions.employee_id=me;
 if not found then raise exception 'Session belongs to a different account.';end if;
 -- Bound ephemeral session storage; no message history is removed.
 delete from erp_chat_sessions where employee_id=me and last_seen<now()-interval '1 day';
 return chosen;
end $$;

create or replace function public.erp_chat_signals(p_conversation uuid default null) returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare me text:=current_employee_id(); staff jsonb; typing jsonb;
begin
 if me is null or not exists(select 1 from employees where id=me and status='Active' and archived_at is null) then raise exception 'Active staff sign-in required.';end if;
 if p_conversation is not null and not erp_chat_allowed(p_conversation) then raise exception 'Conversation unavailable.';end if;
 select coalesce(jsonb_agg(jsonb_build_object('employee_id',e.id,'status',case
 when coalesce(p.status,'available')='offline' or s.last_seen is null or s.last_seen<now()-interval '75 seconds' then 'offline'
 when coalesce(p.status,'available')<>'available' then p.status
 when s.active then 'available' else 'away' end)),'[]'::jsonb) into staff
 from employees e left join erp_chat_preferences p on p.employee_id=e.id
 left join lateral(select max(last_seen) last_seen,bool_or(active) filter(where last_seen>=now()-interval '75 seconds') active
 from erp_chat_sessions where employee_id=e.id) s on true
 where e.status='Active' and e.archived_at is null;
 select coalesce(jsonb_agg(distinct s.employee_id),'[]'::jsonb) into typing
 from erp_chat_sessions s join employees e on e.id=s.employee_id left join erp_chat_preferences p on p.employee_id=e.id
 where p_conversation is not null and s.typing_conversation=p_conversation and s.employee_id<>me
 and s.active and s.typing_until>now() and s.last_seen>=now()-interval '75 seconds'
 and coalesce(p.status,'available')<>'offline' and e.status='Active' and e.archived_at is null
 and exists(select 1 from erp_conversations c where c.id=p_conversation and
 ((c.kind='direct' and e.id in(c.person_a,c.person_b)) or(c.kind='project' and (e.access_tier in ('Admin','Accounts') or e.can_manage_all_projects or e.assigned_project=c.project))));
 return jsonb_build_object('staff',staff,'typing',typing,'own_status',coalesce((select status from erp_chat_preferences where employee_id=me),'available'));
end $$;

create or replace function public.erp_chat_inbox() returns jsonb
language sql stable security definer set search_path=public,pg_temp as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'kind',c.kind,'title',case when c.kind='project' then c.project else
 (select name from employees where id=case when c.person_a=current_employee_id() then c.person_b else c.person_a end) end,
 'peer_id',case when c.kind='direct' then case when c.person_a=current_employee_id() then c.person_b else c.person_a end end,
 'preview',(select left(body,100) from erp_messages where conversation_id=c.id order by seq desc limit 1),
 'updated_at',c.updated_at,'unread',(select count(*) from erp_messages m where m.conversation_id=c.id and m.sender_id<>current_employee_id()
 and m.seq>coalesce((select last_seq from erp_message_reads where conversation_id=c.id and employee_id=current_employee_id()),0))) order by c.updated_at desc),'[]'::jsonb)
 from erp_conversations c where erp_chat_allowed(c.id);
$$;
revoke all on function public.erp_chat_heartbeat(uuid,boolean,uuid,boolean,text),public.erp_chat_signals(uuid) from public,anon;
grant execute on function public.erp_chat_heartbeat(uuid,boolean,uuid,boolean,text),public.erp_chat_signals(uuid) to authenticated;
notify pgrst,'reload schema';
commit;
-- Verify setup (read only):
select to_regprocedure('public.erp_chat_heartbeat(uuid,boolean,uuid,boolean,text)') as heartbeat,
 to_regprocedure('public.erp_chat_signals(uuid)') as signals;
