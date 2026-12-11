-- Run once in Supabase SQL Editor. Keeps existing access and duplicate guards.
BEGIN;
create or replace function public.validate_logistics_cost_basis(b jsonb)
returns void language plpgsql set search_path=public as $$
declare service_day date;
begin
  if b is null then return; end if;
  if jsonb_typeof(b)<>'object' then raise exception 'Invalid logistics cost basis'; end if;
  if coalesce(b->>'treatment','') not in ('Incurred','Additional','Linked','Settlement','Estimate')
    then raise exception 'Select the logistics cost treatment'; end if;
  if b->>'treatment'<>'Settlement' and coalesce(b->>'component','') not in ('Diesel transport','Staff transport','Bike fuel','Vehicle repairs / servicing','Hotel / accommodation','Other logistics')
    then raise exception 'Choose what this logistics item is for'; end if;
  if coalesce(b->>'incurredDate','') !~ '^\d{4}-\d{2}-\d{2}$'
    then raise exception 'Enter the actual service date'; end if;
  service_day := (b->>'incurredDate')::date;
  if b->>'treatment'<>'Estimate' and service_day>(now() at time zone 'Africa/Lagos')::date
    then raise exception 'Future costs must be planned estimates'; end if;
  if b->>'treatment'='Linked' and coalesce(trim(b->>'sourceRef'),'')=''
    then raise exception 'Select the existing incurred cost'; end if;
  if b->>'treatment'='Additional' and (coalesce(trim(b->>'serviceRef'),'')='' or coalesce(trim(b->>'note'),'')='')
    then raise exception 'Additional trips require a reference and reason'; end if;
  if b->>'component'='Other logistics' and coalesce(trim(b->>'note'),'')='' then raise exception 'Describe the other logistics cost'; end if;
  if coalesce(trim(b->>'eventRef'),'')=''
    then raise exception 'Logistics event reference is missing'; end if;
end $$;


COMMIT;
