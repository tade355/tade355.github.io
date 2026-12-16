import { store } from '../store.js';
import { supabase } from '../supabaseClient.js';
import { todayISOString } from '../dateUtils.js';
import { el } from '../utils.js';
import { filterByProject, getCurrentUser, getCurrentTier } from '../session.js';
import { machineProjectRows } from '../machineScope.js';
import { buildMachineHandover } from '../machineHandover.js';
import { machineHandoverHTML, machineHandoverImages, downloadHandoverBlob } from '../machineHandoverExport.js';
import { selectableProjects } from '../selectionOptions.js';

const safeName = value => String(value).replace(/[^a-z0-9-]+/gi,'_').slice(0,100);
export function renderMachineHandoverReport(container, options={}) {
  const user = getCurrentUser();
  const projects = machineProjectRows(selectableProjects(store.get('projects')),user).map(p=>p.name);
  const broad = ['Admin','Accounts'].includes(getCurrentTier()) || user?.id==='EMP-8' || user?.canManageAllProjects;
  const date = el('input',{type:'date',value:todayISOString(),'aria-label':'Machine report date'});
  const project = el('select',{'aria-label':'Machine report project'},[
    ...(broad?[el('option',{value:''},'All projects — management overview')]:[]),
    ...projects.map(p=>el('option',{value:p},p)),
  ]);
  if(projects.includes(user?.assignedProject)) project.value=user.assignedProject;
  if(options.project && projects.includes(options.project))project.value=options.project;
  if(options.date)date.value=options.date;
  const versions = el('select',{'aria-label':'Report version'},[el('option',{value:''},'Live preview')]);
  for(const control of [date,project,versions])control.style.maxWidth='100%';
  const message = el('p',{role:'status','aria-live':'polite'});
  const frame = el('iframe',{title:'Daily machine status report preview',sandbox:'allow-same-origin allow-modals',style:'width:100%;height:850px;border:1px solid #d3ded6;background:#fff;display:none'});
  const preview = el('button',{type:'button',class:'btn btn-primary'},'Preview Report');
  const print = el('button',{type:'button',class:'btn btn-ghost',disabled:true},'Print / Save PDF');
  const html = el('button',{type:'button',class:'btn btn-ghost',disabled:true},'Download HTML');
  const image = el('button',{type:'button',class:'btn btn-ghost',disabled:true},'Download Images');
  const finalise = el('button',{type:'button',class:'btn btn-ghost',disabled:true},'Finalise / Save Revision');
  const canFinalise=['Admin','Supervisor'].includes(getCurrentTier()) || user?.id==='EMP-8';
  const field=(name,control)=>el('label',{class:'field',style:'min-width:0;max-width:100%'},[el('span',{class:'field-label'},name),control]);
  const panel=el('details',{class:'card machine-status-downloads',style:'padding:18px;margin-bottom:20px'},[
    el('summary',{},'Preview / print daily report'),
    el('p',{class:'section-subtitle'},'Choose one project for the mechanic group, or All projects for management. Save the machine updates below before generating the report. Downloads contain operational details, not financial or bank records.'),
    el('div',{class:'filter-bar',style:'display:flex;gap:12px;flex-wrap:wrap;margin:14px 0'},[field('Date',date),field('Project',project),field('Version',versions)]),
    el('div',{style:'display:flex;gap:8px;flex-wrap:wrap'},[preview,print,html,image,...(canFinalise?[finalise]:[])]),message,frame,
  ]);
  container.appendChild(panel);
  let current=null;let snapshots=[];let request=0;let busy=false;let storageReady=false;
  const invalidate=()=>{current=null;frame.style.display='none';[print,html,image,finalise].forEach(b=>b.disabled=true);};
  async function loadVersions(){
    const token=++request;invalidate();versions.replaceChildren(el('option',{value:''},'Live preview'));
    const result=await supabase.from('daily_machine_handover_reports').select('id,revision,created_at,snapshot').eq('report_date',date.value).eq('project_scope',project.value||'*').order('revision',{ascending:false});
    if(token!==request)return;
    storageReady=!result.error;snapshots=result.data||[];
    snapshots.forEach(s=>versions.appendChild(el('option',{value:s.id},`Finalised revision ${s.revision}`)));
    message.textContent=result.error?'Preview and downloads are available. Saving finalised revisions needs the daily machine handover SQL migration.':'Saved revisions remain fixed. Generate a new revision after correcting the source reports.';
  }
  async function build(){
    if(!date.value||!projects.length)throw new Error('Select a date and an authorised project.');
    if(date.value>todayISOString())throw new Error('Choose today or a past date. Put tomorrow’s plan in the handover fields.');
    if(project.value&&!projects.includes(project.value))throw new Error('Select an authorised project.');
    const saved=snapshots.find(s=>s.id===versions.value);
    if(saved)return {...saved.snapshot,finalised:true,revision:saved.revision,finalisedAt:saved.created_at};
    let issues=[];let issuesUnavailable=false;
    for(let offset=0;;offset+=1000){
      const result=await supabase.from('dozer_issues').select('id,equipment,project,reported_by,priority,severity,safety_risk,description,status,response,created_at,updated_at').in('project',project.value?[project.value]:projects)
        .lt('created_at',new Date(Date.parse(date.value+'T00:00:00Z')+86400000).toISOString()).order('created_at',{ascending:true}).order('id',{ascending:true}).range(offset,offset+999);
      if(result.error){issuesUnavailable=true;break;} issues.push(...result.data||[]);if((result.data||[]).length<1000)break;
    }
    return buildMachineHandover({inventory:store.get('inventory'),operations:store.get('operations'),machineStatusReports:store.get('machineStatusReports'),maintenanceLogs:store.get('maintenanceLogs'),employees:store.get('employees'),issues,issuesUnavailable},
      {date:date.value,projects,project:project.value,today:todayISOString(),preparedBy:user?.name||''});
  }
  async function show(){
    if(busy)return;busy=true;preview.disabled=true;const token=++request;invalidate();message.textContent='Preparing report…';
    try{const report=await build();if(token!==request)return;current=report;frame.srcdoc=machineHandoverHTML(report);frame.style.display='block';[print,html,image].forEach(b=>b.disabled=false);
      finalise.disabled=!storageReady||!canFinalise||!!report.finalised||!!report.warning||!report.rows.length;
      message.textContent=report.warning||(report.finalised?`Finalised revision ${report.revision}.`:`Preview ready: ${report.summary.total} machines; ${report.summary.missing} missing today’s update.${storageReady?'':' Finalised storage requires the SQL migration.'}`);
    }catch(e){if(token===request)message.textContent=e.message||'Report could not be generated.';}finally{busy=false;preview.disabled=false;}
  }
  preview.addEventListener('click',show);
  for(const input of [date,project])input.addEventListener('change',loadVersions);
  versions.addEventListener('change',()=>{invalidate();show();});
  frame.addEventListener('load',()=>{print.disabled=!current;});
  print.addEventListener('click',()=>{if(current){frame.contentWindow.focus();frame.contentWindow.print();}});
  html.addEventListener('click',()=>{if(current)downloadHandoverBlob(new Blob([machineHandoverHTML(current)],{type:'text/html;charset=utf-8'}),`Machine_Status_${safeName(current.project)}_${current.date}.html`);});
  image.addEventListener('click',async()=>{
    if(!current)return;image.disabled=true;
    try{const images=await machineHandoverImages(current);for(const item of images)downloadHandoverBlob(item.blob,`Machine_Status_${safeName(item.project)}_${current.date}_${item.page}.png`);message.textContent=`Downloaded ${images.length} image(s), separated by project. Your browser may ask to allow multiple downloads.`;}
    catch(e){message.textContent=e.message||'Image export failed.';}finally{image.disabled=false;}
  });
  finalise.addEventListener('click',async()=>{
    if(!current||!canFinalise||!storageReady||current.finalised)return;
    if(!window.confirm('Save this preview as a fixed official revision? Later corrections must be saved as another revision.'))return;
    const report=current;const scope=project.value||'*';
    for(const control of [date,project,versions,preview])control.disabled=true;
    finalise.disabled=true;
    try{
      const result=await supabase.from('daily_machine_handover_reports').insert({report_date:report.date,project_scope:scope,snapshot:report}).select('id,revision,created_at,snapshot').single();
      if(result.error)throw result.error;
      await loadVersions();versions.value=result.data.id;await show();
    }catch(e){message.textContent=e.message||'Finalised report not saved. Refresh and try again.';finalise.disabled=false;}
    finally{for(const control of [date,project,versions,preview])control.disabled=false;}
  });
  loadVersions().catch(()=>{message.textContent='Saved revisions could not be loaded. Preview remains available.';});
  return ()=>{invalidate();message.textContent='Machine updates saved. Click Preview Report to regenerate.';};
}
