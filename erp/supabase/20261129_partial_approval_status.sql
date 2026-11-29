-- Correct the original four-status constraint so reduced approvals can be saved.
-- Preserves existing requests, authorization checks and payment history.
begin;
alter table public.fund_requests drop constraint if exists fund_requests_status_check;
alter table public.fund_requests add constraint fund_requests_status_check
 check (status in ('Pending','Approved','Partially Approved','Rejected','Paid'));
commit;
