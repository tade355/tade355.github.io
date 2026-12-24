import test from 'node:test';
import assert from 'node:assert/strict';
import {OPERATION_TYPES,unitForOperationType,isHaOperationType,colorForOperationType,dieselUsedFor,creditedOperationQuantity} from './constants.js';

test('Corrections is selectable once, records hours and cannot duplicate historical hectares',()=>{
 assert.deepEqual(OPERATION_TYPES.filter(t=>t.value==='Corrections'),[{value:'Corrections',unit:'hrs'}]);
 assert.equal(unitForOperationType('Corrections'),'hrs');
 assert.equal(isHaOperationType('Corrections'),false);
 assert.equal(creditedOperationQuantity({operationType:'Corrections',quantity:5}),0);
 assert.equal(creditedOperationQuantity({operationType:'Phase 1',quantity:5}),5);
 assert.equal(colorForOperationType('Corrections'),'#eb6834');
});
test('Corrections uses configured working consumption rather than trekking consumption',()=>{
 const asset={dieselRateFirst8h:18.75,dieselRateAfter8h:15,dieselRateTrekking:15};
 assert.equal(dieselUsedFor(asset,'Corrections',8),150);
 assert.equal(dieselUsedFor(asset,'Corrections',9),165);
 assert.equal(dieselUsedFor(asset,'Trekking',8),120);
});

test('Road Grading is selectable, measured in KM and is not a hectare type',()=>{
 assert.deepEqual(OPERATION_TYPES.filter(t=>t.value==='Road Grading'),[{value:'Road Grading',unit:'KM'}]);
 assert.equal(unitForOperationType('Road Grading'),'KM');
 assert.equal(isHaOperationType('Road Grading'),false);
 assert.equal(creditedOperationQuantity({operationType:'Road Grading',quantity:3}),3);
 assert.equal(colorForOperationType('Road Grading'),'#7a7a7a');
});
