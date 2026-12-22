import { buildPriceGlossary, searchPriceGlossary } from './priceGlossary.js';
import { store } from './store.js';
import { getCurrentTier, filterFundRequests } from './session.js';
import { el, formatCurrency, formatDate } from './utils.js';
import { renderTable } from './ui.js';

// Clean list: Date, Item, Unit price. A record without all three is not shown.
export function renderPriceGlossary(container) {
 container.replaceChildren();
 if(!['Admin','Accounts'].includes(getCurrentTier())) {container.appendChild(el('p',{},'Price Glossary is available to Admin and Accounts.'));return;}
 const rows=buildPriceGlossary(filterFundRequests(store.get('fundRequests')),store.get('priceQuotes'))
  .filter(r=>/^\d{4}-\d{2}-\d{2}$/.test(r.date||'')&&r.description&&r.description!=='Unnamed item'&&Number.isFinite(r.price)&&r.price>0);
 const search=el('input',{type:'search',placeholder:'Search item…','aria-label':'Search price glossary',style:'min-width:240px;flex:1;'});
 const from=el('input',{type:'date','aria-label':'Start date'});
 const to=el('input',{type:'date','aria-label':'End date'});
 const field=(label,input)=>el('label',{class:'filter-field'},[el('span',{},label),input]);
 const filters=el('div',{class:'filter-bar'},[field('Search items',search),field('From',from),field('To',to)]);
 const summary=el('p',{role:'status'}),list=el('div');
 container.append(el('h3',{},'Price Glossary'),filters,summary,list);
 function draw() {
  const invalid=from.value&&to.value&&from.value>to.value;
  const matches=invalid?[]:searchPriceGlossary(rows,{query:search.value,from:from.value,to:to.value});
  summary.textContent=invalid?'Start date must be on or before end date.':matches.length+' price(s)';
  renderTable(list,{
   columns:[
    {key:'date',label:'Date',render:r=>formatDate(r.date)},
    {key:'description',label:'Item'},
    {key:'price',label:'Unit price',render:r=>formatCurrency(r.price)},
   ],rows:matches,emptyText:'No prices found.',
  });
 }
 search.addEventListener('input',draw);from.addEventListener('change',draw);to.addEventListener('change',draw);draw();
}
