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
