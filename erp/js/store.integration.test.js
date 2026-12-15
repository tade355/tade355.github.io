import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {ALL_DATA_COLLECTIONS} from './dataRequirements.js';

test('store preserves failed collections, blocks incomplete exports and sends checked versions', async () => {
  const rows = {
    expenses: [{ id: 'EXP-1', amount: 100, updated_at: '2026-11-01T00:00:00Z' }],
    erp_module_status: [{ module_key: 'operations', label: 'Field Operations', status: 'Active' }],
  };
  const calls = []; const inserts = []; let failInsert=false;
  let referenceData = null; let referenceError = null; const rawReads = [];
  let failedTable = null; let stale = false; let stampFailure = false; let next = 0;
  let delayExpenseRead=false,releaseExpenseRead=null;
  globalThis.localStorage = { setItem() {}, getItem() { return null; } };
  globalThis.__storeTestClient = {
    from(table) {
      rawReads.push(table);
      const query = { field: null, id: null, one: false, sortColumn: null,
        select(field) { this.field = field; return this; }, insert(payload) { this.payload=payload; return this; }, order(column) { this.sortColumn = column; return this; }, range() { return this; },
        eq(key, value) { if (key === 'id') this.id = value; return this; }, maybeSingle() { this.one = true; return this; },
        then(resolve, reject) {
          const error = table === failedTable ? { message: 'Unavailable' }
            : table === 'erp_module_status' && this.sortColumn && this.sortColumn !== 'module_key'
              ? { code: '42703', message: `column erp_module_status.${this.sortColumn} does not exist` }
              : stampFailure && this.field === 'updated_at' ? { code: 'NETWORK', message: 'Temporary failure' } : null;
          if(this.payload){inserts.push({table,payload:this.payload});if(failInsert)return Promise.resolve({data:null,error:{message:'Rejected'}}).then(resolve,reject);rows[table]=[...(rows[table]||[]),...this.payload];return Promise.resolve({data:this.payload,error:null}).then(resolve,reject);}
          let data = (rows[table] || []).filter((r) => !this.id || r.id === this.id);
          if (this.one) data = data[0] || null;
          if(table==='expenses'&&!this.one&&delayExpenseRead){delayExpenseRead=false;return new Promise(done=>{releaseExpenseRead=()=>done({data,error});}).then(resolve,reject);}
          return Promise.resolve({ data, error }).then(resolve, reject);
        },
      };
      return query;
    },
    async rpc(name, args) {
      calls.push({ name, args });
      if (name === 'erp_field_reference_data') return { data: referenceData, error: referenceError };
      if (name === 'erp_machine_operational_data') return { data: null, error: null };
      if (name === 'next_record_id') return { data: `EXP-${++next}`, error: null };
      if (stale) return { error: { message: 'Record changed', code: 'P0001' } };
      rows[args.p_table] = [...(rows[args.p_table] || []).filter((r) => r.id !== args.p_row.id), { ...args.p_row, updated_at: '2026-11-02T00:00:00Z' }];
      return { data: null, error: null };
    },
  };
  let source = await readFile(new URL('./store.js', import.meta.url), 'utf8');
  source = source.replace("import { supabase } from './supabaseClient.js';", 'const supabase = globalThis.__storeTestClient;');
  for (const helper of ['storeHelpers.js', 'backupSafety.js', 'requestDuplicates.js', 'rentalAllocation.js', 'rentalStatement.js', 'collectionLoader.js']) source = source.replace(`'./${helper}'`, JSON.stringify(new URL(helper, import.meta.url).href));
  const { store, COLLECTIONS } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
  assert.deepEqual([...COLLECTIONS].sort(),ALL_DATA_COLLECTIONS,'generated backup contract must include every actual collection');
  await store.init();
  assert.equal(store.getHealth().moduleStatuses.ok, true, 'readiness rows load using module_key, not a nonexistent id');
  assert.equal(store.get('moduleStatuses')[0].moduleKey, 'operations');
  assert.doesNotThrow(() => store.assertComplete());
  const exported = store.exportSnapshot();
  assert.equal(JSON.parse(exported)._backup.counts.expenses, 1);
  failedTable = 'expenses';
  await store.refreshAll();
  assert.equal(store.get('expenses')[0].amount, 100);
  assert.throws(() => store.exportSnapshot(), /incomplete/);
  failedTable = null;
  await store.refreshAll();
  const added = await store.add('expenses', { amount: 50 });
  assert.equal(added.id, 'EXP-2'); // counter skipped the existing EXP-1
  assert.equal(calls.find((c) => c.name === 'save_record_checked').args.p_create, true);
  await store.update('expenses', 'EXP-1', { amount: 110 });
  assert.equal(calls.at(-1).args.p_expected_updated_at, '2026-11-01T00:00:00Z');
  stale = true;
  await assert.rejects(() => store.update('expenses', 'EXP-1', { amount: 999 }), /Record changed/);
  assert.equal(store.find('expenses', 'EXP-1').amount, 110);
  stale = false; stampFailure = true;
  await assert.rejects(() => store.update('expenses', 'EXP-1', { amount: 120 }), /Temporary failure/);
  stampFailure = false;
  await store.update('expenses', 'EXP-1', { amount: 120 });
  assert.equal(store.find('expenses', 'EXP-1').amount, 120);
  const beforeRestore = calls.length;
  await assert.rejects(() => store.importSnapshot(exported), /Browser replacement is disabled/);
  await assert.rejects(() => store.importSnapshot(JSON.stringify({ employees: [] })), /Incomplete backup/);
  assert.equal(calls.length, beforeRestore);
  referenceData = [{id:'P-SAFE',name:'Assigned project'}];
  rawReads.length = 0;
  await store.refreshCollection('projects');
  assert.equal(store.get('projects')[0].name, 'Assigned project');
  assert.equal(rawReads.includes('projects'), false);
  referenceError = {message:'Projection unavailable'};
  await assert.rejects(() => store.refreshCollection('projects'), /Projection unavailable/);
  assert.equal(rawReads.includes('projects'), false, 'a failed projection never falls back to raw finance rows');
  assert.equal(new Set(COLLECTIONS).size, COLLECTIONS.length);
  for(const key of ['employees','expenses','payrollRuns','attendanceLogs','fuelingVouchers','fuelWorkflows']) assert.ok(COLLECTIONS.includes(key),key);
  rows.fund_requests=[{id:'FR-TEST',status:'Paid',paid_amount:1320000}];
  rows.inventory=[{name:'A',ownership:'Rented',owner_name:'Vendor'},{name:'B',ownership:'Rented',owner_name:'Vendor'}];
  referenceData=null;referenceError=null;await store.refreshCollection('inventory');
  const breakdown=[{vendor:'Vendor',equipment:'A',daysPaid:2,dailyRate:440000,amountPaid:880000,fundRequestId:'FR-TEST',paymentDate:'2026-12-14'},{vendor:'Vendor',equipment:'B',daysPaid:1,dailyRate:440000,amountPaid:440000,fundRequestId:'FR-TEST',paymentDate:'2026-12-14'}];
  rows.dozer_vendor_credits=[{id:'VC-TEST',vendor:'Vendor',fund_request_id:'FR-TEST',amount:1,payment_date:'2026-12-14'}];
  await assert.rejects(()=>store.addRentalCreditBatch(breakdown),/reserved vendor credit/);
  assert.equal(store.get('dozerVendorCredits')[0].fundRequestId,'FR-TEST','fresh vendor reserves are mapped and checked before insertion');
  rows.dozer_vendor_credits=[];
  failInsert=true;await assert.rejects(()=>store.addRentalCreditBatch(breakdown),/Rejected/);
  assert.equal(store.get('dozerRentalCredits').length,0,'failed batch saves no cached allocations');
  failInsert=false;await store.addRentalCreditBatch(breakdown);
  assert.equal(inserts.at(-1).payload.length,2,'both allocations use one INSERT');
  assert.equal(store.get('dozerRentalCredits').length,2);
  await assert.rejects(()=>store.addRentalCreditBatch(breakdown),/exceeds/);
  // A background read captured before a successful save must not overwrite it.
  delayExpenseRead=true;const pendingRead=store.refreshCollection('expenses');
  while(!releaseExpenseRead)await new Promise(r=>setTimeout(r,1));
  await store.update('expenses','EXP-1',{amount:321});releaseExpenseRead();await pendingRead;
  assert.equal(store.get('expenses').find(r=>r.id==='EXP-1').amount,321,'refresh must retain the newer server-confirmed save');
  // Derived financial rows are reused only while their source snapshot agrees.
  rows.fund_requests=[{id:'FR-900',date:'2026-12-10',description:'Test recurring cost',status:'Paid',items:[{amount:100}]},{id:'FR-901',date:'2026-12-10',description:'Test recurring cost',status:'Pending',items:[{amount:100}]}];
  await store.refreshCollection('fundRequests');assert.equal(store.get('fundRequests').length,1);assert.equal(store.get('fundRequests')[0].status,'Paid');
  rows.fund_requests=[{...rows.fund_requests[1]}];await store.refreshCollection('fundRequests');assert.equal(store.get('fundRequests')[0].status,'Pending');
  delete globalThis.__storeTestClient;
});

