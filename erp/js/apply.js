import { supabase } from './supabaseClient.js';
import { el } from './utils.js';
import { RECRUITMENT_BUCKET, fileProblem, fileManifest, refereeProblem } from './recruitmentRules.js';
const root = document.getElementById('application');
const SESSION_KEY = 'emagrims-recruitment-upload-v1';
const input = (name, type = 'text', attrs = {}) => el('input', { name, type, required: true, maxlength: 160, ...attrs });
const field = (label, control, help = '') => el('label', { class: 'application-field' }, [el('span', {}, label), control, ...(help ? [el('span', { class: 'application-help' }, help)] : [])]);
const yesNo = name => el('select', { name, required: true }, [el('option', { value: '' }, 'Choose…'), el('option', { value: 'true' }, 'Yes'), el('option', { value: 'false' }, 'No')]);
function errorText(error) {
  const text = error?.message || 'Connection failed. Please try again.';
  if (/function.*not.*exist|PGRST202|schema cache/i.test(text)) return 'Applications are not open in the system yet. Please contact HR using the email addresses below.';
  return text;
}
async function start() {
  const { data: jobs, error } = await supabase.rpc('recruitment_open_vacancies');
  root.replaceChildren();
  if (error || !jobs?.length) { root.appendChild(el('div', { class: 'application-intro' }, [el('h1', {}, 'Applications unavailable'), el('p', {}, error ? errorText(error) : 'There are no open vacancies at the moment. Please contact HR for enquiries.')])); return; }
  const slug = new URLSearchParams(location.search).get('job') || 'maintenance-manager';
  const job = jobs.find(j => j.slug === slug);
  if (!job) { root.appendChild(el('p', {}, 'This vacancy is closed or unavailable. Please contact HR.')); return; }
  root.appendChild(el('section', { class: 'application-intro' }, [el('p', { class: 'application-help' }, 'JOB APPLICATION'), el('h1', {}, job.title), el('p', {}, job.location), el('p', {}, 'Oversee and coordinate maintenance of bulldozers and other heavy-duty earthmoving equipment.'), el('h2', {}, 'Requirements'), el('ul', {}, ['Degree/HND in Mechanical Engineering or a related discipline.', `At least ${job.minimum_years} years of relevant experience.`, 'Heavy-duty equipment maintenance, diesel engines, hydraulics and mechanical systems.', 'Leadership, coordination and reporting skills.', 'Ability to work in field/project environments in Nigeria.'].map(t => el('li', {}, t))), el('p', { class: 'application-help' }, 'Prepare your CV and cover letter (PDF or DOCX, up to 5 MB each), a photograph (JPG or PNG, up to 2 MB), and contact details for two referees. All fields are required unless marked optional.')]));
  const form = el('form', { id: 'jobApplicationForm' });
  const message = el('div', { role: 'alert', tabindex: '-1', hidden: true });
  const group = (title, children) => { const grid = el('div', { class: 'application-grid' }, children); form.appendChild(el('fieldset', { class: 'application-section' }, [el('legend', {}, title), grid])); return grid; };
  group('1. Personal details', [field('Full name', input('full_name', 'text', { autocomplete: 'name', minlength: 3 })), field('Email', input('email', 'email', { autocomplete: 'email', maxlength: 254 })), field('Phone number', input('phone', 'tel', { autocomplete: 'tel', minlength: 7, maxlength: 30 })), field('Current city and state', input('location', 'text', { minlength: 2 }))]);
  group('2. Qualifications and experience', [
    field('Qualification', el('select', { name: 'qualification', required: true }, [el('option', { value: '' }, 'Choose…'), el('option', { value: 'Degree' }, 'Degree (BSc, BEng, MSc or PhD)'), el('option', { value: 'HND' }, 'HND'), el('option', { value: 'Other' }, 'Other qualification')])),
    field('Course / discipline', input('discipline', 'text', { minlength: 2 })),
    field('Mechanical Engineering or a related discipline?', yesNo('qualification_relevant')),
    field('Years of relevant maintenance experience', input('years_experience', 'number', { min: 0, max: 80, step: 0.5 })),
    field('Heavy-duty equipment maintenance experience?', yesNo('heavy_equipment')),
    field('Knowledge of diesel engines?', yesNo('diesel')),
    field('Knowledge of hydraulic systems?', yesNo('hydraulics')),
    field('Knowledge of mechanical systems?', yesNo('mechanical')),
    field('Able to work in field/project environments in Nigeria?', yesNo('field_ready')),
    field('Notice period / availability (days)', input('notice_days', 'number', { min: 0, max: 365, step: 1 })),
    el('label', { class: 'application-field application-wide' }, [el('span', {}, 'Describe your equipment maintenance, leadership and reporting experience'), el('textarea', { name: 'experience_summary', required: true, minlength: 30, maxlength: 4000, rows: 5 })]),
  ]);
  const files = {};
  group('3. Upload documents', ['cv', 'cover_letter', 'photo'].map(kind => {
    files[kind] = input(kind, 'file', { accept: kind === 'photo' ? '.jpg,.jpeg,.png' : '.pdf,.docx' });
    return field({ cv: 'CV', cover_letter: 'Cover letter', photo: 'Photograph' }[kind], files[kind], kind === 'photo' ? 'JPG or PNG. Maximum 2 MB.' : 'PDF or DOCX. Maximum 5 MB.');
  }));
  const refs = el('fieldset', { class: 'application-section' }, [el('legend', {}, '4. Two referees')]);
  for (let i = 1; i <= 2; i++) refs.appendChild(el('section', { class: 'application-referee' }, [el('h3', {}, `Referee ${i}`), el('div', { class: 'application-grid' }, [field('Full name', input(`ref${i}_full_name`, 'text', { minlength: 3 })), field('Organisation', input(`ref${i}_organisation`)), field('Relationship to you', input(`ref${i}_relationship`)), field('Phone number', input(`ref${i}_phone`, 'tel', { minlength: 7, maxlength: 30 })), field('Email', input(`ref${i}_email`, 'email', { maxlength: 254 }))])]));
  form.appendChild(refs);
  const submit = el('button', { type: 'submit' }, 'Submit application');
  const progress = el('p', { role: 'status', 'aria-live': 'polite' });
  form.appendChild(el('section', { class: 'application-section' }, [el('p', {}, 'Your application and documents will be available only to authorised HR and management reviewers for recruitment. Referees will not be contacted automatically.'), el('label', { class: 'application-check' }, [input('consent', 'checkbox'), el('span', {}, 'I confirm these details are accurate, consent to their use for this recruitment, and have permission to provide my referees’ contact details.')]), el('div', { class: 'application-honeypot', 'aria-hidden': 'true' }, [el('label', {}, ['Leave blank', input('website', 'text', { required: null, tabindex: '-1', autocomplete: 'off' })])]), progress, submit]));
  root.append(message, form);
  let activeDraft = null;
  form.addEventListener('submit', async event => {
    event.preventDefault(); if (submit.disabled) return;
    message.hidden = true;
    submit.disabled = true; progress.textContent = 'Checking application…';
    try {
      const values = Object.fromEntries(new FormData(form));
      for (const kind of Object.keys(files)) { const problem = fileProblem(files[kind].files[0], kind); if (problem) throw Error(`${kind.replace('_', ' ')}: ${problem}`); }
      const referees = [1, 2].map(i => Object.fromEntries(['full_name', 'organisation', 'relationship', 'phone', 'email'].map(k => [k, String(values[`ref${i}_${k}`] || '').trim()])));
      const refError = refereeProblem(referees, values.email); if (refError) throw Error(refError);
      const details = Object.fromEntries(['qualification_relevant', 'heavy_equipment', 'diesel', 'hydraulics', 'mechanical', 'field_ready'].map(k => [k, values[k] === 'true']));
      Object.assign(details, { discipline: values.discipline, experience_summary: values.experience_summary, notice_days: Number(values.notice_days) });
      const documents = Object.fromEntries(Object.keys(files).map(k => [k, fileManifest(files[k].files[0])]));
      const payload = { full_name: values.full_name, email: values.email, phone: values.phone, location: values.location, qualification: values.qualification, years_experience: Number(values.years_experience), details, referees, documents, consent: values.consent === 'on', website: values.website };
      const fingerprint = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(payload))))).map(x => x.toString(16).padStart(2, '0')).join('');
      let draft = activeDraft?.fingerprint === fingerprint && new Date(activeDraft.expires_at) > new Date() ? activeDraft : null;
      try { const saved = JSON.parse(sessionStorage.getItem(SESSION_KEY)); if (saved?.fingerprint === fingerprint && new Date(saved.expires_at) > new Date()) draft = saved; } catch { /* Storage may be disabled. */ }
      if (!draft) {
        const result = await supabase.rpc('recruitment_begin_application', { p_vacancy: job.id, p_payload: payload });
        if (result.error) throw result.error; draft = { ...result.data, fingerprint };
        try { sessionStorage.setItem(SESSION_KEY, JSON.stringify(draft)); } catch { /* Submission still works. */ }
      }
      activeDraft = draft;
      draft.uploaded ||= {};
      for (const kind of Object.keys(files)) {
        if (draft.uploaded[kind]) continue;
        progress.textContent = `Uploading ${kind.replace('_', ' ')}…`;
        const result = await supabase.storage.from(RECRUITMENT_BUCKET).upload(draft.paths[kind], files[kind].files[0], { contentType: documents[kind].type, upsert: false });
        if (result.error && !/already exists|duplicate/i.test(result.error.message || '')) throw result.error;
        draft.uploaded[kind] = true;
        try { sessionStorage.setItem(SESSION_KEY, JSON.stringify(draft)); } catch { /* Keep in-memory retry state. */ }
      }
      progress.textContent = 'Confirming receipt…';
      const result = await supabase.rpc('recruitment_finish_application', { p_id: draft.id, p_token: draft.upload_token });
      if (result.error) throw result.error;
      try { sessionStorage.removeItem(SESSION_KEY); } catch { /* No persistent applicant data. */ }
      root.replaceChildren(el('section', { class: 'application-receipt', tabindex: '-1' }, [el('h1', {}, 'Application received'), el('p', {}, `Thank you. Your application for ${job.title} has been submitted.`), el('p', {}, [el('strong', {}, result.data.reference)]), el('p', {}, 'Save or screenshot this reference. Please do not submit another application for the same vacancy. HR will contact you if further information or an interview is needed.'), el('button', { type: 'button', onClick: () => window.print() }, 'Print / Save receipt')]));
      root.querySelector('section').focus();
    } catch (error) {
      message.textContent = errorText(error); message.className = 'application-error'; message.hidden = false; message.focus(); progress.textContent = 'Not submitted. Correct the issue and retry; selected files are retained.'; submit.disabled = false;
    }
  });
}
start().catch(error => { root.replaceChildren(el('div', { class: 'application-error', role: 'alert' }, errorText(error))); });
