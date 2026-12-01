import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWorkReportCoverage, workReportCoverageText } from './workReportCoverage.js';
const fleet=()=>Array.from({length:7},(_,i)=>({name:'EMG-'+String(i+1).padStart(3,'0'),status:'Active'}));
test('four entries on three active dozers clearly reconcile the screenshot counts',()=>{
 const c=buildWorkReportCoverage(fleet(),[{equipment:'EMG-001'},{equipment:'EMG-002'},{equipment:'EMG-003'},{equipment:'EMG-003'}]);
 assert.equal(c.activeReported,3);assert.equal(c.activeTotal,7);assert.equal(c.missing.length,4);assert.equal(c.reportEntries,4);assert.equal(c.uniqueReported,3);assert.equal(c.additionalEntries,1);
 const t=workReportCoverageText(c);assert.equal(t.activeValue,'3 of 7');assert.match(t.entriesHint,/3 unique dozers/);assert.match(t.entriesHint,/1 additional entry/);assert.ok(!t.activeHint.includes('submitted'));
});
test('work on a non-active dozer remains counted and is flagged by name and status',()=>{
 const machines=[...fleet(),{name:'TEST-REPAIR',status:'Under Maintenance'}];
 const c=buildWorkReportCoverage(machines,[{equipment:'EMG-001'},{equipment:'EMG-002'},{equipment:'EMG-003'},{equipment:'TEST-REPAIR'}]);
 assert.equal(c.activeReported,3);assert.equal(c.uniqueReported,4);assert.equal(c.reportEntries,4);assert.equal(c.additionalEntries,0);assert.deepEqual(c.outsideActive.map(m=>m.status),['Under Maintenance']);assert.match(workReportCoverageText(c).entriesHint,/outside the Active list/);
});
test('consistent casing, spacing and EMG code formatting match the same machine',()=>{
 const c=buildWorkReportCoverage(fleet(),[{equipment:' emg 1 '},{equipment:'EMG_001'},{equipment:'emg-01'}]);
 assert.equal(c.activeReported,1);assert.equal(c.reportEntries,3);assert.equal(c.additionalEntries,2);
});
test('historic BIG aliases map to EMG-005 on both sides',()=>{
 const c=buildWorkReportCoverage(fleet(),[{equipment:'BIG-001'},{equipment:'Big Fish'}]);assert.equal(c.activeReported,1);assert.equal(c.represented[0].name,'EMG-005');
 const old=buildWorkReportCoverage([{name:'Big 01',status:'Active'}],[{equipment:'EMG-005'}]);assert.equal(old.activeReported,1);
});
test('blank names cannot create a reporting dozer',()=>{
 const c=buildWorkReportCoverage(fleet(),[{equipment:''},{equipment:null}]);assert.equal(c.activeReported,0);assert.equal(c.uniqueReported,0);assert.equal(c.unnamedEntries,2);assert.equal(c.reportEntries,2);
});
test('unknown names and inactive machines are not silently discarded',()=>{
 const c=buildWorkReportCoverage([], [{equipment:'NEW-MACHINE'}]);assert.equal(c.outsideActive[0].status,'Not in fleet list');assert.equal(c.reportEntries,1);assert.equal(workReportCoverageText(c).activeValue,'No active dozers');
});
test('dated status resolver determines the active list without rewriting machine status',()=>{
 const machines=[{name:'EMG-001',status:'Active'}];
 const c=buildWorkReportCoverage(machines,[{equipment:'EMG-001'}],()=> 'Idle');
 assert.equal(c.activeTotal,0);assert.equal(c.outsideActive.length,1);assert.equal(machines[0].status,'Active');
});
test('asset codes match roster names and idle coverage does not inflate the denominator',()=>{
 const c=buildWorkReportCoverage([{name:'TEST-A',assetCode:'ASSET-A',status:'Active'},{name:'TEST-B',status:'Idle'}],[{equipment:'ASSET-A'}]);assert.equal(c.activeTotal,1);assert.equal(c.activeReported,1);assert.equal(c.missing.length,0);
});
