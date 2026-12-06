import test from 'node:test';
import assert from 'node:assert/strict';
import { datedDozerRates } from './dozerRateBasis.js';
import { officeRentalUsage, rentalDailyLedger } from './rentalHours.js';
import { dozerCostFor } from './dashboardBasis.js';

test('historical labels use the dated rate without changing another fleet', () => {
  const history = [
    {equipment:'Saheed (Osaro)',effectiveDate:'2026-11-12',rentalRatePerDay:440000,hourlyRate:55000},
    {equipment:'Saheed (Osaro)',effectiveDate:'2027-01-01',rentalRatePerDay:480000,hourlyRate:60000},
  ];
  assert.equal(datedDozerRates(history, [], 'Ogbomo (Saheed)', '2026-11-12').hourlyRate,55000);
  assert.equal(datedDozerRates(history, [], 'Saheed (Osaro)', '2027-01-01').rentalRatePerDay,480000);
  assert.equal(datedDozerRates(history, [{name:'Other',hourlyRate:100}], 'Other', '2026-11-12').hourlyRate,100);
});

test('owner usage and internal profitability keep private hours separate', () => {
  const rows = [
    {equipment:'Saheed (Osaro)',date:'2026-12-06',workType:'Office',hoursWorked:10},
    {equipment:'Ogbomo (Saheed)',date:'2026-12-06',workType:'Business',hoursWorked:3},
  ];
  const usage=officeRentalUsage(rows,'Saheed (Osaro)','2026-11-12');
  assert.equal(usage.daysUsed,1);
  assert.equal(usage.work[0].extraHours,2);
  const internal=rentalDailyLedger(rows,[],[],'Saheed (Osaro)')[0];
  assert.equal(internal.businessHours,3);
  assert.equal(internal.extraHours,2);
  assert.equal(usage.daysUsed*440000,440000);
  assert.equal(dozerCostFor(rows[0],'Rented',55000,0,440000),495000);
});
