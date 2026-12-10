// Saved receipts cover the legacy period through 4 September 2026.
// From 5 September, include diesel credit collections except explicitly linked
// receipts and sold-on fuel. The historical boundary never moves with new data.
// Unassigned deliveries remain unassigned until reconciled; never guess a site.
export const isSoldOn = (c) => /sold to/i.test(c.notes || '');

// "Midejab" (old receipts) and "Midejab Ltd" (Fuel Credit) are the same station:
// a name that is the start of a longer known station name is treated as it.
export function canonicalStation(name, known) {
  if (!name) return name;
  const n = name.trim().toLowerCase();
  const hit = known.find((k) => k.toLowerCase() === n) || known.find((k) => k.toLowerCase().startsWith(`${n} `));
  return hit || name;
}

export function mergeDieselReceipts({ receipts: saved, collections, operations }) {
  const known = [...new Set(collections.map((c) => c.station).filter(Boolean))];
  const receipts = saved.map((r) => (r.station ? { ...r, station: canonicalStation(r.station, known) } : r));
  // Historical receipts and credit collections overlap before this fixed
  // migration boundary. Never move it when an ordinary new receipt arrives.
  const after = collections.filter((c) => c.fuelType === 'Diesel' && c.date >= '2026-09-05' && !isSoldOn(c)
    && !receipts.some((r) => r.fuelCreditCollectionId === c.id));
  if (!after.length) return saved.length === receipts.length && receipts.every((r, i) => r === saved[i]) ? saved : receipts;
  // The site that has been reporting since the cutoff gets the supply.
  const synthetic = after.map((c) => ({
    id: c.id, date: c.date, litres: c.deliveredLitres ?? c.litres, unitCost: c.unitPrice, supplier: c.station, station: c.station, project: c.project || '',
    reference: 'Fuel Credit', notes: c.notes || '', fromFuelCredit: true,
  }));
  return [...receipts, ...synthetic];
}

// A delivery without a price must not erase the last evidenced purchase price.
export function dieselPurchasePriceAsOf(date, receipts = [], cashPurchases = [], fallback = 0) {
 const prices = [...receipts.map(r => ({date:r.date,price:Number(r.unitCost)})),
 ...cashPurchases.map(p => ({date:p.date,price:Number(p.unitPriceAgreed)}))]
 .filter(p => p.date && p.date <= date && Number.isFinite(p.price) && p.price > 0)
 .sort((a,b) => b.date.localeCompare(a.date));
 return prices[0]?.price || Number(fallback) || 0;
}

// Station collections are the authority for the daily operating diesel rate.
// Use the latest priced collection day for this project, never a future price.
// Multiple collections on that day are weighted by litres, not array order.
export function dieselStationPriceAsOf(date, collections = [], project = '') {
  const priced = collections.filter(c => c.fuelType === 'Diesel' && c.date && c.date <= date
    && !isSoldOn(c) && Number.isFinite(Number(c.unitPrice)) && Number(c.unitPrice) > 0
    && Number.isFinite(Number(c.litres)) && Number(c.litres) > 0);
  const projectRows = project && project !== 'all' ? priced.filter(c => c.project === project) : [];
  const rows = projectRows.length ? projectRows : priced;
  const latestDate = rows.reduce((latest, c) => c.date > latest ? c.date : latest, '');
  const latest = rows.filter(c => c.date === latestDate);
  const litres = latest.reduce((sum, c) => sum + Number(c.litres), 0);
  return litres ? latest.reduce((sum, c) => sum + Number(c.litres) * Number(c.unitPrice), 0) / litres : null;
}
