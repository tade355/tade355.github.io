import { isVehicleLogisticsCost } from './additionalOperatingCosts.js';
// One profitability register, derived from the original costs. Payments never
// create new cost rows. Matching is by project, incurred day and component.
import { isLowbedCost } from './projectLogistics.js';
import { dieselLogisticsCost, DASHBOARD_BASIS_FROM } from './rules.js';

export const LOGISTICS_COMPONENTS = ['Diesel transport', 'Staff transport', 'Bike fuel', 'Vehicle repairs / servicing', 'Hotel / accommodation', 'Other logistics'];
export const COST_TREATMENTS = ['Incurred', 'Additional', 'Linked', 'Settlement', 'Estimate'];
const dayOK = value => /^\d{4}-\d{2}-\d{2}$/.test(value || '') && !Number.isNaN(Date.parse(value+'T00:00:00Z')) && new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
const norm = value => String(value || '').trim().toLowerCase().replace(/\s+/g,' ');
const componentName = value => value === 'Worker transport' ? 'Staff transport' : value;
export function inferLogisticsComponent(text) {
  text=String(text||'');
  if (/hotel|accomm?odat/i.test(text)) return 'Hotel / accommodation';
  if (isVehicleLogisticsCost({category:'Logistics',description:text})) return 'Vehicle repairs / servicing';
  if (/bike|motorcycle/i.test(text) && /fuel|petrol|pms/i.test(text)) return 'Bike fuel';
  const diesel=/diesel|\bago\b/i.test(text);
  const staff=/operator|worker|staff|personnel|mechanic/i.test(text);
  if(diesel && staff) return '';
  if(diesel && /transport|delivery|t[\s-]*far|fare|keg/i.test(text)) return 'Diesel transport';
  if(staff && /transport|t[\s-]*far|fare/i.test(text)) return 'Staff transport';
  return '';
}
export function validateCostBasis(basis, today) {
  if(!basis) return '';
  if(basis.treatment!=='Settlement' && !LOGISTICS_COMPONENTS.includes(basis.component)) return 'Choose what this logistics item is for.';
  if(basis.component==='Other logistics'&&!String(basis.note||'').trim()) return 'Briefly describe the other logistics cost.';
  if(!COST_TREATMENTS.includes(basis.treatment)) return 'Choose how this cost should be recorded.';
  if(!dayOK(basis.incurredDate)) return 'Enter the actual service date for each logistics line.';
  if(basis.treatment !== 'Estimate' && today && basis.incurredDate>today) return 'Future costs must be marked Planned / estimate.';
  if(basis.treatment === 'Linked' && !basis.sourceRef) return 'Select the existing cost this request will pay.';
  if(basis.treatment === 'Additional' && (!String(basis.serviceRef||'').trim() || !String(basis.note||'').trim()))
    return 'Give the additional trip reference and explain why it is a separate cost.';
  return '';
}
function ambiguous(text) {
  return /previous balance|outstanding balance|carried balance|balance\s*(?:b\/f|brought forward)|covering|accumulated|subtotal/i.test(text)
    || /\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4}.*\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4}/s.test(text);
}


export function hotelCostAllocations(request) {
  const items = request.items || [];
  const total = items.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
  const description = String(request.description || '');
  const dated = [...description.matchAll(/(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})\s*@\s*(?:₦|NGN|N)?\s*([\d,]+(?:\.\d{1,2})?)/gi)].map(match => ({
    date: String(match[3].length === 2 ? 2000 + Number(match[3]) : Number(match[3])) + '-' + match[2].padStart(2, '0') + '-' + match[1].padStart(2, '0'),
    amount: Number(match[4].replaceAll(',', ''))
  }));
  if (dated.length) {
    if (dated.every(row => dayOK(row.date)) && Math.abs(dated.reduce((sum,row)=>sum+row.amount,0)-total)<0.01)
      return {rows:dated, note:''};
    return {rows:[],note:'Hotel stay dates/amounts do not reconcile to the request total; allocate before counting.'};
  }
  if (/outstanding|previous balance|balance brought|balance b\/f|arrears/i.test(description))
    return {rows:[],note:'Outstanding hotel balance: allocate the original stay dates and link earlier costs; payment is not a new hotel cost.'};
  const hotelItems = items.filter(item => /hotel|accomm?odat/i.test(item.description || ''));
  if (hotelItems.length && hotelItems.length !== items.length)
    return {rows:[{date:request.date,amount:hotelItems.reduce((sum,item)=>sum+(Number(item.amount)||0),0)}],
      note:'Mixed hotel request: only the identified hotel lines are allocated here; classify/date the remaining lines separately.'};
  return {rows:total>0?[{date:request.date,amount:total}]:[],note:'Legacy request date used for hotel stay; verify the actual stay date.'};
}

