import { el, ico } from './utils.js';

// Move existing controls with their listeners intact; do not fetch extra data.
export function initSidebarFooter({ user, tier, routes, onChangePassword, onLogout }) {
  const badge = document.getElementById('userBadge');
  const footer = badge?.closest('.sidebar-footer');
  if (!footer || !user) return null;
  const theme = document.getElementById('themeSwitch');
  const refresh = document.getElementById('refreshDataBtn');
  const website = footer.querySelector('.back-link');
  const disclosures = [];
  const closeMenus = () => disclosures.forEach(item => { item.open = false; });
  const disclosure = (id, summary, contents) => {
    const panel = el('div', { class: 'sidebar-popover', id: id + 'Panel' }, contents);
    const details = el('details', { id, class: 'sidebar-disclosure' }, [summary, panel]);
    summary.setAttribute('aria-controls', panel.id);
    summary.addEventListener('click', () => {
      if (!details.open) disclosures.forEach(other => { if (other !== details) other.open = false; });
    });
    details.addEventListener('toggle', () => {
      if (details.open) disclosures.forEach(other => { if (other !== details) other.open = false; });
    });
    disclosures.push(details);
    return details;
  };
  const action = (label, callback) => el('button', {
    type: 'button', class: 'sidebar-menu-item', onClick: () => { closeMenus(); callback(); },
  }, label);
  const names = (user.name || 'User').trim().split(/\s+/).filter(Boolean);
  const profile = disclosure('sidebarAccount', el('summary', {
    class: 'sidebar-profile', 'aria-label': 'Account menu',
  }, [
    el('span', { class: 'sidebar-avatar', 'aria-hidden': 'true' },
      [names[0]?.[0], names.length > 1 ? names.at(-1)[0] : ''].join('').toUpperCase()),
    el('span', { class: 'sidebar-profile-text' }, [
      el('strong', { title: user.name || 'User' }, user.name || 'User'),
      el('small', {}, tier || 'Staff'),
    ]), ico('chevronRight'),
  ]), [
    el('strong', { class: 'sidebar-panel-title' }, 'Your account'),
    action('Change Password', onChangePassword), action('Log Out', onLogout),
  ]);
  const controls = el('div', { class: 'sidebar-footer-controls' });
  if (routes.length) controls.append(disclosure('sidebarAdminTools',
    el('summary', { class: 'sidebar-footer-button' }, [ico('folder'), 'Admin tools']), [
      el('strong', { class: 'sidebar-panel-title' }, 'Admin tools'),
      ...routes.map(route => el('a', {
        href: '#/' + route.path, class: 'sidebar-menu-item',
        onClick: () => { closeMenus(); document.getElementById('sidebar')?.classList.remove('open'); },
      }, route.label)),
    ]));
  const settingsIcon = el('span', { class: 'ico', 'aria-hidden': 'true', html:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="3" fill="var(--sidebar-bg)"/><circle cx="15" cy="17" r="3" fill="var(--sidebar-bg)"/></svg>' });
  const settings = [el('strong', { class: 'sidebar-panel-title' }, 'Appearance'), theme,
    el('strong', { class: 'sidebar-panel-title sidebar-panel-section' }, 'Activity and location'),
    el('div', { id: 'sidebarUsageNotice' }),
    el('strong', { class: 'sidebar-panel-title sidebar-panel-section' }, 'Help and about')];
  if (website) { website.className = 'sidebar-menu-item'; website.textContent = 'Company website (LinkedIn)'; settings.push(website); }
  controls.append(disclosure('sidebarSettings',
    el('summary', { class: 'sidebar-footer-button' }, [settingsIcon, 'Settings']), settings));
  refresh.classList.remove('btn-block');refresh.classList.add('sidebar-refresh-button');
  refresh.setAttribute('aria-label', 'Refresh Data');refresh.replaceChildren(ico('refresh'), 'Refresh');
  const syncStatus = el('small', { id: 'sidebarSyncStatus', role: 'status', 'aria-live': 'polite' }, 'Updates on demand');
  badge.replaceChildren(profile);
  footer.replaceChildren(badge, controls, el('div', { class: 'sidebar-refresh-row' }, [syncStatus, refresh]));
  document.addEventListener('pointerdown', event => { if (!footer.contains(event.target)) closeMenus(); });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    const open = disclosures.find(item => item.open);if (!open) return;
    closeMenus();open.querySelector('summary').focus();event.preventDefault();
  });
  window.addEventListener('hashchange', closeMenus);
  return { closeMenus, setSyncStatus(state, at = new Date()) {
    const time = at.toLocaleTimeString('en-GB', { timeZone: 'Africa/Lagos', hour: '2-digit', minute: '2-digit' });
    syncStatus.textContent = state === 'refreshing' ? 'Updating data…' : state === 'error' ? 'Update failed. Retry.'
      : state === 'partial' ? 'Some data unavailable' : 'Updated ' + time;
    syncStatus.title = state === 'success' ? 'Loaded records updated at ' + time + ' WAT. Other pages load their records when opened.' : syncStatus.textContent;
  } };
}
