-- Recruitment for Emagrims. Run this whole script once in the Supabase SQL editor.
-- No existing ERP records, employee accounts or historical financial data are changed.
begin;
create table if not exists public.recruitment_vacancies (
 id text primary key, slug text not null unique, title text not null,
 location text not null, minimum_years numeric not null default 5 check(minimum_years>=0),
 is_open boolean not null default true, created_at timestamptz not null default now()
);
create table if not exists public.recruitment_applications (
 id uuid primary key default gen_random_uuid(), vacancy_id text not null references public.recruitment_vacancies(id),
 reference text not null unique, full_name text not null, email text not null, phone text not null,
 location text not null, qualification text not null check(qualification in ('Degree','HND','Other')),
 years_experience numeric not null check(years_experience between 0 and 80), details jsonb not null,
 referees jsonb not null, documents jsonb not null, consent boolean not null check(consent),
 upload_token uuid not null default gen_random_uuid(), upload_expires_at timestamptz not null default now()+interval '2 hours',
 cv_path text not null, cover_letter_path text not null, photo_path text not null,
 status text not null default 'Draft' check(status in ('Draft','Received','Under review','Shortlisted','Interview','Offer','Hired','Rejected','Withdrawn')),
 submitted_at timestamptz, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 version integer not null default 0, interview_at timestamptz, review_score numeric check(review_score between 0 and 100),
 unique(vacancy_id,email)
);
create table if not exists public.recruitment_reviews (
 id uuid primary key default gen_random_uuid(), application_id uuid not null references public.recruitment_applications(id),
 reviewer_id text not null, from_status text not null, to_status text not null, note text not null,
 interview_at timestamptz, review_score numeric, created_at timestamptz not null default now()
);
create index if not exists recruitment_application_stage on public.recruitment_applications(vacancy_id,status,submitted_at desc);
create index if not exists recruitment_review_application on public.recruitment_reviews(application_id,created_at);
alter table public.recruitment_vacancies enable row level security;
alter table public.recruitment_applications enable row level security;
alter table public.recruitment_reviews enable row level security;

create or replace function public.can_manage_recruitment() returns boolean
language sql stable security definer set search_path=public as $$
 select exists(select 1 from public.employees e where e.auth_user_id=auth.uid()
  and e.id in ('EMP-26','EMP-27','EMP-28') and e.status='Active');
$$;
revoke all on function public.can_manage_recruitment() from public;
grant execute on function public.can_manage_recruitment() to anon,authenticated;
revoke all on public.recruitment_vacancies,public.recruitment_applications,public.recruitment_reviews from anon,authenticated;
grant select on public.recruitment_vacancies,public.recruitment_applications,public.recruitment_reviews to authenticated;
drop policy if exists recruitment_vacancy_review on public.recruitment_vacancies;
create policy recruitment_vacancy_review on public.recruitment_vacancies for select to authenticated using(public.can_manage_recruitment());
drop policy if exists recruitment_application_review on public.recruitment_applications;
create policy recruitment_application_review on public.recruitment_applications for select to authenticated using(public.can_manage_recruitment());
drop policy if exists recruitment_history_review on public.recruitment_reviews;
create policy recruitment_history_review on public.recruitment_reviews for select to authenticated using(public.can_manage_recruitment());

insert into public.recruitment_vacancies(id,slug,title,location,minimum_years)
 values('maintenance-manager-202612','maintenance-manager','Maintenance Manager','Nigeria (Field Operations)',5)
 on conflict(id) do nothing;

create or replace function public.recruitment_open_vacancies()
returns table(id text,slug text,title text,location text,minimum_years numeric)
language sql stable security definer set search_path=public as $$
 select v.id,v.slug,v.title,v.location,v.minimum_years from public.recruitment_vacancies v where v.is_open order by v.created_at desc;
$$;

create or replace function public.recruitment_begin_application(p_vacancy text,p_payload jsonb)
returns jsonb language plpgsql security definer set search_path=public,storage as $$
declare
 a public.recruitment_applications; j public.recruitment_vacancies; r jsonb; doc jsonb; kind text; ext text;
 em text:=lower(trim(p_payload->>'email')); mail_rx text:='^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$';
 refs jsonb:=p_payload->'referees'; d jsonb:=p_payload->'details'; docs jsonb:=p_payload->'documents';
 ap_id uuid:=gen_random_uuid(); token uuid:=gen_random_uuid(); paths jsonb:='{}'; size_limit integer;
 ref_emails text[]:='{}';
