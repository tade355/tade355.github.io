-- Remembers what a person decided about a suggested dozer problem (Machine Status & Maintenance >
-- Suggested problems): Confirmed (a fault case was raised) or Dismissed. Optional: without it the
-- suggestions still show and Confirm still raises a fault case, but a dismissal is not remembered.
-- No business data is inserted. Safe to run twice.
begin;
create table if not exists public.dozer_problem_decisions (
  id            text primary key,
  equipment     text not null,
  problem_type  text not null,
  status        text not null check (status in ('Confirmed','Dismissed')),
  project       text,
  evidence_ids  text not null default '',
  issue_id      text,
  note          text,
  decided_by    text,
  decided_on    date not null default current_date,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists idx_dozer_problem_decisions_equipment on public.dozer_problem_decisions (equipment, problem_type);
drop trigger if exists trg_dozer_problem_decisions_updated_at on public.dozer_problem_decisions;
create trigger trg_dozer_problem_decisions_updated_at before update on public.dozer_problem_decisions
  for each row execute function set_updated_at();

alter table public.dozer_problem_decisions enable row level security;
revoke all on public.dozer_problem_decisions from anon, authenticated;
grant select, insert, update on public.dozer_problem_decisions to authenticated;
-- Same people who manage faults: Admin, a Supervisor on their own project (or all projects), and EMP-8.
drop policy if exists dozer_problem_decisions_read on public.dozer_problem_decisions;
create policy dozer_problem_decisions_read on public.dozer_problem_decisions for select to authenticated
  using (current_employee_tier() = 'Admin' or current_employee_id() = 'EMP-8'
    or (current_employee_tier() = 'Supervisor' and erp_project_allowed(project)));
drop policy if exists dozer_problem_decisions_write on public.dozer_problem_decisions;
create policy dozer_problem_decisions_write on public.dozer_problem_decisions for all to authenticated
  using (current_employee_tier() = 'Admin' or current_employee_id() = 'EMP-8'
    or (current_employee_tier() = 'Supervisor' and erp_project_allowed(project)))
  with check (current_employee_tier() = 'Admin' or current_employee_id() = 'EMP-8'
    or (current_employee_tier() = 'Supervisor' and erp_project_allowed(project)));

do $$ begin
  if to_regprocedure('public.audit_row()') is not null then
    drop trigger if exists trg_audit_dozer_problem_decisions on public.dozer_problem_decisions;
    create trigger trg_audit_dozer_problem_decisions after insert or update or delete on public.dozer_problem_decisions
      for each row execute function audit_row();
  end if;
end $$;

insert into public.erp_schema_migrations(version) values('20261219_dozer_problem_decisions') on conflict do nothing;
notify pgrst, 'reload schema';
commit;
