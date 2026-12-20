// Runs the real store, rate lookups and computeProjectStats / dailyDashboardFor on a small fixture ledger.
// Every expected figure is worked out by hand from the rules in AGENTS.md (shown beside each number),
// so a change to a rule that moves profit fails here instead of silently moving the dashboards.
import test from 'node:test';
import assert from 'node:assert/strict';

const P = 'REX Forestry Project - Kangidi';
const op = (id, date, equipment, hours, quantity, fuel, extra = {}) => ({
  id, date, site_name: P, operation_type: 'Phase 1', equipment, operator_id: 'EMP-11',
  hours_worked: hours, quantity, fuel_used: fuel, status: 'Completed', ...extra,
});
const baseLedger = () => ({
  projects: [{ id: 'PRJ-1', name: P, status: 'Active', rate: 845000, rate_unit: 'Ha' }],
  employees: [{ id: 'EMP-11', name: 'Adebayo Tope', role: 'Operator', status: 'Active', access_tier: 'Staff', day_rate: 20000 }],
  inventory: [
    { id: 'INV-1', name: 'EMG-004', category: 'Heavy Equipment', ownership: 'Company', fleet_status: 'Active', current_project: P, quantity: 1 },
    { id: 'INV-2', name: 'Osaro 1', category: 'Heavy Equipment', ownership: 'Rented', fleet_status: 'Active', current_project: P, quantity: 1, hourly_rate: 10000 },
  ],
  operations: [
    op('OP-1', '2026-10-12', 'EMG-004', 8, 1.3, 200),   // Monday: owned dozer, a full 8 hrs
    op('OP-2', '2026-10-13', 'EMG-004', 10, 1.6, 240),  // Tuesday: 2 hrs overtime
    op('OP-3', '2026-10-13', 'Osaro 1', 6, 1, 150),     // Tuesday: rented dozer
  ],
  fuel_credit_collections: [{ id: 'FCC-1', date: '2026-10-11', station: 'Midejab Ltd', fuel_type: 'Diesel', litres: 1000, unit_price: 1900, project: P }],
  diesel_site_distributions: [
    { id: 'D-1', date: '2026-10-12', equipment: 'EMG-004', litres: 200, project: P },
    { id: 'D-2', date: '2026-10-13', equipment: 'EMG-004', litres: 240, project: P },
    { id: 'D-3', date: '2026-10-13', equipment: 'Osaro 1', litres: 150, project: P },
  ],
  fund_requests: [],
});

