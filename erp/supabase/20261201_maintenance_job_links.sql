-- Emagrims maintenance traceability. Run once in the production SQL Editor.
-- Links existing records; creates no purchase, payment, stock movement or expense.
begin;
alter table public.maintenance_logs add column if not exists completed_date date;
create table if not exists public.maintenance_job_links (
 id text primary key,
 job_id text not null references public.maintenance_logs(id) on delete restrict,
 source_collection text not null check (source_collection in ('fundRequests','purchaseOrders','expenses','dozerPartWithdrawals','inventoryWithdrawals','maintenanceLogs')),
 source_id text not null,
 line_index integer not null default 0 check(line_index>=0),
 component text not null check(component in ('Parts','Oil / lubricant','Labour / workmanship','Transport','Other')),
 stage text not null check(stage in ('Requested','Received','Issued','Installed / used','Service completed','Reference')),
 event_date date not null,
 quantity numeric check(quantity>0),
 unit text,
 allocation_amount numeric check(allocation_amount>=0),
 notes text not null default '',
 source_snapshot jsonb not null default '{}'::jsonb,
 active boolean not null default true,
 created_by uuid not null default auth.uid(),
 updated_by uuid not null default auth.uid(),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create unique index if not exists maintenance_job_link_active_source on public.maintenance_job_links(job_id,source_collection,source_id,line_index) where active;
create index if not exists maintenance_job_link_source on public.maintenance_job_links(source_collection,source_id,line_index) where active;
create table if not exists public.maintenance_job_link_audit (
 event_id bigint generated always as identity primary key,
 link_id text not null, actor uuid, action text not null,
 happened_at timestamptz not null default now(), before_record jsonb, after_record jsonb
);
create or replace function public.can_manage_maintenance_links()
returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
 select exists(select 1 from public.employees e where e.auth_user_id=auth.uid()
  and e.access_tier in ('Admin','Accounts') and e.archived_at is null
  and coalesce(e.status,'Active')<>'Disengaged');
$$;
revoke all on function public.can_manage_maintenance_links() from public;
grant execute on function public.can_manage_maintenance_links() to authenticated;
alter table public.maintenance_job_links enable row level security;
alter table public.maintenance_job_link_audit enable row level security;
drop policy if exists maintenance_links_read on public.maintenance_job_links;
create policy maintenance_links_read on public.maintenance_job_links for select to authenticated using(public.can_manage_maintenance_links());
drop policy if exists maintenance_links_insert on public.maintenance_job_links;
create policy maintenance_links_insert on public.maintenance_job_links for insert to authenticated with check(public.can_manage_maintenance_links());
drop policy if exists maintenance_links_update on public.maintenance_job_links;
create policy maintenance_links_update on public.maintenance_job_links for update to authenticated using(public.can_manage_maintenance_links()) with check(public.can_manage_maintenance_links());
drop policy if exists maintenance_links_audit_read on public.maintenance_job_link_audit;
create policy maintenance_links_audit_read on public.maintenance_job_link_audit for select to authenticated using(public.can_manage_maintenance_links());
revoke all on public.maintenance_job_links,public.maintenance_job_link_audit from anon,authenticated;
grant select,insert,update on public.maintenance_job_links to authenticated;
grant select on public.maintenance_job_link_audit to authenticated;

-- Invoker scope: the linked source must itself be readable under existing RLS.
create or replace function public.maintenance_source_snapshot(collection text,record_id text,item_index integer)
returns jsonb language plpgsql set search_path=pg_catalog,public as $$
declare r jsonb; i jsonb; tbl text; child_tbl text; fk text;
begin
 case collection
 when 'fundRequests' then tbl:='fund_requests';child_tbl:='fund_request_items';fk:='fund_request_id';
 when 'purchaseOrders' then tbl:='purchase_orders';child_tbl:='purchase_order_items';fk:='purchase_order_id';
 when 'expenses' then tbl:='expenses';
 when 'dozerPartWithdrawals' then tbl:='dozer_part_withdrawals';
 when 'inventoryWithdrawals' then tbl:='inventory_withdrawals';
 when 'maintenanceLogs' then tbl:='maintenance_logs';
 else raise exception 'Unsupported maintenance source';
 end case;
 execute format('select to_jsonb(t) from public.%I t where id=$1',tbl) into r using record_id;
 if r is null then raise exception 'Source record missing or not accessible';end if;
 if child_tbl is not null then
  execute format('select to_jsonb(t) from public.%I t where %I=$1 order by sort_order,id offset $2 limit 1',child_tbl,fk)
   into i using record_id,item_index;
  if i is null then raise exception 'Source line missing';end if;
 else
  if item_index<>0 then raise exception 'Invalid source line';end if;
  i:=r;
 end if;
 return jsonb_build_object(
  'date',r->>'date','description',coalesce(i->>'description',i->>'part_name',i->>'item_name',''),
  'quantity',coalesce(i->'quantity',i->'qty'),
  'unit',i->>'unit','amount',case when collection='purchaseOrders' then to_jsonb((i->>'qty')::numeric*(i->>'price')::numeric) else i->'amount' end,
  'equipment',r->>'equipment','project',coalesce(r->>'project',r->>'site_name'),'status',r->>'status');
end $$;
revoke all on function public.maintenance_source_snapshot(text,text,integer) from public;
grant execute on function public.maintenance_source_snapshot(text,text,integer) to authenticated;

create or replace function public.guard_maintenance_job_link()
returns trigger language plpgsql set search_path=pg_catalog,public as $$
declare snap jsonb; total_amount numeric;total_qty numeric; allocated numeric; qty_allocated numeric; job_equipment text;src_equipment text;
begin
 if not public.can_manage_maintenance_links() then raise exception 'Admin or Accounts access required';end if;
 if tg_op='UPDATE' then
  if new.job_id<>old.job_id or new.source_collection<>old.source_collection or new.source_id<>old.source_id or new.line_index<>old.line_index then
   raise exception 'Unlink the old source before selecting a different source';
  end if;
  new.created_by:=old.created_by;new.created_at:=old.created_at;
  if not old.active and new.active then raise exception 'Create a new reviewed link instead of restoring an archived link';end if;
 else new.created_by:=auth.uid();new.created_at:=now();end if;
 new.updated_by:=auth.uid();new.updated_at:=clock_timestamp();
 if not new.active then
  if btrim(new.notes)='' then raise exception 'Enter the reason for unlinking';end if;
  if tg_op='UPDATE' then new.source_snapshot:=old.source_snapshot;end if;
  return new;
 end if;
 select equipment into job_equipment from public.maintenance_logs where id=new.job_id;
 if job_equipment is null then raise exception 'Select an accessible maintenance job';end if;
 if new.source_collection='maintenanceLogs' and new.source_id=new.job_id then raise exception 'The job already contains its own service log';end if;
 snap:=public.maintenance_source_snapshot(new.source_collection,new.source_id,new.line_index);
 if tg_op='UPDATE' and (old.source_snapshot - 'status') is distinct from (snap - 'status') then raise exception 'Source changed. Review it and replace the old link; history is retained.';end if;
 if tg_op='INSERT' and new.source_snapshot<>'{}'::jsonb and (new.source_snapshot-'status') is distinct from (snap-'status') then raise exception 'Selected source changed. Refresh and select the source again';end if;
 new.source_snapshot:=snap;
 src_equipment:=snap->>'equipment';
 if new.source_collection in ('dozerPartWithdrawals','inventoryWithdrawals','maintenanceLogs')
  and coalesce(src_equipment,'')<>job_equipment then raise exception 'Source must belong to this dozer';end if;
 if new.source_collection='fundRequests' and new.stage not in ('Requested','Received','Reference') then raise exception 'Requests can record a separately confirmed receipt, not installed or completed work';end if;
 if new.source_collection='purchaseOrders' and (new.stage not in ('Requested','Received','Reference') or (new.stage='Received' and coalesce(snap->>'status','')<>'Received')) then raise exception 'Confirm receipt through the purchase order first';end if;
 if new.source_collection in ('dozerPartWithdrawals','inventoryWithdrawals') and new.stage not in ('Issued','Installed / used') then raise exception 'Select issued or installed/used for stock withdrawals';end if;
 if new.source_collection='expenses' and new.stage<>'Reference' then raise exception 'An expense is financial evidence, not proof of work completed';end if;
 if new.source_collection='maintenanceLogs' and (new.stage not in ('Reference','Service completed') or (new.stage='Service completed' and coalesce(snap->>'status','')<>'Completed')) then raise exception 'The supporting service log must be completed first';end if;
 if new.stage in ('Received','Installed / used','Service completed') and btrim(new.notes)='' then raise exception 'Describe what was installed or completed';end if;
 if new.stage in ('Received','Installed / used') and new.quantity is null then raise exception 'Enter the quantity installed or used';end if;
 if new.source_collection in ('fundRequests','purchaseOrders','expenses') and new.allocation_amount is null then raise exception 'Enter the amount allocated to this dozer';end if;
 if new.source_collection not in ('fundRequests','purchaseOrders','expenses') and new.allocation_amount is not null then raise exception 'Stock and service evidence must not create a second cost allocation';end if;
 if new.event_date>(now() at time zone 'Africa/Lagos')::date and new.stage not in ('Requested','Reference') then raise exception 'Actual movements cannot be dated in the future';end if;
 perform pg_advisory_xact_lock(hashtextextended(new.source_collection||'|'||new.source_id||'|'||new.line_index,0));
 total_amount:=(snap->>'amount')::numeric;total_qty:=(snap->>'quantity')::numeric;
 select coalesce(sum(allocation_amount),0),coalesce(sum(quantity),0) into allocated,qty_allocated from public.maintenance_job_links
 where active and source_collection=new.source_collection and source_id=new.source_id and line_index=new.line_index and id<>new.id;
 if new.allocation_amount is not null and (total_amount is null or allocated+new.allocation_amount>total_amount+0.01) then raise exception 'Allocations exceed the source line amount';end if;
 if new.quantity is not null and (total_qty is null or qty_allocated+new.quantity>total_qty+0.0001) then raise exception 'Allocations exceed the source quantity';end if;
 new.unit:=coalesce(nullif(btrim(new.unit),''),nullif(snap->>'unit',''));
 if new.unit is not null and coalesce(snap->>'unit','')<>'' and lower(btrim(new.unit))<>lower(btrim(snap->>'unit')) then raise exception 'Use the source unit; no unit conversion is assumed';end if;
 if new.source_collection in ('fundRequests','purchaseOrders','expenses') and src_equipment is distinct from job_equipment and btrim(new.notes)='' then raise exception 'Explain the dozer allocation for shared or unassigned costs';end if;
 return new;
end $$;
revoke all on function public.guard_maintenance_job_link() from public;
drop trigger if exists guard_maintenance_job_link on public.maintenance_job_links;
create trigger guard_maintenance_job_link before insert or update on public.maintenance_job_links for each row execute function public.guard_maintenance_job_link();

create or replace function public.audit_maintenance_job_link()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 insert into public.maintenance_job_link_audit(link_id,actor,action,before_record,after_record)
 values(new.id,auth.uid(),case when tg_op='INSERT' then 'Linked' when old.active and not new.active then 'Unlinked' else 'Updated' end,
 case when tg_op='UPDATE' then to_jsonb(old) end,to_jsonb(new));
 return new;
end $$;
revoke all on function public.audit_maintenance_job_link() from public;
drop trigger if exists audit_maintenance_job_link on public.maintenance_job_links;
create trigger audit_maintenance_job_link after insert or update on public.maintenance_job_links for each row execute function public.audit_maintenance_job_link();

-- Existing legacy logs remain editable. Linked jobs need completion evidence.
create or replace function public.guard_linked_maintenance_completion()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 if new.equipment is distinct from old.equipment and exists(select 1 from public.maintenance_job_links where job_id=new.id and active) then raise exception 'Unlink reviewed evidence before changing this job dozer';end if;
 if new.status='Completed' and exists(select 1 from public.maintenance_job_links where job_id=new.id and active) then
  if new.completed_date is null or new.completed_date<new.date or new.completed_date>(now() at time zone 'Africa/Lagos')::date then raise exception 'Enter an actual completion date on or after the job date';end if;
  if nullif(btrim(new.work_done),'') is null or
    (nullif(btrim(new.vendor_name),'') is null and nullif(btrim(new.contractor_name),'') is null and new.performed_by is null) then
   raise exception 'Enter completed work and mechanic/vendor before completing this job';end if;
  if new.type='Service' and (new.hour_meter is null or new.next_service_hours is null or new.next_service_hours<=new.hour_meter) then
   raise exception 'Engine service needs its hour meter and a later next-service reading';end if;
 end if;
 return new;
end $$;
revoke all on function public.guard_linked_maintenance_completion() from public;
drop trigger if exists guard_linked_maintenance_completion on public.maintenance_logs;
create trigger guard_linked_maintenance_completion before update on public.maintenance_logs for each row execute function public.guard_linked_maintenance_completion();
notify pgrst,'reload schema';
commit;

-- Verification: both results must be true.
select to_regclass('public.maintenance_job_links') is not null as links_table_ready,
 exists(select 1 from pg_trigger where tgname='guard_maintenance_job_link' and not tgisinternal) as link_validation_ready;
