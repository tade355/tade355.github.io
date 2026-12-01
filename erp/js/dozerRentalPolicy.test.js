import assert from 'node:assert/strict';
import { businessDealDayRate, businessDealEntitlement, operatorExtraHourRate, ownedExtraHourRentalRate } from './dozerRentalPolicy.js';
import { createDozerCostLookup, machineRecoveredBasis } from './dashboardBasis.js';
import { internalExtraHourAllowances, officeRentalUsage } from './rentalHours.js';

assert.equal(businessDealDayRate('Hired test', 400000), 200000);
assert.equal(businessDealEntitlement('Hired test', 4, 400000), 100000);
assert.equal(businessDealDayRate('D8K Collins', 600000), 220000);
assert.equal(operatorExtraHourRate('Rented', 'D8K Collins', 600000), 27500);
assert.equal(operatorExtraHourRate('Rented', 'Hired test', 600000), 37500);
assert.equal(operatorExtraHourRate('Company', 'Owned test', 400000), 10000);
assert.equal(ownedExtraHourRentalRate(400000), 25000);

const rows = [
  {id:'first',equipment:'Hired test',date:'2026-11-20',siteName:'A',timeResumed:'08:00',hoursWorked:6},
  {id:'last',equipment:'Hired test',date:'2026-11-20',siteName:'B',timeResumed:'14:00',hoursWorked:4},
  {id:'deal',equipment:'Hired test',date:'2026-11-20',workType:'Business',hoursWorked:8,businessAmount:999},
  {id:'owned',equipment:'Owned test',date:'2026-11-20',hoursWorked:10},
  {id:'exception',equipment:'D8K Collins',date:'2026-11-20',hoursWorked:10}
];
const ownership = new Map([['Hired test','Rented'],['Owned test','Company'],['D8K Collins','Rented']]);
const lookup = createDozerCostLookup(rows,ownership,()=>50000,()=>400000);
assert.equal(lookup(rows[0]).cost + lookup(rows[1]).cost,450000);
assert.equal(lookup(rows[0]).ownerRentalCost + lookup(rows[1]).ownerRentalCost,400000);
assert.equal(lookup(rows[1]).operatorExtraCost,50000);
assert.equal(lookup(rows[2]).cost,200000);
assert.equal(lookup(rows[2]).ownerRentalCost,0);
assert.equal(lookup(rows[3]).cost,450000);
assert.equal(lookup(rows[3]).operatorExtraCost,20000);
assert.equal(lookup(rows[4]).cost,455000);
assert.equal(machineRecoveredBasis([rows[3]],ownership,()=>50000,()=>400000,rows),450000);
assert.equal(officeRentalUsage(rows,'Hired test','2026-11-01').hoursWorked,8);
const allowance = internalExtraHourAllowances(rows,[{name:'Hired test',ownership:'Rented'}],()=>({rentalRatePerDay:400000}));
assert.equal(allowance[0].amountDue,50000);
assert.equal(lookup({...rows[1]}).cost,150000);
assert.equal(createDozerCostLookup([{...rows[3],date:'2026-09-01'}],ownership,()=>50000,()=>400000)({...rows[3],id:'',date:'2026-09-01'}).cost,500000);
console.log('Deal rental policy tests passed');
