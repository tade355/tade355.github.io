import {rentalVendorKey} from './rentalStatement.js';
import {rentalAllocationPlan} from './rentalAllocation.js';
import { uniqueFinancialRecords } from './requestDuplicates.js';
import { supabase } from './supabaseClient.js';
import { fetchAllPages, isStale, highestIdNumber } from './storeHelpers.js';
import { validateSnapshot } from './backupSafety.js';
import {createCollectionLoader} from './collectionLoader.js';

function emitRecordAction(action, collection) {
 if(typeof window!=='undefined') window.dispatchEvent(new CustomEvent('erp-record-action',{detail:{action,collection}}));
}
const LAST_BACKUP_KEY = 'emagrims_erp_last_backup';

// Every collection the app uses, its Supabase table, the prefix used to
// generate new IDs (via the next_record_id() Postgres function), and — for
// collections that used to store a nested array (invoice line items,
// payroll lines, etc.) — the child table that now holds those rows.
const CONFIG = {
  maintenanceJobLinks: { table: 'maintenance_job_links', prefix: 'MJL', optional: true, direct: true },
  fuelWorkflows: { table: 'fuel_workflows', prefix: 'FP', optional: true },
  recordSupersessions: { table: 'record_supersessions', prefix: 'DUP' },
  staffActionItems: { table: 'staff_action_items', prefix: 'ACT', optional: true, direct: true },
  employees: { table: 'employees', prefix: 'EMP' },
  inventory: { table: 'inventory', prefix: 'INV' },
  customers: { table: 'customers', prefix: 'CUS' },
  suppliers: { table: 'suppliers', prefix: 'SUP' },
  projects: { table: 'projects', prefix: 'PRJ' },
  invoices: { table: 'invoices', prefix: 'INV-2024', child: { key: 'items', table: 'invoice_items', fk: 'invoice_id' } },
  purchaseOrders: { table: 'purchase_orders', prefix: 'PO-2024', child: { key: 'items', table: 'purchase_order_items', fk: 'purchase_order_id' } },
  expenses: { table: 'expenses', prefix: 'EXP' },
  operations: { table: 'operations', prefix: 'OPS' },
  maintenanceLogs: { table: 'maintenance_logs', prefix: 'MNT' },
  machineStatusReports: { table: 'machine_status_reports', prefix: 'MSR', child: { key: 'lines', table: 'machine_status_report_lines', fk: 'report_id' } },
  dieselReceipts: { table: 'diesel_receipts', prefix: 'DR' },
  dieselStockCounts: { table: 'diesel_stock_counts', prefix: 'SC' },
  leaveRequests: { table: 'leave_requests', prefix: 'LV' },
  attendanceLogs: { table: 'attendance_logs', prefix: 'ATT' },
  fuelingVouchers: { table: 'fueling_vouchers', prefix: 'FV' },
  fundRequests: { table: 'fund_requests', prefix: 'FR', child: { key: 'items', table: 'fund_request_items', fk: 'fund_request_id' } },
  fundRequestPayments: { table: 'fund_request_payments', prefix: 'FRP' },
  payrollRuns: { table: 'payroll_runs', prefix: 'PR', child: { key: 'lines', table: 'payroll_lines', fk: 'payroll_run_id' } },
  payrollPayments: { table: 'payroll_payments', prefix: 'PPAY', orderBy: 'payment_date' },
  financialEntries: { table: 'financial_entries', prefix: 'FE' },
  dozerPayrollRuns: { table: 'dozer_payroll_runs', prefix: 'DPR', child: { key: 'lines', table: 'dozer_payroll_lines', fk: 'dozer_payroll_run_id' } },
  dozerOwnerSettlements: { table: 'dozer_owner_settlements', prefix: 'DOS' },
  dozerRentalCredits: { table: 'dozer_rental_credits', prefix: 'DRC', optional: true, orderBy: 'payment_date' },
  rentalVendorCharges: {table:'rental_vendor_charges',prefix:'RVCG',optional:true,orderBy:'charge_date',direct:true},
  rentalVendorCheckpoints: { table:'rental_vendor_checkpoints',prefix:'RVC',optional:true,orderBy:'as_of',direct:true },
  rentalVendorCheckpointPayments: { table:'rental_vendor_checkpoint_payments',prefix:'RVCP',optional:true,orderBy:'payment_date',direct:true },
  dozerVendorCredits: { table: 'dozer_vendor_credits', prefix: 'DVC', optional: true, orderBy: 'payment_date', direct: true },
  dozerRentalTransfers: { table: 'dozer_rental_transfers', prefix: 'DRT', optional: true, orderBy: 'transfer_date' },
  staffMemos: { table: 'staff_memos', prefix: 'MEMO' },
  dozerRateHistory: { table: 'dozer_rate_history', prefix: 'DRH' },
  projectRateHistory: { table: 'project_rate_history', prefix: 'PRH' },
  noticeBoardPosts: { table: 'notice_board_posts', prefix: 'NB' },
  fuelCreditCollections: { table: 'fuel_credit_collections', prefix: 'FCC' },
  fuelCreditPayments: { table: 'fuel_credit_payments', prefix: 'FCP' },
  dozerPartWithdrawals: { table: 'dozer_part_withdrawals', prefix: 'DPW' },
  assets: { table: 'assets', prefix: 'AST' },
  inventoryWithdrawals: { table: 'inventory_withdrawals', prefix: 'IW' },
  dieselStationPrepayments: { table: 'diesel_station_prepayments', prefix: 'DSP' },
  dieselSiteDistributions: { table: 'diesel_site_distributions', prefix: 'DSD' },
  invoicePayments: { table: 'invoice_payments', prefix: 'IVP' },
  loans: { table: 'loans', prefix: 'LN' },
  budgets: { table: 'budgets', prefix: 'BUD' },
  loanRepayments: { table: 'loan_repayments', prefix: 'LNR' },
  // video_url only ever holds a Supabase Storage link (see training.js) —
  // the recording itself lives in the trainee-videos bucket, not this row,
  // so refreshAll()'s eager select('*') stays cheap like every other
  // collection instead of pulling megabytes of video through the app.
  trainingSubmissions: { table: 'training_submissions', prefix: 'TRN' },
  // manual_url/plan_url/syllabus_url are training-materials Storage links,
  // same reasoning as video_url above.
  trainingPrograms: { table: 'training_programs', prefix: 'PRG' },
  moduleStatuses: { table: 'erp_module_status', prefix: 'MOD', orderBy: 'module_key' },
};

