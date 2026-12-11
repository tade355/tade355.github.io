import { paymentAuthorization, remainingAuthorizedPayment } from './fundSignatureRules.js';
import { requestSubmissionDate } from './dateUtils.js';

export const REMINDER_COOLDOWN_MS = 60 * 60 * 1000;
const validTime = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
// Submission time never changes when the request is edited, approved or paid.
export function requestSubmittedAt(row) {
  return validTime(row.createdAt) ? row.createdAt : null;
}
export function compareRequestSubmissions(a, b) {
  const stamp = r => Date.parse(requestSubmittedAt(r) || requestSubmissionDate(r) || '') || 0;
  return stamp(b) - stamp(a) || String(b.id || '').localeCompare(String(a.id || ''), undefined, { numeric: true });
}
export function formatRequestSubmission(row) {
  const value = requestSubmittedAt(row);
  if (value) return new Date(value).toLocaleString('en-GB', { timeZone:'Africa/Lagos', day:'2-digit', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit', hour12:true }) + ' WAT';
  return (requestSubmissionDate(row) || 'Date unavailable') + ' · time unavailable';
}
export function reminderKinds(request, signature) {
  if (!request || ['Paid','Rejected'].includes(request.status) || ['Held','Rejected'].includes(signature?.a_status) || signature?.b_status === 'Rejected' && signature?.a_status !== 'Approved') return [];
  const kinds = [];
  if (request.status === 'Pending' || ['Approved','Partially Approved'].includes(request.status) && signature?.a_status === 'Pending') kinds.push('approval');
  if (paymentAuthorization(request, signature).allowed && remainingAuthorizedPayment(request, signature) > 0) kinds.push('payment');
  return kinds;
}
export function canSendRequestReminder(request, actor) {
  return !!actor && (request.submittedBy === actor || ['EMP-26','EMP-28'].includes(actor));
}
export function reminderState(state, kind) {
  return state?.[kind] || null;
}
export function reminderWait(state, kind, now = Date.now()) {
  const sent = Date.parse(reminderState(state, kind)?.sent_at || '');
  return Number.isFinite(sent) ? Math.max(0, Math.ceil((sent + REMINDER_COOLDOWN_MS - now) / 60000)) : 0;
}
export function activeRequestReminder(request, signature, state) {
  return reminderKinds(request,signature).map(kind => state?.[kind]).filter(Boolean)
    .sort((a,b) => Date.parse(b.sent_at) - Date.parse(a.sent_at))[0] || null;
}
export function compareReminderQueue(a, b, signatures, reminders) {
  const latest = r => activeRequestReminder(r, signatures?.get(r.id), reminders?.get(r.id));
  const ra = latest(a), rb = latest(b);
  return Number(!!rb) - Number(!!ra) || (ra && rb ? Date.parse(rb.sent_at) - Date.parse(ra.sent_at) : 0) || compareRequestSubmissions(a,b);
}
