import test from 'node:test';
import assert from 'node:assert/strict';
import {buildRentalStatement} from './rentalStatement.js';
import {buildRentalStatementHtml} from './rentalStatementHtml.js';
const asset=(name,ownerName='Ogbomo Engineering Ltd',rentalRatePerDay=440000)=>({name,ownerName,ownership:'Rented',rentalRatePerDay});
const work=(id,equipment,date,hoursWorked,workType='Office')=>({id,equipment,date,hoursWorked,workType,siteName:'Site'});
const credit=(id,equipment,paymentDate,amountPaid=440000,daysPaid=1,vendor='Ogbomo Engineering Ltd')=>({id,equipment,paymentDate,amountPaid,daysPaid,dailyRate:amountPaid/daysPaid,vendor,fundRequestId:'FR-1'});
test('period opening carries earlier credit, capping office hours and excluding private work',()=>{
 const ctx={inventory:[asset('A')],credits:[credit('C','A','2026-12-01')],operations:[work('W1','A','2026-12-02',4),work('W2','A','2026-12-03',6),work('W3','A','2026-12-03',4),work('P','A','2026-12-03',7,'Business')]};
 const m=buildRentalStatement(ctx,{from:'2026-12-03',to:'2026-12-03'}),r=m.rows[0];
 assert.equal(r.opening,-220000);assert.equal(r.hours,8);assert.equal(r.accrued,440000);assert.equal(r.paid,0);assert.equal(r.closing,220000);
 assert.equal(m.totals.owed,220000);assert.equal(r.transactions.length,1);
 assert.doesNotMatch(buildRentalStatementHtml(m),/Business|private|W3|>7</);
});
test('vendor and multiple-dozer filters preserve totals; credit does not offset another vendor',()=>{
 const ctx={inventory:[asset('A'),asset('B','Ogbomo Engineering'),asset('C','WeeWood Ltd',330000)],operations:[work('a','A','2026-12-02',8),work('b','B','2026-12-02',4)],credits:[credit('c','C','2026-12-01',330000,1,'WeeWood')]};
 const m=buildRentalStatement(ctx,{to:'2026-12-02'});
 assert.equal(m.vendors.length,2);assert.equal(m.totals.owed,660000);assert.equal(m.totals.advance,330000);
 const subset=buildRentalStatement(ctx,{to:'2026-12-02',vendor:'ogbomoengineering',dozers:['B']});assert.equal(subset.rows.length,1);assert.equal(subset.totals.owed,220000);
});
test('internal transfers conserve vendor money even between different daily rates',()=>{
 const ctx={inventory:[asset('A'),asset('B','Ogbomo Engineering Ltd',330000)],credits:[credit('C','A','2026-12-01')],
 transfers:[{id:'T',vendor:'Ogbomo Engineering',fromEquipment:'A',toEquipment:'B',transferDate:'2026-12-02',daysTransferred:1}],operations:[work('W','B','2026-12-03',8)]};
 const m=buildRentalStatement(ctx,{to:'2026-12-03'});assert.equal(m.totals.closing,-110000);assert.equal(m.totals.paid,440000);assert.equal(m.totals.transferIn,m.totals.transferOut);
 assert.equal(m.rows.find(r=>r.equipment==='A').closing,0);assert.equal(m.rows.find(r=>r.equipment==='B').closing,-110000);
});
test('dated rates, alias names and duplicate IDs do not add duplicate hours or payments',()=>{
 const c=credit('C','Ogbomo (Saheed)','2026-12-01'),w=work('W','Ogbomo (Saheed)','2026-12-03',8);
 const m=buildRentalStatement({inventory:[asset('Ogbomo (Saheed)'),asset('Saheed (Osaro)')],operations:[w,w],credits:[c,c],rateHistory:[{equipment:'Saheed (Osaro)',effectiveDate:'2026-12-02',rentalRatePerDay:500000}]},{to:'2026-12-03'});
 assert.equal(m.rows.length,1);assert.equal(m.totals.accrued,500000);assert.equal(m.totals.paid,440000);assert.equal(m.totals.owed,60000);
});
test('future payments/work are excluded; configured rental cycles retain their boundary',()=>{
 const ctx={inventory:[{...asset('A'),rentalCreditFrom:'2026-12-02'}],operations:[work('old','A','2026-12-01',8),work('now','A','2026-12-02',4),work('future','A','2026-12-10',8)],credits:[credit('future','A','2026-12-10')]};
 const m=buildRentalStatement(ctx,{to:'2026-12-03'});assert.equal(m.totals.owed,220000);assert.equal(m.totals.paid,0);
});
test('invalid periods and missing rates cannot produce a plausible export',()=>{
 assert.throws(()=>buildRentalStatement({}, {from:'2026-12-05',to:'2026-12-01'}),/valid period/);
 const m=buildRentalStatement({inventory:[asset('A','Vendor',0)],operations:[work('W','A','2026-12-01',8)]},{to:'2026-12-02'});
 assert.ok(m.issues.length);assert.throws(()=>buildRentalStatementHtml(m),/Resolve/);
});
test('export escapes vendor/transaction text and includes vendor summary and totals',()=>{
 const m=buildRentalStatement({inventory:[asset('A','<script>alert(1)</script>')],operations:[work('W','A','2026-12-01',8)]},{to:'2026-12-02'});
 const html=buildRentalStatementHtml(m);assert.doesNotMatch(html,/<script>/);assert.match(html,/&lt;script&gt;/);assert.match(html,/Vendor summary/);assert.match(html,/<tfoot>/);assert.match(html,/440,000.00/);
});

