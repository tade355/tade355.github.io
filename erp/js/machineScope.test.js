import test from 'node:test';import assert from 'node:assert/strict';
import {canManageMachineCases,machineProjectRows} from './machineScope.js';
import {hasFinanceAccess,routeAllowedFor} from './roleAccess.js';
const rows=[{name:'Site A'},{name:'Site B'}];
test('explicit maintenance-manager assignment permits machine work without finance access',()=>{
 const user={id:'EMP-8',status:'Active',accessTier:'Staff',role:'Mechanic 1'};
 assert.equal(canManageMachineCases(user),true);assert.equal(machineProjectRows(rows,user).length,2);
 assert.equal(hasFinanceAccess(user),false);assert.equal(routeAllowedFor(user,{path:'accounting'}),false);
});
test('operators remain assigned-project readers and cannot manage repair cases',()=>{
 const user={id:'OP',status:'Active',accessTier:'Staff',role:'Operator',assignedProject:'Site A'};
 assert.equal(canManageMachineCases(user),false);assert.deepEqual(machineProjectRows(rows,user),[rows[0]]);
 assert.equal(canManageMachineCases({...user,role:'Maintenance Manager',name:'Maintenance lead'}),false);
});
test('supervisor machine scope is explicit and inactive accounts receive no references',()=>{
 const user={id:'S',status:'Active',accessTier:'Supervisor',assignedProject:'Site A'};
 assert.equal(machineProjectRows(rows,user).length,1);assert.equal(machineProjectRows(rows,{...user,canManageAllProjects:true}).length,2);
 assert.deepEqual(machineProjectRows(rows,{...user,status:'Disengaged'}),[]);
});
