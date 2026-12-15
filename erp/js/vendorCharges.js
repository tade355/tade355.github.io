const normal=value=>String(value||'').trim().replace(/\s+/g,' ').toUpperCase();
export function vendorChargeRecord(ctx,{checkpointId,date,description,category,amount,reference,createdBy}){
 const checkpoint=(ctx.vendorCheckpoints||[]).find(c=>c.id===checkpointId);
 if(!checkpoint||!/^\d{4}-\d{2}-\d{2}$/.test(date||'')||date<=checkpoint.asOf)throw new Error('Use a charge date after the accepted opening date. Earlier charges are already in the opening.');
 const value=Number(amount);if(!Number.isFinite(value)||value<=0||Math.abs(value*100-Math.round(value*100))>0.000001)throw new Error('Enter a positive amount with up to two decimal places.');
 if(!String(description||'').trim()||!['Transportation','Repairs','Other'].includes(category))throw new Error('Enter the charge description and category.');
 let sourceReference=normal(reference);if(!sourceReference)throw new Error('Enter the request, invoice or statement reference.');
 const expense=(ctx.expenses||[]).find(e=>normal(e.id)===sourceReference);
 if(expense?.fundRequestId)sourceReference=normal(expense.fundRequestId);
 const request=(ctx.fundRequests||[]).find(r=>normal(r.id)===sourceReference);
 if((request&&/rent|rental/i.test(request.costHead||''))||(expense&&/rent|rental/i.test(expense.category||'')))throw new Error('Rental is already calculated from work records. Do not add it as another charge.');
 if(request||expense){
  const source=request||expense,incurred=source.costIncurredDate||source.date;
  if(incurred<=checkpoint.asOf)throw new Error('This source is dated within the accepted opening period. Do not add it again.');
  const total=request?Number(request.approvedAmount||(request.items||[]).reduce((s,i)=>s+Number(i.amount||0),0)):Number(expense.amount);
  if(!(total>0)||Math.abs(total-value)>0.01)throw new Error('Use the full recorded source amount so its payments can reconcile correctly.');
 }
 if((ctx.checkpointPayments||[]).some(p=>[p.reference,p.sourceId].some(v=>normal(v)===sourceReference)))throw new Error('That reference is a payment, not another charge.');
 const prior=(ctx.vendorCharges||[]).filter(c=>c.checkpointId===checkpointId);
 if(prior.some(c=>normal(c.sourceReference)===sourceReference||c.chargeDate===date&&normal(c.description)===normal(description)&&Number(c.amount)===value))throw new Error('This charge or reference has already been recorded.');
 return {checkpointId,chargeDate:date,description:String(description).trim().replace(/\s+/g,' '),category,amount:Math.round(value*100)/100,sourceReference,fundRequestId:request?.id||null,expenseId:!request?expense?.id||null:null,createdBy};
}
