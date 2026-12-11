import { addDays } from './dateUtils.js';

// This attention panel follows today's date in Nigeria, not a historical filter.
export function recentReportRemarks(rows, now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone:'Africa/Lagos', year:'numeric', month:'2-digit', day:'2-digit' }).formatToParts(now);
  const part = name => parts.find(p => p.type === name).value;
  const today = `${part('year')}-${part('month')}-${part('day')}`;
  const yesterday = addDays(today,-1);
  return rows.filter(row => (row.date === today || row.date === yesterday) && String(row.notes || '').trim())
    .sort((a,b) => b.date.localeCompare(a.date) || String(b.id || '').localeCompare(String(a.id || ''),undefined,{numeric:true}));
}
