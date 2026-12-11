import test from 'node:test';
import assert from 'node:assert/strict';
import {homeRole,buildRoleHome} from './roleHome.js';
const user=(id,accessTier='Staff',extra={})=>({id,accessTier,status:'Active',...extra});
const ctx=(u,extra={})=>({user:u,today:'2026-12-11',health:{},tasks:[],requests:[],projects:[],inventory:[],...extra});
const signature={b_status:'Recommended',a_status:'Pending',signed_hash:'v1',current_hash:'v1'};
const q=(m,key)=>m.queues.find(r=>r.key===key);
test('home identifies named decision makers without trusting spoofed job titles',()=>{
 assert.equal(homeRole(user('EMP-26','Admin')).key,'coo');assert.equal(homeRole(user('EMP-28','Admin')).key,'ceo');
 assert.equal(homeRole(user('other','Staff',{role:'CEO'})).key,'staff');assert.notEqual(homeRole(user('EMP-26')).key,'coo');
});
test('CEO validates paid B requests while COO does not recommend them again',()=>{
 const requests=[{id:'FR-1',status:'Paid',description:'Test'}],extra={requests,signatureState:'ready',signatures:new Map([['FR-1',signature]])};
 assert.equal(q(buildRoleHome(ctx(user('EMP-28','Admin'),extra)),'approval').count,1);
 assert.equal(q(buildRoleHome(ctx(user('EMP-26','Admin'),extra)),'approval').count,0);
});
test('payment queue includes only outstanding current authorized transactions',()=>{
 const requests=['part','held','stale','full'].map(id=>({id,status:'Approved',approvedAmount:100,paidAmount:id==='full'?100:20}));
 const signatures=new Map(requests.map(r=>[r.id,{...signature,...(r.id==='held'?{a_status:'Held'}:{}),...(r.id==='stale'?{current_hash:'v2'}:{})}]));
 const m=buildRoleHome(ctx(user('accounts','Accounts'),{requests,signatures,signatureState:'ready'}));
 assert.deepEqual(q(m,'payments').rows.map(r=>r.id),['part']);
});
test('missing signatures and failed collections are unavailable rather than zero',()=>{
 let m=buildRoleHome(ctx(user('EMP-26','Admin'),{requests:[{id:'x',status:'Pending'}],signatures:new Map(),signatureState:'ready'}));assert.equal(q(m,'approval').count,null);
 m=buildRoleHome(ctx(user('staff'),{health:{fundRequests:{ok:false},staffActionItems:{optionalUnavailable:true}}}));assert.equal(q(m,'feedback').count,null);assert.equal(m.tasksAvailable,false);
});
test('assigned actions and request feedback never expose another employee’s records',()=>{
 const m=buildRoleHome(ctx(user('me'),{tasks:[{id:'a',assigneeId:'me',dueDate:'2026-12-12'},{id:'b',assigneeId:'me',dueDate:'2026-12-01'},{id:'secret',assigneeId:'other'}],requests:[{id:'secret',submittedBy:'other',status:'Pending',approvalNote:'Clarification requested'}]}));
 assert.deepEqual(m.tasks.map(r=>r.id),['b','a']);assert.equal(q(m,'feedback').count,0);assert.equal(m.waiting.length,0);
});
test('supervisor project checklist remains scoped and accepts a physical zero count',()=>{
 const projects=[{name:'A',status:'Active'},{name:'B',status:'Active'}];
 const m=buildRoleHome(ctx(user('super','Supervisor',{assignedProject:'A'}),{projects,counts:[{project:'A',date:'2026-12-11',countedLitres:0}]}));
 assert.equal(m.queues.filter(r=>r.key.startsWith('project:')).length,1);assert.equal(q(m,'project:A').count,0);
});
test('operators see their own concerns and no finance approval queue',()=>{
 const m=buildRoleHome(ctx(user('op','Staff',{role:'Operator'}),{issueState:'ready',issues:[{id:'mine',reported_by:'op',status:'Open'},{id:'secret',reported_by:'other',status:'Open'}]}));
 assert.deepEqual(q(m,'repairs').rows.map(r=>r.id),['mine']);assert.equal(q(m,'payments'),undefined);
});
test('HR queues require the named HR account and inactive accounts return no tasks',()=>{
 assert.ok(q(buildRoleHome(ctx(user('EMP-27'),{applicationState:'ready'})),'leave'));
 assert.equal(q(buildRoleHome(ctx(user('other','Staff',{role:'HR'}))),'leave'),undefined);
 assert.equal(buildRoleHome(ctx(user('EMP-26','Admin',{status:'Inactive'}))).queues.length,0);
});
test('a rejected B decision remains a CEO review task and missing state cannot look clear',()=>{
 const requests=[{id:'FR-R',status:'Rejected'}],signatures=new Map([['FR-R',{...signature,b_status:'Rejected'}]]);
 assert.equal(q(buildRoleHome(ctx(user('EMP-28','Admin'),{requests,signatures,signatureState:'ready'})),'approval').count,1);
 assert.equal(q(buildRoleHome(ctx(user('EMP-28','Admin'),{requests,signatures:new Map(),signatureState:'ready'})),'approval').count,null);
});
test('maintenance excludes resolved cases, keeps project scope and prioritizes safety',()=>{
 const m=buildRoleHome(ctx(user('EMP-8'),{projects:[{name:'A'}],issueState:'ready',issues:[{id:'normal',project:'A',status:'Open'},{id:'risk',project:'A',status:'Open',safety_risk:true},{id:'resolved',project:'A',status:'Resolved'},{id:'other',project:'B',status:'Open'}]}));
 assert.deepEqual(q(m,'repairs').rows.map(r=>r.id),['risk','normal']);
});
test('Gladness gets review shortcuts only with finance access, without claim authority',()=>{
 assert.equal(buildRoleHome(ctx(user('EMP-35','Accounts'))).allowanceReview,true);
 assert.equal(buildRoleHome(ctx(user('EMP-35','Staff'))).allowanceReview,false);
 assert.equal(buildRoleHome(ctx(user('other','Accounts'))).allowanceReview,false);
});
