-- Referenced non-rental supplier charges. Records a vendor liability, not cash.
begin;
create table if not exists public.rental_vendor_charges (
 id text primary key,
 checkpoint_id text not null references public.rental_vendor_checkpoints(id),
 charge_date date not null,description text not null check(length(trim(description))>0),
 category text not null check(category in('Transportation','Repairs','Other')),
 amount numeric(18,2) not null check(amount>0),
 fund_request_id text references public.fund_requests(id),
 expense_id text references public.expenses(id),
 source_reference text not null check(length(trim(source_reference))>0),
 created_by text references public.employees(id),created_at timestamptz not null default now(),
 unique(checkpoint_id,source_reference)
);
create unique index if not exists rental_vendor_charge_reference_unique
 on public.rental_vendor_charges(checkpoint_id,upper(regexp_replace(trim(source_reference),'\s+',' ','g')));
create unique index if not exists rental_vendor_charge_fingerprint_unique
 on public.rental_vendor_charges(checkpoint_id,charge_date,lower(regexp_replace(trim(description),'\s+',' ','g')),amount);
create unique index if not exists rental_vendor_charge_request_unique on public.rental_vendor_charges(checkpoint_id,fund_request_id) where fund_request_id is not null;
create unique index if not exists rental_vendor_charge_expense_unique on public.rental_vendor_charges(checkpoint_id,expense_id) where expense_id is not null;
alter table public.rental_vendor_charges enable row level security;
revoke all on public.rental_vendor_charges from anon,authenticated;
grant select,insert on public.rental_vendor_charges to authenticated;
drop policy if exists finance_read_vendor_charges on public.rental_vendor_charges;
create policy finance_read_vendor_charges on public.rental_vendor_charges for select to authenticated
 using(public.current_employee_tier() in('Admin','Accounts'));
drop policy if exists finance_add_vendor_charges on public.rental_vendor_charges;
create policy finance_add_vendor_charges on public.rental_vendor_charges for insert to authenticated
 with check(public.current_employee_tier() in('Admin','Accounts') and created_by=public.current_employee_id());
insert into public.erp_schema_migrations(version) values('20261214_rental_vendor_charges') on conflict do nothing;
notify pgrst,'reload schema';
commit;
