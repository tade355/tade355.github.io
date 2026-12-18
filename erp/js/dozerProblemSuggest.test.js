import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyText, hasUrgentWording, buildSuggestions, issueDescriptionFor, evidenceIdsFor, SPEND_TYPE } from './dozerProblemSuggest.js';

const TODAY = '2026-12-19';
const req = (id, date, equipment, items, extra = {}) => ({ id, date, equipment, status: 'Approved', project: 'Kangidi', costHead: 'Maintenance',
  description: items.map(i => i[0]).join('; '), items: items.map(([description, amount = 10000]) => ({ description, amount })), ...extra });
const inventory = [{ name: 'EMG-001', currentProject: 'Kangidi' }, { name: 'EMG-002', currentProject: 'Blue Sky' }];
const build = (fundRequests, more = {}) => buildSuggestions({ fundRequests, inventory, ...more }, TODAY);

test('wording is matched to problem types', () => {
  assert.deepEqual(classifyText('Hydraulic hose x2'), ['Hydraulics']);
  assert.deepEqual(classifyText('Track pad bolts'), ['Undercarriage']);
  assert.deepEqual(classifyText('Engine oil 20 litres'), ['Servicing / oil']); // oil is servicing, not an engine fault
  assert.ok(classifyText('Radiator repair and hydraulic hose').includes('Engine'));
  assert.deepEqual(classifyText('Lunch for workers'), []);
});

test('failing wording is recognised', () => {
  assert.ok(hasUrgentWording('Hydraulic hose burst'));
  assert.ok(hasUrgentWording('dozer not starting'));
  assert.ok(!hasUrgentWording('Hydraulic hose'));
});

test('one plain request is not a suggestion', () => {
  assert.deepEqual(build([req('FR-1', '2026-12-15', 'EMG-001', [['Hydraulic hose']])]), []);
});

test('the same problem asked for twice in 30 days is a repeat', () => {
  const out = build([req('FR-1', '2026-12-05', 'EMG-001', [['Hydraulic hose']]), req('FR-2', '2026-12-15', 'EMG-001', [['Hydraulic cylinder seal kit']])]);
  assert.equal(out.length, 1);
  assert.equal(out[0].type, 'Hydraulics');
  assert.equal(out[0].equipment, 'EMG-001');
  assert.equal(out[0].project, 'Kangidi');
  assert.match(out[0].reason, /2 times in 30 days/);
  assert.deepEqual(out[0].requestIds.sort(), ['FR-1', 'FR-2']);
});

test('requests more than 30 days apart do not make a repeat', () => {
  assert.deepEqual(build([req('FR-1', '2026-10-25', 'EMG-001', [['Hydraulic hose']]), req('FR-2', '2026-12-15', 'EMG-001', [['Hydraulic hose']])]), []);
});

test('a resent request is one request, not a repeat', () => {
  const a = req('FR-1', '2026-12-15', 'EMG-001', [['Hydraulic hose', 20000]]);
  const b = { ...a, id: 'FR-2' };
  assert.deepEqual(build([a, b]), []);
});

test('rejected requests are ignored', () => {
  assert.deepEqual(build([req('FR-1', '2026-12-05', 'EMG-001', [['Hydraulic hose']], { status: 'Rejected' }), req('FR-2', '2026-12-15', 'EMG-001', [['Hydraulic hose x2']])]), []);
});

test('failing wording in one recent request is enough, and is High', () => {
  const out = build([req('FR-3', '2026-12-17', 'EMG-002', [['Hydraulic hose burst, machine down']])]);
  assert.equal(out.length, 1);
  assert.equal(out[0].severity, 'High');
  assert.equal(out[0].project, 'Blue Sky');
  assert.match(out[0].reason, /failing/);
});

test('routine oil needs five requests', () => {
  const dates = ['2026-12-01', '2026-12-05', '2026-12-09', '2026-12-13', '2026-12-17'];
  const rows = dates.map((d, i) => req('FR-' + (i + 1), d, 'EMG-001', [['Engine oil 20L', 10000 + i]]));
  assert.deepEqual(build(rows.slice(0, 4)), []);
  const out = build(rows);
  assert.equal(out.length, 1);
  assert.equal(out[0].type, 'Servicing / oil');
});

test('heavy spend on one dozer inside 14 days is suggested', () => {
  const out = build([req('FR-1', '2026-12-10', 'EMG-001', [['Track group', 300000]]), req('FR-2', '2026-12-16', 'EMG-001', [['Final drive seal', 250000]])]);
  const spend = out.find(s => s.type === SPEND_TYPE);
  assert.ok(spend);
  assert.match(spend.reason, /550,000/);
  // Spread over more than 14 days it is not.
  assert.equal(build([req('FR-1', '2026-11-20', 'EMG-001', [['Track group', 300000]]), req('FR-2', '2026-12-16', 'EMG-001', [['Final drive seal', 250000]])]).find(s => s.type === SPEND_TYPE), undefined);
});

