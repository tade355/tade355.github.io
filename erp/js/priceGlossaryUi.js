import { buildPriceGlossary, searchPriceGlossary, groupPriceGlossary, GLOSSARY_SOURCES } from './priceGlossary.js';
import { store } from './store.js';
import { getCurrentTier, filterFundRequests } from './session.js';
import { el, formatCurrency, formatDate } from './utils.js';
import { renderTable } from './ui.js';

export function renderPriceGlossary(container) {
 container.replaceChildren();
 if(!['Admin','Accounts'].includes(getCurrentTier())) {container.appendChild(el('p',{},'Price Glossary is available to Admin and Accounts.'));return;}
 const quotes=store.get('priceQuotes');
 const rows=buildPriceGlossary(filterFundRequests(store.get('fundRequests')),quotes);
 const search=el('input',{type:'search',placeholder:'Search item, supplier/payee, project or request number…','aria-label':'Search price glossary',style:'min-width:240px;flex:1;'});
 const from=el('input',{type:'date','aria-label':'Price glossary start date'});
 const to=el('input',{type:'date','aria-label':'Price glossary end date'});
 const source=el('select',{'aria-label':'Price source'},[el('option',{value:''},'All sources'),el('option',{value:'request'},GLOSSARY_SOURCES.request),el('option',{value:'quote'},GLOSSARY_SOURCES.quote)]);
 const field=(label,input)=>el('label',{class:'filter-field'},[el('span',{},label),input]);
 const filters=el('div',{class:'filter-bar'},[field('Search items',search),field('Source',source),field('From',from),field('To',to)]);
 container.append(el('h3',{},'Price Glossary'),el('p',{class:'section-subtitle'},'Search previously approved or paid request items, plus historical quotes from maintenance chats. Select an item to see its dated price history. Request dates are not payment dates, and approval does not mean payment. Quotes are unverified evidence of what was asked or paid, not an approved price list. Partially approved totals without confirmed line prices are excluded. A payee is not necessarily a supplier. Units and pack sizes stay separate.'),filters);
 const summary=el('p',{role:'status'}),list=el('div'),history=el('section',{'aria-label':'Selected item price history'});
 container.append(summary,list,history);
 let selected='';
 function drawHistory() {
  history.replaceChildren();
  if(!selected)return;
  const selectedRows=searchPriceGlossary(rows,{from:from.value,to:to.value,selected,source:source.value});
  const first=selectedRows[0];
  history.append(el('h3',{},first?first.description+' — price history':'No records in selected period'),el('button',{type:'button',class:'btn btn-ghost',onClick:()=>{selected='';drawHistory();}},'Close item history'));
  const historyTable=el('div');history.appendChild(historyTable);
  renderTable(historyTable,{
   columns:[
    {key:'date',label:'Date',render:r=>formatDate(r.date)},
    {key:'id',label:'Request / quote'},
    {key:'source',label:'Source',render:r=>el('span',{class:'pill '+(r.source==='quote'?'pill-warning':'pill-good')},r.source==='quote'?GLOSSARY_SOURCES.quote:GLOSSARY_SOURCES.request)},
    {key:'quantity',label:'Quantity',render:r=>r.quantity ?? 'Not recorded'},
    {key:'unit',label:'Unit / pack',render:r=>r.unit || 'Not recorded'},
    {key:'price',label:'Rate per unit',render:r=>r.price===null?'Not reliable':formatCurrency(r.price)},
    {key:'amount',label:'Line amount',render:r=>formatCurrency(r.amount)},
    {key:'supplier',label:'Supplier / payee',render:r=>r.supplier+' ('+r.supplierLabel+')'},
    {key:'project',label:'Project'},
    {key:'status',label:'Status'},
    {key:'description',label:'Original item',render:r=>r.originalDescription},
   ],rows:selectedRows,emptyText:'No approved prices in this period.',
  });
 }
 function draw() {
  const invalid=from.value&&to.value&&from.value>to.value;
  const matches=invalid?[]:searchPriceGlossary(rows,{query:search.value,from:from.value,to:to.value,source:source.value});
  const groups=groupPriceGlossary(matches);
  summary.textContent=invalid?'Start date must be on or before end date.':groups.length+' item/unit group(s) · '+matches.length+' price record(s) ('+matches.filter(r=>r.source==='quote').length+' unverified quote(s)). Units and pack sizes remain separate; no unit conversions are assumed.';
  list.replaceChildren();
  renderTable(list,{
   columns:[
    {key:'description',label:'Item'},
    {key:'unit',label:'Unit / pack',render:g=>g.unit||'Not recorded'},
    {key:'latestDate',label:'Latest date',render:g=>formatDate(g.latest.date)},
    {key:'latestRate',label:'Latest recorded rate',render:g=>g.latest.price===null?'Not reliable':formatCurrency(g.latest.price)},
    {key:'range',label:'Lowest to highest rate',render:g=>g.lowest===null?'Not reliable':(g.lowest===g.highest?formatCurrency(g.lowest):formatCurrency(g.lowest)+' to '+formatCurrency(g.highest))},
    {key:'latestAmount',label:'Latest line amount',render:g=>formatCurrency(g.latest.amount)},
    {key:'records',label:'Records',render:g=>g.rows.length+(g.sources.includes('quote')?(g.sources.includes('request')?' (incl. quotes)':' (quotes only)'):'')},
    {key:'view',label:'History',render:g=>el('button',{type:'button',class:'btn btn-ghost btn-sm',onClick:()=>{selected=g.key;drawHistory();history.scrollIntoView({behavior:'smooth',block:'start'});}},'View prices')},
   ],rows:groups,emptyText:'No items found. Try another item name or widen the dates.',
  });
  drawHistory();
 }
 search.addEventListener('input',()=>{selected='';draw();});
 source.addEventListener('change',()=>{selected='';draw();});
 from.addEventListener('change',draw);to.addEventListener('change',draw);draw();
}
