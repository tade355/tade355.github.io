import { officialDailyRental, businessDealEntitlement, operatorExtraHourRate, ownedExtraHourRentalRate } from './dozerRentalPolicy.js';
import { workReportMachineKey } from './workReportCoverage.js';
import { maintenanceFuelDetails } from './fuelLedger.js';
import { requestLineCategory } from './requestCostClassification.js';
// "Daily Dashboard basis" — the cost rules behind the Daily Operations
// Dashboards, applied to every operation dated on/after DASHBOARD_BASIS_FROM.
// Earlier dates keep the legacy Profitability rules, so history entered
// before the dashboards existed doesn't move.
//
// Kept free of store/Supabase imports (everything is passed in) so the
// figures can be unit-tested and reconciled against the dashboards.
import { isSunday, addDays } from './dateUtils.js';

import { DASHBOARD_BASIS_FROM, DIESEL_LOGISTICS_PER_LITRE, dieselLogisticsCost, TARGET_HOURS, SUNDAY_BONUS_MIN_HOURS, SUNDAY_BONUS_TIERS, SUNDAY_BONUS_DAYS } from './rules.js';

export { DASHBOARD_BASIS_FROM, DIESEL_LOGISTICS_PER_LITRE, dieselLogisticsCost };
export const onDashboardBasis = (date) => !!date && date >= DASHBOARD_BASIS_FROM;

// Operator allowance is unchanged (ownedOperatorAllowance.js): the shared rule
// already prorates ₦50,000/8 hrs on Sundays and uses each operator's own Day
// Rate otherwise.
// Diesel logistics: ₦50 per litre supplied to Company-owned and Rented
// dozers (Partnership/Chizon dozers are excluded).

// Apply each distribution's project transport rate on its own date.
export function dieselLogisticsBasis(distributions, ownershipByName) {
  return distributions
    .filter((d) => onDashboardBasis(d.date) && (d.purpose || 'Dozer') === 'Dozer'
      && !/not tank fuel|maintenance diesel/i.test(d.notes || '') && ownershipByName.get(d.equipment) !== 'Partnership')
    .reduce((sum, d) => sum + dieselLogisticsCost(d.litres, d.project, d.date), 0);
}

// Rolling transport requests contain a previously owed balance and repeat earlier
// daily charges. Only the dated, itemised services are operating costs. The
// newest rolling request replaces earlier versions; payment of its balance is
// settlement, not a second cost.
export function rollingTransportCosts(requests, from, to, overriddenDates = new Set()) {
  const candidates = (requests || []).filter((r) => r.costHead === 'Logistics'
    && ['Pending', 'Approved', 'Paid'].includes(r.status)
    && /(?:operator|bike).*(?:diesel|transport)|diesel.*transport/i.test(r.description || '')
    && (r.items || []).some((i) => /carried balance|outstanding carried/i.test(i.description || '')));
  candidates.sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))
    || String(b.createdAt || b.created_at || '').localeCompare(String(a.createdAt || a.created_at || '')));
  const latest = candidates[0];
  const byDate = new Map();
  for (const item of latest?.items || []) {
    const label = String(item.description || '');
    const match = label.match(/\b(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)(?:\s+(\d{4}))?\b/i);
    if (!match || !/transport/i.test(label)) continue;
    const month = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'].indexOf(match[2].toLowerCase()) + 1;
    const day = `${match[3] || latest.date?.slice(0, 4) || ''}-${String(month).padStart(2, '0')}-${match[1].padStart(2, '0')}`;
    if (day < from || day > to || overriddenDates.has(day)) continue;
    const amount = Number(item.amount) || 0;
    const row = byDate.get(day) || { operator: 0, diesel: 0 };
    if (/operator/i.test(label)) row.operator += amount;
    else if (/diesel/i.test(label)) row.diesel += amount;
    byDate.set(day, row);
  }
  return { operator: [...byDate.values()].reduce((n, r) => n + r.operator, 0),
    diesel: [...byDate.values()].reduce((n, r) => n + r.diesel, 0), datesWithDiesel: new Set([...byDate].filter(([, r]) => r.diesel > 0).map(([d]) => d)) };
}

// Sunday bonus policy for supervisors, on the dashboard basis. Per supervisor
// per Sunday: 3 or more dozers worked at least 6 hrs = ₦20,000, 2 = ₦10,000,
// 1 = ₦5,000; then by the days that supervisor worked Monday to Saturday of
// that week: 5 or more = full, 3 to 4 = 50%, 2 or fewer = nothing.
// `rows` are the operations being costed; `weekRows` (default: the same rows)
// must hold the operations of the preceding six days for the weekly rule.
export const SUNDAY_BONUS_BASIS_TEXT = 'Sunday bonus policy: ₦20,000 / ₦10,000 / ₦5,000 for 3 / 2 / 1 dozers at 6 hrs or more; halved for 3 to 4 days worked that week';

