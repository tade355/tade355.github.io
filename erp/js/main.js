import { ROUTES, initRouter } from './router.js';
import { initModalRoot, initToastRoot, openModal } from './ui.js';
import { store } from './store.js';
import { supabase } from './supabaseClient.js';
import { el, ico } from './utils.js';
import { getCurrentUser, getCurrentTier, canAccessRoute } from './session.js';
import { showLoginForm } from './userGate.js';
import { restoreSession, logout, changePassword } from './auth.js';
import { initThemeSwitch } from './theme.js';
import { setNavigationUser } from './navigationState.js';

import {dataForRoute,dataForModule} from './dataRequirements.js';

const sidebarNav = document.getElementById('sidebarNav');
const viewContainer = document.getElementById('view');
const sidebar = document.getElementById('sidebar');
const menuToggle = document.getElementById('menuToggle');
const refreshBtn = document.getElementById('refreshDataBtn');
const userBadge = document.getElementById('userBadge');
const globalSearchBtn = document.getElementById('globalSearchBtn');
const loadingScreen = document.getElementById('loadingScreen');
const loadingMessage = document.getElementById('loadingMessage');

initModalRoot();
initToastRoot();
initThemeSwitch();
// Decorative code loads after the first paint and never blocks sign-in.
setTimeout(()=>{void import('./festiveTheme.js').then(m=>m.initFestiveTheme()).catch(()=>{});},0);

// Every date field in the app is a plain <input type="date">, built fresh
// each time a form/modal opens â€” rather than wiring a picker per field,
// one delegated listener at the document level covers every date input
// that will ever exist, including ones inside modals that don't exist yet.
// showPicker() makes the calendar pop immediately on click/focus instead of
// depending on the browser's own (inconsistent â€” Firefox needs the small
// icon specifically) affordance for opening it.
function initDateInputAutoPicker() {
  const openPicker = (evt) => {
    const target = evt.target;
    if (!(target instanceof HTMLInputElement)) return;
    if (target.type !== 'date' || target.disabled || target.readOnly) return;
    if (typeof target.showPicker !== 'function') return;
    try { target.showPicker(); } catch { /* not a user gesture, or unsupported here â€” native fallback still works */ }
  };
  document.addEventListener('focus', openPicker, true);
  document.addEventListener('click', openPicker, true);
}
initDateInputAutoPicker();

function openChangePasswordForm() {
  openModal({
    title: 'Change Password',
    fields: [
      { name: 'newPassword', label: 'New Password', type: 'password', required: true },
    ],
    initial: {},
    submitLabel: 'Change Password',
    onSubmit: async (data) => {
      await changePassword(data.newPassword);
      window.alert('Password changed.');
    },
  });
}

function renderUserBadge() {
  userBadge.innerHTML = '';
  const user = getCurrentUser();
  if (!user) return;

  // Routes flagged hideFromNav skip the main sidebar list (low daily-use,
  // admin-only tools) and surface here instead, next to account actions.
  const footerLinks = ROUTES
    .filter((route) => route.hideFromNav && !route.legacyAlias && canAccessRoute(route) && (!route.guard || route.guard()))
    .map((route) => el('a', { href: `#/${route.path}`, class: 'user-badge-switch' }, route.label));

  userBadge.appendChild(el('div', { class: 'user-badge' }, [
    el('div', {}, [
      el('span', { class: 'user-badge-name' }, user.name),
      el('span', { class: 'user-badge-tier' }, getCurrentTier()),
    ]),
    el('div', { class: 'user-badge-actions' }, [
      ...footerLinks,
      el('button', {
        type: 'button',
        class: 'user-badge-switch',
        onClick: openChangePasswordForm,
      }, 'Change Password'),
      el('button', {
        type: 'button',
        class: 'user-badge-switch',
        onClick: async () => {
          await (await import('./pushNotifications.js')).disablePushForCurrentDevice();
          await logout();
          window.location.reload();
        },
      }, 'Log Out'),
    ]),
  ]));
}


