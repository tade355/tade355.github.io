import test from 'node:test';
import assert from 'node:assert/strict';
import { recentReportRemarks } from './reportRemarks.js';

test('remarks panel includes only today and yesterday, excluding older, future and empty notes',()=>{
 const rows=[{id:'old',date:'2026-12-09',notes:'Old remark'}, {id:'yesterday',date:'2026-12-10',notes:'Yesterday remark'},
 {id:'today',date:'2026-12-11',notes:'Today remark'}, {id:'future',date:'2026-12-12',notes:'Future remark'},
 {id:'blank',date:'2026-12-11',notes:'  '}];
 assert.deepEqual(recentReportRemarks(rows,new Date('2026-12-11T10:00:00Z')).map(r=>r.id),['today','yesterday']);
 assert.equal(rows.length,5,'the report table source is unchanged');
});
test('Nigeria midnight advances the window even while UTC is still yesterday',()=>{
 const rows=['2026-12-09','2026-12-10','2026-12-11'].map(date=>({date,notes:'Remark'}));
 assert.deepEqual(recentReportRemarks(rows,new Date('2026-12-10T23:05:00Z')).map(r=>r.date),['2026-12-11','2026-12-10']);
});
test('previous day crosses year boundary and all recent remarks remain visible',()=>{
 const rows=Array.from({length:15},(_,i)=>({id:'OP-'+i,date:'2026-12-31',notes:'Remark'}));
 rows.push({id:'old',date:'2026-12-30',notes:'Old remark'});
 assert.equal(recentReportRemarks(rows,new Date('2027-01-01T09:00:00Z')).length,15);
 assert.deepEqual(recentReportRemarks([],new Date('2027-01-01T09:00:00Z')),[]);
});
