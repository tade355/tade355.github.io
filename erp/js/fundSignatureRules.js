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


export function remainingAuthorizedPayment(request, signature) {
  const approved = Number(signature?.authorized_amount ?? request.approvedAmount ?? (request.items || []).reduce((s,i)=>s+Number(i.amount||0),0));
  return Math.max(0, approved - Number(request.paidAmount || 0));
}
export function canConfirmApproverPayment(request, signature, actor) {
  return ['EMP-26','EMP-28'].includes(actor) && paymentAuthorization(request,signature).allowed
    && remainingAuthorizedPayment(request,signature) > 0;
}
export function validateCompletedPayment(request, signature, data, today) {
  if (!paymentAuthorization(request,signature).allowed) return paymentAuthorization(request,signature).reason;
  const amount=Number(data.amount);
  if(!Number.isFinite(amount)||amount<=0||amount>remainingAuthorizedPayment(request,signature)) return 'Enter a positive amount within the remaining authorized balance.';
  if(!/^\d{4}-\d{2}-\d{2}$/.test(data.paidAt||'') || Number.isNaN(Date.parse(data.paidAt+'T00:00:00Z')) || new Date(data.paidAt+'T00:00:00Z').toISOString().slice(0,10)!==data.paidAt || data.paidAt>today) return 'Enter the actual payment date, not a future date.';
  if(!String(data.paymentReference||'').trim()) return 'Enter the transfer or receipt reference.';
  if(data.paymentConfirmed!=='yes') return 'Confirm that payment has already been made.';
  return '';
}
