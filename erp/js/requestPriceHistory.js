// Pure price-reference matching. Approval references are not proof of purchase or payment.
import { requestItemSupplier } from './requestEntryMetadata.js';
const normalized = value => String(value || '').normalize('NFKC').toLowerCase().replace(/^\s*\[[^\]]+\]\s*/, '').replace(/[^a-z0-9.]+/g, ' ').trim().replace(/\s+/g, ' ');
const words = value => normalized(value).split(' ').filter(Boolean).map(w => w.length > 3 && w.endsWith('s') ? w.slice(0,-1) : w);
const key = value => words(value).join(' ');
const unitKey = value => {
 const k=normalized(value);
 return ({pcs:'piece',pc:'piece',pieces:'piece',items:'item',litres:'litre',liters:'litre',liter:'litre',l:'litre',hours:'hour',hrs:'hour',hr:'hour',days:'day',kegs:'keg',sets:'set'})[k] || k;
};
function closeWord(a,b) {
 if(a===b)return true;
 if(Math.min(a.length,b.length)<5 || Math.abs(a.length-b.length)>1)return false;
 let previous=Array.from({length:b.length+1},(_,i)=>i);
 for(let i=1;i<=a.length;i++){const next=[i];for(let j=1;j<=b.length;j++)next[j]=Math.min(next[j-1]+1,previous[j]+1,previous[j-1]+(a[i-1]===b[j-1]?0:1));previous=next;}
 return previous[b.length]<=1;
}
function possibleName(a,b) {
 const x=words(a),y=words(b);
 const digits=v=>v.filter(w=>/\d/.test(w)).sort().join('|');
 if(digits(x)!==digits(y) || !x.length || !y.length)return false;
 const overlap=x.filter(w=>y.some(v=>closeWord(w,v))).length;
 return overlap/Math.max(x.length,y.length)>=0.75;
}
function price(item) {
 const quantity=Number(item.quantity ?? item.qty);
 const rate=Number(item.rate ?? item.price);
 const amount=item.amount == null ? quantity*rate : Number(item.amount);
 if(!(quantity>0) || !(amount>0) || !Number.isFinite(amount))return null;
 const derived=amount/quantity;
 const explicit=item.rate != null || item.price != null;
 if(explicit && (!(rate>0) || !Number.isFinite(rate) || Math.abs(rate*quantity-amount)>Math.max(1,amount*0.001)))return null;
 return derived;
}
export function buildPriceHistory(requests=[], orders=[], suppliers=[]) {
 const vendor=new Map(suppliers.map(s=>[s.id,s.name]));
 const rows=[];
 for(const r of requests) {
  if(!['Paid','Approved','Partially Approved'].includes(r.status) || !/^\d{4}-\d{2}-\d{2}$/.test(r.date || ''))continue;
  for(const item of r.items || [])rows.push({id:r.id,date:r.date,status:r.status,kind:'Fund request',description:item.description || '',quantity:item.quantity,unit:item.unit || '',price:price(item),amount:item.amount,supplier:requestItemSupplier(r,item) || item.accountName || 'Not recorded',supplierLabel:requestItemSupplier(r,item) ? 'Supplier' : 'Payee (supplier not verified)',project:r.project || '',category:r.costHead || '',uncertain:r.status==='Partially Approved' || (r.approvedAmount != null && Number(r.approvedAmount)<(r.items||[]).reduce((s,i)=>s+Number(i.amount||0),0))});
 }
 for(const r of orders) {
  if(r.status!=='Received' || !/^\d{4}-\d{2}-\d{2}$/.test(r.date || ''))continue;
  for(const item of r.items || [])rows.push({id:r.id,date:r.date,status:r.status,kind:'Purchase order',description:item.description || '',quantity:item.qty,unit:item.unit || '',price:price(item),amount:Number(item.qty)*Number(item.price),supplier:vendor.get(r.supplierId) || 'Not recorded',supplierLabel:'Supplier',project:r.project || '',category:'',uncertain:false});
 }
 return rows;
}
export function comparePreviousPrices(request,item,history) {
 const current=price(item), target=key(item.description), unit=unitKey(item.unit);
 const rows=[];
 for(const h of history) {
  if(h.id===request.id || h.date>=request.date || !target || !key(h.description))continue;
  const exact=key(h.description)===target;
  if(!exact && !possibleName(item.description,h.description))continue;
  const reasons=[];
  if(!exact)reasons.push('Similar wording: verify item/specification');
  if(!unit || !unitKey(h.unit))reasons.push('Unit not recorded');
  else if(unit!==unitKey(h.unit))reasons.push('Different unit or pack size');
  if(current===null || h.price===null)reasons.push('Missing or inconsistent quantity/price');
  if(h.uncertain)reasons.push('Partial approval: line price not confirmed');
  if(h.category && request.costHead && h.category!==request.costHead)reasons.push('Different request category');
  if(/\b(and|plus)\b|[+;]/i.test(item.description || '') || /\b(and|plus)\b|[+;]/i.test(h.description))reasons.push('Possible bundled items');
  rows.push({...h,comparable:reasons.length===0,reasons,changePct:reasons.length===0 ? (current-h.price)/h.price*100 : null});
 }
 rows.sort((a,b)=>Number(b.comparable)-Number(a.comparable) || b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
 const comparable=rows.filter(r=>r.comparable), latest=comparable[0];
 return {current,latest:latest || null,count:rows.length,rows:rows.slice(0,5),minimum:comparable.length?Math.min(...comparable.map(r=>r.price)):null};
}