function initApp() {
  setNavigationUser(getCurrentUser()?.id);
  const healthBanner = el('div', { role: 'alert', class: 'backup-warning' });
  viewContainer.before(healthBanner);
  function showHealth() {
    const failed = Object.entries(store.getHealth()).filter(([, value]) => !value.ok&&value.error).map(([key]) => key);
    healthBanner.hidden = failed.length === 0;
    healthBanner.textContent = failed.length
      ? `Some data could not be loaded (${failed.join(', ')}). Refresh Data before using reports or backups.`
      : '';
    // Keep operational pages usable when an optional or permission-limited
    // collection fails. Reports and backups still fail closed through
    // store.assertComplete(), while the rest of the ERP remains visible.
    viewContainer.hidden = false;
  }
  window.addEventListener('erp-data-health', showHealth);
  showHealth();
  renderUserBadge();
  // Let the authenticated page paint before fetching ancillary feature code.
  setTimeout(()=>{void Promise.allSettled([
    import('./dailyWelcome.js').then(m=>m.showDailyWelcome(getCurrentUser())),
    import('./usageMonitor.js').then(m=>m.startUsageMonitor(getCurrentUser())),
    import('./notificationCenter.js').then(m=>m.initNotificationCenter(document.getElementById('notificationBell'))),
    import('./messages.js').then(m=>m.initMessages(document.getElementById('notificationBell'))),
    import('./pushNotifications.js').then(m=>m.initPushOptIn()),
    import('./fieldSync.js').then(m=>m.startFieldSync(store,({pending})=>{const bell=document.getElementById('notificationBell');if(bell)bell.title=pending?`${pending} field submission(s) waiting to sync`:'Notifications';})),
  ]);},250);
  let openingSearch = false;
  const openSearch = async () => {
    if (openingSearch) return;
    openingSearch = true; globalSearchBtn.setAttribute('aria-busy','true');
    try {const [search]=await Promise.all([import('./globalSearch.js'),store.ensureCollections(dataForModule('globalSearch.js'))]);search.openGlobalSearch();}
    catch { window.alert('Search could not load. Check your connection and try again.'); }
    finally { openingSearch = false; globalSearchBtn.removeAttribute('aria-busy'); }
  };
  globalSearchBtn.addEventListener('click', openSearch);
  document.addEventListener('keydown',event=>{
    if(event.key!=='/' || event.metaKey || event.ctrlKey || event.altKey) return;
    const active=document.activeElement;
    if(active?.matches('input,textarea,select') || active?.isContentEditable) return;
    event.preventDefault(); void openSearch();
  });

  const navLinks = {};
  const groups = [
    ['Overview', ['home','dashboard','dailyDashboard','askErp']],
    ['Field Operations', ['projectWorkspace','projects','operations','dailyStatus','dozerIssues']],
    ['Fleet & Resources', ['fleet','resourceManagement']],
    ['Commercial', ['sales','purchasing']],
    ['Finance', ['accounting','fundRequests']],
    ['People', ['hr','leave','operatorAllowances','mySalary','training','actionCenter','noticeBoard','messages']],
    ['Data Tools', ['pasteEntry','dataImport']],
  ];
  groups.forEach(([label, paths]) => {
    const visible = paths.map(path => ROUTES.find(route => route.path === path)).filter(route => route && !route.hideFromNav && canAccessRoute(route) && (!route.guard || route.guard()));
    if (!visible.length) return;
    sidebarNav.appendChild(el('div', { class: 'nav-group-label' }, label));
    visible.forEach((route) => {
    if (route.hideFromNav) return;
    if (!canAccessRoute(route) || (route.guard && !route.guard())) return;
    const link = el('a', { href: `#/${route.path}`, class: 'nav-link' }, [
      el('span', { class: 'nav-icon', 'aria-hidden': 'true', html: route.icon }),
      el('span', {}, route.label),
    ]);
    navLinks[route.path] = link;
    sidebarNav.appendChild(link);
    link.addEventListener('click', () => {
      sidebar.classList.remove('open');
    });
    });
  });

  const router = initRouter(viewContainer, (path) => {
    Object.entries(navLinks).forEach(([key, link]) => {
      link.classList.toggle('active', key === path);
    });
  });

  menuToggle.addEventListener('click', () => {
    sidebar.classList.toggle('open');
  });

  // Background refreshes must not disrupt whatever the user is doing â€”
  // router.render() closes any open modal and resets each view's local
  // state (active tab, search text), so it's only safe to call from an
  // explicit user action. Passive syncs (tab regaining focus, the
  // background timer) just refresh the underlying cache silently; the
  // update shows up next time the user navigates or clicks Refresh Data.
  let lastBackgroundRefresh = Date.now();
  async function silentRefresh(force = false) {
    if (!force && Date.now()-lastBackgroundRefresh < 60000) return;
    lastBackgroundRefresh = Date.now();
    try {
      await store.refreshLoaded();
    } catch (err) {
      console.warn('Background refresh failed.', err);
    }
  }

  refreshBtn.addEventListener('click', async () => {
    refreshBtn.disabled = true;
    refreshBtn.textContent = 'Refreshing\u2026';
    await silentRefresh(true);
    await router.render();
    refreshBtn.disabled = false;
    refreshBtn.replaceChildren(ico('refresh'), 'Refresh Data');
  });

  // ERP records still sync by refetching; web push delivers alerts. Refresh
  // whenever the tab regains focus (someone switching back to check on
  // something) and on a slow background timer for tabs left open and
  // visible â€” but never for a hidden/minimized tab, which has no one
  // watching it anyway and would otherwise burn Supabase egress
  // re-fetching all ~36 tables on a timer no one benefits from.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') silentRefresh();
  });
  setInterval(() => {
    if (document.visibilityState === 'visible') silentRefresh();
  }, 600000);
}

