import { dieselPurchasePriceAsOf, dieselStationPriceAsOf } from './dieselSupply.js';
import { store } from './store.js';
import { allDieselReceipts } from './dieselSupplyStore.js';
import { datedDozerRates } from './dozerRateBasis.js';

// The most recent dozer_rate_history entry for an equipment name at or
// before `date`. Falls back to the equipment's own current inventory
// rates if no history entry exists yet (e.g. it was never explicitly
// changed since rate history tracking shipped, or it's an equipment name
// with no rate ever set).
export function dozerRatesAsOf(equipment, date) {
  return datedDozerRates(store.get('dozerRateHistory'), store.get('inventory'), equipment, date);
}

export function hourlyRateAsOf(equipment, date) {
  return dozerRatesAsOf(equipment, date).hourlyRate || 0;
}

// Prefer dated project station collections; old receipts/prepayments and the
// inventory price are fallbacks only when no priced station collection exists.
export function dieselRateAsOf(date, project = '') {
  const stationRate = dieselStationPriceAsOf(date, store.get('fuelCreditCollections'), project);
  if (stationRate !== null) return stationRate;
  const fallback = store.get('inventory').find((i) => i.name === 'Diesel (AGO)')?.unitCost;
  return dieselPurchasePriceAsOf(date, allDieselReceipts(), store.get('dieselStationPrepayments'), fallback);
}

// PMS price as of a date — derived from the most recent PMS collection
// logged in Fuel Credit Tracking on or before that date (there's no PMS
// equivalent of Diesel Receipts or an inventory PMS item to fall back to,
// so this reads 0 if nothing's been logged yet for that date).
export function pmsRateAsOf(date) {
  const collections = store.get('fuelCreditCollections')
    .filter((c) => c.fuelType === 'PMS' && c.date <= date)
    .sort((a, b) => (a.date < b.date ? 1 : -1));
  return collections.length ? collections[0].unitPrice || 0 : 0;
}

// The most recent project_rate_history entry for a project (and, usually,
// a specific operation type) at or before `date`. Most contracts price
// each operation type separately (Felling, Stacking, Bonding, ...), so an
// exact operationType match is tried first; if none exists, falls back to
// a general (no-operationType) rate entry for the project, then to the
// project's own current rate — so a project that's never had its contract
// broken down by operation type keeps behaving exactly as before.
export function projectRateAsOf(project, operationType, date) {
  const opType = operationType || null;
  const specific = store.get('projectRateHistory')
    .filter((h) => h.project === project && (h.operationType || null) === opType && h.effectiveDate <= date)
    .sort((a, b) => (a.effectiveDate < b.effectiveDate ? 1 : -1));
  if (specific.length) return specific[0];

  if (opType) {
    const general = store.get('projectRateHistory')
      .filter((h) => h.project === project && !h.operationType && h.effectiveDate <= date)
      .sort((a, b) => (a.effectiveDate < b.effectiveDate ? 1 : -1));
    if (general.length) return general[0];
  }

  const p = store.get('projects').find((x) => x.name === project);
  return { rate: p?.rate || 0, rateUnit: p?.rateUnit || '' };
}