begin
 if p_payload is null or octet_length(p_payload::text)>24000 then raise exception 'Application is too large or missing.';end if;
 if coalesce(trim(p_payload->>'website'),'')<>'' then raise exception 'Submission unavailable.';end if;
 select * into j from public.recruitment_vacancies where id=p_vacancy and is_open for share;
 if not found then raise exception 'This vacancy is closed.';end if;
 if jsonb_typeof(p_payload->'consent') is distinct from 'boolean' or p_payload->>'consent'<>'true' then raise exception 'Consent is required.';end if;
 if em is null or length(em)>254 or em !~ mail_rx then raise exception 'Enter a valid email.';end if;
 if length(trim(coalesce(p_payload->>'full_name',''))) not between 3 and 160
 or length(trim(coalesce(p_payload->>'phone',''))) not between 7 and 30
 or length(trim(coalesce(p_payload->>'location',''))) not between 2 and 160 then raise exception 'Complete your name, phone and current location.';end if;
 if coalesce(p_payload->>'qualification','') not in ('Degree','HND','Other') then raise exception 'Choose a qualification.';end if;
 if jsonb_typeof(p_payload->'years_experience') is distinct from 'number'
 or (p_payload->>'years_experience')::numeric not between 0 and 80 then raise exception 'Enter valid experience years.';end if;
 if jsonb_typeof(d) is distinct from 'object' then raise exception 'Complete your experience details.';end if;
 foreach kind in array array['qualification_relevant','heavy_equipment','diesel','hydraulics','mechanical','field_ready'] loop
  if jsonb_typeof(d->kind) is distinct from 'boolean' then raise exception 'Answer each experience question.';end if;
 end loop;
 if length(trim(coalesce(d->>'discipline',''))) not between 2 and 160
 or length(trim(coalesce(d->>'experience_summary',''))) not between 30 and 4000
 or jsonb_typeof(d->'notice_days') is distinct from 'number'
 or (d->>'notice_days')::numeric not between 0 and 365 then raise exception 'Complete discipline, experience summary and availability.';end if;
 if jsonb_typeof(refs) is distinct from 'array' then raise exception 'Provide two referees.';end if;
 if jsonb_array_length(refs)<>2 then raise exception 'Provide two referees.';end if;
 for r in select value from jsonb_array_elements(refs) loop
  if jsonb_typeof(r) is distinct from 'object' then raise exception 'Complete both referees.';end if;
  foreach kind in array array['full_name','organisation','relationship','phone','email'] loop
   if length(trim(coalesce(r->>kind,''))) not between 2 and 254 then raise exception 'Complete all referee details.';end if;
  end loop;
  if length(r->>'phone') not between 7 and 30 or lower(trim(r->>'email')) !~ mail_rx
   or lower(trim(r->>'email'))=em or lower(trim(r->>'email'))=any(ref_emails) then raise exception 'Provide two different referees with valid contact details. You cannot be your own referee.';end if;
  ref_emails:=array_append(ref_emails,lower(trim(r->>'email')));
 end loop;
 if jsonb_typeof(docs) is distinct from 'object' then raise exception 'Three documents are required.';end if;
 foreach kind in array array['cv','cover_letter','photo'] loop
  doc:=docs->kind;ext:=doc->>'extension';size_limit:=case when kind='photo' then 2097152 else 5242880 end;
  if jsonb_typeof(doc) is distinct from 'object' or jsonb_typeof(doc->'size') is distinct from 'number'
   or (doc->>'size')::numeric not between 1 and size_limit or length(coalesce(doc->>'name','')) not between 1 and 255 then raise exception 'Choose a valid %, within the file-size limit.',kind;end if;
  if coalesce(doc->>'type','') not in ('application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document','image/jpeg','image/png') then raise exception 'Choose a supported document type.';end if;
  if kind='photo' then
   if ext is null or not ((ext in ('jpg','jpeg') and doc->>'type'='image/jpeg') or (ext='png' and doc->>'type'='image/png')) then raise exception 'Use JPG or PNG for the photograph.';end if;
  elsif ext is null or not ((ext='pdf' and doc->>'type'='application/pdf') or (ext='docx' and doc->>'type'='application/vnd.openxmlformats-officedocument.wordprocessingml.document')) then raise exception 'Use PDF or DOCX for the CV and cover letter.';end if;
  paths:=paths||jsonb_build_object(kind,ap_id::text||'/'||token::text||'/'||kind||'.'||ext);
 end loop;
 -- Serialize same-email submissions. One submitted application per vacancy; an expired draft may be retried.
 perform pg_advisory_xact_lock(hashtextextended(p_vacancy||':'||em,0));
 select * into a from public.recruitment_applications where vacancy_id=p_vacancy and email=em for update;
 if found then
  if a.submitted_at is not null then raise exception 'An application for this email and vacancy has already been received. Please contact HR quoting your reference.';end if;
  if a.upload_expires_at>now() then raise exception 'An upload is already in progress for this email. Retry from the same tab, or contact HR if it cannot be completed.';end if;
  -- Retain the original draft id/reference; old upload objects become inaccessible to anonymous callers.
  ap_id:=a.id; paths:='{}';
  foreach kind in array array['cv','cover_letter','photo'] loop paths:=paths||jsonb_build_object(kind,ap_id::text||'/'||token::text||'/'||kind||'.'||(docs->kind->>'extension'));end loop;
  update public.recruitment_applications set full_name=trim(p_payload->>'full_name'),phone=trim(p_payload->>'phone'),location=trim(p_payload->>'location'),
   qualification=p_payload->>'qualification',years_experience=(p_payload->>'years_experience')::numeric,details=d,referees=refs,documents=docs,
   upload_token=token,upload_expires_at=now()+interval '2 hours',cv_path=paths->>'cv',cover_letter_path=paths->>'cover_letter',photo_path=paths->>'photo',updated_at=now()
   where id=ap_id returning * into a;
 else
  if (select count(*) from public.recruitment_applications where created_at>now()-interval '1 hour')>=200 then raise exception 'The application service is busy. Please try again later or contact HR.';end if;
  insert into public.recruitment_applications(id,vacancy_id,reference,full_name,email,phone,location,qualification,years_experience,details,referees,documents,consent,upload_token,cv_path,cover_letter_path,photo_path)
  values(ap_id,p_vacancy,'EMA-'||upper(replace(ap_id::text,'-','')),trim(p_payload->>'full_name'),em,trim(p_payload->>'phone'),trim(p_payload->>'location'),p_payload->>'qualification',(p_payload->>'years_experience')::numeric,d,refs,docs,true,token,paths->>'cv',paths->>'cover_letter',paths->>'photo') returning * into a;
 end if;
 return jsonb_build_object('id',a.id,'reference',a.reference,'upload_token',a.upload_token,'expires_at',a.upload_expires_at,'paths',paths);