const COLLECTIONS = Object.keys(CONFIG);
let fullRefreshPromise = null;

// All the field names in this app follow a plain camelCase <-> snake_case
// convention (dateHired <-> date_hired, accountNumber <-> account_number,
// etc.) with no exceptions, so a single generic mapper covers every
// collection instead of writing 16 bespoke ones.
function camelToSnakeKey(key) {
  return key.replace(/[A-Z]/g, (m) => '_' + m.toLowerCase());
}
function snakeToCamelKey(key) {
  return key.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase());
}
function rowToDb(record) {
  const out = {};
  Object.entries(record).forEach(([k, v]) => {
    // '' means "not set" everywhere in this app's forms (e.g. a "— None —"
    // select option) — treat it the same as undefined so it becomes SQL
    // NULL, not an empty string. This matters most for nullable foreign
    // keys (customer_id, approved_by, etc.): a real DB would reject '' as
    // a violation of the FK constraint since only NULL is exempt from it.
    out[camelToSnakeKey(k)] = (v === undefined || v === '') ? null : v;
  });
  return out;
}
function rowFromDb(row) {
  const out = {};
  Object.entries(row).forEach(([k, v]) => {
    out[snakeToCamelKey(k)] = v;
  });
  return out;
}

function mapRowFromDb(row, cfg) {
  if (!cfg.child) return rowFromDb(row);
  const { [cfg.child.table]: childRows, ...rest } = row;
  const camel = rowFromDb(rest);
  camel[cfg.child.key] = (childRows || [])
    .slice()
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
    .map((c) => {
      const { id, sort_order, [cfg.child.fk]: fk, ...itemRest } = c;
      return rowFromDb(itemRest);
    });
  return camel;
}

async function nextId(prefix) {
  const { data, error } = await supabase.rpc('next_record_id', { p_prefix: prefix });
  if (error) throw new Error(`Could not generate an ID (${error.message}).`);
  return data;
}

