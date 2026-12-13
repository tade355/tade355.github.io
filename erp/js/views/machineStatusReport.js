import { selectableProjects, selectableEmployees, selectableMachines } from '../selectionOptions.js';
// Daily "General Machine Status Report" — the site manager's day-to-day
// Active / Not Active / Breakdown call on every dozer, exactly like the
// WhatsApp pattern this was built to replace ("GENERAL MACHINE REPORT ...").
// This is the direct, site-manager-reported signal the Dashboard prefers
// for its fleet-health KPIs (see reportedStatusAsOf() in fleet.js) ahead of
// inferring status from Operations/Maintenance Logs. A Breakdown line here
// also opens a Maintenance Log entry automatically (if one isn't already
// open for that machine); marking a machine Active again closes one out —
// this is what was reported by the mechanic/site team, so it should be
// what starts and ends a repair record, not a separate manual step.
import { store } from '../store.js';
import { todayISOString } from '../dateUtils.js';
import { formatDate, el } from '../utils.js';
import { renderTable, actionButtons, statusPill, sectionHeader, confirmDelete, openCustomModal } from '../ui.js';
import { fleetItems } from '../fleetData.js';
import { getCurrentUser, getCurrentTier } from '../session.js';
import { supabase } from '../supabaseClient.js';
import { renderMachineHandoverReport } from './machineHandoverReport.js';
import { HANDOVER_FIELDS, readHandover, writeHandover, operationsHandoverSource, safeOperationPhoto, machineRecordDate } from '../machineHandover.js';

function projectOptions() {
  const user = getCurrentUser();
  const assigned = getCurrentTier() === 'Supervisor' && !user?.canManageAllProjects ? user?.assignedProject : '';
  return selectableProjects(store.get('projects')).filter((p) => !assigned || p.name === assigned).map((p) => ({ value: p.name, label: p.name }));
}

function employeeOptions() {
  return selectableEmployees(store.get('employees')).map((e) => ({ value: e.id, label: `${e.name} (${e.role})` }));
}

function employeeName(id) {
  return store.get('employees').find((e) => e.id === id)?.name || '—';
}

function selectEl(options, selectedValue) {
  return el('select', {}, options.map(({ value, label }) => {
    const opt = el('option', { value }, label);
    if (value === selectedValue) opt.setAttribute('selected', 'selected');
    return opt;
  }));
}

