import { machineProjectAsOf } from './selectionOptions.js';
import { dieselEquipmentName } from './dieselReportChain.js';

export const HANDOVER_FIELDS = [
  ['progress', 'Repair progress'], ['workDone', 'Work done today'],
  ['blocker', 'Stopped / blocker'], ['nextAction', 'Next action / tomorrow'],
  ['responsible', 'Responsible person'], ['expectedReturn', 'Expected return'],
  ['deadline', 'Action deadline'],
];
const MARKER = '\n--- Maintenance handover ---\n';
export function readHandover(notes = '') {
  const [fault, detail = ''] = String(notes || '').split(MARKER);
  const lines = detail.split('\n');
  return { fault, ...Object.fromEntries(HANDOVER_FIELDS.map(([key, label]) =>
    [key, lines.find(line => line.startsWith(label + ': '))?.slice(label.length + 2) || ''])) };
}
export function writeHandover(fault, values) {
  const details = HANDOVER_FIELDS.filter(([key]) => String(values[key] || '').trim())
    .map(([key, label]) => `${label}: ${String(values[key]).replace(/\s+/g, ' ').trim()}`);
  return String(fault || '').trim() + (details.length ? MARKER + details.join('\n') : '');
}
const key = name => dieselEquipmentName(name || '').toLowerCase();
const stamp = row => row.updatedAt || row.createdAt || '';
const dateOf = value => {
  if (!value) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? '' : new Intl.DateTimeFormat('en-CA', {timeZone:'Africa/Lagos',year:'numeric',month:'2-digit',day:'2-digit'}).format(parsed);
};
const daysBetween = (a, b) => Math.max(0, Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000));
const down = status => ['Breakdown', 'Under Maintenance', 'Down'].includes(status);

