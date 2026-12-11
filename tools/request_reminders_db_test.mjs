// Isolated synthetic Postgres test. Never connects to Supabase.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
const { PGlite } = await import(process.env.PGLITE_MODULE ? pathToFileURL(process.env.PGLITE_MODULE).href : '@electric-sql/pglite');
const db=new PGlite();
try {
 await db.exec(fs.readFileSync('tools/ab-signatures/fixture.sql','utf8'));
 await db.exec(`alter table employees add column name text;update employees set name=id;
 insert into employees values('OTHER','00000000-0000-0000-0000-000000000003','Staff','Active','Other');
 insert into fund_requests(id,status,submitted_by,approved_amount,paid_amount) values
 ('REM-PENDING','Pending','TEST-STAFF',null,0),('REM-PAY','Approved','TEST-STAFF',1000,0),
 ('REM-PAID','Paid','TEST-STAFF',1000,1000),('REM-HOLD','Approved','TEST-STAFF',1000,0),
 ('REM-EDIT','Approved','TEST-STAFF',1000,0),('REM-NODUE','Approved','TEST-STAFF',1000,1000);
 insert into fund_request_items(fund_request_id,description,amount) select id,'Synthetic test item',1000 from fund_requests where id like 'REM-%';`);
 await db.exec(fs.readFileSync('erp/supabase/20261129_ab_fund_request_signatures.sql','utf8'));
 await db.exec(`update fund_request_signatures set a_status='Held' where request_id='REM-HOLD';
 update fund_request_signatures set signed_hash='stale' where request_id='REM-EDIT';`);
 const migration=fs.readFileSync('erp/supabase/20261211_fund_request_reminders.sql','utf8');
 await db.exec(migration);await db.exec(migration); // rerunnable installation
 const before=(await db.query(`select to_jsonb(r) value from fund_requests r where id='REM-PAY'`)).rows[0].value;
 const signedBefore=(await db.query(`select to_jsonb(s) value from fund_request_signatures s where request_id='REM-PAY'`)).rows[0].value;
 async function actor(who){await db.exec(`reset role;select set_config('test.actor','${who}',false);set role authenticated;`);}
 let n=0;
 const token=()=>`10000000-0000-0000-0000-${String(++n).padStart(12,'0')}`;
 const send=(id,kind,t=token())=>db.query(`select send_fund_request_reminder($1,$2,'Synthetic reminder',$3) id`,[id,kind,t]);
 await actor('TEST-STAFF');
 const retryToken=token();const first=await send('REM-PENDING','approval',retryToken);
 assert.equal((await send('REM-PENDING','approval',retryToken)).rows[0].id,first.rows[0].id);
 await assert.rejects(send('REM-PENDING','payment'),/current B recommendation/);
 const paymentToken=token();await send('REM-PAY','payment',paymentToken);
 await assert.rejects(send('REM-PAY','payment'),/Wait one hour/);
 await assert.rejects(send('REM-PAID','payment'),/paid, rejected or held/);
 await assert.rejects(send('REM-HOLD','payment'),/paid, rejected or held/);
 await assert.rejects(send('REM-EDIT','payment'),/current B recommendation/);
 await assert.rejects(send('REM-NODUE','payment'),/No authorized balance/);
 assert.equal((await db.query('select fund_request_reminder_states() states')).rows[0].states.length,2);
 await actor('EMP-28');await assert.rejects(send('REM-PAY','payment'),/Wait one hour/);
 await send('REM-PAY','approval'); // independent kind, CEO may remind COO
 await actor('OTHER');
 await assert.rejects(send('REM-PAY','approval'),/Only the requester/);
 assert.deepEqual((await db.query('select fund_request_reminder_states() states')).rows[0].states,[]);
 await actor('TEST-ACCOUNTS');await assert.rejects(send('REM-PAY','payment'),/Only the requester/);
 await assert.rejects(db.query(`insert into fund_request_reminders(request_id,kind,actor,token) values('REM-PAY','payment','TEST-ACCOUNTS',$1)`,[token()]),/permission denied/);
 await db.exec('reset role');
 assert.equal((await db.query(`select count(*)::int n from fund_request_reminders`)).rows[0].n,3);
 assert.equal((await db.query(`select count(*)::int n from erp_notifications where title like 'Payment reminder%'`)).rows[0].n,3);
 assert.deepEqual((await db.query(`select to_jsonb(r) value from fund_requests r where id='REM-PAY'`)).rows[0].value,before);
 assert.deepEqual((await db.query(`select to_jsonb(s) value from fund_request_signatures s where request_id='REM-PAY'`)).rows[0].value,signedBefore);
 await db.exec(`update fund_request_reminders set sent_at=now()-interval '2 hours' where kind='payment'`);
 await actor('EMP-26');await send('REM-PAY','payment');
 await db.exec('reset role');assert.equal((await db.query('select count(*)::int n from fund_request_reminders')).rows[0].n,4);
 console.log('Reminder SQL passed: permissions, RLS, notifications, retry deduplication, shared cooldown, payment/hold/hash guards, immutable request and signatures, rerunnable migration.');
} finally { await db.close(); }