end;$$;

create or replace function public.recruitment_upload_allowed(p_name text) returns boolean
language sql stable security definer set search_path=public as $$
 select exists(select 1 from public.recruitment_applications a join public.recruitment_vacancies j on j.id=a.vacancy_id
  where a.status='Draft' and a.submitted_at is null and a.upload_expires_at>now() and j.is_open
  and p_name in(a.cv_path,a.cover_letter_path,a.photo_path));
$$;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values('recruitment-documents','recruitment-documents',false,5242880,array['application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document','image/jpeg','image/png'])
 on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;
drop policy if exists recruitment_private_upload on storage.objects;
create policy recruitment_private_upload on storage.objects for insert to anon,authenticated
 with check(bucket_id='recruitment-documents' and public.recruitment_upload_allowed(name));
drop policy if exists recruitment_private_read on storage.objects;
create policy recruitment_private_read on storage.objects for select to authenticated
 using(bucket_id='recruitment-documents' and public.can_manage_recruitment());
-- Restrictive guards also protect this bucket if older, broad storage policies exist.
drop policy if exists recruitment_storage_read_guard on storage.objects;
create policy recruitment_storage_read_guard on storage.objects as restrictive for select to anon,authenticated
 using(bucket_id<>'recruitment-documents' or public.can_manage_recruitment());
drop policy if exists recruitment_storage_insert_guard on storage.objects;
create policy recruitment_storage_insert_guard on storage.objects as restrictive for insert to anon,authenticated
 with check(bucket_id<>'recruitment-documents' or public.recruitment_upload_allowed(name));
drop policy if exists recruitment_storage_update_guard on storage.objects;
create policy recruitment_storage_update_guard on storage.objects as restrictive for update to anon,authenticated
 using(bucket_id<>'recruitment-documents') with check(bucket_id<>'recruitment-documents');
drop policy if exists recruitment_storage_delete_guard on storage.objects;
create policy recruitment_storage_delete_guard on storage.objects as restrictive for delete to anon,authenticated
 using(bucket_id<>'recruitment-documents');
-- No anonymous SELECT/UPDATE/DELETE and no public download URLs are provided.

