export const dieselStatementText=value=>String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
export function statementDisplay(value,kind){
 if(value===null||value===undefined||value==='')return '—';
 if(kind==='number')return Number(value).toLocaleString('en-GB',{maximumFractionDigits:3});
 if(kind==='date'){const [y,m,d]=String(value).split('-');return `${d} ${['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][Number(m)-1]} ${y}`;}
 return String(value);
}
export const DIESEL_STATEMENT_EXPLANATION='Opening = yesterday closing + supplied / drilled + any recorded approved correction. Closing = opening − diesel used. Positive supply adds fuel; negative supply removes fuel. Missing readings are not zero. Figures are recorded or calculated quantities, not a finding of theft.';
export function dieselStatementBodyHtml(model){
 const e=dieselStatementText,c=model.columns;
 return `<div class="diesel-statement-document"><h1>Emagrims Ltd — Diesel Statement</h1><p>${e(model.project||'Permitted projects')} · ${e(statementDisplay(model.from,'date'))} to ${e(statementDisplay(model.to,'date'))}</p>
 <p class="statement-basis">${e(DIESEL_STATEMENT_EXPLANATION)}</p>${model.groups.map(g=>`<section class="statement-dozer"><h2>${e(g.equipment)}</h2>
 <table><thead><tr>${c.map(col=>`<th>${e(col.label)}${col.kind==='number'&&!['hours','hectares'].includes(col.key)?' (L)':''}</th>`).join('')}</tr></thead>
 <tbody>${g.rows.map(r=>`<tr>${c.map(col=>`<td class="${col.kind==='number'?'number':''}${col.key==='closing'&&r.closing<0?' review':''}">${e(statementDisplay(r[col.key],col.kind))}</td>`).join('')}</tr>`).join('')}</tbody>
 </table>${!g.rows.length?'<p>No records match this selection.</p>':''}
 ${g.rows.some(r=>r.hours===null)?'<p class="statement-basis">A dash in hours means no work report was recorded. Zero recorded use does not verify actual consumption.</p>':''}
 ${g.exceptions.length?`<details open class="statement-exceptions"><summary>Corrections, transfers and records to check (${g.exceptions.length})</summary><ul>${g.exceptions.map(x=>`<li><strong>${e(x.date)}:</strong> ${e(x.text)}</li>`).join('')}</ul></details>`:''}</section>`).join('')}</div>`;
}
export const DIESEL_STATEMENT_CSS=`.diesel-statement-document{background:#fff;font-family:Arial,sans-serif;color:#173426;font-size:12px;line-height:1.45}.diesel-statement-document h1{font-size:21px}.diesel-statement-document h2{font-size:17px;margin-top:22px}.diesel-statement-document table{width:100%;border-collapse:collapse;margin:12px 0}.diesel-statement-document th{background:#166534;color:white;text-align:left;padding:9px 7px}.diesel-statement-document td{padding:7px;border-bottom:1px solid #dce5df;vertical-align:top;overflow-wrap:anywhere}.diesel-statement-document .number{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}.diesel-statement-document .review{background:#fee2e2;color:#991b1b}.diesel-statement-document .statement-basis{color:#52645b;font-size:11px}.diesel-statement-document .statement-exceptions{padding:8px;border:1px solid #dce5df;line-height:1.5}.diesel-statement-document li{margin:6px 0}@media print{@page{size:A4 landscape;margin:12mm}.statement-dozer{break-before:page}.statement-dozer:first-of-type{break-before:auto}thead{display:table-header-group}tr{break-inside:avoid}.statement-exceptions{display:block!important}.statement-exceptions ul{display:block!important}}`;
export function buildDieselStatementHtml(model){return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Diesel Statement</title><style>:root{color-scheme:light}html,body{background:#fff;color:#173426}body{margin:22px;max-width:1500px}${DIESEL_STATEMENT_CSS}</style></head><body>${dieselStatementBodyHtml(model)}</body></html>`;}
