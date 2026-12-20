import {formatCurrency,formatDate} from './utils.js';
import {applyProfitCostSelection,profitCostRows,PROFIT_DEFINITIONS} from './profitCostSelection.js';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

export function buildProfitabilityPrintHtml(input,{from,to,projectLabel='All Projects'}={}) {
 const stats=input.map(s=>applyProfitCostSelection(s,s.costSelection));
 if(new Set(stats.map(s=>s.costSelection.join('|'))).size>1)throw Error('Use the same cost selection for every project in one report.');
 const keys=['areaCleared','provisionalRevenue','revenue','totalCost','opsProfit','verifiedProfit','totalProfit'];
 const totals=Object.fromEntries(keys.map(k=>[k,stats.reduce((a,s)=>a+(Number(s[k])||0),0)]));
 const cells=s=>`<td>${Number(s.areaCleared||0).toFixed(2)} ha</td><td>${formatCurrency(s.provisionalRevenue)}</td><td>${formatCurrency(s.revenue)}</td><td>${formatCurrency(s.totalCost)}</td><td>${formatCurrency(s.opsProfit)}</td><td>${formatCurrency(s.verifiedProfit)}</td><td>${formatCurrency(s.totalProfit)}</td>`;
 const costs=stats.length?profitCostRows(stats[0]).map(row=>({...row,amount:stats.reduce((sum,s)=>sum+(profitCostRows(s).find(r=>r.id===row.id)?.amount||0),0)})):[];
 return `<div class="print-meta-grid"><div><strong>Project:</strong> ${esc(projectLabel)}</div><div><strong>Period:</strong> ${esc(from?formatDate(from):'Start')} to ${esc(to?formatDate(to):'Present')}</div></div>
 <p>${esc(stats[0]?.costSelectionLabel||'All costs included.')}</p>
 <table class="print-table"><thead><tr><th>Project</th><th>Area cleared</th><th>Reported work value</th><th>Invoiced revenue</th><th>Included operating costs</th><th>Operations Profit</th><th>Verified Profit</th><th>Total Profit</th></tr></thead>
 <tbody>${stats.map(s=>`<tr><td>${esc(s.project)}</td>${cells(s)}</tr>`).join('')||'<tr><td colspan="8">No projects to show.</td></tr>'}</tbody><tfoot><tr><td>Total</td>${cells(totals)}</tr></tfoot></table>
 <p>${esc(PROFIT_DEFINITIONS)}</p>
 <h3>Costs included and excluded</h3><table class="print-table"><thead><tr><th>Cost category</th><th>Source amount</th><th>Included amount</th><th>Treatment</th></tr></thead><tbody>
 ${costs.map(r=>`<tr><td>${esc(r.label)}</td><td>${formatCurrency(r.amount)}</td><td>${formatCurrency(r.included?r.amount:0)}</td><td>${r.included?(r.operating?'Included in operating costs':'Included below Operations Profit'):'Excluded from this analysis'}</td></tr>`).join('')}
 </tbody></table>`;
}
