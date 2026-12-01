import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPriceGlossary, searchPriceGlossary, groupPriceGlossary } from './priceGlossary.js';
const entry=(id,date,unit='piece',rate=100,status='Approved')=>({id,date,status,project:'Example site',costHead:'Maintenance',items:[{description:'[EMG-999] Oil filter',quantity:2,unit,rate,amount:2*rate,accountName:'Example vendor'}]});
test('glossary groups an item by unit and shows dated history newest first',()=>{
 const rows=buildPriceGlossary([entry('OLD','2026-11-01'),entry('NEW','2026-11-12','piece',120,'Paid'),entry('PACK','2026-11-10','pack')]);
 const groups=groupPriceGlossary(rows);assert.equal(groups.length,2);
 const piece=groups.find(g=>g.unit==='piece');assert.equal(piece.latest.id,'NEW');assert.equal(piece.rows.length,2);
 assert.equal(piece.description,'Oil filter');assert.equal(piece.latest.originalDescription,'[EMG-999] Oil filter');
});
test('search matches multiple words, payee, source and project',()=>{
 const rows=buildPriceGlossary([entry('FR-TEST','2026-11-01')]);
 assert.equal(searchPriceGlossary(rows,{query:'oil vendor'}).length,1);
 assert.equal(searchPriceGlossary(rows,{query:'FR-TEST'}).length,1);
 assert.equal(searchPriceGlossary(rows,{query:'example site'}).length,1);
 assert.equal(searchPriceGlossary(rows,{query:'nonexistent'}).length,0);
});
test('date boundaries are inclusive and selected history stays scoped',()=>{
 const rows=buildPriceGlossary([entry('ONE','2026-11-01'),entry('TWO','2026-11-02'),entry('PACK','2026-11-02','pack')]);
 const key=rows.find(r=>r.id==='ONE').key;
 assert.deepEqual(searchPriceGlossary(rows,{from:'2026-11-02',to:'2026-11-02',selected:key}).map(r=>r.id),['TWO']);
});
test('pending/rejected and unallocated partial approvals do not become approved prices',()=>{
 assert.equal(buildPriceGlossary([entry('P','2026-11-01','piece',100,'Pending'),entry('R','2026-11-01','piece',100,'Rejected'),entry('PART','2026-11-01','piece',100,'Partially Approved')]).length,0);
});
test('unknown units and inconsistent prices remain visible without fabricated rates',()=>{
 const r=entry('BAD','2026-11-01','');r.items[0].amount=999;
 const result=buildPriceGlossary([r]);assert.equal(result.length,1);assert.equal(result[0].price,null);assert.equal(result[0].unit,'');
});
