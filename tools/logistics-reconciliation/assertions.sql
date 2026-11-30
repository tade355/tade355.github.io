\set ON_ERROR_STOP on
create table public.fund_requests(id text primary key,project text,status text default 'Pending');
create table public.fund_request_items(id uuid primary key default gen_random_uuid(),fund_request_id text references fund_requests(id),amount numeric);
create table public.fuel_workflows(id text primary key,kind text,project text,data jsonb);
\i erp/supabase/20261130_logistics_cost_basis.sql

begin;
insert into fund_requests(id,project) values('R1','Site A'),('R2','Site A'),('R3','Site B');
insert into fund_request_items(fund_request_id,amount,cost_basis) values
('R1',100,jsonb_build_object('component','Diesel transport','treatment','Incurred','incurredDate','2026-01-01','eventRef','event-1'));
-- Same event split between dozers is still one source, not a duplicate trip.
insert into fund_request_items(fund_request_id,amount,cost_basis) values
('R1',100,jsonb_build_object('component','Diesel transport','treatment','Incurred','incurredDate','2026-01-01','eventRef','event-1'));
do $$ begin
  begin
    insert into fund_request_items(fund_request_id,amount,cost_basis) values
    ('R2',200,jsonb_build_object('component','Diesel transport','treatment','Incurred','incurredDate','2026-01-01','eventRef','event-2'));
    raise exception 'Expected duplicate prevention';
  exception when others then
    if sqlerrm not like 'Transport cost already recorded%' then raise; end if;
  end;
  begin
    perform validate_logistics_cost_basis('{"component":"Diesel transport","treatment":"Additional","incurredDate":"2026-01-01","eventRef":"extra"}');
    raise exception 'Expected reason requirement';
  exception when others then
    if sqlerrm not like 'Additional trips require%' then raise; end if;
  end;
  begin
    perform validate_logistics_cost_basis(jsonb_build_object('component','Diesel transport','treatment','Incurred',
      'incurredDate',to_char(current_date+10,'YYYY-MM-DD'),'eventRef','future'));
    raise exception 'Expected future actual rejection';
  exception when others then
    if sqlerrm not like 'Future costs%' then raise; end if;
  end;
  perform validate_logistics_cost_basis(jsonb_build_object('component','Diesel transport','treatment','Estimate',
    'incurredDate',to_char(current_date+10,'YYYY-MM-DD'),'eventRef','future'));
end $$;
insert into fund_request_items(fund_request_id,amount,cost_basis) values
('R2',300,jsonb_build_object('component','Staff transport','treatment','Incurred','incurredDate','2026-01-01','eventRef','staff')),
('R2',400,jsonb_build_object('component','Diesel transport','treatment','Additional','incurredDate','2026-01-01','eventRef','extra','serviceRef','Trip B','note','Separate delivery')),
('R3',500,jsonb_build_object('component','Diesel transport','treatment','Incurred','incurredDate','2026-01-01','eventRef','other-project'));
do $$ begin
  begin
    insert into fund_request_items(fund_request_id,amount,cost_basis) values
    ('R1',400,jsonb_build_object('component','Diesel transport','treatment','Additional','incurredDate','2026-01-01','eventRef','duplicate-extra','serviceRef','trip b','note','Another trip'));
    raise exception 'Expected reference duplicate rejection';
  exception when others then
    if sqlerrm not like 'Transport cost already recorded%' then raise; end if;
  end;
end $$;
insert into fund_request_items(fund_request_id,amount,cost_basis) values
('R2',200,jsonb_build_object('component','Diesel transport','treatment','Linked','incurredDate','2026-01-01','eventRef','link','sourceRef','request:R1:event-1'));
update fund_requests set status='Paid' where id='R1';
do $$ begin
 if(select sum(amount) from fund_request_items where fund_request_id='R1')<>200 then raise exception 'Payment changed incurred costs'; end if;
 begin
   insert into fuel_workflows values('W1','Cost','Site A',
    '{"category":"Diesel transport","costTreatment":"Incurred","incurredDate":"2026-01-01","incurredTo":"2026-01-02","amount":300}');
   raise exception 'Expected dated workflow requirement';
 exception when others then
   if sqlerrm not like 'Transport requires one service date%' then raise; end if;
 end;
end $$;
rollback;
