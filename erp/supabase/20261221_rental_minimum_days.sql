-- Optional agreed minimum paid days per rented dozer (for example WeeWood: 5 days each).
-- Rental Statements then charges the unworked days up to the minimum as a "Minimum-day top-up",
-- which shrinks as real days are worked. Leave the column empty for dozers with no minimum.
-- No business data is inserted. Safe to run twice.
begin;
alter table public.inventory add column if not exists rental_minimum_days numeric check (rental_minimum_days is null or rental_minimum_days > 0);
insert into public.erp_schema_migrations(version) values('20261221_rental_minimum_days') on conflict do nothing;
notify pgrst, 'reload schema';
commit;
