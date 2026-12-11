// Synthetic Postgres/RLS test. Does not connect to production or use credentials.
const {PGlite}=require('@electric-sql/pglite');
const fs=require('fs'),assert=require('node:assert/strict');
(async()=>{
 const db=new PGlite();
 await db.exec(`create role anon;create role authenticated;create schema auth;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
 create table employees(id text primary key,name text,status text,archived_at timestamptz,access_tier text,can_manage_all_projects boolean default false,assigned_project text,auth_user_id uuid);
 create table projects(name text primary key);
 create function current_employee_id() returns text language sql stable security definer as $$select id from employees where auth_user_id=auth.uid() and status='Active'$$;
 create table erp_notifications(recipient_id text,event_key text,title text,message text,target_path text,created_at timestamptz default now(),read_at timestamptz,unique(recipient_id,event_key));
 insert into projects values('Project A'),('Project B');
 insert into employees(id,name,status,access_tier,assigned_project,auth_user_id) values
 ('A','Person A','Active','Staff','Project A','00000000-0000-0000-0000-000000000001'),
 ('B','Person B','Active','Supervisor','Project A','00000000-0000-0000-0000-000000000002'),
 ('C','Person C','Active','Staff','Project B','00000000-0000-0000-0000-000000000003'),
 ('D','Administrator','Active','Admin','','00000000-0000-0000-0000-000000000004');`);
 await db.exec(fs.readFileSync('erp/supabase/20261211_private_messages.sql','utf8'));
 async function as(n){await db.exec(`reset role;select set_config('test.uid','00000000-0000-0000-0000-${String(n).padStart(12,'0')}',false);set role authenticated;`);}
 async function scalar(sql,args=[]){return Object.values((await db.query(sql,args)).rows[0])[0];}
 async function deny(sql,args=[]){await assert.rejects(()=>db.query(sql,args));}
 await as(1);
 const direct=await scalar('select erp_chat_open($1,null)',['B']);
 assert.equal(await scalar('select erp_chat_open($1,null)',['B']),direct);
 const id='10000000-0000-0000-0000-000000000001';
 await db.query('select erp_chat_send($1,$2,$3,$4)',[direct,id,'Hello','#/operations']);
 await db.query('select erp_chat_send($1,$2,$3,$4)',[direct,id,'Hello','#/operations']);
 assert.equal(await scalar('select count(*)::int from erp_messages'),1,'retry must be idempotent');
 await deny('select erp_chat_send($1,$2,$3,$4)',[direct,id,'Changed','']);
 await deny("insert into erp_messages(id,conversation_id,seq,sender_id,body) values(gen_random_uuid(),$1,2,'B','Forged')",[direct]);
 await as(2);assert.equal((await scalar('select erp_chat_inbox()'))[0].unread,1);
 await db.query('select erp_chat_read($1,1)',[direct]);assert.equal((await scalar('select erp_chat_inbox()'))[0].unread,0);
 await db.query('select erp_chat_read($1,0)',[direct]);assert.equal(await scalar('select last_seq::int from erp_message_reads'),1,'read cursor cannot move backwards');
 await as(4);assert.equal(await scalar('select count(*)::int from erp_messages'),0,'Admin is not a direct-message participant');
 await as(3);await deny('select erp_chat_send($1,gen_random_uuid(),$2,$3)',[direct,'Intrusion','']);
 await deny("select erp_chat_open(null,'Project A')");
 await as(1);const project=await scalar("select erp_chat_open(null,'Project A')");
 await db.query('select erp_chat_send($1,gen_random_uuid(),$2,$3)',[project,'Project work','']);
 await deny('select erp_chat_send($1,gen_random_uuid(),$2,$3)',[project,'Unsafe link','javascript:alert(1)']);
 await as(2);assert.equal(await scalar('select count(*)::int from erp_messages where conversation_id=$1',[project]),1);
 await db.exec("reset role;update employees set assigned_project='Project B' where id='B';");
 await as(2);assert.equal(await scalar('select count(*)::int from erp_messages where conversation_id=$1',[project]),0,'former members lose project history access');
 await deny('select erp_chat_read($1,1)',[project]);
 await db.exec("reset role;update employees set archived_at=now() where id='B';");
 await as(2);await deny('select erp_chat_send($1,gen_random_uuid(),$2,$3)',[direct,'Archived','']);
 await db.exec('reset role;set role anon;');await deny('select erp_chat_inbox()');
 await db.close();console.log('PASS: private-message RLS, project reassignment, forged writes, read cursors, retry idempotency, links and inactive accounts.');
})().catch(e=>{console.error(e);process.exitCode=1;});
