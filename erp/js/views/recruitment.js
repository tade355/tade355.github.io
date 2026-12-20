import { supabase } from '../supabaseClient.js';
import { getCurrentUser } from '../session.js';
import { el } from '../utils.js';
import { renderTable } from '../ui.js';
import { downloadCSV } from '../csv.js';
import { APPLICATION_STAGES, RECRUITMENT_BUCKET, canManageRecruitment, eligibilityChecks, safeCsvValue } from '../recruitmentRules.js';
const COLUMNS = 'id,vacancy_id,reference,full_name,email,phone,location,qualification,years_experience,details,referees,documents,status,submitted_at,updated_at,version,interview_at,review_score,cv_path,cover_letter_path,photo_path';
const dateTime = value => value ? new Date(value).toLocaleString('en-GB') : '—';
const select = (label, options) => el('select', { 'aria-label': label }, options.map(([value, text]) => el('option', { value }, text)));
const btn = (text, onClick, primary = false) => el('button', { class: `btn ${primary ? 'btn-primary' : 'btn-secondary'}`, type: 'button', onClick }, text);
function setupMessage(error) {
  if (/PGRST20|42P01|schema cache|does not exist/i.test(error?.code + ' ' + error?.message)) return 'Recruitment database setup is pending. Run 20261209_recruitment.sql in Supabase before accepting applications.';
  return error?.message || 'Could not load recruitment. Please try again.';
}
export function renderRecruitment(container) {
  container.replaceChildren();
  if (!canManageRecruitment(getCurrentUser())) { container.appendChild(el('p', {}, 'Recruitment is restricted to HR and authorised management.')); return; }
  if (!document.querySelector('link[data-recruitment]')) document.head.appendChild(el('link', { rel: 'stylesheet', href: 'css/recruitment.css', 'data-recruitment': 'true' }));
  const panel = el('section', { class: 'recruitment-panel' }); container.appendChild(panel);
  panel.appendChild(el('h2', {}, 'Recruitment'));
  panel.appendChild(el('p', {}, 'Review applications, check qualifications and documents, shortlist candidates and record interview decisions. Requirement checks use applicant-provided answers and need verification.'));
  const link = new URL('apply.html?job=maintenance-manager', location.origin + location.pathname).href;
  const notice = el('p', { role: 'status', class: 'recruitment-message' });
  const toggle = btn('Close applications', async () => {
    const job = jobs.find(j => j.id === vacancy.value); if (!job) return;
    if (!window.confirm(`${job.is_open ? 'Close' : 'Reopen'} applications for ${job.title}? Existing applications will be retained.`)) return;
    toggle.disabled = true;
    const result = await supabase.rpc('recruitment_set_vacancy_open', { p_id: job.id, p_open: !job.is_open });
    toggle.disabled = false;
    if (result.error) { notice.textContent = result.error.message; return; }
    job.is_open = !job.is_open; updateToggle(); notice.textContent = job.is_open ? 'Applications reopened.' : 'Applications closed. Existing records are retained.';
  });
  panel.appendChild(el('div', { class: 'recruitment-actions' }, [el('a', { class: 'btn btn-secondary', href: link, target: '_blank', rel: 'noopener' }, 'Open applicant form'), btn('Copy application link', async () => { try { await navigator.clipboard.writeText(link); notice.textContent = 'Application link copied.'; } catch { notice.textContent = link; } }), toggle]));
  const vacancy = select('Vacancy', []), stage = select('Application stage', [['', 'All stages'], ...APPLICATION_STAGES.map(s => [s, s])]);
  const search = el('input', { type: 'search', placeholder: 'Name, email or reference', 'aria-label': 'Search applications' });
  const eligible = select('Requirement checks', [['', 'All requirement checks'], ['yes', 'Meets stated core requirements']]);
  const filters = el('form', { class: 'filter-bar', onSubmit: e => { e.preventDefault(); page = 0; load(); } }, [vacancy, stage, eligible, search, el('button', { type: 'submit', class: 'btn btn-primary' }, 'Search / Refresh')]);
  panel.append(filters, notice);
  const count = el('p', { role: 'status' }), table = el('div'), nav = el('div', { class: 'recruitment-actions' });panel.append(count, table, nav);
  let jobs = [], rows = [], page = 0, total = 0, generation = 0;
  function updateToggle() { const j = jobs.find(j => j.id === vacancy.value); toggle.textContent = j?.is_open ? 'Close applications' : 'Reopen applications'; toggle.disabled = !j; }
  const exportRows = () => downloadCSV('Recruitment_current_page.csv', [
    ['reference', 'Reference'], ['full_name', 'Name'], ['email', 'Email'], ['phone', 'Phone'], ['location', 'Location'], ['qualification', 'Qualification'], ['years_experience', 'Years experience'], ['status', 'Stage'], ['submitted_at', 'Submitted'], ['interview_at', 'Interview'], ['review_score', 'Review score'],
  ].map(([key, label]) => ({ key, label, render: r => safeCsvValue(r[key]) })), rows);
  async function load() {
    const token = ++generation;
    table.replaceChildren(el('p', {}, 'Loading applications…'));nav.replaceChildren();count.textContent = '';
    let query = supabase.from('recruitment_applications').select(COLUMNS, { count: 'exact' }).not('submitted_at', 'is', null).order('submitted_at', { ascending: false });
    if (vacancy.value) query = query.eq('vacancy_id', vacancy.value);
    if (stage.value) query = query.eq('status', stage.value);
    const text = search.value.trim().replace(/[^a-zA-Z0-9 @._+\-]/g, '').slice(0, 100);
    if (text) query = query.or(`full_name.ilike.%${text}%,email.ilike.%${text}%,reference.ilike.%${text}%`);
    if (eligible.value === 'yes') query = query.gte('years_experience', jobs.find(j => j.id === vacancy.value)?.minimum_years ?? 5).in('qualification', ['Degree', 'HND']).contains('details', { qualification_relevant: true, heavy_equipment: true, diesel: true, hydraulics: true, mechanical: true, field_ready: true });
    const result = await query.range(page * 50, page * 50 + 49);
    if (token !== generation || !panel.isConnected) return;
    if (result.error) { table.replaceChildren(); notice.textContent = setupMessage(result.error); return; }
    rows = result.data || []; total = result.count ?? rows.length;
    count.textContent = `${total} matching application(s). ${rows.length ? `${page * 50 + 1}–${page * 50 + rows.length}` : '0'} shown.`;
    renderTable(table, { columns: [
      { key: 'reference', label: 'Reference', wrap: true }, { key: 'full_name', label: 'Applicant', wrap: true },
      { key: 'submitted_at', label: 'Submitted', render: a => dateTime(a.submitted_at) },
      { key: 'years_experience', label: 'Experience (years)' }, { key: 'qualification', label: 'Qualification' },
      { key: 'requirements', label: 'Core requirements', render: a => eligibilityChecks(a).every(x => x.met) ? 'Met — verify documents' : 'Needs review' },
      { key: 'status', label: 'Stage' }, { key: 'interview_at', label: 'Interview', render: a => dateTime(a.interview_at) },
      { key: 'actions', label: '', render: a => btn('Review', () => openApplication(a.id)) },
    ], rows, emptyText: 'No applications match these filters.', exportable: false });
    // This screen provides a formula-safe CSV export instead of the generic table export.
    table.querySelector('.table-toolbar')?.remove();
    const previous = btn('Previous', () => { page--; load(); });previous.disabled = page === 0;
    const next = btn('Next', () => { page++; load(); });next.disabled = (page + 1) * 50 >= total;
    nav.replaceChildren(previous, next, btn('Export this page (CSV)', exportRows));
  }
  async function openApplication(id) {
    notice.textContent = 'Loading candidate…';
    const [record, history] = await Promise.all([supabase.from('recruitment_applications').select(COLUMNS).eq('id', id).single(), supabase.from('recruitment_reviews').select('id,reviewer_id,from_status,to_status,note,interview_at,review_score,created_at').eq('application_id', id).order('created_at', { ascending: false })]);
    if (!panel.isConnected) return;
    if (record.error || history.error) { notice.textContent = setupMessage(record.error || history.error); return; }
    notice.textContent = '';
    const a = record.data, dialog = el('dialog', { class: 'recruitment-dialog', 'aria-label': `Review ${a.full_name}` });
    const close = () => { dialog.close(); dialog.remove(); };
    dialog.addEventListener('close', () => dialog.remove());
    dialog.appendChild(el('h2', {}, a.full_name));
    dialog.appendChild(el('p', {}, `${a.reference} | ${a.status}`));
    const fields = [['Email', a.email], ['Phone', a.phone], ['Location', a.location], ['Qualification', a.qualification], ['Discipline', a.details?.discipline], ['Relevant experience', `${a.years_experience} years`], ['Availability', `${a.details?.notice_days} days`], ['Experience summary', a.details?.experience_summary], ['Interview', dateTime(a.interview_at)], ['Review score', a.review_score == null ? 'Not scored' : `${a.review_score}/100`]];
    const dl = el('dl');fields.forEach(([k, v]) => dl.append(el('dt', {}, k), el('dd', {}, String(v ?? '—'))));dialog.appendChild(dl);
    dialog.appendChild(el('h3', {}, 'Requirement checks (self-reported)'));
    dialog.appendChild(el('ul', {}, eligibilityChecks(a).map(c => el('li', {}, `${c.met ? 'Reported met' : 'Needs review'}: ${c.label}`))));
    const docs = el('div', { class: 'recruitment-actions' }), docMessage = el('p', { role: 'status' });
    for (const kind of ['cv', 'cover_letter', 'photo']) docs.appendChild(btn(`Download ${kind.replace('_', ' ')}`, async event => {
      const button = event.currentTarget;button.disabled = true;
      try {
        const result = await supabase.storage.from(RECRUITMENT_BUCKET).createSignedUrl(a[`${kind}_path`], 60, { download: a.documents?.[kind]?.name || kind });
        if (result.error) throw result.error;
        docMessage.replaceChildren(el('a', { href: result.data.signedUrl, target: '_blank', rel: 'noopener noreferrer' }, `Open ${a.documents?.[kind]?.name || kind} (link expires in 60 seconds)`));
      } catch (error) { docMessage.textContent = error.message; } finally { button.disabled = false; }
    }));
    dialog.append(el('h3', {}, 'Private documents'), docs, docMessage, el('h3', {}, 'Referees'));
    (a.referees || []).forEach((r, i) => dialog.appendChild(el('p', {}, `${i + 1}. ${r.full_name} | ${r.organisation} | ${r.relationship} | ${r.phone} | ${r.email}`)));
    const decision = select('New application stage', APPLICATION_STAGES.map(s => [s, s]));decision.value = a.status;
    const interview = el('input', { type: 'datetime-local', 'aria-label': 'Interview date and time' });
    if (a.interview_at) { const d = new Date(a.interview_at);interview.value = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); }
    const score = el('input', { type: 'number', min: 0, max: 100, step: 1, 'aria-label': 'Review score (optional)' });score.value = a.review_score ?? '';
    const note = el('textarea', { required: true, minlength: 3, maxlength: 4000, 'aria-label': 'Review note or reason' });
    const feedback = el('p', { role: 'status', class: 'recruitment-message' });
    const save = el('button', { type: 'submit', class: 'btn btn-primary' }, 'Save review');
    const reviewForm = el('form', { onSubmit: async event => {
      event.preventDefault(); if (save.disabled) return;
      if (decision.value === 'Interview' && !interview.value) { feedback.textContent = 'Set an interview date and time.'; return; }
      save.disabled = true;
      const result = await supabase.rpc('recruitment_review_application', { p_id: a.id, p_version: a.version, p_status: decision.value, p_note: note.value, p_interview_at: interview.value ? new Date(interview.value).toISOString() : null, p_score: score.value === '' ? null : Number(score.value) });
      if (result.error) { feedback.textContent = result.error.message;save.disabled = false;return; }
      close(); notice.textContent = 'Review saved. Decision history retained.';load();
    } }, [el('h3', {}, 'Record a review'), el('div', { class: 'recruitment-review-grid' }, [el('label', {}, ['Stage', decision]), el('label', {}, ['Interview date/time (your local time)', interview]), el('label', {}, ['Score / 100 (optional)', score]), el('label', { class: 'review-wide' }, ['Review note / reason', note])]), feedback, el('div', { class: 'recruitment-actions' }, [save, btn('Print candidate report', () => printCandidate(a, fields, history.data || [])), btn('Close', close)])]);
    dialog.appendChild(reviewForm);
    dialog.appendChild(el('h3', {}, 'Review history'));
    for (const h of history.data || []) dialog.appendChild(el('p', { class: 'recruitment-history' }, `${dateTime(h.created_at)} | ${h.reviewer_id} | ${h.from_status} → ${h.to_status}\n${h.note}${h.review_score == null ? '' : `\nScore: ${h.review_score}/100`}`));
    if (!history.data?.length) dialog.appendChild(el('p', {}, 'No review decisions recorded yet.'));
    panel.appendChild(dialog);dialog.showModal();
  }
  for (const control of [vacancy, stage, eligible]) control.addEventListener('change', () => { page = 0;updateToggle();load(); });
  (async () => {
    const result = await supabase.from('recruitment_vacancies').select('id,slug,title,is_open,minimum_years').order('created_at', { ascending: false });
    if (!panel.isConnected) return;
    if (result.error) { notice.textContent = setupMessage(result.error);panel.appendChild(el('a', { href: 'supabase/20261209_recruitment.sql', download: 'Enable_Recruitment.sql' }, 'Download recruitment setup SQL'));return; }
    jobs = result.data || [];
    vacancy.replaceChildren(...jobs.map(j => el('option', { value: j.id }, j.title)));updateToggle();load();
  })().catch(error => { notice.textContent = setupMessage(error); });
}
function printCandidate(a, fields, history) {
  const popup = window.open('', '_blank');if (!popup) { window.alert('Allow pop-ups to print the candidate report.');return; }
  popup.opener = null;
  const doc = popup.document;doc.title = `${a.reference} — Recruitment`;
  const style = doc.createElement('style');style.textContent = ':root{color-scheme:light}html,body{background:#fff}body{font:14px/1.5 Arial,sans-serif;color:#172c21;max-width:850px;margin:32px auto;padding:0 20px}h1{font-size:24px}h2{border-bottom:2px solid #19613e;font-size:18px}dt{font-weight:bold}dd{margin:0 0 12px;white-space:pre-wrap;overflow-wrap:anywhere}p{white-space:pre-wrap;overflow-wrap:anywhere}@media print{@page{margin:16mm}button{display:none}body{margin:0}}';doc.head.appendChild(style);
  const add = (tag, text) => { const node = doc.createElement(tag);node.textContent = text;doc.body.appendChild(node);return node; };
  add('p', 'EMAGRIMS COMPANY LIMITED');add('h1', 'Candidate application and review');add('h2', a.full_name);add('p', `${a.reference} | ${a.status} | Submitted ${dateTime(a.submitted_at)}`);
  for (const [k, v] of fields) { add('h3', k);add('p', String(v ?? '—')); }
  add('h2', 'Self-reported requirement checks');eligibilityChecks(a).forEach(c => add('p', `${c.met ? 'Reported met' : 'Needs review'}: ${c.label}`));
  add('h2', 'Referees');(a.referees || []).forEach(r => add('p', `${r.full_name}\n${r.organisation}\n${r.relationship}\n${r.phone}\n${r.email}`));
  add('h2', 'Documents');Object.entries(a.documents || {}).forEach(([k, d]) => add('p', `${k.replace('_', ' ')}: ${d.name}`));
  add('h2', 'Review history');history.forEach(h => add('p', `${dateTime(h.created_at)} | ${h.reviewer_id} | ${h.from_status} → ${h.to_status}\n${h.note}`));
  const button = add('button', 'Print / Save PDF');button.addEventListener('click', () => popup.print());popup.focus();
}
