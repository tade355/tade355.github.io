import {dieselEquipmentName,compareDieselReports} from './dieselReportOrder.js';
export {dieselEquipmentName,compareDieselReports,transferAfterDieselReading} from './dieselReportOrder.js';
import {dieselTankDays} from './dieselTankLedger.js';
const reading = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
export function precedingDieselReports(reports, draft) {
  return reports.filter(row => (!draft.id || row.id !== draft.id) && dieselEquipmentName(row.equipment) === dieselEquipmentName(draft.equipment)
    && (row.date < draft.date || (row.date === draft.date && (!draft.timeResumed || compareDieselReports(row, draft) < 0))))
    .slice().sort(compareDieselReports);
}
export function previousDieselClosing(reports, draft, distributions = [], inventory = []) {
  const prior = precedingDieselReports(reports,draft);
  const sameDay = prior.some(row => row.date === draft.date);
  const moves = distributions.filter(row => row.date < draft.date || (sameDay && row.date === draft.date));
  const result = dieselTankDays({operations:prior,distributions:moves,inventory},{equipment:draft.equipment,to:draft.date});
  return result.rows.at(-1)?.closing ?? null;
}
export function unallocatedDieselSupply(reports, draft, distributions) {
  const matches = distributions.filter(row => !/not tank fuel|maintenance diesel/i.test(row.notes || '') && !row.dieselSuperseded && (row.purpose || 'Dozer') === 'Dozer' && row.date === draft.date && row.project === draft.siteName
    && dieselEquipmentName(row.equipment) === dieselEquipmentName(draft.equipment));
  if (!matches.length) return null;
  const total = matches.reduce((sum,row) => sum + Number(row.litres || 0),0);
  // The first activity owns the day's confirmed movements in the shared ledger.
  const allocated = precedingDieselReports(reports,draft).some(row => row.date === draft.date) ? total : 0;
  return Math.max(0,total - allocated);
}
export function lastDieselReading(reports) {
  return reports.filter(row => reading(row.closingDiesel)).slice().sort(compareDieselReports).at(-1) || null;
}

