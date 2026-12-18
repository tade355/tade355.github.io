import test from 'node:test';
import assert from 'node:assert/strict';
import { planDozerMove, dozerCurrentProject, operatorsOfDozer } from './dozerMove.js';

const K = 'REX Forestry Project - Kangidi';
const B = 'Blue Sky Project - Ajue-Ore';
const dozer = { id: 'INV-1', name: 'EMG-006', category: 'Heavy Equipment', currentProject: K, currentProjectSince: '2026-11-01', fleetStatus: 'Active' };
const crew = [{ id: 'EMP-1', name: 'Ada', assignedDozer: 'EMG-006', assignedProject: K }, { id: 'EMP-2', name: 'Ben', assignedDozer: 'EMG-007', assignedProject: K }];
const base = { item: dozer, employees: crew, allowedProjects: [K, B], today: '2026-12-17' };

test('moves a dozer between projects with dates and takes its operator along', () => {
  const plan = planDozerMove({ ...base, toProject: B, leftOn: '2026-12-10', arrivedOn: '2026-12-11' });
  assert.equal(plan.error, undefined);
  assert.deepEqual(plan.inventory, { currentProject: B, currentProjectSince: '2026-12-11', demobilizedAt: null, deploymentFrom: K, deployedTo: B, fleetStatus: 'Active' });
  assert.deepEqual(plan.operators, [{ id: 'EMP-1', name: 'Ada', patch: { assignedProject: B } }]);
});

test('operators can be left where they are, and the plan names them', () => {
  const plan = planDozerMove({ ...base, toProject: B, leftOn: '2026-12-10', arrivedOn: '2026-12-10', moveOperators: false });
  assert.deepEqual(plan.operators, []);
  assert.deepEqual(plan.operatorsLeftBehind, ['Ada']);
});

test('demobilise only: off every project, idle, operators released', () => {
  const plan = planDozerMove({ ...base, toProject: '', leftOn: '2026-12-08' });
  assert.deepEqual(plan.inventory, { currentProject: null, demobilizedAt: '2026-12-08', deploymentFrom: K, deployedTo: '', fleetStatus: 'Idle' });
  assert.deepEqual(plan.operators[0].patch, { assignedProject: '', assignedDozer: '' });
});

test('a demobilised dozer can be mobilised again and its demobilised date is cleared', () => {
  const off = { ...dozer, currentProject: null, demobilizedAt: '2026-11-21', fleetStatus: 'Idle' };
  assert.equal(dozerCurrentProject(off), '');
  const plan = planDozerMove({ ...base, item: off, toProject: B, arrivedOn: '2026-12-11' });
  assert.equal(plan.inventory.demobilizedAt, null);
  assert.equal(plan.inventory.fleetStatus, 'Active');
  assert.equal(plan.inventory.currentProjectSince, '2026-12-11');
  assert.match(planDozerMove({ ...base, item: off, toProject: B, arrivedOn: '2026-11-10' }).error, /cannot start before/);
});

test('refuses impossible moves', () => {
  assert.match(planDozerMove({ ...base, toProject: K, leftOn: '2026-12-10', arrivedOn: '2026-12-10' }).error, /already on/);
  assert.match(planDozerMove({ ...base, toProject: 'Delta State Project', leftOn: '2026-12-10', arrivedOn: '2026-12-10' }).error, /active project/);
  assert.match(planDozerMove({ ...base, toProject: B, leftOn: '', arrivedOn: '2026-12-10' }).error, /left/);
  assert.match(planDozerMove({ ...base, toProject: B, leftOn: '2026-12-10', arrivedOn: '2026-12-09' }).error, /before it left/);
  assert.match(planDozerMove({ ...base, toProject: B, leftOn: '2026-10-30', arrivedOn: '2026-10-30' }).error, /arrived at/);
  assert.match(planDozerMove({ ...base, toProject: B, leftOn: '2026-12-10', arrivedOn: '2027-02-01' }).error, /week ahead/);
  assert.match(planDozerMove({ ...base, item: { ...dozer, withdrawnAt: '2026-12-01' }, toProject: B, leftOn: '2026-12-10', arrivedOn: '2026-12-10' }).error, /withdrawn/);
  assert.match(planDozerMove({ ...base, item: { ...dozer, currentProject: null }, toProject: '' }).error, /not on a project/);
});

test('cannot leave before the last report at the old project', () => {
  const operations = [{ equipment: 'EMG-006', siteName: K, date: '2026-12-09' }, { equipment: 'EMG-006', siteName: B, date: '2026-12-20' }];
  assert.match(planDozerMove({ ...base, operations, toProject: B, leftOn: '2026-12-08', arrivedOn: '2026-12-08' }).error, /report at .* 2026-12-09/);
  assert.equal(planDozerMove({ ...base, operations, toProject: B, leftOn: '2026-12-09', arrivedOn: '2026-12-10' }).error, undefined);
});

