import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLogisticsRegister, validateCostBasis } from './logisticsRegister.js';

const day='2026-11-01',project='Site A';
const basis=(component='Diesel transport',treatment='Incurred',extra={})=>({component,treatment,incurredDate:day,eventRef:'event-1',...extra});
const request=(id,amount,b=basis(),extra={})=>({id,project,date:'2026-11-05',costHead:'Logistics',status:'Pending',
 description:'Transport service',items:[{amount,costBasis:b}],...extra});
const distribution={project,date:day,equipment:'Dozer A',litres:30};
const expense=(id,component,amount)=>({id,project,date:day,category:'Logistics',description:'Daily logistics — '+component,amount});
const run=(ctx={},from=day,to=day)=>buildLogisticsRegister({inventory:[{name:'Dozer A',ownership:'Company'}],distributions:[distribution],...ctx},project,from,to);

test('staff actual replaces only staff; missing diesel stays estimated',()=>{
 const r=run({expenses:[expense('E1','Staff transport',100)]});
 assert.equal(r.staff,100);assert.equal(r.estimateTotal,1500);assert.equal(r.total,1600);
});
test('pending actual diesel replaces rate estimate immediately, independent of approval or payment',()=>{
 const req=request('R1',200);
 const before=run({fundRequests:[req]});
 assert.equal(before.total,200);assert.equal(before.provisional,200);assert.equal(before.estimateTotal,0);
 req.status='Paid';req.approvedAmount=150;req.paidAmount=150;req.paidAt='2026-11-09';
 assert.equal(run({fundRequests:[req]}).total,200);
 assert.equal(run({fundRequests:[req]},'2026-11-09','2026-11-09').total,0);
});
test('dated lines stay on service dates, not the bundled request or payment date',()=>{
 const r=request('R1',100,basis('Staff transport'));
 r.items.push({amount:200,costBasis:basis('Staff transport','Incurred',{eventRef:'event-2',incurredDate:'2026-11-02'})});
 assert.equal(run({fundRequests:[r]}).staff,100);
 assert.equal(run({fundRequests:[r]},'2026-11-02','2026-11-02').staff,200);
});
test('whole-day expense override is component-specific and zero actual diesel suppresses its estimate',()=>{
 const r=run({expenses:[expense('E1','Staff transport',100),expense('E2','Diesel transport',0)]});
 assert.equal(r.total,100);assert.equal(r.estimateTotal,0);
});
test('settlement and linked payment lines do not create another incurred expense',()=>{
 const costs=[expense('E1','Diesel transport',200)];
 const rows=[request('R1',200,basis('Diesel transport','Linked',{sourceRef:'expense:E1'})),
 request('R2',9000,basis('','Settlement',{note:'Unallocated previous balance'}))];
 const r=run({expenses:costs,fundRequests:rows});
 assert.equal(r.total,200);assert.equal(r.rows.find(r=>r.source==='R1').status,'Linked — no new cost');
 assert.equal(r.rows.find(r=>r.source==='R2').counted,false);
});
test('ambiguous previous balances and date ranges are held for allocation without blocking estimates',()=>{
 const legacy={id:'R0',project,date:day,costHead:'Logistics',status:'Paid',
 description:'Staff and diesel transport covering earlier days; previous balance',items:[{amount:9000}]};
 const r=run({fundRequests:[legacy]});
 assert.equal(r.total,1500);assert.equal(r.issues.length,1);
});
test('different actual sources for the same component do not stack until an additional trip is identified',()=>{
 const r=run({fundRequests:[request('R1',200),request('R2',300,basis('Diesel transport','Incurred',{eventRef:'event-2'}))]});
 assert.equal(r.total,200);assert.ok(r.rows.some(row=>row.status==='Overlap review'));
 const extra=request('R2',300,basis('Diesel transport','Additional',{eventRef:'event-2',serviceRef:'Trip B',note:'Second delivery'}));
 assert.equal(run({fundRequests:[request('R1',200),extra]}).total,500);
});
test('same receipt reference with a different amount is flagged rather than counted twice',()=>{
 const a=request('R1',200,basis('Diesel transport','Incurred',{serviceRef:'Receipt A'}));
 const b=request('R2',300,basis('Diesel transport','Additional',{eventRef:'event-2',serviceRef:'receipt a',note:'Another trip'}));
 const r=run({fundRequests:[a,b]});
 assert.equal(r.total,200);assert.ok(r.rows.some(row=>row.status==='Duplicate review'));
});
test('shared-dozer item allocations remain one cost event after item IDs change',()=>{
 const r=request('R1',100,basis());
 r.items.push({amount:100,costBasis:basis()});
 assert.equal(run({fundRequests:[r]}).total,200);
 assert.equal(run({fundRequests:[r]}).rows.filter(row=>row.counted).length,1);
});
test('workflow linked to a request counts the incurred cost once',()=>{
 const r={id:'R1',project,date:day,costHead:'Logistics',status:'Paid',description:'Diesel transport',items:[{amount:200}]};
 const w={id:'W1',kind:'Cost',project,status:'Submitted',data:{category:'Diesel transport',incurredDate:day,
 incurredTo:day,amount:200,linkedFundRequestId:'R1'}};
 assert.equal(run({fundRequests:[r],fuelWorkflows:[w]}).total,200);
});
test('bike fuel station evidence and a request do not become two operating costs',()=>{
 const r=run({fundRequests:[request('R1',250,basis('Bike fuel'))],
 bikeFuelCollections:[{id:'P1',date:day,litres:10,unitPrice:25}]});
 assert.equal(r.bikeFuel,250);assert.equal(r.total,1750);
 assert.ok(r.rows.some(row=>row.source==='P1'&&!row.counted));
});
test('a multi-day reimbursement is not silently spread evenly',()=>{
 const w={id:'W1',project,kind:'Cost',data:{category:'Diesel transport',incurredDate:day,incurredTo:'2026-11-03',amount:900}};
 const r=run({fuelWorkflows:[w]});
 assert.equal(r.total,1500);assert.equal(r.issues.length,1);
});
test('missing links and cross-project costs cannot suppress a valid estimate',()=>{
 const r=run({fundRequests:[request('R1',200,basis('Diesel transport','Linked',{sourceRef:'expense:missing'})),
 request('R2',500,basis(),{project:'Site B'})]});
 assert.equal(r.total,1500);assert.ok(r.reviewCount>0);
});
test('lowbed is excluded and invalid actual metadata requires review',()=>{
 const r=run({fundRequests:[request('R1',100,basis('Diesel transport','Additional'))],
 expenses:[{...expense('E1','Staff transport',500),description:'Lowbed delivery'}]});
 assert.equal(r.total,1500);assert.ok(r.reviewCount>0);
});
test('dates, future actuals and additional-trip references are validated',()=>{
 assert.match(validateCostBasis(basis('Diesel transport','Additional')),/reference/);
 assert.match(validateCostBasis(basis('Diesel transport','Incurred',{incurredDate:'2026-02-31'})),/date/);
 assert.match(validateCostBasis(basis(), '2026-10-31'),/Future/);
 assert.equal(validateCostBasis(basis('Diesel transport','Estimate'),'2026-10-31'),'');
});

