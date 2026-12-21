// Supply-chain recording of a station collection, in three physical stages:
//   1. COLLECT  - litres leave the station.
//   2. DELIVER  - every litre is delivered to a project site (its tank / jerry cans).
//   3. ISSUE    - only from the site's stock, litres go to dozers or other uses.
// Nothing can be issued that the site does not physically hold (opening stock
// + today's delivery), so site diesel on ground can never go negative.
// Pure rules (no DOM, store or network) shared by the form and the tests.
//
//   sites = [{ project, litres, openingStock, reportRows, uses: [{ kind, equipment, recipient, litres }] }]
//   reportRows = what managers already submitted for that site and day, one row per dozer:
//   [{ equipment, reported, confirmed, hasConfirmation }] (from siteFuelComparisons)
//   kind: 'Dozer' (needs equipment), an other-use purpose (needs recipient),
//         'Drill'    = fuel drilled out of a dozer back into the site tank (adds to site stock),
//         'Transfer' = fuel moved straight from one dozer to another (equipment -> recipient; no site stock change)

const TOL = 0.005;
const n = (v) => Number(v) || 0;
export const round2 = (v) => Math.round(n(v) * 100) / 100;
const sum = (rows) => rows.reduce((t, r) => t + n(r.litres), 0);
export const isDrill = (u) => u.kind === 'Drill';
export const isTransfer = (u) => u.kind === 'Transfer';
const isIssue = (u) => !isDrill(u) && !isTransfer(u);

export const OTHER_USES = [
  { value: 'Maintenance', label: 'Repair / maintenance' },
  { value: 'Vehicle', label: 'Vehicle / transport' },
  { value: 'Debris Burning', label: 'Burning debris' },
  { value: 'Generator', label: 'Generator / site power' },
  { value: 'Other', label: 'Other site use' },
];

// Compare the dozer lines with the manager's daily reports and earlier confirmed issues.
// A dozer already confirmed for the day cannot be entered again (it would be counted
// twice). A line that differs from the manager's figure, or a reported dozer that has
// no line, needs a written reason.
export function compareWithReports(site) {
  const rows = site.reportRows || [];
  const byName = new Map(rows.map((r) => [r.equipment, r]));
  const duplicates = [], mismatches = [], unissued = [];
  const entered = new Set();
  for (const u of site.uses || []) {
    if (u.kind !== 'Dozer' || !u.equipment) continue;
    entered.add(u.equipment);
    const r = byName.get(u.equipment);
    if (!r) continue;
    if (r.hasConfirmation) { duplicates.push({ equipment: u.equipment, confirmed: round2(r.confirmed) }); continue; }
    if (r.reported > 0 && Math.abs(round2(r.reported) - round2(u.litres)) > TOL) mismatches.push({ equipment: u.equipment, reported: round2(r.reported), entered: round2(u.litres) });
  }
  for (const r of rows) if (!entered.has(r.equipment) && !r.hasConfirmation && r.reported > 0) unissued.push({ equipment: r.equipment, reported: round2(r.reported) });
  const matched = (site.uses || []).filter((u) => u.kind === 'Dozer' && byName.get(u.equipment)?.reported > 0 && !byName.get(u.equipment).hasConfirmation
    && Math.abs(round2(byName.get(u.equipment).reported) - round2(u.litres)) <= TOL).map((u) => u.equipment);
  return { duplicates, mismatches, unissued, matched, reportedTotal: round2(rows.filter((r) => !r.hasConfirmation).reduce((t, r) => t + n(r.reported), 0)) };
}

// Dozer lines to pre-fill from the manager's reports (dozers not yet confirmed).
export function prefillFromReports(site) {
  const have = new Set((site.uses || []).filter((u) => u.kind === 'Dozer').map((u) => u.equipment));
  return (site.reportRows || []).filter((r) => !r.hasConfirmation && r.reported > 0 && !have.has(r.equipment))
    .map((r) => ({ kind: 'Dozer', equipment: r.equipment, recipient: '', litres: round2(r.reported), fromReport: true }));
}

