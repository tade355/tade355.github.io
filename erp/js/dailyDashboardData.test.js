import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDailyDashboard, lateLabel } from './dailyDashboardData.js';

test('database diesel review remains visible even when saved arithmetic matches',()=>{
 const report=op({date:'2026-10-12',equipment:'EMG-1',hoursWorked:8,quantity:1,fuelUsed:200,
  openingDiesel:250,closingDiesel:50,dieselSafeguardVersion:1,dieselFinalized:false,dieselState:'Physical reading differs',measuredClosingDiesel:0});
 const d=buildDailyDashboard(ctx({operations:[report]}));
 assert.equal(d.diesel.rows[0].status,'Physical reading differs');
 assert.ok(d.flags.some(flag=>/Diesel not finalised/.test(flag.text)));
});

const P = 'Site A';
const op = (o) => ({ siteName: P, operationType: 'Phase 1', workType: null, ...o });
function ctx(extra = {}) {
  return {
    project: P, date: '2026-10-12', since: '2026-10-10',
    operations: [
      op({ date: '2026-10-10', equipment: 'EMG-1', operatorId: 'E1', supervisorId: 'S1', hoursWorked: 8, quantity: 1, fuelUsed: 200, timeResumed: '09:00', timeClosed: '17:00' }),
      op({ date: '2026-10-12', equipment: 'EMG-1', operatorId: 'E1', supervisorId: 'S1', hoursWorked: 4, quantity: 0.5, fuelUsed: 100, timeResumed: '10:00', timeClosed: '14:00' }),
    ],
    inventory: [{ name: 'EMG-1', category: 'Heavy Equipment', ownership: 'Company', fleetStatus: 'Active', currentProject: P }],
    employees: [{ id: 'E1', name: 'Op One' }, { id: 'S1', name: 'Sup One' }],
    distributions: [
      { project: P, date: '2026-10-10', equipment: 'EMG-1', litres: 220 },
      { project: P, date: '2026-10-10', equipment: 'EMG-1', litres: 30, notes: 'For fixing track, not tank fuel' },
      { project: P, date: '2026-10-12', equipment: 'EMG-1', litres: 100 },
    ],
    fuelCreditCollections: [{ project: P, date: '2026-10-12', fuelType: 'Diesel', litres: 1000, unitPrice: 1900 }],
    fundRequests: [], maintenanceLogs: [],
    dieselStockCounts: [{ project: P, date: '2026-10-11', countedLitres: 0 }, { project: P, date: '2026-10-12', countedLitres: 100 }],
    hourlyRateAsOf: () => 46250, dieselRateAsOf: () => 1900, projectRateAsOf: () => ({ rate: 845000 }),
    operatorAllowanceForRows: () => 0,
    statsFor: () => ({ opsProfit: -1000, totalProfit: -1000, areaCleared: 1.5, pmsCost: 0, pmsUnexplained: 0, supervisorSundayAllowance: 0, dieselLogistics: 5000 }),
    stationBalance: 0,
    ...extra,
  };
}

test('diesel chain starts at the since date and skips repair diesel', () => {
  const d = buildDailyDashboard(ctx());
  const row = d.diesel.rows.find((r) => r.equipment === 'EMG-1');
  // 10 Oct: 220 in, 200 used → 20 left; 12 Oct: opening 20 + 100, used 100 → closing 20
  assert.equal(row.opening, 120);
  assert.equal(row.used, 100);
  assert.equal(row.closing, 20);
});

test('staff are ranked by cumulative productivity and late starts are labelled', () => {
  const d = buildDailyDashboard(ctx());
  assert.equal(d.staff.length, 2);
  assert.equal(lateLabel(10 * 60), '3h 00m');
  assert.equal(lateLabel(6 * 60), 'On time');
});

test('fueling request tops dozers up to the 250L target', () => {
  const d = buildDailyDashboard(ctx());
  assert.deepEqual(d.diesel.fuelingRequest, [{ equipment: 'EMG-1', closing: 20, need: 230 }]);
});

test('diesel sold on is kept out of the collected figure', () => {
  const d = buildDailyDashboard(ctx({
    fuelCreditCollections: [
      { project: P, date: '2026-10-12', fuelType: 'Diesel', litres: 400, unitPrice: 1900, notes: 'Station collection' },
      { project: P, date: '2026-10-12', fuelType: 'Diesel', litres: 600, unitPrice: 1900, notes: 'Sold to the CEO - not site diesel' },
    ],
  }));
  assert.equal(d.diesel.collectedAgo, 400);
  assert.equal(d.diesel.soldAgo, 600);
});

