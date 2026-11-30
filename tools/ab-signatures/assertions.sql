-- Run only after the synthetic fixture and migration in a disposable database.
create function test_assert(ok boolean,label text) returns void language plpgsql as $$begin
 if ok is distinct from true then raise exception 'FAIL: %',label; end if; end$$;
create function test_error(statement text,expected text) returns void language plpgsql as $$
declare caught boolean:=false;
begin
 begin execute statement; exception when others then
  if position(expected in sqlerrm)=0 then raise exception 'Wrong error: % (expected %)',sqlerrm,expected; end if;
  caught:=true;
 end;
 if not caught then raise exception 'Expected error: %',expected; end if;
end$$;
CREATE OR REPLACE FUNCTION public.guard_fund_request_status()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  tier text := current_employee_tier();
  actor text;
  requested numeric := coalesce((select sum(amount) from fund_request_items where fund_request_id = new.id), 0);
  approved numeric := new.approved_amount;
begin
  if auth.uid() is null then return new; end if;
  select id into actor from employees where auth_user_id = auth.uid();
  if tg_op = 'INSERT' then
    if new.status <> 'Pending' then raise exception 'New requests must start Pending'; end if;
    if tier not in ('Admin', 'Accounts') and new.submitted_by is distinct from actor then raise exception 'Submit only your own request'; end if;
    new.approved_by := null; new.paid_at := null; new.approved_amount := null; new.paid_amount := null;
    return new;
  end if;
  if old.status = 'Paid' and (to_jsonb(new) - 'updated_at') is distinct from (to_jsonb(old) - 'updated_at') then raise exception 'Paid requests are immutable; use a documented correction'; end if;
  if old.status in ('Approved', 'Partially Approved') then
    if (to_jsonb(new) - array['updated_at','status','paid_at','paid_amount','payment_reference']) is distinct from (to_jsonb(old) - array['updated_at','status','paid_at','paid_amount','payment_reference']) then raise exception 'Approved details are locked. Return to Pending before amending'; end if;
    if new.status not in ('Approved','Partially Approved','Pending','Paid') then raise exception 'Invalid approved request transition'; end if;
  end if;
  if new.status is distinct from old.status then
    if new.status in ('Approved','Partially Approved') then
      if tier <> 'Admin' then raise exception 'Only Admin can approve a fund request'; end if;
      approved := coalesce(approved, requested);
      if approved <= 0 or approved > requested then raise exception 'Approved amount must be positive and no greater than the request'; end if;
      if new.status = 'Partially Approved' and approved >= requested then raise exception 'Use Approved when the full request is authorized'; end if;
      if new.status = 'Approved' and approved < requested then raise exception 'Use Partially Approved when the approval is below the request'; end if;
      new.approved_amount := approved; new.approved_by := actor;
    elsif new.status = 'Paid' then
      if old.status not in ('Approved','Partially Approved') or tier not in ('Admin','Accounts') then raise exception 'Only Admin/Accounts can settle an approved request'; end if;
      if new.paid_at is null then raise exception 'Payment date is required'; end if;
      new.approved_amount := coalesce(old.approved_amount, requested);
      new.paid_amount := coalesce(new.paid_amount, new.approved_amount);
      if new.paid_amount <= 0 or new.paid_amount > new.approved_amount then raise exception 'Payment cannot exceed the approved amount'; end if;
    elsif new.status in ('Rejected','Pending') then
      if tier <> 'Admin' then raise exception 'Only Admin can reject or reopen requests'; end if;
      if new.status = 'Pending' then new.approved_by := null; new.paid_at := null; new.approved_amount := null; new.paid_amount := null; end if;
    end if;
  elsif new.approved_by is distinct from old.approved_by then raise exception 'Approval and payment fields require a state transition';
  end if;
  return new;
