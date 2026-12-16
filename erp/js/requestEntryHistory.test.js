import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRequestEntryHistory, requestTextSuggestions, suggestRequestCategories, categoryGuideForItem } from './requestEntryHistory.js';
import { entryKey, entryItemName, requestItemSupplier } from './requestEntryMetadata.js';
import { buildLogisticsRegister } from './logisticsRegister.js';
import { buildPriceHistory } from './requestPriceHistory.js';

const row=(id,category,description,extra={})=>({id,status:'Approved',date:'2026-12-01',costHead:category,description:'Routine servicing',items:[{description,unit:'L',amount:1000,quantity:1,rate:1000,...extra}]});
test('request text suggestions contain no financial defaults and preserve scope, specs and units',()=>{
 const input=[row('A','Maintenance','[EMG-004] Engine oil'),{...row('B','Other','Private unseen item'),status:'Rejected'}],before=JSON.stringify(input);
 const history=buildRequestEntryHistory(input);
 assert.equal(requestTextSuggestions(history.items,'engine')[0].value,'Engine oil');
 assert.ok(history.units.some(r=>r.value==='litre'));assert.equal(history.items.some(r=>r.value==='Private unseen item'),false);
 assert.equal('rate' in history.items[0],false);assert.equal('amount' in history.items[0],false);assert.equal(JSON.stringify(input),before);
 assert.equal(entryItemName('[20L] Hydraulic oil'),'[20L] Hydraulic oil');
});
test('suppliers are separate from payees and receipt/account narrative is not offered as common wording',()=>{
 const a=row('A','Maintenance','Engine oil',{accountName:'Cash Receiver',supplierName:'Actual Supplier'});
 const b=row('B','Maintenance','Hydraulic oil',{accountName:'Another Payee'});b.description='Receipt EXTTRF 0000000000 paid 3 Nov';
 const h=buildRequestEntryHistory([a,b]);assert.equal(h.suppliers.find(r=>r.value==='Actual Supplier').known,true);
 assert.equal(h.suppliers.find(r=>r.value==='Another Payee').known,false);assert.ok(!h.suppliers.some(r=>r.value==='Cash Receiver'));
 assert.ok(!h.descriptions.some(r=>r.value.includes('EXTTRF')));assert.equal(requestItemSupplier(a,a.items[0]),'Actual Supplier');
 assert.equal(buildPriceHistory([a])[0].supplier,'Actual Supplier');
});
test('incorrect historical categories do not reinforce mistakes; known corrections need matching history',()=>{
 const bad=row('BAD','Other','Engine oil'),good=row('GOOD','Maintenance','Engine oil');
 assert.deepEqual(suggestRequestCategories(buildRequestEntryHistory([bad]),['Engine oil']),[]);
 assert.equal(suggestRequestCategories(buildRequestEntryHistory([bad,good]),['Engine oil'])[0].category,'Maintenance');
 assert.deepEqual(suggestRequestCategories(buildRequestEntryHistory([good]),['Hydraulic oil']),[]);
 for(const [name,category] of [['Heater plug','Maintenance'],['Transmission pump','Maintenance'],['Welding','Maintenance'],['Tacoma repairs','Logistics'],['Bike engine oil','Logistics'],['Hotel accommodation','Logistics'],['Root picking','Manual Operations'],['Cross cutting','Manual Operations']])assert.equal(categoryGuideForItem(name),category);
});
test('unknown categories require reviewed evidence; stale confirmations are rejected and conflicts remain choices',()=>{
 const a=row('A','Administration','Office forms');assert.deepEqual(suggestRequestCategories(buildRequestEntryHistory([a]),['Office forms']),[]);
 a.items[0].categoryReview={confirmed:true,category:'Administration',itemDescription:'Office forms',reviewedByApprover:true,confirmedBy:'REVIEWER'};
 assert.equal(suggestRequestCategories(buildRequestEntryHistory([a]),['Office forms'])[0].category,'Administration');
 a.items[0].description='Different forms';assert.deepEqual(suggestRequestCategories(buildRequestEntryHistory([a]),['Different forms']),[]);
 const tagged=row('TAG','Other','[Category: Maintenance] Special service');
 assert.equal(suggestRequestCategories(buildRequestEntryHistory([tagged]),['Special service'])[0].category,'Maintenance');
});
test('entry metadata never creates logistics events or changes existing legacy and structured totals',()=>{
 const legacy={...row('LEG','Logistics','Staff transport'),project:'Site',description:'Staff transport',items:[{description:'Staff transport',amount:1000}]};
 const calc=r=>buildLogisticsRegister({fundRequests:[r],inventory:[],distributions:[]},'Site','2026-12-01','2026-12-01');
 const before=calc(legacy);const after=structuredClone(legacy);after.items[0].supplierName='Provider';after.items[0].categoryReview={category:'Logistics'};
 assert.deepEqual(calc(after),before);
 const basis={component:'Staff transport',treatment:'Incurred',incurredDate:'2026-12-01',eventRef:'ONE'};
 legacy.items[0].costBasis=basis;const total=calc(legacy).total;legacy.items[0].supplierName='Provider';
 assert.equal(calc(legacy).total,total);
});