test('a dozer whose standard use exceeds the diesel it had never asks for more than the fill level', () => {
  const d = buildDailyDashboard(ctx({
    distributions: [{ project: P, date: '2026-10-12', equipment: 'EMG-1', litres: 60 }],
  }));
  assert.equal(d.diesel.fuelingRequest[0].need, 250);
});

test('the diesel, shortfall and cumulative-profit flags are not raised', () => {
  const d = buildDailyDashboard(ctx({
    fuelCreditCollections: [{ project: P, date: '2026-10-12', fuelType: 'Diesel', litres: 1000, unitPrice: 1900 }],
    distributions: [{ project: P, date: '2026-10-12', equipment: 'EMG-1', litres: 60 }],
    statsFor: () => ({ opsProfit: -1000, totalProfit: -1000, areaCleared: 1.5, pmsCost: 0, pmsUnexplained: 0, supervisorSundayAllowance: 0, dieselLogistics: 0 }),
  }));
  assert.ok(!d.flags.some((f) => /diesel|Cumulative/i.test(f.text)));
});

test('the downloadable dashboard is a complete report with all six sections', async () => {
  const { buildDashboardHtml, dashboardFileName } = await import('./dashboardHtml.js');
  const full = { provisionalRevenue: 1000, dieselCost: 1, logisticsCost: 1, operatorAllowanceCost: 1, supervisorSundayAllowance: 0, dozerOwned: 1, dozerRented: 0, dozerPartnership: 0, pmsTacoma: 0, pmsUnexplained: 0, otherCost: 0, totalCost: 5, opsProfit: 995, mcRecovered: 1, maintenanceIncurred: 0, netMcRecovered: 1, totalProfit: 996, areaCleared: 1.5, pmsCost: 0, dieselLogistics: 1 };
  const d = buildDailyDashboard(ctx({ statsFor: () => full }));
  d.diesel.fuelingState = { rows: d.diesel.fuelingRequest, onGround: 0 };
  const html = buildDashboardHtml(d, { fueling: d.diesel.fuelingState });
  assert.ok(html.startsWith('<!doctype html>'));
  ['operations', 'diesel', 'fleet', 'requests', 'profitability', 'staff'].forEach((id) => assert.ok(html.includes(`<section id="${id}">`), id));
  assert.ok(html.includes('Prepared by ERP Software'));
  assert.ok(!/undefined|NaN(?!\()/.test(html.replace(/isNaN/g, '')), `no undefined/NaN values in the markup: ${html.match(/.{0,80}(?:undefined|NaN).{0,80}/g)}`);
  assert.equal(dashboardFileName('2026-10-15'), 'Daily_Dashboard_15Oct2026.html');
});

test('diesel on ground rolls the last stock count forward with later collections and distributions', () => {
  const d = buildDailyDashboard(ctx({
    dieselStockCounts: [{ project: P, date: '2026-10-11', countedLitres: 300 }],
    fuelCreditCollections: [
      { project: P, date: '2026-10-11', fuelType: 'Diesel', litres: 999, unitPrice: 1900 }, // inside the count already
      { project: P, date: '2026-10-12', fuelType: 'Diesel', litres: 1000, unitPrice: 1900 },
      { project: P, date: '2026-10-12', fuelType: 'Diesel', litres: 500, unitPrice: 1900, notes: 'Sold to the CEO' }, // not site diesel
    ],
    distributions: [{ project: P, date: '2026-10-12', equipment: 'EMG-1', litres: 240 }],
  }));
  assert.equal(d.diesel.onGround, 300 + 1000 - 240);
  assert.equal(d.diesel.onGroundBase, 300);
  assert.equal(d.diesel.onGroundIn, 1000);
  assert.equal(d.diesel.onGroundOut, 240);
});

test('resumption and productivity trends cover only the last 3 days, while the ranking figure covers the whole period', () => {
  const d = buildDailyDashboard(ctx({
    date: '2026-10-13',
    operations: [
      op({ date: '2026-10-10', equipment: 'EMG-1', operatorId: 'E1', supervisorId: 'S1', hoursWorked: 8, quantity: 1.3, fuelUsed: 200, timeResumed: '09:00', timeClosed: '17:00' }),
      op({ date: '2026-10-12', equipment: 'EMG-1', operatorId: 'E1', supervisorId: 'S1', hoursWorked: 8, quantity: 0.65, fuelUsed: 200, timeResumed: '10:00', timeClosed: '18:00' }),
      op({ date: '2026-10-13', equipment: 'EMG-1', operatorId: 'E1', supervisorId: 'S1', hoursWorked: 8, quantity: 1.3, fuelUsed: 200, timeResumed: '08:00', timeClosed: '16:00' }),
    ],
  }));
  const p = d.staff.find((s) => s.id === 'E1');
  assert.deepEqual(p.days, ['2026-10-11', '2026-10-12', '2026-10-13']); // 10 Oct has dropped out
  assert.equal(p.resumption.length, 3);
  assert.deepEqual(p.resumption.slice(1), ['10:00', '8:00']);
  assert.equal(p.resumption[0], '—');
  assert.equal(p.productivity.length, 3);
  assert.equal(Math.round(p.cumulative), 83); // (1.3 + 0.65 + 1.3) / 3.9 over all three worked days
});

test('a trekking row stored with a quantity is not counted as hectares in staff productivity', () => {
  // Onu, 17 Dec 2026: 2 h Phase 1 clearing (0.2 ha) plus 2 h trekking saved with quantity 2.
  // Trekking has no hectares and no expected output, so the day is 0.2 / 0.325 = 61.5%, not 676.9%.
  const d = buildDailyDashboard(ctx({
    date: '2026-10-13',
    operations: [
      op({ date: '2026-10-13', equipment: 'EMG-1', operatorId: 'E1', supervisorId: 'S1', hoursWorked: 2, quantity: 0.2, fuelUsed: 50, timeResumed: '08:00', timeClosed: '12:00' }),
      op({ date: '2026-10-13', equipment: 'EMG-1', operatorId: 'E1', supervisorId: 'S1', operationType: 'Trekking', hoursWorked: 2, quantity: 2, fuelUsed: 40, timeResumed: '08:00', timeClosed: '12:00' }),
    ],
  }));
  const p = d.staff.find((s) => s.id === 'E1');
  assert.equal(Math.round(p.productivity[p.productivity.length - 1] * 10) / 10, 61.5);
});

test('the trend window never starts before the since date', () => {
  const d = buildDailyDashboard(ctx({ date: '2026-10-11', since: '2026-10-10' }));
  assert.deepEqual(d.staff[0].days, ['2026-10-10', '2026-10-11']);
});

test('a dozer given tank diesel today joins the fueling request even if it has not worked since the start date', () => {
  const d = buildDailyDashboard(ctx({
    inventory: [
      { name: 'EMG-1', category: 'Heavy Equipment', ownership: 'Company', fleetStatus: 'Active', currentProject: P },
      { name: 'EMG-4', category: 'Heavy Equipment', ownership: 'Company', fleetStatus: 'Active', currentProject: P },
      { name: 'EMG-6', category: 'Heavy Equipment', ownership: 'Company', fleetStatus: 'Active', currentProject: P },
    ],
    distributions: [
      { project: P, date: '2026-10-12', equipment: 'EMG-1', litres: 100 },
      { project: P, date: '2026-10-12', equipment: 'EMG-4', litres: 60 },
      { project: P, date: '2026-10-12', equipment: 'EMG-6', litres: 60, notes: 'For fixing track, not tank fuel' },
    ],
  }));
  const names = d.diesel.fuelingRequest.map((r) => r.equipment);
  assert.ok(names.includes('EMG-4'));
  assert.ok(!names.includes('EMG-6'));
  assert.equal(d.diesel.fuelingRequest.find((r) => r.equipment === 'EMG-4').need, 190);
});

test('a reported closing that differs from the calculated one is flagged and drives the fueling request', () => {
  const base = ctx();
  const d = buildDailyDashboard(ctx({
    operations: base.operations.map((o) => (o.date === '2026-10-12' ? { ...o, closingDiesel: 10 } : o)),
  }));
  const row = d.diesel.rows.find((r) => r.equipment === 'EMG-1');
  assert.equal(row.status, 'Closing restated');
  assert.equal(row.closing, 10);
  assert.equal(row.calculatedClosing, 20);
  assert.ok(d.flags.some((f) => /reported 10 L vs calculated 20 L/.test(f.text)));
  assert.equal(d.diesel.fuelingRequest.find((r) => r.equipment === 'EMG-1').closing, 10);
});

test('diesel against work is reported per dozer for the period', () => {
  const d = buildDailyDashboard(ctx({}));
  assert.ok(Array.isArray(d.diesel.efficiency));
  assert.ok(Math.abs(d.diesel.normLitresPerHa - 153.846) < 0.01);
  d.diesel.efficiency.forEach((r) => assert.ok('litresPerHa' in r && 'high' in r));
});

test('request table shows only selected-day requests while cards retain the recent window', () => {
  const req = (id, date, status) => ({ id, date, status, project: P, description: id, items: [{ amount: 100 }] });
  const fundRequests = ['Pending','Approved','Paid'].flatMap((status) => [req('old-'+status,'2026-10-08',status),req('boundary-'+status,'2026-10-09',status),req('today-'+status,'2026-10-12',status)]);
  fundRequests.push(req('future','2026-10-13','Pending'),req('rejected','2026-10-12','Rejected'));
  const d=buildDailyDashboard(ctx({since:'2026-10-01',fundRequests}));
  assert.equal(d.requests.since,'2026-10-09');
  assert.equal(d.requests.rows.length,3);
  assert.ok(d.requests.rows.every(r=>r.date==='2026-10-12'));
  assert.ok(d.requests.rows.every(r=>!r.id.startsWith('old-') && r.id!=='future' && r.id!=='rejected'));
  assert.equal(d.requests.pending,200);
  assert.equal(d.requests.approved,200);
  assert.equal(d.requests.paidCumulative,200);
  assert.ok(!d.flags.some(f=>f.text.includes('fund request(s) have waited')));
});

test('REX honors the selected cumulative date and preserves tank carry-over', () => {
  const d=buildDailyDashboard(ctx({project:'REX Forestry Project - Kangidi',date:'2026-11-04',since:'2026-10-22',statsFor:(from,to)=>({areaCleared:from==='2026-10-22'?5:0})}));
  assert.equal(d.since,'2026-10-22');
  assert.equal(d.operations.cumulativeHa,5);
  assert.equal(d.diesel.chainSince,'2026-10-10');
  const following=buildDailyDashboard(ctx({project:'REX Forestry Project - Kangidi',date:'2026-11-05',since:'2026-10-22'}));
  assert.equal(following.since,'2026-10-22');
});



test('moved maintenance dozer remains available for manual fueling selection', () => {
  const inputs = ctx({ project:'New Site', date:'2026-11-14', today:'2026-11-14',
    inventory:[{name:'EMG-006',category:'Heavy Equipment',currentProject:'New Site',fleetStatus:'Active'}],
    operations:[op({date:'2026-11-05',equipment:'EMG-006',siteName:'Old Site',quantity:1,hoursWorked:8})],
    machineStatusReports:[{date:'2026-11-14',project:'New Site',lines:[{equipment:'EMG-006',status:'Breakdown'}]}] });
  const d=buildDailyDashboard(inputs);
  assert.ok(d.operations.rows.some(r=>r.equipment==='EMG-006'&&r.hours===0));
  assert.equal(d.fleet[0].status,'Under Maintenance');
  assert.ok(d.diesel.fuelingChoices.some(r=>r.equipment==='EMG-006'));
  assert.ok(!d.diesel.fuelingRequest.some(r=>r.equipment==='EMG-006'));
  assert.ok(d.flags.some(r=>r.text.includes('EMG-006')));
  assert.ok(!buildDailyDashboard({...inputs,project:'Old Site'}).fleet.some(r=>r.equipment==='EMG-006'));
});
test('roster redeployment appears before first report', () => {
 const d=buildDailyDashboard(ctx({project:'New Site',date:'2026-11-14',today:'2026-11-14',inventory:[{name:'Moved',category:'Heavy Equipment',currentProject:'New Site',fleetStatus:'Active'}],
 operations:[op({date:'2026-11-05',siteName:'Old Site',equipment:'Moved'})]}));
 assert.ok(d.fleet.some(r=>r.equipment==='Moved'));assert.ok(d.diesel.fuelingChoices.some(r=>r.equipment==='Moved'));
});
test('current status overrides stale roster condition for fueling', () => {
 const d=buildDailyDashboard(ctx({machineStatusReports:[{date:'2026-10-12',project:P,lines:[{equipment:'EMG-1',status:'Active'}]}],
 inventory:[{name:'EMG-1',category:'Heavy Equipment',currentProject:P,fleetStatus:'Under Maintenance'}]}));
 assert.equal(d.fleet[0].fleetStatus,'Active');assert.ok(d.diesel.fuelingChoices.some(r=>r.equipment==='EMG-1'));
});

test('daily fleet status is unreported without a dated machine report', () => {
  const d = buildDailyDashboard(ctx({ machineStatusReports: [] }));
  assert.equal(d.fleet[0].fleetStatus, 'Unreported');
  assert.ok(d.diesel.fuelingChoices.some((row) => row.equipment === 'EMG-1'));
});

test('daily dashboard uses the same counted site stock as reconciliation', () => {
  const inputs = ctx({
    date: '2026-11-14', operations: [],
    dieselReceipts: [{ project: P, date: '2026-11-13', litres: 720 }],
    fuelCreditCollections: [],
    distributions: [
      { project: P, date: '2026-11-14', equipment: 'EMG-1', litres: 600 },
      { project: P, date: '2026-11-14', purpose: 'Site use', litres: 20 },
    ],
    dieselStockCounts: [{ project: P, date: '2026-11-14', countedLitres: 100 }],
  });
  const dashboard = buildDailyDashboard(inputs);
  assert.equal(dashboard.diesel.onGround, 100);
  assert.equal(dashboard.diesel.onGroundDate, '2026-11-14');
});

test('all-project current stock excludes archived project balances', () => {
  const kangidi = 'REX Forestry Project - Kangidi';
  const blueSky = 'Blue Sky Project - Ajue-Ore';
  const d = buildDailyDashboard(ctx({
    project: 'all', date: '2026-11-15', operations: [], inventory: [],
    projects: [
      { name: kangidi, status: 'Active' },
      { name: blueSky, status: 'Active' },
      { name: 'Kajola', status: 'Completed' },
    ],
    dieselReceipts: [], fuelCreditCollections: [], distributions: [],
    dieselStockCounts: [
      { project: blueSky, date: '2026-11-14', countedLitres: 100 },
      { project: 'Kajola', date: '2026-11-14', countedLitres: 895 },
    ],
  }));
  assert.equal(d.diesel.onGround, 100);
});

test('two reports use the final chronological closing and carry it forward', () => {
 const equipment='Pastor (Osaro)', project='Site A';
 const rows=[{id:'b',date:'2026-11-13',siteName:project,equipment,timeResumed:'10:00',timeClosed:'11:00',hoursWorked:1,fuelUsed:25,closingDiesel:245},
 {id:'a',date:'2026-11-13',siteName:project,equipment,timeResumed:'08:00',timeClosed:'10:00',hoursWorked:2,fuelUsed:50,closingDiesel:270},
 {id:'prev',date:'2026-11-12',siteName:project,equipment:'Ogbomo Dozer (Pastor)',timeResumed:'09:00',timeClosed:'17:00',hoursWorked:6,fuelUsed:150,closingDiesel:320}];
 const inputs=ctx({project,date:'2026-11-13',inventory:[{name:equipment,category:'Heavy Equipment',currentProject:project,fleetStatus:'Active'}],operations:rows,distributions:[]});
 const day=buildDailyDashboard(inputs).diesel.rows[0];
 assert.equal(day.opening,320);assert.equal(day.used,75);assert.equal(day.closing,245);
 assert.equal(buildDailyDashboard({...inputs,date:'2026-11-15'}).diesel.rows[0].opening,245);
});

test('dashboard distribution tile uses the same explicit-or-report issue as site stock', () => {
  const inputs = ctx({
    date: '2026-11-15',
    operations: [op({ date: '2026-11-15', equipment: 'EMG-1', dieselSupplied: 200, fuelUsed: 0, hoursWorked: 0, quantity: 0 })],
    distributions: [],
    fuelCreditCollections: [],
    dieselReceipts: [],
    dieselStockCounts: [{ project: P, date: '2026-11-14', countedLitres: 1600 }],
  });
  const legacy = buildDailyDashboard(inputs);
  assert.equal(legacy.diesel.distributedToday, 200);
  assert.equal(legacy.diesel.onGround, 1400);
  assert.equal(legacy.diesel.distributionChart[0].value, 200);
  const explicit = buildDailyDashboard({ ...inputs,
    distributions: [{ project: P, date: '2026-11-15', equipment: 'EMG-1', litres: 200 }] });
  assert.equal(explicit.diesel.distributedToday, 200);
  assert.equal(explicit.diesel.onGround, 1400);
});

test('tomorrow fueling uses five planned-active dozers while retaining today balances and status', () => {
 const names=['TEST-1','TEST-2','TEST-3','TEST-4','TEST-5'];
 const input=ctx({date:'2026-12-01',since:'2026-12-01',today:'2026-12-01',
  inventory:names.map((name,i)=>({name,category:'Heavy Equipment',currentProject:P,fleetStatus:i<3?'Active':'Under Maintenance'})),
  operations:[],
  distributions:names.map((equipment,i)=>({equipment,project:P,date:'2026-12-01',purpose:'Dozer',litres:10*(i+1)})),
  machineStatusReports:[{date:'2026-12-01',project:P,lines:names.map((equipment,i)=>({equipment,status:i<3?'Active':'Breakdown'}))},{date:'2026-12-02',project:P,lines:names.map(equipment=>({equipment,status:'Active'}))}]
 });
 const d=buildDailyDashboard(input);
 assert.equal(d.diesel.fuelingPlanDate,'2026-12-02');
 assert.equal(d.diesel.fuelingChoices.length,5);assert.equal(d.diesel.fuelingRequest.length,5);
 assert.equal(d.diesel.fuelingChoices.find(r=>r.equipment==='TEST-5').closing,50);
 assert.equal(d.fleet.find(r=>r.equipment==='TEST-5').fleetStatus,'Under Maintenance');
});
test('AGO planner uses its requested plan date without advancing it an extra day', async () => {
 const {planDefaults}=await import('./agoPlanData.js');
 const input=ctx({today:'2026-12-01',inventory:[{name:'TEST-PLAN',category:'Heavy Equipment',currentProject:P,fleetStatus:'Under Maintenance'}],operations:[],distributions:[{equipment:'TEST-PLAN',project:P,date:'2026-12-01',purpose:'Dozer',litres:80}],machineStatusReports:[{date:'2026-12-02',project:P,lines:[{equipment:'TEST-PLAN',status:'Active'}]},{date:'2026-12-03',project:P,lines:[{equipment:'TEST-PLAN',status:'Breakdown'}]}]});
 const plan=planDefaults(input,P,'2026-12-01','2026-12-01','2026-12-02');
 assert.equal(plan.dozers.length,1);assert.equal(plan.dozers[0].name,'TEST-PLAN');assert.equal(plan.dozers[0].closing,80);assert.equal(plan.dozers[0].active,true);
});

test('all assigned statuses are listed and a submitted manual choice is preserved',()=>{
 const name='TEST-MANUAL';
 const input=ctx({today:'2026-12-01',date:'2026-12-01',inventory:[{name,category:'Heavy Equipment',currentProject:P,fleetStatus:'Under Maintenance'}],operations:[],distributions:[],machineStatusReports:[{date:'2026-12-02',project:P,lines:[{equipment:name,status:'Breakdown'}]}],fuelWorkflows:[{id:'PLAN',kind:'Fuel',project:P,status:'Submitted',data:{supplyDate:'2026-12-02',planningRows:[{name,active:true}]}}]});
 const d=buildDailyDashboard(input);assert.equal(d.diesel.fuelingChoices.length,1);assert.equal(d.diesel.fuelingRequest.length,1);
 assert.equal(d.diesel.fuelingRoster[0].status,'Under Maintenance');
});

test('historical project work remains visible after transfer and demobilisation without inflating today roster',()=>{
 const base=ctx();
 const operations=[...base.operations,
 op({date:'2026-10-10',equipment:'Moved machine',hoursWorked:8,quantity:2,fuelUsed:200}),
 op({date:'2026-10-10',equipment:'Demobilised machine',hoursWorked:4,quantity:1,fuelUsed:100}),
 op({siteName:'Site B',date:'2026-10-12',equipment:'Moved machine',hoursWorked:8,quantity:99,fuelUsed:200})];
 const d=buildDailyDashboard(ctx({today:'2026-10-12',operations,
 inventory:[...base.inventory,
 {name:'Moved machine',category:'Heavy Equipment',ownership:'Company',currentProject:'Site B',currentProjectSince:'2026-10-11',fleetStatus:'Active'},
 {name:'Demobilised machine',category:'Heavy Equipment',ownership:'Rented',currentProject:P,demobilizedAt:'2026-10-11',archivedAt:'2026-10-11'}],
 statsFor:()=>({...base.statsFor(),areaCleared:4.5})}));
 assert.deepEqual(d.operations.rows.map(row=>row.equipment).sort(),['Demobilised machine','EMG-1','Moved machine']);
 assert.equal(d.operations.rows.find(row=>row.equipment==='Moved machine').cumulativeHa,2);
 assert.equal(d.operations.rows.reduce((sum,row)=>sum+row.cumulativeHa,0),d.operations.cumulativeHa);
 assert.equal(d.operations.fleetCount,1);assert.equal(d.operations.reporting,1);
});
test('operation hectares exclude trekking quantities while keeping hours worked',()=>{
 const base=ctx();
 const d=buildDailyDashboard(ctx({operations:[...base.operations,
 op({date:'2026-10-12',equipment:'EMG-1',operationType:'Trekking',hoursWorked:3,quantity:3,fuelUsed:60})]}));
 assert.equal(d.operations.todayHa,0.5);assert.equal(d.operations.todayHours,7);
 assert.equal(d.operations.rows[0].ha,0.5);assert.equal(d.operations.rows[0].cumulativeHa,1.5);
});
test('old work is retained even when the machine no longer has a fleet record',()=>{
 const base=ctx();
 const d=buildDailyDashboard(ctx({operations:[...base.operations,
 op({date:'2026-10-10',equipment:'Former machine',hoursWorked:4,quantity:0.4,fuelUsed:100}),
 op({date:'2026-10-09',equipment:'Before period',hoursWorked:8,quantity:3,fuelUsed:200})]}));
 assert.equal(d.operations.rows.find(row=>row.equipment==='Former machine').cumulativeHa,0.4);
 assert.equal(d.operations.rows.some(row=>row.equipment==='Before period'),false);
 assert.equal(d.operations.fleetCount,1);
});

test('an archived machine stays in historical hectares but not today expected reporting roster',()=>{
 const base=ctx();
 const d=buildDailyDashboard(ctx({inventory:[...base.inventory,{name:'Archived machine',category:'Heavy Equipment',ownership:'Company',currentProject:P,archivedAt:'2026-10-11T09:00:00Z'}],
 operations:[...base.operations,op({date:'2026-10-10',equipment:'Archived machine',hoursWorked:4,quantity:0.4,fuelUsed:100})]}));
 assert.equal(d.operations.rows.find(row=>row.equipment==='Archived machine').cumulativeHa,0.4);
 assert.equal(d.operations.fleetCount,1);
});


test('diesel rows rank actual work, dated active, idle, maintenance and unreported; zero-hour reports are not work', () => {
  const names = ['A Repair', 'B Unknown', 'C Idle', 'D Active', 'E Zero Report', 'F Worker', 'G Worker'];
  const operations = [
    op({ date: '2026-10-12', equipment: 'E Zero Report', hoursWorked: 0, fuelUsed: 0, quantity: 0 }),
    op({ date: '2026-10-12', equipment: 'F Worker', hoursWorked: 4, fuelUsed: 100, quantity: 0.5 }),
    op({ date: '2026-10-12', equipment: 'G Worker', hoursWorked: 8, fuelUsed: 200, quantity: 1 }),
  ];
  const inventory = names.map(name => ({ name, category: 'Heavy Equipment', currentProject: P }));
  const machineStatusReports = [{ date: '2026-10-12', project: P, lines: [
    { equipment: 'A Repair', status: 'Breakdown' },
    { equipment: 'C Idle', status: 'Not Active' },
    { equipment: 'D Active', status: 'Active' },
    { equipment: 'E Zero Report', status: 'Not Active' },
    { equipment: 'G Worker', status: 'Breakdown' },
  ] }];
  const distributions = names.map(equipment => ({ equipment, date: '2026-10-12', project: P, litres: 300, purpose: 'Dozer' }));
  const d = buildDailyDashboard(ctx({ inventory, operations, machineStatusReports, distributions }));
  assert.deepEqual(d.diesel.rows.map(r => r.equipment), ['G Worker', 'F Worker', 'D Active', 'C Idle', 'E Zero Report', 'A Repair', 'B Unknown']);
  assert.equal(d.diesel.rows.find(r => r.equipment === 'G Worker').used, 200);
  assert.equal(d.diesel.rows.find(r => r.equipment === 'F Worker').closing, 200);
});

test('diesel activity ordering ignores status reports after the selected date', () => {
  const names = ['A Idle', 'B Active'];
  const inventory = names.map(name => ({ name, category: 'Heavy Equipment', currentProject: P }));
  const machineStatusReports = [
    { date: '2026-10-12', project: P, lines: [{ equipment: 'A Idle', status: 'Not Active' }, { equipment: 'B Active', status: 'Active' }] },
    { date: '2026-10-13', project: P, lines: [{ equipment: 'A Idle', status: 'Active' }, { equipment: 'B Active', status: 'Breakdown' }] },
  ];
  const distributions = names.map(equipment => ({ equipment, date: '2026-10-12', project: P, litres: 100, purpose: 'Dozer' }));
  const d = buildDailyDashboard(ctx({ inventory, operations: [], machineStatusReports, distributions }));
  assert.deepEqual(d.diesel.rows.map(r => r.equipment), ['B Active', 'A Idle']);
});


test('transferred dozer leaves current Rex fleet but retains clearly labelled recorded work',()=>{
 const old=P,current='Elimech Project';
 const common={today:'2026-12-11',date:'2026-12-11',since:'2026-11-01',statsFor:()=>({...ctx().statsFor(),areaCleared:3}),inventory:[{name:'EMG-005',category:'Heavy Equipment',currentProject:current,currentProjectSince:'2026-11-18'}],operations:[op({date:'2026-11-17',equipment:'BIG-001',hoursWorked:8,quantity:1,fuelUsed:200}),op({date:'2026-12-10',equipment:'EMG-005',hoursWorked:8,quantity:2,fuelUsed:200})],machineStatusReports:[{date:'2026-12-11',project:old,lines:[{equipment:'BIG-001',status:'Active'}]}],distributions:[],fuelCreditCollections:[],dieselStockCounts:[]};
 const rex=buildDailyDashboard(ctx({...common,project:old}));
 assert.equal(rex.fleet.length,0);assert.equal(rex.operations.fleetCount,0);
 assert.equal(rex.operations.cumulativeHa,3);assert.match(rex.operations.rows[0].assignmentNote,/Elimech/);
 assert.ok(!rex.diesel.fuelingChoices.some(r=>r.equipment==='EMG-005'));
 const target=buildDailyDashboard(ctx({...common,project:current}));
 assert.equal(target.fleet[0].equipment,'EMG-005');assert.equal(target.operations.fleetCount,1);
 const before=buildDailyDashboard(ctx({...common,date:'2026-11-17',project:old}));
 assert.equal(before.fleet[0].equipment,'EMG-005');
});

test('one supply box groups AGO/PMS by station without changing collection scope',async()=>{
 const d=buildDailyDashboard(ctx({fuelCreditCollections:[
  {project:P,date:'2026-10-12',station:'Midejab Ltd',fuelType:'Diesel',litres:100},
  {project:P,date:'2026-10-12',station:'Midejab Ltd',fuelType:'PMS',litres:20},
  {project:P,date:'2026-10-12',station:'Other <station>',fuelType:'Diesel',litres:80},
  {project:P,date:'2026-10-12',station:'Midejab Ltd',fuelType:'Diesel',litres:500,notes:'Sold to the CEO'},
  {project:'Different site',date:'2026-10-12',station:'Outside',fuelType:'Diesel',litres:1000},
  {project:P,date:'2026-10-11',station:'Earlier',fuelType:'PMS',litres:90}
 ]}));
 assert.equal(d.diesel.collectedAgo,180);assert.equal(d.diesel.collectedPms,20);
 assert.deepEqual(d.diesel.stationSupplies,[{station:'Midejab Ltd',ago:100,pms:20},{station:'Other <station>',ago:80,pms:0}]);
 const {buildDashboardHtml}=await import('./dashboardHtml.js');const html=buildDashboardHtml(d);
 assert.equal((html.match(/class="label">Supplied today<\/div>/g)||[]).length,1);assert.ok(html.includes('Other &lt;station&gt;'));assert.ok(!html.includes('Supplied today (PMS)'));
});

// ---- staff ranking: rolling window with a minimum number of hours (rules.js)
const workDays = (id, equipment, days, hours, quantity) => days.map((date) => op({ date, equipment, operatorId: id, supervisorId: 'S1', hoursWorked: hours, quantity, fuelUsed: 100, timeResumed: '08:00', timeClosed: '17:00' }));

test('only people with 40 recorded hours in the window are ranked, and the rank follows the window productivity', () => {
  // 1 Nov to 5 Nov: E1 works 5 days of 8 hrs (40 hrs) at full output; E2 works 5 days at half output; E3 works one day only.
  const days = ['2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05'];
  const d = buildDailyDashboard(ctx({
    date: '2026-11-05', since: '2026-10-10',
    operations: [...workDays('E1', 'EMG-1', days, 8, 1.3), ...workDays('E2', 'EMG-2', days, 8, 0.65), ...workDays('E3', 'EMG-3', ['2026-11-05'], 8, 2)],
  }));
  const byId = Object.fromEntries(d.staff.map((s) => [s.id, s]));
  assert.equal(Math.round(byId.E1.rolling), 100);
  assert.equal(Math.round(byId.E2.rolling), 50);
  assert.equal(byId.E3.rolling, null, 'one day (8 hrs) is below the 40-hour minimum');
  assert.equal(byId.E3.rankHours, 8);
  const operators = d.staff.filter((s) => s.role !== 'Supervisor').map((s) => s.id);
  assert.deepEqual(operators, ['E1', 'E2', 'E3'], 'ranked first by score, the unranked person last');
  assert.deepEqual(d.staffRank, { from: '2026-10-10', to: '2026-11-05', windowDays: 30, minHours: 40 });
});

test('work older than 30 days does not count towards the rank, but still counts in the whole-period column', () => {
  const old = ['2026-10-10', '2026-10-11', '2026-10-12', '2026-10-13', '2026-10-14'];
  const recent = ['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14'];
  const d = buildDailyDashboard(ctx({
    date: '2026-12-14', since: '2026-10-10',
    operations: [...workDays('E1', 'EMG-1', old, 8, 1.3), ...workDays('E1', 'EMG-1', recent, 8, 0.65)],
  }));
  const p = d.staff.find((s) => s.id === 'E1');
  assert.equal(d.staffRank.from, '2026-11-15'); // 30 days ending 14 Dec
  assert.equal(Math.round(p.rolling), 50, 'only the recent half-output days are in the window');
  assert.equal(p.rankHours, 40);
  assert.equal(Math.round(p.cumulative), 75, 'the whole period still averages both blocks');
});

test('a since date inside the window shortens the window; nothing before it is counted', () => {
  const d = buildDailyDashboard(ctx({ date: '2026-10-20', since: '2026-10-15', operations: [...workDays('E1', 'EMG-1', ['2026-10-12', '2026-10-16'], 8, 1.3)] }));
  assert.equal(d.staffRank.from, '2026-10-15');
  assert.equal(d.staff.find((s) => s.id === 'E1').rankHours, 8);
});
