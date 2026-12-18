// What the search bar can locate besides records: pages, the tabs inside them,
// and individual features (buttons / tools). Each entry says where it lives as
// a route plus the chain of tab labels to click to reach it, so the search can
// take the user straight there. Pure data + a scorer — no store / DOM imports —
// so it can be tested on its own.
//
// `tabs` labels must match the visible tab-button text in the views exactly.
// `perm: 'profitReports'` marks features only Olumide's account can use.

export const CATALOGUE = [
  {kind:'Tab',route:'dailyStatus',tabs:['Suggested problems'],label:'Suggested Dozer Problems',words:'suspected dozer problem fault likely breakdown repeat request hydraulic hose track engine undercarriage heavy repair spend confirm dismiss auto detect'},
 {kind:'Page',route:'operatorReview',label:'Operator Allowance Review',words:'crosscheck operator work hours earnings payments outstanding balances allowance statement review'},
 {kind:'Page',route:'home',label:'My Work Today',words:'home landing personal assigned tasks role next actions pending decisions payment work queue'},
 {kind:'Page',route:'projectWorkspace',label:'Daily Project Workspace',words:'today tomorrow prepare close day project checklist work reports diesel confirmation physical count maintenance handover transport'},
 {kind:'Feature',route:'projectWorkspace',label:'Tank statement breakdown',words:'statement carryover supplied drilled transfer tank loss maintenance measured variance sources'},
 {kind:'Tab',route:'resourceManagement',tabs:['Diesel','Daily Statement'],label:'Daily Diesel Statement',words:'dozer daily fuel statement supplied drilled losses physical measured closing variance sources'},
 {kind:'Tab',route:'resourceManagement',tabs:['Diesel','Diesel Statement'],label:'Diesel Statement: date range and exports',words:'dozer diesel statement date period columns PDF HTML Excel download opening supplied drilled closing'},
 {kind:'Page',route:'messages',label:'Messages',words:'chat inbox colleague staff project conversation direct unread message read receipt eyes typing online offline available busy away presence status'},
 {kind:'Tab',route:'hr',tabs:['Recruitment'],label:'Recruitment',words:'vacancy job application applicant CV cover letter photograph referees interview shortlist maintenance manager hiring'},
 {kind:'Feature',route:'operatorAllowances',label:'Request operator allowance',words:'operator allowance claim cycle brought forward bf outstanding unpaid request payment balance statement'},
 {kind:'Feature',route:'accounting',tabs:['Request Payments'],label:'Operator allowance claim corrections',words:'release rejected unpaid allowance claim correction cycle duplicate'},
 {kind:'Tab',route:'dailyStatus',tabs:['Faults & repairs'],label:'Shared Faults & Repairs',words:'operator voice my dozer report fault manager response repair history mechanic linked job resolve original report'},
 {kind:'Page',route:'dailyStatus',label:'Machine Status & Maintenance',words:'daily overview operator report faults repairs maintenance shared workflow'},
 {kind:'Feature',route:'dailyStatus',label:'Daily Machine Status & Maintenance Report',words:'mechanic group printable screenshot image png pdf html handover next day repair progress blocker responsible project all projects finalise revision'},
 {kind:'Feature',route:'fleet',tabs:['Maintenance'],label:'Dozer Repair Cost Summary',words:'repairs maintenance expenses cost expended one multiple group dozers selected period start end dates html report',perm:'profitReports'},
 {kind:'Tab',route:'fleet',tabs:['Maintenance Jobs & History'],label:'Dozer Maintenance Jobs & History',words:'repairs parts oil lubricant requests purchases installed work done service job history timeline unlinked'},
 {kind:'Tab',route:'purchasing',tabs:['Price Glossary'],label:'Price Glossary',words:'price glossary grossary old previous approved item prices unit rate amount search catalogue'},
  {kind:'Tab',route:'fundRequests',tabs:['Fuel & Earlier Costs'],label:'Fuel & Earlier Costs',words:'credit diesel PMS oil payment arrears incurred transport profitability'},
  {kind:'Feature',route:'resourceManagement',tabs:['Diesel','Planner'],label:'Submit fuel plan',words:'AGO planning station credit approval release oil PMS'},
  { kind:'Page', route:'staffActivity', label:'Staff Activity Monitor', words:'visits logins actions time modules devices browser location usage monitoring' },
  // ---- pages (route titles come from ROUTES; these add aliases) -----------
  { kind: 'Page', route: 'dashboard', label: 'Dashboard', words: 'overview home headline profit kpi' },
  { kind: 'Page', route: 'dailyDashboard', label: 'Daily Operations Dashboard', words: 'daily dashboard html flags fueling diesel start times output daily report' },
  { kind: 'Page', route: 'askErp', label: 'Ask the ERP', words: 'ask question assistant ai chat prompt query answer' },
  { kind: 'Page', route: 'actionCenter', label: 'Action Center', words: 'meeting actions tasks assigned to me follow up due date track action items' },
  { kind: 'Page', route: 'dataImport', label: 'Data Import', words: 'upload excel xlsx import load data template spreadsheet bulk' },
  { kind: 'Page', route: 'pasteEntry', label: 'Paste Entry', words: 'paste whatsapp message report diesel distribution fund request midejab station analysis preview confirm save' },
  { kind: 'Page', route: 'noticeBoard', label: 'Documents and Notices', words: 'notice board documents memo announcements' },
  { kind: 'Page', route: 'projects', label: 'Projects', words: 'project site contract rate' },
  { kind: 'Page', route: 'operations', label: 'Daily Operations', words: 'operations report hectares hours worked log dozer output' },
  { kind: 'Page', route: 'fleet', label: 'Fleet Management', words: 'fleet dozers equipment machines' },
  { kind: 'Page', route: 'resourceManagement', label: 'Resource Management', words: 'resources diesel parts consumables rent' },
  { kind: 'Page', route: 'sales', label: 'Sales & Invoicing', words: 'sales invoices customers billing income' },
  { kind: 'Page', route: 'purchasing', label: 'Purchasing & Suppliers', words: 'purchasing suppliers purchase orders procurement' },
  { kind: 'Page', route: 'accounting', label: 'Accounting & Expenses', words: 'accounts accounting expenses money books' },
  { kind: 'Page', route: 'fundRequests', label: 'Fund Requests & Approvals', words: 'fund requests approvals payment requests' },
  { kind: 'Page', route: 'hr', label: 'HR & Employees', words: 'hr staff employees people' },
  { kind: 'Page', route: 'leave', label: 'Leave & Attendance', words: 'leave attendance absence holiday' },
  { kind: 'Page', route: 'mySalary', label: 'My Pay & Allowances', words: 'salary payslip pay allowances statement outstanding payments monthly' },
  { kind: 'Page', route: 'training', label: 'Training', words: 'training courses learning' },
  { kind: 'Page', route: 'backup', label: 'Backup & Data', words: 'backup export restore data' },

  // ---- tabs ---------------------------------------------------------------
  { kind: 'Tab', route: 'projects', tabs: ['Projects'], label: 'Projects', words: 'project list' },
  { kind: 'Tab', route: 'projects', tabs: ['Map'], label: 'Map', words: 'map view map gps location site boundary' },
  { kind: 'Tab', route: 'projects', tabs: ['Photos'], label: 'Photos', words: 'photo gallery photos pictures images' },
  { kind: 'Tab', route: 'projects', tabs: ['Weekly Reports'], label: 'Weekly Reports', words: 'weekly report weekly performance milestone' },
  { kind: 'Tab', route: 'projects', tabs: ['Contract Rates'], label: 'Contract Rates', words: 'contract rate history rates per hectare revenue rate' },
  { kind: 'Tab', route: 'projects', tabs: ['Revenue Reconciliation'], label: 'Revenue Reconciliation', words: 'revenue reconcile payments received' },
  { kind: 'Tab', route: 'accounting', tabs: ['Expenses'], label: 'Expenses', words: 'expense record cost' },
  { kind: 'Tab', route: 'accounting', tabs: ['Income & Expenditure'], label: 'Income & Expenditure', words: 'income expenditure statement' },
  { kind: 'Tab', route: 'accounting', tabs: ['Profitability'], label: 'Profitability', words: 'profit margin operations profit machine recovery total profit verified' },
  { kind: 'Tab', route: 'accounting', tabs: ['Loans'], label: 'Loans', words: 'loan lender repayment interest' },
  { kind: 'Tab', route: 'fleet', tabs: ['Roster'], label: 'Roster', words: 'fleet roster roster dozers list status' },
  { kind: 'Tab', route: 'fleet', tabs: ['Maintenance'], label: 'Maintenance', words: 'maintenance log maintenance repair service breakdown' },
  { kind: 'Tab', route: 'fleet', tabs: ['Daily Status'], label: 'Daily Status', words: 'daily status report status available down under maintenance' },
  { kind: 'Tab', route: 'fleet', tabs: ['Equipment'], label: 'Equipment', words: 'inventory & equipment inventory stock equipment items' },
  { kind: 'Tab', route: 'fleet', tabs: ['Rate History'], label: 'Rate History', words: 'fleet rate history dozer rate hourly history' },
  { kind: 'Tab', route: 'fleet', tabs: ['Movements'], label: 'Dozer Movements', words: 'fleet dozer movements move moved demobilize demobilise mobilise mobilize redeploy transfer site project history' },
  { kind: 'Tab', route: 'fleet', tabs: ['Economics'], label: 'Economics', words: 'dozer economics dozer economics break-even cost per hour' },
  { kind: 'Tab', route: 'resourceManagement', tabs: ['Diesel'], label: 'Diesel', words: 'diesel management diesel fuel litres' },
  { kind: 'Tab', route: 'resourceManagement', tabs: ['Diesel', 'Station Ledger'], label: 'Station Ledger', words: 'diesel station ledger collected' },
  { kind: 'Tab', route: 'resourceManagement', tabs: ['Diesel', 'Site Distribution'], label: 'Site Distribution', words: 'diesel distribution supplied to dozers' },
  { kind: 'Tab', route: 'resourceManagement', tabs: ['Diesel', 'Variances'], label: 'Variances', words: 'dozer discrepancy report diesel discrepancy shortfall used supplied' },
  { kind: 'Tab', route: 'resourceManagement', tabs: ['Diesel', 'Tracking'], label: 'Tracking', words: 'diesel tracking diesel tracking stock count closing opening' },
  { kind: 'Tab', route: 'resourceManagement', tabs: ['Diesel', 'Vouchers'], label: 'Vouchers', words: 'fueling vouchers vouchers fueling' },
  { kind: 'Tab', route: 'resourceManagement', tabs: ['Diesel', 'Planner'], label: 'Planner', words: 'ago planner ago planner diesel plan tomorrow target opening closing diesel active dozers kegs supply' },
  { kind: 'Tab', route: 'resourceManagement', tabs: ['Parts & Supplies'], label: 'Parts & Supplies', words: 'bulldozer parts & supplies parts spares supplies' },
  { kind: 'Tab', route: 'resourceManagement', tabs: ['Rent Payments'], label: 'Rent Payments', words: 'dozer rent payments rent hire payments collins chizon rental statement vendor balance WhatsApp owner daily message Osaro financial account other charges Chinese English ogbomo weewood period print pdf html outstanding owed' },
  { kind: 'Tab', route: 'resourceManagement', tabs: ['Consumables'], label: 'Consumables', words: 'lubricants & consumables oil lubricants consumables grease' },
  { kind: 'Tab', route: 'resourceManagement', tabs: ['Project Assets'], label: 'Project Assets', words: 'project items bikes vehicles tacoma pms petrol' },
  { kind: 'Tab', route: 'purchasing', tabs: ['Purchase Orders'], label: 'Purchase Orders', words: 'orders purchase po' },
  { kind: 'Tab', route: 'purchasing', tabs: ['Suppliers'], label: 'Suppliers', words: 'supplier vendor' },
  { kind: 'Tab', route: 'purchasing', tabs: ['Fuel Credit'], label: 'Fuel Credit', words: 'fuel credit station midejab collections payments balance owed' },
  { kind: 'Tab', route: 'sales', tabs: ['Invoices'], label: 'Invoices', words: 'invoice bill' },
  { kind: 'Tab', route: 'sales', tabs: ['Customers'], label: 'Customers', words: 'customer client' },
  { kind: 'Tab', route: 'sales', tabs: ['Work Order Invoices'], label: 'Work Order Invoices', words: 'work order rex forestry invoice letter payment request upload pdf wo print' },
  { kind: 'Tab', route: 'fundRequests', tabs: ['Requests'], label: 'Requests', words: 'request fund' },
  { kind: 'Tab', route: 'fundRequests', tabs: ['Approvals'], label: 'Approvals', words: 'approve approvals pending' },
  { kind: 'Tab', route: 'hr', tabs: ['Employees'], label: 'Employees', words: 'employee staff list' },
  { kind: 'Tab', route: 'hr', tabs: ['Letters'], label: 'Letters', words: 'staff memos & letters memo letter query warning' },
  { kind: 'Tab', route: 'hr', tabs: ['Assets'], label: 'Assets', words: 'assets tracker assets issued laptop phone' },
  { kind: 'Tab', route: 'hr', tabs: ['Payroll'], label: 'Payroll', words: 'payroll salaries wages' },
  { kind: 'Tab', route: 'hr', tabs: ['Operator Allowance'], label: 'Operator Allowance', words: 'operator allowance 30000 per 8 hrs sunday' },
  { kind: 'Tab', route: 'hr', tabs: ['Training Programs'], label: 'Training Programs', words: 'training programs' },
  { kind: 'Tab', route: 'hr', tabs: ['Person History'], label: 'Person History', words: 'person history operator supervisor mechanic employee record days worked hours overtime sunday hectares allowance requests' },
  { kind: 'Tab', route: 'leave', tabs: ['Leave Requests'], label: 'Leave Requests', words: 'leave request' },
  { kind: 'Tab', route: 'leave', tabs: ['Attendance'], label: 'Attendance', words: 'attendance sign in' },

  { kind: 'Feature', route: 'noticeBoard', label: 'Create action items from meeting minutes', words: 'meeting minutes extract action items assign tasks action center uploaded minutes pdf' },
  // ---- features -----------------------------------------------------------
  { kind: 'Feature', route: 'dailyDashboard', label: 'Download the daily dashboard (HTML)', words: 'download html daily dashboard file same design' },
  { kind: 'Feature', route: 'dailyDashboard', label: 'Print the daily dashboard', words: 'print pdf daily dashboard' },
  { kind: 'Feature', route: 'dailyDashboard', label: 'Fueling request for tomorrow (250 L target)', words: 'fueling request tomorrow target 250 litres opening diesel' },
  { kind: 'Feature', route: 'dailyDashboard', label: 'Late starts and flags', words: 'flags late start no report not available' },
  { kind: 'Feature', route: 'dailyDashboard', label: 'Operations Profit, Machine Recovery and Total Profit', words: 'ops profit machine recovery total profit tables' },
  { kind: 'Feature', route: 'askErp', label: 'Ask a question about the data', words: 'question what was the profit yesterday which dozer best operator compare diesel' },
  { kind: 'Feature', route: 'dailyDashboard', label: 'Operations Profitability Report builder (download)', words: 'report builder download profitability review date range sections html', perm: 'profitReports' },
  { kind: 'Feature', route: 'accounting', tabs: ['Profitability'], label: 'Profitability report and print', words: 'print profitability report export' },
  { kind: 'Feature', route: 'purchasing', tabs: ['Fuel Credit'], label: 'Record fuel credit collection or payment', words: 'record add collection payment station credit' },
  { kind: 'Feature', route: 'resourceManagement', tabs: ['Diesel', 'Planner'], label: 'Generate and download the AGO planner (Excel)', words: 'generate download ago planner excel print diesel needed tomorrow target opening' },
  { kind: 'Feature', route: 'resourceManagement', tabs: ['Diesel', 'Planner'], label: 'Raise a fueling voucher for diesel and PMS at a station', words: 'raise fueling voucher station supply diesel pms message midejab whatsapp' },
  { kind: 'Feature', route: 'resourceManagement', tabs: ['Diesel', 'Site Distribution'], label: 'Record diesel supplied to a dozer', words: 'add diesel distribution supply dozer litres' },
  { kind: 'Feature', route: 'operations', label: 'Add a daily operation report', words: 'add new operation report log hours hectares' },
  { kind: 'Feature', route: 'fundRequests', tabs: ['Requests'], label: 'Raise a fund request', words: 'new fund request raise payment cash' },
  { kind: 'Feature', route: 'accounting', tabs: ['Expenses'], label: 'Record an expense', words: 'add expense record spend' },
  { kind: 'Feature', route: 'dataImport', label: 'Upload an Excel file to update the ERP', words: 'upload excel import daily reports payments diesel supply end of day load data from spreadsheet' },
  { kind: 'Feature', route: 'dataImport', label: 'Download the Excel upload template', words: 'template xlsx format download blank spreadsheet' },
  { kind: 'Feature', route: 'pasteEntry', label: 'Paste a WhatsApp message to add ERP rows', words: 'paste whatsapp end of day report diesel distributed list fund request grands total analysis midejab preview confirm duplicate' },
  { kind: 'Feature', route: 'sales', tabs: ['Work Order Invoices'], label: 'Generate and print the Rex Forestry invoice from work orders', words: 'rex forestry invoice work order upload pdf print letter diesel machine service charge vat site security' },
  { kind: 'Feature', route: 'hr', tabs: ['Person History'], label: 'See what one operator, supervisor or mechanic worked and was paid', words: 'person history staff record days worked hours per machine overtime sunday bonus hectares allowance fund requests naming maintenance mechanic jobs' },
  { kind: 'Feature', route: 'mySalary', label: 'View my payslip', words: 'payslip salary my pay' },
];

