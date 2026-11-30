-- Logistics metadata belongs to original request lines. No second expense or
-- payment record is created and existing row-access policies are unchanged.
begin;
alter table public.fund_request_items add column if not exists cost_basis jsonb;

create or replace function public.validate_logistics_cost_basis(b jsonb)
returns void language plpgsql set search_path=public as $$
declare service_day date;
begin
  if b is null then return; end if;
  if jsonb_typeof(b)<>'object' then raise exception 'Invalid logistics cost basis'; end if;
  if coalesce(b->>'treatment','') not in ('Incurred','Additional','Linked','Settlement','Estimate')
    then raise exception 'Select the logistics cost treatment'; end if;
  if b->>'treatment'<>'Settlement' and coalesce(b->>'component','') not in ('Diesel transport','Staff transport','Bike fuel')
    then raise exception 'Select the transport component'; end if;
  if coalesce(b->>'incurredDate','') !~ '^\d{4}-\d{2}-\d{2}$'
    then raise exception 'Enter the actual service date'; end if;
  service_day := (b->>'incurredDate')::date;
  if b->>'treatment'<>'Estimate' and service_day>(now() at time zone 'Africa/Lagos')::date
    then raise exception 'Future costs must be planned estimates'; end if;
  if b->>'treatment'='Linked' and coalesce(trim(b->>'sourceRef'),'')=''
    then raise exception 'Select the existing incurred cost'; end if;
  if b->>'treatment'='Additional' and (coalesce(trim(b->>'serviceRef'),'')='' or coalesce(trim(b->>'note'),'')='')
    then raise exception 'Additional trips require a reference and reason'; end if;
  if coalesce(trim(b->>'eventRef'),'')=''
    then raise exception 'Logistics event reference is missing'; end if;
end $$;

create or replace function public.guard_logistics_request_line()
returns trigger language plpgsql set search_path=public as $$
declare b jsonb:=new.cost_basis; p text;
begin
  perform public.validate_logistics_cost_basis(b);
  if b is null or b->>'treatment' not in ('Incurred','Additional') then return new; end if;
  select project into p from public.fund_requests where id=new.fund_request_id;
  -- Optional project remains allowed; it cannot affect a project's profit yet.
  if coalesce(trim(p),'')='' then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended(p||'|'||(b->>'incurredDate')||'|'||(b->>'component'),0));
  if exists(
    select 1 from public.fund_request_items i join public.fund_requests r on r.id=i.fund_request_id
    where i.id is distinct from new.id and r.project=p
      and i.cost_basis->>'component'=b->>'component'
      and i.cost_basis->>'incurredDate'=b->>'incurredDate'
      and i.cost_basis->>'treatment' in ('Incurred','Additional')
      and (i.fund_request_id<>new.fund_request_id or i.cost_basis->>'eventRef' is distinct from b->>'eventRef')
      and (b->>'treatment'='Incurred' or
        (lower(trim(coalesce(i.cost_basis->>'serviceRef','')))=lower(trim(coalesce(b->>'serviceRef','')))
         and coalesce(trim(b->>'serviceRef'),'')<>''))
  ) then
    raise exception 'Transport cost already recorded for this project, day and component. Link the existing cost, or identify a separate additional trip.';
  end if;
  return new;
end $$;
drop trigger if exists guard_logistics_request_line on public.fund_request_items;
create trigger guard_logistics_request_line before insert or update of cost_basis on public.fund_request_items
for each row execute function public.guard_logistics_request_line();

create or replace function public.guard_workflow_logistics_basis()
returns trigger language plpgsql set search_path=public as $$
declare b jsonb;
begin
  if new.kind<>'Cost' or not(new.data ? 'costTreatment') or
    new.data->>'category' not in ('Diesel transport','Worker transport','Bike fuel') then return new; end if;
  b:=jsonb_build_object('component',case when new.data->>'category'='Worker transport' then 'Staff transport' else new.data->>'category' end,
    'treatment',new.data->>'costTreatment','incurredDate',new.data->>'incurredDate','eventRef',new.id,
    'sourceRef',new.data->>'sourceRef','serviceRef',new.data->>'serviceRef','note',new.data->>'reconciliationNote');
  perform public.validate_logistics_cost_basis(b);
  if new.data->>'incurredTo' is not null and new.data->>'incurredTo'<>new.data->>'incurredDate'
    then raise exception 'Transport requires one service date per line; use dated fund-request lines for several days'; end if;
  return new;
end $$;
drop trigger if exists guard_workflow_logistics_basis on public.fuel_workflows;
create trigger guard_workflow_logistics_basis before insert or update of data on public.fuel_workflows
for each row execute function public.guard_workflow_logistics_basis();
notify pgrst,'reload schema';
commit;
