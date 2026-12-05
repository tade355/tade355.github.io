-- Field roles receive operational references, never company finance rows.
-- Restrictive policies are ANDed with every existing permissive policy.
begin;
do $$ declare t text; begin
  foreach t in array array['expenses','invoices','invoice_items','invoice_payments',
    'purchase_orders','purchase_order_items','customers','suppliers','financial_entries',
    'fuel_credit_collections','fuel_credit_payments','diesel_station_prepayments',
    'loans','loan_repayments','budgets','dozer_rate_history','project_rate_history',
    'dozer_owner_settlements','dozer_rental_credits','dozer_rental_transfers','projects','inventory'] loop
    if to_regclass('public.'||t) is not null then
      execute format('alter table public.%I enable row level security',t);
      execute format('drop policy if exists field_finance_boundary on public.%I',t);
      execute format('create policy field_finance_boundary on public.%I as restrictive for all to authenticated using (public.current_employee_tier() in (''Admin'',''Accounts'')) with check (public.current_employee_tier() in (''Admin'',''Accounts''))',t);
    end if;
  end loop;
end $$;

drop policy if exists field_employee_privacy on public.employees;
create policy field_employee_privacy on public.employees as restrictive for select to authenticated
  using (public.current_employee_tier() in ('Admin','Accounts') or auth_user_id=auth.uid());

-- Return an explicit allowlist, rather than select(*) minus today's finance
-- fields: future financial columns must not silently leak into field portals.
create or replace function public.erp_field_reference_data(p_collection text)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare e public.employees%rowtype; result jsonb;
begin
  select * into e from public.employees where auth_user_id=auth.uid() and status='Active' and canonical_employee_id is null;
  if not found then return '[]'::jsonb; end if;
  if e.access_tier in ('Admin','Accounts') then return null; end if;
  if p_collection='projects' then
    select coalesce(jsonb_agg((select jsonb_object_agg(k,v) from jsonb_each(to_jsonb(p)) x(k,v)
      where k=any(array['id','name','status','start_date','total_area_ha','expected_rate_per_day','created_at','updated_at']))),'[]'::jsonb)
    into result from public.projects p where p.name=e.assigned_project or
      (e.access_tier='Supervisor' and e.can_manage_all_projects) or e.id='EMP-8';
  elsif p_collection='inventory' then
    select coalesce(jsonb_agg((select jsonb_object_agg(k,v) from jsonb_each(to_jsonb(i)) x(k,v)
      where k=any(array['id','name','category','sku','asset_code','quantity','unit','reorder_level','location',
        'current_project','current_project_since','demobilized_at','fleet_status','ownership','service_interval_hours',
        'diesel_rate_first8h','diesel_rate_after8h','diesel_rate_trekking','assigned_manager_id','assigned_staff_id',
        'archived_at','withdrawn_at','created_at','updated_at']))),'[]'::jsonb)
    into result from public.inventory i where
      (e.access_tier='Supervisor' and (e.can_manage_all_projects or i.current_project=e.assigned_project))
      or e.id='EMP-8' or (i.name=e.assigned_dozer and i.current_project=e.assigned_project);
  else raise exception 'Unsupported field reference collection'; end if;
  return result;
end $$;
revoke all on function public.erp_field_reference_data(text) from public,anon;
grant execute on function public.erp_field_reference_data(text) to authenticated;
insert into public.erp_schema_migrations(version) values ('20261205_field_finance_boundary') on conflict do nothing;
notify pgrst,'reload schema';
commit;
