import {loadDataView} from '../pageModules.js';
import { getCurrentUser } from '../session.js';
import { hasFinanceAccess } from '../roleAccess.js';
import { el } from '../utils.js';
import { sectionHeader } from '../ui.js';
import { renderDieselManagement } from './dieselManagement.js';

export function renderResourceManagement(container) {
  container.innerHTML = '';
  if (!hasFinanceAccess(getCurrentUser())) {
    renderDieselManagement(container);
    return;
  }

  let tab = 'diesel', tabVersion = 0;

  const tabBar = el('div', { class: 'tab-bar' });
  const dieselTabBtn = el('button', { class: 'tab-btn', type: 'button', onClick: () => setTab('diesel') }, 'Diesel');
  const partsTabBtn = el('button', { class: 'tab-btn', type: 'button', onClick: () => setTab('parts') }, 'Parts & Supplies');
  const rentTabBtn = el('button', { class: 'tab-btn', type: 'button', onClick: () => setTab('rent') }, 'Rent Payments');
  const consumablesTabBtn = el('button', { class: 'tab-btn', type: 'button', onClick: () => setTab('consumables') }, 'Consumables');
  const projectItemsTabBtn = el('button', { class: 'tab-btn', type: 'button', onClick: () => setTab('projectItems') }, 'Project Assets');
  tabBar.appendChild(dieselTabBtn);
  tabBar.appendChild(partsTabBtn);
  tabBar.appendChild(rentTabBtn);
  tabBar.appendChild(consumablesTabBtn);
  tabBar.appendChild(projectItemsTabBtn);

  container.appendChild(sectionHeader('Resource Management', 'Diesel accountability from station to dozer, dozer parts, rent payments, lubricants & consumables, and project items (bikes/vehicles)'));
  container.appendChild(tabBar);

  const body = el('div');
  container.appendChild(body);

  function setTab(next) {
    tab = next;
    const version = ++tabVersion;
    dieselTabBtn.classList.toggle('active', tab === 'diesel');
    partsTabBtn.classList.toggle('active', tab === 'parts');
    rentTabBtn.classList.toggle('active', tab === 'rent');
    consumablesTabBtn.classList.toggle('active', tab === 'consumables');
    projectItemsTabBtn.classList.toggle('active', tab === 'projectItems');
    body.innerHTML = '';
    if (tab === 'diesel') renderDieselManagement(body);
    else {
      const loaders = {
        parts: () => loadDataView('views/dozerParts.js',() => import('./dozerParts.js').then(m => m.renderDozerParts)),
        rent: () => loadDataView('views/dozerRentPayments.js',() => import('./dozerRentPayments.js').then(m => m.renderDozerRentPayments)),
        projectItems: () => loadDataView('views/projectItems.js',() => import('./projectItems.js').then(m => m.renderProjectItems)),
        consumables: () => loadDataView('views/consumables.js',() => import('./consumables.js').then(m => m.renderConsumables)),
      };
      body.append(el('p', {role:'status'}, 'Loading…'));
      loaders[tab]().then(render => { if(version === tabVersion && body.isConnected) render(body); })
        .catch(() => { if(version === tabVersion && body.isConnected) body.replaceChildren(el('p', {}, 'Could not load this tab.'), el('button', {type:'button',class:'btn btn-ghost',onClick:()=>setTab(next)}, 'Retry')); });
    }
  }

  setTab('diesel');
}
