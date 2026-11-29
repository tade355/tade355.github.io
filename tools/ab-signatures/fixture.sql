-- Synthetic integration fixture only. Never run this file in production.
create role authenticated nologin;
create role anon nologin;
create schema auth;
create table employees(id text primary key,auth_user_id uuid,access_tier text,status text default 'Active');
insert into employees values
 ('EMP-26','00000000-0000-0000-0000-000000000026','Admin','Active'),
 ('EMP-28','00000000-0000-0000-0000-000000000028','Admin','Active'),
 ('TEST-ACCOUNTS','00000000-0000-0000-0000-000000000001','Accounts','Active'),
 ('TEST-STAFF','00000000-0000-0000-0000-000000000002','Staff','Active');
create function current_employee_id() returns text language sql stable as $$select nullif(current_setting('test.actor',true),'')$$;
create function current_employee_tier() returns text language sql stable security definer set search_path=public as $$select access_tier from employees where id=current_employee_id()$$;
create function auth.uid() returns uuid language sql stable security definer set search_path=public as $$select auth_user_id from employees where id=current_employee_id()$$;
create table fund_requests(
 id text primary key,date date default current_date,project text,submitted_by text,description text,cost_head text,equipment text,
 status text default 'Pending' constraint fund_requests_status_check check(status in ('Pending','Approved','Rejected','Paid')),approved_by text,approved_amount numeric,approval_note text,remainder_decision text,
 paid_at date,paid_amount numeric,payment_reference text,updated_at timestamptz default now(),created_at timestamptz default now()
);
create table fund_request_items(id uuid primary key default gen_random_uuid(),fund_request_id text references fund_requests(id),
 description text,amount numeric,quantity numeric default 1,rate numeric,account_name text,account_number text,bank_name text,sort_order int default 0);
create table fund_request_payments(id text primary key,request_id text references fund_requests(id),date date,amount numeric check(amount>0),
 reference text,notes text,created_at timestamptz default now(),updated_at timestamptz default now());
create table erp_notifications(recipient_id text,event_key text,title text,message text,target_path text,unique(recipient_id,event_key));
grant usage on schema public,auth to authenticated,anon;
grant select on employees,fund_requests,fund_request_items,fund_request_payments to authenticated;
grant insert,update,delete on fund_request_payments to authenticated;
alter table fund_requests enable row level security;
create policy test_request_visibility on fund_requests for select to authenticated using
 (current_employee_tier() in ('Admin','Accounts') or submitted_by=current_employee_id());
insert into fund_requests(id,status,approved_by,approved_amount,paid_amount) values
 ('TEST-LEGACY','Approved','EMP-26',1000,100);
insert into fund_request_items(fund_request_id,description,amount) values('TEST-LEGACY','Synthetic historical item',1000);
