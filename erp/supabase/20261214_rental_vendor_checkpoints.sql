-- Optional accepted vendor opening balances; no business data is inserted.
begin;
create table if not exists public.rental_vendor_checkpoints (
 id text primary key,vendor text not null,as_of date not null,
 opening_amount numeric(18,2) not null check(opening_amount>=0),
 notes text not null,created_at timestamptz not null default now(),
 unique(vendor,as_of)
);
create table if not exists public.rental_vendor_checkpoint_payments (
 id text primary key,checkpoint_id text not null references public.rental_vendor_checkpoints(id),
 payment_date date not null,amount numeric(18,2) not null check(amount>0),
 reference text not null unique,source_table text not null check(source_table in('fund_request_payments','fund_requests','expenses')),
 source_id text not null,fund_request_id text references public.fund_requests(id),
 created_at timestamptz not null default now(),unique(source_table,source_id)
);
alter table public.rental_vendor_checkpoints enable row level security;
alter table public.rental_vendor_checkpoint_payments enable row level security;
revoke all on public.rental_vendor_checkpoints,public.rental_vendor_checkpoint_payments from anon,authenticated;
grant select on public.rental_vendor_checkpoints,public.rental_vendor_checkpoint_payments to authenticated;
drop policy if exists finance_read_checkpoints on public.rental_vendor_checkpoints;
create policy finance_read_checkpoints on public.rental_vendor_checkpoints for select to authenticated using(public.current_employee_tier() in('Admin','Accounts'));
drop policy if exists finance_read_checkpoint_payments on public.rental_vendor_checkpoint_payments;
create policy finance_read_checkpoint_payments on public.rental_vendor_checkpoint_payments for select to authenticated using(public.current_employee_tier() in('Admin','Accounts'));
insert into public.erp_schema_migrations(version) values('20261214_rental_vendor_checkpoints') on conflict do nothing;
notify pgrst,'reload schema';
commit;