test('a line can name the dozer in square brackets', () => {
  const a = req('FR-1', '2026-12-05', null, [['[EMG-001] Hydraulic hose']]);
  const b = req('FR-2', '2026-12-15', null, [['[EMG-001] Hydraulic pump seal']]);
  const out = build([a, b]);
  assert.equal(out.length, 1);
  assert.equal(out[0].equipment, 'EMG-001');
});

test('a dismissed suggestion stays hidden until a new request arrives', () => {
  const rows = [req('FR-1', '2026-12-05', 'EMG-001', [['Hydraulic hose']]), req('FR-2', '2026-12-15', 'EMG-001', [['Hydraulic hose']])];
  const first = build(rows)[0];
  const decisions = [{ equipment: 'EMG-001', problemType: 'Hydraulics', status: 'Dismissed', evidenceIds: evidenceIdsFor(first) }];
  assert.deepEqual(build(rows, { decisions }), []);
  const more = [...rows, req('FR-4', '2026-12-18', 'EMG-001', [['Hydraulic cylinder']])];
  assert.equal(build(more, { decisions }).length, 1);
});

test('an open fault case for the same problem hides the suggestion; a resolved one does not', () => {
  const rows = [req('FR-1', '2026-12-05', 'EMG-001', [['Hydraulic hose']]), req('FR-2', '2026-12-15', 'EMG-001', [['Hydraulic hose']])];
  assert.deepEqual(build(rows, { issues: [{ equipment: 'EMG-001', status: 'Open', description: 'Hydraulic leak at the blade' }] }), []);
  assert.equal(build(rows, { issues: [{ equipment: 'EMG-001', status: 'Resolved', description: 'Hydraulic leak at the blade' }] }).length, 1);
  assert.equal(build(rows, { issues: [{ equipment: 'EMG-002', status: 'Open', description: 'Hydraulic leak' }] }).length, 1);
});

test('a maintenance log counts as evidence but never raises a suggestion alone', () => {
  const logs = [{ id: 'MNT-1', date: '2026-12-10', equipment: 'EMG-001', type: 'Breakdown', description: 'Hydraulic hose burst', cost: 0 }];
  assert.deepEqual(buildSuggestions({ fundRequests: [], maintenanceLogs: logs, inventory }, TODAY), []);
  const out = build([req('FR-1', '2026-12-16', 'EMG-001', [['Hydraulic hose']])], { maintenanceLogs: logs });
  assert.equal(out.length, 1);
  assert.deepEqual(out[0].sources.sort(), ['FR-1', 'MNT-1']);
});

test('the fault case text is short enough and names the suggestion', () => {
  const s = build([req('FR-1', '2026-12-17', 'EMG-001', [['Hydraulic hose burst']])])[0];
  const text = issueDescriptionFor(s);
  assert.ok(text.startsWith('[Suggested: Hydraulics]'));
  assert.ok(text.length >= 10 && text.length <= 2000);
  assert.deepEqual(build([req('FR-1', '2026-12-17', 'EMG-001', [['Hydraulic hose burst']])], { issues: [{ equipment: 'EMG-001', status: 'Open', description: text }] }), []);
});

test('buying hydraulic or transmission oil is servicing, not a hydraulic or transmission fault', () => {
  assert.deepEqual(classifyText('Hydraulic oil'), ['Servicing / oil']);
  assert.deepEqual(classifyText('Transmission oil'), ['Servicing / oil']);
  assert.deepEqual(classifyText('Hydrolic hose'), ['Hydraulics']);
});

test('only dozers in the fleet register count, and several dozers share the amount', () => {
  const rows = [req('FR-1', '2026-12-10', 'Saheed (Osaro)', [['Track group', 600000]]), req('FR-2', '2026-12-12', 'EMG-001, EMG-002', [['Track group', 600000]])];
  const out = build(rows);
  assert.ok(out.every(s => ['EMG-001', 'EMG-002'].includes(s.equipment)), 'a person is not a dozer');
  assert.equal(out.length, 0, 'half of 600,000 each is under the spend limit');
  const big = build([req('FR-3', '2026-12-12', 'EMG-001, EMG-002', [['Track group', 1200000]])]).filter(s => s.type === SPEND_TYPE);
  assert.deepEqual(big.map(s => s.equipment).sort(), ['EMG-001', 'EMG-002']);
});

test('a routine repeat is Medium, never High', () => {
  const rows = ['2026-12-01', '2026-12-05', '2026-12-09', '2026-12-13', '2026-12-17', '2026-12-18'].map((d, i) => req('FR-' + i, d, 'EMG-001', [['Engine oil 20L', 10000 + i]]));
  assert.equal(build(rows)[0].severity, 'Medium');
});

test('"Transmission and hydraulic" and topping up are oil servicing', () => {
  assert.deepEqual(classifyText('Transmission and hydraulic'), ['Servicing / oil']);
  assert.deepEqual(classifyText('Toping of engine and hydraulic'), ['Servicing / oil']);
  assert.deepEqual(classifyText('Transmission pump'), ['Transmission / drive']);
});
