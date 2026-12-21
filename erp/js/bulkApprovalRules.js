// Rules for deciding several fund requests at once. Pure: no DOM, store or network.
import { awaitingSignature, canRejectFundRequestAsCOO } from './fundSignatureRules.js';
import { findDuplicateRequests, requestTotal } from './requestDuplicates.js';

export const OLD_REQUEST_DAYS = 14;
export const LARGE_REQUEST_AMOUNT = 500000;

const DAY = 86400000;
const toMs = (iso) => {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : null;
};

// Whole days since the request date, never negative; null when the date is unknown.
export function requestAgeDays(request, today) {
  const a = toMs(request?.date); const b = toMs(today);
  return a === null || b === null ? null : Math.max(0, Math.round((b - a) / DAY));
}

// The signature action this person may take on this request in bulk, or null.
// intent: 'approve' (B recommends, A approves) or 'reject'.
export function bulkActionFor(actor, request, signature, intent) {
  if (!request || !signature || request.status !== 'Pending') return null;
  if (intent === 'approve') {
    if (!awaitingSignature(request, signature, actor)) return null;
    return actor === 'EMP-28' ? 'approve' : actor === 'EMP-26' ? 'recommend' : null;
  }
  if (intent === 'reject') {
    if (actor === 'EMP-26') return canRejectFundRequestAsCOO(request, signature, actor) ? 'reject_b' : null;
    if (actor === 'EMP-28') return signature.a_status === 'Pending' && !Number(request.paidAmount || 0) ? 'reject' : null;
  }
  return null;
}

const incompleteBeneficiary = (request) => {
  const items = request.items || [];
  return !items.length || items.some((i) => !String(i.accountName || '').trim() || !String(i.accountNumber || '').trim() || !String(i.bankName || '').trim());
};

// Reasons a person should look at a request before it goes into a bulk batch.
// `blocking` flags keep it out of "select clean requests"; `old` is information only.
export function reviewFlags(request, allRequests, today) {
  const flags = [];
  if (findDuplicateRequests(request, (allRequests || []).filter((r) => r.id !== request.id)).length) flags.push('duplicate');
  if (incompleteBeneficiary(request)) flags.push('beneficiary');
  if (requestTotal(request) >= LARGE_REQUEST_AMOUNT) flags.push('large');
  const age = requestAgeDays(request, today);
  if (age !== null && age >= OLD_REQUEST_DAYS) flags.push('old');
  return flags;
}
export const isCleanForBulk = (flags) => !flags.some((f) => f !== 'old');

export function batchSummary(requests) {
  return { count: requests.length, total: requests.reduce((s, r) => s + requestTotal(r), 0) };
}