test('a shared source split across service days reconciles identically by day and period',()=>{
 const r=request('R1',100,basis('Staff transport'));
 r.items.push({amount:200,costBasis:basis('Staff transport','Incurred',{incurredDate:'2026-11-02'})});
 const period=run({fundRequests:[r]},day,'2026-11-02');
 assert.equal(period.staff,300);
 assert.equal(period.staff,run({fundRequests:[r]}).staff+run({fundRequests:[r]},'2026-11-02','2026-11-02').staff);
});

test('hotel is a logistics component with actual stay dates',()=>{
 const r=request('H1',60,basis('Hotel / accommodation'),{description:'Hotel room'});
 const result=run({fundRequests:[r]});
 assert.equal(result.accommodation,60);assert.equal(result.staff,0);
 assert.equal(result.provisional,60);
});
test('itemised hotel nights use stay dates, not the later payment date',()=>{
 const r={id:'H2',project,date:'2026-11-20',costHead:'Logistics',status:'Paid',
 description:'Hotel 18/11/26@₦20,000 19/11/26@₦30,000',
 items:[{amount:50000,description:'Hotel'}]};
 const first=buildLogisticsRegister({fundRequests:[r]},project,'2026-11-18','2026-11-18');
 const payment=buildLogisticsRegister({fundRequests:[r]},project,'2026-11-20','2026-11-20');
 assert.equal(first.accommodation,20000);assert.equal(payment.accommodation,0);
});
test('outstanding hotel balance needs original stay allocation',()=>{
 const r={id:'H3',project,date:day,costHead:'Logistics',status:'Paid',description:'Outstanding hotel bill',items:[{amount:100}]};
 const result=run({fundRequests:[r]});
 assert.equal(result.accommodation,0);assert.ok(result.issues.some(row=>/original stay/.test(row.note)));
});
test('mixed transport and hotel does not put the whole request under accommodation',()=>{
 const r={id:'H4',project,date:day,costHead:'Logistics',status:'Paid',description:'Travel',
 items:[{description:'Staff transportation',amount:20},{description:'Hotel',amount:10}]};
 const result=run({fundRequests:[r]});
 assert.equal(result.accommodation,10);assert.ok(result.issues.some(row=>/Mixed hotel/.test(row.note)));
});
test('rejected structured hotel costs are excluded',()=>{
 const r=request('H5',100,basis('Hotel / accommodation'),{status:'Rejected',description:'Hotel'});
 assert.equal(run({fundRequests:[r]}).accommodation,0);
});

test('linked hotel payment expense does not repeat the original stay cost',()=>{
 const hotel={id:'H6',project,date:day,costHead:'Logistics',status:'Paid',description:'Hotel room',items:[{amount:100}]};
 const payment={id:'EP6',project,date:'2026-11-05',category:'Logistics',description:'Hotel payment',amount:100,fundRequestId:'H6'};
 const result=buildLogisticsRegister({fundRequests:[hotel],expenses:[payment]},project,day,'2026-11-05');
 assert.equal(result.accommodation,100);
});

test('other logistics requires an explanation and counts as an incurred logistics cost',()=>{
 const basis={component:'Other logistics',incurredDate:'2026-11-01',treatment:'Incurred',eventRef:'other-event',note:'Parking at collection point'};
 assert.equal(validateCostBasis(basis),'');
 assert.match(validateCostBasis({...basis,note:''}),/describe/i);
 const r=buildLogisticsRegister({fundRequests:[{id:'FR-other',date:'2026-11-01',project:'Site A',costHead:'Logistics',status:'Pending',items:[{amount:500,costBasis:basis}]}]},'Site A','2026-11-01','2026-11-01');
 assert.equal(r.actualTotal,500);
});
