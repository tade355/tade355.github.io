import {matchesRentalEquipment,officeRentalUsage,rentalLedgerStart} from './rentalHours.js';
import {rentalStatementAssets,rentalVendorKey} from './rentalStatement.js';
const unique=rows=>{const seen=new Set();return (rows||[]).filter(r=>!r.id||(!seen.has(r.id)&&seen.add(r.id)));};
const n=value=>Number.isFinite(Number(value))?Number(value):0;
const safe=value=>String(value||'').replace(/[\r\n]+/g,' ').trim();
export function rentalDayLabel(days,language='en'){
 const hours=Math.round(Math.abs(days)*8*100)/100,whole=Math.floor(hours/8),rest=Math.round((hours-whole*8)*100)/100;
 const value=language==='zh'?(whole||!rest?whole+'天':'')+(rest?(whole?' + ':'')+rest+'小时':''):(whole||!rest?whole+' day'+(whole===1?'':'s'):'')+(rest?(whole?' + ':'')+rest+' hour'+(rest===1?'':'s'):'');
 return days<0?(language==='zh'?'超用：':'Overdue: ')+value:value;
}
export function buildRentalOwnerMessage(ctx,{vendor,date,language='en',note='',dozers=[]}={}){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date||'')||new Date(date+'T12:00:00Z').toISOString().slice(0,10)!==date)throw new Error('Select a valid report date.');
 if(!vendor)throw new Error('Select one vendor.');
 if(!['en','zh'].includes(language))throw new Error('Select English or Chinese.');
 if(language==='zh'&&!rentalVendorKey(vendor).includes('weewood'))throw new Error('Chinese messages are available for WeeWood.');
 const credits=unique(ctx.credits),transfers=unique(ctx.transfers),operations=unique(ctx.operations);
 const assets=rentalStatementAssets(ctx.inventory,credits).filter(a=>a.vendorKey===vendor&&(!dozers.length||dozers.some(d=>matchesRentalEquipment(d,a.name))));
 if(!assets.length)throw new Error('No rented dozers match this vendor.');
 const rows=assets.map(a=>{
  const start=rentalLedgerStart(operations,credits,transfers,a.name,a.rentalCreditFrom);
  const payments=credits.filter(c=>matchesRentalEquipment(c.equipment,a.name)&&c.paymentDate>=start&&c.paymentDate<=date);
  if(payments.some(c=>c.vendor&&rentalVendorKey(c.vendor)!==a.vendorKey))throw new Error('Reconcile the vendor on '+a.name+' payment allocations first.');
  const moves=transfers.filter(t=>t.transferDate>=start&&t.transferDate<=date&&(matchesRentalEquipment(t.fromEquipment,a.name)||matchesRentalEquipment(t.toEquipment,a.name)));
  if(moves.some(t=>rentalVendorKey(t.vendor)!==a.vendorKey||[t.fromEquipment,t.toEquipment].some(name=>!rentalStatementAssets(ctx.inventory,credits).some(peer=>matchesRentalEquipment(name,peer.name)&&peer.vendorKey===a.vendorKey))))throw new Error('Reconcile rental transfers for '+a.name+' first.');
  const usage=officeRentalUsage(operations,a.name,start||date,date),today=usage.work.find(w=>w.date===date);
  const reported=operations.some(o=>matchesRentalEquipment(o.equipment,a.name)&&o.date===date&&o.workType!=='Business');
  const paidDays=payments.reduce((s,c)=>s+n(c.daysPaid),0),inDays=moves.filter(t=>matchesRentalEquipment(t.toEquipment,a.name)).reduce((s,t)=>s+n(t.daysTransferred),0),outDays=moves.filter(t=>matchesRentalEquipment(t.fromEquipment,a.name)).reduce((s,t)=>s+n(t.daysTransferred),0);
  return {name:safe(a.name),hours:today?.hoursWorked||0,reported,balance:paidDays+inDays-outDays-usage.daysUsed,added:payments.filter(c=>c.paymentDate===date).reduce((s,c)=>s+n(c.daysPaid),0),notStarted:!!start&&start>date};
 }).sort((a,b)=>a.name.localeCompare(b.name));
 const zh=language==='zh',[y,m,d]=date.split('-'),vendorName=safe(assets[0].vendor);
 const out=[zh?'*工作报告 – '+d+'/'+m+'/'+y+'*':'*DAILY RENTAL REPORT – '+d+'/'+m+'/'+y+'*',vendorName,'',zh?'*今日工作（租赁工时）*':'*Today’s work (rental hours)*'];
 for(const r of rows)out.push('• '+r.name+' '+(r.hours>0?'✅ – '+r.hours+(zh?'小时':' hrs'):r.notStarted?'– '+(zh?'租赁周期尚未开始':'Rental cycle not started'):r.reported?'❌ – '+(zh?'已记录未工作':'No work recorded'):'⏳ – '+(zh?'等待工作报告':'Report pending')));
 const added=rows.filter(r=>r.added>0);if(added.length){out.push('',zh?'*今日付款分配增加的租赁期*':'*Rental credit added today*');for(const r of added)out.push('• '+r.name+' ➝ +'+rentalDayLabel(r.added,language));}
 out.push('',zh?'*当日结束剩余预付租赁期*':'*Prepaid rental remaining at day end*');for(const r of rows)out.push('• '+r.name+' ➝ '+(r.notStarted?(zh?'周期尚未开始':'Cycle not started'):rentalDayLabel(r.balance,language)));
 if(note.trim())out.push('',safe(note).slice(0,500));
 if(rows.some(r=>!r.reported&&!r.notStarted))out.push('',zh?'未收到报告的推土机余额暂未扣除今日工时。':'Balances for pending reports exclude unreported work today.');
 out.push('',zh?'按已分配付款及已记录工时计算；8个租赁工时 = 1天。':'Based on allocated payments and recorded work; 8 rental hours = 1 day.');
 return out.join('\n');
}