end $function$
;
create trigger guard_status before insert or update on fund_requests for each row execute function guard_fund_request_status();
select test_assert((select b_status='Legacy' and a_status='Pending' and baseline_paid=100 from fund_request_signatures where request_id='TEST-LEGACY'),'retain historical authorization and paid baseline');
insert into fund_requests(id,submitted_by,description) values
 ('TEST-B','TEST-STAFF','Synthetic B-first request'),('TEST-A','TEST-STAFF','Synthetic A-first request'),
 ('TEST-EDIT','TEST-STAFF','Synthetic correction request'),('TEST-STALE','TEST-STAFF','Synthetic stale content');
insert into fund_request_items(fund_request_id,description,amount,rate)
 select id,'Synthetic item',1000,1000 from fund_requests where id<>'TEST-LEGACY';
select set_config('test.actor','TEST-ACCOUNTS',false);
select test_error($q$select decide_fund_request_signature('TEST-B','recommend',1000,'',fund_request_content_hash('TEST-B'),0)$q$,'Only COO');
select set_config('test.actor','EMP-26',false);
select test_error($q$update fund_requests set status='Approved',approved_amount=1000 where id='TEST-B'$q$,'Current COO');
select decide_fund_request_signature('TEST-B','recommend',1000,'B review',fund_request_content_hash('TEST-B'),0);
select test_assert((select status='Approved' and approved_amount=1000 from fund_requests where id='TEST-B'),'B authorizes payment without A');
select test_assert((select a_status='Pending' from fund_request_signatures where request_id='TEST-B'),'A still pending');
select test_error($q$update fund_request_items set amount=900 where fund_request_id='TEST-B'$q$,'Return the request');
select set_config('test.actor','TEST-ACCOUNTS',false);
select record_signed_fund_request_payment('TEST-B',300,'2026-11-29','synthetic-reference','10000000-0000-0000-0000-000000000001');
select record_signed_fund_request_payment('TEST-B',300,'2026-11-29','synthetic-reference','10000000-0000-0000-0000-000000000001');
select test_assert((select paid_amount=300 and status='Approved' from fund_requests where id='TEST-B'),'partial payment atomic and retry idempotent');
select test_assert((select count(*)=1 from fund_request_payments where request_id='TEST-B'),'no duplicated payment on retry');
select test_error($q$select record_signed_fund_request_payment('TEST-B',701,'2026-11-29','over','10000000-0000-0000-0000-000000000002')$q$,'exceeds');
select set_config('test.actor','EMP-28',false);
select decide_fund_request_signature('TEST-B','hold',1000,'Review issue',fund_request_content_hash('TEST-B'),1);
select set_config('test.actor','TEST-ACCOUNTS',false);
select test_error($q$select record_signed_fund_request_payment('TEST-B',100,'2026-11-29','hold','10000000-0000-0000-0000-000000000003')$q$,'Payment blocked');
select test_assert((select paid_amount=300 from fund_requests where id='TEST-B'),'hold preserves paid history');
select set_config('test.actor','EMP-28',false);
select decide_fund_request_signature('TEST-B','approve',1000,'Issue resolved',fund_request_content_hash('TEST-B'),2);
select set_config('test.actor','TEST-ACCOUNTS',false);
select record_signed_fund_request_payment('TEST-B',700,'2026-11-29','balance','10000000-0000-0000-0000-000000000004');
select test_assert((select status='Paid' and paid_amount=1000 from fund_requests where id='TEST-B'),'balance fully settled');
select set_config('test.actor','EMP-28',false);
select test_error($q$select decide_fund_request_signature('TEST-B','reopen',1000,'Change',fund_request_content_hash('TEST-B'),3)$q$,'Payments exist');
select decide_fund_request_signature('TEST-A','approve',800,'A first partial approval',fund_request_content_hash('TEST-A'),0);
select test_assert((select status='Partially Approved' from fund_requests where id='TEST-A'),'A first supports partial authorization');
select set_config('test.actor','TEST-ACCOUNTS',false);
select record_signed_fund_request_payment('TEST-A',200,'2026-11-29','part','20000000-0000-0000-0000-000000000001');
select test_assert((select status='Partially Approved' and paid_amount=200 from fund_requests where id='TEST-A'),'partial status retained after partial payment');
select set_config('test.actor','EMP-28',false);
select decide_fund_request_signature('TEST-A','approve',800,'Validation after partial payment',fund_request_content_hash('TEST-A'),1);
select test_assert((select paid_amount=200 from fund_requests where id='TEST-A'),'CEO validation preserves partial payment');
select set_config('test.actor','EMP-26',false);
select decide_fund_request_signature('TEST-EDIT','recommend',1000,'',fund_request_content_hash('TEST-EDIT'),0);
select decide_fund_request_signature('TEST-EDIT','reopen',1000,'Correct category',fund_request_content_hash('TEST-EDIT'),1);
update fund_request_items set description='Corrected item' where fund_request_id='TEST-EDIT';
select test_assert((select b_status='Pending' and a_status='Pending' and signed_hash is null from fund_request_signatures where request_id='TEST-EDIT'),'correction clears both signatures');
select test_error($q$select decide_fund_request_signature('TEST-EDIT','recommend',1000,'',fund_request_content_hash('TEST-EDIT'),0)$q$,'changed');
select set_config('test.actor','EMP-28',false);
select decide_fund_request_signature('TEST-EDIT','reject',1000,'Not proceeding',fund_request_content_hash('TEST-EDIT'),2);
select test_assert((select status='Rejected' from fund_requests where id='TEST-EDIT'),'CEO cancels pending request');
select test_assert((select count(*)>=2 from erp_notifications where title='B: recommended for payment'),'A and B notifications created');
select set_config('test.actor','TEST-STAFF',false);
set role authenticated;
select public.test_assert((select count(*)=0 from fund_request_signatures where request_id='TEST-LEGACY'),'RLS hides another requester signature');
select public.test_error($q$update fund_request_signatures set a_status='Approved' where request_id='TEST-A'$q$,'permission denied');
select public.test_error($q$insert into fund_request_payments(id,request_id,date,amount) values('bypass','TEST-A',current_date,1)$q$,'permission denied');
reset role;
select set_config('test.actor','EMP-28',false);
select decide_fund_request_signature('TEST-LEGACY','approve',1000,'Validate historical request',fund_request_content_hash('TEST-LEGACY'),0);
select test_assert((select paid_amount=100 from fund_requests where id='TEST-LEGACY'),'legacy payment preserved during validation');
select 'A/B database integration tests passed' as result;

