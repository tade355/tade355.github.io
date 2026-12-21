import {matchesRentalEquipment} from './rentalHours.js';
const cash=n=>Math.round(Number(n)*100)/100;
// Vendor-level accepted balances replace historical vendor accrual, never hours
// or individual paid-day entitlements. Linked cash replaces its allocations.
export function applyVendorCheckpoints({ctx,grouped,assets,credits,rows,from,to,vendor,dozers,vendorKey,issues}){
 const transactions=[],bases=[];
 const checkpoints=new Map();
 for(const c of [...(ctx.vendorCheckpoints||[])].filter(c=>c.asOf<=to).sort((a,b)=>a.asOf.localeCompare(b.asOf))){const key=vendorKey(c.vendor);if(!vendor||vendor===key)checkpoints.set(key,c);}
 for(const [key,c] of checkpoints){
  const all=assets.filter(a=>a.vendorKey===key),selected=all.filter(a=>!dozers.length||dozers.some(d=>matchesRentalEquipment(d,a.name)));
  if(dozers.length&&selected.length!==all.length){if(selected.length)issues.push(c.vendor+': select all vendor dozers to include its accepted opening balance.');continue;}
  const sourceRows=rows.filter(r=>r.vendorKey===key);
  const links=(ctx.checkpointPayments||[]).filter(p=>p.checkpointId===c.id&&p.paymentDate>c.asOf&&p.paymentDate<=to);
  let valid=true;
  for(const p of links){const source=(ctx[p.sourceTable==='fund_request_payments'?'fundRequestPayments':p.sourceTable==='fund_requests'?'fundRequests':'expenses']||[]).find(s=>s.id===p.sourceId);
   const amount=Number(p.sourceTable==='fund_requests'?source?.paidAmount||(source?.status==='Paid'?source?.approvedAmount:0):source?.amount);
   if(!source||String(p.sourceTable==='fund_requests'?source.paidAt||source.date:source.date).slice(0,10)!==p.paymentDate||Math.abs(amount-Number(p.amount))>0.01){issues.push(c.vendor+': linked payment '+p.reference+' needs reconciliation.');valid=false;}
  }
  const linked=(credit)=>links.some(p=>p.fundRequestId&&p.fundRequestId===credit.fundRequestId&&p.paymentDate===credit.paymentDate);
  const events=[];
  for(const r of sourceRows)for(const e of r.transactions)if(e.date>c.asOf&&e.accrued&&!e.minimumTopUp)events.push(e);
  for(const e of ctx.minimumAdjustments||[])if(e.vendorKey===key&&e.date>c.asOf&&e.date<=to&&(!from||e.date>=from))events.push(e);
  // Row transactions are limited by the user's From filter. Accruals before From
  // are reconstructed with a complete model supplied by the caller.
  for(const e of ctx.checkpointAccruals||[])if(vendorKey(e.vendor)===key&&e.date>c.asOf&&(!from||e.date<from))events.push(e);
  for(const credit of credits.filter(p=>p.paymentDate>c.asOf&&p.paymentDate<=to&&all.some(a=>matchesRentalEquipment(p.equipment,a.name))&&!linked(p)))events.push({date:credit.paymentDate,equipment:credit.equipment,vendor:c.vendor,sourceRequestId:credit.fundRequestId,type:'Payment allocated',description:'Allocated rental payment',reference:credit.paymentReference||credit.fundRequestId||credit.id,accrued:0,paid:Number(credit.amountPaid),transferIn:0,transferOut:0});
  for(const p of links)events.push({date:p.paymentDate,equipment:'Vendor account',vendor:c.vendor,sourceRequestId:p.fundRequestId,type:'Receipt applied once',description:'Existing cash payment linked to accepted vendor opening',reference:p.reference,accrued:0,paid:Number(p.amount),transferIn:0,transferOut:0});
  for(const p of ctx.vendorCredits||[])if(vendorKey(p.vendor)===key&&p.paymentDate>c.asOf&&p.paymentDate<=to&&!links.some(l=>l.fundRequestId===p.fundRequestId&&l.paymentDate===p.paymentDate))events.push({date:p.paymentDate,equipment:'Vendor account',vendor:c.vendor,sourceRequestId:p.fundRequestId,type:'Separate vendor credit',description:'Recorded cash reserve',reference:p.fundRequestId,accrued:0,paid:Number(p.amount),transferIn:0,transferOut:0});
  const chargeRefs=new Set(),sourceCash=[];
  for(const charge of ctx.vendorCharges||[])if(charge.checkpointId===c.id&&charge.chargeDate>c.asOf&&charge.chargeDate<=to){
   const ref=String(charge.sourceReference||'').trim().toUpperCase();
   if(!ref||chargeRefs.has(ref)||!(Number(charge.amount)>0)){issues.push(c.vendor+': duplicate or invalid other charge '+(charge.id||'')+'.');valid=false;continue;}
   chargeRefs.add(ref);
   if(charge.fundRequestId){
    const request=(ctx.fundRequests||[]).find(r=>r.id===charge.fundRequestId);
    const total=Number(request?.approvedAmount||(request?.items||[]).reduce((s,i)=>s+Number(i.amount||0),0));
    if(!request||Math.abs(total-Number(charge.amount))>0.01){issues.push(c.vendor+': other-charge source '+ref+' needs reconciliation.');valid=false;}
    else{
     const payments=(ctx.fundRequestPayments||[]).filter(p=>p.requestId===request.id);
     if(payments.length)for(const p of payments)sourceCash.push({date:p.date,amount:Number(p.amount),reference:p.reference||p.id,sourceRequestId:request.id});
     else if(Number(request.paidAmount)>0||request.status==='Paid')sourceCash.push({date:request.paidAt||request.date,amount:Number(request.paidAmount||total),reference:request.paymentReference||request.id,sourceRequestId:request.id});
    }
   }else if(charge.expenseId){
    const expense=(ctx.expenses||[]).find(e=>e.id===charge.expenseId);
    if(!expense||Math.abs(Number(expense.amount)-Number(charge.amount))>0.01){issues.push(c.vendor+': other-charge expense '+ref+' needs reconciliation.');valid=false;}
    else sourceCash.push({date:expense.date,amount:Number(expense.amount),reference:expense.paymentReference||expense.id,sourceExpenseId:expense.id});
   }
   events.push({date:charge.chargeDate,equipment:'Vendor account',vendor:c.vendor,type:'Other charge',description:charge.description,reference:charge.sourceReference,accrued:0,paid:0,otherCharge:Number(charge.amount),transferIn:0,transferOut:0});
  }
  const covered=new Map();
  for(const e of events)if(e.paid&&e.sourceRequestId){const k=e.sourceRequestId+'|'+e.date;covered.set(k,(covered.get(k)||0)+Number(e.paid));}
  const seenCash=new Set();
  for(const p of sourceCash.filter(p=>p.date>c.asOf&&p.date<=to)){
   const identity=[p.sourceRequestId||p.sourceExpenseId,p.date,p.reference,p.amount].join('|');if(seenCash.has(identity)){issues.push(c.vendor+': duplicate linked payment '+p.reference+'.');valid=false;continue;}seenCash.add(identity);
   if(p.sourceExpenseId&&links.some(l=>l.sourceTable==='expenses'&&l.sourceId===p.sourceExpenseId))continue;
   const key=p.sourceRequestId+'|'+p.date,already=p.sourceRequestId?covered.get(key)||0:0,amount=Math.max(0,p.amount-already);
   if(p.sourceRequestId)covered.set(key,Math.max(0,already-p.amount));
   if(amount>0)events.push({date:p.date,equipment:'Vendor account',vendor:c.vendor,type:'Other-charge payment',description:'Recorded payment against referenced vendor charge',reference:p.reference,accrued:0,otherCharge:0,paid:amount,transferIn:0,transferOut:0});
  }
  const prior=events.filter(e=>from&&e.date<from),period=events.filter(e=>!from||e.date>=from),sum=(list,k)=>cash(list.reduce((s,e)=>s+Number(e[k]||0),0));
  const opening=cash(Number(c.openingAmount)+sum(prior,'accrued')+sum(prior,'otherCharge')-sum(prior,'paid')),accrued=sum(period,'accrued'),paid=sum(period,'paid'),otherCharges=sum(period,'otherCharge'),closing=cash(opening+accrued+otherCharges-paid);
  grouped.set(key,{vendor:c.vendor,vendorKey:key,dozers:all.map(a=>a.name),opening,accrued,paid,otherCharges,transferIn:0,transferOut:0,closing,incomplete:!valid||sourceRows.some(r=>r.incomplete),acceptedAsOf:c.asOf,vendorCredit:0,vendorCreditAdded:0});
  bases.push({vendor:c.vendor,vendorKey:key,asOf:c.asOf,openingAmount:Number(c.openingAmount)});
  transactions.push(...period);
 }
 return {bases,transactions};
}
