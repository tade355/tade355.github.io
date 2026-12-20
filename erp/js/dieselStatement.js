import {dieselEquipmentName} from './dieselReportChain.js';
import {dieselTankDays} from './dieselTankLedger.js';

export const DIESEL_STATEMENT_COLUMNS=[
 {key:'date',label:'Date',kind:'date'},
 {key:'opening',label:'Opening Diesel',kind:'number'},
 {key:'suppliedDrilled',label:'Supplied / Drilled',kind:'number'},
 {key:'hours',label:'Hours Worked',kind:'number'},
 {key:'used',label:'Diesel Used',kind:'number'},
 {key:'closing',label:'Closing Diesel',kind:'number'},
 {key:'activity',label:'Activity',kind:'text'},
 {key:'hectares',label:'Hectares',kind:'number'},
 {key:'physical',label:'Physical Tank Reading',kind:'number'},
 {key:'difference',label:'Difference (Expected − Physical)',kind:'number'},
 {key:'project',label:'Project',kind:'text'},
 {key:'manager',label:'Supervisor / Manager',kind:'text'},
 {key:'correction',label:'Approved Balance Correction',kind:'number'},
 {key:'erpClosing',label:'ERP Saved Closing',kind:'number'},
 {key:'remarks',label:'Remarks',kind:'text'},
];
export const DEFAULT_DIESEL_STATEMENT_COLUMNS=DIESEL_STATEMENT_COLUMNS.slice(0,6).map(c=>c.key);
export const dieselNumber=value=>value!==null&&value!==undefined&&value!==''&&Number.isFinite(Number(value));
const number=value=>dieselNumber(value)?Number(value):0;
const round=value=>Math.round(value*1e6)/1e6;
const validDate=value=>/^\d{4}-\d{2}-\d{2}$/.test(value||'')&&!Number.isNaN(Date.parse(value))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
const tankIssue=row=>(row.purpose||'Dozer')==='Dozer'&&!/not tank fuel|maintenance diesel/i.test(row.notes||'');
const transfer=row=>['Tank Transfer','Tank Drill'].includes(row.purpose);

export function statementColumns(keys=DEFAULT_DIESEL_STATEMENT_COLUMNS){
 const byKey=new Map(DIESEL_STATEMENT_COLUMNS.map(c=>[c.key,c]));
 return [...new Set(keys)].filter(key=>byKey.has(key)).map(key=>byKey.get(key));
}

// Caller provides only project-permitted data. Historical machines remain
// selectable even after moving, maintenance, demobilisation or roster removal.
export function dieselStatementDozers(ctx,{project='',from='',to='9999-12-31'}={}){
 const names=new Set(),add=name=>{if(name)names.add(dieselEquipmentName(name));};
 for(const asset of ctx.inventory||[])if((!asset.category||asset.category==='Heavy Equipment')&&(!project||asset.currentProject===project||asset.location===project))add(asset.name);
 for(const row of ctx.operations||[])if(row.date<=to&&(!from||row.date>=from)&&(!project||row.siteName===project))add(row.equipment);
 for(const row of ctx.distributions||[])if(!row.dieselSuperseded&&row.date<=to&&(!from||row.date>=from)&&(!project||row.project===project)){
  if(tankIssue(row)||transfer(row))add(row.equipment);
  if(transfer(row))add(row.recipient);
 }
 return [...names].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}));
}

export function buildDieselStatement(ctx,{from,to,project='',dozers=[],columns=DEFAULT_DIESEL_STATEMENT_COLUMNS}={}){
 if(!validDate(from)||!validDate(to)||from>to)throw new Error('Choose a valid start date and end date.');
 if((Date.parse(to)-Date.parse(from))/86400000>3660)throw new Error('Choose a period of ten years or less.');
 const selectedColumns=statementColumns(columns);if(!selectedColumns.length)throw new Error('Select at least one column.');
 const eligible=new Set(dieselStatementDozers(ctx,{project,from,to}));
 const selected=[...new Set(dozers.map(dieselEquipmentName))].filter(n=>eligible.has(n));
 if(!selected.length)throw new Error('Select at least one dozer for this project and period.');
 const groups=[];
 for(const equipment of selected){
  const asset=(ctx.inventory||[]).find(a=>dieselEquipmentName(a.name)===equipment);
  const ledger=dieselTankDays(ctx,{equipment,from,to});
  const rows=ledger.rows.filter(row=>{
   return !project || row.project.split(', ').includes(project) || (!row.project&&asset?.currentProject===project);
  });
  const dates=new Set(rows.map(r=>r.date));
  const exceptions=ledger.exceptions.filter(r=>dates.has(r.date));
  const lastErpClosing=ledger.lastErpClosing;
  groups.push({equipment,rows,exceptions,lastErpClosing,
   totals:{hours:round(rows.reduce((s,r)=>s+number(r.hours),0)),suppliedDrilled:round(rows.reduce((s,r)=>s+r.suppliedDrilled,0)),
    used:round(rows.reduce((s,r)=>s+r.used,0)),hectares:round(rows.reduce((s,r)=>s+r.hectares,0)),
    opening:rows[0]?.opening??null,closing:rows.at(-1)?.closing??null,
    physical:rows.at(-1)?.date===to?rows.at(-1).physical:null,difference:rows.at(-1)?.date===to?rows.at(-1).difference:null}});
 }
 return {from,to,project,columns:selectedColumns,groups,rowCount:groups.reduce((s,g)=>s+g.rows.length,0)};
}
