import { precedingDieselReports, previousDieselClosing, unallocatedDieselSupply, dieselEquipmentName } from './dieselReportChain.js';
import { tankTransferDelta } from './fuelLedger.js';

const hasReading = value => value !== '' && value != null && Number.isFinite(Number(value));
const machine = (a,b) => dieselEquipmentName(a) === dieselEquipmentName(b);
const tankSupply = row => !row.dieselSuperseded && (row.purpose || 'Dozer') === 'Dozer'
  && !/not tank fuel|maintenance diesel/i.test(row.notes || '');

// A form-only estimate. Never write these provisional figures to confirmed
// opening/closing or stock. A site confirmation replaces the reported daily
// supply in full, including a confirmed zero or a different confirmed amount.
export function reportDieselPreview({ reports = [], distributions = [], draft, reportedSupply = 0, used = 0, measuredClosing = null }) {
  const prior = precedingDieselReports(reports, draft);
  const supplies = distributions.filter(tankSupply);
  const confirmedOn = (date,project) => supplies.some(row => row.date === date && row.project === project && machine(row.equipment,draft.equipment));
  let anchor = -1;
  prior.forEach((row,i) => {
    if (hasReading(row.measuredClosingDiesel) || row.dieselManualOverride || row.dieselSafeguardVersion !== 1) anchor = i;
  });
  const physical = anchor >= 0 && hasReading(prior[anchor].measuredClosingDiesel)
    ? Number(prior[anchor].measuredClosingDiesel) - Number(prior[anchor].closingDiesel || 0) : 0;
  // A later same-day fueling may be confirmed in one daily total after an
  // earlier physical reading. Only the portion reported up to that reading
  // was already in the tank; retain the later portion once, not zero times.
  let confirmedAfterAnchor = 0;
  if (anchor >= 0 && (hasReading(prior[anchor].measuredClosingDiesel) || prior[anchor].dieselManualOverride)) {
    const point = prior[anchor];
    const total = supplies.filter(row => row.date === point.date && row.project === point.siteName && machine(row.equipment,draft.equipment))
      .reduce((sum,row) => sum+Number(row.litres || 0),0);
    const represented = prior.slice(0,anchor+1).filter(row => row.date === point.date && row.siteName === point.siteName)
      .reduce((sum,row) => sum+Number(row.managerDieselSupplied ?? row.dieselSupplied ?? 0),0);
    if (represented > 0) confirmedAfterAnchor = Math.max(0,total-represented);
  }
  const pendingPrior = prior.slice(anchor+1).reduce((sum,row) => sum + (confirmedOn(row.date,row.siteName) ? 0 : Math.max(0,Number(row.managerDieselSupplied || 0))),0);
  const previous = previousDieselClosing(reports,draft,distributions);
  const confirmedSupply = Number(unallocatedDieselSupply(reports,draft,supplies) || 0);
  const firstToday = !prior.some(row => row.date === draft.date);
  const movements = firstToday ? tankTransferDelta(distributions.filter(row => row.date === draft.date),draft.equipment,draft.date) : 0;
  const confirmedOpening = Number(previous || 0) + confirmedSupply + movements;
  const hasConfirmation = confirmedOn(draft.date,draft.siteName);
  const pendingSupply = hasConfirmation ? 0 : Math.max(0,Number(reportedSupply) || 0);
  const expectedOpening = confirmedOpening + physical + confirmedAfterAnchor + pendingPrior + pendingSupply;
  const expectedClosing = expectedOpening - Number(used || 0);
  return { previousClosing: previous, confirmedOpening, confirmedSupply, hasConfirmation,
    pendingSupply, pendingPrior, pendingTotal:pendingSupply+pendingPrior, expectedOpening, expectedClosing,
    confirmedClosing:confirmedOpening-Number(used || 0),
    variance:hasReading(measuredClosing) ? Number(measuredClosing)-expectedClosing : null };
}

// Display-only carry-forward for the previous day; earlier reports from today
// must not be labelled as yesterday's closing.
export function previousDayDieselClosing(reports, draft, distributions = []) {
  return previousDieselClosing(reports.filter(row => row.date < draft.date), draft, distributions);
}
