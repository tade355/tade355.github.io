// Disposable PostgreSQL only. No live connection or financial records.
import fs from 'node:fs';import assert from 'node:assert/strict';import {pathToFileURL} from 'node:url';
const {PGlite}=await import(pathToFileURL(process.env.PGLITE_MODULE).href),db=new PGlite();
try{
await db.exec(fs.readFileSync(new URL('./ab-signatures/fixture.sql',import.meta.url),'utf8'));
await db.exec(fs.readFileSync(new URL('../erp/supabase/20261129_ab_fund_request_signatures.sql',import.meta.url),'utf8'));
const before=(await db.query("select signed_hash from fund_request_signatures where request_id='TEST-LEGACY'")).rows[0].signed_hash;
const flags=(await db.query("select relrowsecurity,relacl from pg_class where oid='fund_request_items'::regclass")).rows[0];
const sql=fs.readFileSync(new URL('../erp/supabase/20261216030250_request_entry_suggestions.sql',import.meta.url),'utf8');await db.exec(sql);await db.exec(sql);
assert.equal((await db.query("select fund_request_content_hash('TEST-LEGACY') h")).rows[0].h,before);
assert.equal((await db.query("select signed_hash from fund_request_signatures where request_id='TEST-LEGACY'")).rows[0].signed_hash,before);
assert.deepEqual((await db.query("select relrowsecurity,relacl from pg_class where oid='fund_request_items'::regclass")).rows[0],flags);
await db.exec(`grant insert,update on fund_requests,fund_request_items to authenticated;
create policy test_write_request on fund_requests for insert to authenticated with check(submitted_by=current_employee_id());
select set_config('test.actor','TEST-STAFF',false);set role authenticated;
insert into fund_requests(id,status,cost_head,submitted_by) values('NEW-REQUEST','Pending','Administration','TEST-STAFF');
insert into fund_request_items(fund_request_id,description,amount,quantity,rate,account_name,account_number,bank_name,supplier_name,category_review)
values('NEW-REQUEST','Office forms',1000,2,500,'Different Payee','0000000000','Test Bank','  Actual Provider  ','{"confirmed":true,"category":"Administration","confirmedBy":"EMP-28","reviewedByApprover":true}');`);
let item=(await db.query("select * from fund_request_items where fund_request_id='NEW-REQUEST'")).rows[0];
assert.equal(item.supplier_name,'Actual Provider');assert.equal(item.account_name,'Different Payee');assert.equal(Number(item.amount),1000);assert.equal(Number(item.quantity),2);assert.equal(Number(item.rate),500);
assert.equal(item.category_review.confirmedBy,'TEST-STAFF');assert.equal(item.category_review.reviewedByApprover,false);assert.equal(item.category_review.itemDescription,'Office forms');
await assert.rejects(db.exec(`update fund_request_items set category_review='{"confirmed":false,"category":"Administration"}' where fund_request_id='NEW-REQUEST'`),/Confirm the request category/);
await assert.rejects(db.exec(`update fund_request_items set category_review='{"confirmed":true,"category":"Maintenance"}' where fund_request_id='NEW-REQUEST'`),/category changed/);
const hash=(await db.query("select fund_request_content_hash('NEW-REQUEST') h")).rows[0].h;
await db.exec(`reset role;select set_config('test.actor','EMP-26',false);set role authenticated;update fund_request_items set category_review='{"confirmed":true,"category":"Administration"}' where fund_request_id='NEW-REQUEST';`);
item=(await db.query("select * from fund_request_items where fund_request_id='NEW-REQUEST'")).rows[0];assert.equal(item.category_review.reviewedByApprover,true);assert.equal(item.category_review.confirmedBy,'EMP-26');
assert.equal((await db.query("select fund_request_content_hash('NEW-REQUEST') h")).rows[0].h,hash,'review metadata must not revoke existing approvals');
await db.exec("update fund_request_items set supplier_name='Another Provider' where fund_request_id='NEW-REQUEST'");
assert.notEqual((await db.query("select fund_request_content_hash('NEW-REQUEST') h")).rows[0].h,hash,'supplier changes remain material');
await db.exec('reset role;set role anon');await assert.rejects(db.query('select supplier_name,category_review from fund_request_items'),/permission denied/);
console.log('PASS: repeat-safe schema, old approvals/hash/ACL unchanged, supplier separate from payee, figures unchanged, server-stamped reviewer cannot be forged, invalid confirmations rejected, supplier changes require renewed review.');
}finally{await db.close();}
