import {isSunday} from './dateUtils.js';
import {isOperatorAllowanceWork,TARGET_HOURS,SUNDAY_FLAT_DAY_RATE,DOZER_OVERTIME_RATE_DEFAULT} from './rules.js';

export function calculateOperatorAllowance(rows,dayRateFor,eligibleEquipment) {
  const grouped=new Map();
  for(const row of rows) {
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
