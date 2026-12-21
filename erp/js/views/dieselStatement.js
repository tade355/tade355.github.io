import {store} from '../store.js';
import {dataForModule} from '../dataRequirements.js';
import {getCurrentTier,getCurrentUserId,filterByProject} from '../session.js';
import {el} from '../utils.js';
import {todayISOString,addDays} from '../dateUtils.js';
import {sectionHeader,renderTable} from '../ui.js';
import {dieselEquipmentName} from '../dieselReportChain.js';
import {buildDieselStatement,dieselStatementDozers,DIESEL_STATEMENT_COLUMNS,DEFAULT_DIESEL_STATEMENT_COLUMNS,statementColumns} from '../dieselStatement.js';
import {statementDisplay,buildDieselStatementHtml,dieselStatementBodyHtml,DIESEL_STATEMENT_CSS,DIESEL_STATEMENT_EXPLANATION} from '../dieselStatementHtml.js';

const libraries=new Map();
function loadLibrary(globalName,url){
 if(window[globalName])return Promise.resolve(window[globalName]);
 if(!libraries.has(globalName))libraries.set(globalName,new Promise((resolve,reject)=>{
  const script=document.createElement('script');script.src=url;
  script.onload=()=>{if(window[globalName])resolve(window[globalName]);else{libraries.delete(globalName);script.remove();reject(new Error('Export library did not load. Try again.'));}};
  script.onerror=()=>{libraries.delete(globalName);script.remove();reject(new Error('Could not load the export library. Check your connection and try again.'));};document.head.append(script);
 }));return libraries.get(globalName);
}
const field=(label,input)=>el('label',{class:'ds-field'},[el('span',{},label),input]);
const button=(text,handler,primary=false)=>el('button',{type:'button',class:primary?'btn btn-primary':'btn btn-ghost',onClick:handler},text);
const download=(bytes,type,name)=>{const url=URL.createObjectURL(new Blob([bytes],{type})),a=el('a',{href:url,download:name});document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);};
export function renderDieselStatement(container){
 container.replaceChildren();
 if(!['Admin','Accounts','Supervisor'].includes(getCurrentTier())){container.append(el('p',{role:'alert'},'Project reporting access is required.'));return;}
 if(!document.getElementById('dieselStatementStyles'))document.head.append(el('link',{id:'dieselStatementStyles',rel:'stylesheet',href:'css/diesel-statement.css?v=20261218'}));
 const root=el('section',{class:'diesel-statement-page'});container.append(root);
 const prefsKey='dieselStatementColumns:'+getCurrentUserId();let saved;
 try{saved=JSON.parse(localStorage.getItem(prefsKey)||'null');}catch{saved=null;}
 let selectedColumns=statementColumns(Array.isArray(saved)?saved:DEFAULT_DIESEL_STATEMENT_COLUMNS).map(c=>c.key);
 if(!selectedColumns.length)selectedColumns=[...DEFAULT_DIESEL_STATEMENT_COLUMNS];
 let order=[...selectedColumns,...DIESEL_STATEMENT_COLUMNS.map(c=>c.key).filter(k=>!selectedColumns.includes(k))],current=null,busy=false,selectionVersion=0;
 const projects=filterByProject(store.get('projects'),'name');
 const project=el('select',{'aria-label':'Diesel statement project'},[el('option',{value:''},'All permitted projects'),...projects.map(p=>el('option',{value:p.name},p.name))]);
 if(projects.length===1)project.value=projects[0].name;
 const until=addDays(todayISOString(),-1),from=el('input',{type:'date',value:until.slice(0,7)+'-01','aria-label':'Diesel statement start date'}),to=el('input',{type:'date',value:until,'aria-label':'Diesel statement end date'});
 const chosen=new Set(),choices=el('div',{class:'ds-dozers'}),selection=el('span');
 const search=el('input',{type:'search',placeholder:'Find a dozer','aria-label':'Find a statement dozer'});
 const picker=el('details',{class:'ds-picker',open:''},[el('summary',{},[el('strong',{},'Choose dozers'),selection]),search,el('div',{class:'ds-actions'},[
  button('Select all',()=>{for(const name of candidates())chosen.add(name);renderDozers();invalidate();}),button('Clear selection',()=>{chosen.clear();renderDozers();invalidate();}),
 ]),choices]);
 const columnList=el('div',{class:'ds-columns'}),columnPicker=el('details',{class:'ds-picker'},[el('summary',{},'Choose and arrange columns'),
  el('p',{class:'section-subtitle'},'Tick columns to include. Use Up and Down to change their order.'),columnList,
  el('div',{class:'ds-actions'},[button('Restore default columns',()=>{selectedColumns=[...DEFAULT_DIESEL_STATEMENT_COLUMNS];order=[...selectedColumns,...DIESEL_STATEMENT_COLUMNS.map(c=>c.key).filter(k=>!selectedColumns.includes(k))];renderColumns();invalidate();}),button('Save my column selection',()=>{try{localStorage.setItem(prefsKey,JSON.stringify(selectedColumns));status.textContent='Column selection saved for your account.';}catch{status.textContent='Your browser could not save this selection.';}})]),
 ]);
 const status=el('p',{role:'status','aria-live':'polite',class:'ds-status'}),preview=el('div',{class:'ds-preview'});
 const pdf=button('Download PDF',()=>exportFile('pdf')),html=button('Download HTML',()=>exportFile('html')),excel=button('Download Excel',()=>exportFile('xlsx')),print=button('Print',()=>exportFile('print'));
 const exports=[pdf,html,excel,print];exports.forEach(b=>b.disabled=true);
 const generate=button('Generate preview',()=>generatePreview(),true);
 root.append(sectionHeader('Diesel Statement','Daily diesel records by dozer. Select dates, dozers and the columns you need.'),
  el('div',{class:'ds-filters'},[field('Project / site',project),field('Start date',from),field('End date',to)]),
  el('div',{class:'ds-options'},[picker,columnPicker]),
  el('div',{class:'ds-actions ds-export-actions'},[generate,...exports,button('Refresh records',async()=>{
   if(busy)return;busy=true;exports.forEach(b=>b.disabled=true);generate.disabled=true;
   try{await Promise.all(dataForModule('views/dieselStatement.js').map(key=>store.refreshCollection(key)));renderDozers();invalidate();status.textContent='Records refreshed. Generate preview to continue.';}
   catch(e){invalidate();status.textContent=e.message;}finally{busy=false;generate.disabled=false;}
  })]),status,preview);
 function context(){
  const operations=filterByProject(store.get('operations'),'siteName'),distributions=filterByProject(store.get('dieselSiteDistributions'),'project');
  const history=new Set([...operations.map(r=>dieselEquipmentName(r.equipment)),...distributions.flatMap(r=>[dieselEquipmentName(r.equipment),dieselEquipmentName(r.recipient)])]);
  const permitted=new Set(filterByProject(store.get('projects'),'name').map(p=>p.name));
  return {operations,distributions,employees:store.get('employees'),inventory:store.get('inventory').filter(a=>history.has(dieselEquipmentName(a.name))||permitted.has(a.currentProject)||permitted.has(a.location))};
 }
 function candidates(){return dieselStatementDozers(context(),{project:project.value,from:from.value,to:to.value});}
 function invalidate(){selectionVersion++;current=null;exports.forEach(b=>b.disabled=true);preview.replaceChildren();status.textContent='Generate preview to see these selections.';}
 function renderDozers(){
  const available=candidates();for(const n of chosen)if(!available.includes(n))chosen.delete(n);
  const shown=available.filter(n=>n.toLowerCase().includes(search.value.trim().toLowerCase()));
  choices.replaceChildren(...shown.map(name=>{const check=el('input',{type:'checkbox',value:name});check.checked=chosen.has(name);check.addEventListener('change',()=>{check.checked?chosen.add(name):chosen.delete(name);selection.textContent=`${chosen.size} selected`;invalidate();});return el('label',{},[check,el('span',{},name)]);}));
  if(!shown.length)choices.append(el('p',{},'No matching dozers. Historical dozers appear when they have records in this period.'));
  selection.textContent=`${chosen.size} selected`;
 }
 function renderColumns(){
  columnList.replaceChildren(...order.map((key,i)=>{const col=DIESEL_STATEMENT_COLUMNS.find(c=>c.key===key),check=el('input',{type:'checkbox','aria-label':'Include '+col.label});check.checked=selectedColumns.includes(key);
   check.addEventListener('change',()=>{selectedColumns=order.filter(k=>k===key?check.checked:selectedColumns.includes(k));invalidate();});
   const move=delta=>{[order[i],order[i+delta]]=[order[i+delta],order[i]];selectedColumns=order.filter(k=>selectedColumns.includes(k));renderColumns();invalidate();};
   const up=button('Up',()=>move(-1)),down=button('Down',()=>move(1));up.setAttribute('aria-label','Move '+col.label+' up');down.setAttribute('aria-label','Move '+col.label+' down');up.disabled=i===0;down.disabled=i===order.length-1;
   return el('div',{class:'ds-column'},[el('label',{},[check,el('span',{},col.label)]),el('div',{class:'ds-actions'},[up,down])]);}));
 }
 function build(){
  if(!['Admin','Accounts','Supervisor'].includes(getCurrentTier()))throw new Error('Project reporting access is required.');
  store.assertComplete(dataForModule('views/dieselStatement.js'));
  return buildDieselStatement(context(),{from:from.value,to:to.value,project:project.value,dozers:[...chosen],columns:selectedColumns});
 }
 function renderPreview(model){
  preview.replaceChildren(el('h3',{},'Report preview'),el('p',{class:'section-subtitle'},`${model.groups.length} dozer(s), ${model.rowCount} daily rows. Downloads include every row, including pages not currently displayed.`),el('p',{class:'section-subtitle'},DIESEL_STATEMENT_EXPLANATION));
  for(const group of model.groups){const section=el('section',{class:'ds-dozer-report'}),table=el('div');section.append(el('h3',{},group.equipment),table);
   renderTable(table,{columns:model.columns.map(c=>({key:c.key,label:c.label,numeric:c.kind==='number',wrap:c.kind==='text',render:r=>statementDisplay(r[c.key],c.kind)})),rows:group.rows,pageSize:50,compactColumns:null,mobileCards:false,tableClass:'ds-table'});
   if(group.rows.some(r=>r.hours===null))section.append(el('p',{class:'section-subtitle'},'A dash in hours means no work report was recorded. Zero recorded use does not verify actual consumption.'));
   if(group.exceptions.length)section.append(el('details',{class:'ds-exceptions'},[el('summary',{},`Corrections, transfers and records to check (${group.exceptions.length})`),el('ul',{},group.exceptions.map(x=>el('li',{},[el('strong',{},x.date+': '),x.text])))]));
   preview.append(section);
  }
 }
 function generatePreview(){try{current=build();renderPreview(current);exports.forEach(b=>b.disabled=!current.rowCount);status.textContent=current.rowCount?'Preview ready. All quantities are litres unless stated.':'No daily records match these selections.';}catch(e){invalidate();status.textContent=e.message;}}
 async function exportFile(type){
  if(busy||!current)return;busy=true;const version=selectionVersion;exports.forEach(b=>b.disabled=true);generate.disabled=true;
  try{
   // Rebuild from complete store records, never from the 50 displayed rows.
   let model=build();current=model;renderPreview(model);const stem='Diesel_Statement_'+model.from+'_to_'+model.to;
   const refreshExport=()=>{if(selectionVersion!==version)throw new Error('Selections changed while the export loaded. Generate a new preview.');model=build();current=model;renderPreview(model);};
   if(type==='html')download(buildDieselStatementHtml(model),'text/html;charset=utf-8',stem+'.html');
   else if(type==='print'){const {printHtmlReport}=await import('../print.js');refreshExport();await printHtmlReport('<style>'+DIESEL_STATEMENT_CSS+'</style>'+dieselStatementBodyHtml(model));}
   else if(type==='xlsx'){const [ExcelJS,{buildDieselStatementWorkbook}]=await Promise.all([loadLibrary('ExcelJS','vendor/exceljs.min.js'),import('../dieselStatementXlsx.js')]);refreshExport();const wb=buildDieselStatementWorkbook(ExcelJS,model),bytes=await wb.xlsx.writeBuffer();if(version!==selectionVersion)throw new Error('Selections changed. Generate a new preview.');download(bytes,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',stem+'.xlsx');}
   else{const [PDFLib,{buildDieselStatementPdf}]=await Promise.all([loadLibrary('PDFLib','vendor/pdf-lib.min.js'),import('../dieselStatementPdf.js')]);refreshExport();const bytes=await buildDieselStatementPdf(PDFLib,model);if(version!==selectionVersion)throw new Error('Selections changed. Generate a new preview.');download(bytes,'application/pdf',stem+'.pdf');}
   status.textContent=type==='print'?'Print dialog opened.':`${type.toUpperCase()} downloaded. Includes all ${model.rowCount} daily rows.`;
  }catch(e){status.textContent='Could not export: '+e.message;}finally{busy=false;generate.disabled=false;exports.forEach(b=>b.disabled=!current?.rowCount);}
 }
 project.addEventListener('change',()=>{chosen.clear();for(const name of candidates())chosen.add(name);renderDozers();invalidate();});
 [from,to].forEach(input=>input.addEventListener('change',()=>{renderDozers();invalidate();}));search.addEventListener('input',renderDozers);
 for(const name of candidates())chosen.add(name);renderDozers();renderColumns();invalidate();
}
