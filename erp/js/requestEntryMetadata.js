export function requestItemSupplier(request,item) {
  return String(item?.supplierName || request?.supplierName || '').trim();
}
export const entryKey=value=>String(value||'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
export function entryItemName(value) {
  let name=String(value||'').trim(),previous;
  do{previous=name;name=name.replace(/^\[(?:Category:\s*(?:Maintenance|Manual Operations)|EMG-\d+|D[689][A-Z]?\b[^\]]*|[^\]]*\(Osaro\)|Francis|Muhammed|Shaibu)\]\s*/i,'');}while(name!==previous);
  return name.replace(/\s*\(shared \d+\/\d+\)\s*$/i,'').trim();
}
