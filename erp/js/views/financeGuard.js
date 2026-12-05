import { getCurrentUser } from '../session.js';
import { hasFinanceAccess } from '../roleAccess.js';
import { el } from '../utils.js';

export function requireFinanceAccess(container) {
  if (hasFinanceAccess(getCurrentUser())) return true;
  container.replaceChildren(el('p', {role:'alert',class:'backup-warning'}, 'This section is restricted to authorised finance and administration accounts.'));
  return false;
}
