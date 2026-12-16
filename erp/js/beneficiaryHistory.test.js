import test from 'node:test';
import assert from 'node:assert/strict';
import { beneficiaryHistory, suggestBeneficiaries } from './beneficiaryHistory.js';

const item=(name,number='0000000001',bank='Test Bank')=>({accountName:name,accountNumber:number,bankName:bank});
test('beneficiary history retains leading zeros and deduplicates accounts using latest complete details',()=>{
  const history=[{date:'2026-01-01',items:[item('Older Name')]},{date:'2026-02-01',items:[item('Newer Name','000 000 0001','TEST BANK'),item('Newer Name','0000000002')]}];
  const before=JSON.stringify(history),accounts=beneficiaryHistory(history);
  assert.equal(accounts.length,2);assert.equal(accounts[0].accountNumber,'0000000001');
  assert.equal(suggestBeneficiaries(accounts,'older')[0].accountName,'Newer Name');
  assert.equal(suggestBeneficiaries(accounts,'newer').length,2);assert.equal(JSON.stringify(history),before);
});
test('incomplete, invalid and rejected details are not offered; supplied scope is respected',()=>{
  const a=beneficiaryHistory([{items:[item('Allowed')]},{items:[item('Short','123')]},{items:[item('Missing bank','0000000002','')]},{status:'Rejected',items:[item('Rejected','0000000003')]},{}]);
  assert.equal(a.length,1);assert.equal(suggestBeneficiaries(a,'unseen').length,0);assert.equal(suggestBeneficiaries(a,'rejected').length,0);
});
test('suggestions match name parts, accents and numbers; ambiguous names stay separate and results bounded',()=>{
  const a=beneficiaryHistory([{items:[item('Álpha Person'),item('Alpha Person','0000000002'),item('Other Person','0000000003')]}]);
  assert.equal(suggestBeneficiaries(a,'a').length,0);assert.equal(suggestBeneficiaries(a,'person alpha').length,2);
  assert.equal(suggestBeneficiaries(a,'0000000002')[0].accountName,'Alpha Person');assert.equal(suggestBeneficiaries(a,'person',1).length,1);
});
