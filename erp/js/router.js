import { canViewStaffActivity } from './session.js';
import { closeModal, disposeTableObservers } from './ui.js';
import { el } from './utils.js';
import { canAccessRoute, getCurrentTier, defaultRouteForTier } from './session.js';
import { ICONS } from './icons.js';
import { canImportData } from './access.js';
import { store } from './store.js';
import {dataForRoute} from './dataRequirements.js';
import { enhanceViewNavigation } from './navigationState.js';

// Each route's view module loads on demand (dynamic import), not upfront —
// so a problem loading one view's code (a network hiccup, something
// interfering between the browser and the server) only breaks that one
// page instead of blocking the whole app from booting, since every view
// used to be imported statically at the top of this file before any
// route could render at all, Dashboard included.
//
// Approvals lives inside Fund Requests, Fuel Credit inside Purchasing &
// Suppliers, Dozer Economics inside Fleet Management, Weekly Report and
// Profitability inside Projects, Payroll / Operator Allowance inside HR &
// Employees, and Diesel Management / Bulldozer Parts & Supplies / Dozer
// Rent Payments / Lubricants & Consumables inside Resource Management —
// all as tabs, not routes. See each view file's own tab bar for those.
export const ROUTES = [
  { path:'staffActivity', label:'Staff Activity Monitor', icon:ICONS.activity, load:()=>import('./views/staffActivity.js').then(m=>m.renderUsageMonitor), tiers:['Admin'], guard:canViewStaffActivity, hideFromNav:true },
  { path:'messages', label:'Messages', icon:ICONS.chat, load:()=>import('./views/messages.js').then(m=>m.renderMessages), tiers:['Admin','Accounts','Supervisor','Staff'] },
  // Overview
  {path:'home',label:'My Work Today',icon:ICONS.home,load:()=>import('./views/home.js').then(m=>m.renderHome),tiers:['Admin','Accounts','Supervisor','Staff']},
  {path:'operatorReview',label:'Operator Allowance Review',icon:ICONS.banknote,load:()=>import('./views/operatorReview.js').then(m=>m.renderOperatorReview),tiers:['Admin','Accounts'],hideFromNav:true},
  { path:'projectWorkspace',label:'Daily Project Workspace',icon:ICONS.clipboard,load:()=>import('./views/projectWorkspace.js').then(m=>m.renderProjectWorkspace),tiers:['Admin','Accounts','Supervisor'] },
  { path: 'dashboard', label: 'Dashboard', icon: ICONS.dashboard, load: () => import('./views/dashboardFleet2.js').then((m) => m.renderDashboard), tiers: ['Admin', 'Accounts'] },
  { path: 'dailyDashboard', label: 'Daily Operations Dashboard', icon: ICONS.barChart, load: () => import('./views/dailyDashboard.js').then((m) => m.renderDailyDashboard), tiers: ['Admin', 'Accounts', 'Supervisor', 'Staff'] },
  { path: 'askErp', label: 'Ask the ERP', icon: ICONS.chat, load: () => import('./views/askErpPage.js').then((m) => m.renderAskErp), tiers: ['Admin', 'Accounts'] },
  { path: 'actionCenter', label: 'Action Center', icon: ICONS.checkCircle, load: () => import('./views/actionCenter.js').then((m) => m.renderActionCenter), tiers: ['Admin', 'Accounts', 'Supervisor', 'Staff'] },
  // Excel upload: Olumide's account only (`guard` is checked wherever routes are listed or opened).
  { path: 'dataImport', label: 'Data Import', icon: ICONS.upload, load: () => import('./views/dataImport.js').then((m) => m.renderDataImport), tiers: ['Admin'], guard: canImportData },
  // Paste a WhatsApp message, review the rows it makes, then confirm (nothing saves before that).
  { path: 'pasteEntry', label: 'Paste Entry', icon: ICONS.clipboard, load: () => import('./views/pasteEntry.js').then((m) => m.renderPasteEntry), tiers: ['Admin'] },
  { path: 'noticeBoard', label: 'Documents and Notices', icon: ICONS.documents, load: () => import('./views/noticeBoard.js').then((m) => m.renderNoticeBoard), tiers: ['Admin', 'Accounts', 'Supervisor', 'Staff'] },
  // Field operations: the job, the work done against it, the equipment doing it
  { path: 'projects', label: 'Projects', icon: ICONS.folder, load: () => import('./views/projects.js').then((m) => m.renderProjects), tiers: ['Admin', 'Accounts'] },
  { path: 'operations', label: 'Daily Operations', icon: ICONS.activity, load: () => import('./views/operations.js').then((m) => m.renderOperations), tiers: ['Admin', 'Supervisor'] },
  { path: 'dailyStatus', label: 'Machine Status & Maintenance', icon: ICONS.wrench, load: () => import('./views/machineWorkspace.js').then((m) => m.renderMachineWorkspace), tiers: ['Admin', 'Supervisor'] },
  { path: 'dozerIssues', label: 'Dozer Issues & Maintenance', icon: ICONS.alert, load: () => import('./views/machineWorkspace.js').then((m) => m.renderMachineFaults), tiers: ['Admin', 'Supervisor', 'Staff'], hideFromNav: true, legacyAlias: true },
  { path: 'fleet', label: 'Fleet & Assets', icon: ICONS.wrench, load: () => import('./views/fleet.js').then((m) => m.renderFleet), tiers: ['Admin'] },
  { path: 'resourceManagement', label: 'Resource Management', icon: ICONS.fuelCan, load: () => import('./views/resourceManagement.js').then((m) => m.renderResourceManagement), tiers: ['Admin', 'Accounts', 'Supervisor'] },
  // Commercial: money moving with outside parties
  { path: 'sales', label: 'Sales & Invoicing', icon: ICONS.receipt, load: () => import('./views/sales.js').then((m) => m.renderSales), tiers: ['Admin', 'Accounts'] },
  { path: 'purchasing', label: 'Purchasing & Suppliers', icon: ICONS.bag, load: () => import('./views/purchasing.js').then((m) => m.renderPurchasing), tiers: ['Admin', 'Accounts'] },
  // Finance: internal money control
  { path: 'accounting', label: 'Accounting & Expenses', icon: ICONS.wallet, load: () => import('./views/accounting.js').then((m) => m.renderAccounting), tiers: ['Admin', 'Accounts'] },
  { path: 'fundRequests', label: 'Fund Requests & Approvals', icon: ICONS.nairaPaper, load: () => import('./views/fundRequests.js').then((m) => m.renderFundRequests), tiers: ['Admin', 'Accounts', 'Supervisor', 'Staff'] },
  // People
  { path: 'hr', label: 'HR & Employees', icon: ICONS.users, load: () => import('./views/hr.js').then((m) => m.renderHR), tiers: ['Admin'] },
  { path: 'leave', label: 'Leave & Attendance', icon: ICONS.clock, load: () => import('./views/leaveAttendance.js').then((m) => m.renderLeaveAttendance), tiers: ['Admin', 'Accounts', 'Supervisor', 'Staff'] },
  { path: 'operatorAllowances', label: 'Operator Allowances', icon: ICONS.banknote, load: () => import('./views/operatorAllowanceClaims.js').then(m=>m.renderOperatorAllowanceRequests), tiers: ['Admin','Accounts','Supervisor'] },
  { path: 'mySalary', label: 'My Pay & Allowances', icon: ICONS.banknote, load: () => import('./views/mySalary.js').then((m) => m.renderMySalary), tiers: ['Admin', 'Accounts', 'Supervisor', 'Staff'] },
  { path: 'training', label: 'Training', icon: ICONS.checkCircle, load: () => import('./views/training.js').then((m) => m.renderTraining), tiers: ['Admin', 'Accounts', 'Supervisor', 'Staff'] },
  // System — kept out of the main sidebar nav (low daily-use, Admin-only);
  // it's reached from the sidebar footer instead. See main.js renderUserBadge().
  { path: 'backup', label: 'Backup & Data', icon: ICONS.database, load: () => import('./views/backup.js').then((m) => m.renderBackup), tiers: ['Admin'], hideFromNav: true },
];