test('operatorsOfDozer matches by dozer name and skips archived staff', () => {
  assert.deepEqual(operatorsOfDozer(dozer, [...crew, { id: 'EMP-3', name: 'Old', assignedDozer: 'EMG-006', archivedAt: '2026-01-01' }]).map((e) => e.id), ['EMP-1']);
});

import { movementRecordFor, sortMovements, latestMovementFor, planMovementEdit } from './dozerMove.js';

test('a movement record is built from the plan', () => {
  const plan = planDozerMove({ ...base, toProject: B, leftOn: '2026-12-10', arrivedOn: '2026-12-11' });
  assert.deepEqual(movementRecordFor({ item: dozer, plan, leftOn: '2026-12-10', arrivedOn: '2026-12-11', notes: ' trailer ', userId: 'EMP-26' }),
    { equipment: 'EMG-006', fromProject: K, toProject: B, leftOn: '2026-12-10', startedOn: '2026-12-11', operators: 'Ada', notes: 'trailer', createdBy: 'EMP-26' });
  const off = planDozerMove({ ...base, toProject: '', leftOn: '2026-12-08' });
  const rec = movementRecordFor({ item: dozer, plan: off, leftOn: '2026-12-08', arrivedOn: '' });
  assert.equal(rec.toProject, ''); assert.equal(rec.startedOn, ''); assert.equal(rec.leftOn, '2026-12-08');
});

const moves = [
  { id: 'DMV-1', equipment: 'EMG-006', fromProject: K, toProject: B, leftOn: '2026-11-10', startedOn: '2026-11-11' },
  { id: 'DMV-2', equipment: 'EMG-006', fromProject: B, toProject: K, leftOn: '2026-12-10', startedOn: '2026-12-11' },
  { id: 'DMV-3', equipment: 'EMG-007', fromProject: K, toProject: '', leftOn: '2026-12-12', startedOn: '' },
];

test('movements sort newest first and the latest per dozer is found', () => {
  assert.deepEqual(sortMovements(moves).map((m) => m.id), ['DMV-3', 'DMV-2', 'DMV-1']);
  assert.equal(latestMovementFor('EMG-006', moves).id, 'DMV-2');
  assert.equal(latestMovementFor('EMG-099', moves), null);
});

test('correcting the latest movement also corrects the dozer; older ones are history only', () => {
  const edit = { fromProject: B, toProject: K, leftOn: '2026-12-09', startedOn: '2026-12-10', notes: 'date was wrong' };
  const latest = planMovementEdit({ record: moves[1], edit, item: dozer, movements: moves, allowedProjects: [K, B], today: '2026-12-17' });
  assert.equal(latest.isLatest, true);
  assert.deepEqual(latest.inventory, { currentProject: K, currentProjectSince: '2026-12-10', demobilizedAt: null, deploymentFrom: B, deployedTo: K });
  assert.equal(latest.recordPatch.notes, 'date was wrong');
  const older = planMovementEdit({ record: moves[0], edit: { ...edit, fromProject: K, toProject: B, leftOn: '2026-11-09', startedOn: '2026-11-10' }, item: dozer, movements: moves, allowedProjects: [K, B], today: '2026-12-17' });
  assert.equal(older.isLatest, false); assert.equal(older.inventory, null);
});

test('correcting a demobilisation sets the demobilised date', () => {
  const r = planMovementEdit({ record: moves[2], edit: { fromProject: K, toProject: '', leftOn: '2026-12-13', startedOn: '', notes: '' }, item: dozer, movements: moves, allowedProjects: [K, B], today: '2026-12-17' });
  assert.deepEqual(r.inventory, { currentProject: null, demobilizedAt: '2026-12-13', deploymentFrom: K, deployedTo: '', fleetStatus: 'Idle' });
});

test('movement edits are validated', () => {
  const ok = { fromProject: K, toProject: B, leftOn: '2026-12-10', startedOn: '2026-12-11', notes: '' };
  const run = (edit, record = moves[1]) => planMovementEdit({ record, edit: { ...ok, ...edit }, item: dozer, movements: moves, allowedProjects: [K, B], today: '2026-12-17' });
  assert.match(run({ fromProject: '', toProject: '' }).error, /left, the project it went to/);
  assert.match(run({ toProject: K }).error, /same project/);
  assert.match(run({ toProject: 'Delta State Project' }).error, /active project/);
  assert.match(run({ leftOn: '' }).error, /left/);
  assert.match(run({ startedOn: '2026-12-09' }).error, /before it left/);
  assert.match(run({ startedOn: '2027-03-01' }).error, /week ahead/);
  // An old record that points at a project that is no longer selectable can keep it.
  assert.equal(run({ toProject: 'Delta State Project' }, { ...moves[1], toProject: 'Delta State Project' }).error, undefined);
});
