// Account statement behind an accepted vendor opening: stored lines (previous debt, lowbed, receipts)
// followed by rental lines calculated from work records, with a running balance owed.
const money = value => Math.round((Number(value) + Number.EPSILON) * 100) / 100;
const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const dayMonth = iso => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;
const trimDays = value => String(Math.round(value * 1000) / 1000);
function rentalDateLabel(row) {
  const dates = row.transactions.filter(t => t.type === 'Rental accrued').map(t => t.date).sort();
  if (!dates.length) return '';
  const first = dates[0], last = dates[dates.length - 1];
  if (first === last) return dayMonth(first);
  return first.slice(5, 7) === last.slice(5, 7) ? `${Number(first.slice(8, 10))}-${dayMonth(last)}` : `${dayMonth(first)} - ${dayMonth(last)}`;
}
export function buildVendorAccountStatement({ checkpoint, lines = [], rows = [] }) {
  const fixed = lines.filter(l => l.checkpointId === checkpoint.id).sort((a, b) => (a.sortOrder - b.sortOrder) || String(a.id).localeCompare(String(b.id), undefined, { numeric: true }));
  const rental = rows.filter(r => money(r.accrued) > 0).map(r => {
    return {
      dateLabel: rentalDateLabel(r), entry: r.minimumTopUp > 0 ? `Rental: ${r.equipment} (${r.minimumDays}-day minimum applies)` : `Rental: ${r.equipment} (${trimDays(r.days)} days worked)`,
      reference: 'Rental statement', charged: money(r.accrued), paid: 0, first: r.transactions.find(t => t.type === 'Rental accrued')?.date || '9999', name: r.equipment,
    };
  }).sort((a, b) => a.first.localeCompare(b.first) || a.name.localeCompare(b.name));
  let balance = 0, charged = 0, paid = 0;
  const entries = [...fixed.map(l => ({ dateLabel: l.dateLabel, entry: l.entry, reference: l.reference || '', charged: money(l.charged), paid: money(l.paid) })), ...rental]
    .map(e => { balance = money(balance + e.charged - e.paid); charged = money(charged + e.charged); paid = money(paid + e.paid); return { dateLabel: e.dateLabel, entry: e.entry, reference: e.reference, charged: e.charged, paid: e.paid, balance }; });
  const accepted = money(checkpoint.openingAmount);
  return { asOf: checkpoint.asOf, vendor: checkpoint.vendor, entries, charged, paid, closing: balance, accepted, difference: money(balance - accepted), matches: Math.abs(balance - accepted) < 0.005 && entries.length > 0 };
}
