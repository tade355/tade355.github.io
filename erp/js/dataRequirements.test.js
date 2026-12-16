import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';
import {generate} from '../../tools/page_data_requirements.cjs';
import {dataForRoute,dataForModule,ALL_DATA_COLLECTIONS} from './dataRequirements.js';
test('source-derived data contracts stay current when routes, helpers or tables change',async()=>{
 assert.equal(await readFile(new URL('./dataRequirements.js',import.meta.url),'utf8'),generate());
});
test('operational pages omit unrelated attachments but include full financial and diesel dependencies',()=>{
 for(const page of ['home','operations','fundRequests','resourceManagement']){
  assert.ok(!dataForRoute(page).includes('trainingPrograms'));assert.ok(!dataForRoute(page).includes('noticeBoardPosts'));
 }
 assert.ok(dataForRoute('operations').includes('operations'));assert.ok(dataForRoute('operations').includes('dozerRateHistory'));
 assert.ok(dataForRoute('fundRequests').includes('fundRequestPayments'));assert.ok(dataForRoute('fundRequests').includes('recordSupersessions'));
 assert.ok(dataForModule('views/dozerRentPayments.js').includes('dozerVendorCredits'));
 assert.deepEqual(dataForRoute('backup'),ALL_DATA_COLLECTIONS);assert.deepEqual(dataForRoute('unknown'),ALL_DATA_COLLECTIONS);
});

test('optional bank history remains behind its explicit loader instead of slowing allowance page opens',()=>{
 assert.ok(!dataForModule('views/operatorAllowanceClaims.js').includes('fundRequests'));
 assert.ok(dataForModule('beneficiaryAccountHistory.js').includes('fundRequests'));
 assert.ok(dataForModule('beneficiaryAccountHistory.js').includes('recordSupersessions'));
});