export function sundayBonusFor(dozersAtMinHours, daysWorkedInWeek) {
  const tier = (SUNDAY_BONUS_TIERS.find(([dozers]) => dozersAtMinHours >= dozers) || [0, 0])[1];
  const factor = (SUNDAY_BONUS_DAYS.find(([days]) => daysWorkedInWeek >= days) || [0, 0])[1];
  return tier * factor;
}

export function supervisorSundayAllowanceBasis(rows, weekRows = rows) {
  const hoursBySupervisorDateDozer = {};
  rows.forEach((o) => {
    if (!onDashboardBasis(o.date) || !isSunday(o.date) || !o.supervisorId || !(o.hoursWorked > 0)) return;
    const key = `${o.date}|${o.supervisorId}`;
    if (!hoursBySupervisorDateDozer[key]) hoursBySupervisorDateDozer[key] = {};
    hoursBySupervisorDateDozer[key][o.equipment] = (hoursBySupervisorDateDozer[key][o.equipment] || 0) + o.hoursWorked;
  });
  return Object.entries(hoursBySupervisorDateDozer).reduce((sum, [key, byDozer]) => {
    const [date, supervisorId] = key.split('|');
    const qualifying = Object.values(byDozer).filter((h) => h >= SUNDAY_BONUS_MIN_HOURS).length;
    const days = new Set(weekRows.filter((o) => o.supervisorId === supervisorId && o.hoursWorked > 0 && o.date >= addDays(date, -6) && o.date < date).map((o) => o.date)).size;
    return sum + sundayBonusFor(qualifying, days);
  }, 0);
}

// PMS collected at the station, priced as recorded. A collection whose notes
// mention "wash" or "maintenance" is a Maintenance cost (e.g. engine
// washing); one whose notes say "unexplained" is a flagged operations cost
// that has no explanation yet; everything else is the Tacoma vehicle.
export function pmsKind(collection) {
  const notes = collection.notes || '';
  const explicit = notes.match(/^\[PMS use: (Tacoma|Bikes|Maintenance|Other)\]/i)?.[1]?.toLowerCase();
  if (explicit === 'other') return 'unexplained';
  if (explicit) return explicit;
  // Older records have no dedicated use field. Use only clear evidence in
  // their notes; keep everything else unallocated instead of calling it Tacoma.
  if (/bike|motorcycle/i.test(notes)) return 'bikes';
  if (/wash|maintenance|repair/i.test(notes)) return 'maintenance';
  if (/tacoma/i.test(notes)) return 'tacoma';
  return 'unexplained';
}

export function pmsBasis(collections) {
  const out = { tacoma: 0, bikes: 0, unexplained: 0, maintenance: 0, tacomaLitres: 0, bikesLitres: 0, unexplainedLitres: 0, maintenanceLitres: 0 };
  collections.forEach((c) => {
    if (c.fuelType !== 'PMS' || !onDashboardBasis(c.date)) return;
    const kind = pmsKind(c);
    out[kind] += (c.litres || 0) * (c.unitPrice || 0);
    out[`${kind}Litres`] += c.litres || 0;
  });
  return out;
}

// Maintenance Incurred: Approved/Paid Maintenance fund requests, logged
// Maintenance expenses and PMS used for maintenance — the money spent on
// repairing the fleet, shown under Machine Recovery rather than inside
// Operations Profit.
export function maintenanceBasis({ fundRequests, expenses, fundRequestTotal, pms, distributions = [] }) {
  const fromRequests = fundRequests
    .filter((r) => onDashboardBasis(r.date) && (r.status === 'Approved' || r.status === 'Paid'))
    .reduce((sum, r) => sum + fundRequestTotal({...r,items:(r.items||[]).filter(item=>requestLineCategory(r,item)==='Maintenance')}), 0);
  const fromExpenses = expenses
    .filter((e) => onDashboardBasis(e.date) && e.category === 'Maintenance' && !String(e.id || '').startsWith('FUEL-WF:'))
    .reduce((sum, e) => sum + (e.amount || 0), 0);
  const maintenanceFuel = distributions.filter(row => onDashboardBasis(row.date))
    .reduce((total, row) => total + (maintenanceFuelDetails(row)?.cost || 0), 0);
  return fromRequests + fromExpenses + pms.maintenance + maintenanceFuel;
}

export const RENTED_RENTAL_COST_BASIS_TEXT = 'Office rental: first 8 hours at daily rental ÷ 8. Extra hours paid to operator at deal-day rate ÷ 8; deal-day rate = daily rental ÷ 2 (Collins ₦220,000). Business deals are internal only.';
export const OWNED_RENTAL_COST_BASIS_TEXT = 'First 8 office hours at the dated hourly rate; extra machine rental/recovery = daily rental ÷ 2 ÷ 8, plus separate operator allowance of ₦10,000/hr. Company trekking is free.';

