import test from 'node:test';
import assert from 'node:assert/strict';
import { compareRequestSubmissions, formatRequestSubmission, reminderKinds, canSendRequestReminder, reminderWait, activeRequestReminder, compareReminderQueue } from './requestReminderRules.js';
import { groupApprovedPayments } from './approvalQueue.js';
const request={id:'FR-1',submittedBy:'staff',status:'Approved',approvedAmount:100,paidAmount:0};
const signed={a_status:'Pending',b_status:'Recommended',signed_hash:'a',current_hash:'a',authorized_amount:100};
test('submission order uses original timestamps rather than date edits, approval times or IDs',()=>{
 const rows=[{id:'FR-99',createdAt:'2026-12-01T09:00:00Z',date:'2026-12-12',updatedAt:'2026-12-12T12:00:00Z'},
 {id:'FR-2',createdAt:'2026-12-01T10:00:00Z',date:'2026-11-01'},
 {id:'FR-3',createdAt:'2026-12-01T10:00:00Z'}];
 assert.deepEqual(rows.sort(compareRequestSubmissions).map(r=>r.id),['FR-3','FR-2','FR-99']);
 assert.ok(formatRequestSubmission(rows[0]).includes('WAT'));
 assert.match(formatRequestSubmission({date:'2026-11-01'}),/time unavailable/);
});
test('requester and either named authority can send; unrelated staff and Accounts cannot',()=>{
 for(const actor of ['staff','EMP-26','EMP-28'])assert.equal(canSendRequestReminder(request,actor),true);
 for(const actor of [null,'unrelated','accounts'])assert.equal(canSendRequestReminder(request,actor),false);
});
test('approval and payment reminders follow separate live authorization states',()=>{
 assert.deepEqual(reminderKinds({...request,status:'Pending'},null),['approval']);
 assert.deepEqual(reminderKinds(request,signed),['approval','payment']);
 assert.deepEqual(reminderKinds(request,{...signed,a_status:'Approved'}),['payment']);
 assert.deepEqual(reminderKinds(request,{...signed,current_hash:'changed'}),['approval']);
 for(const status of ['Paid','Rejected'])assert.deepEqual(reminderKinds({...request,status},signed),[]);
 for(const a_status of ['Held','Rejected'])assert.deepEqual(reminderKinds(request,{...signed,a_status}),[]);
 assert.deepEqual(reminderKinds({...request,paidAmount:100},signed),['approval']);
});
test('cooldown is shared per request and kind; reminder history does not resurrect completed payment',()=>{
 const state={payment:{kind:'payment',actor:'staff',sent_at:'2026-12-11T10:00:00Z'}};
 assert.equal(reminderWait(state,'payment',Date.parse('2026-12-11T10:30:00Z')),30);
 assert.equal(reminderWait(state,'approval',Date.parse('2026-12-11T10:30:00Z')),0);
 assert.equal(reminderWait(state,'payment',Date.parse('2026-12-11T11:00:00Z')),0);
 assert.equal(activeRequestReminder({...request,status:'Paid'},signed,state),null);
 assert.equal(activeRequestReminder(request,signed,state),state.payment);
});
test('reminder queue resurfaces old requests without changing the chronological base list',()=>{
 const old={...request,createdAt:'2026-11-01T10:00:00Z'},newer={...request,id:'FR-2',createdAt:'2026-12-11T10:00:00Z'};
 const signatures=new Map([[old.id,signed],[newer.id,signed]]);
 const reminders=new Map([[old.id,{payment:{kind:'payment',sent_at:'2026-12-11T11:00:00Z'}}]]);
 assert.deepEqual([old,newer].sort(compareRequestSubmissions).map(r=>r.id),['FR-2','FR-1']);
 assert.deepEqual([newer,old].sort((a,b)=>compareReminderQueue(a,b,signatures,reminders)).map(r=>r.id),['FR-1','FR-2']);
 const groups=groupApprovedPayments([old,newer],new Map(),new Date('2026-12-11T13:00:00Z'),{sortBySubmission:true,signatures,reminders});
 assert.equal(groups[0].rows[0].id,old.id);assert.equal(groups[1].rows[0].id,newer.id);
});
test('payments are grouped by original submission in WAT; old requests approved today stay old',()=>{
 const rows=[{...request,id:'old',createdAt:'2026-11-01T10:00:00Z',approvedAt:'2026-12-11T12:00:00Z'},
 {...request,id:'today',createdAt:'2026-12-10T23:30:00Z'},
 {...request,id:'yesterday',createdAt:'2026-12-10T09:00:00Z'}];
 const groups=groupApprovedPayments(rows,new Map(),new Date('2026-12-11T13:00:00Z'),{sortBySubmission:true});
 assert.deepEqual(groups.map(g=>g.rows.map(r=>r.id)),[[],['today'],['yesterday'],['old']]);
});
