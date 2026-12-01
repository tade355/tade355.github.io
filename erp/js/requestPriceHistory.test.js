import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPriceHistory, comparePreviousPrices } from './requestPriceHistory.js';
const item=(description='Oil filter',unit='piece',rate=100,quantity=2)=>({description,unit,rate,quantity,amount:rate*quantity});
const req=(id,date,items,status='Paid',extra={})=>({id,date,items,status,costHead:'Maintenance',...extra});
test('compares unit prices rather than different quantity totals',()=>{
 const h=buildPriceHistory([req('OLD','2026-11-01',[item()])]);
 const r=comparePreviousPrices(req('NEW','2026-12-01',[]),item('Oil filter','piece',125,10),h);
 assert.equal(r.latest.price,100);assert.equal(r.latest.changePct,25);
});
test('excludes current, future, same-day and rejected or pending requests',()=>{
 const history=buildPriceHistory([req('NEW','2026-11-01',[item()]),req('LATER','2026-12-02',[item()]),req('SAME','2026-12-01',[item()]),req('REJ','2026-11-01',[item()],'Rejected'),req('PEND','2026-11-01',[item()],'Pending')]);
 assert.equal(comparePreviousPrices(req('NEW','2026-12-01',[]),item(),history).count,0);
});
test('normalizes dozer allocation tags, plural pieces and punctuation',()=>{
 const h=buildPriceHistory([req('OLD','2026-11-01',[item('[EMG-999] Oil filters','pcs')])]);
 assert.ok(comparePreviousPrices(req('NEW','2026-12-01',[]),item(),h).latest);
});
test('missing units and different packs never produce percentage claims',()=>{
 for(const unit of ['', 'pack']) {
 const h=buildPriceHistory([req('OLD','2026-11-01',[item('Oil filter',unit)])]);
 const r=comparePreviousPrices(req('NEW','2026-12-01',[]),item(),h);
 assert.equal(r.latest,null);assert.equal(r.rows[0].changePct,null);
 }
});
test('similar spelling is only a possible match, numeric specifications stay separate',()=>{
 const h=buildPriceHistory([req('OLD','2026-11-01',[item('Hydralic filter'),item('Hydraulic filter 30mm')])]);
 const r=comparePreviousPrices(req('NEW','2026-12-01',[]),item('Hydraulic filter'),h);
 assert.equal(r.count,1);assert.equal(r.latest,null);assert.match(r.rows[0].reasons.join(' '),/wording/);
});
test('partial approvals and inconsistent amounts are not comparable',()=>{
 const bad=item();bad.amount=999;
 const h=buildPriceHistory([req('PART','2026-11-01',[item()],'Partially Approved'),req('BAD','2026-11-02',[bad])]);
 const r=comparePreviousPrices(req('NEW','2026-12-01',[]),item(),h);
 assert.equal(r.latest,null);assert.equal(r.rows.find(r=>r.id==='BAD').price,null);
});
test('received purchase orders resolve suppliers, pending orders stay out',()=>{
 const h=buildPriceHistory([],[{id:'PO1',date:'2026-11-01',status:'Received',supplierId:'S1',items:[{description:'Oil filter',unit:'piece',qty:5,price:90}]},{id:'PO2',date:'2026-11-02',status:'Pending',items:[{description:'Oil filter',qty:1,price:50}]}],[{id:'S1',name:'Example supplier'}]);
 const r=comparePreviousPrices(req('NEW','2026-12-01',[]),item(),h);
 assert.equal(r.latest.supplier,'Example supplier');assert.equal(r.minimum,90);assert.equal(h.length,1);
});
test('latest comparable is preferred over newer uncertain references',()=>{
 const h=buildPriceHistory([req('OLD','2026-11-01',[item()]),req('UNCLEAR','2026-11-30',[item('Oil filter','')])]);
 assert.equal(comparePreviousPrices(req('NEW','2026-12-01',[]),item(),h).latest.id,'OLD');
});
test('bundled items and category conflicts require review',()=>{
 const h=buildPriceHistory([req('OLD','2026-11-01',[item('Oil and filter')]),req('CAT','2026-11-01',[item()],'Paid',{costHead:'Other'})]);
 assert.equal(comparePreviousPrices(req('NEW','2026-12-01',[]),item('Oil and filter'),h).latest,null);
 assert.equal(comparePreviousPrices(req('NEW','2026-12-01',[]),item(),h).latest,null);
});
test('missing quantity cannot be treated as one purchased item',()=>{
 const i={description:'Oil filter',unit:'piece',amount:100};
 assert.equal(comparePreviousPrices(req('NEW','2026-12-01',[]),item(),buildPriceHistory([req('OLD','2026-11-01',[i])])).latest,null);
});
