import test from 'node:test';
import assert from 'node:assert/strict';
import { paymentAuthorization, awaitingSignature, canEditRequestBeforeApproval } from './fundSignatureRules.js';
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
