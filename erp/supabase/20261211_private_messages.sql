-- Private work conversations. No existing ERP data permissions are broadened.
begin;
create table if not exists public.erp_conversations (
 id uuid primary key default gen_random_uuid(),
 kind text not null check(kind in ('direct','project')),
 person_a text references public.employees(id), person_b text references public.employees(id),
 project text references public.projects(name), next_seq bigint not null default 0,
 updated_at timestamptz not null default now(),
 check((kind='direct' and person_a is not null and person_b is not null and person_a<person_b and project is null)
    or (kind='project' and project is not null and person_a is null and person_b is null)),
 unique(person_a,person_b), unique(project)
);
create table if not exists public.erp_messages (
 id uuid primary key, conversation_id uuid not null references public.erp_conversations(id),
 seq bigint not null, sender_id text not null references public.employees(id),
 body text not null check(length(btrim(body)) between 1 and 4000),
 record_path text not null default '' check(length(record_path)<=500),
 created_at timestamptz not null default now(), unique(conversation_id,seq)
);
create table if not exists public.erp_message_reads (
 conversation_id uuid not null references public.erp_conversations(id),
 employee_id text not null references public.employees(id),
 last_seq bigint not null default 0, primary key(conversation_id,employee_id)
);
create index if not exists erp_messages_thread on public.erp_messages(conversation_id,seq desc);

create or replace function public.erp_chat_project_allowed(p_project text) returns boolean
language sql stable security definer set search_path=public,pg_temp as $$
 select exists(select 1 from employees e where e.id=current_employee_id() and e.status='Active' and e.archived_at is null
  and (e.access_tier in ('Admin','Accounts') or e.can_manage_all_projects or nullif(e.assigned_project,'')=p_project));
$$;
create or replace function public.erp_chat_allowed(p_id uuid) returns boolean
language sql stable security definer set search_path=public,pg_temp as $$
 select exists(select 1 from erp_conversations c join employees e on e.id=current_employee_id()
 where c.id=p_id and e.status='Active' and e.archived_at is null and
 ((c.kind='direct' and e.id in(c.person_a,c.person_b)) or(c.kind='project' and erp_chat_project_allowed(c.project))));
$$;
alter table public.erp_conversations enable row level security;
alter table public.erp_messages enable row level security;
alter table public.erp_message_reads enable row level security;
revoke all on public.erp_conversations,public.erp_messages,public.erp_message_reads from public,anon,authenticated;
grant select on public.erp_conversations,public.erp_messages,public.erp_message_reads to authenticated;
create policy chat_conversation_read on public.erp_conversations for select to authenticated using(erp_chat_allowed(id));
create policy chat_message_read on public.erp_messages for select to authenticated using(erp_chat_allowed(conversation_id));
create policy chat_receipt_read on public.erp_message_reads for select to authenticated using(erp_chat_allowed(conversation_id));

create or replace function public.erp_chat_directory() returns jsonb
language sql stable security definer set search_path=public,pg_temp as $$
 select case when exists(select 1 from employees where id=current_employee_id() and archived_at is null) then
 jsonb_build_object('staff',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name) order by name)
 from employees where status='Active' and archived_at is null),'[]'::jsonb),
 'projects',coalesce((select jsonb_agg(name order by name) from projects where erp_chat_project_allowed(name)),'[]'::jsonb))
 else jsonb_build_object('staff','[]'::jsonb,'projects','[]'::jsonb) end;
$$;
create or replace function public.erp_chat_open(p_person text default null,p_project text default null) returns uuid
language plpgsql security definer set search_path=public,pg_temp as $$
declare me text:=current_employee_id(); result uuid; a text; b text;
begin
 if me is null or not exists(select 1 from employees where id=me and archived_at is null) then raise exception 'Sign in with an active staff account.';end if;
 if (p_person is null)=(p_project is null) then raise exception 'Choose one person or project.';end if;
 if p_person is not null then
  if p_person=me or not exists(select 1 from employees where id=p_person and status='Active' and archived_at is null) then raise exception 'Choose an active colleague.';end if;
  a:=least(me,p_person);b:=greatest(me,p_person);
  insert into erp_conversations(kind,person_a,person_b) values('direct',a,b) on conflict(person_a,person_b) do nothing;
  select id into result from erp_conversations where person_a=a and person_b=b;
 else
  if not erp_chat_project_allowed(p_project) then raise exception 'This project is not assigned to you.';end if;
  insert into erp_conversations(kind,project) values('project',p_project) on conflict(project) do nothing;
  select id into result from erp_conversations where project=p_project;
 end if;
 return result;
