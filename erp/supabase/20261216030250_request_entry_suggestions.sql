-- Run the whole script once in Supabase SQL Editor after the existing ERP/A-B setup.
-- Adds optional text/review fields only. No requests, costs or payments are edited.
begin isolation level repeatable read;
do $upgrade$
declare
  definition text;
  needle text := 'to_jsonb(i)-array[''id'',''fund_request_id'',''sort_order'']';
  hashes jsonb;
  pair record;
begin
  if to_regprocedure('public.fund_request_content_hash(text)') is null or to_regprocedure('public.current_employee_id()') is null then
    raise exception 'Install the existing scoped-access and A/B approval setup first';
  end if;
  select coalesce(jsonb_object_agg(id,public.fund_request_content_hash(id)),'{}'::jsonb)
    into hashes from public.fund_requests;
  alter table public.fund_request_items add column if not exists supplier_name text;
  alter table public.fund_request_items add column if not exists category_review jsonb;
  definition:=pg_get_functiondef('public.fund_request_content_hash(text)'::regprocedure);
  if position('request_entry_hash_v1' in definition)=0 then
    if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then
      raise exception 'Approval hash layout differs. Nothing changed; review before installing';
    end if;
    definition:=replace(definition,needle,$hash$
      ((to_jsonb(i)-array['id','fund_request_id','sort_order','supplier_name','category_review'])
       || case when coalesce(i.supplier_name,'')<>'' then jsonb_build_object('supplier_name',i.supplier_name) else '{}'::jsonb end)
      /* request_entry_hash_v1: preserve old approvals; supplier changes are material */
$hash$);
    execute definition;
  end if;
  for pair in select key,value from jsonb_each_text(hashes) loop
    if pair.value is distinct from public.fund_request_content_hash(pair.key) then
      raise exception 'Existing approval hash changed. Installation rolled back';
    end if;
  end loop;
end $upgrade$;

create or replace function public.stamp_request_item_category_review()
returns trigger language plpgsql security invoker set search_path=pg_catalog,public as $review$
declare actor text; parent_category text; effective_category text;
begin
  if length(coalesce(new.supplier_name,''))>160 then raise exception 'Supplier name must be at most 160 characters'; end if;
  new.supplier_name:=nullif(btrim(new.supplier_name),'');
  if new.category_review is null then return new; end if;
  if jsonb_typeof(new.category_review)<>'object' or coalesce(new.category_review->>'confirmed','false')<>'true' then
    raise exception 'Confirm the request category before submitting';
  end if;
  select cost_head into parent_category from public.fund_requests where id=new.fund_request_id;
  if parent_category is null or coalesce(new.category_review->>'formCategory',new.category_review->>'category','')<>parent_category then
    raise exception 'The request category changed. Refresh and confirm it again';
  end if;
  actor:=public.current_employee_id();effective_category:=parent_category;
  if new.description ~* '^\[Category:\s*Maintenance\]' then effective_category:='Maintenance';
  elsif new.description ~* '^\[Category:\s*Manual Operations\]' then effective_category:='Manual Operations';end if;
  -- Review provenance is derived from the signed-in actor, never a client role flag.
  new.category_review:=jsonb_build_object('version',1,'confirmed',true,'category',effective_category,
    'formCategory',parent_category,'itemDescription',new.description,'confirmedBy',actor,
    'confirmedAt',clock_timestamp(),'reviewedByApprover',coalesce(actor in ('EMP-26','EMP-28'),false));
  return new;
end $review$;
revoke all on function public.stamp_request_item_category_review() from public,anon,authenticated;
drop trigger if exists stamp_request_item_category_review on public.fund_request_items;
create trigger stamp_request_item_category_review before insert or update of supplier_name,category_review,description
on public.fund_request_items for each row execute function public.stamp_request_item_category_review();
comment on column public.fund_request_items.supplier_name is 'Supplier/service provider, distinct from payment beneficiary.';
comment on column public.fund_request_items.category_review is 'Category confirmation with server-stamped actor provenance. Not payment authorisation.';
notify pgrst,'reload schema';
commit;

select
 exists(select 1 from information_schema.columns where table_schema='public' and table_name='fund_request_items' and column_name='supplier_name') as supplier_field_ready,
 exists(select 1 from information_schema.columns where table_schema='public' and table_name='fund_request_items' and column_name='category_review') as category_review_ready,
 to_regprocedure('public.stamp_request_item_category_review()') is not null as review_guard_ready;
