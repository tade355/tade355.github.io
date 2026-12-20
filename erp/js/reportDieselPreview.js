import { precedingDieselReports, previousDieselClosing, unallocatedDieselSupply, dieselEquipmentName } from './dieselReportChain.js';
import { tankTransferDelta } from './fuelLedger.js';

const hasReading = value => value !== '' && value != null && Number.isFinite(Number(value));
const machine = (a,b) => dieselEquipmentName(a) === dieselEquipmentName(b);
const tankSupply = row => !row.dieselSuperseded && (row.purpose || 'Dozer') === 'Dozer'
  && !/not tank fuel|maintenance diesel/i.test(row.notes || '');

// One calculated balance for the form summary and detailed fields. Physical
// readings and reported-but-unconfirmed supply are separate comparisons;
// neither silently changes the confirmed tank ledger.
export function reportDieselPreview({ reports = [], distributions = [], inventory = [], draft, reportedSupply = 0, used = 0, measuredClosing = null }) {
  const prior = precedingDieselReports(reports, draft);
  const supplies = distributions.filter(tankSupply);
  const confirmedOn = (date,project) => supplies.some(row => row.date === date && row.project === project && machine(row.equipment,draft.equipment));
  let anchor = -1;
  prior.forEach((row,i) => {
    if (row.dieselManualOverride || row.dieselSafeguardVersion !== 1) anchor = i;
  });
  const pendingPrior = prior.slice(anchor+1).reduce((sum,row) => sum + (confirmedOn(row.date,row.siteName) ? 0 : Math.max(0,Number(row.managerDieselSupplied || 0))),0);
  const previous = previousDieselClosing(reports,draft,distributions,inventory);
  const confirmedSupply = Number(unallocatedDieselSupply(reports,draft,supplies) || 0);
  const firstToday = !prior.some(row => row.date === draft.date);
  const movements = firstToday ? tankTransferDelta(distributions.filter(row => row.date === draft.date),draft.equipment,draft.date) : 0;
  const confirmedOpening = Number(previous || 0) + confirmedSupply + movements;
  const hasConfirmation = confirmedOn(draft.date,draft.siteName);
  const pendingSupply = hasConfirmation ? 0 : Math.max(0,Number(reportedSupply) || 0);
  const expectedOpening = confirmedOpening;
  const expectedClosing = expectedOpening - Number(used || 0);
  return { previousClosing: previous, confirmedOpening, confirmedSupply, hasConfirmation,
    pendingSupply, pendingPrior, pendingTotal:pendingSupply+pendingPrior, expectedOpening, expectedClosing,
    confirmedClosing:confirmedOpening-Number(used || 0),
    variance:hasReading(measuredClosing) ? Number(measuredClosing)-expectedClosing : null };
}

// Display-only carry-forward for the previous day; earlier reports from today
// must not be labelled as yesterday's closing.
export function previousDayDieselClosing(reports, draft, distributions = [], inventory = []) {
  return previousDieselClosing(reports.filter(row => row.date < draft.date), draft, distributions, inventory);
}
