-- Adds the "Road Grading" operation type (measured in KM) for road contracts.
-- Rebuilds the operation_type check on operations, invoice_items and project_rate_history so the
-- new value can be saved. Existing values, including the legacy names, stay allowed. No data is
-- changed. Safe to run twice.
begin;
do $$
declare t text; c text;
  allowed text := $v$('Felling','Stacking','Direct Stacking','Root Picking','Bonding','Phase 1','Phase 2','Cross Cutting','Corrections','Road','Road Grading','Trekking','Tree Felling','Direct Clearing','Zero Bonding')$v$;
begin
  foreach t in array array['operations','invoice_items','project_rate_history'] loop
    if exists (select 1 from information_schema.columns where table_schema='public' and table_name=t and column_name='operation_type') then
      for c in select con.conname from pg_constraint con join pg_class rel on rel.oid=con.conrelid join pg_namespace n on n.oid=rel.relnamespace
               where n.nspname='public' and rel.relname=t and con.contype='c' and pg_get_constraintdef(con.oid) ilike '%operation_type%' loop
        execute format('alter table public.%I drop constraint %I', t, c);
      end loop;
      execute format('alter table public.%I add constraint %I check (operation_type is null or operation_type in %s)', t, t||'_operation_type_check', allowed);
    end if;
  end loop;
end $$;
commit;
