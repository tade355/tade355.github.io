import { startUsageMonitor } from './usageMonitor.js';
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
import { openGlobalSearch, initGlobalSearchShortcut } from './globalSearch.js';
import { initMessages } from './messages.js';
import { initNotificationCenter } from './notificationCenter.js';
import { initPushOptIn, disablePushForCurrentDevice } from './pushNotifications.js';
import { startFieldSync, pendingFieldSyncCount } from './fieldSync.js';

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

// Every date field in the app is a plain <input type="date">, built fresh
// each time a form/modal opens — rather than wiring a picker per field,
// one delegated listener at the document level covers every date input
// that will ever exist, including ones inside modals that don't exist yet.
// showPicker() makes the calendar pop immediately on click/focus instead of
// depending on the browser's own (inconsistent — Firefox needs the small
// icon specifically) affordance for opening it.
function initDateInputAutoPicker() {
  const openPicker = (evt) => {
    const target = evt.target;
    if (!(target instanceof HTMLInputElement)) return;
    if (target.type !== 'date' || target.disabled || target.readOnly) return;
    if (typeof target.showPicker !== 'function') return;
    try { target.showPicker(); } catch { /* not a user gesture, or unsupported here — native fallback still works */ }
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
          await disablePushForCurrentDevice();
          await logout();
          window.location.reload();
        },
      }, 'Log Out'),
    ]),
  ]));
}


function initTrialReminder() {
  const user = getCurrentUser();
  if (!user || !['Admin', 'Accounts'].includes(getCurrentTier())) return;
  const expiry = '2026-12-05';
  const interval = 4 * 60 * 60 * 1000;
  const key = 'emagrims_trial_notice_' + user.id + '_' + expiry;
  let lastShown = 0;
  try { lastShown = Number(localStorage.getItem(key)) || 0; } catch (_) {}
  let active = null;
  const banner = el('button', { type: 'button', class: 'backup-warning' });
  banner.style.cssText = 'display:block;width:100%;text-align:left;padding:12px 16px;margin:0 0 12px;border:1px solid #d8a444;border-radius:10px;cursor:pointer;color:#664500;background:#fff6df;';
  viewContainer.before(banner);
  function text() {
    const today = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(new Date());
    return today > expiry
      ? { title: 'ERP trial period has ended', message: 'The ERP trial period ended on 5 December 2026. Please contact the developer to arrange activation and continued support.' }
      : { title: 'ERP trial ends 5 December 2026', message: 'Your ERP trial period ends on 5 December 2026. Please contact the developer to arrange activation and continued support.' };
  }
  function show(manual = false) {
    if (!document.hasFocus() || document.hidden || active) return;
    const info = text();
    banner.textContent = info.title + ' — View notice';
    if (!manual && Date.now() - lastShown < interval) return;
    // Wait until an open entry form has closed rather than interrupting typing.
    if (document.querySelector('.modal.open, dialog[open]')) return;
    const dialog = el('dialog', { 'aria-labelledby': 'trial-notice-title', 'aria-describedby': 'trial-notice-message' });
    dialog.style.cssText = 'max-width:460px;width:calc(100% - 40px);padding:24px;border:1px solid #bdd5c5;border-radius:14px;color:#163c27;background:#fff;box-shadow:0 16px 48px #0003;';
    const dismiss = el('button', { type: 'button', class: 'btn btn-primary' }, 'Continue to ERP');
    dialog.append(
      el('h2', { id: 'trial-notice-title' }, info.title),
      el('p', { id: 'trial-notice-message' }, info.message),
      dismiss,
    );
    active = dialog;
    dismiss.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => { active = null; dialog.remove(); });
    document.body.appendChild(dialog);
    dialog.showModal();
    dismiss.focus();
    lastShown = Date.now();
    try { localStorage.setItem(key, String(lastShown)); } catch (_) {}
  }
  banner.textContent = text().title + ' — View notice';
  banner.addEventListener('click', () => show(true));
  setTimeout(() => show(), 1800);
  setInterval(() => show(), 60 * 1000);
}

function initApp() {
  setNavigationUser(getCurrentUser()?.id);
  const healthBanner = el('div', { role: 'alert', class: 'backup-warning' });
  viewContainer.before(healthBanner);
  function showHealth() {
    const failed = Object.entries(store.getHealth()).filter(([, value]) => !value.ok).map(([key]) => key);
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
  initTrialReminder();
  startUsageMonitor(getCurrentUser());
  initNotificationCenter(document.getElementById('notificationBell'));
  initMessages(document.getElementById('notificationBell'));
  initPushOptIn();
  startFieldSync(store, ({ pending }) => {
    const bell = document.getElementById('notificationBell');
    if (bell) bell.title = pending ? `${pending} field submission(s) waiting to sync` : 'Notifications';
  });
  globalSearchBtn.addEventListener('click', openGlobalSearch);
  initGlobalSearchShortcut();

  const navLinks = {};
  const groups = [
    ['Overview', ['home','dashboard','dailyDashboard','askErp']],
    ['Field Operations', ['projectWorkspace','projects','operations','dailyDashboard','dailyStatus','dozerIssues']],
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

  // Background refreshes must not disrupt whatever the user is doing —
  // router.render() closes any open modal and resets each view's local
  // state (active tab, search text), so it's only safe to call from an
  // explicit user action. Passive syncs (tab regaining focus, the
  // background timer) just refresh the underlying cache silently; the
  // update shows up next time the user navigates or clicks Refresh Data.
  async function silentRefresh() {
    try {
      await store.refreshAll();
    } catch (err) {
      console.warn('Background refresh failed.', err);
    }
  }

  refreshBtn.addEventListener('click', async () => {
    refreshBtn.disabled = true;
    refreshBtn.textContent = 'Refreshing…';
    await silentRefresh();
    await router.render();
    refreshBtn.disabled = false;
    refreshBtn.replaceChildren(ico('refresh'), 'Refresh Data');
  });

  // ERP records still sync by refetching; web push delivers alerts. Refresh
  // whenever the tab regains focus (someone switching back to check on
  // something) and on a slow background timer for tabs left open and
  // visible — but never for a hidden/minimized tab, which has no one
  // watching it anyway and would otherwise burn Supabase egress
  // re-fetching all ~36 tables on a timer no one benefits from.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') silentRefresh();
  });
  setInterval(() => {
    if (document.visibilityState === 'visible') silentRefresh();
  }, 600000);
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
    const requestedPath = window.location.hash.replace('#/', '').split('?')[0];
    const requestedRoute = ROUTES.find((route) => route.path === requestedPath);
    if (requestedRoute) void requestedRoute.load().catch(() => {});
    await store.init({ sessionReady: true });
    const employee = await restoreSession({ employeesLoaded: true });
    loadingScreen.classList.remove('open');
    if (!employee) {
      showLoginForm(() => {history.replaceState(null,'','#/home');window.location.reload();});
      return;
    }
    initApp();
  } catch (err) {
    loadingMessage.textContent = 'Could not connect. Check your connection and try again.';
    const retryBtn = el('button', { type: 'button', class: 'btn btn-primary btn-block' }, 'Retry');
    retryBtn.addEventListener('click', () => window.location.reload());
    loadingScreen.querySelector('.gate-card').appendChild(retryBtn);
  }
}

boot();

