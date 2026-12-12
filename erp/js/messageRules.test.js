import test from 'node:test';
import assert from 'node:assert/strict';
import { messageRecordPath, messageUnread, messageTime, messageReaders, messageDay, messageInitials, chatActive, chatStatusLabel } from './messageRules.js';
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

test('read eyes require another participant to acknowledge this sequence',()=>{
 const row={seq:5};assert.deepEqual(messageReaders(row,[{employee_id:'me',last_seq:9},{employee_id:'other',last_seq:4}], 'me'),[]);
 assert.deepEqual(messageReaders(row,[{employee_id:'other',last_seq:5},{employee_id:'other',last_seq:10}], 'me'),['other']);
});
test('unknown presence never masquerades as offline or available',()=>{assert.equal(chatStatusLabel(null),'Presence unavailable');assert.equal(chatStatusLabel('offline'),'Offline');assert.equal(chatStatusLabel('busy'),'Busy');});
test('chat dates use Nigeria time and names render as plain initials',()=>{assert.equal(messageDay('2026-12-11T23:30:00Z'),'12 December 2026');assert.equal(messageInitials('Mara Test'),'MT');});
test('automatic availability requires focus, visibility and recent interaction',()=>{assert.equal(chatActive(0,299999,true,true),true);assert.equal(chatActive(0,300000,true,true),false);assert.equal(chatActive(0,100,true,false),false);assert.equal(chatActive(0,100,false,true),false);});