create or replace function public.recruitment_finish_application(p_id uuid,p_token uuid)
returns jsonb language plpgsql security definer set search_path=public,storage as $$
declare a public.recruitment_applications;kind text;path text;obj storage.objects;doc jsonb;limit_size integer;
begin
 select * into a from public.recruitment_applications where id=p_id and upload_token=p_token for update;
 if not found then raise exception 'Invalid application upload session.';end if;
 if a.submitted_at is not null then return jsonb_build_object('reference',a.reference);end if;
 if a.upload_expires_at<=now() then raise exception 'Upload session expired. Please start again or contact HR.';end if;
 if not exists(select 1 from public.recruitment_vacancies where id=a.vacancy_id and is_open) then raise exception 'This vacancy is closed.';end if;
 foreach kind in array array['cv','cover_letter','photo'] loop
  path:=case kind when 'cv' then a.cv_path when 'cover_letter' then a.cover_letter_path else a.photo_path end;
  doc:=a.documents->kind;limit_size:=case when kind='photo' then 2097152 else 5242880 end;
  select * into obj from storage.objects where bucket_id='recruitment-documents' and name=path;
  if not found then raise exception 'The % upload is missing. Retry your submission.',kind;end if;
  if coalesce((obj.metadata->>'size')::numeric,0) not between 1 and limit_size
   or coalesce(obj.metadata->>'mimetype','')<>doc->>'type'
   or (obj.metadata->>'size')::numeric<>(doc->>'size')::numeric then raise exception 'The % upload does not match the selected document or file limits.',kind;end if;
 end loop;
 update public.recruitment_applications set status='Received',submitted_at=now(),updated_at=now(),version=version+1 where id=a.id;
 return jsonb_build_object('reference',a.reference);
end;$$;

create or replace function public.recruitment_review_application(p_id uuid,p_version integer,p_status text,p_note text,p_interview_at timestamptz default null,p_score numeric default null)
returns void language plpgsql security definer set search_path=public as $$
declare a public.recruitment_applications; actor text;
begin
 if not public.can_manage_recruitment() then raise exception 'Recruitment access is restricted to HR and authorised management.';end if;
 if p_status is null or p_status not in('Received','Under review','Shortlisted','Interview','Offer','Hired','Rejected','Withdrawn') then raise exception 'Choose a valid application stage.';end if;
 if length(trim(coalesce(p_note,''))) not between 3 and 4000 then raise exception 'Record a review note or reason (3–4000 characters).';end if;
 if p_status='Interview' and p_interview_at is null then raise exception 'Set an interview date and time.';end if;
 if p_score is not null and p_score not between 0 and 100 then raise exception 'Score must be from 0 to 100.';end if;
 select * into a from public.recruitment_applications where id=p_id and submitted_at is not null for update;
 if not found then raise exception 'Submitted application not found.';end if;
 if a.version is distinct from p_version then raise exception 'Another reviewer changed this application. Refresh and review the latest record.';end if;
 select id into actor from public.employees where auth_user_id=auth.uid() limit 1;
 insert into public.recruitment_reviews(application_id,reviewer_id,from_status,to_status,note,interview_at,review_score)
 values(a.id,actor,a.status,p_status,trim(p_note),p_interview_at,p_score);
 update public.recruitment_applications set status=p_status,interview_at=p_interview_at,review_score=p_score,updated_at=now(),version=version+1 where id=a.id;
end;$$;
create or replace function public.recruitment_set_vacancy_open(p_id text,p_open boolean) returns void
language plpgsql security definer set search_path=public as $$
begin
 if not public.can_manage_recruitment() then raise exception 'Recruitment access is restricted.';end if;
 if p_open is null then raise exception 'Choose open or closed.';end if;
 update public.recruitment_vacancies set is_open=p_open where id=p_id;
 if not found then raise exception 'Vacancy not found.';end if;
end;$$;

revoke all on function public.recruitment_open_vacancies() from public;
revoke all on function public.recruitment_begin_application(text,jsonb) from public;
revoke all on function public.recruitment_upload_allowed(text) from public;
revoke all on function public.recruitment_finish_application(uuid,uuid) from public;
revoke all on function public.recruitment_review_application(uuid,integer,text,text,timestamptz,numeric) from public;
revoke all on function public.recruitment_set_vacancy_open(text,boolean) from public;
grant execute on function public.recruitment_open_vacancies(),public.recruitment_begin_application(text,jsonb),public.recruitment_upload_allowed(text),public.recruitment_finish_application(uuid,uuid) to anon,authenticated;
grant execute on function public.recruitment_review_application(uuid,integer,text,text,timestamptz,numeric),public.recruitment_set_vacancy_open(text,boolean) to authenticated;
commit;
-- Verification: private bucket, three RLS-protected tables, one vacancy.
select id,title,is_open from public.recruitment_vacancies;
select id,public as publicly_accessible from storage.buckets where id='recruitment-documents';
