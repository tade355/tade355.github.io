\set ON_ERROR_STOP on
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
select test_assert(public.can_manage_maintenance_links(),'Admin can manage links');
insert into maintenance_job_links(id,job_id,source_collection,source_id,component,stage,event_date,quantity,unit,allocation_amount,notes)
values('LINK-A','JOB-A','fundRequests','REQ-A','Parts','Requested','2020-01-02',6,'piece',60,'Allocated share');
select test_assert((select source_snapshot->>'amount'='100' from maintenance_job_links where id='LINK-A'),'Source snapshot is authoritative');
select test_error($q$insert into maintenance_job_links(id,job_id,source_collection,source_id,component,stage,event_date,quantity,allocation_amount,notes) values('OVER','JOB-B','fundRequests','REQ-A','Parts','Requested','2020-01-02',4,50,'Shared')$q$,'exceed.*amount');
select test_error($q$insert into maintenance_job_links(id,job_id,source_collection,source_id,component,stage,event_date,quantity,allocation_amount,notes) values('OVER','JOB-B','fundRequests','REQ-A','Parts','Requested','2020-01-02',5,40,'Shared')$q$,'exceed.*quantity');
insert into maintenance_job_links(id,job_id,source_collection,source_id,component,stage,event_date,quantity,unit,allocation_amount,notes)
values('LINK-B','JOB-B','fundRequests','REQ-A','Parts','Requested','2020-01-02',4,'piece',40,'Allocated share');
select test_error($q$update maintenance_job_links set stage='Installed / used' where id='LINK-A'$q$,'Requests can record');
select test_error($q$update maintenance_job_links set stage='Received',notes='' where id='LINK-A'$q$,'Describe');
update maintenance_job_links set stage='Received',notes='Physically received six filters' where id='LINK-A';
select test_error($q$insert into maintenance_job_links(id,job_id,source_collection,source_id,component,stage,event_date,quantity,notes) values('WRONG','JOB-B','dozerPartWithdrawals','ISS-A','Parts','Installed / used','2020-01-03',1,'Installed')$q$,'belong.*dozer');
insert into maintenance_job_links(id,job_id,source_collection,source_id,component,stage,event_date,quantity,notes)
 values('ISS-LINK','JOB-A','dozerPartWithdrawals','ISS-A','Parts','Installed / used','2020-01-03',2,'Installed two filters');
select test_error($q$update maintenance_logs set status='Completed' where id='JOB-A'$q$,'completion date');
update maintenance_logs set status='Completed',completed_date='2020-01-04',work_done='Engine service completed',vendor_name='Example mechanic',hour_meter=200,next_service_hours=450 where id='JOB-A';
select test_error($q$update maintenance_logs set equipment='OTHER' where id='JOB-A'$q$,'Unlink reviewed evidence');
update fund_requests set status='Paid' where id='REQ-A';
update maintenance_job_links set notes='Received; payment status updated separately' where id='LINK-A';
update fund_request_items set amount=120 where id='LINE-A';
select test_error($q$update maintenance_job_links set notes='Silent source replacement' where id='LINK-A'$q$,'Source changed');
update maintenance_job_links set active=false,notes='Source changed: review and relink' where id='LINK-A';
select test_assert((select count(*)>=4 from maintenance_job_link_audit),'Changes and unlink are audited');
select test_assert((select count(*)=1 from dozer_part_withdrawals),'Linking did not create stock movements');
select test_assert((select count(*)=1 from fund_requests),'Linking did not create another request');
select test_assert((select cost=0 from maintenance_logs where id='JOB-A'),'Linking did not create another expense');
select test_error($q$insert into maintenance_job_link_audit(link_id,action) values('FAKE','Changed')$q$,'permission denied');
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
select test_assert((select count(*)=0 from maintenance_job_links),'Staff cannot read financial link metadata');
select test_assert((select count(*)=0 from maintenance_job_link_audit),'Staff cannot read link audit');
select test_error($q$insert into maintenance_job_links(id,job_id,source_collection,source_id,component,stage,event_date,allocation_amount) values('STAFF','JOB-B','fundRequests','REQ-A','Parts','Requested','2020-01-02',0)$q$,'Admin or Accounts|row.level security');
reset role;
select test_assert(exists(select 1 from pg_policies where tablename='maintenance_logs' and policyname='existing_log_access'),'Existing source access policy preserved');
select 'Maintenance link and RLS assertions passed' as result;
