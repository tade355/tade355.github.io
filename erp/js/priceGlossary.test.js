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
const quote=(id,date,item='Oil filter',unit='pcs',price=90,status='Quoted')=>({id,quoteDate:date,item,specification:'D8H',quantity:2,unit,unitPrice:price,lineAmount:2*price,category:'Oils & Filters',quoteStatus:status,source:'Maintenance chat'});
test('chat quotes join the glossary as unverified rows and group with request prices by item and unit',()=>{
 const rows=buildPriceGlossary([entry('REQ','2026-11-12','piece',120,'Paid')],[quote('PQ-1','2026-07-02'),quote('PQ-2','2026-08-01','Oil filter','piece',100)]);
 assert.equal(rows.length,3);
 const groups=groupPriceGlossary(rows);assert.equal(groups.length,1);
 const g=groups[0];assert.equal(g.rows.length,3);assert.equal(g.lowest,90);assert.equal(g.highest,120);assert.deepEqual(g.sources.sort(),['quote','request']);
 assert.equal(g.latest.id,'REQ');
});
test('source filter separates quotes from approved request prices',()=>{
 const rows=buildPriceGlossary([entry('REQ','2026-11-12')],[quote('PQ-1','2026-07-02')]);
 assert.deepEqual(searchPriceGlossary(rows,{source:'quote'}).map(r=>r.id),['PQ-1']);
 assert.deepEqual(searchPriceGlossary(rows,{source:'request'}).map(r=>r.id),['REQ']);
 assert.equal(searchPriceGlossary(rows,{query:'unverified'}).length,1);
});
test('quotes without a valid date or a positive price are ignored',()=>{
 assert.equal(buildPriceGlossary([],[quote('A','bad-date'),quote('B','2026-07-02','Oil filter','piece',0)]).length,0);
});
