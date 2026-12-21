-- Historical price quotes for Purchasing > Price Glossary: quoted or paid unit prices taken from
-- maintenance chats, kept apart from approved fund requests so they are never mistaken for them.
-- Optional: without it the glossary still shows approved and paid request prices. No business data
-- is inserted by this file; prices are loaded separately with tools/import_price_quotes.py.
-- Admin and Accounts read; Admin writes. Safe to run twice.
begin;
create table if not exists public.price_quotes (
  id            text primary key,
  quote_date    date not null,
  item          text not null,
  specification text,
  quantity      numeric,
  unit          text,
  unit_price    numeric not null check (unit_price > 0),
  line_amount   numeric,
  category      text,
  quote_status  text not null default 'Quoted' check (quote_status in ('Quoted','Paid per chat')),
  source        text,
  note          text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists idx_price_quotes_item on public.price_quotes (item, quote_date);
drop trigger if exists trg_price_quotes_updated_at on public.price_quotes;
create trigger trg_price_quotes_updated_at before update on public.price_quotes
  for each row execute function set_updated_at();

alter table public.price_quotes enable row level security;
revoke all on public.price_quotes from anon, authenticated;
grant select, insert, update, delete on public.price_quotes to authenticated;
drop policy if exists price_quotes_read on public.price_quotes;
create policy price_quotes_read on public.price_quotes for select to authenticated
  using (current_employee_tier() in ('Admin','Accounts'));
drop policy if exists price_quotes_write on public.price_quotes;
create policy price_quotes_write on public.price_quotes for all to authenticated
  using (current_employee_tier() = 'Admin') with check (current_employee_tier() = 'Admin');

do $$ begin
  if to_regprocedure('public.audit_row()') is not null then
    drop trigger if exists trg_audit_price_quotes on public.price_quotes;
    create trigger trg_audit_price_quotes after insert or update or delete on public.price_quotes
      for each row execute function audit_row();
  end if;
end $$;

insert into public.erp_schema_migrations(version) values('20261221_price_quotes') on conflict do nothing;
notify pgrst, 'reload schema';
commit;
