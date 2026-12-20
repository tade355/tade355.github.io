import { addDays } from './dateUtils.js';
import { buildFuelingRoster } from './fuelingRoster.js';
import { dieselEquipmentName, compareDieselReports, transferAfterDieselReading } from './dieselReportChain.js';
import { siteFuelIssues, siteFuelComparisons, siteFuelRecoveries, isTankLoss, maintenanceFuelDetails } from './fuelLedger.js';
import { reconcileSiteDay } from './dieselReconciliation.js';
import { mergeDieselReceipts } from './dieselSupply.js';
import { DIESEL_READING_VARIANCE_LITRES } from './rules.js';
import { isHaOperationType } from './constants.js';
import { KNOWN_PROJECT_REDEPLOYMENTS } from './dailyDashboardData.js';

const n = value => Number(value) || 0;
const reading = value => value !== '' && value != null && Number.isFinite(Number(value));
const same = (a,b) => dieselEquipmentName(a) === dieselEquipmentName(b);
const sum = (rows,fn) => rows.reduce((total,row)=>total+fn(row),0);
const movementNote = row => {
  const maintenance=maintenanceFuelDetails(row);
  if(maintenance)return `${maintenance.kind} · ${maintenance.hours} hour(s)${maintenance.reason?' · '+maintenance.reason:''}`;
  return String(row.notes||'').replace(/^\[TANK LOSS\]\s*/,'');
};
export function projectDayToday(now=new Date()) {
  const parts=new Intl.DateTimeFormat('en-GB',{timeZone:'Africa/Lagos',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);
  return ['year','month','day'].map(name=>parts.find(p=>p.type===name).value).join('-');
}
export function projectPreparationSource(project,date){return `Project preparation · ${project} · ${date}`;}

// Read-only explanation of the same ledger rows used by the daily dashboard.
// Differences are exposed for review, never booked as invented fuel movements.
export function projectDieselStatement(ctx,{project,date,roster=[],ledgerRows=[]}) {
  const distributions=(ctx.distributions||[]).filter(row=>!row.dieselSuperseded);
  const operations=(ctx.operations||[]).filter(row=>row.siteName===project&&row.date===date);
  const issues=siteFuelIssues(distributions,ctx.operations||[]).filter(row=>row.project===project&&row.date===date);
  const dayMovements=distributions.filter(row=>row.date===date&&['Tank Transfer','Tank Drill'].includes(row.purpose));
  const names=[...new Set([...roster.map(row=>row.equipment),...ledgerRows.map(row=>row.equipment),...operations.map(row=>row.equipment),
    ...issues.map(row=>row.equipment),...dayMovements.filter(row=>row.project===project).flatMap(row=>[row.equipment,row.purpose==='Tank Transfer'?row.recipient:null])].filter(Boolean).map(dieselEquipmentName))];
  return names.map(equipment=>{
    const ledger=ledgerRows.find(row=>same(row.equipment,equipment));
    const reports=operations.filter(row=>same(row.equipment,equipment)).slice().sort(compareDieselReports);
    const supply=issues.filter(row=>same(row.equipment,equipment)&&(row.purpose||'Dozer')==='Dozer'&&!/not tank fuel|maintenance diesel/i.test(row.notes||''));
    const confirmed=sum(supply.filter(row=>!row.legacyReport),row=>n(row.litres));
    const provisional=sum(supply.filter(row=>row.legacyReport),row=>n(row.litres));
    const hasConfirmation=distributions.some(row=>row.project===project&&row.date===date&&same(row.equipment,equipment)&&(row.purpose||'Dozer')==='Dozer');
    const outgoing=dayMovements.filter(row=>same(row.equipment,equipment));
    const incoming=dayMovements.filter(row=>row.purpose==='Tank Transfer'&&same(row.recipient,equipment));
    const transferIn=sum(incoming,row=>n(row.litres));
    const tankLoss=sum(outgoing.filter(isTankLoss),row=>n(row.litres));
    const maintenance=sum(outgoing.filter(row=>maintenanceFuelDetails(row)),row=>n(row.litres));
    const drilledOut=sum(outgoing.filter(row=>!isTankLoss(row)&&!maintenanceFuelDetails(row)),row=>n(row.litres));
    const otherMovement=transferIn-drilledOut-tankLoss-maintenance;
    const carryover=ledger?.statementBasis?.carryover ?? null;
    const used=ledger? n(ledger.used):sum(reports,row=>n(row.fuelUsed));
    const movementClosing=carryover===null?null:carryover+confirmed+otherMovement-used;
    const expected=ledger?.calculatedClosing??null;
    const basisDifference=expected===null||movementClosing===null?null:expected-movementClosing;
    const physicalReport=reports.filter(row=>reading(row.measuredClosingDiesel)).at(-1);
    const physical=physicalReport?Number(physicalReport.measuredClosingDiesel):null;
    const laterMovements=physicalReport?[...outgoing,...incoming].filter(row=>transferAfterDieselReading(row,physicalReport)):[];
    const comparable=physical!==null&&expected!==null&&!laterMovements.length;
    const variance=comparable?physical-expected:null;
    const pending=reports.filter(row=>row.dieselSafeguardVersion===1&&!row.dieselFinalized);
    const needsBasisReview=basisDifference!==null&&Math.abs(basisDifference)>DIESEL_READING_VARIANCE_LITRES;
    const needsVarianceReview=variance!==null&&Math.abs(variance)>DIESEL_READING_VARIANCE_LITRES;
    const needsFuelReview=expected!==null&&expected < -DIESEL_READING_VARIANCE_LITRES;
    const status=needsFuelReview?'Consumption exceeds available fuel':needsVarianceReview?'Physical variance — investigate':pending.length?'Confirmation / review pending':needsBasisReview?'Opening basis needs review':laterMovements.length?'Movement after physical reading':physical===null?'Physical reading not recorded':expected===null?'Tank history needed':'Physical reading agrees';
    const sources=[...reports.map(row=>({id:row.id,type:'Daily report',date:row.date,project:row.siteName,notes:row.notes||'',hours:n(row.hoursWorked),litres:n(row.fuelUsed),field:'Operating use'})),
      ...supply.filter(row=>!row.legacyReport).map(row=>({id:row.id,type:'Site-confirmed supply',date:row.date,project:row.project,notes:row.notes||'',litres:n(row.litres),field:'Supply'})),
      ...[...outgoing,...incoming].map(row=>({id:row.id,type:isTankLoss(row)?'Tank loss':maintenanceFuelDetails(row)?'Maintenance use':same(row.recipient,equipment)?'Transfer in':row.purpose==='Tank Transfer'?'Transfer out':'Drilled to site stock',date:row.date,project:row.project,notes:row.project===project?movementNote(row):'Other-project tank movement',litres:n(row.litres),field:'Tank movement'}))];
    return {equipment,carryover,confirmed,provisional,hasConfirmation,transferIn,drilledOut,tankLoss,maintenance,otherMovement,used,
      available:ledger?.opening??null,expected,movementClosing,basisDifference,physical,variance,laterMovements:laterMovements.length,
      recordedClosing:ledger?.closing??null,reportedClosing:ledger?.reportedClosing??null,physicalReportId:physicalReport?.id||null,
      carryoverSource:ledger?.statementBasis?.carryoverSource||null,openingSource:ledger?.statementBasis?.openingSource||null,
      pending:pending.length,status,sources,reportIds:reports.map(row=>row.id),needsReview:pending.length>0||needsFuelReview||needsBasisReview||needsVarianceReview||laterMovements.length>0||physical===null||expected===null};
  }).sort((a,b)=>Number(b.used>0)-Number(a.used>0)||b.used-a.used||a.equipment.localeCompare(b.equipment));
}

export function buildProjectDayWorkspace(ctx,{project,date,today=projectDayToday(),ledgerRows=[]}) {
  const tomorrow=addDays(date,1);
  const fleetNames=new Set((ctx.inventory||[]).map(row=>row.name));
  const rosterContext={...ctx,operations:(ctx.operations||[]).map(row=>fleetNames.has(dieselEquipmentName(row.equipment))?{...row,equipment:dieselEquipmentName(row.equipment)}:row)};
  const roster=buildFuelingRoster(rosterContext,{project,planDate:date,includeInactive:true,knownRedeployments:KNOWN_PROJECT_REDEPLOYMENTS}).rows;
  const reports=(ctx.operations||[]).filter(row=>row.siteName===project&&row.date===date);
  const statusReports=(ctx.machineStatusReports||[]).filter(row=>row.project===project&&row.date===date)
    .slice().sort((a,b)=>String(b.updatedAt||b.createdAt||'').localeCompare(String(a.updatedAt||a.createdAt||'')));
  const statusFor=name=>statusReports.flatMap(row=>(row.lines||[]).filter(line=>same(line.equipment,name)).map(line=>({...line,reportId:row.id}))).at(0);
  const machines=roster.map(row=>{
    const status=statusFor(row.equipment);
    const work=reports.filter(report=>same(report.equipment,row.equipment));
    const expectedReport=status?.status==='Active'||row.selectedByPlan===true||work.length>0;
    return {...row,dailyStatus:({'Breakdown':'Under Maintenance','Not Active':'Idle'})[status?.status]||status?.status||null,statusReportId:status?.reportId||null,reportIds:work.map(report=>report.id),
      hours:sum(work,report=>n(report.hoursWorked)),hectares:sum(work.filter(report=>isHaOperationType(report.operationType)),report=>n(report.quantity)),expectedReport,
      notes:status?.notes||''};
  });
  // Work and movements remain visible even when roster assignment needs correction.
  for(const report of reports)if(!machines.some(row=>same(row.equipment,report.equipment))){const work=reports.filter(row=>same(row.equipment,report.equipment));machines.push({equipment:report.equipment,status:'Assignment needs review',dailyStatus:statusFor(report.equipment)?.status||null,reportIds:work.map(row=>row.id),hours:sum(work,row=>n(row.hoursWorked)),hectares:sum(work.filter(row=>isHaOperationType(row.operationType)),row=>n(row.quantity)),expectedReport:true,assignmentReview:true});}
  const statement=projectDieselStatement(ctx,{project,date,roster:machines,ledgerRows});
  const comparisons=siteFuelComparisons(ctx.distributions||[],ctx.operations||[]).filter(row=>row.project===project&&row.date===date);
  const unconfirmed=comparisons.filter(row=>row.reported>0&&!row.hasConfirmation);
  const receipts=mergeDieselReceipts({receipts:ctx.dieselReceipts||[],collections:ctx.fuelCreditCollections||[],operations:ctx.operations||[]});
  const site=reconcileSiteDay({project,date,receipts,distributions:ctx.distributions||[],operations:ctx.operations||[],counts:ctx.dieselStockCounts||[]});
  const plan=(ctx.fuelWorkflows||[]).filter(row=>row.project===project&&row.kind==='Fuel'&&row.data?.supplyDate===tomorrow&&!['Draft','Rejected','Cancelled','Canceled'].includes(row.status))
    .slice().sort((a,b)=>String(b.updatedAt||b.createdAt||'').localeCompare(String(a.updatedAt||a.createdAt||''))).at(0)||null;
  const tasks=(ctx.staffActionItems||[]).filter(row=>row.sourceTitle===projectPreparationSource(project,tomorrow)&&row.status!=='Cancelled');
  const missingStatuses=machines.filter(row=>!row.dailyStatus);
  const missingReports=machines.filter(row=>row.expectedReport&&!row.reportIds.length);
  const checks=[
    {key:'status',label:'Machine status',done:machines.length>0&&!missingStatuses.length,detail:`${machines.length-missingStatuses.length} of ${machines.length} dozers have a status for this date`,missing:missingStatuses.map(row=>row.equipment)},
    {key:'reports',label:'Work reports',done:machines.length>0&&!missingReports.length,detail:`${reports.length} report entry/entries; ${missingReports.length} working dozer(s) still need a report`,missing:missingReports.map(row=>row.equipment)},
    {key:'confirmation',label:'Diesel confirmation',done:unconfirmed.length===0&&!statement.some(row=>row.pending),detail:`${unconfirmed.length} unconfirmed supply proposal(s); ${statement.filter(row=>row.pending).length} dozer(s) awaiting diesel finalisation`},
    {key:'count',label:'Physical site count',done:site.measured!==null&&site.status==='Reconciled'&&site.verified,detail:site.measured!==null&&!site.verified?'Count recorded; opening basis needs verification':site.status},
    {key:'tanks',label:'Dozer tank review',done:statement.length>0&&!statement.some(row=>row.needsReview),detail:`${statement.filter(row=>row.needsReview).length} of ${statement.length} tank statement(s) need a reading or review`},
  ];
  return {project,date,today,tomorrow,roster:machines,reports,statement,site,checks,plan,tasks,
    preparationSource:projectPreparationSource(project,tomorrow),warnings:buildFuelingRoster(rosterContext,{project,planDate:tomorrow,includeInactive:true,knownRedeployments:KNOWN_PROJECT_REDEPLOYMENTS}).warnings,
    readyForReview:checks.every(row=>row.done),future:date>today,hasRecords:reports.length>0||statusReports.length>0,
    requests:(ctx.fundRequests||[]).filter(row=>row.project===project&&row.status!=='Rejected'),
    siteSources:[...receipts.filter(row=>row.project===project&&row.date===date).map(row=>({id:row.id,type:'Station collection / receipt',date:row.date,litres:n(row.litres),notes:row.notes||'',station:row.station||row.supplier||''})),
      ...siteFuelRecoveries(ctx.distributions||[]).filter(row=>row.project===project&&row.date===date).map(row=>({id:row.id,type:'Drilled back to site stock',date:row.date,litres:n(row.litres),notes:row.notes||''})),
      ...siteFuelIssues(ctx.distributions||[],ctx.operations||[]).filter(row=>row.project===project&&row.date===date).map(row=>({id:row.id||'Manager proposal',type:'Site issue · '+(row.equipment||row.purpose||'Other use'),date:row.date,litres:n(row.litres),notes:row.legacyReport?'Provisional manager report fallback':row.notes||''})),
      ...(ctx.dieselStockCounts||[]).filter(row=>row.project===project&&row.date===date).map(row=>({id:row.id,type:'Physical site count',date:row.date,litres:n(row.countedLitres),notes:row.notes||''}))]};
}
