// Moving a dozer between sites: demobilise it from one project and mobilise it
// to another. Pure planning only (no store or DOM), so the rules are testable.
// `inventory.current_project_since` dates the new deployment (reports before
// that date keep their own site); `demobilized_at` marks a machine that is off
// every project and is cleared when it is mobilised again.
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS_AHEAD = 7;

function addDaysISO(iso, days) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// Where the dozer is booked today ('' when it is demobilised or unassigned).
export function dozerCurrentProject(item) {
  return item && !item.demobilizedAt ? (item.currentProject || '') : '';
}

// Active operators whose profile points at this dozer.
export function operatorsOfDozer(item, employees) {
  return (employees || []).filter((e) => e.assignedDozer && e.assignedDozer === item.name && !e.archivedAt);
}

// toProject '' = demobilise only. leftOn = date it left the current project,
// arrivedOn = date it started at the new one. allowedProjects = names the user
// may choose (active projects).
export function planDozerMove({ item, operations = [], employees = [], toProject = '', leftOn = '', arrivedOn = '',
  moveOperators = true, allowedProjects = [], today = '' }) {
  if (!item) return { error: 'Choose a dozer.' };
  if (item.archivedAt || item.withdrawnAt || item.disengagedAt) return { error: 'This dozer has been withdrawn and cannot be moved.' };
  const from = dozerCurrentProject(item);
  const demobilised = !!item.demobilizedAt;
  const to = String(toProject || '').trim();
  if (!to && !from) return { error: demobilised ? 'This dozer is already demobilised. Choose a project to mobilise it to.' : 'This dozer is not on a project. Choose a project to mobilise it to.' };
  if (to && to === from) return { error: `${item.name} is already on ${to}.` };
  if (to && !allowedProjects.includes(to)) return { error: 'Choose an active project to mobilise to.' };

  const limit = today ? addDaysISO(today, MAX_DAYS_AHEAD) : '';
  if (from) {
    if (!ISO.test(leftOn)) return { error: `Enter the date ${item.name} left ${from}.` };
    if (limit && leftOn > limit) return { error: 'The date it left cannot be more than a week ahead.' };
    if (item.currentProjectSince && leftOn < item.currentProjectSince) {
      return { error: `${item.name} arrived at ${from} on ${item.currentProjectSince}; it cannot leave before that.` };
    }
    const lastWork = operations.filter((o) => o.equipment === item.name && o.siteName === from && o.date)
      .map((o) => o.date).sort().pop();
    if (lastWork && leftOn < lastWork) return { error: `${item.name} has a report at ${from} on ${lastWork}; it cannot leave before that day.` };
  }
  if (to) {
    if (!ISO.test(arrivedOn)) return { error: `Enter the date ${item.name} started at ${to}.` };
    if (limit && arrivedOn > limit) return { error: 'The date it started cannot be more than a week ahead.' };
    if (from && arrivedOn < leftOn) return { error: 'It cannot start at the new project before it left the old one.' };
    if (demobilised && arrivedOn < item.demobilizedAt) return { error: `${item.name} was demobilised on ${item.demobilizedAt}; it cannot start before that.` };
  }

  const crew = operatorsOfDozer(item, employees);
  const inventory = to
    ? { currentProject: to, currentProjectSince: arrivedOn, demobilizedAt: null, deploymentFrom: from || item.deploymentFrom || '', deployedTo: to,
        fleetStatus: demobilised ? 'Active' : item.fleetStatus }
    : { currentProject: null, demobilizedAt: leftOn, deploymentFrom: from, deployedTo: '', fleetStatus: 'Idle' };
  const operators = moveOperators
    ? crew.map((e) => ({ id: e.id, name: e.name, patch: to ? { assignedProject: to } : { assignedProject: '', assignedDozer: '' } }))
    : [];
  const left = from ? `left ${from} on ${leftOn}` : `was demobilised since ${item.demobilizedAt || 'earlier'}`;
  const summary = to
    ? `${item.name} ${left} and starts at ${to} on ${arrivedOn}.`
    : `${item.name} ${left} and is now demobilised (no project).`;
  return { inventory, operators, from, to, summary, operatorsLeftBehind: moveOperators ? [] : crew.map((e) => e.name) };
}
