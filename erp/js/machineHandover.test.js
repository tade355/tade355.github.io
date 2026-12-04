import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMachineHandover, readHandover, writeHandover } from './machineHandover.js';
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
  assert.equal(all.summary.available,1);assert.equal(all.summary.down,1);assert.equal(all.summary.working,1);
  const own=buildMachineHandover(fixture(),{...options,projects:['Site A']});assert.equal(own.groups.length,1);assert.equal(own.rows.length,2);
  assert.equal(own.rows.find(r=>r.equipment==='EMG-007').status,'Unconfirmed');
  assert.equal(buildMachineHandover(fixture(),{...options,project:'Unauthorised'}).rows.length,0);
});
test('unresolved faults and next actions carry forward without claiming old work was done today',()=>{
  const row=buildMachineHandover(fixture(),options).rows[0];assert.equal(row.blocker,'Awaiting funds');assert.equal(row.nextAction,'Replace injector');
  assert.equal(row.workDone,'No update submitted today');assert.equal(row.downDays,2);assert.equal(row.deadline,'2026-12-06');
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
