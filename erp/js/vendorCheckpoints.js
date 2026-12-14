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
  for(const r of sourceRows)for(const e of r.transactions)if(e.date>c.asOf&&e.accrued)events.push(e);
  // Row transactions are limited by the user's From filter. Accruals before From
  // are reconstructed with a complete model supplied by the caller.
  for(const e of ctx.checkpointAccruals||[])if(vendorKey(e.vendor)===key&&e.date>c.asOf&&(!from||e.date<from))events.push(e);
  for(const credit of credits.filter(p=>p.paymentDate>c.asOf&&p.paymentDate<=to&&all.some(a=>matchesRentalEquipment(p.equipment,a.name))&&!linked(p)))events.push({date:credit.paymentDate,equipment:credit.equipment,vendor:c.vendor,type:'Payment allocated',description:'Allocated rental payment',reference:credit.paymentReference||credit.fundRequestId||credit.id,accrued:0,paid:Number(credit.amountPaid),transferIn:0,transferOut:0});
  for(const p of links)events.push({date:p.paymentDate,equipment:'Vendor account',vendor:c.vendor,type:'Receipt applied once',description:'Existing cash payment linked to accepted vendor opening',reference:p.reference,accrued:0,paid:Number(p.amount),transferIn:0,transferOut:0});
  for(const p of ctx.vendorCredits||[])if(vendorKey(p.vendor)===key&&p.paymentDate>c.asOf&&p.paymentDate<=to&&!links.some(l=>l.fundRequestId===p.fundRequestId&&l.paymentDate===p.paymentDate))events.push({date:p.paymentDate,equipment:'Vendor account',vendor:c.vendor,type:'Separate vendor credit',description:'Recorded cash reserve',reference:p.fundRequestId,accrued:0,paid:Number(p.amount),transferIn:0,transferOut:0});
  const prior=events.filter(e=>from&&e.date<from),period=events.filter(e=>!from||e.date>=from),sum=(list,k)=>cash(list.reduce((s,e)=>s+Number(e[k]||0),0));
  const opening=cash(Number(c.openingAmount)+sum(prior,'accrued')-sum(prior,'paid')),accrued=sum(period,'accrued'),paid=sum(period,'paid'),closing=cash(opening+accrued-paid);
  grouped.set(key,{vendor:c.vendor,vendorKey:key,dozers:all.map(a=>a.name),opening,accrued,paid,transferIn:0,transferOut:0,closing,incomplete:!valid||sourceRows.some(r=>r.incomplete),acceptedAsOf:c.asOf,vendorCredit:0,vendorCreditAdded:0});
  bases.push({vendor:c.vendor,vendorKey:key,asOf:c.asOf,openingAmount:Number(c.openingAmount)});
  transactions.push(...period);
 }
 return {bases,transactions};
}
