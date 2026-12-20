// Stable names keep the same tank ledger when the fleet roster is renamed.
export function dieselEquipmentName(name) {
  return ({ 'Ogbomo Dozer (Pastor)': 'Pastor (Osaro)', 'Ogbomo (Saheed)': 'Saheed (Osaro)', 'BIG-001': 'EMG-005' })[name] || name;
}
const reading = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
const clock = value => String(value || '').slice(0, 5);
export function compareDieselReports(a, b) {
  return String(a.date || '').localeCompare(String(b.date || ''))
    || (clock(a.timeResumed) || clock(a.timeClosed) || '23:59').localeCompare(clock(b.timeResumed) || clock(b.timeClosed) || '23:59')
    || (clock(a.timeClosed) || '23:59').localeCompare(clock(b.timeClosed) || '23:59')
    || (a.reportGroupId && a.reportGroupId === b.reportGroupId ? Number(a.activitySequence||0)-Number(b.activitySequence||0) : 0)
    || String(a.createdAt || a.id || '').localeCompare(String(b.createdAt || b.id || ''));
}

// A tank reading already includes transfers recorded before that report.
export function transferAfterDieselReading(transfer, report) {
  if (!report) return true;
  if (transfer.date !== report.date) return transfer.date > report.date;
  const readingSavedAt = report.updatedAt || report.createdAt;
  if (!transfer.createdAt || !readingSavedAt) return false;
  return new Date(transfer.createdAt).getTime() > new Date(readingSavedAt).getTime();
}
