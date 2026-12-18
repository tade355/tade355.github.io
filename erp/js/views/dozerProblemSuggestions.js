// Machine Status & Maintenance > Suggested problems. Reads the requests made for each dozer and
// lists problems that look likely. Nothing is a fault until a person confirms it: Confirm raises a
// normal fault case in Faults & repairs, Dismiss hides it until a newer request adds evidence.
import { store } from '../store.js';
import { supabase } from '../supabaseClient.js';
import { el } from '../utils.js';
import { todayISOString } from '../dateUtils.js';
import { showToast, sectionHeader, statusPill } from '../ui.js';
import { getCurrentUser, getCurrentUserId, filterFundRequests } from '../session.js';
import { canManageMachineCases, machineProjectRows } from '../machineScope.js';
import { buildSuggestions, issueDescriptionFor, evidenceIdsFor } from '../dozerProblemSuggest.js';
import { DOZER_PROBLEM_REPEAT_DAYS, DOZER_PROBLEM_SPEND_DAYS, DOZER_PROBLEM_SPEND_LIMIT } from '../rules.js';

async function loadIssues(projects) {
  if (!projects.length) return [];
  const rows = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await supabase.from('dozer_issues').select('id,project,equipment,status,description')
      .in('project', projects).order('created_at', { ascending: false }).range(offset, offset + 999);
    if (error) throw error;
    rows.push(...(data || []));
    if ((data || []).length < 1000) break;
  }
  return rows;
}

export function renderDozerProblemSuggestions(container) {
  const user = getCurrentUser();
  container.replaceChildren(sectionHeader('Suggested problems',
    `Read from the requests made for each dozer: the same problem asked for again within ${DOZER_PROBLEM_REPEAT_DAYS} days, wording that says a part has failed, or heavy repair spend. A suggestion is not a fault until you confirm it.`));
  if (!canManageMachineCases(user)) { container.appendChild(el('p', {}, 'Only managers and maintenance can review suggested problems.')); return; }
  const unavailable = !!store.getHealth().dozerProblemDecisions?.optionalUnavailable;
  if (unavailable) container.appendChild(el('p', { class: 'backup-warning', role: 'status' },
    'Setup pending: ask the administrator to run 20261219_dozer_problem_decisions.sql. Until then Confirm works, but Dismiss is switched off because it could not be remembered.'));
  const note = el('p', { class: 'section-subtitle' }, `Heavy repair spend means ₦${DOZER_PROBLEM_SPEND_LIMIT.toLocaleString('en-NG')} or more requested for one dozer in ${DOZER_PROBLEM_SPEND_DAYS} days. You see the requests you are allowed to read.`);
  const list = el('div', { class: 'maintenance-case-list' });
  container.append(note, list);

  async function load() {
    list.replaceChildren(el('p', { role: 'status' }, 'Checking requests…'));
    const projectRows = machineProjectRows(store.get('projects'), user);
    let issues;
    try { issues = await loadIssues(projectRows.map(p => p.name)); }
    catch { list.replaceChildren(el('p', { role: 'alert' }, 'Existing fault cases could not be loaded, so suggestions are not shown. Refresh to try again.')); return; }
    const allowed = new Set(projectRows.map(p => p.name));
    const suggestions = buildSuggestions({
      fundRequests: filterFundRequests(store.get('fundRequests')), recordSupersessions: store.get('recordSupersessions'),
      maintenanceLogs: store.get('maintenanceLogs'), inventory: store.get('inventory'), decisions: store.get('dozerProblemDecisions'), issues,
    }, todayISOString()).filter(s => allowed.has(s.project));
    list.replaceChildren(el('h3', { class: 'maintenance-case-list-title' }, `${suggestions.length} suggested ${suggestions.length === 1 ? 'problem' : 'problems'}`));
    if (!suggestions.length) { list.appendChild(el('p', {}, 'Nothing looks wrong from the requests. Suggestions appear here as requests come in.')); return; }
    for (const s of suggestions) list.appendChild(card(s));
  }

  async function decide(s, status, issueId) {
    await store.add('dozerProblemDecisions', { equipment: s.equipment, problemType: s.type, status, project: s.project, evidenceIds: evidenceIdsFor(s),
      issueId: issueId || null, decidedBy: getCurrentUserId(), decidedOn: todayISOString() });
  }

  function card(s) {
    const confirm = el('button', { type: 'button', class: 'btn btn-primary' }, 'Confirm: raise fault case');
    const dismiss = el('button', { type: 'button', class: 'btn btn-ghost' }, 'Dismiss');
    if (unavailable) { dismiss.disabled = true; dismiss.title = 'Run the setup SQL first'; }
    confirm.addEventListener('click', async () => {
      confirm.disabled = dismiss.disabled = true;
      const id = crypto.randomUUID();
      const { error } = await supabase.from('dozer_issues').insert({ id, project: s.project, equipment: s.equipment,
        priority: s.severity === 'High' ? 'Urgent' : 'Normal', severity: s.severity === 'High' ? 'High' : 'Medium', safety_risk: false,
        description: issueDescriptionFor(s), reported_by: getCurrentUserId() });
      if (error && error.code !== '23505') { showToast(error.message || 'The fault case was not saved. Try again.', 'critical'); confirm.disabled = false; dismiss.disabled = unavailable; return; }
      if (!unavailable) { try { await decide(s, 'Confirmed', id); } catch { showToast('Fault case raised, but the decision was not remembered.', 'warning'); } }
      showToast(`Fault case raised for ${s.equipment}. See Faults & repairs.`);
      await load();
    });
    dismiss.addEventListener('click', async () => {
      confirm.disabled = dismiss.disabled = true;
      try { await decide(s, 'Dismissed'); showToast('Dismissed. It returns only if a newer request adds evidence.'); await load(); }
      catch (err) { showToast(err.message || 'Not saved. Try again.', 'critical'); confirm.disabled = false; dismiss.disabled = false; }
    });
    return el('article', { class: 'card issue-card' + (s.severity === 'High' ? ' needs-attention' : '') }, [
      el('div', { class: 'issue-card-head' }, [el('strong', { class: 'issue-equipment' }, s.equipment), statusPill(s.severity === 'High' ? 'Urgent' : 'Pending'),
        el('span', {}, `${s.type} · ${s.severity}`)]),
      el('div', { class: 'issue-case-meta' }, [el('span', {}, s.project || 'No project'), el('span', {}, 'Latest evidence ' + (s.lastDate || ''))]),
      el('div', { class: 'issue-text-block' }, [el('h4', {}, 'Why it is suggested'), el('p', {}, s.reason)]),
      el('div', { class: 'issue-text-block' }, [el('h4', {}, 'Requests behind it'), el('ul', {}, s.evidence.map(line => el('li', {}, line)))]),
      el('div', { class: 'issue-card-actions', style: 'display:flex;gap:10px;flex-wrap:wrap;margin-top:12px' }, [confirm, dismiss]),
    ]);
  }
  load();
}