export function renderMachineStatusReport(container, options={}) {
  container.innerHTML = '';
  const page = el('div',{class:'machine-status-page'});
  container.appendChild(page);container=page;
  container.appendChild(sectionHeader('Daily Machine Status', 'Select each dozer’s status. Add repair details only where needed.'));
  container.appendChild(el('p',{class:'section-subtitle'},[el('a',{href:'#/dailyStatus?tab=Faults+%26+repairs'},'Open Faults & repairs'), ' to report a new fault, respond to an operator or update a repair case. Saving daily status does not close repair cases.']));
  container.appendChild(el('style',{},`
    .machine-status-page{max-width:1080px;margin:0 auto}
    .machine-status-page .field{display:flex;flex-direction:column;gap:7px;min-width:0;margin:0}
    .machine-status-page input,.machine-status-page select,.machine-status-page textarea{box-sizing:border-box;width:100%;min-width:0;min-height:42px;font:inherit}
    .machine-status-page textarea{resize:vertical;min-height:76px}
    .machine-status-form{padding:22px;margin-bottom:20px}
    .machine-status-meta{display:grid;grid-template-columns:160px minmax(0,1fr) minmax(0,1fr);gap:16px;margin:18px 0}
    .machine-status-card{padding:18px;border:1px solid var(--border);border-radius:12px;margin:14px 0;background:var(--surface-1)}
    .machine-status-card-head{display:flex;justify-content:space-between;align-items:center;gap:20px;margin-bottom:14px}
    .machine-status-card-head h4{margin:0;font-size:17px}.machine-status-card-head .field{width:240px;max-width:100%}
    .machine-status-repair{margin-top:14px;border-top:1px solid var(--border);padding-top:12px}
    .machine-status-page summary{cursor:pointer;font-weight:600;line-height:1.5}
    .machine-status-repair-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;margin-top:14px}
    .machine-status-repair-grid .ms-wide{grid-column:1/-1}
    .machine-status-dates{margin-top:14px}.machine-status-progress{color:var(--text-secondary);font-size:13px;margin:12px 0}
    .machine-status-source{padding:12px;border:1px solid var(--border);border-left:3px solid var(--brand);border-radius:8px;margin-bottom:14px}
    .machine-status-source p{white-space:pre-wrap;overflow-wrap:anywhere;margin:10px 0}.machine-status-source .ms-source-meta{font-size:12px;color:var(--text-secondary)}
    .machine-status-photos{display:flex;gap:10px;flex-wrap:wrap}.machine-status-photo{max-width:150px;padding:6px;background:none;border:1px solid var(--border);border-radius:6px;color:inherit;cursor:pointer;overflow-wrap:anywhere}.machine-status-photo img{display:block;width:100%;height:90px;object-fit:cover}
    .machine-status-review{display:flex;align-items:flex-start;gap:10px;margin:12px 0;font-size:13px;line-height:1.5}.machine-status-page .machine-status-review input{width:18px;min-height:18px;height:18px;flex:0 0 18px;margin-top:2px}
    .machine-status-history{padding:18px;margin:20px 0}.machine-status-form>.field{margin-top:18px}
    @media(max-width:700px){.machine-status-meta,.machine-status-repair-grid{grid-template-columns:1fr}.machine-status-form{padding:16px}.machine-status-card{padding:14px}.machine-status-card-head{display:block}.machine-status-card-head h4{margin-bottom:12px}.machine-status-card-head .field{width:100%}.machine-status-repair-grid .ms-wide{grid-column:auto}}
  `));

  const formContainer = el('div',{class:'card machine-status-form'});
  container.appendChild(formContainer);
  const refreshReport = renderMachineHandoverReport(container, options);

  const history = el('details',{class:'card machine-status-history'},[el('summary',{},'Previous reports')]);
  container.appendChild(history);
  const historyContainer = el('div');
  history.appendChild(historyContainer);

  let editingId = options.project&&options.date ? store.get('machineStatusReports').filter(r=>r.project===options.project&&r.date===options.date).slice().sort((a,b)=>String(b.updatedAt||b.createdAt||'').localeCompare(String(a.updatedAt||a.createdAt||'')))[0]?.id||null : null;

  function reports() {
    return store.get('machineStatusReports').filter(row=>(!options.project||row.project===options.project)&&(!options.date||row.date===options.date)).slice().sort((a, b) => (a.date < b.date ? 1 : -1));
  }

  function renderForm() {
    formContainer.innerHTML = '';
    const record = editingId ? store.get('machineStatusReports').find((r) => r.id === editingId) : null;

    const dateInput = el('input', { type: 'date' });
    dateInput.value = record?.date || options.date || todayISOString();
    const projectSelect = selectEl(projectOptions(), record?.project);
    if(!record && options.project && projectOptions().some(p=>p.value===options.project))projectSelect.value=options.project;
    if(options.project&&options.date){dateInput.disabled=true;projectSelect.disabled=true;}
    const supervisor = getCurrentTier() === 'Supervisor' || getCurrentUser()?.id==='EMP-8';
    const submittedBySelect = selectEl(supervisor ? employeeOptions().filter((e) => e.value === getCurrentUser()?.id) : [{ value: '', label: '— Select —' }, ...employeeOptions()], supervisor ? getCurrentUser()?.id : (record?.submittedBy || getCurrentUser()?.id || ''));
    submittedBySelect.disabled = supervisor;

    const headerGrid = el('div', { class: 'machine-status-meta' }, [
      el('label', { class: 'field' }, [el('span', { class: 'field-label' }, 'Date *'), dateInput]),
      el('label', { class: 'field' }, [el('span', { class: 'field-label' }, 'Project / Site *'), projectSelect]),
      el('label', { class: 'field' }, [el('span', { class: 'field-label' }, 'Reported by *'), submittedBySelect]),
    ]);
    formContainer.appendChild(el('h3', { class: 'subsection-title' }, editingId ? 'Edit Report' : 'Submit Today\'s Report'));
    formContainer.appendChild(headerGrid);

    const linesByEquipment = {};
    (record?.lines || []).forEach((l) => { linesByEquipment[l.equipment] = l; });

    const statusOptions = [
      { value: '', label: '— Select status —' },
      { value: 'Active', label: 'Active' },
      { value: 'Breakdown', label: 'Under Maintenance' },
      { value: 'Not Active', label: 'Idle' },
    ];

    let rowEls = [];
    const progressText=el('p',{class:'machine-status-progress',role:'status','aria-live':'polite'});
    const rowsContainer = el('div');
    let caseLoad=0;
    formContainer.appendChild(progressText);
    formContainer.appendChild(rowsContainer);
    function renderProjectMachines() {
      const generation=++caseLoad;
      rowsContainer.replaceChildren();
      rowEls = selectableMachines(fleetItems()).filter((item) => item.currentProject === projectSelect.value).map((item) => {
        const existing = linesByEquipment[item.name];
        // Keep the database's established status codes; labels use field terminology.
        const storedStatus = { 'Under Maintenance': 'Breakdown', Idle: 'Not Active' }[existing?.status] || existing?.status || '';
        const statusSelect = selectEl(statusOptions, storedStatus);
        statusSelect.setAttribute('aria-label',`Machine status for ${item.name}`);
        const savedHandover = readHandover(existing?.notes);
        const operationsSource=operationsHandoverSource(store.get('operations'),{date:dateInput.value,project:projectSelect.value,equipment:item.name});
        const notesInput = el('textarea', { rows: 2, placeholder: 'Add a fault or remark, if any.', 'aria-label': `Fault details for ${item.name}` });
        notesInput.value = existing ? savedHandover.fault : operationsSource.prefill;
        let notesTouched=false;notesInput.addEventListener('input',()=>{notesTouched=true;});
        const caseSlot=el('div');
        const row = el('article', { class: 'machine-status-card' }, [
          el('div',{class:'machine-status-card-head'},[
            el('h4',{},item.name),
            el('label',{class:'field'},[el('span',{class:'field-label'},'Status *'),statusSelect]),
          ]),
          el('label',{class:'field'},[el('span',{class:'field-label'},'Fault / remarks'),notesInput]),
        ]);
        rowsContainer.appendChild(row);
        row.insertBefore(caseSlot,row.lastChild);
        const reviewed=el('input',{type:'checkbox','aria-label':`Review daily operations remarks for ${item.name}`});
        reviewed.checked=!!operationsSource.token && savedHandover.operationsReview===operationsSource.token;
        if(operationsSource.reports.length){
          const sourcePanel=el('div',{class:'machine-status-source'});
          const sourceDetails=el('details',{},[el('summary',{},'From daily operations — manager-reported')]);
          sourceDetails.open=!reviewed.checked;
          sourceDetails.appendChild(el('p',{class:'ms-source-meta'},'For this project and date. These remarks do not automatically set the machine’s condition. Review and select the actual status above.'));
          operationsSource.reports.forEach(source=>{
            const reporter=employeeName(source.reporterId);
            sourceDetails.appendChild(el('p',{class:'ms-source-meta'},`${source.id} · ${formatDate(source.date)}${reporter!=='—'?' · '+reporter:''}`));
            if(source.remarks)sourceDetails.appendChild(el('p',{},source.remarks));
            for(const attachment of source.attachments)if(attachment.caption)sourceDetails.appendChild(el('p',{},`${attachment.name}: ${attachment.caption}`));
            const photos=el('div',{class:'machine-status-photos'});
            const report=store.get('operations').find(o=>o.id===source.id);
            for(const attachment of report?.attachments||[]){
              const src=safeOperationPhoto(attachment);if(!src)continue;
              photos.appendChild(el('button',{type:'button',class:'machine-status-photo','aria-label':`View ${attachment.name||'photo'} from ${source.id}`,onClick:()=>openCustomModal({title:`${item.name} — ${attachment.name||'Daily operations photo'}`,build:body=>body.appendChild(el('img',{src,alt:attachment.caption||attachment.name||'Daily operations photo',style:'max-width:100%;max-height:75vh;object-fit:contain'}))})},[
                el('img',{src,alt:attachment.name||'Daily operations photo',loading:'lazy'}),el('span',{},attachment.name||'Photo'),
              ]));
            }
            if(photos.childNodes.length)sourceDetails.appendChild(photos);
          });
          if(existing){
            const useRemarks=el('button',{type:'button',class:'btn btn-ghost btn-sm',onClick:()=>{
              const missing=operationsSource.prefill.split('\n\n').filter(part=>part&&!notesInput.value.includes(part));
              if(missing.length)notesInput.value=[notesInput.value,...missing].filter(Boolean).join('\n\n');
            }},'Add manager remarks to my notes');
            sourceDetails.appendChild(useRemarks);
          }
          sourcePanel.append(sourceDetails,el('label',{class:'machine-status-review'},[reviewed,el('span',{},'I reviewed these remarks/photos and confirmed the actual dozer status.')]));
          row.insertBefore(sourcePanel,row.lastChild);
        }
        const controls = {};
        const detail = el('details', { class:'machine-status-repair' }, [
          el('summary', {}, 'Repair details & tomorrow’s plan'),
        ]);
        const grid = el('div', { class: 'machine-status-repair-grid' });
        const datesGrid=el('div',{class:'machine-status-repair-grid'});
        const dates=el('details',{class:'machine-status-dates'},[el('summary',{},'Target dates (optional)'),datesGrid]);
        for (const key of ['progress','responsible','workDone','blocker','nextAction','expectedReturn','deadline']) {
          const label=HANDOVER_FIELDS.find(([field])=>field===key)[1];
          const control = key === 'progress' ? selectEl([
            {value:'',label:'— Select progress —'},
            ...['Awaiting inspection','Awaiting estimate','Awaiting approval','Awaiting funds','Awaiting parts','Awaiting technician','Repair in progress','Testing','Completed'].map(value=>({value,label:value})),
          ], savedHandover[key]) : ['workDone','blocker','nextAction'].includes(key) ? el('textarea',{rows:2,'aria-label':`${label} for ${item.name}`}) : el('input', {type: ['expectedReturn','deadline'].includes(key)?'date':'text',value:savedHandover[key]||'', 'aria-label':`${label} for ${item.name}`});
          if(key!=='progress')control.value=savedHandover[key]||'';
          controls[key] = control;
          (['expectedReturn','deadline'].includes(key)?datesGrid:grid).appendChild(el('label', {class:key==='nextAction'?'field ms-wide':'field'}, [el('span',{class:'field-label'},label),control]));
        }
        detail.append(grid,dates);row.appendChild(detail);
        detail.open=storedStatus==='Breakdown';
        if(savedHandover.expectedReturn||savedHandover.deadline)dates.open=true;
        statusSelect.addEventListener('change',()=>{
          detail.open=statusSelect.value==='Breakdown';
          progressText.textContent=`${rowEls.filter(r=>r.statusSelect.value).length} of ${rowEls.length} dozer statuses selected`;
        });
        return { equipment: item.name, statusSelect, notesInput, controls, operationsSource, reviewed,caseSlot,
          prefillCases:cases=>{if(!existing&&!notesTouched&&!notesInput.value.trim())notesInput.value=cases.map(i=>`Reported issue ${i.id}: ${i.description}`).join('\n\n');} };
      });
      progressText.textContent=`${rowEls.filter(r=>r.statusSelect.value).length} of ${rowEls.length} dozer statuses selected`;
      if (!rowEls.length) rowsContainer.appendChild(el('p', { class: 'section-subtitle' }, 'No dozers are assigned to this project in the Fleet Roster.'));
      (async()=>{
        if(!projectSelect.value)return;const cases=[];
        for(let offset=0;;offset+=1000){const result=await supabase.from('dozer_issues').select('id,equipment,reported_by,description,status,safety_risk,created_at,response').eq('project',projectSelect.value).neq('status','Resolved').order('created_at',{ascending:false}).order('id',{ascending:false}).range(offset,offset+999);
          if(result.error)return;cases.push(...result.data||[]);if((result.data||[]).length<1000)break;}
        if(generation!==caseLoad||!rowsContainer.isConnected)return;
        for(const row of rowEls){const related=cases.filter(i=>i.equipment===row.equipment&&machineRecordDate(i.created_at)<=dateInput.value);if(!related.length)continue;
          const details=el('details',{class:'machine-status-source'},[el('summary',{},`${related.length} open repair case(s) — operator / staff reports`)]);
          for(const issue of related){const author=store.get('employees').find(e=>e.id===issue.reported_by);
            details.appendChild(el('p',{},`${machineRecordDate(issue.created_at)} · ${author?.name||'Reported issue'} · ${issue.status}${machineRecordDate(issue.created_at)<dateInput.value?' · Earlier record — verify':''}\n${issue.description}${issue.safety_risk?'\nSAFETY RISK REPORTED':''}${issue.response?'\nMaintenance response: '+issue.response:''}`));
          }
          details.appendChild(el('a',{href:'#/dailyStatus?tab=Faults+%26+repairs'},'Respond / update case in Faults & repairs'));row.caseSlot.appendChild(details);
          row.prefillCases(related.filter(i=>machineRecordDate(i.created_at)===dateInput.value));
        }
      })().catch(()=>{});
    }
    projectSelect.addEventListener('change', renderProjectMachines);
    dateInput.addEventListener('change', renderProjectMachines);
    renderProjectMachines();

    const notesTextarea = el('textarea', { placeholder: 'General notes for this report (optional)' });
    notesTextarea.value = record?.notes || '';
    formContainer.appendChild(el('label', { class: 'field' }, [el('span', { class: 'field-label' }, 'General Notes'), notesTextarea]));

    const saveMessage = el('p', { role: 'status', 'aria-live': 'polite' });
    const submitBtn = el('button', { type: 'button', class: 'btn btn-primary' }, editingId ? 'Save Changes' : 'Submit Report');
    const cancelBtn = el('button', { type: 'button', class: 'btn btn-ghost' }, 'Cancel Edit');
    const actionsRow = el('div', { class: 'modal-actions' }, editingId ? [cancelBtn, submitBtn] : [submitBtn]);
    formContainer.append(actionsRow, saveMessage);

    cancelBtn.addEventListener('click', () => { editingId = null; renderForm(); });

    submitBtn.addEventListener('click', async () => {
      if (!projectSelect.value || !submittedBySelect.value || !dateInput.value) {
        window.alert('Date, Project, and Submitted By are required.');
        return;
      }
      if (!rowEls.length || rowEls.some((r) => !r.statusSelect.value)) {
        window.alert('Select a status for every dozer assigned to this project.');
        return;
      }
      const awaiting=rowEls.filter(r=>r.operationsSource.token&&!r.reviewed.checked);
      if(awaiting.length){window.alert(`Review the daily operations remarks/photos and confirm status for: ${awaiting.map(r=>r.equipment).join(', ')}.`);return;}
      const lines = rowEls.map((r) => ({
        equipment: r.equipment,
        status: r.statusSelect.value,
        notes: writeHandover(r.notesInput.value, {...Object.fromEntries(HANDOVER_FIELDS.map(([key])=>[key,r.controls[key].value])),operationsReview:r.reviewed.checked?r.operationsSource.token:''}) || null,
      }));
      const payload = {
        date: dateInput.value,
        project: projectSelect.value,
        submittedBy: submittedBySelect.value,
        notes: notesTextarea.value || null,
        lines,
      };
      submitBtn.disabled = true;
      saveMessage.textContent = 'Saving report…';
      let saved = false;
      try {
        if (editingId) await store.update('machineStatusReports', editingId, payload);
        else await store.add('machineStatusReports', payload);
        saved = true;
        refreshReport();
        editingId = options.project&&options.date ? store.get('machineStatusReports').filter(r=>r.project===options.project&&r.date===options.date).slice().sort((a,b)=>String(b.updatedAt||b.createdAt||'').localeCompare(String(a.updatedAt||a.createdAt||'')))[0]?.id||null : null;
        renderForm();
        refreshHistory();
        options.onSaved?.();
      } catch (err) {
        saveMessage.textContent = saved ? 'Report saved. Refresh the page; do not submit it again.' : (err.message || 'Could not save this report. Your entries are still here.');
        if (saved) refreshHistory();
      } finally {
        submitBtn.disabled = false;
      }
    });
  }

  function refreshHistory() {
    const rows = reports();
    renderTable(historyContainer, {
      columns: [
        { key: 'date', label: 'Date', render: (r) => formatDate(r.date) },
        { key: 'project', label: 'Project' },
        { key: 'submittedBy', label: 'Submitted By', render: (r) => employeeName(r.submittedBy) },
        { key: 'breakdowns', label: 'Under Maintenance', render: (r) => {
          const count = (r.lines || []).filter((l) => l.status === 'Breakdown').length;
          return count ? statusPill('Down') : '—';
        } },
        { key: 'notActive', label: 'Idle', render: (r) => String((r.lines || []).filter((l) => l.status === 'Not Active').length) },
        {
          key: 'actions',
          label: '',
          render: (r) => actionButtons({
            onEdit: () => { editingId = r.id; renderForm(); window.scrollTo({ top: 0, behavior: 'smooth' }); },
            onDelete: async () => {
              if (!confirmDelete(`the ${formatDate(r.date)} report`)) return;
              try {
                await store.remove('machineStatusReports', r.id);
                refreshHistory();
              } catch (err) {
                window.alert(err.message || 'Could not delete this report.');
              }
            },
          }),
        },
      ],
      rows,
      emptyText: 'No machine status reports submitted yet.',
    });
  }

  renderForm();
  refreshHistory();
}
