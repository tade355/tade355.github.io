import test from 'node:test';
import assert from 'node:assert/strict';
import {buildDailyDashboard} from './dailyDashboardData.js';
import {reportDieselPreview} from './reportDieselPreview.js';
import {buildDieselStatement} from './dieselStatement.js';
import {dieselTankDays,dieselReportBalances} from './dieselTankLedger.js';
import {reconcileDozerDay} from './dieselReconciliation.js';
import {buildDashboardHtml} from './dashboardHtml.js';
import {buildDieselStatementHtml} from './dieselStatementHtml.js';
const P = 'Site A';
const op = (o) => ({ siteName: P, operationType: 'Phase 1', workType: null, ...o });
function ctx(extra = {}) {
  return {
    project: P, date: '2026-10-12', since: '2026-10-10',
    operations: [
      op({ openingDiesel:220, date: '2026-10-10', equipment: 'EMG-1', operatorId: 'E1', supervisorId: 'S1', hoursWorked: 8, quantity: 1, fuelUsed: 200, timeResumed: '09:00', timeClosed: '17:00' }),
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


const round=n=>Number(n.toFixed(1));
const scenario=()=>ctx({date:'2026-12-19',since:'2026-12-19',operations:[
 op({id:'PRIOR',date:'2026-12-18',equipment:'EMG-1',openingDiesel:100,fuelUsed:50,closingDiesel:50,measuredClosingDiesel:0}),
 op({id:'CURRENT',date:'2026-12-19',equipment:'EMG-1',timeResumed:'08:00',openingDiesel:140,fuelUsed:100.8,closingDiesel:-10.8,measuredClosingDiesel:0,hoursWorked:4,quantity:0.5})],
 distributions:[{id:'SUPPLY',date:'2026-12-19',project:P,equipment:'EMG-1',purpose:'Dozer',litres:90}]});
test('same 39.2 L closing in form, dashboard, statement, record table, reconciliation and HTML',()=>{
 const input=scenario(),draft=input.operations[1];
 const preview=reportDieselPreview({reports:input.operations,distributions:input.distributions,draft,used:100.8,measuredClosing:0});
 const dashboard=buildDailyDashboard(input);
 const model=buildDieselStatement(input,{from:input.date,to:input.date,project:P,dozers:['EMG-1']});
 const end=model.groups[0].rows[0],table=dieselReportBalances(input).get(draft.id);
 const reconciliation=reconcileDozerDay({project:P,date:input.date,operations:input.operations,distributions:input.distributions,fleet:input.inventory})[0];
 for(const n of [preview.expectedClosing,preview.confirmedClosing,dashboard.diesel.rows[0].closing,end.closing,table.closing,reconciliation.expected])assert.equal(round(n),39.2);
 assert.equal(end.physical,0);assert.equal(round(end.difference),39.2);
 assert.equal(end.erpClosing,-10.8);assert.match(end.remarks,/Balance review/);
 assert.match(buildDieselStatementHtml(model),/39.2/);assert.match(buildDashboardHtml(dashboard),/39.2/);
 assert.ok(dashboard.flags.some(f=>/Saved diesel closing/.test(f.text)));
 assert.equal(input.operations[1].closingDiesel,-10.8,'rendering never rewrites historical records');
});
test('filters and project moves never restart the tank; superseded transfers do not count',()=>{
 const input=scenario();input.operations[0].siteName='Previous site';
 input.distributions.push({date:input.date,project:P,equipment:'EMG-1',recipient:'Other',purpose:'Tank Transfer',litres:100,dieselSuperseded:true});
 for(const since of ['2026-11-01','2026-12-18','2026-12-19']){
  assert.equal(round(buildDailyDashboard({...input,since}).diesel.rows[0].closing),39.2);
  const model=buildDieselStatement(input,{from:since,to:input.date,project:P,dozers:['EMG-1']});
  assert.equal(round(model.groups[0].rows.at(-1).closing),39.2);
 }
});
test('all historical rows are used even beyond the 50 displayed records',()=>{
 const input=scenario();input.operations=[op({id:'SEED',date:'2026-10-01',equipment:'EMG-1',openingDiesel:500,fuelUsed:0,closingDiesel:500}),...Array.from({length:60},(_,i)=>op({id:'R'+i,date:new Date(Date.UTC(2026,9,2+i)).toISOString().slice(0,10),equipment:'EMG-1',fuelUsed:1,closingDiesel:999}))];input.distributions=[];
 const end=dieselTankDays(input,{equipment:'EMG-1',from:input.date,to:input.date}).rows.at(-1);
 assert.equal(end.closing,440);assert.equal(buildDailyDashboard(input).diesel.rows[0].closing,440);
});
test('a movement after an approved correction is still deducted exactly once',()=>{
 const input=scenario();input.operations[1]={...input.operations[1],dieselManualOverride:true,openingDiesel:150,fuelUsed:100,closingDiesel:50,updatedAt:'2026-12-19T12:00:00Z'};
 input.distributions.push({date:input.date,project:P,equipment:'EMG-1',purpose:'Tank Drill',litres:10,createdAt:'2026-12-19T14:00:00Z'});
 const end=dieselTankDays(input,{equipment:'EMG-1',from:input.date,to:input.date}).rows.at(-1);
 assert.equal(end.closing,40);assert.equal(end.opening-end.used,end.closing);
 assert.equal(buildDailyDashboard(input).diesel.rows[0].closing,40);
});
