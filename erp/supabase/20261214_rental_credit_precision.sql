-- Keep fractional prepaid days consistent with their exact currency amounts.
-- Widen precision without changing any existing entitlement or payment.
begin;
alter table public.dozer_rental_credits
  alter column days_paid type numeric(22,10);
alter table public.dozer_rental_transfers
  alter column days_transferred type numeric(22,10);
insert into public.erp_schema_migrations(version)
values ('20261214_rental_credit_precision') on conflict do nothing;
notify pgrst, 'reload schema';
commit;
