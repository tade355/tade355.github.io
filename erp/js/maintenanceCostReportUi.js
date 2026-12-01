import { store } from './store.js';
import { getCurrentUserId } from './session.js';
import { todayISOString } from './dateUtils.js';
import { el, formatCurrency, formatDate } from './utils.js';
import { openCustomModal, renderTable, statCard } from './ui.js';
import { buildMaintenanceCostReport, UNALLOCATED_MAINTENANCE } from './maintenanceCostReport.js';
import { maintenanceCostReportHtml } from './maintenanceCostReportHtml.js';
export function maintenanceCostContext() {
 return Object.fromEntries(['fundRequests','expenses','maintenanceLogs','maintenanceJobLinks','fuelWorkflows','dieselSiteDistributions'].map(k=>[k,store.get(k)]));
}
export function openMaintenanceCostReport({dozers:initialDozers=[],from:initialFrom='',to:initialTo=''}={}) {
 if(getCurrentUserId()!=='EMP-26')return;
 openCustomModal({title:'Repairs & Maintenance Cost Summary',wide:true,build:container=>{
  const from=el('input',{type:'date','aria-label':'Maintenance cost start date'});from.value=initialFrom||todayISOString().slice(0,7)+'-01';
  const to=el('input',{type:'date','aria-label':'Maintenance cost end date'});to.value=initialTo||todayISOString();
  const group=el('select',{'aria-label':'Maintenance cost detail grouping'},[el('option',{value:'dozer'},'Group details by dozer'),el('option',{value:'item'},'Group details by item')]);group.value='dozer';
  const chosen=new Set(initialDozers);
  const picker=el('details',{style:'padding:12px;border:1px solid #d0dfd6;border-radius:8px;'});
  const pickerLabel=el('summary',{style:'cursor:pointer;font-weight:700;'},'Select dozers');
  const find=el('input',{type:'search',placeholder:'Search dozers…','aria-label':'Find dozer for maintenance cost report'});
  const all=el('input',{type:'checkbox','aria-label':'All dozers'});all.checked=!initialDozers.length;
  const choices=el('div',{style:'display:flex;flex-wrap:wrap;gap:12px;margin-top:10px;'});
  const allReport=buildMaintenanceCostReport(maintenanceCostContext());
  const names=[...new Set([...store.get('inventory').filter(i=>i.category==='Heavy Equipment').map(i=>i.name),...store.get('maintenanceLogs').map(i=>i.equipment),...allReport.byDozer.map(i=>i.dozer),...initialDozers])].filter(n=>n&&n!==UNALLOCATED_MAINTENANCE).sort();
  picker.append(pickerLabel,find,el('label',{},[all,' All dozers (including unallocated costs)']),choices);
  function drawPicker() {
   choices.replaceChildren(...names.filter(n=>n.toLowerCase().includes(find.value.toLowerCase())).map(name=>{
    const check=el('input',{type:'checkbox','aria-label':'Include '+name});check.checked=chosen.has(name);check.disabled=all.checked;
    check.addEventListener('change',()=>{if(check.checked)chosen.add(name);else chosen.delete(name);draw();});
    return el('label',{},[check,' '+name]);
   }));
   pickerLabel.textContent=all.checked?'Dozers: all':chosen.size?'Dozers: '+[...chosen].join(', '):'Select one or more dozers';
  }
  find.addEventListener('input',drawPicker);
  all.addEventListener('change',()=>{drawPicker();draw();});
  const alert=el('p',{role:'alert'}),stats=el('div'),summary=el('div'),components=el('details',{},el('summary',{},'Cost components')),componentTable=el('div');
  components.appendChild(componentTable);
  const details=el('details',{},el('summary',{},'Dated itemised costs')),detailTable=el('div');details.appendChild(detailTable);
  const preview=el('iframe',{title:'Maintenance cost report preview',sandbox:''});preview.style.cssText='display:none;width:100%;height:65vh;border:1px solid #d0dfd6;margin-top:12px;';
  let report=null,html='';
  function draw() {
   drawPicker();alert.textContent='';stats.replaceChildren();summary.replaceChildren();componentTable.replaceChildren();detailTable.replaceChildren();
   try {
    if(!from.value||!to.value)throw new Error('Choose start and end dates.');
    if(!all.checked&&!chosen.size)throw new Error('Select at least one dozer, or tick All dozers.');
    report=buildMaintenanceCostReport(maintenanceCostContext(),{from:from.value,to:to.value,dozers:all.checked?[]:[...chosen]});
    html=maintenanceCostReportHtml(report,{groupBy:group.value});
    stats.appendChild(el('div',{class:'stats-grid'},[
     statCard({label:'Selected recorded cost',value:formatCurrency(report.total)}),
     statCard({label:'Dozers / allocation groups',value:String(report.byDozer.length)}),
     statCard({label:'Unallocated in this period',value:formatCurrency(report.unallocatedTotal),tone:report.unallocatedTotal?'warning':'good'}),
    ]));
    renderTable(summary,{columns:[{key:'dozer',label:'Dozer'},{key:'amount',label:'Repair / maintenance cost',render:r=>formatCurrency(r.amount)},{key:'records',label:'Cost lines'}],rows:report.byDozer,emptyText:'No costs in this period.'});
    renderTable(componentTable,{columns:[{key:'component',label:'Component'},{key:'amount',label:'Cost',render:r=>formatCurrency(r.amount)}],rows:report.byComponent,emptyText:'No components recorded.'});
    renderTable(detailTable,{columns:[{key:'date',label:'Cost date',render:r=>formatDate(r.date)},{key:'dozer',label:'Dozer'},{key:'item',label:'Item / service',wrap:true},{key:'component',label:'Component'},{key:'reference',label:'Reference'},{key:'jobId',label:'Job'},{key:'amount',label:'Cost',render:r=>formatCurrency(r.amount)}],rows:report.rows,emptyText:'No costs for the selected dozers and dates.'});
    const notices=[...report.warnings];
    if(report.unallocatedTotal)notices.push('Unallocated/shared costs need review'+(all.checked?' and are shown separately in the total.':'; they are not included in the selected-dozer total.'));
    if(report.supportingLogs.some(r=>Number(r.cost)>0))notices.push('Supporting maintenance-log values are shown separately in the HTML report and are not added twice. Log-only costs need reconciliation.');
    alert.textContent=notices.join(' ');
    preview.srcdoc=html;
   }catch(e){report=null;html='';preview.srcdoc='';alert.textContent=e.message;}
  }
  const download=()=>{draw();if(!report)return;const url=URL.createObjectURL(new Blob([html],{type:'text/html;charset=utf-8'}));const a=el('a',{href:url,download:'Maintenance_Costs_'+from.value+'_'+to.value+'.html'});a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
  const field=(label,input)=>el('label',{class:'filter-field'},[el('span',{},label),input]);
  container.append(el('p',{},'Choose one dozer, several dozers or all. Totals follow the recorded incurred-cost basis, not payment dates. Request/expense links are counted once; purchase orders, stock issues and supporting logs are not added again.'),
   el('div',{class:'filter-bar'},[field('Start date',from),field('End date',to),field('Detail grouping',group),el('button',{type:'button',class:'btn btn-primary',onClick:()=>{draw();preview.style.display='block';}},'Preview report'),el('button',{type:'button',class:'btn btn-ghost',onClick:download},'Download HTML')]),
   picker,alert,stats,summary,components,details,preview);
  [from,to,group].forEach(input=>input.addEventListener('change',draw));draw();
 }});
}