test('company debit is negative, company credit positive and zero settled',()=>{
 const ctx={inventory:[asset('A','Vendor',100)],operations:[work('w','A','2026-12-02',8)]};
 const debit=buildRentalStatement(ctx,{to:'2026-12-02'});
 assert.equal(debit.rows[0].balance,-100);assert.equal(debit.vendors[0].balance,-100);assert.match(debit.vendors[0].balanceStatus,/Debit/);
 const settled=buildRentalStatement({...ctx,credits:[credit('c','A','2026-12-01',100,1,'Vendor')]},{to:'2026-12-02'});
 assert.equal(settled.vendors[0].balance,0);assert.equal(settled.vendors[0].balanceStatus,'Settled');
 const advance=buildRentalStatement({...ctx,credits:[credit('c','A','2026-12-01',200,2,'Vendor')]},{to:'2026-12-02'});
 assert.equal(advance.vendors[0].balance,100);assert.match(advance.vendors[0].balanceStatus,/Credit/);
 assert.match(buildRentalStatementHtml(advance),/\+₦100\.00/);assert.match(buildRentalStatementHtml(debit),/₦-100\.00/);
});

test('separate vendor credit enters once, carries forward, stays out of dozer filters and uses no paid days',()=>{
 const ctx={inventory:[asset('A','Vendor',100),asset('B','Other',100)],operations:[work('w','A','2026-12-02',8)],
 credits:[credit('c','A','2026-12-01',100,1,'Vendor')],
 vendorCredits:[{id:'v',vendor:'Vendor Ltd',paymentDate:'2026-12-01',amount:50,fundRequestId:'FR-source'}],fundRequests:[{id:'FR-source',paidAmount:50}]};
 ctx.vendorCredits.push(ctx.vendorCredits[0]);
 const all=buildRentalStatement(ctx,{from:'2026-12-02',to:'2026-12-03'}),v=all.vendors.find(v=>v.vendorKey==='vendor');
 assert.deepEqual(all.issues,[]);assert.equal(v.openingBalance,150);assert.equal(v.balance,50);assert.equal(v.vendorCredit,50);assert.equal(v.vendorCreditAdded,0);
 assert.equal(all.rows.find(r=>r.equipment==='A').balance,0);assert.equal(all.totals.paid,0);
 assert.equal(buildRentalStatement(ctx,{to:'2026-11-30'}).totals.vendorCredit,0);
 const subset=buildRentalStatement(ctx,{to:'2026-12-03',dozers:['A']});assert.equal(subset.totals.vendorCredit,0);assert.equal(subset.totals.balance,0);assert.match(subset.vendorCreditNotice,/excluded/);
 assert.equal(buildRentalStatement(ctx,{to:'2026-12-03',vendor:'other'}).totals.vendorCredit,0);
 const overspent=buildRentalStatement({...ctx,fundRequests:[{id:'FR-source',paidAmount:40}]},{to:'2026-12-03'});assert.match(overspent.issues.join(' '),/source payment/);assert.throws(()=>buildRentalStatementHtml(overspent),/Resolve/);
});

test('vendor-only credit remains visible without assigning a fake machine',()=>{
 const m=buildRentalStatement({vendorCredits:[{id:'v',vendor:'Vendor',paymentDate:'2026-12-01',amount:50,fundRequestId:'FR-source'}],fundRequests:[{id:'FR-source',paidAmount:50}]},{to:'2026-12-02'});
 assert.equal(m.rows.length,0);assert.equal(m.vendors.length,1);assert.equal(m.totals.balance,50);assert.equal(m.totals.vendorCreditAdded,50);assert.doesNotThrow(()=>buildRentalStatementHtml(m));
});
test('agreed minimum paid days tops up short dozers and never charges worked days twice',()=>{
 const ctx={inventory:[{...asset('A','WeeWood Ltd',330000),rentalMinimumDays:5},{...asset('B','WeeWood Ltd',330000),rentalMinimumDays:5}],
  operations:[work('a1','A','2026-12-10',8),work('b1','B','2026-12-10',8),work('b2','B','2026-12-11',8),work('b3','B','2026-12-12',8),work('b4','B','2026-12-13',8),work('b5','B','2026-12-14',8),work('b6','B','2026-12-15',8),work('b7','B','2026-12-16',4)]};
 const m=buildRentalStatement(ctx,{to:'2026-12-16'}),a=m.rows.find(r=>r.equipment==='A'),b=m.rows.find(r=>r.equipment==='B');
 assert.equal(a.accrued,5*330000);assert.equal(a.minimumTopUp,4*330000);assert.equal(a.minimumTopUpDays,4);
 assert.equal(b.accrued,6.5*330000);assert.equal(b.minimumTopUp,0);
 assert.equal(a.transactions.filter(t=>t.type==='Minimum-day top-up').length,1);
 const none=buildRentalStatement({...ctx,inventory:[asset('A','WeeWood Ltd',330000)],operations:[work('a1','A','2026-12-10',8)]},{to:'2026-12-16'});
 assert.equal(none.rows[0].accrued,330000);
});
test('accepted vendor opening keeps the minimum-day top-up it already contains and only adjusts for later work',()=>{
 const inv=[{...asset('A','WeeWood Ltd',330000),rentalMinimumDays:5}];
 const ctx={inventory:inv,operations:[work('a1','A','2026-12-10',8),work('a2','A','2026-12-22',8)],
  vendorCheckpoints:[{id:'CP',vendor:'WeeWood Ltd',asOf:'2026-12-20',openingAmount:1650000}]};
 const atOpening=buildRentalStatement({...ctx,operations:[ctx.operations[0]]},{to:'2026-12-20'});
 assert.equal(atOpening.totals.owed,1650000);
 const later=buildRentalStatement(ctx,{to:'2026-12-22'});
 // The worked day on 22 Dec replaces one top-up day: +330,000 accrued, -330,000 adjustment.
 assert.equal(later.totals.owed,1650000);
});
