import { machineProjectAsOf } from './selectionOptions.js';
import { dieselEquipmentName } from './dieselReportChain.js';

export const HANDOVER_FIELDS = [
  ['progress', 'Repair progress'], ['workDone', 'Work done today'],
  ['blocker', 'Stopped / blocker'], ['nextAction', 'Next action / tomorrow'],
  ['responsible', 'Responsible person'], ['expectedReturn', 'Expected return'],
  ['deadline', 'Action deadline'],
];
const MARKER = '\n--- Maintenance handover ---\n';
const REVIEW_LABEL = 'Daily operations reviewed';
export function readHandover(notes = '') {
  const [fault, detail = ''] = String(notes || '').split(MARKER);
  const lines = detail.split('\n');
  return { fault, operationsReview: lines.find(line=>line.startsWith(REVIEW_LABEL+': '))?.slice(REVIEW_LABEL.length+2)||'', ...Object.fromEntries(HANDOVER_FIELDS.map(([key, label]) =>
    [key, lines.find(line => line.startsWith(label + ': '))?.slice(label.length + 2) || ''])) };
}
export function writeHandover(fault, values) {
  const details = HANDOVER_FIELDS.filter(([key]) => String(values[key] || '').trim())
    .map(([key, label]) => `${label}: ${String(values[key]).replace(/\s+/g, ' ').trim()}`);
  if(values.operationsReview)details.push(`${REVIEW_LABEL}: ${values.operationsReview}`);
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
export const machineRecordDate = dateOf;
const down = status => ['Breakdown', 'Under Maintenance', 'Down'].includes(status);

export const safeOperationPhoto = attachment => /^data:image\/(png|jpe?g|webp|gif);base64,/i.test(attachment?.dataUrl||'') ? attachment.dataUrl : '';
const text = value => typeof value==='string'?value.trim():'';
export function operationsHandoverSource(operations, {date,project,equipment}) {
  const reports = (operations||[]).filter(o=>o.date===date && o.siteName===project && key(o.equipment)===key(equipment))
    .sort((a,b)=>String(a.id||'').localeCompare(String(b.id||'')))
    .map(o=>({id:String(o.id||'Unnumbered report'),date:o.date,reporterId:o.supervisorId||o.submittedBy||'',
      remarks:text(o.notes),version:stamp(o),
      attachments:(o.attachments||[]).filter(a=>safeOperationPhoto(a)||[a.caption,a.notes,a.description,a.comments].some(text))
        .map(a=>({name:text(a.name)||'Photo',caption:[...new Set([a.caption,a.notes,a.description,a.comments].map(text).filter(Boolean))].join('; '),addedAt:a.addedAt||''})),
    })).filter(o=>o.remarks||o.attachments.length);
  const signature=JSON.stringify(reports);let hash=2166136261;
  for(let i=0;i<signature.length;i++){hash^=signature.charCodeAt(i);hash=Math.imul(hash,16777619);}
  const prefill=reports.map(o=>[`Daily operations ${o.id}:`,o.remarks,...o.attachments.filter(a=>a.caption).map(a=>`${a.name}: ${a.caption}`)].filter(Boolean).join('\n')).join('\n\n');
  return {reports,prefill,token:reports.length?`${reports.map(o=>o.id).join(',')}#${(hash>>>0).toString(16)}`:''};
}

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
    const operationsSource=operationsHandoverSource(operations,{date,project:site,equipment:machine.name});
    const operationsReviewed=!!operationsSource.token && fresh && handover.operationsReview===operationsSource.token;
    const jobs = (ctx.maintenanceLogs || []).filter(j => same(j.equipment) && j.date <= date
      && (!j.project || j.project === site) && (!j.completedDate || j.completedDate > date))
      .filter(j => j.status !== 'Completed' || (j.completedDate && j.completedDate > date));
    // Mutable job/issue updates made after a historic date cannot be used as
    // that day's repair response. Dated machine reports are the primary source.
    const issues = (ctx.issues || []).filter(i => same(i.equipment) && i.project === site
      && dateOf(i.created_at) <= date && i.status !== 'Resolved');
    const visibleJobs = jobs.filter(j => dateOf(stamp(j)) <= date);
    const visibleIssues = issues.filter(i => dateOf(i.updated_at || i.created_at) <= date);
    const person = id => (ctx.employees || []).find(e => e.id === id)?.name || '';
    const reporterLabel = issue => {
      const reporter=(ctx.employees||[]).find(e=>e.id===issue.reported_by);
      return `${reporter && /operator/i.test(reporter.role||'')?'Operator report':'Reported issue'}${reporter?' — '+reporter.name:''}`;
    };
    const currentIssues=visibleIssues.filter(i=>dateOf(i.created_at)===date);
    const issueDetails = currentIssues.map(i => `${i.safety_risk?'SAFETY RISK · ':''}${i.priority==='Urgent'?'URGENT · ':''}${reporterLabel(i)}: ${i.description}`).filter(Boolean);
    // A prior job remains in history until explicitly resolved; it must never
    // fill a blank current fault field or contradict today's confirmed status.
    const fault = fresh ? handover.fault || (down(latest.status)?visibleJobs.filter(j=>j.date===date).map(j=>readHandover(j.description).fault).filter(Boolean).join('; '):'') : '';
    const earlierUnresolved=[
      ...visibleJobs.filter(j=>j.date<date).map(j=>({id:j.id,date:j.date,source:'Maintenance job',description:readHandover(j.description).fault,status:j.status})),
      ...visibleIssues.filter(i=>dateOf(i.created_at)<date).map(i=>({id:i.id,date:dateOf(i.created_at),source:reporterLabel(i),description:i.description,status:i.status})),
      ...(!fresh && handover.fault?[{date:latest.date,source:'Previous machine status',description:handover.fault,status:'Needs verification'}]:[]),
    ];
    const lastKnownStatus = latest ? down(latest.status) ? 'Under maintenance' : ['Idle','Not Active'].includes(latest.status) ? 'Idle' : 'Available' : 'Unconfirmed';
    const status = fresh ? lastKnownStatus : 'Unconfirmed';
    let downDays = null;
    if (fresh && down(latest.status)) {
      const prior = evidence.filter(r => r.project === site);
      const lastClear = prior.find(r => !down(r.status));
      const consecutive = prior.filter(r => down(r.status) && (!lastClear || r.date > lastClear.date));
      const since = consecutive.map(r => r.date).sort()[0] || latest.date;
      downDays = daysBetween(since, date) + 1;
    }
    const responsible = fresh ? handover.responsible || visibleJobs.filter(j=>j.date===date).map(j => person(j.performedBy) || j.vendorName || j.contractorName).filter(Boolean).join('; ') : '';
    rows.push({ equipment: machine.name, project: site, operator: person(work[0]?.operatorId) || 'Not recorded',
      status, lastKnownStatus, working: worked, fresh, lastReport: latest?.date || '', reporter: person(latest?.reporter), downDays,
      fault: fault || (fresh && status === 'Available' ? 'No fault reported today' : fresh ? 'No current fault details submitted' : 'Current fault not confirmed — update required'),
      progress: fresh ? handover.progress || (status === 'Under maintenance' ? 'Update required' : '—') : 'Current repair progress needs verification',
      workDone: fresh ? handover.workDone || visibleJobs.filter(j=>dateOf(stamp(j))===date).map(j=>j.workDone).filter(Boolean).join('; ') || 'Not recorded' : 'No update submitted today',
      blocker: fresh ? handover.blocker || (status === 'Under maintenance' ? 'Not recorded — follow up' : '—') : 'Not confirmed today',
      nextAction: fresh ? handover.nextAction || (status === 'Under maintenance' ? 'Confirm repair plan and responsible person' : 'Confirm next day’s deployment') : 'Verify current condition and submit today’s machine status',
      responsible: responsible || 'Not assigned', expectedReturn: fresh ? handover.expectedReturn || 'Not confirmed' : 'Not confirmed',
      deadline: fresh ? handover.deadline || 'Not set' : 'Not set', openIssues: issueDetails,
      operationsReports: operationsSource.reports, operationsReviewed,
      issueResponses: currentIssues.map(i => i.response).filter(Boolean), earlierUnresolved,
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
      down: rows.filter(r => r.status === 'Under maintenance').length, missing: rows.filter(r => !r.fresh).length,
      pendingOperationsReview: rows.filter(r=>r.operationsReports.length&&!r.operationsReviewed).length },
    actions: rows.filter(r => r.status === 'Under maintenance' || !r.fresh || r.openIssues.length || r.earlierUnresolved.length || (r.operationsReports.length&&!r.operationsReviewed))
      .map(r => ({ project: r.project, equipment: r.equipment, action: (r.earlierUnresolved.length?'Verify earlier unresolved records in Faults & repairs. ':'')+(r.operationsReports.length&&!r.operationsReviewed?'Review daily operations remarks/photos and confirm actual machine status. ':'')+r.nextAction, blocker: r.blocker, responsible: r.responsible, deadline: r.deadline })),
    warning: [ctx.issuesUnavailable ? 'Dozer Issues could not be loaded. This preview may omit reported faults; refresh before finalising.' : '',
      rows.some(r=>r.operationsReports.length&&!r.operationsReviewed)?'Daily operations remarks/photos await maintenance review. Review them in the daily update and submit confirmed statuses before finalising.':''].filter(Boolean).join(' '),
    basis: 'Current condition requires a status report for the selected date. Without it, condition is Unconfirmed and the last known status is labelled separately. Earlier unresolved jobs and cases require verification; they are not current confirmed faults and are not automatically closed. Work comes from daily operations. Later job changes cannot establish historical repair progress.',
  };
}
