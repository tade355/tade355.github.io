import { buildPriceHistory } from './requestPriceHistory.js';
const text = value => String(value || '').normalize('NFKC').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim().replace(/\s+/g,' ');
// Same unit written two ways (pcs / piece, litres / litre) must group together.
const UNITS = {pcs:'piece',pc:'piece',pieces:'piece',items:'item',litres:'litre',liters:'litre',liter:'litre',l:'litre',hours:'hour',hrs:'hour',hr:'hour',days:'day',kegs:'keg',sets:'set',gallons:'gallon',pairs:'pair',sides:'side'};
const unitText = value => { const t = text(value); return UNITS[t] || t; };
export const GLOSSARY_SOURCES = { request: 'Approved or paid request', quote: 'Quote (unverified)' };
function quoteRows(quotes) {
 return (quotes || []).filter(q => q && /^\d{4}-\d{2}-\d{2}$/.test(q.quoteDate || q.date || '') && Number(q.unitPrice) > 0).map(q => {
  const description = [q.item, q.specification].filter(Boolean).join(' - ') || 'Unnamed item';
  const quantity = Number(q.quantity) > 0 ? Number(q.quantity) : null;
  const price = Number(q.unitPrice);
  return {id:q.id || 'PQ', date:q.quoteDate || q.date, status:q.quoteStatus || 'Quoted', kind:'Chat quote', source:'quote',
   description:q.item || 'Unnamed item', originalDescription:description, quantity, unit:q.unit || '', price,
   amount:Number(q.lineAmount) > 0 ? Number(q.lineAmount) : (quantity ? quantity * price : price),
   supplier:'Not recorded', supplierLabel:q.source || 'chat quote', project:'', category:q.category || '', note:q.note || '',
   key:text(q.item) + '|' + unitText(q.unit), search:text([q.item, q.specification, q.id, q.category, q.unit, q.source, 'quote chat unverified'].join(' '))};
 });
}
export function buildPriceGlossary(requests, quotes = []) {
 const fromRequests = buildPriceHistory(requests).filter(r=>!r.uncertain).map(r=>{
  const description=r.description.replace(/^\s*\[[^\]]+\]\s*/,'').trim() || 'Unnamed item';
  return {...r,source:'request',originalDescription:r.description,description,key:text(description)+'|'+unitText(r.unit),search:text([description,r.supplier,r.id,r.category,r.project,r.unit].join(' '))};
 });
 return [...fromRequests, ...quoteRows(quotes)];
}
export function searchPriceGlossary(rows,{query='',from='',to='',selected='',source=''}={}) {
 const terms=text(query).split(' ').filter(Boolean);
 return rows.filter(r=>(!from||r.date>=from)&&(!to||r.date<=to)&&(!selected||r.key===selected)&&(!source||r.source===source)&&terms.every(t=>r.search.includes(t))).sort((a,b)=>b.date.localeCompare(a.date)||b.id.localeCompare(a.id,undefined,{numeric:true}));
}
export function groupPriceGlossary(rows) {
 const groups=new Map();
 for(const r of rows) {
  let g=groups.get(r.key);
  if(!g){g={key:r.key,description:r.description,unit:r.unit,rows:[]};groups.set(r.key,g);}
  g.rows.push(r);
 }
 return [...groups.values()].map(g=>{
  const sorted=searchPriceGlossary(g.rows);
  const rates=sorted.map(r=>r.price).filter(p=>p!==null&&p!==undefined&&Number.isFinite(p));
  return {...g,rows:sorted,latest:sorted[0],lowest:rates.length?Math.min(...rates):null,highest:rates.length?Math.max(...rates):null,sources:[...new Set(sorted.map(r=>r.source))]};
 }).sort((a,b)=>a.description.localeCompare(b.description)||a.unit.localeCompare(b.unit));
}
