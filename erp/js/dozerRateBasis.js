import { matchesRentalEquipment } from './rentalHours.js';

// A renamed dozer retains its dated rates. A later rate must never replace
// the rate of an earlier workday just because the work uses an old label.
export function datedDozerRates(history, inventory, equipment, date) {
  const entry = (history || [])
    .filter(h => matchesRentalEquipment(h.equipment, equipment) && h.effectiveDate <= date)
    .sort((a, b) => String(b.effectiveDate).localeCompare(String(a.effectiveDate)))[0];
  if (entry) return entry;
  const asset = (inventory || []).find(i => matchesRentalEquipment(i.name, equipment));
  return { hourlyRate: asset?.hourlyRate || 0, rentalRatePerDay: asset?.rentalRatePerDay || 0,
    managementFeePerDay: asset?.managementFeePerDay || 0 };
}
