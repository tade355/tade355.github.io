import test from 'node:test';
import assert from 'node:assert/strict';
import { reportDieselPreview, previousDayDieselClosing } from './reportDieselPreview.js';
const draft={date:'2026-12-11',siteName:'Site A',equipment:'A',timeResumed:'08:00'};
const previous={id:'prior',date:'2026-12-10',siteName:'Site A',equipment:'A',closingDiesel:80,dieselSafeguardVersion:1};
const base={draft,reports:[previous],reportedSupply:240,used:200};
const confirm=litres=>({date:draft.date,project:draft.siteName,equipment:'A',litres});
test('pending supply is labelled separately and both calculated balances agree',()=>{
 const p=reportDieselPreview(base);
 assert.equal(p.expectedClosing,-120);assert.equal(p.pendingSupply,240);assert.equal(p.confirmedClosing,-120);
 assert.equal(reportDieselPreview({...base,used:100}).expectedClosing,-20);
});
test('confirmation replaces the proposal; changed totals and zero are authoritative',()=>{
 for(const [litres,closing] of [[240,120],[220,100],[0,-120]]) {
  const p=reportDieselPreview({...base,distributions:[confirm(litres)]});
  assert.equal(p.pendingTotal,0);assert.equal(p.expectedClosing,closing);assert.equal(p.confirmedClosing,closing);
 }
});
test('split reports carry pending supply once and exclude the edited report',()=>{
 const first={...draft,id:'first',timeClosed:'10:00',managerDieselSupplied:240,dieselSupplied:0,fuelUsed:50,closingDiesel:30,dieselSafeguardVersion:1};
 const next={...draft,id:'next',timeResumed:'10:00',timeClosed:'11:00'};
 const p=reportDieselPreview({draft:next,reports:[previous,first,{...next,closingDiesel:999}],reportedSupply:0,used:25});
 assert.equal(p.expectedClosing,5);assert.equal(p.expectedClosing,p.confirmedClosing);assert.equal(p.pendingPrior,240);
 const confirmed=reportDieselPreview({draft:next,reports:[previous,{...first,dieselSupplied:240,closingDiesel:270}],distributions:[confirm(240)],used:25});
 assert.equal(confirmed.expectedClosing,245);assert.equal(confirmed.pendingTotal,0);
});
test('physical readings do not reset the calculated carry-forward',()=>{
 const first={...draft,id:'first',timeClosed:'10:00',managerDieselSupplied:240,dieselSupplied:0,fuelUsed:50,closingDiesel:30,measuredClosingDiesel:260,dieselSafeguardVersion:1};
 const next={...draft,timeResumed:'10:00'};
 assert.equal(reportDieselPreview({draft:next,reports:[previous,first],used:25}).expectedClosing,5);
 assert.equal(reportDieselPreview({draft:next,reports:[previous,{...first,dieselSupplied:240,closingDiesel:270}],distributions:[confirm(240)],used:25}).expectedClosing,245);
});
test('other projects, machines, superseded confirmations and non-tank fuel cannot confirm a proposal',()=>{
 const distributions=[{...confirm(240),project:'Other'},{...confirm(240),equipment:'B'},{...confirm(240),dieselSuperseded:true},{...confirm(240),notes:'maintenance diesel'}];
 const p=reportDieselPreview({...base,distributions,measuredClosing:115});
 assert.equal(p.pendingSupply,240);assert.equal(p.expectedClosing,-120);assert.equal(p.variance,235);
});

test('later same-day fueling is retained once after an earlier physical reading',()=>{
 const first={...draft,id:'first',timeClosed:'10:00',managerDieselSupplied:240,dieselSupplied:0,fuelUsed:50,closingDiesel:30,measuredClosingDiesel:260,dieselSafeguardVersion:1};
 const next={...draft,timeResumed:'10:00'};
 const pending=reportDieselPreview({draft:next,reports:[previous,first],reportedSupply:100,used:25});
 assert.equal(pending.expectedClosing,5);
 const confirmed=reportDieselPreview({draft:next,reports:[previous,{...first,dieselSupplied:340,closingDiesel:370}],distributions:[confirm(340)],reportedSupply:100,used:25});
 assert.equal(confirmed.expectedClosing,345);
 assert.equal(confirmed.pendingTotal,0);
});

test('50 carried forward plus 90 supplied minus 100.8 used closes at 39.2 despite prior physical zero',()=>{
 const reports=[{...previous,closingDiesel:50,measuredClosingDiesel:0}];
 const p=reportDieselPreview({...base,reports,distributions:[confirm(90)],used:100.8,measuredClosing:0});
 assert.equal(p.previousClosing,50);assert.equal(p.confirmedOpening,140);
 assert.equal(Number(p.expectedClosing.toFixed(1)),39.2);
 assert.equal(p.expectedClosing,p.confirmedClosing);
 assert.equal(Number(p.variance.toFixed(1)),-39.2);
});

test('current physical reading changes the variance only and transfers remain in both totals',()=>{
 for(const measuredClosing of [null,0,25,100]){
  const p=reportDieselPreview({...base,reports:[{...previous,closingDiesel:50,measuredClosingDiesel:999}],
   distributions:[confirm(90),{date:draft.date,equipment:'A',recipient:'B',purpose:'Tank Transfer',litres:10}],used:100.8,measuredClosing});
  assert.equal(p.confirmedOpening,130);assert.equal(p.expectedClosing,p.confirmedClosing);
  assert.equal(Number(p.expectedClosing.toFixed(1)),29.2);
 }
});

test('previous-day comparison excludes earlier reports today and preserves missing versus zero',()=>{
 const reports=[previous,{...previous,id:'today',date:draft.date,timeResumed:'06:00',closingDiesel:900}];
 assert.equal(previousDayDieselClosing(reports,draft),80);
 assert.equal(previousDayDieselClosing([{...previous,closingDiesel:0}],draft),0);
 assert.equal(previousDayDieselClosing([],draft),null);
 assert.equal(previousDayDieselClosing(reports,{...draft,date:'2026-12-12'}),80);
});
