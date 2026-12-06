-- Optional per-dozer cycle boundary; earlier work and payments remain stored.
begin;
alter table public.inventory add column if not exists rental_credit_from date;
insert into public.erp_schema_migrations(version) values('20261206_rental_credit_cycle') on conflict do nothing;
notify pgrst,'reload schema';
commit;
