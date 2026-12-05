import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMachineHandover, readHandover, writeHandover, operationsHandoverSource, safeOperationPhoto } from './machineHandover.js';
import { machineHandoverHTML } from './machineHandoverExport.js';
const options={date:'2026-12-05',today:'2026-12-05',projects:['Site A','Site B']};
const fixture=()=>({inventory:[
  {name:'EMG-004',category:'Heavy Equipment',currentProject:'Site A'},
  {name:'EMG-006',category:'Heavy Equipment',currentProject:'Site B'},
  {name:'EMG-007',category:'Heavy Equipment',currentProject:'Site A'},
  {name:'Old dozer',category:'Heavy Equipment',currentProject:'Site A',archivedAt:'2026-12-01'},
],employees:[{id:'E1',name:'Operator One'}],operations:[{date:'2026-12-05',siteName:'Site A',equipment:'EMG-004',operatorId:'E1',hoursWorked:2}],
machineStatusReports:[{date:'2026-12-04',project:'Site A',lines:[{equipment:'EMG-004',status:'Breakdown',notes:writeHandover('Injector fault',{blocker:'Awaiting funds',nextAction:'Replace injector',responsible:'Mechanic',deadline:'2026-12-06'})}]},
{date:'2026-12-05',project:'Site B',lines:[{equipment:'EMG-006',status:'Active',notes:'No fault'}]}],maintenanceLogs:[],issues:[]});
test('project and all-project reports group assigned machines, with missing updates explicit',()=>{
  const all=buildMachineHandover(fixture(),options);
  assert.equal(all.groups.length,2);assert.equal(all.summary.total,3);assert.equal(all.summary.missing,2);
  assert.equal(all.summary.available,1);assert.equal(all.summary.down,0);assert.equal(all.summary.working,1);
  const own=buildMachineHandover(fixture(),{...options,projects:['Site A']});assert.equal(own.groups.length,1);assert.equal(own.rows.length,2);
  assert.equal(own.rows.find(r=>r.equipment==='EMG-007').status,'Unconfirmed');
  assert.equal(buildMachineHandover(fixture(),{...options,project:'Unauthorised'}).rows.length,0);
});
test('old reports remain historical evidence and do not establish today’s condition or repair plan',()=>{
  const row=buildMachineHandover(fixture(),options).rows[0];assert.equal(row.blocker,'Not confirmed today');assert.match(row.nextAction,/Verify current condition/);
  assert.equal(row.workDone,'No update submitted today');assert.equal(row.downDays,null);assert.equal(row.deadline,'Not set');assert.equal(row.status,'Unconfirmed');
  assert.equal(row.lastKnownStatus,'Under maintenance');assert.equal(row.earlierUnresolved[0].description,'Injector fault');
});
test('future reports cannot overwrite today, and dated transfers determine historic scope',()=>{
  const f=fixture();f.inventory[0].currentProjectSince='2026-12-05';f.inventory[0].currentProject='Site B';
  f.machineStatusReports.push({date:'2026-12-06',project:'Site B',lines:[{equipment:'EMG-004',status:'Active'}]});
  const old=buildMachineHandover(f,{...options,date:'2026-12-04',project:'Site A'});assert.equal(old.rows.find(r=>r.equipment==='EMG-004').status,'Under maintenance');
});
test('old notes round-trip, handover is human readable, and later job responses do not leak into history',()=>{
  const text=writeHandover('Fault\nLong description',{progress:'Awaiting parts',workDone:'Inspected',responsible:'Team'});
  assert.equal(readHandover(text).fault,'Fault\nLong description');assert.equal(readHandover(text).progress,'Awaiting parts');assert.equal(readHandover('Legacy note').fault,'Legacy note');
  const f=fixture();f.issues=[{equipment:'EMG-004',project:'Site A',created_at:'2026-12-01T12:00:00Z',updated_at:'2026-12-06T12:00:00Z',status:'Open',description:'Fault',response:'Future answer'}];
  assert.deepEqual(buildMachineHandover(f,options).rows[0].issueResponses,[]);
});
test('Lagos midnight is used for issue update dates; missing issue source is flagged',()=>{
  const f=fixture();f.issues=[{equipment:'EMG-004',project:'Site A',created_at:'2026-12-04T23:30:00Z',status:'Open',description:'Reported after midnight Lagos'}];
  assert.equal(buildMachineHandover(f,{...options,date:'2026-12-04'}).rows[0].openIssues.length,0);
  f.issuesUnavailable=true;assert.match(buildMachineHandover(f,options).warning,/could not be loaded/);
});
test('shareable HTML escapes notes, excludes finance and identifies previews and saved revisions',()=>{
  const f=fixture();f.machineStatusReports[0].lines[0].notes='<script>alert(1)</script>';f.expenses=[{bank:'PRIVATE',amount:999}];
  const report=buildMachineHandover(f,options);const html=machineHandoverHTML(report);
  assert.ok(!html.includes('<script>'));assert.ok(html.includes('&lt;script&gt;'));assert.ok(!html.includes('PRIVATE'));assert.match(html,/PREVIEW/);
  assert.match(machineHandoverHTML({...report,finalised:true,revision:2}),/FINALISED · Revision 2/);
});
test('daily source matches the project/date/dozer, combines reports and includes photo captions without embedding photos',()=>{
  const ops=[{id:'OP-1',date:options.date,siteName:'Site A',equipment:'EMG-004',notes:'Oil leak after work',attachments:[{name:'leak.jpg',dataUrl:'data:image/jpeg;base64,AAAA',caption:'Leak near hose'}]},
    {id:'OP-2',date:options.date,siteName:'Site A',equipment:'emg-004',notes:'Mechanic informed'},
    {id:'OP-3',date:'2026-12-06',siteName:'Site A',equipment:'EMG-004',notes:'Future'},
    {id:'OP-4',date:options.date,siteName:'Site B',equipment:'EMG-004',notes:'Other project'}];
  const source=operationsHandoverSource(ops,{date:options.date,project:'Site A',equipment:'EMG-004'});
  assert.equal(source.reports.length,2);assert.match(source.prefill,/Leak near hose/);assert.match(source.prefill,/Mechanic informed/);
  assert.ok(!JSON.stringify(source).includes('base64'));assert.ok(!source.prefill.includes('Other project'));assert.ok(!source.prefill.includes('Future'));
  assert.equal(safeOperationPhoto({dataUrl:'data:image/svg+xml;base64,AAAA'}),'');
});
test('manager remarks do not confirm machine condition; saved review is tied to the source version',()=>{
  const f=fixture();f.operations[0].id='OP-1';f.operations[0].notes='Manager reports injector trouble';
  let report=buildMachineHandover(f,options);assert.equal(report.summary.pendingOperationsReview,1);assert.match(report.warning,/await maintenance review/);
  assert.equal(report.rows[0].status,'Unconfirmed');
  const source=operationsHandoverSource(f.operations,{date:options.date,project:'Site A',equipment:'EMG-004'});
  f.machineStatusReports.push({date:options.date,project:'Site A',lines:[{equipment:'EMG-004',status:'Active',notes:writeHandover('Inspected — no active fault',{operationsReview:source.token})}]});
  report=buildMachineHandover(f,options);assert.equal(report.summary.pendingOperationsReview,0);assert.equal(report.rows[0].operationsReviewed,true);assert.equal(report.rows[0].fault,'Inspected — no active fault');
  f.operations[0].notes='Later report: leak returned';report=buildMachineHandover(f,options);
  assert.equal(report.rows[0].operationsReviewed,false);assert.equal(report.rows[0].fault,'Inspected — no active fault');assert.equal(report.rows[0].status,'Available');
  assert.match(machineHandoverHTML(report),/Later report: leak returned/);assert.match(machineHandoverHTML(report),/Awaiting maintenance review/);
});
test('operations alone cannot mark a dozer active or under maintenance',()=>{
  const f=fixture();f.machineStatusReports=[];f.operations[0].notes='Engine stopped';f.operations[0].status='Completed';
  const row=buildMachineHandover(f,options).rows[0];assert.equal(row.status,'Unconfirmed');assert.equal(row.operationsReports.length,1);assert.equal(row.operationsReviewed,false);
});
test('fresh Active status never inherits a November open job into today’s fault',()=>{
  const f=fixture();f.machineStatusReports.push({date:options.date,project:'Site A',lines:[{equipment:'EMG-004',status:'Active',notes:''}]});
  f.maintenanceLogs=[{id:'OLD-JOB',date:'2026-11-12',equipment:'EMG-004',project:'Site A',status:'In Progress',description:'Old November pump problem'}];
  const report=buildMachineHandover(f,options);const row=report.rows[0];assert.equal(row.fault,'No fault reported today');assert.equal(row.status,'Available');
  assert.equal(row.earlierUnresolved[0].date,'2026-11-12');assert.equal(f.maintenanceLogs[0].status,'In Progress');
  assert.match(machineHandoverHTML(report),/Earlier unresolved records — verification required/);
});
test('operator and manager cases retain their source, and earlier issues are dated separately',()=>{
  const f=fixture();f.employees.push({id:'OPERATOR',name:'Assigned Driver',role:'Operator'});
  f.issues=[{id:'NEW',equipment:'EMG-004',project:'Site A',reported_by:'OPERATOR',created_at:options.date+'T07:00:00Z',status:'Open',description:'Operator noticed steering issue'},
  {id:'OLD',equipment:'EMG-004',project:'Site A',created_at:'2026-11-10T07:00:00Z',status:'Open',description:'Old unverified concern'}];
  const row=buildMachineHandover(f,options).rows[0];assert.match(row.openIssues[0],/Operator report — Assigned Driver/);assert.equal(row.earlierUnresolved.find(i=>i.id==='OLD').date,'2026-11-10');
  assert.ok(!row.openIssues.some(t=>t.includes('Old unverified concern')));
});
