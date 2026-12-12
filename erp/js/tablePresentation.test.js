import test from 'node:test';
import assert from 'node:assert/strict';
import { prioritizeTableColumns, primaryColumnIndexes, isMetricColumn, compactColumnPlan } from './tablePresentation.js';
test('priority columns keep all fields and leave caller definitions intact',()=>{
 const cols=['date','notes','equipment','hoursWorked','actions'].map(key=>({key}));
 assert.deepEqual(prioritizeTableColumns(cols,['date','equipment','hoursWorked','missing']).map(c=>c.key),['date','equipment','hoursWorked','notes','actions']);
 assert.equal(cols[1].key,'notes');
});
test('phone summaries include identity, amount, status and actions, with bounded fields',()=>{
 const cols=['date','name','notes','description','category','project','amount','status','actions','files'].map(key=>({key}));
 const selected=primaryColumnIndexes(cols);
 assert.ok(selected.size<=6);
 for(const key of ['date','name','amount','status','actions'])assert.ok(selected.has(cols.findIndex(c=>c.key===key)));
 assert.equal(selected.has(2),false);
 assert.deepEqual([...primaryColumnIndexes(cols,['name','amount','actions'])],[1,6,8]);
});
test('dated payment fields are not mistaken for numeric figures',()=>{
 assert.equal(isMetricColumn({key:'paidAt'}),false);
 assert.equal(isMetricColumn({key:'paidAmount'}),true);
 assert.equal(isMetricColumn({key:'hoursWorked'}),true);
});

test('compact columns preserve every source field without duplicating controls',()=>{const action={key:'actions',render:()=>{}};const columns=[{key:'date'},{key:'notes'},action,{key:'zero'}];const plan=compactColumnPlan(columns,['date','actions','unknown']);assert.deepEqual(plan.visible,[columns[0],action]);assert.deepEqual(plan.details,[columns[1],columns[3]]);assert.equal(columns.length,4);assert.equal(new Set([...plan.visible,...plan.details]).size,4);});
