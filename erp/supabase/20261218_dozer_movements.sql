-- Movement history for dozers (Fleet > Movements): one row per move or demobilisation.
-- Optional: the Move / Demobilize Dozer form works without it; with it the move is also logged
-- here and the log can be corrected. No business data is inserted. Safe to run twice.
begin;
create table if not exists public.dozer_movements (
  id           text primary key,
  equipment    text not null,
  from_project text,
  to_project   text,
  left_on      date,
  started_on   date,
  operators    text,
  notes        text,
  created_by   text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  check (from_project is not null or to_project is not null)
);
create index if not exists idx_dozer_movements_equipment on public.dozer_movements (equipment, started_on, left_on);
drop trigger if exists trg_dozer_movements_updated_at on public.dozer_movements;
create trigger trg_dozer_movements_updated_at before update on public.dozer_movements
  for each row execute function set_updated_at();

alter table public.dozer_movements enable row level security;
revoke all on public.dozer_movements from anon, authenticated;
grant select, insert, update, delete on public.dozer_movements to authenticated;
drop policy if exists dozer_movements_read on public.dozer_movements;
create policy dozer_movements_read on public.dozer_movements for select to authenticated
  using (current_employee_tier() in ('Admin','Accounts')
    or (current_employee_tier() = 'Supervisor' and (erp_project_allowed(from_project) or erp_project_allowed(to_project))));
-- Same as inventory: only Admin moves a dozer, so only Admin writes its history.
drop policy if exists dozer_movements_write on public.dozer_movements;
create policy dozer_movements_write on public.dozer_movements for all to authenticated
  using (current_employee_tier() = 'Admin') with check (current_employee_tier() = 'Admin');

-- Every change is written to the audit trail (needs migration 0041, skipped if it is not there).
do $$ begin
  if to_regprocedure('public.audit_row()') is not null then
    drop trigger if exists trg_audit_dozer_movements on public.dozer_movements;
    create trigger trg_audit_dozer_movements after insert or update or delete on public.dozer_movements
      for each row execute function audit_row();
  end if;
end $$;

insert into public.erp_schema_migrations(version) values('20261218_dozer_movements') on conflict do nothing;
notify pgrst, 'reload schema';
commit;
