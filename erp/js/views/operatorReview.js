import {dataForModule} from '../dataRequirements.js';
import {store} from '../store.js';
import {el,formatDate} from '../utils.js';
import {sectionHeader,renderTable} from '../ui.js';
import {getCurrentUser} from '../session.js';
import {hasFinanceAccess,canRequestOperatorAllowance} from '../roleAccess.js';
import {projectDayToday} from '../projectDayWorkspace.js';
import {isOperatorAllowanceWork} from '../rules.js';
import {renderOperatorAllowanceStatements} from './operatorAllowanceStatement.js';
import {isCorrectionOperationType} from '../constants.js';

export function renderOperatorReview(container){
  container.replaceChildren();
  if(!hasFinanceAccess(getCurrentUser())){container.append(el('p',{role:'alert'},'Accounts review access is required.'));return;}
  store.assertComplete(dataForModule('views/operatorReview.js'));
  const root=el('div',{class:'operator-review'}),body=el('div'),tabs=el('div',{class:'tab-bar'});container.append(root);
  root.append(sectionHeader('Operator allowance cross-check','Review saved work, earnings, payments and outstanding balances. This page does not change records.',canRequestOperatorAllowance(getCurrentUser())?el('a',{class:'btn btn-primary',href:'#/operatorAllowances'},'Request checked allowance'):null),tabs,body);
  const buttons=new Map();
  for(const name of ['Allowances','Work records']){const b=el('button',{type:'button',class:'tab-btn',onClick:()=>show(name)},name);buttons.set(name,b);tabs.append(b);}
  function show(name){
    for(const [label,b]of buttons)b.classList.toggle('active',name===label);
    body.replaceChildren();body.classList.remove('operator-work-records');
    if(name==='Allowances')renderOperatorAllowanceStatements(body);else workRecords(body);
  }
  show(new URLSearchParams(location.hash.split('?')[1]||'').get('tab')==='Work records'?'Work records':'Allowances');
}
function workRecords(body){
  const today=projectDayToday(),operations=store.get('operations');
  const ids=[...new Set(operations.map(r=>r.operatorId).filter(Boolean))].sort((a,b)=>(store.find('employees',a)?.name||a).localeCompare(store.find('employees',b)?.name||b));
  const operator=el('select',{'aria-label':'Work-record operator'},[el('option',{value:''},'All operators'),...ids.map(id=>el('option',{value:id},store.find('employees',id)?.name||id))]);
  const from=el('input',{type:'date',value:today.slice(0,7)+'-01','aria-label':'Work records from'}),to=el('input',{type:'date',value:today,'aria-label':'Work records to'});
  const field=(title,input)=>el('label',{class:'field'},[el('span',{class:'field-label'},title),input]);
  body.classList.add('operator-work-records');
  const summary=el('div',{class:'allowance-summary work-record-summary'});
  const status=el('p',{role:'status',class:'section-subtitle'}),table=el('div');
  body.append(el('div',{class:'filter-bar operator-review-filters'},[field('Operator',operator),field('From',from),field('To',to)]),
    el('p',{class:'section-subtitle'},'These are saved daily work reports. Recorded hours are shown as submitted; the allowance eligibility column identifies excluded work. Use the allowance statement for payable earnings and balances.'),summary,status,table);
  function refresh(){
    if(!from.value||!to.value||from.value>to.value){status.textContent='Choose a valid From and To date.';table.replaceChildren();summary.replaceChildren();return;}
    const rows=operations.filter(r=>(!operator.value||r.operatorId===operator.value)&&r.date>=from.value&&r.date<=to.value).slice().sort((a,b)=>String(b.date).localeCompare(String(a.date))||String(a.id).localeCompare(String(b.id)));
    const recordedHours=rows.reduce((sum,r)=>sum+(Number(r.hoursWorked)||0),0);
    summary.replaceChildren(...[['Saved reports',rows.length],['Recorded hours',Math.round(recordedHours*100)/100+' hrs'],['Reports with excluded work',rows.filter(r=>!isOperatorAllowanceWork(r)).length]].map(([label,value])=>el('div',{class:'allowance-summary-item'},[el('span',{},label),el('strong',{},String(value))])));
    status.textContent=rows.length+' saved work report(s).';
    renderTable(table,{tableClass:'operator-work-table',mobileColumns:['date','operatorId','equipment','hoursWorked','allowance'],compactColumns:['date','operatorId','equipment','operationType','hoursWorked','allowance'],columns:[{key:'date',label:'Date',render:r=>formatDate(r.date)},{key:'operatorId',label:'Operator',render:r=>store.find('employees',r.operatorId)?.name||r.operatorId||'Not recorded'},
      {key:'equipment',label:'Dozer'},{key:'siteName',label:'Project',wrap:true},{key:'operationType',label:'Operation',wrap:true},{key:'hoursWorked',label:'Reported hours'},
      {key:'allowance',label:'Work eligible for allowance',render:r=>isOperatorAllowanceWork(r)?'Eligible work — see statement':'Excluded work'},
      {key:'quantity',label:'Result',render:r=>isCorrectionOperationType(r.operationType)?'No new area':r.quantity},{key:'notes',label:'Remarks',wrap:true}],rows,emptyText:'No saved work reports match these filters.'});
  }
  for(const input of [operator,from,to])input.addEventListener('change',refresh);refresh();
}
