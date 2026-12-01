import { buildPriceHistory, comparePreviousPrices } from './requestPriceHistory.js';
import { el, formatCurrency, formatDate } from './utils.js';

// Called only inside the CEO/COO approval view, with already accessible store records.
export function priceHistoryPanel(request, history) {
 const panel=el('details', {class:'request-price-history',style:'margin:12px 0;padding:12px;border:1px solid var(--border,#d4ded7);border-radius:10px;'});
 panel.appendChild(el('summary',{style:'cursor:pointer;font-weight:700;'},'Previous-price crosscheck'));
 let rendered=false;
 panel.addEventListener('toggle',()=>{
  if(!panel.open || rendered)return;
  rendered=true;
  panel.appendChild(el('p',{},'Earlier paid/approved requests and received purchase orders only. Dates are request/order dates. These are recorded reference prices, not a guarantee of quality, market price or payment. Possible matches need manual checking; no automatic approval or price change.'));
  for(const item of request.items || []) {
   const result=comparePreviousPrices(request,item,history);
   const box=el('section',{style:'margin:16px 0;overflow-wrap:anywhere;'});
   box.appendChild(el('h4',{},item.description || 'Unnamed item'));
   box.appendChild(el('p',{},'Requested unit price: '+(result.current===null?'Cannot calculate reliably':formatCurrency(result.current))+' / '+(item.unit || 'unit not recorded')));
   if(result.latest)box.appendChild(el('p',{},'Latest comparable: '+formatCurrency(result.latest.price)+' on '+formatDate(result.latest.date)+' · Lowest recorded comparable: '+formatCurrency(result.minimum)+' · Change from latest: '+(result.latest.changePct>=0?'+':'')+result.latest.changePct.toFixed(1)+'%'));
   if(!result.count)box.appendChild(el('p',{},'No earlier matching item found. Check the description, specification and unit before deciding.'));
   else {
    box.appendChild(el('p',{},'Showing '+result.rows.length+' of '+result.count+' reference line(s). Repeated lines can belong to the same transaction; these are not purchase counts.'));
    const table=el('table',{style:'width:100%;font-size:0.9rem;'});
    table.appendChild(el('thead',{},el('tr',{},['Date / source','Supplier / payee','Unit price','Comparison'].map(s=>el('th',{},s)))));
    table.appendChild(el('tbody',{},result.rows.map(h=>{
     const source=el('details',{},[el('summary',{style:'cursor:pointer;'},formatDate(h.date)+' · '+h.id),el('p',{},h.kind+' · '+h.status+' · '+h.description+' · Quantity: '+(h.quantity ?? 'Not recorded')+' · Unit: '+(h.unit || 'Not recorded')+' · Total: '+formatCurrency(h.amount)+' · Project: '+(h.project || 'Not recorded'))]);
     return el('tr',{},[el('td',{},source),el('td',{},h.supplierLabel+': '+h.supplier),el('td',{},h.price===null?'Not reliable':formatCurrency(h.price)+' / '+(h.unit || 'unit not recorded')),el('td',{},h.comparable?'Comparable · '+(h.changePct>=0?'+':'')+h.changePct.toFixed(1)+'% vs this price':'Review: '+h.reasons.join('; '))]);
    })));
    box.appendChild(el('div',{class:'table-wrap'},table));
   }
   panel.appendChild(box);
  }
 });
 return panel;
}
export { buildPriceHistory };