const norm = (s) => String(s || '').toLowerCase();

// Rank: whole-label match > label starts with > a label word starts with >
// label contains > keyword contains. Every query word must hit somewhere.
function score(entry, q) {
  const label = norm(entry.label);
  const hay = `${label} ${norm(entry.words)} ${norm(entry.kind)}`;
  const parts = q.split(/\s+/).filter(Boolean);
  if (!parts.every((p) => hay.includes(p))) return 0;
  let s = 1;
  if (label === q) s += 100;
  else if (label.startsWith(q)) s += 60;
  else if (label.split(/[^a-z0-9]+/).some((w) => w.startsWith(q))) s += 40;
  else if (label.includes(q)) s += 25;
  parts.forEach((p) => { if (label.includes(p)) s += 5; });
  if (entry.kind === 'Page') s += 3;
  return s;
}

// `routes` is the ROUTES array (path, label, tiers) — only entries whose route
// the user may open are returned. `canUse(perm)` gates permissioned features.
export function searchCatalogue(query, { routes, canAccess, canAccessRoute, canUse = () => false, limit = 12 }) {
  const q = norm(query).trim();
  if (!q) return [];
  const routeBy = Object.fromEntries(routes.map((r) => [r.path, r]));
  return CATALOGUE
    .filter((e) => routeBy[e.route] && (canAccessRoute ? canAccessRoute(routeBy[e.route]) : canAccess(routeBy[e.route].tiers)) && (!routeBy[e.route].guard || routeBy[e.route].guard()))
    .filter((e) => !e.perm || canUse(e.perm))
    .map((e) => ({ e, s: score(e, q) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .slice(0, limit)
    .map(({ e }) => ({ ...e, routeLabel: routeBy[e.route].label }));
}

// Pages shown before the user types anything.
export function quickLinks({ routes, canAccess, canAccessRoute, canUse = () => false }) {
  const routeBy = Object.fromEntries(routes.map((r) => [r.path, r]));
  return ['askErp', 'dailyDashboard', 'dashboard', 'dataImport', 'operations', 'fleet', 'fundRequests']
    .map((p) => CATALOGUE.find((e) => e.kind === 'Page' && e.route === p))
    .filter((e) => e && routeBy[e.route] && (canAccessRoute ? canAccessRoute(routeBy[e.route]) : canAccess(routeBy[e.route].tiers)) && (!routeBy[e.route].guard || routeBy[e.route].guard()) && (!e.perm || canUse(e.perm)))
    .map((e) => ({ ...e, routeLabel: routeBy[e.route].label }));
}