// The main Dashboard needs most of the database (42 tables) and was the slow
// click. Once the opening page has its data, fetch the Dashboard's tables in
// the background for the accounts that can open it. Skipped on a data-saver or
// very slow connection. Pages that are being opened always go first.
function preloadDashboard() {
  const dashboard = ROUTES.find((route) => route.path === 'dashboard');
  if (!dashboard || !canAccessRoute(dashboard) || (dashboard.guard && !dashboard.guard())) return;
  if (navigator.connection?.saveData || /(^|-)2g$/.test(navigator.connection?.effectiveType || '')) return;
  const start = () => { void dashboard.load().catch(() => {}); store.prefetchCollections(dataForRoute('dashboard')); };
  if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(start, { timeout: 4000 }); else setTimeout(start, 1500);
}

async function boot() {
  try {
    // A signed-out user only needs the login form. Loading the full ERP
    // database first makes the sign-in screen wait on dozens of tables.
    const { data: { session }, error } = await supabase.auth.getSession();
    if (error) throw error;
    if (!session) {
      loadingScreen.classList.remove('open');
      showLoginForm(() => {history.replaceState(null,'','#/home');window.location.reload();});
      return;
    }
    // Fetch the requested page's code while the database loads, so its
    // network and parsing time do not add another wait after the data arrives.
    const requestedPath = window.location.hash.replace('#/', '').split('?')[0] || 'home';
    const requestedRoute = ROUTES.find((route) => route.path === requestedPath);
    if (requestedRoute) void requestedRoute.load().catch(() => {});
    loadingMessage.textContent = 'Checking your staff account\u2026';
    await store.refreshCollection('employees');
    const employee = await restoreSession({ employeesLoaded: true });
    loadingScreen.classList.remove('open');
    if (!employee) {
      showLoginForm(() => {history.replaceState(null,'','#/home');window.location.reload();});
      return;
    }
    // Open the verified user's workspace without waiting on unrelated tables.
    // Non-home routes still await this complete, authenticated refresh.
    const initialRoute=ROUTES.find(r=>r.path===requestedPath&&canAccessRoute(r)&&(!r.guard||r.guard()));
    void store.ensureCollections(dataForRoute(initialRoute?.path||'home')).then(preloadDashboard).catch(error=>console.error('Some page records could not be loaded.',error.message));
    initApp();
  } catch (err) {
    loadingMessage.textContent = 'Could not connect. Check your connection and try again.';
    const retryBtn = el('button', { type: 'button', class: 'btn btn-primary btn-block' }, 'Retry');
    retryBtn.addEventListener('click', () => window.location.reload());
    loadingScreen.querySelector('.gate-card').appendChild(retryBtn);
  }
}

boot();

