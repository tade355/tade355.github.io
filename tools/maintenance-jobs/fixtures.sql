\set ON_ERROR_STOP on
create role anon;
create role authenticated;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
grant usage on schema public,auth to authenticated;
create table employees(id text primary key,auth_user_id uuid,access_tier text,status text,archived_at timestamptz);
insert into employees values ('EMP-TEST-A','00000000-0000-0000-0000-000000000001','Admin','Active',null),('EMP-TEST-S','00000000-0000-0000-0000-000000000002','Staff','Active',null);
create table maintenance_logs(id text primary key,date date,equipment text,project text,type text,status text,description text,work_done text,vendor_name text,contractor_name text,performed_by text,hour_meter numeric,next_service_hours numeric,cost numeric);
create table fund_requests(id text primary key,date date,equipment text,project text,status text);
create table fund_request_items(id text primary key,fund_request_id text,sort_order integer,description text,quantity numeric,unit text,amount numeric);
create table purchase_orders(id text primary key,date date,equipment text,project text,status text);
create table purchase_order_items(id text primary key,purchase_order_id text,sort_order integer,description text,qty numeric,unit text,price numeric);
create table expenses(id text primary key,date date,equipment text,project text,status text,description text,amount numeric);
create table dozer_part_withdrawals(id text primary key,date date,equipment text,part_name text,quantity numeric);
create table inventory_withdrawals(id text primary key,date date,equipment text,item_name text,quantity numeric);
alter table maintenance_logs enable row level security;
create policy existing_log_access on maintenance_logs for all to authenticated using(true) with check(true);
grant select on employees,fund_requests,fund_request_items,purchase_orders,purchase_order_items,expenses,dozer_part_withdrawals,inventory_withdrawals to authenticated;
grant select,update on maintenance_logs,fund_requests,fund_request_items to authenticated;
insert into maintenance_logs(id,date,equipment,type,status,description,cost) values
 ('JOB-A','2020-01-01','TEST-A','Service','In Progress','Engine repair',0),
 ('JOB-B','2020-01-01','TEST-B','Repair','Scheduled','Hydraulic repair',0);
insert into fund_requests values ('REQ-A','2020-01-02',null,'Example','Approved');
insert into fund_request_items values ('LINE-A','REQ-A',0,'Filters',10,'piece',100);
insert into dozer_part_withdrawals values ('ISS-A','2020-01-03','TEST-A','Filters',2);
create function test_assert(ok boolean,msg text) returns void language plpgsql as $$begin if ok is distinct from true then raise exception 'ASSERT: %',msg;end if;end$$;
create function test_error(command text,pattern text) returns void language plpgsql as $$
declare caught boolean:=false;begin begin execute command;exception when others then
 if sqlerrm !~* pattern then raise exception 'Wrong error: % (wanted %)',sqlerrm,pattern;end if;caught:=true;end;
 if not caught then raise exception 'Expected failure: %',command;end if;end$$;
