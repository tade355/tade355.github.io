-- Lines behind an accepted vendor opening balance (Rental Statements > Account statement): previous
-- debt, lowbed and the receipts that were applied. Rental lines are not stored; they are calculated
-- live from work records. Optional: without it the accepted balance shows as a single opening figure.
-- Admin and Accounts read; Admin writes. No business data is inserted. Safe to run twice.
begin;
create table if not exists public.vendor_account_lines (
  id            text primary key,
  checkpoint_id text not null references public.rental_vendor_checkpoints(id),
  sort_order    integer not null default 0,
  date_label    text not null,
  entry         text not null,
  reference     text,
  charged       numeric(18,2) not null default 0 check (charged >= 0),
  paid          numeric(18,2) not null default 0 check (paid >= 0),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists idx_vendor_account_lines_checkpoint on public.vendor_account_lines (checkpoint_id, sort_order);
drop trigger if exists trg_vendor_account_lines_updated_at on public.vendor_account_lines;
create trigger trg_vendor_account_lines_updated_at before update on public.vendor_account_lines
  for each row execute function set_updated_at();
alter table public.vendor_account_lines enable row level security;
revoke all on public.vendor_account_lines from anon, authenticated;
grant select, insert, update on public.vendor_account_lines to authenticated;
drop policy if exists vendor_account_lines_read on public.vendor_account_lines;
create policy vendor_account_lines_read on public.vendor_account_lines for select to authenticated
  using (current_employee_tier() in ('Admin','Accounts'));
drop policy if exists vendor_account_lines_write on public.vendor_account_lines;
create policy vendor_account_lines_write on public.vendor_account_lines for all to authenticated
  using (current_employee_tier() = 'Admin') with check (current_employee_tier() = 'Admin');
do $$ begin
  if to_regprocedure('public.audit_row()') is not null then
    drop trigger if exists trg_audit_vendor_account_lines on public.vendor_account_lines;
    create trigger trg_audit_vendor_account_lines after insert or update or delete on public.vendor_account_lines
      for each row execute function audit_row();
  end if;
end $$;
insert into public.erp_schema_migrations(version) values('20261221_vendor_account_lines') on conflict do nothing;
notify pgrst, 'reload schema';
commit;
