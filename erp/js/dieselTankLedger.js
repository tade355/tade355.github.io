// One tank ledger for forms, dashboards, statements and downloads. The selected
// display period never truncates historical carry-forward. Physical readings
// and pending supply are comparisons only; explicit corrections remain visible.
import {dieselRatesFor,dieselUsedFor,unitForOperationType} from './constants.js';
import {dieselEquipmentName,compareDieselReports,transferAfterDieselReading} from './dieselReportOrder.js';
import {isTankLoss,maintenanceFuelDetails} from './fuelLedger.js';
import {addDays} from './dateUtils.js';
const dieselNumber=value=>value!==null&&value!==undefined&&value!==''&&Number.isFinite(Number(value));
const number=value=>dieselNumber(value)?Number(value):0;
const round=value=>Math.round(value*1e6)/1e6;
const tankIssue=row=>(row.purpose||'Dozer')==='Dozer'&&!/not tank fuel|maintenance diesel/i.test(row.notes||'');
const transfer=row=>['Tank Transfer','Tank Drill'].includes(row.purpose);
export function dieselTankDays(ctx,{equipment,from='0001-01-01',to='9999-12-31'}={}){
 equipment=dieselEquipmentName(equipment);
 const operations=(ctx.operations||[]).filter(r=>r.date<=to).slice().sort(compareDieselReports);
 const distributions=(ctx.distributions||[]).filter(r=>!r.dieselSuperseded&&r.date<=to);
 const people=new Map((ctx.employees||[]).map(r=>[r.id,r.name]));
  const asset=(ctx.inventory||[]).find(a=>dieselEquipmentName(a.name)===equipment);
  const rates=dieselRatesFor(asset);
  const reports=operations.filter(r=>dieselEquipmentName(r.equipment)===equipment);
  const movements=distributions.filter(r=>(tankIssue(r)&&dieselEquipmentName(r.equipment)===equipment)
   ||(transfer(r)&&(dieselEquipmentName(r.equipment)===equipment||dieselEquipmentName(r.recipient)===equipment)));
  const reportDays=new Map(),moveDays=new Map();
  for(const r of reports){const rows=reportDays.get(r.date)||[];rows.push(r);reportDays.set(r.date,rows);}
  for(const r of movements){const rows=moveDays.get(r.date)||[];rows.push(r);moveDays.set(r.date,rows);}
  const eventDays=[...new Set([...reportDays.keys(),...moveDays.keys()])].sort();
  const firstEvidence=eventDays[0]||from;
  const days=new Set(eventDays);
  if(from!=='0001-01-01')for(let date=from;date<=to;date=addDays(date,1))days.add(date);
  let balance=null,lastProject='',lastErpClosing=null;
  const rows=[],exceptions=[],reportBalances=new Map();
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
   const override=dayReports.filter(r=>r.dieselManualOverride).at(-1);
   const afterOverride=override?dayMoves.filter(r=>transfer(r)&&transferAfterDieselReading(r,override)):[];
   const deferred=afterOverride.reduce((sum,r)=>sum+(dieselEquipmentName(r.recipient)===equipment?number(r.litres):0)-(dieselEquipmentName(r.equipment)===equipment?number(r.litres):0),0);
   const previous=balance;
   let opening=balance===null?null:round(balance+net-deferred),running=opening;
   const sourceOpen=dayReports.find(r=>dieselNumber(r.openingDiesel));
   const sourceClose=dayReports.find(r=>dieselNumber(r.closingDiesel));
   if(running===null&&sourceOpen){opening=running=number(sourceOpen.openingDiesel);notes.push('Starting balance uses the first saved ERP opening; earlier balance is not verified.');}
   else if(running===null&&sourceClose){opening=running=number(sourceClose.closingDiesel)+number(sourceClose.fuelUsed);notes.push('Starting balance uses the earliest saved closing plus recorded use; earlier opening is not verified.');}
   if(dayReports.some(r=>number(r.managerDieselSupplied??r.dieselSupplied)>0)&&!dayMoves.some(tankIssue))notes.push('Reported supply awaiting confirmation is excluded from the calculated balance.');
   for(const r of dayReports){
    const h=number(r.hoursWorked),trek=r.operationType==='Trekking';
    const calculated=trek?dieselUsedFor(asset,'Trekking',h):dieselUsedFor(asset,r.operationType,workHours+h)-dieselUsedFor(asset,r.operationType,workHours);
    const fuel=dieselNumber(r.fuelUsed)?number(r.fuelUsed):calculated;
    if(trek)trekHours+=h;else workHours+=h;used+=fuel;hasUse=true;
    const reportOpening=running;
    if(r.dieselManualOverride&&dieselNumber(r.openingDiesel)&&dieselNumber(r.closingDiesel)){
     if(running!==null){const change=round(number(r.openingDiesel)-running);correction+=change;opening=round(opening+change);}
     else{opening=number(r.openingDiesel)+used-fuel;}
     running=number(r.closingDiesel);
     const endChange=round(running-(number(r.openingDiesel)-fuel));
     if(endChange){correction+=endChange;opening=round(opening+endChange);}
     notes.push('Approved correction: '+(r.dieselOverrideReason||'see ERP report')+'.');
    }else if(running!==null)running=round(running-fuel);
    if(r.id)reportBalances.set(r.id,{opening:reportOpening,closing:running});
    if(r.notes)sourceNotes.push(r.notes);
   }
   if(running!==null&&deferred){
    running=round(running+deferred);opening=round(opening+deferred);
    const last=dayReports.at(-1);if(last?.id)reportBalances.set(last.id,{...reportBalances.get(last.id),closing:running});
   }
   balance=running;
   const lastActivity=dayReports.at(-1);
   const physical=lastActivity&&dieselNumber(lastActivity.measuredClosingDiesel)?number(lastActivity.measuredClosingDiesel):null;
   if(physical===null&&dayReports.some(r=>dieselNumber(r.measuredClosingDiesel)))notes.push('A tank reading was entered before the final activity; an end-of-day reading is still needed.');
   const saved=dayReports.filter(r=>dieselNumber(r.closingDiesel)).at(-1);
   const erpClosing=saved?number(saved.closingDiesel):null;if(saved)lastErpClosing=erpClosing;
   const sourceGap=balance!==null&&erpClosing!==null?round(balance-erpClosing):0;
   if(Math.abs(sourceGap)>0.5)notes.unshift(`Balance review: statement ${balance} L; ERP saved closing ${erpClosing} L. No balancing deduction has been invented.`);
   const physicalComparable=!!lastActivity&&!dayMoves.some(r=>transfer(r)&&transferAfterDieselReading(r,lastActivity));
   if(physical!==null&&!physicalComparable)notes.push('Tank movements were recorded after the physical reading; a new reading is needed for a closing comparison.');
   const physicalDifference=physical===null||balance===null||!physicalComparable?null:round(balance-physical);
   if(physicalDifference!==null&&Math.abs(physicalDifference)>0.5)notes.push('Recorded physical reading differs from expected closing. Select Physical Tank Reading and Difference columns to view the figures.');
   const hasEvidence=dayReports.length||dayMoves.length;
   if(projects.length)lastProject=projects.join(', ');
   // No rows before a machine's first evidence; missing site dates remain
   // explicit and do not acquire another project's consumption or transfers.
   if(date<from||date>to)continue;
   const status=date<firstEvidence?'No record for this date':dayReports.length?'Recorded work':'No work report recorded';
   if(!dayReports.length)notes.push('No work report recorded; zero recorded use does not verify actual consumption.');
   if(opening===null)notes.unshift('Opening balance is not recorded. Closing cannot be confirmed.');
   const hours=hasUse?round(workHours+trekHours):null;
   const normative=dieselUsedFor(asset,'Phase 1',workHours)+dieselUsedFor(asset,'Trekking',trekHours);
   const row={date,equipment,opening,suppliedDrilled:round(net),hours,used:round(used),closing:balance,
    activity:[...new Set(dayReports.map(r=>r.operationType).filter(Boolean))].join(', '),
    hectares:round(dayReports.reduce((s,r)=>s+(unitForOperationType(r.operationType)==='Ha'&&r.operationType!=='Corrections'?number(r.quantity):0),0)),
    physical,physicalComparable,difference:physicalDifference,project:projects.join(', ')||lastProject||'',
    manager:[...new Set(dayReports.map(r=>people.get(r.supervisorId)).filter(Boolean))].join(', '),
    correction:round(correction),erpClosing,remarks:[...new Set([...notes,...sourceNotes])].join(' '),status,
    basis:{previous,net:round(net),correction:round(correction),opening,rates,trekHours,usedAdjustment:round(used-normative),sourceGap,hasReport:!!dayReports.length}};
   rows.push(row);
   if(opening===null||correction||Math.abs(sourceGap)>0.5||Math.abs(physicalDifference||0)>0.5||dayMoves.some(r=>transfer(r)||r.legacyReport)||dayReports.some(r=>r.dieselManualOverride))exceptions.push({date,text:[...new Set(notes)].join(' ')});
  }
 return {rows,exceptions,lastErpClosing,reportBalances};
}

// Derived display values only: never rewrite the original report or audit trail.
export function dieselReportBalances(ctx){
 const result=new Map();
 const names=new Set((ctx.operations||[]).map(r=>dieselEquipmentName(r.equipment)));
 for(const equipment of names)for(const [id,balance] of dieselTankDays(ctx,{equipment}).reportBalances)result.set(id,balance);
 return result;
}
