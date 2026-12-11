import test from 'node:test';
import assert from 'node:assert/strict';
import { messageRecordPath, messageUnread, messageTime } from './messageRules.js';
test('only supported same-origin ERP record links are accepted',()=>{
 assert.equal(messageRecordPath('https://tade355.github.io/erp/#/fundRequests?record=FR-1'),'#/fundRequests?record=FR-1');
 assert.equal(messageRecordPath('#/dailyStatus?tab=Faults+%26+repairs'),'#/dailyStatus?tab=Faults+%26+repairs');
 for(const x of ['javascript:alert(1)','https://other.test/erp/#/operations','#/backup','https://tade355.github.io/other/#/operations','#/operations?x=<script>'])assert.equal(messageRecordPath(x),null);
 assert.equal(messageRecordPath(''),'');
});
test('unread totals and Lagos 12-hour message times',()=>{
 assert.equal(messageUnread([{unread:2},{unread:'3'},{unread:-1}]),5);
 assert.match(messageTime('2026-12-11T13:00:00Z'),/2:00 pm/i);
});
