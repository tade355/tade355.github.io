import test from 'node:test';import assert from 'node:assert/strict';
import {notificationRequestId,groupNotifications} from './notificationGroups.js';
const row=(id,title,date,extra={})=>({id,title,created_at:date,target_path:'#/fundRequests',message:'Hydraulic oil (FR-468)',read_at:null,...extra});
test('request identity uses explicit source references and excludes tasks and unrelated routes',()=>{
 assert.equal(notificationRequestId(row('1','Request paid','',{event_key:'fund:FR-468:Paid',message:'Mentions FR-467'})),'FR-468');
 assert.equal(notificationRequestId(row('1','B: recommended for payment','',{message:'FR-468 — Parts'})),'FR-468');
 assert.equal(notificationRequestId(row('1','Payment reminder · FR-468','',{target_path:'#/accounting?tab=Request+Payments'})),'FR-468');
 assert.equal(notificationRequestId(row('1','Request update','',{message:'FR-468 and FR-467'})),null);
 assert.equal(notificationRequestId(row('1','Request paid','',{action_id:'TASK'})),null);
 assert.equal(notificationRequestId(row('1','Request paid','',{target_path:'#/projects'})),null);
});
test('latest event first, payment wins exact timestamp tie, later hold remains latest',()=>{
 const groups=groupNotifications([row('1','B: recommended for payment','2026-12-13T08:00:00Z'),row('2','Request approved','2026-12-13T08:00:00Z'),row('3','Request paid','2026-12-13T08:00:00Z')]);
 assert.equal(groups.length,1);assert.deepEqual(groups[0].rows.map(r=>r.id),['3','2','1']);assert.equal(groups[0].unread,3);
 assert.equal(groupNotifications([...groups[0].rows,row('4','A: payment held','2026-12-13T09:00:00Z')])[0].latest.id,'4');
});
test('mixed read history stays with its unread request and request numbers remain distinct',()=>{
 const groups=groupNotifications([row('1','Request paid','2026-12-13',{read_at:'read'}),row('2','Request approved','2026-12-12'),row('3','Request paid','2026-12-11',{message:'Parts (FR-4680)'})]);
 assert.equal(groups.length,2);assert.equal(groups[0].unread,1);assert.equal(groups[0].rows.length,2);assert.equal(groups[1].requestId,'FR-4680');
});
test('unrelated alerts are not merged and input rows are not mutated',()=>{
 const rows=[row('1','Notice','2026-12-12'),row('2','Notice','2026-12-13')],before=JSON.stringify(rows);
 assert.equal(groupNotifications(rows).length,2);assert.equal(JSON.stringify(rows),before);
});