async function unusedId(key) {
  const cfg = CONFIG[key];
  const taken = async (id) => {
    const { data, error } = await supabase.from(cfg.table).select('id').eq('id', id).maybeSingle();
    if (error) throw new Error(`Could not verify the new record ID (${error.message}).`);
    return !!data;
  };
  const first = await nextId(cfg.prefix);
  if (!(await taken(first))) return first;
  // The server counter has fallen behind the records already saved. Jump past
  // the highest id this browser holds instead of drawing one number at a time
  // (a counter far behind made saves look stuck). Every candidate is still
  // checked against the table, so no existing record can be overwritten.
  for (let n = highestIdNumber(state[key], cfg.prefix) + 1, tries = 0; tries < 200; n += 1, tries += 1) {
    const id = `${cfg.prefix}-${n}`;
    if (!(await taken(id))) return id;
  }
  for (let attempt = 0; attempt < 10000; attempt += 1) {
    const id = await nextId(cfg.prefix);
    if (!(await taken(id))) return id;
  }
  throw new Error('The record counter needs repair. No existing record was overwritten.');
}

async function fetchCollection(key) {
  const cfg = CONFIG[key];
  if(['operations','maintenanceLogs'].includes(key)){
    const {data,error}=await supabase.rpc('erp_machine_operational_data',{p_collection:key});
    // Until the shared-machine setup is installed, retain the existing RLS
    // read for these operational collections. No finance reference fallback.
    if(error&&error.code!=='PGRST202')throw new Error(`Could not load safe machine records (${error.message}).`);
    if(!error&&data!==null)return (data||[]).map(row=>mapRowFromDb(row,cfg));
  }
  if (['projects', 'inventory'].includes(key)) {
    const { data, error } = await supabase.rpc('erp_field_reference_data', { p_collection: key });
    if (error) throw new Error(`Could not load safe ${key} references (${error.message}).`);
    // Null explicitly means a finance account may read full rows. Never fall
    // back to raw rows when the safe projection is missing or fails.
    if (data !== null) return (data || []).map(row => mapRowFromDb(row, cfg));
  }
  // The employee directory is read alongside the employee table, not after it,
  // so signing in costs one round trip fewer.
  const directoryRequest = key === 'employees' ? Promise.resolve(supabase.from('employee_directory').select('*')) : null;
  directoryRequest?.catch(() => {});
  const selectCols = cfg.child ? `*, ${cfg.child.table}(*)` : '*';
  const orderColumn = cfg.orderBy || 'id';
  const data = await fetchAllPages(async (from, to) => {
    const { data: page, error } = await supabase.from(cfg.table).select(selectCols).order(orderColumn).range(from, to);
    if (error && cfg.optional && ['42P01','PGRST205'].includes(error.code)) { unavailableOptionalCollections.add(key); return []; }
    if (!error) unavailableOptionalCollections.delete(key);
    if (error) throw new Error(`Could not load ${key} (${error.message}).`);
    return page || [];
  });
  if (key === 'employees') {
    const { data: directory, error } = await directoryRequest;
    if (error && !['42P01', 'PGRST205'].includes(error.code)) throw new Error(`Could not load employee directory (${error.message}).`);
    const merged = new Map((directory || []).map((row) => [row.id, row]));
    data.forEach((row) => merged.set(row.id, row));
    return [...merged.values()].map((row) => mapRowFromDb(row, cfg));
  }
  return data.map((row) => mapRowFromDb(row, cfg));
}

// Missing safety RPCs fail closed; never replace children in separate calls.
const unavailableOptionalCollections = new Set();
const isMissingFunction = (error) => error && (error.code === 'PGRST202' || error.code === '42883' || /could not find the function|function .*does not exist/i.test(error.message || ''));

