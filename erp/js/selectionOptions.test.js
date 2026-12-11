import test from 'node:test';
import assert from 'node:assert/strict';
import { selectableProjects, selectableEmployees, selectableMachines, machineProjectAsOf } from './selectionOptions.js';

test('new-record project choices contain only currently active Kangidi, Blue Sky and Elimech', () => {
  const projects = [
    { name: 'REX Forestry Project - Kangidi', status: 'Active' },
    { name: 'Blue Sky Project - Ajue-Ore', status: 'Active' },
    { name: 'Elimech Project', status: 'Active' },
    { name: 'Kajola', status: 'Active' },
    { name: 'REX Forestry Project - Kangidi', status: 'Completed' },
  ];
  assert.deepEqual(selectableProjects(projects).map((row) => row.name),
    ['REX Forestry Project - Kangidi', 'Blue Sky Project - Ajue-Ore', 'Elimech Project']);
});

test('new-record staff choices exclude suspended, disengaged and archived people', () => {
  const staff = [
    { id: 'A', status: 'Active' },
    { id: 'B', status: 'Suspended' },
    { id: 'C', status: 'Disengaged' },
    { id: 'D', status: 'Active', archivedAt: '2026-11-14' },
  ];
  assert.deepEqual(selectableEmployees(staff).map((row) => row.id), ['A']);
});

test('new-record machine choices exclude withdrawn and archived assets', () => {
  const machines = [
    { name: 'EMG-005', fleetStatus: 'Active' },
    { name: 'CHI-005', fleetStatus: 'Idle' },
    { name: 'Retired', withdrawnAt: '2026-11-14' },
    { name: 'Archived', archivedAt: '2026-11-14' },
  ];
  assert.deepEqual(selectableMachines(machines).map((row) => row.name), ['EMG-005']);
});


test('dated fleet assignment beats later stale reports, while earlier dates retain historical scope',()=>{
 const item={name:'EMG-005',currentProject:'Elimech Project',currentProjectSince:'2026-11-18'};
 const ops=[{date:'2026-11-17',equipment:'EMG-005',siteName:'REX Kangidi'},{date:'2026-12-10',equipment:'EMG-005',siteName:'REX Kangidi'}];
 const reports=[{date:'2026-12-11',project:'REX Kangidi',lines:[{equipment:'BIG-001',status:'Active'}]}];
 assert.equal(machineProjectAsOf(item,'2026-12-11',ops,reports,'2026-12-11'),'Elimech Project');
 assert.equal(machineProjectAsOf(item,'2026-11-18',ops,reports,'2026-12-11'),'Elimech Project');
 assert.equal(machineProjectAsOf(item,'2026-11-17',ops,reports,'2026-12-11'),'REX Kangidi');
});