export function buildLogisticsRegister(ctx, project, from, to) {
  const candidates=[], notes=[];
  const inRange=date=>dayOK(date)&&(!from||date>=from)&&(!to||date<=to);
  const requests=(ctx.fundRequests||[]).filter(r=>r.project===project&&r.costHead==='Logistics'&&r.status!=='Rejected');
  const structuredRequests=new Set(requests.filter(r=>(r.items||[]).some(i=>i.costBasis)).map(r=>r.id));
  const workflows=(ctx.fuelWorkflows||[]).filter(r=>r.project===project&&r.kind==='Cost'&&r.status!=='Rejected'&&LOGISTICS_COMPONENTS.includes(componentName(r.data?.category)));
  const workflowLinked=new Set(workflows.map(r=>r.data?.linkedFundRequestId).filter(Boolean));
  const add=row=>{
    if(!inRange(row.date)) return;
    const amount=Number(row.amount||0);
    candidates.push({...row, amount:Number.isFinite(amount)?amount:0, invalid:row.invalid||!Number.isFinite(amount)||amount<0, counted:false, status:row.status||'Actual', note:row.note||(!Number.isFinite(amount)||amount<0?'Invalid cost amount':'')});
  };
  for(const e of ctx.expenses||[]) {
    if(e.project!==project||e.category!=='Logistics'||isLowbedCost(e)||String(e.id).startsWith('FUEL-WF:')) continue;
    const explicit=String(e.description||'').match(/^Daily logistics\s*[—–-]\s*(Staff transport|Diesel transport|Bike fuel)\b/i)?.[1];
    if (/hotel|accomm?odat/i.test(e.description || '')) {
      if (e.fundRequestId && requests.some(r=>r.id===e.fundRequestId && /hotel|accomm?odat/i.test([r.description,...(r.items||[]).map(item=>item.description)].join(' ')))) continue;
      if (ambiguous(e.description || '')) {
        if (inRange(e.date)) notes.push({source:e.id,date:e.date,amount:Number(e.amount)||0,
          note:'Hotel settlement expense needs its original stay dates or a link to the original request; not a new cost on the payment date.'});
        continue;
      }
    }
    const component=LOGISTICS_COMPONENTS.find(c=>norm(c)===norm(explicit))||inferLogisticsComponent(e.description);
    if(!component) continue;
    if(e.fundRequestId&&(structuredRequests.has(e.fundRequestId)||workflowLinked.has(e.fundRequestId))) continue;
    add({ref:'expense:'+e.id,source:e.id,date:e.date,component,amount:e.amount,
      priority:explicit?100:70,treatment:'Incurred',description:e.description,
      serviceRef:e.paymentReference||'',created:e.createdAt||'',provisional:false});
  }
  // Stable eventRef survives item re-insertion and shared-dozer allocations.
  for(const r of requests) {
    if(isLowbedCost(r)&&!(r.items||[]).some(i=>i.costBasis)) continue;
    const grouped=new Map();
    for(const [index,i] of (r.items||[]).entries()) {
      const b=i.costBasis;
      if(!b) continue;
      const key=[b.eventRef||i.id||index,b.incurredDate,b.component,b.treatment,b.sourceRef||''].join('|');
      const g=grouped.get(key)||{...b,amount:0};
      g.amount+=Number(i.amount)||0; grouped.set(key,g);
    }
    for(const [key,b] of grouped) {
      const error=validateCostBasis(b);
      const ref='request:'+r.id+':'+(b.eventRef||key)+':'+b.incurredDate+':'+String(b.component||'balance').replaceAll(' ','-');
      add({ref,source:r.id,date:b.incurredDate,component:b.component||'Unallocated balance',amount:b.amount,priority:90,
        treatment:b.treatment,sourceRef:b.sourceRef||'',serviceRef:b.serviceRef||'',description:r.description||'Logistics request',
        created:r.createdAt||'',provisional:!['Approved','Partially Approved','Paid'].includes(r.status),
        note:error||b.note||'',invalid:!!error});
    }
    if(grouped.size || workflowLinked.has(r.id)) continue;
    const text=[r.description,...(r.items||[]).map(i=>i.description)].join(' ');
    if (/hotel|accomm?odat/i.test(text)) {
      if (!['Approved','Partially Approved','Paid'].includes(r.status) && !/\bincurred\b/i.test(text)) continue;
      const hotel = hotelCostAllocations(r);
      if (hotel.note && inRange(r.date)) notes.push({source:r.id,date:r.date,
        amount:(r.items||[]).reduce((sum,item)=>sum+(Number(item.amount)||0),0),note:hotel.note});
      hotel.rows.forEach((row,index)=>add({ref:'request:'+r.id+':hotel:'+index,source:r.id,
        date:row.date,component:'Hotel / accommodation',amount:row.amount,priority:r.status==='Paid'?65:60,
        treatment:'Incurred',description:r.description,created:r.createdAt||'',
        provisional:!['Approved','Partially Approved','Paid'].includes(r.status),note:hotel.note}));
      continue;
    }
    if(ambiguous(text)) {
      if(inRange(r.date)) notes.push({source:r.id,date:r.date,amount:(r.items||[]).reduce((s,i)=>s+Number(i.amount||0),0),
        note:'Bundled period or previous balance: assign dated cost lines; payment total is excluded.'});
      continue;
    }
    const component=inferLogisticsComponent(text);
    if(!component) {
      if(inRange(r.date)&&/transport|fare|bike|keg/i.test(text)) notes.push({source:r.id,date:r.date,
        note:'Split mixed transport into dated diesel transport, staff transport and bike fuel lines.'});
      continue;
    }
    if(!['Approved','Partially Approved','Paid'].includes(r.status)&&!/\bincurred\b/i.test(text)) continue;
    add({ref:'request:'+r.id+':legacy',source:r.id,date:r.date,component,
      amount:(r.items||[]).reduce((s,i)=>s+Number(i.amount||0),0),priority:component==='Vehicle repairs / servicing'&&r.status==='Paid'?65:60,treatment:'Incurred',
      description:r.description,created:r.createdAt||'',provisional:!['Approved','Partially Approved','Paid'].includes(r.status),
      note:'Legacy request date used; verify the service date.'});
  }
  for(const w of workflows) {
    const d=w.data||{};
    if(d.linkedFundRequestId&&structuredRequests.has(d.linkedFundRequestId)) continue;
    if(d.incurredTo&&d.incurredTo!==d.incurredDate) {
      if((!to||d.incurredDate<=to)&&(!from||d.incurredTo>=from))
        notes.push({source:w.id,date:d.incurredDate,amount:Number(d.amount)||0,note:'Multi-day transport needs dated lines; it is not spread evenly or charged on the payment date.'});
      continue;
    }
    add({ref:'workflow:'+w.id,source:w.id,date:d.incurredDate,component:componentName(d.category),
      amount:d.amount,priority:80,treatment:d.costTreatment||'Incurred',sourceRef:d.sourceRef||'',
      serviceRef:d.serviceRef||d.evidence||'',description:d.description,created:w.createdAt||'',
      provisional:!['Approved','Paid','Partially Paid'].includes(w.status),note:d.reconciliationNote||''});
  }
  for(const c of ctx.bikeFuelCollections||[]) {
    add({ref:'station:'+c.id,source:c.id,date:c.date,component:'Bike fuel',
      amount:Number(c.litres||0)*Number(c.unitPrice||0),priority:50,treatment:'Incurred',
      serviceRef:c.reference||'',description:'Station PMS issued for bikes',created:c.createdAt||''});
  }
  const ownership=new Map((ctx.inventory||[]).map(i=>[i.name,i.ownership]));
  const estimates=new Map();
  for(const d of ctx.distributions||ctx.dieselSiteDistributions||[]) {
    if(d.project!==project||!inRange(d.date)||d.date<DASHBOARD_BASIS_FROM||(d.purpose||'Dozer')!=='Dozer'
      ||/maintenance diesel|not tank fuel/i.test(d.notes||'')||ownership.get(d.equipment)==='Partnership'||!(d.litres>0)) continue;
    estimates.set(d.date,(estimates.get(d.date)||0)+dieselLogisticsCost(d.litres,project,d.date));
  }
  for(const [date,amount] of estimates) add({ref:'estimate:'+date,source:'Transport estimate',date,
    component:'Diesel transport',amount,priority:0,treatment:'Estimate',
    description:'Dated transport rate × litres supplied; replaced by reported actual diesel transport.'});
  const buckets=new Map();
  for(const row of candidates) {
    const vehicle = row.component === 'Vehicle repairs / servicing';
    const asset = String(row.description||'').match(/tacoma|(?:bike|motorcycle)\s*[-#]?\s*\d+/i)?.[0]?.toLowerCase().replace(/\s+/g,'') || 'unassigned';
    const key=row.date+'|'+row.component+(vehicle?'|'+asset:'');
    if(!buckets.has(key)) buckets.set(key,[]);
    buckets.get(key).push(row);
  }
  const sameRefs=new Set();
  for(const rows of buckets.values()) {
    const actual=rows.filter(r=>['Incurred','Additional'].includes(r.treatment)&&!r.invalid&&r.amount>=0)
      .sort((a,b)=>b.priority-a.priority||String(a.created).localeCompare(String(b.created))||a.ref.localeCompare(b.ref));
    const base=actual.find(r=>r.treatment==='Incurred');
    const firstReceipt=new Map();
    for(const row of actual) {
      const receipt=norm(row.serviceRef);
      if(receipt&&!firstReceipt.has(receipt)) firstReceipt.set(receipt,row);
    }
    for(const row of rows) {
      if(row.invalid) {row.status='Needs review';continue;}
      if(row.treatment==='Settlement') {row.status='Balance / settlement';row.note=row.note||'No new operating cost. Link to earlier costs.';continue;}
      if(row.treatment==='Linked') {
        const target=candidates.find(c=>c.ref===row.sourceRef&&c.date===row.date&&c.component===row.component&&['Incurred','Additional'].includes(c.treatment));
        row.status=target?'Linked — no new cost':'Needs review';
        row.note=target?'Payment request linked to '+target.source:'The linked incurred cost could not be found for this date and component.';
        continue;
      }
      if(row.treatment==='Estimate') {
        row.status=base||actual.some(r=>r.treatment==='Additional')?'Replaced estimate':'Estimate';
        // Planned request amounts never replace incurred costs or rate estimates.
        const formula=rows.find(r=>r.ref.startsWith('estimate:'));
        row.counted=row.status==='Estimate'&&(formula?row===formula:row===rows.find(r=>r.treatment==='Estimate'));
        continue;
      }
      const fingerprint=row.serviceRef?norm(row.serviceRef):'';
      const duplicate=fingerprint && firstReceipt.get(fingerprint)!==row;
      if(sameRefs.has(row.ref)||duplicate) {row.status='Duplicate review';row.note='Same cost reference already appears; no extra cost counted.';continue;}
      if(row===base||row.treatment==='Additional') {row.counted=true;row.status='Actual';sameRefs.add(row.ref);}
      else {row.status='Overlap review';row.note='Another actual cost covers this component and day. Link it, or mark a genuine additional trip with a reason.';}
    }
  }
  for(const row of candidates.filter(r=>r.treatment==='Linked')) {
    if(!candidates.some(r=>r.ref===row.sourceRef&&r.counted&&r.status==='Actual')) {
      row.status='Needs review'; row.note='Linked source is missing or not counted; reconcile the original cost.';
    }
  }
  const counted=candidates.filter(r=>r.counted);
  const sum=rows=>Math.round(rows.reduce((s,r)=>s+r.amount,0)*100)/100;
  const actual=counted.filter(r=>r.status==='Actual');
  const result={rows:candidates.sort((a,b)=>a.date.localeCompare(b.date)||a.component.localeCompare(b.component)||a.ref.localeCompare(b.ref)),
    issues:notes,total:sum(counted),actualTotal:sum(actual),estimateTotal:sum(counted.filter(r=>r.status==='Estimate')),
    staff:sum(actual.filter(r=>r.component==='Staff transport')),bikeFuel:sum(actual.filter(r=>r.component==='Bike fuel')),
    vehicleRepairs:sum(actual.filter(r=>r.component==='Vehicle repairs / servicing')),
    accommodation:sum(actual.filter(r=>r.component==='Hotel / accommodation')),
    diesel:sum(actual.filter(r=>r.component==='Diesel transport')),provisional:sum(actual.filter(r=>r.provisional))};
  result.reviewCount=notes.length+candidates.filter(r=>/review/i.test(r.status)||/^Legacy request/.test(r.note)).length;
  return result;
}