async function upsertRow(key, id, record, { create = false, expectedUpdatedAt = null } = {}) {
  const cfg = CONFIG[key];
  const childItems = cfg.child ? record[cfg.child.key] : undefined;
  const rest = { ...record };
  if (cfg.child) delete rest[cfg.child.key];
  delete rest.updatedAt; // set by the database trigger, never written back

  const payload = rowToDb({ ...rest, id });
  const items = (childItems || []).filter(Boolean).map((it, idx) => ({ ...rowToDb(it), sort_order: idx }));

  if (cfg.direct) {
    if (create) {
      const { error } = await supabase.from(cfg.table).insert(payload);
      if (error) throw new Error(`Could not save this record (${error.message}).`);
    } else {
      const query = supabase.from(cfg.table).update(payload).eq('id', id);
      if (expectedUpdatedAt) query.eq('updated_at', expectedUpdatedAt);
      const { data, error } = await query.select('id').maybeSingle();
      if (error) throw new Error(`Could not save this record (${error.message}).`);
      if (!data) throw new Error('This record changed or is no longer available. Refresh and try again.');
    }
    return;
  }

  // The v2 command checks versions and inserts new records without upserting.
  const { error: v2Error } = await supabase.rpc('save_record_checked', {
    p_table: cfg.table, p_row: payload, p_child_table: cfg.child ? cfg.child.table : null,
    p_fk: cfg.child ? cfg.child.fk : null, p_items: items.map(({ sort_order, ...it }) => it),
    p_create: create, p_expected_updated_at: expectedUpdatedAt,
  });
  if (!v2Error) return;
  if (!isMissingFunction(v2Error)) throw new Error(`Could not save this record (${v2Error.message}).`);

  throw new Error('Database safety migration 0042 is required before saving. No data was changed.');
}

// Two people editing the same record: the save is refused when the row changed
// in the database after this browser loaded it (compared by updated_at), instead
// of the last save silently winning. Tables without an updated_at column skip it.
const noStamp = new Set();
async function serverStamp(key, id) {
  if (noStamp.has(key)) return null;
  const { data, error } = await supabase.from(CONFIG[key].table).select('updated_at').eq('id', id).maybeSingle();
  if (error) {
    if (error.code === '42703' || /column .*updated_at.*does not exist/i.test(error.message || '')) { noStamp.add(key); return null; }
    throw new Error(`Could not check the record version (${error.message}). Try again before saving.`);
  }
  return data ? data.updated_at : null;
}

let state = COLLECTIONS.reduce((acc, key) => ({ ...acc, [key]: [] }), {});
let health = Object.fromEntries(COLLECTIONS.map(key=>[key,{ok:false,loading:false,error:null}]));
const derivedCollections=new Map();
const collectionRevision=new Map();
const collectionStarted=new Map();
const changed=key=>collectionRevision.set(key,(collectionRevision.get(key)||0)+1);
let healthTimer=null;
function notifyHealth(){
 if(typeof window==='undefined'||healthTimer!==null)return;
 healthTimer=setTimeout(()=>{healthTimer=null;window.dispatchEvent(new CustomEvent('erp-data-health'));},32);
}
const collectionLoader=createCollectionLoader({async load(key){
 collectionStarted.set(key,Date.now());
 for(let attempt=0;attempt<3;attempt++){
  const revision=collectionRevision.get(key)||0,data=await fetchCollection(key);
  if(revision===(collectionRevision.get(key)||0))return data;
 }
 throw new Error('Records changed while loading '+key+'. Refresh to get a consistent result.');
},commit(key,data,error){
 if(!error)state[key]=data;
 health[key]={ok:!error,loading:false,checkedAt:new Date().toISOString(),durationMs:Date.now()-(collectionStarted.get(key)||Date.now()),recordCount:error?null:data.length,error:error?error.message:null};
 notifyHealth();
}});

async function readAfterSave(key, id, fallback) {
  const cfg = CONFIG[key];
  const columns = cfg.child ? `*, ${cfg.child.table}(*)` : '*';
  const { data, error } = await supabase.from(cfg.table).select(columns).eq('id', id).maybeSingle();
  if (!error && data) return mapRowFromDb(data, cfg);
  // The write already committed. Retain its ID and avoid inviting a duplicate
  // create retry when the follow-up read fails. Require refresh before reporting.
  health[key] = { ok: false, checkedAt: new Date().toISOString(), error: 'Saved; refresh required to load the server result.' };
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('erp-data-health'));
  return fallback;
}

