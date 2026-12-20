// Read-only analysis choices. Source ledger records are never edited here.
export const PROFIT_COSTS = [
  {id:'rental',label:'Dozer rental'},
  {id:'diesel',label:'Diesel'},
  {id:'dieselTransport',label:'Diesel logistics / transport'},
  {id:'otherLogistics',label:'Other logistics (staff, bikes, hotel, vehicle repairs)'},
  {id:'operator',label:'Operator allowances'},
  {id:'supervisor',label:'Supervisor allowances'},
  {id:'pms',label:'PMS'},
  {id:'lowbed',label:'Lowbed / mobilisation'},
  {id:'vehicle',label:'Vehicle maintenance'},
  {id:'manual',label:'Manual operations'},
  {id:'other',label:'Other operating costs'},
  {id:'maintenance',label:'Dozer maintenance (Total Profit deduction)'},
];
export const ALL_PROFIT_COST_IDS = PROFIT_COSTS.map(c=>c.id);
export const PROFIT_DEFINITIONS = 'Operations Profit = reported work value minus included operating costs. Verified Profit = invoiced revenue minus the same included operating costs. Total Profit = Operations Profit plus included machine recovery minus included dozer maintenance. Internal rental recovery is added back only when rental cost is included. These are profit measures, not cash balances.';
const n=x=>Number(x)||0;
export function normalizeProfitCosts(selection) {
  if(selection==null)return [...ALL_PROFIT_COST_IDS];
  if(!Array.isArray(selection)||selection.some(id=>!ALL_PROFIT_COST_IDS.includes(id)))throw Error('Choose valid profitability cost categories.');
  return ALL_PROFIT_COST_IDS.filter(id=>selection.includes(id));
}
export function profitCostIncluded(selection,id){return normalizeProfitCosts(selection).includes(id);}
export function profitCostSummary(selection) {
  const ids=normalizeProfitCosts(selection);
  if(ids.length===ALL_PROFIT_COST_IDS.length)return 'All costs included.';
  const included=PROFIT_COSTS.filter(c=>ids.includes(c.id)).map(c=>c.label).join(', ')||'None (revenue before costs)';
  const excluded=PROFIT_COSTS.filter(c=>!ids.includes(c.id)).map(c=>c.label).join(', ');
  return `Selected-cost analysis. Included: ${included}. Excluded: ${excluded}.`;
}
const BASIS_FIELDS=['dozerCost','dozerOwned','dozerRented','dozerPartnership','ownedDozerRental','dieselCost','operatorAllowanceCost','logisticsCost','dieselLogistics','actualDieselTransport','actualOperatorTransport','accommodationCost','vehicleLogisticsCost','supervisorSundayAllowance','manualOperationsCost','otherCost','otherWorkflowCosts','pmsCost','pmsTacoma','pmsBikes','pmsUnexplained','pmsWorkflow','lowbedCost','vehicleMaintenanceCost','totalCost','mcRecovered','maintenanceIncurred','netMcRecovered','totalProfit','opsProfit','profit','margin','costPerHa'];
export function profitCostRows(stats) {
  const s=stats.fullCostBasis?{...stats,...stats.fullCostBasis}:stats;
  const dieselTransport=n(s.dieselLogistics)+n(s.actualDieselTransport);
  const values={rental:n(s.dozerCost),diesel:n(s.dieselCost),dieselTransport,
    otherLogistics:n(s.logisticsCost)-dieselTransport,operator:n(s.operatorAllowanceCost),
    supervisor:n(s.supervisorSundayAllowance),pms:n(s.pmsCost),lowbed:n(s.lowbedCost),
    vehicle:n(s.vehicleMaintenanceCost),manual:n(s.manualOperationsCost),
    other:n(s.otherCost)-n(s.supervisorSundayAllowance)-n(s.manualOperationsCost),maintenance:n(s.maintenanceIncurred)};
  const selected=normalizeProfitCosts(stats.costSelection);
  return PROFIT_COSTS.map(c=>({...c,amount:values[c.id],included:selected.includes(c.id),operating:c.id!=='maintenance'}));
}
export function applyProfitCostSelection(stats,selection) {
  const ids=normalizeProfitCosts(selection), all=ids.length===ALL_PROFIT_COST_IDS.length;
  const s=stats.fullCostBasis?{...stats,...stats.fullCostBasis}:stats;
  const rows=profitCostRows({...s,costSelection:ids,fullCostBasis:undefined});
  const selected=id=>ids.includes(id);
  const take=(id,field)=>selected(id)?n(s[field]):0;
  const totalCost=all&&s.totalCost!=null?n(s.totalCost):rows.filter(r=>r.operating&&r.included).reduce((sum,r)=>sum+r.amount,0);
  const opsProfit=all&&s.opsProfit!=null?n(s.opsProfit):n(s.provisionalRevenue)-totalCost;
  const verifiedProfit=all&&s.profit!=null?n(s.profit):n(s.revenue)-totalCost;
  const recovery=take('rental','mcRecovered'), maintenance=take('maintenance','maintenanceIncurred');
  const totalProfit=all&&s.totalProfit!=null?n(s.totalProfit):opsProfit+recovery-maintenance;
  return {...s,fullCostBasis:Object.fromEntries(BASIS_FIELDS.map(k=>[k,s[k]])),
    costSelection:ids,costSelectionLabel:profitCostSummary(ids),fullTotalCost:n(s.totalCost),revenue:n(s.revenue),provisionalRevenue:n(s.provisionalRevenue),
    dozerCost:take('rental','dozerCost'),dozerOwned:take('rental','dozerOwned'),dozerRented:take('rental','dozerRented'),dozerPartnership:take('rental','dozerPartnership'),ownedDozerRental:take('rental','ownedDozerRental'),
    dieselCost:take('diesel','dieselCost'),operatorAllowanceCost:take('operator','operatorAllowanceCost'),
    logisticsCost:rows.filter(r=>r.included&&['dieselTransport','otherLogistics'].includes(r.id)).reduce((a,r)=>a+r.amount,0),
    dieselLogistics:take('dieselTransport','dieselLogistics'),actualDieselTransport:take('dieselTransport','actualDieselTransport'),
    actualOperatorTransport:take('otherLogistics','actualOperatorTransport'),accommodationCost:take('otherLogistics','accommodationCost'),vehicleLogisticsCost:take('otherLogistics','vehicleLogisticsCost'),
    supervisorSundayAllowance:take('supervisor','supervisorSundayAllowance'),manualOperationsCost:take('manual','manualOperationsCost'),
    otherCost:rows.filter(r=>r.included&&['supervisor','manual','other'].includes(r.id)).reduce((a,r)=>a+r.amount,0),otherWorkflowCosts:take('other','otherWorkflowCosts'),
    pmsCost:take('pms','pmsCost'),pmsTacoma:take('pms','pmsTacoma'),pmsBikes:take('pms','pmsBikes'),pmsUnexplained:take('pms','pmsUnexplained'),pmsWorkflow:take('pms','pmsWorkflow'),
    lowbedCost:take('lowbed','lowbedCost'),vehicleMaintenanceCost:take('vehicle','vehicleMaintenanceCost'),
    totalCost,opsProfit,profit:verifiedProfit,verifiedProfit,totalProfit,mcRecovered:recovery,maintenanceIncurred:maintenance,netMcRecovered:recovery-maintenance,
    margin:n(s.revenue)?verifiedProfit/n(s.revenue)*100:null,costPerHa:n(s.areaCleared)?totalCost/n(s.areaCleared):null};
}
export function selectedDozerCosts(values,selection) {
  const ids=normalizeProfitCosts(selection);
  return {dozer:ids.includes('rental')?n(values.dozer):0,diesel:ids.includes('diesel')?n(values.diesel):0,
    logistics:ids.includes('dieselTransport')?n(values.logistics):0,allowance:ids.includes('operator')?n(values.allowance):0};
}
