import {el} from './utils.js';
import {PROFIT_COSTS,ALL_PROFIT_COST_IDS,normalizeProfitCosts,profitCostSummary} from './profitCostSelection.js';
let currentSelection;
const pickers=new Set();

export function createProfitCostPicker({onChange,initial}={}) {
  let selection=normalizeProfitCosts(initial??currentSelection);
  const summary=el('summary',{}),status=el('p',{class:'section-subtitle','data-profit-cost-summary':''});
  const boxes=PROFIT_COSTS.map(cost=>{const input=el('input',{type:'checkbox','data-profit-cost':cost.id,'aria-label':cost.label});input.checked=selection.includes(cost.id);return {id:cost.id,input,node:el('label',{style:'display:flex;align-items:center;gap:8px;min-height:44px;font-size:14px;'},[input,cost.label])};});
  const details=el('details',{class:'profit-cost-picker',style:'max-width:100%;min-width:0;'},[
    summary,el('p',{class:'section-subtitle'},'Shared across profitability reports for this session. Analysis only; underlying records stay unchanged.'),
    el('div',{style:'display:flex;gap:8px;flex-wrap:wrap;'},[
      ['All costs',ALL_PROFIT_COST_IDS],['Rental + diesel',['rental','diesel']],
      ['Rental + diesel logistics + allowance',['rental','dieselTransport','operator']],
      ['Diesel + logistics',['diesel','dieselTransport','otherLogistics']],
    ].map(([label,ids])=>el('button',{type:'button',class:'btn btn-ghost',onClick:()=>set(ids)},label))),
    el('div',{style:'display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,230px),1fr));gap:0 16px;'},boxes.map(b=>b.node)),
  ]);
  function refresh(){summary.textContent=selection.length===ALL_PROFIT_COST_IDS.length?'Costs included: All':`Costs included: ${selection.length} of ${ALL_PROFIT_COST_IDS.length}`;status.textContent=profitCostSummary(selection);}
  function accept(ids){selection=normalizeProfitCosts(ids);boxes.forEach(b=>b.input.checked=selection.includes(b.id));refresh();onChange?.([...selection]);}
  function set(ids){currentSelection=normalizeProfitCosts(ids);for(const picker of pickers){if(picker.element.isConnected)picker.accept(currentSelection);else pickers.delete(picker);}}
  boxes.forEach(b=>b.input.addEventListener('change',()=>set(boxes.filter(x=>x.input.checked).map(x=>x.id))));refresh();
  const element=el('div',{style:'width:100%;'},[details,status]);
  for(const picker of pickers)if(!picker.element.isConnected)pickers.delete(picker);
  pickers.add({element,accept});
  return {element,getSelection:()=>[...selection]};
}