// hoursBefore is office work already allocated to this dozer on this date.
export function dozerCostFor(o, ownership, hourlyRate, hoursBefore = 0, dailyRentalRate = 0) {
  const own = ownership || 'Company';
  const hours = Math.max(0, Number(o.hoursWorked) || 0), rate = Math.max(0, Number(hourlyRate) || 0);
  if (o.operationType === 'Trekking' && own !== 'Rented') return 0;
  if (!onDashboardBasis(o.date)) {
    if (o.workType === 'Business' && o.businessAmount && own !== 'Company') return Number(o.businessAmount);
    return hours * rate;
  }
  if (o.workType === 'Business') return own === 'Rented'
    ? businessDealEntitlement(o.equipment, hours, dailyRentalRate, rate)
    : own !== 'Company' && o.businessAmount ? Number(o.businessAmount) : hours * rate;
  if (own === 'Partnership') return hours * rate;
  const regular = Math.min(hours, Math.max(0, TARGET_HOURS - Math.max(0, Number(hoursBefore) || 0)));
  const extra = hours - regular;
  const regularRate = own === 'Rented' ? officialDailyRental(dailyRentalRate, rate) / TARGET_HOURS : rate;
  const extraRate = own === 'Rented' ? operatorExtraHourRate(own, o.equipment, dailyRentalRate, rate) : ownedExtraHourRentalRate(dailyRentalRate, rate);
  return regular * regularRate + extra * extraRate;
}

// Allocate eight regular hours once per dozer/day across all reports/projects.
// Operator extras for Rented are included once in cost, never in owner accrual.
export function createDozerCostLookup(rows, ownershipFor, hourlyRateAsOf, dailyRateAsOf = () => 0) {
  const own = name => typeof ownershipFor === 'function' ? (ownershipFor(name) || 'Company') : (ownershipFor.get(name) || 'Company');
  const buckets = new Map(), byRow = new Map(), byId = new Map();
  const minutes = o => { const p = String(o.timeResumed || '').split(':').map(Number); return p.length === 2 && p.every(Number.isFinite) ? p[0] * 60 + p[1] : Infinity; };
  const ordered = (rows || []).map((row, index) => ({ row, index })).sort((a, b) => String(a.row.date || '').localeCompare(String(b.row.date || '')) || minutes(a.row) - minutes(b.row) || (a.row.reportGroupId && a.row.reportGroupId === b.row.reportGroupId ? Number(a.row.activitySequence||0)-Number(b.row.activitySequence||0) : 0) || a.index - b.index);
  const calculate = (o, before = 0) => {
    const ownership = own(o.equipment), rate = hourlyRateAsOf(o.equipment, o.date), daily = dailyRateAsOf(o.equipment, o.date);
    const hours = Math.max(0, Number(o.hoursWorked) || 0);
    const freeTrekking = o.operationType === 'Trekking' && ownership !== 'Rented';
    const office = o.workType !== 'Business' && !freeTrekking;
    const regular = office ? Math.min(hours, Math.max(0, TARGET_HOURS - before)) : 0;
    const extraHours = office ? hours - regular : 0;
    const cost = dozerCostFor(o, ownership, rate, before, daily);
    const ownerRate = ownership === 'Rented' ? officialDailyRental(daily, rate) / TARGET_HOURS : Math.max(0, Number(rate) || 0);
    const ownerRentalCost = !office || ownership === 'Company' ? 0 : onDashboardBasis(o.date) ? regular * ownerRate : cost;
    const operatorExtraCost = extraHours * operatorExtraHourRate(ownership, o.equipment, daily, rate);
    return { cost, ownerRentalCost, operatorExtraCost, regularHours: regular, extraHours, ownership, office, hours };
  };
  for (const { row: o } of ordered) {
    const key = String(o.date || '') + '|' + workReportMachineKey(o.equipment);
    const before = buckets.get(key) || 0, entry = calculate(o, before);
    if (entry.office && onDashboardBasis(o.date)) buckets.set(key, before + entry.hours);
    byRow.set(o, entry); if (o.id) byId.set(o.id, entry);
  }
  return o => byRow.get(o) || (o.id && byId.get(o.id)) || calculate(o);
}

export function machineRecoveredBasis(rows, ownershipByName, hourlyRateAsOf, dailyRateAsOf = () => 0, allRows = rows) {
  const cost = createDozerCostLookup(allRows, ownershipByName, hourlyRateAsOf, dailyRateAsOf);
  return rows.filter(o => onDashboardBasis(o.date) && o.workType !== 'Business' && (ownershipByName.get(o.equipment) || 'Company') === 'Company')
    .reduce((total, o) => total + cost(o).cost, 0);
}
