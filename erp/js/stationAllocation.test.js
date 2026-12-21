import test from 'node:test';
import assert from 'node:assert/strict';
import { checkAllocation, buildRecords, prefillFromReports } from './stationAllocation.js';

const ok = () => ({ total: 2110, sites: [
  { project: 'Kangidi', litres: 1000, openingStock: 0, uses: [{ kind: 'Dozer', equipment: 'EMG-001', litres: 400 }, { kind: 'Dozer', equipment: 'Ahmed', litres: 600 }] },
  { project: 'Blue Sky', litres: 900, openingStock: 50, uses: [{ kind: 'Dozer', equipment: 'EMG-007', litres: 300 }, { kind: 'Vehicle', recipient: 'Tacoma', litres: 20 }] },
  { project: 'Elimech', litres: 210, openingStock: 0, uses: [] },
] });

test('a fully delivered collection is complete and shows stock left on site', () => {
  const r = checkAllocation(ok());
  assert.equal(r.complete, true);
  assert.equal(r.inTransit, 0);
  assert.deepEqual(r.sites.map((s) => s.remaining), [0, 630, 210]);
});
test('litres not delivered to a site stay "in transit" and block saving', () => {
  const c = ok(); c.sites[2].litres = 200;
  const r = checkAllocation(c);
  assert.equal(r.complete, false);
  assert.equal(r.inTransit, 10);
  assert.match(r.errors.join(' '), /10 L collected from the station has not been delivered/);
});
test('deliveries above the collection are rejected', () => {
  const c = ok(); c.total = 2000;
  assert.match(checkAllocation(c).errors.join(' '), /110 L more than was collected/);
});
test('a site cannot issue more than opening stock plus delivery', () => {
  const c = ok(); c.sites[0].uses.push({ kind: 'Dozer', equipment: 'EMG-002', litres: 1 });
  assert.match(checkAllocation(c).errors.join(' '), /issuing 1001 L but the site holds only 1000 L/);
  const d = ok(); d.sites[0].openingStock = 5;
  assert.equal(checkAllocation(d).sites[0].remaining, 5);
});
test('opening stock allows issuing more than today\'s delivery', () => {
  const c = ok(); c.sites[2] = { project: 'Elimech', litres: 210, openingStock: 100, uses: [{ kind: 'Dozer', equipment: 'D1', litres: 300 }] };
  assert.equal(checkAllocation(c).complete, true);
});
test('dozer and other-use lines need their own details; sites and dozers cannot repeat', () => {
  const c = ok(); c.sites[1].uses.push({ kind: 'Dozer', equipment: 'EMG-007', litres: 1 }, { kind: 'Generator', recipient: '', litres: 1 });
  const e = checkAllocation(c).errors.join(' ');
  assert.match(e, /EMG-007 is listed twice/);
  assert.match(e, /generator litres were issued to/);
  const d = ok(); d.sites.push({ project: 'Blue Sky', litres: 0, uses: [] });
  assert.match(checkAllocation(d).errors.join(' '), /Blue Sky is listed twice/);
});
test('buildRecords gives one collection per site delivery and typed issue rows', () => {
  const rows = buildRecords({ date: '2026-12-19', station: 'Midejab Ltd', unitPrice: 1750, paymentBasis: 'Credit', reference: 'MID-19DEC', distributedBy: 'EMP-1', sites: ok().sites });
  assert.deepEqual(rows.map((r) => r.collection.litres), [1000, 900, 210]);
  assert.equal(rows[0].collection.reference, 'MID-19DEC-1');
  assert.equal(rows[2].distributions.length, 0);
  const [dozer, vehicle] = rows[1].distributions;
  assert.deepEqual([dozer.purpose, dozer.equipment, dozer.recipient], ['Dozer', 'EMG-007', null]);
  assert.deepEqual([vehicle.purpose, vehicle.equipment, vehicle.recipient], ['Vehicle', null, 'Tacoma']);
});