-- A reduction at B must survive the original four-status schema after migration.
select set_config('test.actor','EMP-26',false);
insert into fund_requests(id,submitted_by,description) values ('TEST-B-REDUCED','TEST-STAFF','Synthetic reduced recommendation');
insert into fund_request_items(fund_request_id,description,amount,rate) values('TEST-B-REDUCED','Synthetic item',1000,1000);
select decide_fund_request_signature('TEST-B-REDUCED','recommend',600,'Reduced scope',fund_request_content_hash('TEST-B-REDUCED'),0);
select test_assert((select status='Partially Approved' and approved_amount=600 from fund_requests where id='TEST-B-REDUCED'),'B can recommend less than requested');
select test_assert((select sum(amount)=1000 from fund_request_items where fund_request_id='TEST-B-REDUCED'),'original requested total retained');
select set_config('test.actor','EMP-28',false);
select decide_fund_request_signature('TEST-B-REDUCED','approve',600,'Validated reduced amount',fund_request_content_hash('TEST-B-REDUCED'),1);
select set_config('test.actor','TEST-ACCOUNTS',false);
select test_error($q$select record_signed_fund_request_payment('TEST-B-REDUCED',601,'2026-11-29','over reduced cap','30000000-0000-0000-0000-000000000001')$q$,'exceeds');
select record_signed_fund_request_payment('TEST-B-REDUCED',600,'2026-11-29','reduced authorization settled','30000000-0000-0000-0000-000000000002');
select test_assert((select status='Paid' and paid_amount=600 and approved_amount=600 from fund_requests where id='TEST-B-REDUCED'),'payment settles only the reduced authorization');