export function checkAllocation({ total, sites, reason, date, deliveryDate }) {
  const errors = [];
  // The day's diesel is closed the same day: delivered to sites and issued or left in the site tank.
  if (date && deliveryDate && deliveryDate !== date && !String(reason || '').trim()) {
    errors.push(`Delivery is dated ${deliveryDate} but the diesel was collected on ${date}. Diesel should reach the site the same day; give the reason below.`);
  }
  const totalL = n(total);
  if (!(totalL > 0)) errors.push('Enter the litres collected from the station.');
  if (!(sites || []).length) errors.push('Add at least one site to deliver to.');
  const seenSites = new Set();
  const detail = (sites || []).map((site, i) => {
    const label = site.project || `Site ${i + 1}`;
    if (!site.project) errors.push(`Site ${i + 1}: choose the project.`);
    else if (seenSites.has(site.project)) errors.push(`${site.project} is listed twice. Combine it into one delivery.`);
    seenSites.add(site.project);
    if (!(n(site.litres) > 0)) errors.push(`${label}: enter the litres delivered to this site.`);
    const seen = new Set();
    for (const u of site.uses || []) {
      if (isDrill(u)) {
        if (!u.equipment) errors.push(`${label}: choose the dozer the diesel was drilled from.`);
      } else if (isTransfer(u)) {
        if (!u.equipment || !u.recipient) errors.push(`${label}: choose both dozers for every transfer.`);
        else if (u.equipment === u.recipient) errors.push(`${label}: a transfer needs two different dozers.`);
      } else if (u.kind === 'Dozer') {
        if (!u.equipment) { errors.push(`${label}: choose the dozer on every dozer line.`); continue; }
        if (seen.has(u.equipment)) errors.push(`${label}: ${u.equipment} is listed twice.`);
        seen.add(u.equipment);
      } else if (!String(u.recipient || '').trim()) errors.push(`${label}: say who or what the ${String(u.kind || 'other use').toLowerCase()} litres were issued to.`);
      if (!(n(u.litres) > 0)) errors.push(`${label}: enter litres on every issue line.`);
    }
    const opening = round2(n(site.openingStock));
    const drilled = round2(sum((site.uses || []).filter(isDrill)));
    const available = round2(opening + n(site.litres) + drilled);
    const issued = round2(sum((site.uses || []).filter(isIssue)));
    const remaining = round2(available - issued);
    if (remaining < -TOL) errors.push(`${label}: issuing ${issued} L but the site holds only ${available} L (${opening} L already on site + ${round2(site.litres)} L delivered${drilled ? ` + ${drilled} L drilled back` : ''}). Deliver more first, or reduce the issue.`);
    const cmp = compareWithReports(site);
    for (const d of cmp.duplicates) errors.push(`${label}: ${d.equipment} already has ${d.confirmed} L confirmed for this day. Edit that entry instead of adding it again.`);
    const differs = [...cmp.mismatches.map((m) => `${m.equipment} reported ${m.reported} L, entered ${m.entered} L`), ...cmp.unissued.map((m) => `${m.equipment} reported ${m.reported} L, not entered`)];
    if (differs.length && !String(reason || '').trim()) errors.push(`${label}: differs from the manager's report (${differs.join('; ')}). Give a reason below to save anyway.`);
    return { project: site.project, delivered: round2(site.litres), opening, drilled, available, issued, remaining, report: cmp };
  });
  const delivered = round2(sum(sites || []));
  const inTransit = round2(totalL - delivered);
  if (Math.abs(inTransit) > TOL && totalL > 0) {
    errors.push(inTransit > 0 ? `${inTransit} L collected from the station has not been delivered to any site yet.` : `Deliveries add up to ${-inTransit} L more than was collected.`);
  }
  return { errors, inTransit, delivered, sites: detail, complete: errors.length === 0 };
}

// One collection row per site delivery, plus an issue row per use, each linked
// to its collection through sourceCollectionId (set by the caller once saved).
export function buildRecords({ date, deliveryDate, station, fuelType = 'Diesel', unitPrice, paymentBasis, reference, notes, distributedBy, reason, sites }) {
  const multi = sites.length > 1;
  const tag = String(reference || '').trim();
  const day = deliveryDate || date;
  return sites.map((site, i) => ({
    collection: {
      date, station, fuelType, litres: round2(site.litres), unitPrice: n(unitPrice), paymentBasis,
      project: site.project,
      reference: tag ? (multi ? `${tag}-${i + 1}` : tag) : null,
      notes: `[Collected, delivered to site and issued in one step; delivered ${day}] ${String(notes || '').trim()}`.trim(),
    },
    distributions: (site.uses || []).map((u) => ({
      date: day, project: site.project, litres: round2(u.litres), distributedBy: distributedBy || null,
      purpose: isDrill(u) ? 'Tank Drill' : isTransfer(u) ? 'Tank Transfer' : u.kind,
      equipment: isDrill(u) || isTransfer(u) || u.kind === 'Dozer' ? u.equipment : null,
      recipient: isTransfer(u) ? u.recipient : (isDrill(u) || u.kind === 'Dozer') ? null : String(u.recipient).trim(),
      notes: `[${isDrill(u) ? 'Drilled back to site stock' : isTransfer(u) ? 'Dozer-to-dozer transfer' : 'Issued from site stock'}; station collection ${station} ${date}${tag ? ` ${tag}` : ''}]${reason && String(reason).trim() ? ` Differs from manager report: ${String(reason).trim()}` : ''}`,
    })),
  }));
}