const withReports = (rows) => { const c = ok(); c.sites[0].reportRows = rows; return c; };
test('issues that match the manager report are confirmed and need no reason', () => {
  const c = withReports([{ equipment: 'EMG-001', reported: 400, confirmed: 0, hasConfirmation: false }, { equipment: 'Ahmed', reported: 600, confirmed: 0, hasConfirmation: false }]);
  const r = checkAllocation(c);
  assert.equal(r.complete, true);
  assert.deepEqual(r.sites[0].report.matched, ['EMG-001', 'Ahmed']);
});
test('a dozer already confirmed for the day cannot be entered twice', () => {
  const c = withReports([{ equipment: 'EMG-001', reported: 400, confirmed: 400, hasConfirmation: true }]);
  assert.match(checkAllocation(c).errors.join(' '), /EMG-001 already has 400 L confirmed/);
});
test('a figure that differs from the report, or a reported dozer left out, needs a reason', () => {
  const c = withReports([{ equipment: 'EMG-001', reported: 350, confirmed: 0, hasConfirmation: false }, { equipment: 'EMG-009', reported: 80, confirmed: 0, hasConfirmation: false }]);
  const e = checkAllocation(c).errors.join(' ');
  assert.match(e, /EMG-001 reported 350 L, entered 400 L/);
  assert.match(e, /EMG-009 reported 80 L, not entered/);
  assert.equal(checkAllocation({ ...c, reason: 'Manager rounded down' }).complete, true);
});
test('prefill proposes the reported dozers that are not confirmed or already entered', () => {
  const site = { uses: [{ kind: 'Dozer', equipment: 'A', litres: 1 }], reportRows: [
    { equipment: 'A', reported: 10, hasConfirmation: false }, { equipment: 'B', reported: 20, hasConfirmation: false }, { equipment: 'C', reported: 30, hasConfirmation: true }] };
  assert.deepEqual(prefillFromReports(site).map((u) => [u.equipment, u.litres]), [['B', 20]]);
});

test('delivery on a later day than collection needs a reason', () => {
  const c = { ...ok(), date: '2026-12-19', deliveryDate: '2026-12-20' };
  assert.match(checkAllocation(c).errors.join(' '), /Diesel should reach the site the same day/);
  assert.equal(checkAllocation({ ...c, reason: 'Truck broke down' }).complete, true);
  assert.equal(checkAllocation({ ...ok(), date: '2026-12-19', deliveryDate: '2026-12-19' }).complete, true);
});

test('diesel drilled back from a dozer becomes site stock that can be issued', () => {
  const c = { total: 100, sites: [{ project: 'K', litres: 100, openingStock: 0, uses: [
    { kind: 'Drill', equipment: 'EMG-003', litres: 150 }, { kind: 'Dozer', equipment: 'Shaibu', litres: 240 }] }] };
  const r = checkAllocation(c);
  assert.equal(r.complete, true);
  assert.equal(r.sites[0].available, 250);
  assert.equal(r.sites[0].remaining, 10);
  c.sites[0].uses[1].litres = 251;
  assert.match(checkAllocation(c).errors.join(' '), /holds only 250 L .* \+ 150 L drilled back/);
});
test('a dozer-to-dozer transfer does not touch site stock and needs two different dozers', () => {
  const c = { total: 100, sites: [{ project: 'K', litres: 100, openingStock: 0, uses: [{ kind: 'Transfer', equipment: 'A', recipient: 'B', litres: 500 }] }] };
  const r = checkAllocation(c);
  assert.equal(r.complete, true);
  assert.equal(r.sites[0].remaining, 100);
  c.sites[0].uses[0].recipient = 'A';
  assert.match(checkAllocation(c).errors.join(' '), /two different dozers/);
});
test('buildRecords writes drills and transfers with the right purpose', () => {
  const rows = buildRecords({ date: '2026-12-13', station: 'Midejab Ltd', unitPrice: 1, paymentBasis: 'Cash and carry', sites: [{ project: 'K', litres: 10, uses: [
    { kind: 'Drill', equipment: 'EMG-003', litres: 150 }, { kind: 'Transfer', equipment: 'A', recipient: 'B', litres: 20 }] }] });
  const [d, t] = rows[0].distributions;
  assert.deepEqual([d.purpose, d.equipment, d.recipient], ['Tank Drill', 'EMG-003', null]);
  assert.deepEqual([t.purpose, t.equipment, t.recipient], ['Tank Transfer', 'A', 'B']);
});
