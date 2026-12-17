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
