import {buildRentalStatement,rentalVendorKey} from './rentalStatement.js';
const clean=value=>String(value||'').replace(/[\r\n]+/g,' ').trim();
const money=value=>'₦'+Number(value||0).toLocaleString('en-NG',{minimumFractionDigits:2,maximumFractionDigits:2});
const dateLabel=value=>String(value).split('-').reverse().join('/');
const qty=value=>Number(Number(value||0).toFixed(2));
export function buildOsaroFinancialMessage(ctx,{vendor,date}={}){
 if(!/(ogbomo|osaro)/i.test(vendor||''))throw new Error('The financial update is for Osaro / Ogbomo.');
 if(ctx.vendorChargesUnavailable)throw new Error('Other charges are unavailable. Ask the administrator to complete the vendor-charge setup before sharing a financial balance.');
 const checkpoint=(ctx.vendorCheckpoints||[]).filter(c=>rentalVendorKey(c.vendor)===vendor&&c.asOf<=date).sort((a,b)=>b.asOf.localeCompare(a.asOf))[0];
 if(!checkpoint)throw new Error('No accepted vendor opening is recorded for this date.');
 const model=buildRentalStatement(ctx,{from:checkpoint.asOf,to:date,vendor});
 if(model.issues.length)throw new Error(model.issues.join(' '));
 const account=model.vendors.find(v=>v.vendorKey===vendor);if(!account)throw new Error('Vendor balance is unavailable.');
 const events=model.acceptedTransactions||[],payments=new Map(),rental=new Map(),other=[];
 for(const e of events){
  if(e.paid){const key=e.date+'|'+(e.reference||e.equipment);const p=payments.get(key)||{date:e.date,amount:0};p.amount+=Number(e.paid);payments.set(key,p);}
  if(e.accrued){const r=rental.get(e.equipment)||{hours:0,amount:0};r.hours+=Number(e.hours||0);r.amount+=Number(e.accrued);rental.set(e.equipment,r);}
  if(e.otherCharge)other.push(e);
 }
 const paymentTotal=[...payments.values()].reduce((s,p)=>s+p.amount,0),rentalTotal=[...rental.values()].reduce((s,r)=>s+r.amount,0),otherTotal=other.reduce((s,r)=>s+Number(r.otherCharge),0);
 if(Math.abs(Number(checkpoint.openingAmount)+rentalTotal+otherTotal-paymentTotal-account.closing)>0.01)throw new Error('Financial message does not reconcile to the vendor statement. Review before sharing.');
 const out=['*OSARO / OGBOMO — FINANCIAL UPDATE*','As at '+dateLabel(date),'', '*Accepted opening balance*',money(checkpoint.openingAmount)+' owed as at '+dateLabel(checkpoint.asOf),'', '*Payments received*'];
 if(payments.size)for(const p of [...payments.values()].sort((a,b)=>a.date.localeCompare(b.date)))out.push('• '+dateLabel(p.date)+' — '+money(p.amount));else out.push('None recorded after the opening date.');
 out.push('*Total payments: '+money(paymentTotal)+'*','', '*Rental charges by dozer*','Period: after '+dateLabel(checkpoint.asOf)+' through '+dateLabel(date));
 if(rental.size)for(const [name,r] of [...rental].sort((a,b)=>a[0].localeCompare(b[0])))out.push('• '+clean(name)+' — '+qty(r.hours)+' hrs ('+qty(r.hours/8)+' days): '+money(r.amount));else out.push('No rental charges recorded in this period.');
 out.push('*Total rental: '+money(rentalTotal)+'*','', '*Other charges*');
 if(other.length)for(const e of other.sort((a,b)=>a.date.localeCompare(b.date)))out.push('• '+dateLabel(e.date)+' — '+clean(e.description)+' ['+clean(e.reference)+']: '+money(e.otherCharge));else out.push('None recorded in this period.');
 out.push('*Total other charges: '+money(otherTotal)+'*','', '*Closing balance*',account.closing>0?money(account.closing)+' owed to Osaro / Ogbomo':account.closing<0?money(-account.closing)+' advance held by Osaro / Ogbomo':'Settled — '+money(0),'', 'Opening + rental + other charges − payments = closing balance.','Rental uses recorded owner hours and dated rates; 8 hours = 1 rental day.');
 return out.join('\n');
}
