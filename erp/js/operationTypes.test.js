import test from 'node:test';
import assert from 'node:assert/strict';
import {OPERATION_TYPES,unitForOperationType,isHaOperationType,colorForOperationType,dieselUsedFor} from './constants.js';

test('Corrections is selectable once with its existing historical value and hectares unit',()=>{
 assert.deepEqual(OPERATION_TYPES.filter(t=>t.value==='Corrections'),[{value:'Corrections',unit:'Ha'}]);
 assert.equal(unitForOperationType('Corrections'),'Ha');
 assert.equal(isHaOperationType('Corrections'),true);
 assert.equal(colorForOperationType('Corrections'),'#eb6834');
});
test('Corrections uses configured working consumption rather than trekking consumption',()=>{
 const asset={dieselRateFirst8h:18.75,dieselRateAfter8h:15,dieselRateTrekking:15};
 assert.equal(dieselUsedFor(asset,'Corrections',8),150);
 assert.equal(dieselUsedFor(asset,'Corrections',9),165);
 assert.equal(dieselUsedFor(asset,'Trekking',8),120);
});