export const store = {
  async multiActivityReportsAvailable() {
    const {data,error}=await supabase.rpc('multi_activity_reports_version');
    if (error && isMissingFunction(error)) return false;
    if (error) throw new Error('Could not check multi-activity reporting. Refresh and try again.');
    return data === 1;
  },
  async saveActivityReport(groupId, entries, previous=[]) {
    const rows=[];
    for (const entry of entries) {
      const {updatedAt, ...rest}=entry;
      rows.push(rowToDb({...rest,id:entry.id || await unusedId('operations')}));
    }
    const {error}=await supabase.rpc('save_activity_report',{
      p_group_id:groupId,p_rows:rows,
      p_previous:previous.map(r=>({id:r.id,updated_at:r.updatedAt})),p_delete:false,
    });
    if(error) throw new Error('Could not save the report. No partial report was saved. '+error.message);
    emitRecordAction(previous.length?'updated':'created','operations');
    await store.refreshDieselBalances('operations');
  },
  async deleteActivityReport(groupId, previous) {
    const {error}=await supabase.rpc('save_activity_report',{
      p_group_id:groupId,p_rows:[],p_previous:previous.map(r=>({id:r.id,updated_at:r.updatedAt})),p_delete:true,
    });
    if(error) throw new Error('Could not delete the report. '+error.message);
    await store.refreshDieselBalances('operations');
  },
  async dieselSafeguardsAvailable() {
    const { data, error } = await supabase.rpc('diesel_safeguards_version');
    if (error) {
      if (isMissingFunction(error)) return false;
      throw new Error('Could not check diesel safeguards. Refresh before editing diesel.');
    }
    return data === 1;
  },
  async refreshDieselBalances(collection) {
    if (!['operations', 'dieselSiteDistributions'].includes(collection)) return;
    try { await store.refreshCollection('operations'); }
    catch (error) { console.error('Saved. Refresh required to load recalculated diesel balances.', error.message); }
  },
  async init({ sessionReady = false } = {}) {
    if (!sessionReady) await supabase.auth?.getSession();
    await store.refreshAll();
  },

  // Background preloading is not "loading": pages must not show a wait for it.
  isLoading() { return fullRefreshPromise !== null || collectionLoader.foreground()>0; },
  whenReady() { return fullRefreshPromise || Promise.resolve(); },

  async ensureCollections(keys=COLLECTIONS){
    const required=[...new Set(keys)];
    for(const key of required)if(!CONFIG[key])throw new Error('Unknown data requirement: '+key);
    await Promise.all(required.map(key=>{
      if(!collectionLoader.has(key)&&health[key]?.ok)return Promise.resolve();
      health[key]={...health[key],loading:true};
      return collectionLoader.request(key,0);
    }));
    store.assertComplete(required);
  },

  // Quietly fetch what a likely next page needs, behind anything a page is
  // waiting on. Starting a page that needs these upgrades the queued reads.
  prefetchCollections(keys){
    for(const key of new Set(keys)){
      if(!CONFIG[key]||collectionLoader.has(key)||health[key]?.ok)continue;
      collectionLoader.request(key,5).catch(()=>{});
    }
  },

  refreshLoaded(){
    return Promise.allSettled(COLLECTIONS.filter(key=>health[key]?.checkedAt).map(key=>store.refreshCollection(key)));
  },

  refreshAll({ skip = [] } = {}) {
    if (fullRefreshPromise) return fullRefreshPromise;
    fullRefreshPromise = store.loadAllCollections({ skip }).finally(() => {
      fullRefreshPromise = null;
      if(typeof window!=='undefined')window.dispatchEvent(new CustomEvent('erp-data-health'));
    });
    return fullRefreshPromise;
  },

  async loadAllCollections({ skip = [] } = {}) {
    const results = await Promise.all(COLLECTIONS.map(async (key) => {
      try {
        // Only the just-authenticated employee snapshot can be reused at boot.
        // Financial and operational collections always receive a fresh read.
        return { key, data: key==='employees'&&skip.includes(key)&&health[key]?.ok ? state[key] : await collectionLoader.request(key,2), error: null };
      } catch (err) {
        return { key, data: [], error: err };
      }
    }));
    // Each complete collection has already committed independently. Do not
    // overwrite a newer page refresh with a whole-store snapshot here.
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('erp-data-health'));
    const failures = results.filter((r) => r.error);
    // A handful of failures usually means a table from a recent migration
    // hasn't been run in Supabase yet (see 5 Oct 2026: shipping the Daily
    // Machine Status Report's migration file isn't the same as running it,
    // and the gap between push and running it in the SQL editor took the
    // whole app down for everyone instead of just that one new tab). Keep
    // the app usable with those collections empty rather than blocking
    // every page on one missing/pending table. If most or all collections
    // failed, that's a real connectivity/auth problem, not a migration gap
    // — surface it as before instead of silently showing an app with no
    // data in it at all.
    if (failures.length && failures.length >= COLLECTIONS.length / 2) {
      throw failures[0].error;
    }
    failures.forEach((f) => console.error(`[store] ${f.key} failed to load, continuing without it: ${f.error.message}`));
  },

  async refreshCollection(key) {
    if(!CONFIG[key])throw new Error('Unknown collection: '+key);
    // A post-save refresh must not join a read that began before the save.
    changed(key);
    health[key]={...health[key],loading:true};
    return collectionLoader.request(key,0);
  },
  getHealth() {
    const snapshot = { ...health };
    unavailableOptionalCollections.forEach((key) => { snapshot[key] = { ...(snapshot[key] || { ok: true }), optionalUnavailable: true }; });
    return snapshot;
  },
  assertComplete(keys=COLLECTIONS) {
    const failed = keys.filter((key) => !health[key]?.ok);
    if (failed.length) throw new Error(`Data is incomplete: ${failed.join(', ')}. Refresh successfully before reporting, exporting or restoring.`);
  },

  get(collection) {
    const rows = state[collection] || [];
    if(!['fundRequests','expenses','dieselSiteDistributions'].includes(collection))return rows;
    const supersessions=state.recordSupersessions,previous=derivedCollections.get(collection);
    if(previous?.rows===rows&&previous.length===rows.length&&previous.supersessions===supersessions)return previous.result;
    const result=collection==='dieselSiteDistributions'?rows.filter(row=>!row.dieselSuperseded):uniqueFinancialRecords(rows,collection,supersessions||[]);
    derivedCollections.set(collection,{rows,length:rows.length,supersessions,result});return result;
  },
  find(collection, id) {
    return (state[collection] || []).find((r) => r.id === id) || null;
  },

  // add/update/remove patch the in-memory cache directly from the record
  // they already sent to the DB, instead of refetching the whole table —
  // a full refetch after every single save used to re-download every OTHER
  // row in the collection too (attachments and all, for the five modules
  // that embed files as base64 in the row), which is real egress for no
  // reason: this function already knows exactly what changed. A row with a
  // server-side default/trigger this doesn't know about stays correct at
  // the next periodic/visibility refresh, same as it would anyway between
  // two unrelated people's changes today.
  async add(collection, record) {
    const cfg = CONFIG[collection];
    const id = record.id || (await unusedId(collection));
    await upsertRow(collection, id, record, { create: true });
    const saved = await readAfterSave(collection, id, { ...record, id });
    changed(collection);
    state[collection] = [...(state[collection] || []).filter((r) => r.id !== id), saved];
    emitRecordAction('created', collection);
    await store.refreshDieselBalances(collection);
    return store.find(collection, id);
  },
  async addRentalCreditBatch(records) {
    if(!records.length)throw new Error('Add at least one dozer.');
    // Re-read the payment and allocations before committing a single atomic INSERT.
    await Promise.all([store.refreshCollection('fundRequests'),store.refreshCollection('dozerRentalCredits'),store.refreshCollection('dozerVendorCredits'),store.refreshCollection('rentalVendorCheckpointPayments')]);
    const request=store.find('fundRequests',records[0].fundRequestId);
    if(records.some(r=>r.fundRequestId!==request?.id))throw new Error('Select one payment for this breakdown.');
    const validated=rentalAllocationPlan({request,credits:state.dozerRentalCredits,vendorCredits:state.dozerVendorCredits,checkpointPayments:state.rentalVendorCheckpointPayments,inventory:state.inventory,lines:records,
      vendor:rentalVendorKey(records[0].vendor),paymentDate:records[0].paymentDate,paymentReference:records[0].paymentReference,createdBy:records[0].createdBy});
    const payload=[];
    for(const record of validated)payload.push(rowToDb({...record,id:await unusedId('dozerRentalCredits')}));
    const {data,error}=await supabase.from(CONFIG.dozerRentalCredits.table).insert(payload).select('*');
    if(error)throw new Error('Could not confirm the allocation ('+error.message+'). Refresh and review the payment before trying again.');
    const saved=data.map(rowFromDb);
    changed('dozerRentalCredits');state.dozerRentalCredits=[...state.dozerRentalCredits,...saved];
    emitRecordAction('created','dozerRentalCredits');
    return saved;
  },
  async addDieselDistributionBatch(records) {
    if (!records.length) throw new Error('Select at least one dozer.');
    const payload = [];
    for (const record of records) payload.push(rowToDb({ ...record, id: await unusedId('dieselSiteDistributions') }));
    // One INSERT statement: RLS, checks and triggers apply to every row atomically.
    const { data, error } = await supabase.from(CONFIG.dieselSiteDistributions.table).insert(payload).select('*');
    if (error) throw new Error(`No distributions were saved (${error.message}).`);
    const saved = data.map(rowFromDb);
    changed('dieselSiteDistributions');state.dieselSiteDistributions = [...state.dieselSiteDistributions, ...saved];
    emitRecordAction('created', 'dieselSiteDistributions');
    await store.refreshDieselBalances('dieselSiteDistributions');
    return saved;
  },
  async recordPayrollPayment(record) {
    const id = record.id || (await unusedId('payrollPayments'));
    const payload = rowToDb({ ...record, id });
    const { data, error } = await supabase.from(CONFIG.payrollPayments.table).insert(payload).select('*').single();
    if (error) throw new Error(`Could not record this payroll payment (${error.message}).`);
    const saved = rowFromDb(data);
    state.payrollPayments = [...(state.payrollPayments || []).filter((row) => row.id !== id), saved];
    emitRecordAction('created', 'payrollPayments');
    return saved;
  },
  async update(collection, id, patch) {
    const existing = store.find(collection, id) || {};
    if (isStale(existing.updatedAt, await serverStamp(collection, id))) {
      throw new Error('This record was changed by someone else after you opened it. Reload the page (or wait a few seconds for it to refresh) and make your change again.');
    }
    const merged = { ...existing, ...patch, id };
    await upsertRow(collection, id, merged, { expectedUpdatedAt: existing.updatedAt || null });
    const saved = await readAfterSave(collection, id, merged);
    changed(collection);
    state[collection] = (state[collection] || []).map((r) => (r.id === id ? saved : r));
    emitRecordAction('updated', collection);
    await store.refreshDieselBalances(collection);
    return store.find(collection, id);
  },
  async remove(collection, id) {
    const cfg = CONFIG[collection];
    const { error } = await supabase.from(cfg.table).delete().eq('id', id);
    if (error) throw new Error(`Could not delete this record (${error.message}).`);
    changed(collection);
    state[collection] = (state[collection] || []).filter((r) => r.id !== id);
    emitRecordAction('deleted', collection);
    await store.refreshDieselBalances(collection);
  },

  all() {
    return state;
  },
  exportSnapshot() {
    store.assertComplete();
    localStorage.setItem(LAST_BACKUP_KEY, new Date().toISOString());
    return JSON.stringify({ ...state, _backup: { version: 1, exportedAt: new Date().toISOString(),
      scope: 'Application data only; excludes Auth, database schema and external Storage files',
      counts: Object.fromEntries(COLLECTIONS.map((key) => [key, state[key].length])),
    } }, null, 2);
  },
  async importSnapshot(json) {
    let parsed;
    try {
      parsed = JSON.parse(json);
    } catch (e) {
      throw new Error('That file is not valid JSON.');
    }
    validateSnapshot(parsed, COLLECTIONS);
    // Replacement spans foreign keys and many tables. Never attempt it through
    // independent REST calls: a failed restore must not partly replace a company.
    throw new Error('Backup validated. Browser replacement is disabled; restore into a separate database and reconcile it before switching production.');
  },
  getLastBackupAt() {
    return localStorage.getItem(LAST_BACKUP_KEY);
  },
};

export { COLLECTIONS };


