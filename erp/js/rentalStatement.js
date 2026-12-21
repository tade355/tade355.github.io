import {applyVendorCheckpoints} from './vendorCheckpoints.js';
import {matchesRentalEquipment,officeRentalUsage,rentalLedgerStart} from './rentalHours.js';

const number=value=>Number.isFinite(Number(value))?Number(value):0;
const money=value=>Math.round((value+Number.EPSILON)*100)/100;
const unique=rows=>{const seen=new Set();return (rows||[]).filter(row=>{if(!row.id)return true;if(seen.has(row.id))return false;seen.add(row.id);return true;});};
const canonical=name=>({'Ogbomo (Saheed)':'Saheed (Osaro)','Ogbomo Dozer (Pastor)':'Pastor (Osaro)'})[name]||String(name||'').trim();
export const rentalVendorKey=name=>String(name||'').toLowerCase().replace(/\b(ltd|limited|plc|inc)\b/g,'').replace(/[^a-z0-9]/g,'');
export const rentalBalanceStatus=value=>value<0?'Debit — company owes vendor':value>0?'Credit — vendor owes company':'Settled';

export function rentalStatementAssets(inventory,credits=[]) {
 const assets=new Map();
 for(const asset of inventory||[]) {
  if(asset.ownership!=='Rented')continue;
  const name=canonical(asset.name),previous=assets.get(name);
  if(!previous || asset.name===name)assets.set(name,{...asset,name});
 }
 return [...assets.values()].map(asset=>{
  const latest=credits.filter(c=>matchesRentalEquipment(c.equipment,asset.name)).sort((a,b)=>String(b.paymentDate).localeCompare(String(a.paymentDate)))[0];
  const vendor=String(asset.ownerName||latest?.vendor||'Unassigned vendor').trim();
  return {...asset,vendor,vendorKey:rentalVendorKey(vendor)};
 });
}

