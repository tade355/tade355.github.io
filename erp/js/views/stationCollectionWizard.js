import { store } from '../store.js';
import { todayISOString } from '../dateUtils.js';
import { formatCurrency, el } from '../utils.js';
import { openCustomModal, closeModal } from '../ui.js';
import { FUEL_STATIONS } from '../constants.js';
import { selectableProjects, selectableMachines } from '../selectionOptions.js';
import { fleetItems } from '../fleetData.js';
import { dieselRateAsOf } from '../rateHistory.js';
import { getCurrentUserId, filterByProject } from '../session.js';
import { checkAllocation, buildRecords, round2, OTHER_USES, prefillFromReports } from '../stationAllocation.js';
import { siteFuelComparisons } from '../fuelLedger.js';
import { allDieselReceipts } from '../dieselSupplyStore.js';
import { siteOnGroundAsOf } from '../dieselReconciliation.js';

// Physical supply chain in one form: 1) collect at the station, 2) deliver to each
// project site, 3) issue from that site's stock to dozers or other uses. Saving writes
// the collection rows and the issue rows together, so every litre is accounted for.
function dayBefore(iso) { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); }
function siteStockBefore(project, date) {
  if (!project || !date) return 0;
  return Math.max(0, round2(siteOnGroundAsOf({ project, date: dayBefore(date), receipts: allDieselReceipts(),
    distributions: store.get('dieselSiteDistributions'), operations: store.get('operations'), counts: store.get('dieselStockCounts') }).onGround));
}
export function openStationCollection(onSaved = () => {}) {
  const projects = filterByProject(selectableProjects(store.get('projects')), 'name').map((p) => p.name);
  const dozers = selectableMachines(fleetItems()).map((m) => m.name);
  const header = { reason: '', date: todayISOString(), deliveryDate: '', station: FUEL_STATIONS[0], total: '', unitPrice: '', paymentBasis: 'Cash and carry', reference: '', notes: '' };
  const sites = [{ project: '', litres: '', openingStock: 0, reportRows: [], uses: [] }];
  const dayOf = () => header.deliveryDate || header.date;
  const refreshStock = () => {
    const rows = siteFuelComparisons(store.get('dieselSiteDistributions'), store.get('operations'));
    sites.forEach((x) => {
      x.openingStock = siteStockBefore(x.project, dayOf());
      x.reportRows = rows.filter((r) => r.project === x.project && r.date === dayOf());
    });
  };
  let priceTouched = false;

  openCustomModal({
    title: 'Collect, deliver and issue diesel', wide: true,
    build(container) {
      const num = (value, onInput, label, step = 'any') => {
        const input = el('input', { type: 'number', min: '0', step, 'aria-label': label });
        input.value = value; input.addEventListener('input', () => onInput(input.value)); return input;
      };
      const select = (options, value, onChange, label, blank) => {
        const s = el('select', { 'aria-label': label }, [el('option', { value: '' }, blank), ...options.map((o) => el('option', { value: o }, o))]);
        s.value = value; s.addEventListener('change', () => onChange(s.value)); return s;
      };
      const field = (label, control) => el('label', { class: 'field' }, [el('span', { class: 'field-label' }, label), control]);

      const dateIn = el('input', { type: 'date' }); dateIn.value = header.date;
      const deliveryIn = el('input', { type: 'date' });
      const stationSel = el('select', {}, [...FUEL_STATIONS, 'Black market'].map((s) => el('option', { value: s }, s)));
      const totalIn = num('', (v) => { header.total = v; update(); }, 'Litres collected');
      const priceIn = num('', (v) => { header.unitPrice = v; priceTouched = true; update(); }, 'Price per litre');
      const basisSel = el('select', {}, ['Cash and carry', 'Credit'].map((s) => el('option', { value: s }, s)));
      const refIn = el('input', { type: 'text', placeholder: 'Waybill or invoice (optional)' });
      const notesIn = el('textarea', { rows: '2', placeholder: 'Notes (optional)' });
      const setPrice = () => { if (!priceTouched) { const r = dieselRateAsOf(header.date, ''); priceIn.value = r ? String(r) : ''; header.unitPrice = priceIn.value; } };
      dateIn.addEventListener('change', () => { header.date = dateIn.value; setPrice(); renderSites(); });
      deliveryIn.addEventListener('change', () => { header.deliveryDate = deliveryIn.value; renderSites(); });
      stationSel.addEventListener('change', () => { header.station = stationSel.value; if (header.station === 'Black market') { basisSel.value = 'Cash and carry'; header.paymentBasis = 'Cash and carry'; } update(); });
      basisSel.addEventListener('change', () => { header.paymentBasis = basisSel.value; });
      refIn.addEventListener('input', () => { header.reference = refIn.value; });
      notesIn.addEventListener('input', () => { header.notes = notesIn.value; });
      setPrice();

      const sitesBox = el('div', { class: 'station-sites' });
      const summary = el('div', { class: 'station-summary', role: 'status' });
      const problems = el('ul', { class: 'station-problems' });
      const reasonIn = el('textarea', { rows: '2', placeholder: "Reason, needed only if delivery is on a later day or a figure differs from the manager's report" });
      reasonIn.addEventListener('input', () => { header.reason = reasonIn.value; update(); });
      const saveBtn = el('button', { type: 'button', class: 'btn btn-primary' }, 'Save collection and distribution');
      const status = el('p', { role: 'status' });

      function update() {
        const r = checkAllocation({ total: header.total, sites, reason: header.reason, date: header.date, deliveryDate: header.deliveryDate });
        summary.className = 'station-summary ' + (r.complete ? 'station-ok' : 'station-open');
        summary.textContent = `Collected ${Number(header.total) || 0} L · delivered to sites ${r.delivered} L · `
          + (Math.abs(r.inTransit) <= 0.005 ? 'nothing left in transit' : `${r.inTransit > 0 ? 'still in transit' : 'over by'} ${Math.abs(r.inTransit)} L`)
          + (Number(header.total) > 0 && Number(header.unitPrice) > 0 ? ` · value ${formatCurrency(Number(header.total) * Number(header.unitPrice))}` : '');
        problems.replaceChildren(...r.errors.map((e) => el('li', {}, e)));
        saveBtn.disabled = !r.complete || !header.date || !(Number(header.unitPrice) > 0);
        r.sites.forEach((x, i) => {
          const rp = sitesBox.querySelector(`[data-report="${i}"]`);
          if (rp) {
            const c = x.report;
            const rows = sites[i].reportRows || [];
            rp.textContent = !rows.length ? (sites[i].project ? 'No manager report or confirmed issue found for this site on that day.' : '')
              : `Manager reports and confirmed issues for ${dayOf()}: ` + rows.map((q) => `${q.equipment} ${q.hasConfirmation ? `${round2(q.confirmed)} L confirmed` : `${round2(q.reported)} L reported`}`).join(', ')
                + (c.matched.length ? ` · matches: ${c.matched.join(', ')}` : '');
          }
          const h = sitesBox.querySelector(`[data-held="${i}"]`);
          if (h) h.textContent = `Site holds ${x.available} L (${x.opening} on site + ${x.delivered} delivered${x.drilled ? ` + ${x.drilled} drilled back` : ''}) · issued ${x.issued} L · left in site tank ${x.remaining} L`; });
      }

      function renderSites() {
        refreshStock();
        sitesBox.replaceChildren(...sites.map((site, i) => {
          const projSel = select(projects, site.project, (v) => { site.project = v; refreshStock(); update(); }, 'Site', '— Choose site —');
          const lit = num(site.litres, (v) => { site.litres = v; update(); }, 'Litres delivered to this site');
          const lines = site.uses.map((u, j) => {
            const kindSel = el('select', { 'aria-label': 'Issued to' }, [el('option', { value: 'Dozer' }, 'Issue to dozer'), el('option', { value: 'Drill' }, 'Drilled from dozer back to site stock'), el('option', { value: 'Transfer' }, 'Transferred dozer to dozer'), ...OTHER_USES.map((o) => el('option', { value: o.value }, o.label))]);
            kindSel.value = u.kind;
            kindSel.addEventListener('change', () => { u.kind = kindSel.value; renderSites(); });
            const who = u.kind === 'Transfer'
              ? el('span', { class: 'station-pair' }, [select(dozers, u.equipment, (v) => { u.equipment = v; update(); }, 'From dozer', '— From dozer —'), select(dozers, u.recipient, (v) => { u.recipient = v; update(); }, 'To dozer', '— To dozer —')])
              : u.kind === 'Dozer' || u.kind === 'Drill'
              ? select(dozers, u.equipment, (v) => { u.equipment = v; update(); }, u.kind === 'Drill' ? 'Drilled from dozer' : 'Dozer', u.kind === 'Drill' ? '— Drilled from —' : '— Dozer —')
              : (() => { const t = el('input', { type: 'text', placeholder: 'Issued to / used for', 'aria-label': 'Issued to or used for' }); t.value = u.recipient || ''; t.addEventListener('input', () => { u.recipient = t.value; update(); }); return t; })();
            return el('div', { class: 'station-dozer-row' }, [kindSel, who, num(u.litres, (v) => { u.litres = v; update(); }, 'Litres issued'),
              el('button', { type: 'button', class: 'btn btn-ghost btn-sm', 'aria-label': 'Remove issue line', onClick: () => { site.uses.splice(j, 1); renderSites(); } }, 'Remove')]);
          });
          return el('section', { class: 'station-site' }, [
            el('div', { class: 'station-site-head' }, [field('Step 2: deliver to site', projSel), field('Litres delivered', lit),
              sites.length > 1 ? el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onClick: () => { sites.splice(i, 1); renderSites(); } }, 'Remove site') : null]),
            el('p', { class: 'station-step' }, 'Step 3: issue from this site\'s stock to dozers or other uses'),
            el('p', { class: 'station-report', 'data-report': String(i) }, ''),
            ...lines,
            el('div', { class: 'station-site-foot' }, [
              el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onClick: () => { site.uses.push({ kind: 'Dozer', equipment: '', recipient: '', litres: '' }); renderSites(); } }, '+ Add issue'),
              el('button', { type: 'button', class: 'btn btn-ghost btn-sm', 'data-load-report': String(i), onClick: () => { site.uses.push(...prefillFromReports(site)); renderSites(); } }, "Load manager's report"),
              el('span', { 'data-held': String(i) }, ''),
            ]),
          ]);
        }));
        update();
      }

      saveBtn.addEventListener('click', async () => {
        const r = checkAllocation({ total: header.total, sites, reason: header.reason, date: header.date, deliveryDate: header.deliveryDate });
        if (!r.complete) return;
        const rows = buildRecords({ ...header, sites, distributedBy: getCurrentUserId() });
        const created = [];
        saveBtn.disabled = true; status.textContent = 'Saving…';
        try {
          for (const row of rows) created.push(await store.add('fuelCreditCollections', row.collection));
          const issues = rows.flatMap((row, i) => row.distributions.map((d) => ({ ...d, sourceCollectionId: created[i].id })));
          if (issues.length) await store.addDieselDistributionBatch(issues);
          closeModal(); onSaved(); window.alert(`Saved ${created.length} delivery row(s) and ${issues.length} issue(s). All ${r.delivered} L collected are accounted for.`);
        } catch (error) {
          for (const row of created) { try { await store.remove('fuelCreditCollections', row.id); } catch { /* leave it for review */ } }
          status.textContent = `Nothing was saved: ${error.message || error}`; saveBtn.disabled = false;
        }
      });

      container.append(
        el('p', {}, 'Use this for every collection, including black-market purchases (choose Black market as the station). Diesel should be delivered and accounted for the same day. Follow the diesel as it moves: collected at the station (step 1), delivered to each project site (step 2), then issued from the site to dozers or other uses (step 3). Diesel drilled out of a dozer back into the site tank, and dozer-to-dozer transfers, are recorded here too. A site can only issue what it holds. Litres left in its tank stay as site stock.'),
        el('div', { class: 'form-grid-2' }, [field('Step 1: date collected at station', dateIn), field('Station', stationSel), field('Litres collected', totalIn), field('Price per litre (₦)', priceIn),
          field('Payment basis', basisSel), field('Reference', refIn), field('Delivered to site on (leave blank if same day)', deliveryIn)]),
        field('Notes', notesIn),
        el('h4', {}, 'Steps 2 and 3: deliveries and issues'), sitesBox, reasonIn,
        el('button', { type: 'button', class: 'btn btn-ghost', onClick: () => { sites.push({ project: '', litres: '', openingStock: 0, reportRows: [], uses: [] }); renderSites(); } }, '+ Add site'),
        summary, problems, status, el('div', { class: 'modal-actions' }, [saveBtn]),
      );
      renderSites();
    },
  });
}
