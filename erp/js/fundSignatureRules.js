// Pure A/B workflow rules shared by the approval inbox and Accounts.
export function paymentAuthorization(request, signature) {
  if (!signature) return { allowed: false, reason: 'Signature status unavailable' };
  if (['Held','Rejected'].includes(signature.a_status)) return { allowed: false, reason: 'CEO has blocked further payment' };
  if (signature.b_status === 'Rejected' && signature.a_status !== 'Approved') return { allowed:false, reason:'COO rejected; awaiting CEO review' };
  if (!['Recommended','Legacy'].includes(signature.b_status) && signature.a_status !== 'Approved') return { allowed: false, reason: 'Awaiting B recommendation or A approval' };
  if (signature.signed_hash !== signature.current_hash) return { allowed:false, reason:'Request changed; review and sign again' };
  if (!['Approved','Partially Approved'].includes(request.status)) return { allowed: false, reason: request.status === 'Paid' ? 'Fully paid' : 'Not authorized for payment' };
  return { allowed: true, reason: signature.a_status === 'Approved' ? 'A approved for payment' : signature.b_status === 'Legacy' ? 'Existing authorization retained; A validation pending' : 'B recommended; Accounts may pay; A validation pending' };
}
export function awaitingSignature(request, signature, actor) {
  if (!signature) return false;
  if (actor === 'EMP-28') return signature.a_status === 'Pending' && (request.status !== 'Rejected' || signature.b_status === 'Rejected');
  return actor === 'EMP-26' && request.status !== 'Paid' && request.status !== 'Rejected'
    && signature.a_status === 'Pending' && signature.b_status !== 'Recommended' && signature.b_status !== 'Legacy';
}

export function canEditRequestBeforeApproval(request, signature, actor) {
  if (!['EMP-26','EMP-28'].includes(actor) || !request || request.status === 'Paid' || Number(request.paidAmount || 0) > 0) return false;
  if (request.status === 'Pending') return true;
  // Editing an already signed, unpaid request must first clear authorization.
  return !!signature && (actor === 'EMP-28' || signature.a_status === 'Pending');
}

export function canRejectFundRequestAsCOO(request, signature, actor) {
  return actor === 'EMP-26' && request?.status === 'Pending' && !Number(request.paidAmount || 0)
    && signature?.a_status === 'Pending';
}
