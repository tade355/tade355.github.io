-- Optional separate vendor credit ledger. No financial records are inserted.
-- Existing private owner-authorized reconciliations may have created this table.
begin;
create table if not exists public.dozer_vendor_credits (
 id text primary key,
 vendor text not null,
 payment_date date not null,
 amount numeric(18,2) not null check(amount>0),
 fund_request_id text not null references public.fund_requests(id),
 notes text not null,
 created_at timestamptz not null default now()
);
alter table public.dozer_vendor_credits enable row level security;
revoke all on public.dozer_vendor_credits from anon,authenticated;
grant select on public.dozer_vendor_credits to authenticated;
drop policy if exists finance_read_vendor_credits on public.dozer_vendor_credits;
create policy finance_read_vendor_credits on public.dozer_vendor_credits
 for select to authenticated
 using(public.current_employee_tier() in ('Admin','Accounts'));
-- Writes require an explicit administrative reconciliation. Linking an existing
-- paid request does not create another cash payment or another dozer allocation.
insert into public.erp_schema_migrations(version)
values('20261214_dozer_vendor_credits') on conflict do nothing;
notify pgrst,'reload schema';
commit;
