import test from 'node:test';import assert from 'node:assert/strict';
import {allowanceClaimBlock,allowanceClaimStatus,allowanceLedgerRows,operatorClaimPayments,isClaimLinkedExpense} from './allowanceClaims.js';
test('only explicit self claim payment links enter the allowance balance',()=>{
 const ctx={fundRequests:[{id:'R1',operatorAllowanceClaimId:'C1',concernedStaff:['ME']},{id:'R2',operatorAllowanceClaimId:'C2',concernedStaff:['OTHER']}],fundRequestPayments:[{id:'P1',requestId:'R1',date:'2026-12-01',amount:100},{id:'P2',requestId:'R2',amount:200}]};
 assert.deepEqual(operatorClaimPayments(ctx,'ME').map(r=>r.id),['P1']);assert.equal(isClaimLinkedExpense(ctx,{fundRequestId:'R1'}),true);assert.equal(isClaimLinkedExpense(ctx,{fundRequestId:'OTHER'}),false);
});
test('claims cannot include B/F again or bypass a review',()=>{
  const state={cycleStart:'2026-12-01',through:'2026-12-04',claimable:20000};
  assert.equal(allowanceClaimBlock(state),'');
  for(const flag of ['recordsReview','rateMissing','cutoffInsidePayroll','legacyRequestReview','balanceReview'])assert.ok(allowanceClaimBlock({...state,[flag]:true}));
  assert.ok(allowanceClaimBlock({...state,cycleStart:'2026-12-05'}));
  assert.ok(allowanceClaimBlock({...state,claimable:0}));
});
test('claim status does not describe a partial approval as fully paid',()=>{
  assert.equal(allowanceClaimStatus({amount:100,paid:80,status:'Paid'}),'Part paid · remainder awaiting review');
  assert.equal(allowanceClaimStatus({amount:100,paid:100,status:'Paid'}),'Paid');
  assert.equal(allowanceClaimStatus({released:true}),'Released for correction');
});
test('statement opening and payments are counted once, without mutating source',()=>{
  const rows=[{date:'2026-12-03',ref:'PAY',paid:30},{date:'2026-12-01',ref:'OPEN',opening:100},{date:'2026-12-02',ref:'WORK',earned:50}];
  assert.deepEqual(allowanceLedgerRows(rows).map(r=>r.balance),[100,150,120]);assert.equal(rows[0].balance,undefined);
});
