import { buildPriceHistory } from './requestPriceHistory.js';
const text = value => String(value || '').normalize('NFKC').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim().replace(/\s+/g,' ');
export function buildPriceGlossary(requests) {
 return buildPriceHistory(requests).filter(r=>!r.uncertain).map(r=>{
  const description=r.description.replace(/^\s*\[[^\]]+\]\s*/,'').trim() || 'Unnamed item';
  return {...r,originalDescription:r.description,description,key:text(description)+'|'+text(r.unit),search:text([description,r.supplier,r.id,r.category,r.project,r.unit].join(' '))};
 });
}
export function searchPriceGlossary(rows,{query='',from='',to='',selected=''}={}) {
 const terms=text(query).split(' ').filter(Boolean);
 return rows.filter(r=>(!from||r.date>=from)&&(!to||r.date<=to)&&(!selected||r.key===selected)&&terms.every(t=>r.search.includes(t))).sort((a,b)=>b.date.localeCompare(a.date)||b.id.localeCompare(a.id,undefined,{numeric:true}));
}
export function groupPriceGlossary(rows) {
 const groups=new Map();
 for(const r of rows) {
  let g=groups.get(r.key);
  if(!g){g={key:r.key,description:r.description,unit:r.unit,rows:[]};groups.set(r.key,g);}
  g.rows.push(r);
 }
 return [...groups.values()].map(g=>{const sorted=searchPriceGlossary(g.rows);return {...g,rows:sorted,latest:sorted[0]};}).sort((a,b)=>a.description.localeCompare(b.description)||a.unit.localeCompare(b.unit));
}