// Rental tracking is one ledger: office-hour accruals less allocated payment
// credits. Do not add the same Fund Request, expense or settlement payment.
// Transfers are internal allocations, valued at the donor's dated daily rate
// on BOTH sides, so a vendor's total cannot change just by moving paid days.
export function buildRentalStatement(ctx,{from='',to,vendor='',dozers=[]}={}) {
 if(!to || !/^\d{4}-\d{2}-\d{2}$/.test(to) || (from && (!/^\d{4}-\d{2}-\d{2}$/.test(from)||from>to)))throw new Error('Choose a valid period. From cannot be after To.');
 const operations=unique(ctx.operations),credits=unique(ctx.credits),transfers=unique(ctx.transfers);
 const assets=rentalStatementAssets(ctx.inventory,credits),issues=[],minimumAdjustments=[];
 const rateFor=(asset,date)=>{
  if(!asset)return 0;
  const history=(ctx.rateHistory||[]).filter(r=>matchesRentalEquipment(r.equipment,asset.name)&&r.effectiveDate<=date)
   .sort((a,b)=>String(b.effectiveDate).localeCompare(String(a.effectiveDate)))[0];
  const paid=credits.filter(r=>matchesRentalEquipment(r.equipment,asset.name)&&r.paymentDate<=date)
   .sort((a,b)=>String(b.paymentDate).localeCompare(String(a.paymentDate)))[0];
  return number(history?.rentalRatePerDay)||number(paid?.dailyRate)||number(asset.rentalRatePerDay)||number(history?.hourlyRate||asset.hourlyRate)*8;
 };
 const selected=assets.filter(a=>(!vendor||a.vendorKey===vendor)&&(!dozers.length||dozers.some(name=>matchesRentalEquipment(name,a.name))));
 const rows=selected.map(asset=>{
  const start=rentalLedgerStart(operations,credits,transfers,asset.name,asset.rentalCreditFrom)||to;
  const events=[];let incomplete=false;
  const problem=text=>{incomplete=true;issues.push(asset.name+': '+text);};
  if(asset.vendor==='Unassigned vendor')problem('assign the vendor in Fleet Management.');
  let workedDays=0;
  for(const day of officeRentalUsage(operations,asset.name,start,to).work) {
   workedDays+=number(day.daysUsed);
   const rate=rateFor(asset,day.date);if(!(rate>0))problem('missing rental rate on '+day.date+'.');
   events.push({date:day.date,equipment:asset.name,vendor:asset.vendor,type:'Rental accrued',reference:'',
    description:day.project||'Recorded office work',hours:day.hoursWorked,days:day.daysUsed,rate,
    accrued:money(day.daysUsed*rate),paid:0,transferIn:0,transferOut:0});
  }
  // Agreed minimum paid days: until a dozer has worked its minimum, the unworked days are still owed.
  // The top-up shrinks as real days are worked, so the charge is always the larger of worked days and the minimum.
  const minimumTopUp=(throughDate,days)=>{
   const minimum=number(asset.rentalMinimumDays);
   if(!(minimum>0)||start>throughDate)return 0;
   const shortfall=Math.max(0,minimum-days);
   return money(shortfall*rateFor(asset,throughDate));
  };
  const minimumDays=number(asset.rentalMinimumDays);
  if(minimumDays>0&&start<=to&&workedDays<minimumDays) {
   const topUp=minimumTopUp(to,workedDays),shortDays=Math.max(0,minimumDays-workedDays);
   if(topUp>0)events.push({date:to,equipment:asset.name,vendor:asset.vendor,type:'Minimum-day top-up',reference:'',
    description:'Agreed minimum '+minimumDays+' days; '+workedDays.toFixed(2)+' worked',hours:0,days:shortDays,rate:rateFor(asset,to),
    accrued:topUp,paid:0,transferIn:0,transferOut:0,minimumTopUp:true});
  }
  for(const c of (ctx.vendorCheckpoints||[]).filter(c=>c.asOf<to&&rentalVendorKey(c.vendor)===asset.vendorKey)) {
   // The accepted opening already contains the top-up as at its date, so only the change since then is added.
   const atOpening=officeRentalUsage(operations,asset.name,start,c.asOf).work.reduce((s,d)=>s+number(d.daysUsed),0);
   const delta=money(minimumTopUp(to,workedDays)-minimumTopUp(c.asOf,atOpening));
   if(delta)minimumAdjustments.push({date:to,equipment:asset.name,vendor:asset.vendor,vendorKey:asset.vendorKey,type:'Minimum-day adjustment',
    reference:'',description:'Days worked since the accepted opening reduce the minimum-day top-up',hours:0,days:0,rate:0,accrued:delta,paid:0,transferIn:0,transferOut:0});
  }
  for(const credit of credits.filter(c=>matchesRentalEquipment(c.equipment,asset.name)&&c.paymentDate>=start&&c.paymentDate<=to)) {
   if(credit.vendor && rentalVendorKey(credit.vendor)!==asset.vendorKey)problem('payment '+(credit.id||credit.fundRequestId||'')+' has a different vendor; reconcile its allocation.');
   const amount=number(credit.amountPaid);
   if(!(amount>0))problem('invalid payment allocation '+(credit.id||'')+'.');
   events.push({date:credit.paymentDate,equipment:asset.name,vendor:asset.vendor,type:'Payment allocated',
    reference:credit.paymentReference||credit.fundRequestId||credit.id||'',description:'Rental payment',
    hours:0,days:number(credit.daysPaid),rate:number(credit.dailyRate),accrued:0,paid:amount,transferIn:0,transferOut:0});
  }
  for(const t of transfers.filter(t=>t.transferDate>=start&&t.transferDate<=to && (matchesRentalEquipment(t.fromEquipment,asset.name)||matchesRentalEquipment(t.toEquipment,asset.name)))) {
   const donor=assets.find(a=>matchesRentalEquipment(a.name,t.fromEquipment)),recipient=assets.find(a=>matchesRentalEquipment(a.name,t.toEquipment));
   const incoming=matchesRentalEquipment(t.toEquipment,asset.name),rate=rateFor(donor,t.transferDate);
   if(!donor||!recipient||donor.vendorKey!==recipient.vendorKey || rentalVendorKey(t.vendor)!==asset.vendorKey)problem('transfer '+(t.id||'')+' needs matching vendor records.');
   if(!(rate>0))problem('missing donor rate for transfer '+(t.id||'')+'.');
   const amount=money(number(t.daysTransferred)*rate);
   events.push({date:t.transferDate,equipment:asset.name,vendor:asset.vendor,type:incoming?'Credit transferred in':'Credit transferred out',
    reference:t.id||'',description:(incoming?'From ':'To ')+(incoming?t.fromEquipment:t.toEquipment),hours:0,days:number(t.daysTransferred),rate,
    accrued:0,paid:0,transferIn:incoming?amount:0,transferOut:incoming?0:amount});
  }
  events.sort((a,b)=>a.date.localeCompare(b.date)||a.type.localeCompare(b.type)||a.reference.localeCompare(b.reference));
  const change=e=>e.accrued-e.paid-e.transferIn+e.transferOut;
  const before=events.filter(e=>from&&e.date<from),period=events.filter(e=>!from||e.date>=from);
  const sum=key=>money(period.reduce((s,e)=>s+number(e[key]),0));
  const opening=money(before.reduce((s,e)=>s+change(e),0));
  let balance=opening;
  const transactions=period.map(e=>({...e,balance:balance=money(balance+change(e))}));
  return {equipment:asset.name,vendor:asset.vendor,vendorKey:asset.vendorKey,cycleFrom:start,incomplete,
   opening,openingBalance:money(-opening),balance:money(-balance),balanceStatus:rentalBalanceStatus(-balance),accrued:sum('accrued'),paid:sum('paid'),transferIn:sum('transferIn'),transferOut:sum('transferOut'),
   hours:sum('hours'),days:sum('hours')/8,minimumDays:number(asset.rentalMinimumDays),minimumTopUp:money(period.filter(e=>e.minimumTopUp).reduce((s,e)=>s+e.accrued,0)),minimumTopUpDays:period.filter(e=>e.minimumTopUp).reduce((s,e)=>s+number(e.days),0),closing:balance,owed:Math.max(0,balance),advance:Math.max(0,-balance),transactions};
 });
 const grouped=new Map();
 for(const row of rows) {
  const key=row.vendor==='Unassigned vendor'?'unassigned:'+row.equipment:row.vendorKey;
  if(!grouped.has(key))grouped.set(key,{vendor:row.vendor,vendorKey:key,dozers:[],opening:0,accrued:0,paid:0,transferIn:0,transferOut:0,closing:0,incomplete:false});
  const entry=grouped.get(key);entry.dozers.push(row.equipment);entry.incomplete ||=row.incomplete;
  for(const field of ['opening','accrued','paid','transferIn','transferOut','closing'])entry[field]=money(entry[field]+row[field]);
 }
 // A vendor's unassigned credit is cash already in the source request. It is
 // not another payment and never changes a dozer's paid days. Exclude it when
 // filtering individual machines, since no machine owns that vendor credit.
 const vendorCredits=unique(ctx.vendorCredits),vendorCreditTransactions=[];
 if(!dozers.length)for(const c of vendorCredits.filter(c=>c.paymentDate<=to&&(!vendor||rentalVendorKey(c.vendor)===vendor))){
  const key=rentalVendorKey(c.vendor),amount=number(c.amount);
  const source=(ctx.fundRequests||[]).find(r=>r.id===c.fundRequestId);
  const assigned=credits.filter(r=>r.fundRequestId===c.fundRequestId).reduce((s,r)=>s+number(r.amountPaid),0);
  const reserved=vendorCredits.filter(r=>r.fundRequestId===c.fundRequestId).reduce((s,r)=>s+number(r.amount),0);
  if(!key||!(amount>0)||!source||money(assigned+reserved)>money(number(source.paidAmount))){
   issues.push('Vendor credit '+(c.id||'')+': reconcile its source payment and dozer allocations.');continue;
  }
  if(!grouped.has(key))grouped.set(key,{vendor:c.vendor,vendorKey:key,dozers:[],opening:0,accrued:0,paid:0,transferIn:0,transferOut:0,closing:0,incomplete:false});
  const v=grouped.get(key);v.vendorCredit=money((v.vendorCredit||0)+amount);
  v.closing=money(v.closing-amount);
  if(from&&c.paymentDate<from)v.opening=money(v.opening-amount);
  else {v.vendorCreditAdded=money((v.vendorCreditAdded||0)+amount);vendorCreditTransactions.push({date:c.paymentDate,equipment:'Vendor account',vendor:c.vendor,type:'Separate vendor credit',reference:c.fundRequestId,description:'Already recorded cash held by vendor; no new payment',accrued:0,paid:amount,transferIn:0,transferOut:0});}
 }
 const checkpointAccruals=[];
 if(from)for(const a of assets)for(const day of officeRentalUsage(operations,a.name,'0000-01-01',to).work)if(day.date<from)checkpointAccruals.push({date:day.date,vendor:a.vendor,accrued:money(day.daysUsed*rateFor(a,day.date)),paid:0});
 const accepted=applyVendorCheckpoints({ctx:{...ctx,checkpointAccruals,minimumAdjustments},grouped,assets,credits,rows,from,to,vendor,dozers,vendorKey:rentalVendorKey,issues});
 const vendors=[...grouped.values()].map(v=>({...v,otherCharges:v.otherCharges||0,vendorCredit:v.vendorCredit||0,vendorCreditAdded:v.vendorCreditAdded||0,openingBalance:money(-v.opening),balance:money(-v.closing),balanceStatus:rentalBalanceStatus(-v.closing),owed:Math.max(0,v.closing),advance:Math.max(0,-v.closing)})).sort((a,b)=>a.vendor.localeCompare(b.vendor));
 const total=field=>money(vendors.reduce((s,v)=>s+v[field],0));
 return {from,to,vendor,selectedDozers:dozers,rows:rows.sort((a,b)=>a.vendor.localeCompare(b.vendor)||a.equipment.localeCompare(b.equipment)),vendors,
  totals:{opening:total('opening'),openingBalance:total('openingBalance'),balance:total('balance'),vendorCredit:total('vendorCredit'),vendorCreditAdded:total('vendorCreditAdded'),accrued:total('accrued'),otherCharges:total('otherCharges'),paid:total('paid'),transferIn:total('transferIn'),transferOut:total('transferOut'),closing:total('closing'),owed:total('owed'),advance:total('advance')},
  vendorCreditNotice:dozers.length?'Vendor-level credit is excluded from a selected-dozer statement.':ctx.vendorCreditsUnavailable?'Separate vendor credits are unavailable; this statement includes allocated dozer balances only.':'Separate vendor credit is included once and does not increase paid rental days.',
  acceptedBases:accepted.bases,acceptedTransactions:accepted.transactions,vendorCreditTransactions,issues:[...new Set(issues)],unallocatedPayments:money(number(ctx.unallocatedPayments))};
}