// No financial records are read here. Only explicitly supplied, scoped
// operational context is included in the shareable mechanic-group report.
export function buildMachineHandover(ctx, { date, projects, project = '', today = date, preparedBy = '' }) {
  const allowed = new Set(project ? projects.filter(p => p === project) : projects);
  const reports = (ctx.machineStatusReports || []).filter(r => r.date <= date && allowed.has(r.project));
  const operations = (ctx.operations || []).filter(o => o.date <= date && allowed.has(o.siteName));
  const rows = [];
  for (const machine of ctx.inventory || []) {
    if (machine.category !== 'Heavy Equipment') continue;
    const same = name => key(name) === key(machine.name) || name === machine.assetCode;
    const evidence = reports.flatMap(r => (r.lines || []).filter(l => same(l.equipment))
      .map(l => ({ ...l, date: r.date, project: r.project, stamp: stamp(r), reporter: r.submittedBy })))
      .sort((a,b) => b.date.localeCompare(a.date) || b.stamp.localeCompare(a.stamp));
    const archived = machine.archivedAt || machine.demobilizedAt || machine.withdrawnAt || machine.disengagedAt;
    // Historical reports remain available; retired machines are not shown as
    // missing today. Undated retirement cannot be reconstructed historically.
    if (archived && (!dateOf(archived) || dateOf(archived) <= date)) continue;
    if (!archived && ['Archived','Retired','Withdrawn','Disengaged'].includes(machine.fleetStatus) && date >= today) continue;
    const site = machineProjectAsOf(machine, date, ctx.operations || [], ctx.machineStatusReports || [], today);
    if (!allowed.has(site)) continue;
    const latest = evidence.find(r => r.project === site);
    const handover = readHandover(latest?.notes);
    const fresh = latest?.date === date;
    const work = operations.filter(o => same(o.equipment) && o.siteName === site)
      .sort((a,b) => b.date.localeCompare(a.date) || stamp(b).localeCompare(stamp(a)));
    const worked = work.some(o => o.date === date && Number(o.hoursWorked) > 0);
    const jobs = (ctx.maintenanceLogs || []).filter(j => same(j.equipment) && j.date <= date
      && (!j.project || j.project === site) && (!j.completedDate || j.completedDate > date))
      .filter(j => j.status !== 'Completed' || (j.completedDate && j.completedDate > date));
    // Mutable job/issue updates made after a historic date cannot be used as
    // that day's repair response. Dated machine reports are the primary source.
    const issues = (ctx.issues || []).filter(i => same(i.equipment) && i.project === site
      && dateOf(i.created_at) <= date && i.status !== 'Resolved');
    const visibleJobs = jobs.filter(j => dateOf(stamp(j)) <= date);
    const visibleIssues = issues.filter(i => dateOf(i.updated_at || i.created_at) <= date);
    const issueDetails = visibleIssues.map(i => i.description).filter(Boolean);
    const fault = handover.fault || visibleJobs.map(j => j.description).filter(Boolean).join('; ') || issueDetails.join('; ');
    const status = latest ? down(latest.status) ? 'Under maintenance' : ['Idle','Not Active'].includes(latest.status) ? 'Idle' : 'Available' : 'Unconfirmed';
    let downDays = null;
    if (latest && down(latest.status)) {
      const prior = evidence.filter(r => r.project === site);
      const lastClear = prior.find(r => !down(r.status));
      const consecutive = prior.filter(r => down(r.status) && (!lastClear || r.date > lastClear.date));
      const since = consecutive.map(r => r.date).sort()[0] || latest.date;
      downDays = daysBetween(since, date) + 1;
    }
    const person = id => (ctx.employees || []).find(e => e.id === id)?.name || '';
    const responsible = handover.responsible || visibleJobs.map(j => person(j.performedBy) || j.vendorName || j.contractorName).filter(Boolean).join('; ');
    rows.push({ equipment: machine.name, project: site, operator: person(work[0]?.operatorId) || 'Not recorded',
      status, working: worked, fresh, lastReport: latest?.date || '', reporter: person(latest?.reporter), downDays,
      fault: fault || (fresh && status === 'Available' ? 'No fault reported' : 'No fault details submitted'),
      progress: handover.progress || (status === 'Under maintenance' ? 'Update required' : '—'),
      workDone: fresh ? handover.workDone || visibleJobs.filter(j=>dateOf(stamp(j))===date).map(j=>j.workDone).filter(Boolean).join('; ') || 'Not recorded' : 'No update submitted today',
      blocker: handover.blocker || (status === 'Under maintenance' ? 'Not recorded — follow up' : '—'),
      nextAction: handover.nextAction || (status === 'Under maintenance' ? 'Confirm repair plan and responsible person' : !fresh ? 'Submit today’s machine status' : 'Confirm next day’s deployment'),
      responsible: responsible || 'Not assigned', expectedReturn: handover.expectedReturn || 'Not confirmed',
      deadline: handover.deadline || 'Not set', openIssues: issueDetails,
      issueResponses: visibleIssues.map(i => i.response).filter(Boolean),
      source: latest ? `Machine status ${latest.date}${fresh ? '' : ' (carried forward)'}` : 'Fleet assignment; status not submitted',
    });
  }
  rows.sort((a,b) => a.project.localeCompare(b.project) || a.equipment.localeCompare(b.equipment));
  const groups = [...new Set(rows.map(r => r.project))].map(name => ({ project: name, rows: rows.filter(r => r.project === name) }));
  const todayReports = reports.filter(r => r.date === date);
  return { date, project: project || 'All projects', preparedBy, groups, rows,
    generalNotes: todayReports.filter(r => r.notes).map(r => ({ project: r.project, notes: r.notes })),
    summary: { total: rows.length, available: rows.filter(r => r.fresh && r.status === 'Available').length,
      working: rows.filter(r => r.working).length, idle: rows.filter(r => r.fresh && r.status === 'Idle').length,
      down: rows.filter(r => r.status === 'Under maintenance').length, missing: rows.filter(r => !r.fresh).length },
    actions: rows.filter(r => r.status === 'Under maintenance' || !r.fresh || r.openIssues.length)
      .map(r => ({ project: r.project, equipment: r.equipment, action: r.nextAction, blocker: r.blocker, responsible: r.responsible, deadline: r.deadline })),
    warning: ctx.issuesUnavailable ? 'Dozer Issues could not be loaded. This preview may omit reported faults; refresh before finalising.' : '',
    basis: 'Status comes from dated machine reports. Older status and handover details are labelled carried forward; missing updates do not mean a machine is operational. Work is shown from daily operations. Undated or later job changes cannot establish historical repair progress.',
  };
}
