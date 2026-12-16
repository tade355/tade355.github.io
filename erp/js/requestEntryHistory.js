import { requestLineCategory } from './requestCostClassification.js';
import { entryKey, entryItemName, requestItemSupplier } from './requestEntryMetadata.js';

const units=['litre','keg','piece','set','day','hour','trip','carton'];
const unitName=value=>({l:'litre',litres:'litre',liters:'litre',liter:'litre',pcs:'piece',pc:'piece',pieces:'piece',kegs:'keg',days:'day',hrs:'hour',hours:'hour',sets:'set',trips:'trip'})[entryKey(value)]||String(value||'').trim();
// Established category guidance, used to reject conflicting historical labels.
export function categoryGuideForItem(value) {
  const text=entryKey(value);
  if(/\b(hotel|accommodation|transport|transportation|bike|motorcycle|tacoma)\b/.test(text))return 'Logistics';
  if(/\b(root picking|root pickin|cross cutting)\b/.test(text))return 'Manual Operations';
  if(/\b(hydraulic|engine oil|transmission oil|pump|pumps|heater|injector|kickstarter|kick starter|welding|track repairs?|bulldozer repairs?)\b/.test(text))return 'Maintenance';
  return '';
}
export function buildRequestEntryHistory(requests=[]) {
  const items=new Map(),descriptions=new Map(),suppliers=new Map(),unitRows=new Map(),categories=[];
  const add=(map,value,source,date='',extra={})=>{
    value=String(value||'').trim();const key=entryKey(value);
    const max=map===suppliers?160:map===unitRows?40:240;
    if(!key||value.length>max)return;
    const old=map.get(key);
    if(!old || (extra.known&&!old.known) || (extra.known===old.known&&date>old.date))map.set(key,{value,key,source,date,...extra});
  };
  units.forEach(value=>add(unitRows,value,'Common unit'));
  for(const request of requests){
    if(!['Approved','Paid'].includes(request.status))continue;
    const date=String(request.date||''),source=request.id||'Previous request';
    const description=String(request.description||'').trim();
    if(description && description.length<=220 && !/\b\d{10}\b|receipt|EXTTRF|paid\s+\d|balance\s+b\/?f|payment credit/i.test(description))add(descriptions,description,source,date);
    for(const item of request.items||[]){
      const name=entryItemName(item.description),key=entryKey(name),unit=unitName(item.unit);
      add(items,name,source,date);
      if(unit)add(unitRows,unit,source,date);
      const supplier=requestItemSupplier(request,item);
      if(supplier)add(suppliers,supplier,source,date,{known:true});
      else if(item.accountName)add(suppliers,item.accountName,source,date,{known:false});
      const category=requestLineCategory(request,item),review=item.categoryReview;
      const guide=categoryGuideForItem(name);
      const explicit=/^\[Category:\s*(Maintenance|Manual Operations)\]/i.test(String(item.description||''));
      const reviewed=review?.confirmed===true && review.reviewedByApprover===true && !!review.confirmedBy && review.category===category && entryKey(entryItemName(review.itemDescription||''))===key;
      if(key && category && (!guide||guide===category) && (explicit||reviewed||guide===category))categories.push({key,category,source,date,unit,reviewed:explicit||reviewed});
    }
  }
  return {items:[...items.values()],units:[...unitRows.values()],suppliers:[...suppliers.values()],descriptions:[...descriptions.values()],categories};
}
export function requestTextSuggestions(rows,query,{limit=5,empty=false}={}) {
  const key=entryKey(query);if(!key&&!empty || key.length===1&&!empty)return [];
  const terms=key.split(' ').filter(Boolean);
  return rows.filter(row=>terms.every(term=>row.key.includes(term)))
    .sort((a,b)=>Number(b.known===true)-Number(a.known===true)||Number(b.key.startsWith(key))-Number(a.key.startsWith(key))||b.date.localeCompare(a.date)||a.value.localeCompare(b.value))
    .slice(0,limit);
}
export function suggestRequestCategories(history,names) {
  const keys=new Set(names.map(name=>entryKey(entryItemName(name))).filter(Boolean)),groups=new Map();
  for(const row of history.categories){
    if(!keys.has(row.key))continue;
    const group=groups.get(row.category)||{category:row.category,sources:new Set(),reviewed:false};
    group.sources.add(row.source);group.reviewed ||=row.reviewed;groups.set(row.category,group);
  }
  return [...groups.values()].map(group=>({...group,sources:[...group.sources]}));
}
