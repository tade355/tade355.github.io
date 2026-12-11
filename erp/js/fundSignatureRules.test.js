import test from 'node:test';
import assert from 'node:assert/strict';
import { paymentAuthorization, awaitingSignature, canEditRequestBeforeApproval, canRejectFundRequestAsCOO, canConfirmApproverPayment, remainingAuthorizedPayment, validateCompletedPayment } from './fundSignatureRules.js';
const r={status:'Approved'};
const s={b_status:'Recommended',a_status:'Pending',signed_hash:'v1',current_hash:'v1'};
test('B recommendation permits payment while A validation remains pending',()=>{
 assert.equal(paymentAuthorization(r,s).allowed,true);
 assert.equal(awaitingSignature(r,s,'EMP-28'),true);
 assert.equal(awaitingSignature(r,s,'EMP-26'),false);
});
test('A may approve first',()=>assert.equal(paymentAuthorization(r,{...s,b_status:'Pending',a_status:'Approved'}).allowed,true));
test('CEO holds and cancellation override B',()=>{
 for(const a_status of ['Held','Rejected'])assert.equal(paymentAuthorization(r,{...s,a_status}).allowed,false);
});
test('changed content and unavailable signatures fail closed',()=>{
 assert.equal(paymentAuthorization(r,{...s,current_hash:'v2'}).allowed,false);
 assert.equal(paymentAuthorization(r,null).allowed,false);
});
test('paid request still awaits A validation but cannot be paid again',()=>{
 assert.equal(paymentAuthorization({status:'Paid'},s).allowed,false);
 assert.equal(awaitingSignature({status:'Paid'},s,'EMP-28'),true);
});
test('historical approval is payable without inventing CEO validation',()=>{
 assert.equal(paymentAuthorization(r,{...s,b_status:'Legacy'}).allowed,true);
 assert.equal(awaitingSignature(r,{...s,b_status:'Legacy'},'EMP-28'),true);
});

test('only Olumide and Gideon may edit pending requests from Approvals',()=>{
  for(const actor of ['EMP-26','EMP-28'])assert.equal(canEditRequestBeforeApproval({status:'Pending'},null,actor),true);
  for(const actor of ['TEST-ACCOUNTS','EMP-27',null])assert.equal(canEditRequestBeforeApproval({status:'Pending'},null,actor),false);
});
test('unpaid signed requests require the existing signature correction authority',()=>{
  assert.equal(canEditRequestBeforeApproval(r,s,'EMP-26'),true);
  assert.equal(canEditRequestBeforeApproval(r,s,'EMP-28'),true);
  assert.equal(canEditRequestBeforeApproval(r,{...s,a_status:'Approved'},'EMP-26'),false);
  assert.equal(canEditRequestBeforeApproval(r,{...s,a_status:'Approved'},'EMP-28'),true);
  assert.equal(canEditRequestBeforeApproval(r,null,'EMP-28'),false);
});
test('editing cannot erase partial payments or completed payments',()=>{
  for(const actor of ['EMP-26','EMP-28']){
    assert.equal(canEditRequestBeforeApproval({...r,paidAmount:1},s,actor),false);
    assert.equal(canEditRequestBeforeApproval({status:'Paid'},s,actor),false);
  }
});

test('COO may reject only unpaid pending requests before CEO decision',()=>{
 const pending={status:'Pending',paidAmount:0}, signature={...s,a_status:'Pending'};
 assert.equal(canRejectFundRequestAsCOO(pending,signature,'EMP-26'),true);
 for(const actor of ['EMP-28','TEST-ACCOUNTS',null])assert.equal(canRejectFundRequestAsCOO(pending,signature,actor),false);
 assert.equal(canRejectFundRequestAsCOO({...pending,paidAmount:1},signature,'EMP-26'),false);
 assert.equal(canRejectFundRequestAsCOO({...pending,status:'Approved'},signature,'EMP-26'),false);
 assert.equal(canRejectFundRequestAsCOO(pending,{...signature,a_status:'Approved'},'EMP-26'),false);
});
test('COO rejection blocks payment but remains in the CEO review queue',()=>{
 const rejected={...s,b_status:'Rejected',signed_hash:null};
 assert.equal(paymentAuthorization({status:'Rejected'},rejected).allowed,false);
 assert.match(paymentAuthorization({status:'Rejected'},rejected).reason,/COO rejected/);
 assert.equal(awaitingSignature({status:'Rejected'},rejected,'EMP-28'),true);
 assert.equal(awaitingSignature({status:'Rejected'},rejected,'EMP-26'),false);
 assert.equal(awaitingSignature({status:'Rejected'},{...rejected,a_status:'Rejected'},'EMP-28'),false);
});
test('CEO approval can authorize payment while retaining the earlier B rejection',()=>{
 assert.equal(paymentAuthorization(r,{...s,b_status:'Rejected',a_status:'Approved'}).allowed,true);
});


test('only the named approvers can confirm an authorized outstanding payment',()=>{
 const request={status:'Approved',approvedAmount:100000,paidAmount:20000};
 assert.equal(remainingAuthorizedPayment(request,s),80000);
 for(const actor of ['EMP-26','EMP-28'])assert.equal(canConfirmApproverPayment(request,s,actor),true);
 assert.equal(canConfirmApproverPayment(request,s,'EMP-6'),false);
 for(const status of ['Pending','Rejected','Paid'])assert.equal(canConfirmApproverPayment({...request,status},s,'EMP-26'),false);
 assert.equal(canConfirmApproverPayment({...request,paidAmount:100000},s,'EMP-28'),false);
 assert.equal(canConfirmApproverPayment(request,{...s,a_status:'Held'},'EMP-26'),false);
 assert.equal(canConfirmApproverPayment(request,{...s,current_hash:'changed'},'EMP-28'),false);
});
test('completed payments require actual amount, date, reference and explicit confirmation',()=>{
 const request={status:'Approved',approvedAmount:100000,paidAmount:20000};
 const data={amount:80000,paidAt:'2026-12-11',paymentReference:'test receipt',paymentConfirmed:'yes'};
 assert.equal(validateCompletedPayment(request,s,data,'2026-12-11'),'');
 for(const patch of [{amount:80001},{amount:0},{amount:-5},{amount:NaN},{paidAt:'2026-12-12'},{paidAt:'2026-02-30'},{paymentReference:' '},{paymentConfirmed:''}])assert.ok(validateCompletedPayment(request,s,{...data,...patch},'2026-12-11'));
 assert.ok(validateCompletedPayment({...request,status:'Paid'},s,data,'2026-12-11'));
 assert.ok(validateCompletedPayment(request,{...s,a_status:'Rejected'},data,'2026-12-11'));
});