end $$;
create or replace function public.erp_chat_send(p_conversation uuid,p_id uuid,p_body text,p_record_path text default '') returns uuid
language plpgsql security definer set search_path=public,pg_temp as $$
declare me text:=current_employee_id(); n bigint; existing erp_messages; recipient text; c erp_conversations;
begin
 if not erp_chat_allowed(p_conversation) then raise exception 'You cannot message this conversation.';end if;
 if length(btrim(coalesce(p_body,''))) not between 1 and 4000 then raise exception 'Enter a message of up to 4,000 characters.';end if;
 if p_record_path is null or length(p_record_path)>500 or (p_record_path<>'' and
  p_record_path !~ '^#/(fundRequests|operations|dailyDashboard|dailyStatus|dozerIssues|resourceManagement|projects|actionCenter)(\?[A-Za-z0-9%&=+_.~-]*)?$') then raise exception 'Use a supported ERP record link.';end if;
 -- Serialise each thread; retries reuse the same UUID and cannot duplicate a message.
 select * into c from erp_conversations where id=p_conversation for update;
 select * into existing from erp_messages where id=p_id;
 if found then
  if existing.sender_id=me and existing.conversation_id=p_conversation and existing.body=btrim(p_body) and existing.record_path=p_record_path then return p_id;end if;
  raise exception 'Message identifier already used.';
 end if;
 if (select count(*) from erp_messages where sender_id=me and created_at>now()-interval '1 minute')>=30 then raise exception 'Please wait a moment before sending more messages.';end if;
 update erp_conversations set next_seq=next_seq+1,updated_at=now() where id=p_conversation returning next_seq into n;
 insert into erp_messages(id,conversation_id,seq,sender_id,body,record_path) values(p_id,p_conversation,n,me,btrim(p_body),p_record_path);
 -- Generic alert only: private message text is never copied into notifications.
 for recipient in select e.id from employees e where e.id<>me and e.status='Active' and e.archived_at is null and
  ((c.kind='direct' and e.id in(c.person_a,c.person_b)) or(c.kind='project' and (e.access_tier in ('Admin','Accounts') or e.can_manage_all_projects or e.assigned_project=c.project)))
 loop
  insert into erp_notifications(recipient_id,event_key,title,message,target_path)
  values(recipient,'chat:'||p_conversation,'New ERP message','Open Messages to read your work conversation.','#/messages?conversation='||p_conversation)
  on conflict(recipient_id,event_key) do update set read_at=null,created_at=now();
 end loop;
 return p_id;
end $$;
create or replace function public.erp_chat_read(p_conversation uuid,p_last_seq bigint) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if not erp_chat_allowed(p_conversation) then raise exception 'Conversation unavailable.';end if;
 insert into erp_message_reads(conversation_id,employee_id,last_seq)
 select p_conversation,current_employee_id(),least(greatest(0,p_last_seq),next_seq) from erp_conversations where id=p_conversation
 on conflict(conversation_id,employee_id) do update set last_seq=greatest(erp_message_reads.last_seq,excluded.last_seq);
 update erp_notifications set read_at=now() where recipient_id=current_employee_id() and event_key='chat:'||p_conversation
 and not exists(select 1 from erp_messages where conversation_id=p_conversation and seq>p_last_seq and sender_id<>current_employee_id());
end $$;
create or replace function public.erp_chat_inbox() returns jsonb
language sql stable security definer set search_path=public,pg_temp as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'kind',c.kind,'title',case when c.kind='project' then c.project else
 (select name from employees where id=case when c.person_a=current_employee_id() then c.person_b else c.person_a end) end,
 'updated_at',c.updated_at,'unread',(select count(*) from erp_messages m where m.conversation_id=c.id and m.sender_id<>current_employee_id()
 and m.seq>coalesce((select last_seq from erp_message_reads where conversation_id=c.id and employee_id=current_employee_id()),0))) order by c.updated_at desc),'[]'::jsonb)
 from erp_conversations c where erp_chat_allowed(c.id);
$$;
revoke all on function public.erp_chat_project_allowed(text),public.erp_chat_allowed(uuid),public.erp_chat_directory(),public.erp_chat_open(text,text),public.erp_chat_send(uuid,uuid,text,text),public.erp_chat_read(uuid,bigint),public.erp_chat_inbox() from public,anon;
grant execute on function public.erp_chat_project_allowed(text),public.erp_chat_allowed(uuid),public.erp_chat_directory(),public.erp_chat_open(text,text),public.erp_chat_send(uuid,uuid,text,text),public.erp_chat_read(uuid,bigint),public.erp_chat_inbox() to authenticated;
notify pgrst,'reload schema';
commit;
