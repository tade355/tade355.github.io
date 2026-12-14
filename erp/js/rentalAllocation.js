import {rentalVendorKey} from './rentalStatement.js';
export function rentalAllocationPlan({request,credits=[],vendorCredits=[],checkpointPayments=[],inventory=[],lines=[],vendor,paymentDate,paymentReference='',createdBy}) {
 if(!request||!(request.status==='Paid'||Number(request.paidAmount)>0))throw new Error('Select a recorded rental payment.');
 if(!/^\d{4}-\d{2}-\d{2}$/.test(paymentDate||''))throw new Error('Enter the payment date.');
 if(!vendor||!lines.length)throw new Error('Select vendor and add at least one dozer.');
 const paid=Number(request.paidAmount||(request.status==='Paid'&&(request.approvedAmount||(request.items||[]).reduce((s,i)=>s+Number(i.amount||0),0)))||0);
 const allocated=credits.filter(c=>c.fundRequestId===request.id).reduce((s,c)=>s+Number(c.amountPaid||0),0);
 const reserved=vendorCredits.filter(c=>c.fundRequestId===request.id).reduce((s,c)=>s+Number(c.amount||0),0);
 const checkpointReserved=checkpointPayments.filter(c=>c.fundRequestId===request.id).reduce((s,c)=>s+Number(c.amount||0),0);
 const seen=new Set();
 const rows=lines.map(l=>{
  const asset=inventory.find(d=>d.name===l.equipment&&d.ownership==='Rented');
  if(!asset||rentalVendorKey(asset.ownerName||asset.vendor)!==vendor)throw new Error('All dozers must belong to the selected vendor.');
  if(seen.has(asset.name))throw new Error('Each dozer should appear once.');seen.add(asset.name);
  const daysPaid=Number(l.daysPaid),dailyRate=Number(l.dailyRate);
  if(!Number.isFinite(daysPaid)||!Number.isFinite(dailyRate)||daysPaid<=0||dailyRate<=0||Math.abs(daysPaid*100-Math.round(daysPaid*100))>0.000001)throw new Error('Enter positive days (up to 2 decimals) and a valid daily rate.');
  return {vendor:asset.ownerName||asset.vendor,equipment:asset.name,daysPaid,dailyRate,amountPaid:Math.round(daysPaid*dailyRate*100)/100,paymentDate,paymentReference,fundRequestId:request.id,createdBy};
 });
 if(rows.reduce((s,r)=>s+r.amountPaid,0)>paid-Math.max(allocated+reserved,checkpointReserved)+0.005)throw new Error('The breakdown exceeds the payment still available after reserved vendor credit. Refresh and review the payment allocations.');
 return rows;
}