let ledger = baseLedger();
const query = (table) => ({
  select() { return this; }, order() { return this; }, eq() { return this; }, maybeSingle() { return this; },
  range(a, b) { this.window = [a, b]; return this; },
  then(resolve, reject) {
    const all = ledger[table] || [];
    const data = this.window ? all.slice(this.window[0], this.window[1] + 1) : all;
    return Promise.resolve({ data, error: null }).then(resolve, reject);
  },
});
globalThis.localStorage = { getItem() { return null; }, setItem() {}, removeItem() {} };
globalThis.__erpTestSupabase = {
  from: query,
  auth: { getSession: async () => ({ data: { session: null } }) },
  rpc: async (name) => (name === 'erp_field_reference_data'
    ? { data: null, error: null }
    : { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.' + name } }),
};
const { store } = await import('./store.js');
const { computeProjectStats } = await import('./views/profitability.js');
const { dailyDashboardFor } = await import('./reportContext.js');
async function load(changes = {}) { ledger = { ...baseLedger(), ...changes }; await store.init({ sessionReady: true }); }

test('profit for 10 to 13 Oct: every figure follows the written rules', async () => {
  await load();
  const s = computeProjectStats(P, '2026-10-10', '2026-10-13');
  assert.ok(Math.abs(s.areaCleared - 3.9) < 1e-9);              // 1.3 + 1.6 + 1.0 ha
  assert.equal(s.fuelUsed, 590);                                 // 200 + 240 + 150 L
  assert.equal(s.provisionalRevenue, 3295500);                   // 3.9 ha x 845,000
  assert.equal(s.dieselCost, 1121000);                           // 590 L x 1,900 (station price)
  assert.equal(s.dozerCost, 60000);                              // rented 6 hrs x 10,000; owned dozer carries no rent
  assert.equal(s.dozerRented, 60000);
  assert.equal(s.dozerOwned, 0);
  assert.equal(s.operatorAllowanceCost, 60000);                  // 20,000 for 8 hrs + (20,000 + 2 x 10,000 overtime)
  assert.equal(s.dieselLogistics, 29500);                        // 590 L x 50 supplied to owned and rented dozers
  assert.equal(s.logisticsCost, 29500);
  assert.equal(s.totalCost, 1270500);                            // 1,121,000 + 60,000 + 60,000 + 29,500
  assert.equal(s.opsProfit, 2025000);                            // 3,295,500 - 1,270,500
  assert.equal(s.revenue, 0);                                    // nothing invoiced: verified revenue stays separate
});

test('a single day only counts that day', async () => {
  await load();
  const s = computeProjectStats(P, '2026-10-13', '2026-10-13');
  assert.ok(Math.abs(s.areaCleared - 2.6) < 1e-9);
  assert.equal(s.dieselCost, 741000);                            // 390 L x 1,900
  assert.equal(s.operatorAllowanceCost, 40000);                  // 20,000 + 2 hrs overtime x 10,000
  assert.equal(s.totalCost, 860500);                             // 741,000 + 60,000 + 40,000 + 19,500
  assert.equal(s.opsProfit, 1336500);                            // 2,197,000 - 860,500
});

test('the daily dashboard shows the same profit as the project report', async () => {
  await load();
  const d = dailyDashboardFor(P, '2026-10-13');
  const day = computeProjectStats(P, '2026-10-13', '2026-10-13');
  const cumulative = computeProjectStats(P, '2026-10-10', '2026-10-13');
  assert.equal(d.profit.today.opsProfit, day.opsProfit);
  assert.equal(d.profit.today.totalCost, day.totalCost);
  assert.equal(d.profit.cumulative.opsProfit, cumulative.opsProfit);
  assert.equal(d.profit.cumulative.dieselCost, cumulative.dieselCost);
});

test('from 10 Oct 2026 an approved request is not an operations cost; before it, it is', async () => {
  const request = (id, date) => ({
    id, date, project: P, status: 'Approved', cost_head: 'Other', description: 'Site supplies',
    fund_request_items: [{ id: id + '-1', fund_request_id: id, description: 'Supplies', quantity: 1, unit_price: 50000, amount: 50000 }],
  });
  await load({ fund_requests: [request('FR-1', '2026-10-13')] });
  assert.equal(computeProjectStats(P, '2026-10-10', '2026-10-13').totalCost, 1270500); // unchanged
  await load({ fund_requests: [request('FR-2', '2026-10-05')] });
  assert.equal(computeProjectStats(P, '2026-10-01', '2026-10-13').otherCost, 50000);   // older rule still counts it
  assert.equal(computeProjectStats(P, '2026-10-01', '2026-10-13').totalCost, 1320500);
});

test('deal days: rented at the deal-day rate, partnership at the amount paid', async () => {
  // Rented dozer: deal-day rate = daily rental / 2, paid per hour as that / 8. Daily rental = 8 hrs x 10,000.
  await load({ operations: [op('OP-3', '2026-10-13', 'Osaro 1', 6, 1, 150, { work_type: 'Business', business_amount: 45000 })] });
  assert.equal(computeProjectStats(P, '2026-10-13', '2026-10-13').dozerCost, 30000); // 6 hrs x (80,000 / 2 / 8), not hours x 10,000
  // Partnership dozer: costed at the amount paid.
  const partner = { id: 'INV-3', name: 'Partner 1', category: 'Heavy Equipment', ownership: 'Partnership', fleet_status: 'Active', current_project: P, quantity: 1, hourly_rate: 10000 };
  const base = baseLedger();
  await load({ inventory: [...base.inventory, partner], operations: [op('OP-4', '2026-10-13', 'Partner 1', 6, 1, 150, { work_type: 'Business', business_amount: 45000 })] });
  assert.equal(computeProjectStats(P, '2026-10-13', '2026-10-13').dozerCost, 45000);
  await load({ inventory: [...base.inventory, partner], operations: [op('OP-5', '2026-10-13', 'Partner 1', 6, 1, 150)] });
  assert.equal(computeProjectStats(P, '2026-10-13', '2026-10-13').dozerCost, 60000); // ordinary day: 6 hrs x 10,000
});

test('Sunday work is a flat 50,000 allowance with overtime still beyond 8 hrs', async () => {
  await load({ operations: [op('OP-S', '2026-10-11', 'EMG-004', 10, 1.3, 240)] }); // Sunday
  const s = computeProjectStats(P, '2026-10-11', '2026-10-11');
  assert.equal(s.operatorAllowanceCost, 70000);                  // 50,000 flat + 2 hrs x 10,000
});


test('all three report paths match for the same project, dates and every requested cost preset', async () => {
  await load({invoices:[{id:'TEST-INVOICE',project:P,date:'2026-10-13',invoice_items:[{id:'TEST-LINE',qty:1,price:500000}]}]});
  const {buildProfitReport}=await import('./profitReportData.js');
  const {liveContext}=await import('./reportContext.js');
  const {buildProfitabilityPrintHtml}=await import('./profitabilityPrintHtml.js');
  const {buildProfitReportHtml}=await import('./profitReportHtml.js');
  const {buildDashboardHtml}=await import('./dashboardHtml.js');
  for(const costs of [undefined,['rental','diesel'],['rental','dieselTransport','operator'],['diesel','dieselTransport','otherLogistics'],[]]){
    const accounting=computeProjectStats(P,'2026-10-10','2026-10-13',costs);
    assert.equal(accounting.revenue,500000,'verified revenue remains invoice-based');
    const dashboard=dailyDashboardFor(P,'2026-10-13','2026-10-10',costs);
    const report=buildProfitReport(liveContext(P,{costSelection:costs}),{project:P,from:'2026-10-10',to:'2026-10-13',sections:['summary','daily']});
    for(const field of ['provisionalRevenue','revenue','totalCost','opsProfit','verifiedProfit','totalProfit']){
      assert.equal(accounting[field],dashboard.profit.cumulative[field],field+' dashboard');
      assert.equal(accounting[field],report.totals[field],field+' report');
    }
    for(const html of [buildProfitabilityPrintHtml([accounting]),buildDashboardHtml(dashboard),buildProfitReportHtml(report)]){
      for(const label of ['Operations Profit','Verified Profit','Total Profit'])assert.ok(html.includes(label),label);
      assert.ok(html.includes(costs?'Selected-cost analysis':'All costs included.'));
    }
    const attributed=dashboard.profit.contribution.reduce((a,r)=>a+r.cost,0)+dashboard.profit.extraRows.reduce((a,r)=>a+r.cost,0);
    assert.equal(attributed,dashboard.profit.today.totalCost,'dozer and site costs reconcile');
  }
});


test('invoice-only and mobilisation-only dates remain reportable and match single-day and range totals',async()=>{
  await load({operations:[],diesel_site_distributions:[],
    invoices:[{id:'TEST-I',project:P,date:'2026-10-12',invoice_items:[{id:'TEST-L',qty:1,price:500000}]}],
    expenses:[{id:'TEST-E',project:P,date:'2026-10-13',category:'Logistics',description:'Lowbed mobilisation of a dozer',amount:100000}]});
  const {buildProfitReport}=await import('./profitReportData.js');
  const {liveContext}=await import('./reportContext.js');
  const s=computeProjectStats(P,'2026-10-10','2026-10-13',['lowbed']);
  const day=computeProjectStats(P,'2026-10-13','2026-10-13',['lowbed']);
  assert.equal(day.totalCost,100000);assert.equal(s.totalCost,100000);
  const r=buildProfitReport(liveContext(P,{costSelection:['lowbed']}),{project:P,from:'2026-10-10',to:'2026-10-13'});
  assert.equal(r.workingDays,0);assert.equal(r.daily.length,2);
  assert.equal(r.daily.reduce((a,d)=>a+d.cost,0),s.totalCost);
  assert.equal(r.daily.reduce((a,d)=>a+d.verifiedProfit,0),s.verifiedProfit);
  assert.equal(r.totals.opsProfit,-100000);assert.equal(r.totals.verifiedProfit,400000);
});