export function initRouter(viewContainer, onRouteChange) {
  function currentPath() {
    const hash = window.location.hash.replace('#/', '').split('?')[0];
    const route = ROUTES.find((r) => r.path === hash);
    if (route && canAccessRoute(route) && (!route.guard || route.guard())) return hash;
    return defaultRouteForTier(getCurrentTier());
  }

  // A render token guards against a slow/failed load finishing after the
  // user has already navigated elsewhere and overwriting that newer page.
  let renderToken = 0;
  let disposeNavigation = () => {};
  // Warm only an authorized destination the user is pointing to or focusing.
  // Browser import caching reuses the code; no records or permissions cache.
  let warmTimer = null;
  const warmed = new Set();
  const warmRoute = event => {
    if (warmTimer !== null) clearTimeout(warmTimer);
    if (navigator.connection?.saveData || /(^|-)2g$/.test(navigator.connection?.effectiveType || '')) return;
    const anchor=event.target.closest?.('a[href^="#/"]');
    if(!anchor)return;
    const path=anchor.getAttribute('href').slice(2).split('?')[0];
    const load = () => {
      warmTimer = null;
      const route=ROUTES.find(r=>r.path===path);
      if(!route || warmed.has(path) || !canAccessRoute(route) || (route.guard && !route.guard())) return;
      warmed.add(path);
      void route.load().catch(()=>warmed.delete(path));
    };
    if(event.type==='focusin')load();else warmTimer=setTimeout(load,100);
  };
  document.addEventListener('pointerover',warmRoute,{passive:true});
  document.addEventListener('pointerout',event=>{
    const anchor=event.target.closest?.('a[href^="#/"]');
    if(anchor && !anchor.contains(event.relatedTarget instanceof Node ? event.relatedTarget : null) && warmTimer!==null) {clearTimeout(warmTimer);warmTimer=null;}
  },{passive:true});
  document.addEventListener('focusin',warmRoute);

  async function render() {
    const token = ++renderToken;
    disposeNavigation();
    disposeTableObservers(viewContainer);
    closeModal();
    const path = currentPath();
    try {
      if(path!=='home'){
        const required=dataForRoute(path),progress=el('small');
        const panel=el('div',{class:'table-empty'},[el('p',{role:'status'},'Loading records for this page…'),progress]);
        viewContainer.replaceChildren(panel);
        // Local, already-cached module; only shown if this page has to wait for data.
        import('./dailyWelcome.js').then(m=>{if(token===renderToken&&panel.isConnected)panel.append(m.motivationNode(document));}).catch(()=>{});
        const update=()=>{const health=store.getHealth();progress.textContent=required.filter(key=>health[key]?.ok&&!health[key]?.loading).length+' of '+required.length+' data collections ready';};
        update();const timer=setInterval(()=>{if(token!==renderToken)clearInterval(timer);else update();},250);
        try{await store.ensureCollections(required);}finally{clearInterval(timer);}
        if(token!==renderToken)return;
        store.assertComplete(dataForRoute(path));
      }
    } catch (error) {
      if(token!==renderToken)return;
      viewContainer.replaceChildren(el('div', { role: 'alert', class: 'backup-warning' }, [
        el('p',{},error.message),el('button',{type:'button',class:'btn btn-primary',onClick:()=>render()},'Retry loading this page'),
      ]));
      return;
    }
    if (window.location.hash.replace('#/', '').split('?')[0] !== path) {
      window.location.hash = `#/${path}`;
      return;
    }
    const route = ROUTES.find((r) => r.path === path);
    onRouteChange(path);
    viewContainer.scrollTop = 0;
    viewContainer.innerHTML = '';
    viewContainer.appendChild(el('p', { class: 'table-empty' }, 'Loading…'));
    try {
      const renderFn = await route.load();
      if (token !== renderToken) return;
      viewContainer.innerHTML = '';
      renderFn(viewContainer);
      disposeNavigation = enhanceViewNavigation(viewContainer, path);
    } catch (err) {
      if (token !== renderToken) return;
      console.error(`Failed to load the "${route.label}" page.`, err);
      viewContainer.innerHTML = '';
      viewContainer.appendChild(el('div', { class: 'table-empty' }, [
        el('p', {}, `Couldn't load the "${route.label}" page. Reload the application to fetch current files. If it continues, contact the administrator.`),
        el('button', { type: 'button', class: 'btn btn-primary', onClick: () => render() }, 'Retry'),
        el('button', { type: 'button', class: 'btn btn-ghost', onClick: () => window.location.reload() }, 'Reload Application'),
      ]));
    }
  }

  window.addEventListener('hashchange', render);
  if (!window.location.hash) window.location.hash = `#/${defaultRouteForTier(getCurrentTier())}`;
  else render();

  return { render, currentPath };
}

