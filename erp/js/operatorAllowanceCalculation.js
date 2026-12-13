import {isSunday} from './dateUtils.js';
import {isOperatorAllowanceWork,TARGET_HOURS,SUNDAY_FLAT_DAY_RATE,DOZER_OVERTIME_RATE_DEFAULT} from './rules.js';

export const ALLOWANCE_EQUIPMENT = new Set(['EMG-001','EMG-002','EMG-003','EMG-004','EMG-006','EMG-007','EMG-008']);

// Allocate the daily threshold once across every activity/dozer/project for
// an operator. Summing any subset then attributes its share without resetting
// the eight-hour day. ID lookup also supports projected/copy records.
export function createOperatorAllowanceLookup(rows,dayRateFor,eligibleEquipment=ALLOWANCE_EQUIPMENT) {
  const byRow=new Map(),byId=new Map(),hoursByDay=new Map(),seen=new Set();
  const ordered=rows.map((row,index)=>({row,index})).sort((a,b)=>
    String(a.row.date||'').localeCompare(String(b.row.date||'')) ||
    String(a.row.timeResumed||'23:59').localeCompare(String(b.row.timeResumed||'23:59')) ||
    (a.row.reportGroupId && a.row.reportGroupId===b.row.reportGroupId ? Number(a.row.activitySequence||0)-Number(b.row.activitySequence||0) : 0) || a.index-b.index);
  for(const {row} of ordered) {
    if(row.id && seen.has(row.id))continue;
    if(row.id)seen.add(row.id);
    let amount=0;
    if(eligibleEquipment.has(row.equipment) && row.operatorId && isOperatorAllowanceWork(row)) {
      const key=row.operatorId+'|'+row.date,before=hoursByDay.get(key)||0;
      const hours=Math.max(0,Number(row.hoursWorked)||0),regular=Math.min(hours,Math.max(0,TARGET_HOURS-before));
      const rate=isSunday(row.date)?SUNDAY_FLAT_DAY_RATE:dayRateFor(row.operatorId);
      amount=regular/TARGET_HOURS*rate+(hours-regular)*DOZER_OVERTIME_RATE_DEFAULT;
      hoursByDay.set(key,before+hours);
    }
    byRow.set(row,amount);if(row.id)byId.set(row.id,amount);
  }
  return row=>byRow.get(row) ?? (row.id?byId.get(row.id):undefined) ?? 0;
}

export function calculateOperatorAllowance(rows,dayRateFor,eligibleEquipment) {
  const grouped=new Map(),seen=new Set();
  for(const row of rows) {
    if(row.id && seen.has(row.id))continue;
    if(row.id)seen.add(row.id);
    if(!eligibleEquipment.has(row.equipment)||!row.operatorId||!isOperatorAllowanceWork(row))continue;
    const key=row.operatorId+'|'+row.date;
    grouped.set(key,(grouped.get(key)||0)+Math.max(0,Number(row.hoursWorked)||0));
  }
  let total=0;
  for(const [key,hours] of grouped) {
    const [operatorId,date]=key.split('|');
    const rate=isSunday(date)?SUNDAY_FLAT_DAY_RATE:dayRateFor(operatorId);
    total+=Math.min(hours,TARGET_HOURS)/TARGET_HOURS*rate+Math.max(0,hours-TARGET_HOURS)*DOZER_OVERTIME_RATE_DEFAULT;
  }
  return total;
}
