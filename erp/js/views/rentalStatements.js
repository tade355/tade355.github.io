import {dataForModule} from '../dataRequirements.js';
import {store} from '../store.js';
import {getCurrentUser} from '../session.js';
import {hasFinanceAccess} from '../roleAccess.js';
import {todayISOString} from '../dateUtils.js';
import {el,formatCurrency} from '../utils.js';
import {sectionHeader,renderTable,statCard} from '../ui.js';
import {printHtmlReport} from '../print.js';
import {buildRentalStatement,rentalStatementAssets,rentalVendorKey} from '../rentalStatement.js';
import {buildRentalStatementHtml,rentalStatementBodyHtml} from '../rentalStatementHtml.js';

export function renderRentalStatements(container,{unallocatedPayments=0}={}) {
 if(!hasFinanceAccess(getCurrentUser()))return;
 const saved=container._rentalStatementFilters||{from:'',to:todayISOString(),vendor:'',dozers:[]};
 const assets=rentalStatementAssets(store.get('inventory'),store.get('dozerRentalCredits'));
 const vendorNames=new Map(assets.map(a=>[a.vendorKey,a.vendor]));
 for(const c of [...store.get('dozerVendorCredits'),...store.get('rentalVendorCheckpoints')])if(c.vendor)vendorNames.set(rentalVendorKey(c.vendor),c.vendor);
 const vendor=el('select',{name:'rentalStatementVendor','aria-label':'Statement vendor'},[el('option',{value:''},'All vendors'),...[...vendorNames].sort((a,b)=>a[1].localeCompare(b[1])).map(([value,label])=>el('option',{value},label))]);vendor.value=saved.vendor;
 const from=el('input',{type:'date',name:'rentalStatementFrom','aria-label':'Statement from'});from.value=saved.from;
 const to=el('input',{type:'date',name:'rentalStatementTo','aria-label':'Statement through'});to.value=saved.to;
 const selected=new Set(saved.dozers),selection=el('span'),choices=el('div',{class:'rental-statement-dozers'});
 const picker=el('details',{class:'rental-statement-picker'},[el('summary',{},[el('strong',{},'Dozers'),selection]),choices]);
 const summary=el('div',{class:'stat-grid'}),status=el('p',{class:'section-subtitle',role:'status'}),vendorsTable=el('div'),dozersTable=el('div');
 const pdf=el('button',{type:'button',class:'btn btn-primary'},'Print / Save PDF');
 const html=el('a',{href:'#',class:'btn btn-ghost',download:'rental-statement.html'},'Download HTML');
 const actions=el('div',{class:'toolbar-actions'},[pdf,html]);
 const panel=el('section',{class:'rental-statements-panel'},[
  sectionHeader('Rental Statements','Choose a period, vendor or dozers to review rental accrued, allocated payments and balances.',actions),
  el('div',{class:'filter-bar'},[
   el('label',{class:'filter-field'},[el('span',{},'From (blank = cycle start)'),from]),el('label',{class:'filter-field'},[el('span',{},'Through'),to]),
   el('label',{class:'filter-field'},[el('span',{},'Vendor'),vendor]),picker,
  ]),status,summary,el('h3',{class:'subsection-title'},'Vendor balances'),vendorsTable,
  el('h3',{class:'subsection-title'},'Dozer balances'),dozersTable,
 ]);container.append(panel);
 const filterState=()=>({from:from.value,to:to.value,vendor:vendor.value,dozers:[...selected]});
 const context=()=>({inventory:store.get('inventory'),operations:store.get('operations'),credits:store.get('dozerRentalCredits'),vendorCredits:store.get('dozerVendorCredits'),fundRequests:store.get('fundRequests'),fundRequestPayments:store.get('fundRequestPayments'),expenses:store.get('expenses'),vendorCharges:store.get('rentalVendorCharges'),vendorCheckpoints:store.get('rentalVendorCheckpoints'),checkpointPayments:store.get('rentalVendorCheckpointPayments'),vendorCreditsUnavailable:!!store.getHealth().dozerVendorCredits?.optionalUnavailable,transfers:store.get('dozerRentalTransfers'),rateHistory:store.get('dozerRateHistory'),unallocatedPayments});
 let current;
 function refreshChoices(){
  const shown=assets.filter(a=>!vendor.value||a.vendorKey===vendor.value);
  for(const name of selected)if(!shown.some(a=>a.name===name))selected.delete(name);
  choices.replaceChildren(...shown.map(asset=>{
   const check=el('input',{type:'checkbox',value:asset.name});check.checked=selected.has(asset.name);
   check.addEventListener('change',()=>{check.checked?selected.add(asset.name):selected.delete(asset.name);refresh();});
   return el('label',{},[check,asset.name]);
  }));
 }
 function refresh(){
  container._rentalStatementFilters=filterState();selection.textContent=selected.size?' — '+selected.size+' selected':' — All';
  try{
   store.assertComplete(dataForModule('views/rentalStatements.js'));current=buildRentalStatement(context(),filterState());
   pdf.disabled=!current.vendors.length||!!current.issues.length;
   status.textContent=current.issues.length?current.issues.join(' '):current.unallocatedPayments>0
    ?'Some rental payments remain unallocated. Allocate them before confirming the tracked balances.'
    :'Negative (debit): company owes vendor. Positive (credit): vendor owes company. '+current.vendorCreditNotice+(current.acceptedBases.length?' Accepted vendor openings replace earlier accruals; individual dozer days remain unchanged.':'');
   if(!current.issues.length&&current.acceptedBases.length)status.textContent+=' '+current.acceptedBases.map(b=>b.vendor+': accepted opening '+formatCurrency(b.openingAmount)+' owed as at '+b.asOf+'.').join(' ');
   summary.replaceChildren(...[['Company owes vendors (−)','owed',-1],['Company credit with vendors (+)','advance',1],['Separate vendor credit','vendorCredit',1]].map(([label,key,sign])=>statCard({label,value:current.issues.length?'Review records':formatCurrency(current.totals[key]*sign)})));
   const amount=(r,key)=>r.incomplete?'Review records':formatCurrency(r[key]);
   const balanceAmount=(r,key)=>r.incomplete?'Review records':el('strong',{class:r[key]<0?'text-critical':r[key]>0?'text-good':''},(r[key]>0?'+':'')+formatCurrency(r[key]));
   renderTable(vendorsTable,{priorityColumns:['vendor','balance','balanceStatus'],compactColumns:['vendor','openingBalance','accrued','paid','vendorCredit','balance','balanceStatus'],columns:[
    {key:'vendor',label:'Vendor'},{key:'acceptedAsOf',label:'Accepted balance as of'},{key:'openingBalance',label:'Opening balance',render:r=>balanceAmount(r,'openingBalance')},
    {key:'accrued',label:'Rental accrued',render:r=>amount(r,'accrued')},{key:'otherCharges',label:'Other charges',render:r=>amount(r,'otherCharges')},{key:'paid',label:'Payments allocated',render:r=>amount(r,'paid')},
    {key:'vendorCredit',label:'Separate vendor credit',render:r=>amount(r,'vendorCredit')},
    {key:'balance',label:'Balance (− debit / + credit)',render:r=>balanceAmount(r,'balance')},{key:'balanceStatus',label:'Balance meaning',wrap:true},
   ],rows:current.vendors,emptyText:'No rented dozers match these filters.'});
   renderTable(dozersTable,{priorityColumns:['equipment','vendor','balance'],compactColumns:['equipment','vendor','hours','days','balance'],columns:[
    {key:'equipment',label:'Dozer'},{key:'vendor',label:'Vendor'},{key:'hours',label:'Owner hours',render:r=>r.hours.toFixed(2)},
    {key:'days',label:'8-hour days',render:r=>r.days.toFixed(2)},{key:'minimumTopUp',label:'Minimum-day top-up',render:r=>r.minimumDays?(r.minimumTopUp?formatCurrency(r.minimumTopUp)+' ('+r.minimumTopUpDays.toFixed(2)+' of '+r.minimumDays+' min. days)':'Minimum '+r.minimumDays+' days met'):'—'},{key:'openingBalance',label:'Opening',render:r=>balanceAmount(r,'openingBalance')},
    {key:'accrued',label:'Rental accrued',render:r=>amount(r,'accrued')},{key:'paid',label:'Payments allocated',render:r=>amount(r,'paid')},
    {key:'transferIn',label:'Credit moved in',render:r=>amount(r,'transferIn')},{key:'transferOut',label:'Credit moved out',render:r=>amount(r,'transferOut')},
    {key:'balance',label:'Balance (− debit / + credit)',render:r=>balanceAmount(r,'balance')},
   ],rows:current.rows});
  }catch(error){current=null;status.textContent=error.message;summary.replaceChildren();vendorsTable.replaceChildren();dozersTable.replaceChildren();pdf.disabled=true;}
 }
 const exportModel=()=>{
  if(!hasFinanceAccess(getCurrentUser()))throw new Error('Finance access is required.');
  store.assertComplete(dataForModule('views/rentalStatements.js'));const model=buildRentalStatement(context(),filterState());
  if(!model.vendors.length)throw new Error('Choose a vendor or rented dozer.');
  if(model.issues.length)throw new Error(model.issues.join(' '));
  return model;
 };
 pdf.addEventListener('click',()=>{try{void printHtmlReport(rentalStatementBodyHtml(exportModel())).catch(error=>window.alert(error.message));}catch(error){window.alert(error.message);}});
 html.addEventListener('click',event=>{
  try{const model=exportModel(),url=URL.createObjectURL(new Blob([buildRentalStatementHtml(model)],{type:'text/html;charset=utf-8'}));html.href=url;html.download='rental-statement-'+(vendor.value||'selected')+'-'+(from.value||'cycle-start')+'-to-'+to.value+'.html';setTimeout(()=>URL.revokeObjectURL(url),60000);}
  catch(error){event.preventDefault();window.alert(error.message);}
 });
 vendor.addEventListener('change',()=>{refreshChoices();refresh();});
 [from,to].forEach(field=>field.addEventListener('change',refresh));
 container._refreshRentalStatements=refresh;
 refreshChoices();refresh();
}
