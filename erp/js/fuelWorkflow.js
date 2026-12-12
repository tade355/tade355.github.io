import { TARGET_HOURS, LITRES_PER_HOUR, LITRES_PER_HOUR_AFTER_HOURS, DIESEL_RESERVE_LITRES } from './rules.js';
// Pure calculations shared by the planner, workflow and profitability.
export const FUEL_PURPOSES = ['Production', 'Trekking', 'Repairs', 'Maintenance', 'Burning debris', 'Vehicles / bikes', 'Generator'];
export function fuelRequirement({ hours = TARGET_HOURS, litresPerHour = LITRES_PER_HOUR, afterHoursRate = LITRES_PER_HOUR_AFTER_HOURS, reserve = DIESEL_RESERVE_LITRES, closing = 0 }) {
  const n = [hours, litresPerHour, reserve, closing, afterHoursRate].map(Number);
  if (n.some(x => !Number.isFinite(x) || x < 0) || n[0] > 24) throw new Error('Enter valid hours, consumption, reserve and closing fuel.');
  return Math.max(0, Math.round((Math.min(n[0],TARGET_HOURS) * n[1] + Math.max(0,n[0]-TARGET_HOURS)*n[4] + n[2] - n[3]) * 10) / 10);
}
export function lineBalance(record, lineId) {
  const events = record.events || [];
  const line = (record.data.lines || []).find(l => l.id === lineId);
  const total = type => events.filter(e => e.type === type && e.lineId === lineId).reduce((s,e) => s + Number(e.quantity || 0),0);
  return { approved: Number(line?.approvedQuantity ?? line?.quantity ?? 0), collected: total('collection'),
    delivered: events.filter(e=>e.type==='collection' && e.lineId===lineId).reduce((s,e)=>s+Number(e.delivered||0),0), issued: total('issue') };
}
export function workflowOutstanding(record) {
  const value = record.kind === 'Cost' ? Number(record.data.approvedAmount ?? record.data.amount ?? 0)
    : (record.events || []).filter(e=>e.type==='collection').reduce((s,e)=>s+Number(e.quantity)*Number(e.unitPrice),0);
  return Math.max(0,value-(record.events||[]).filter(e=>e.type==='payment').reduce((s,e)=>s+Number(e.amount),0));
}
function dayNumber(date) { return Math.floor(new Date(date+'T00:00:00Z').getTime()/86400000); }
export function workflowCostAmountInRange(record, from, to) {
  if (record?.kind !== 'Cost') return 0;
  const start=record.data.incurredDate;
  const end=record.data.incurredTo||start;
  if(!start||!end) return 0;
  const rangeStart=from||start; const rangeEnd=to||end;
  const overlapStart=rangeStart>start?rangeStart:start;
  const overlapEnd=rangeEnd<end?rangeEnd:end;
  if(overlapEnd<overlapStart)return 0;
  const totalDays=Math.max(1,dayNumber(end)-dayNumber(start)+1);
  const overlapDays=dayNumber(overlapEnd)-dayNumber(overlapStart)+1;
  return Number(record.data.amount??record.data.approvedAmount??0)*(overlapDays/totalDays);
}
function coveredDates(start,end){const out=[];for(let n=dayNumber(start);n<=dayNumber(end);n++)out.push(new Date(n*86400000).toISOString().slice(0,10));return out;}
export function workflowCosts(records, project, from, to, transportOverrideDates = new Set()) {
  const result = { dieselTransport:0, workerTransport:0, other:0, maintenance:0, pms:0, provisional:0, dieselDates:[], workerDates:[] };
  const inRange = date => (!from || date >= from) && (!to || date <= to);
  for (const r of records || []) {
    if (r.project !== project) continue;
    if (r.kind === 'Cost') {
      let amount = workflowCostAmountInRange(r,from,to);
      if (amount <= 0) continue;
      const start=r.data.incurredDate; const end=r.data.incurredTo||start;
      let dates=coveredDates(start,end).filter(inRange);
      if (['Diesel transport','Worker transport'].includes(r.data.category) && dates.length) {
        const included = dates.filter(date => !transportOverrideDates.has(date));
        amount *= included.length / dates.length;
        dates = included;
        if (!dates.length) continue;
      }
      if (r.status === 'Submitted' || r.status === 'Reviewed') result.provisional += amount;
      if (r.data.category === 'Diesel transport') { result.dieselTransport += amount; result.dieselDates.push(...dates); }
      else if (r.data.category === 'Worker transport') { result.workerTransport += amount; result.workerDates.push(...dates); }
      else if (r.data.category === 'Maintenance') result.maintenance += amount;
      else result.other += amount;
    }
    if (r.kind === 'Fuel') for (const e of r.events || []) {
      if (e.type !== 'issue' || !inRange(e.date)) continue;
      const line = r.data.lines.find(l=>l.id===e.lineId);
      const cost = Number(e.quantity)*Number(e.unitPrice);
      if (['Repairs','Maintenance'].includes(e.purpose)) result.maintenance += cost;
      else if (line?.product === 'PMS') result.pms += cost;
      else if (line?.product === 'Oil' || !['Production','Trekking'].includes(e.purpose)) result.other += cost;
      // Production and trekking diesel are already costed from operation reports.
    }
  }
  return result;
}
export function stationRelease(record) {
  if (record.kind !== 'Fuel' || !['Approved','Partially Collected','Collected'].includes(record.status)) throw new Error('Approve this request before issuing a station instruction.');
  const lines = record.data.lines.map(l=>l.product + (l.oilType ? ' ('+l.oilType+')' : '') + ': ' + (l.approvedQuantity ?? l.quantity) + ' L — ' + l.purpose).join('\n');
  return ['FUEL RELEASE ORDER · '+record.id,'Project: '+record.project,'Station: '+record.data.station,
    'Supply date: '+record.data.supplyDate,'Valid until: '+record.data.expiresOn,'Supply to: '+record.data.collector,
    'Supply method: '+record.data.supplyMethod,lines,'Approval: '+(record.events||[]).find(e=>e.type==='approve')?.at,
    'Please quote this reference on the receipt. Confirm the actual quantity released.'].join('\n');
}
