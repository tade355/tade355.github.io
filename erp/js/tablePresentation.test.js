import test from 'node:test';
import assert from 'node:assert/strict';
import { prioritizeTableColumns, primaryColumnIndexes, isMetricColumn, compactColumnPlan, defaultCompactColumns } from './tablePresentation.js';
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

test('wide default registers preserve review, amount and every action in the summary',()=>{
 const columns=['date','name','notes','address','amount','status','reference','attachment','extra','actions','tools'].map(key=>({key,label:key}));
 const keys=defaultCompactColumns(columns);
 for(const key of ['date','name','amount','status','actions','tools'])assert.ok(keys.includes(key),key);
 const plan=compactColumnPlan(columns,keys);assert.equal(plan.visible.length+plan.details.length,columns.length);assert.equal(new Set([...plan.visible,...plan.details]).size,columns.length);assert.equal(columns[2].key,'notes');
});
test('small comparison registers keep every figure visible',()=>{const columns=['name','opening','supply','used','closing','status','actions'].map(key=>({key,label:key}));assert.deepEqual(defaultCompactColumns(columns),columns.map(c=>c.key));});

test('unkeyed custom columns are never dropped by automatic compaction',()=>{assert.equal(defaultCompactColumns([{label:'Name'},{label:'Value'}]),null);assert.equal(defaultCompactColumns([{key:'same'},{key:'same'}]),null);});
