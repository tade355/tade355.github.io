-- Run once in Supabase SQL Editor. Expands allowance eligibility only.
-- Does not insert earnings, payroll, claims, expenses or payments.
begin;
create or replace function public.operator_allowance_equipment(p_name text)
returns boolean language sql immutable security invoker set search_path=pg_catalog,public as $$
 select coalesce(btrim(p_name) in ('EMG-001','EMG-002','EMG-003','EMG-004','EMG-006','EMG-007','EMG-008'),false)
$$;
revoke all on function public.operator_allowance_equipment(text) from public,anon;
grant execute on function public.operator_allowance_equipment(text) to authenticated;

-- Upgrade installed definitions in place so later private-pay security,
-- approved-payroll coverage and payment-deduplication changes stay intact.
do $upgrade$
declare signature text; routine regprocedure; definition text; upgraded text;
 pattern text := 'o\.equipment\s+in\s*\(\s*''EMG-004''\s*,\s*''EMG-006''\s*,\s*''EMG-007''\s*,\s*''EMG-008''\s*\)';
begin
 foreach signature in array array['public.erp_operator_allowance()','public.erp_personal_pay()'] loop
  routine:=to_regprocedure(signature);
  if routine is null then raise notice '% is not installed; install its original setup first',signature;continue;end if;
  definition:=pg_get_functiondef(routine);
  upgraded:=regexp_replace(definition,pattern,'public.operator_allowance_equipment(o.equipment)','gi');
  if upgraded=definition and position('operator_allowance_equipment' in definition)=0 then
   raise exception 'Unexpected eligibility in %. No functions changed. Review this private projection before upgrading.',signature;
  end if;
  -- Personal pay returns work records for its client-side ledger. The older
  -- aggregate RPC must itself exclude unpaid trekking/maintenance activity.
  if signature='public.erp_operator_allowance()' and position('test[[:space:]-]*running' in upgraded)=0 then
   upgraded:=replace(upgraded,'public.operator_allowance_equipment(o.equipment)',
    'public.operator_allowance_equipment(o.equipment) and concat_ws('' '',o.operation_type,o.work_type)!~* ''\m(trek(king)?|maintenance|repairs?|test[[:space:]-]*running|idling)\M''');
  end if;
  if signature='public.erp_personal_pay()' and position('''operationType''' in upgraded)=0 then
   upgraded:=regexp_replace(upgraded,'(''hoursWorked'',\s*o\.hours_worked)',
    '\1,''id'',o.id,''operationType'',o.operation_type,''workType'',o.work_type','g');
   if position('''operationType''' in upgraded)=0 then
    raise exception 'Personal pay work projection changed. Review before upgrading';end if;
  end if;
  execute upgraded;
 end loop;
end $upgrade$;
notify pgrst,'reload schema';
commit;

select p.proname as updated_function,
 position('operator_allowance_equipment' in pg_get_functiondef(p.oid))>0 as fleet_rule_installed
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname='public' and p.proname in ('erp_operator_allowance','erp_personal_pay');
