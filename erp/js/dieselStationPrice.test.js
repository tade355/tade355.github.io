import test from 'node:test';
import assert from 'node:assert/strict';
import { dieselStationPriceAsOf } from './dieselSupply.js';
import { economicsByOp } from './opEconomics.js';

const collection = (date, unitPrice, extra = {}) => ({ date, unitPrice, litres: 300, fuelType: 'Diesel', project: 'Site A', ...extra });
const collections = [collection('2026-11-01', 1900), collection('2026-12-09', 1150)];

test('station price reduction applies from collection date and carries forward without rewriting November', () => {
  assert.equal(dieselStationPriceAsOf('2026-11-30', collections, 'Site A'), 1900);
  assert.equal(dieselStationPriceAsOf('2026-12-09', collections, 'Site A'), 1150);
  assert.equal(dieselStationPriceAsOf('2026-12-10', collections, 'Site A'), 1150);
  assert.equal(dieselStationPriceAsOf('2026-10-31', collections, 'Site A'), null);
});

test('project prices stay separate and latest-day rates are weighted by collected litres', () => {
  const rows = [...collections, collection('2026-12-09', 1300, { litres: 100 }),
    collection('2026-12-10', 1600, { project: 'Site B' })];
  assert.equal(dieselStationPriceAsOf('2026-12-10', rows, 'Site A'), 1187.5);
  assert.equal(dieselStationPriceAsOf('2026-12-10', [...rows].reverse(), 'Site A'), 1187.5);
  assert.equal(dieselStationPriceAsOf('2026-12-10', rows, 'Site B'), 1600);
  assert.equal(dieselStationPriceAsOf('2026-12-10', rows, 'Site C'), 1600);
});

test('PMS, sold fuel, invalid prices and zero/negative quantities cannot replace evidenced rate', () => {
  const invalid = [collection('2026-12-10', 900, { fuelType: 'PMS' }),
    collection('2026-12-10', 900, { notes: 'Sold to the CEO' }),
    collection('2026-12-10', null), collection('2026-12-10', 0),
    collection('2026-12-10', 'bad'), collection('2026-12-10', 900, { litres: 0 }),
    collection('2026-12-10', 900, { litres: -100 })];
  assert.equal(dieselStationPriceAsOf('2026-12-10', [...collections, ...invalid], 'Site A'), 1150);
  assert.equal(dieselStationPriceAsOf('2026-12-10', invalid, 'Site A'), null);
});

test('dozer profitability uses each operation project and date for its station rate', () => {
  const ops = [{ date: '2026-11-30', siteName: 'Site A', equipment: 'Machine', hoursWorked: 8, quantity: 1, fuelUsed: 200 },
    { date: '2026-12-10', siteName: 'Site A', equipment: 'Machine', hoursWorked: 8, quantity: 1, fuelUsed: 200 }];
  const ctx = { inventory: [{ name: 'Machine', ownership: 'Company' }], distributions: [],
    operations: ops, hourlyRateAsOf: () => 0, projectRateAsOf: () => ({ rate: 845000 }),
    operatorAllowanceForRows: () => 0,
    dieselRateAsOf: (date, project) => dieselStationPriceAsOf(date, collections, project) };
  const rows = economicsByOp(ctx, 'Site A', ops);
  assert.deepEqual(rows.map(r => r.diesel), [380000, 230000]);
  assert.equal(rows[1].net - rows[0].net, 150000);
});
