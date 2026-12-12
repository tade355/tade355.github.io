import { DOZER_OVERTIME_RATE_DEFAULT } from './rules.js';
// Shared internal entitlement policy. These figures never accrue to machine owners.
export const RENTAL_DAY_HOURS = 8;
export function officialDailyRental(dailyRate, hourlyRate = 0) {
  const daily = Number(dailyRate), hourly = Number(hourlyRate);
  return Number.isFinite(daily) && daily > 0 ? daily : Number.isFinite(hourly) ? Math.max(0, hourly) * RENTAL_DAY_HOURS : 0;
}
export function businessDealDayRate(equipment, dailyRate, hourlyRate = 0) {
  if (/^(?:d8k\s*)?collins$/i.test(String(equipment || '').trim())) return 220000;
  return officialDailyRental(dailyRate, hourlyRate) / 2;
}
export function businessDealEntitlement(equipment, hours, dailyRate, hourlyRate = 0) {
  const value = Number(hours);
  return (Number.isFinite(value) ? Math.max(0, value) : 0) * businessDealDayRate(equipment, dailyRate, hourlyRate) / RENTAL_DAY_HOURS;
}
export function operatorExtraHourRate(ownership, equipment, dailyRate, hourlyRate = 0) {
  return ownership === 'Rented' ? businessDealDayRate(equipment, dailyRate, hourlyRate) / RENTAL_DAY_HOURS
    : ownership === 'Company' || ownership === 'Partnership' ? DOZER_OVERTIME_RATE_DEFAULT : 0;
}
export function ownedExtraHourRentalRate(dailyRate, hourlyRate = 0) {
  return officialDailyRental(dailyRate, hourlyRate) / 2 / RENTAL_DAY_HOURS;
}
