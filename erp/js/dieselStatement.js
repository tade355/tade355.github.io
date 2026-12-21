import {dieselRatesFor,dieselUsedFor,unitForOperationType} from './constants.js';
import {dieselEquipmentName,compareDieselReports,reconciledDieselDay} from './dieselReportChain.js';
import {isTankLoss,maintenanceFuelDetails,pendingSiteFuelIssues} from './fuelLedger.js';
import {addDays} from './dateUtils.js';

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
 {key:'correction',label:'Balance Reconciliation (not supply)',kind:'number'},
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
 const operations=(ctx.operations||[]).filter(r=>r.date<=to).slice().sort(compareDieselReports);
 const distributions=(ctx.distributions||[]).filter(r=>!r.dieselSuperseded&&r.date<=to);
 const provisional=pendingSiteFuelIssues(distributions,operations).filter(tankIssue);
 const people=new Map((ctx.employees||[]).map(r=>[r.id,r.name]));
 const groups=[];
 for(const equipment of selected){
  const asset=(ctx.inventory||[]).find(a=>dieselEquipmentName(a.name)===equipment);
  const rates=dieselRatesFor(asset);
  const reports=operations.filter(r=>dieselEquipmentName(r.equipment)===equipment);
  const movements=[...distributions,...provisional].filter(r=>(tankIssue(r)&&dieselEquipmentName(r.equipment)===equipment)
   ||(transfer(r)&&(dieselEquipmentName(r.equipment)===equipment||dieselEquipmentName(r.recipient)===equipment)));
  const reportDays=new Map(),moveDays=new Map();
  for(const r of reports){const rows=reportDays.get(r.date)||[];rows.push(r);reportDays.set(r.date,rows);}
  for(const r of movements){const rows=moveDays.get(r.date)||[];rows.push(r);moveDays.set(r.date,rows);}
  const eventDays=[...new Set([...reportDays.keys(),...moveDays.keys()])].sort();
  const firstEvidence=eventDays[0]||from;
  const days=new Set(eventDays);
  for(let date=from;date<=to;date=addDays(date,1))days.add(date);
  let balance=null,ledgerBalance=null,gapOrigin='',lastProject='',lastErpClosing=null;
  const rows=[],exceptions=[];
  for(const date of [...days].sort()){
   const dayReports=reportDays.get(date)||[],dayMoves=moveDays.get(date)||[];
   const projects=[...new Set([...dayReports.map(r=>r.siteName),...dayMoves.map(r=>r.project)].filter(Boolean))];
   const notes=[],sourceNotes=[];let net=0,correction=0,used=0,workHours=0,trekHours=0,hasUse=false;
   for(const r of dayMoves){
    if(tankIssue(r)){net+=number(r.litres);if(r.legacyReport)notes.push('Reported supply is provisional; site confirmation is missing.');}
    else if(transfer(r)){
     if(dieselEquipmentName(r.equipment)===equipment){net-=number(r.litres);
      notes.push(`${r.litres} L ${isTankLoss(r)?'tank loss':maintenanceFuelDetails(r)?'maintenance fuel':r.recipient?'transferred to '+r.recipient:'drilled out'}${r.notes?' — '+r.notes:''}.`);}
     if(dieselEquipmentName(r.recipient)===equipment){net+=number(r.litres);notes.push(`${r.litres} L transferred from ${r.equipment}.`);}
    }
   }
   const previous=balance;
   // Retain the historical movement-ledger calculation for review, independently
   // of the reconciled balance carried into the next day.
   let opening=ledgerBalance===null?null:round(ledgerBalance+net),running=opening;
   const sourceOpen=dayReports.find(r=>dieselNumber(r.openingDiesel));
   if(running===null&&sourceOpen){opening=running=number(sourceOpen.openingDiesel);notes.push('Starting balance uses the first saved ERP opening; earlier balance is not verified.');}
   for(const r of dayReports){
    const h=number(r.hoursWorked),trek=r.operationType==='Trekking';
    const calculated=trek?dieselUsedFor(asset,'Trekking',h):dieselUsedFor(asset,r.operationType,workHours+h)-dieselUsedFor(asset,r.operationType,workHours);
    const fuel=dieselNumber(r.fuelUsed)?number(r.fuelUsed):calculated;
    if(trek)trekHours+=h;else workHours+=h;used+=fuel;hasUse=true;
    if(r.dieselManualOverride&&dieselNumber(r.openingDiesel)&&dieselNumber(r.closingDiesel)){
     if(running!==null){const change=round(number(r.openingDiesel)-running);correction+=change;opening=round(opening+change);}
     else{opening=number(r.openingDiesel)+used-fuel;}
     running=number(r.closingDiesel);
     const endChange=round(running-(number(r.openingDiesel)-fuel));
     if(endChange){correction+=endChange;opening=round(opening+endChange);}
     notes.push('Approved correction: '+(r.dieselOverrideReason||'see ERP report')+'.');
    }else if(running!==null)running=round(running-fuel);
    if(r.notes)sourceNotes.push(r.notes);
   }
   ledgerBalance=running;
   const ledgerOpening=opening,ledgerClosing=running;
   const fallbackOpening=previous===null?(sourceOpen?number(sourceOpen.openingDiesel):null):round(previous+net);
   const reconciled=reconciledDieselDay({reports:dayReports,distributions,equipment,date,fallbackOpening,used});
   opening=reconciled.opening===null?null:round(reconciled.opening);
   balance=reconciled.closing===null?null:round(reconciled.closing);
   const openingAdjustment=opening===null||fallbackOpening===null?0:round(opening-fallbackOpening);
   const closingAdjustment=balance===null||opening===null?0:round(balance-(opening-used));
   correction=round(openingAdjustment+closingAdjustment);
   const lastActivity=dayReports.at(-1);
   const physical=lastActivity&&dieselNumber(lastActivity.measuredClosingDiesel)?number(lastActivity.measuredClosingDiesel):null;
   if(physical===null&&dayReports.some(r=>dieselNumber(r.measuredClosingDiesel)))notes.push('A tank reading was entered before the final activity; an end-of-day reading is still needed.');
   const erpClosing=reconciled.savedClosing;if(erpClosing!==null)lastErpClosing=erpClosing;
   const sourceGap=ledgerClosing!==null&&erpClosing!==null?round(ledgerClosing-erpClosing):0;
   if(Math.abs(sourceGap)>0.5){
    if(!gapOrigin)gapOrigin=date;
    notes.unshift(`Historical ledger review (first difference ${gapOrigin}): movement-ledger closing ${ledgerClosing} L; ERP saved closing ${erpClosing} L; difference ${sourceGap} L. Displayed closing uses the same ERP checkpoint as the dashboard. Source supplies and usage are unchanged.`);
   }else if(erpClosing!==null)gapOrigin='';
   if(Math.abs(correction)>0.000001)notes.push(`Balance reconciliation ${correction} L (not a supply or diesel-use entry). Opening adjustment ${openingAdjustment} L; closing adjustment ${closingAdjustment} L.`);
   if(reconciled.tankMovementToday)notes.push(`Post-report tank movement ${reconciled.tankMovementToday} L is applied once after the saved closing.`);
   const physicalDifference=physical===null||balance===null?null:round(balance-physical);
   if(physicalDifference!==null&&Math.abs(physicalDifference)>0.5)notes.push('Recorded physical reading differs from expected closing. Select Physical Tank Reading and Difference columns to view the figures.');
   const hasEvidence=dayReports.length||dayMoves.length;
   if(projects.length)lastProject=projects.join(', ');
   // No rows before a machine's first evidence; missing site dates remain
   // explicit and do not acquire another project's consumption or transfers.
   const inProject=!project||projects.includes(project)||(!hasEvidence&&lastProject===project)
    ||(!hasEvidence&&date>=firstEvidence&&asset?.currentProject===project&&lastProject==='');
   if(date<from||date>to||!inProject)continue;
   const status=date<firstEvidence?'No record for this date':dayReports.length?'Recorded work':'No work report recorded';
   if(!dayReports.length)notes.push('No work report recorded; zero recorded use does not verify actual consumption.');
   if(opening===null)notes.unshift('Opening balance is not recorded. Closing cannot be confirmed.');
   const hours=hasUse?round(workHours+trekHours):null;
   const normative=dieselUsedFor(asset,'Phase 1',workHours)+dieselUsedFor(asset,'Trekking',trekHours);
   const row={date,equipment,opening,suppliedDrilled:round(net),hours,used:round(used),closing:balance,
    activity:[...new Set(dayReports.map(r=>r.operationType).filter(Boolean))].join(', '),
    hectares:round(dayReports.reduce((s,r)=>s+(unitForOperationType(r.operationType)==='Ha'&&r.operationType!=='Corrections'?number(r.quantity):0),0)),
    physical,difference:physicalDifference,project:projects.join(', ')||lastProject||project,
    manager:[...new Set(dayReports.map(r=>people.get(r.supervisorId)).filter(Boolean))].join(', '),
    correction:round(correction),erpClosing,remarks:[...new Set([...notes,...sourceNotes])].join(' '),status,
    basis:{previous,net:round(net),correction:round(correction),openingAdjustment,closingAdjustment,opening,rates,trekHours,usedAdjustment:round(used-normative),sourceGap,ledgerOpening,ledgerClosing,gapOrigin,hasReport:!!dayReports.length}};
   rows.push(row);
   if(opening===null||correction||Math.abs(sourceGap)>0.5||Math.abs(physicalDifference||0)>0.5||dayMoves.some(r=>transfer(r)||r.legacyReport)||dayReports.some(r=>r.dieselManualOverride))exceptions.push({date,text:[...new Set(notes)].join(' ')});
  }
  groups.push({equipment,rows,exceptions,lastErpClosing,
   totals:{hours:round(rows.reduce((s,r)=>s+number(r.hours),0)),suppliedDrilled:round(rows.reduce((s,r)=>s+r.suppliedDrilled,0)),
    used:round(rows.reduce((s,r)=>s+r.used,0)),hectares:round(rows.reduce((s,r)=>s+r.hectares,0)),
    opening:rows[0]?.opening??null,closing:rows.at(-1)?.closing??null,
    physical:rows.at(-1)?.date===to?rows.at(-1).physical:null,difference:rows.at(-1)?.date===to?rows.at(-1).difference:null}});
 }
 return {from,to,project,columns:selectedColumns,groups,rowCount:groups.reduce((s,g)=>s+g.rows.length,0)};
}