-- COO rejection is audited, blocks payment and can be overridden only by CEO.
select set_config('test.actor','EMP-26',false);
insert into fund_requests(id,submitted_by,description) values('TEST-B-REJECT','TEST-STAFF','Synthetic rejected request');
insert into fund_request_items(fund_request_id,description,amount,rate) values('TEST-B-REJECT','Synthetic item',1000,1000);
select test_error($q$select decide_fund_request_signature('TEST-B-REJECT','reject_b',1000,'',fund_request_content_hash('TEST-B-REJECT'),0)$q$,'Enter a reason');
select set_config('test.actor','TEST-ACCOUNTS',false);
select test_error($q$select decide_fund_request_signature('TEST-B-REJECT','reject_b',1000,'Not allowed',fund_request_content_hash('TEST-B-REJECT'),0)$q$,'Only COO');
select set_config('test.actor','EMP-26',false);
select decide_fund_request_signature('TEST-B-REJECT','reject_b',1000,'Incorrect request',fund_request_content_hash('TEST-B-REJECT'),0);
select test_assert((select b_status='Rejected' and b_by='EMP-26' and a_status='Pending' from fund_request_signatures where request_id='TEST-B-REJECT'),'B rejection with A review pending');
select test_assert((select status='Rejected' and approval_note='Incorrect request' from fund_requests where id='TEST-B-REJECT'),'request rejection reason retained');
select test_assert((select count(*)=1 from fund_request_signature_events where request_id='TEST-B-REJECT' and action='reject_b' and actor='EMP-26'),'B rejection audited');
select test_assert(exists(select 1 from erp_notifications where recipient_id='EMP-28' and title='B: request rejected'),'CEO notified of B rejection');
select test_error($q$select decide_fund_request_signature('TEST-B-REJECT','recommend',1000,'Self override',fund_request_content_hash('TEST-B-REJECT'),1)$q$,'CEO must reopen');
select test_error($q$select decide_fund_request_signature('TEST-A','reject_b',800,'Cannot overturn A',fund_request_content_hash('TEST-A'),2)$q$,'COO may reject only');
select set_config('test.actor','TEST-ACCOUNTS',false);
select test_error($q$select record_signed_fund_request_payment('TEST-B-REJECT',100,'2026-11-30','blocked rejection','40000000-0000-0000-0000-000000000001')$q$,'Payment blocked');
select set_config('test.actor','EMP-28',false);
select test_error($q$select decide_fund_request_signature('TEST-B-REJECT','approve',700,'',fund_request_content_hash('TEST-B-REJECT'),1)$q$,'reason for overriding');
select decide_fund_request_signature('TEST-B-REJECT','approve',700,'CEO reviewed and authorized reduced scope',fund_request_content_hash('TEST-B-REJECT'),1);
select test_assert((select b_status='Rejected' and a_status='Approved' and authorized_amount=700 from fund_request_signatures where request_id='TEST-B-REJECT'),'CEO override preserves B rejection');
select test_assert((select status='Partially Approved' and approved_amount=700 from fund_requests where id='TEST-B-REJECT'),'CEO override sets the authorized amount');
select set_config('test.actor','TEST-ACCOUNTS',false);
select record_signed_fund_request_payment('TEST-B-REJECT',700,'2026-11-30','CEO override payment','40000000-0000-0000-0000-000000000002');
select test_assert((select status='Paid' and paid_amount=700 from fund_requests where id='TEST-B-REJECT'),'CEO override permits the authorized payment');
