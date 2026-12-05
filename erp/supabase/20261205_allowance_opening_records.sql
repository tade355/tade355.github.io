-- Distinguish an evidenced opening balance from current-period earnings.
-- No employee amounts are included in this public schema migration.
begin;
alter table public.dozer_payroll_lines add column if not exists entry_kind text not null default 'Earnings';
alter table public.dozer_payroll_lines add column if not exists source_reference text;
alter table public.dozer_payroll_lines add column if not exists source_note text;
do $$ declare definition text; begin
  select pg_get_functiondef('public.erp_personal_pay()'::regprocedure) into definition;
  if definition not like '%l.entry_kind%' then
    definition := regexp_replace(definition, '(''equipment'',\s*l\.equipment)', '\1,''entryKind'',l.entry_kind,''sourceReference'',l.source_reference,''sourceNote'',l.source_note');
    if definition not like '%l.entry_kind%' then raise exception 'Personal pay projection changed; review before upgrading'; end if;
    execute definition;
  end if;
end $$;
insert into public.erp_schema_migrations(version) values('20261205_allowance_opening_records') on conflict do nothing;
notify pgrst,'reload schema';
commit;
