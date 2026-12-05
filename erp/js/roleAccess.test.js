import test from 'node:test';
import assert from 'node:assert/strict';
import { routeAllowedFor, hasFinanceAccess } from './roleAccess.js';
const finance = ['dashboard', 'askErp', 'projects', 'sales', 'purchasing', 'accounting', 'fleet'];
test('field titles and names cannot impersonate executive or accounts permissions', () => {
  for (const accessTier of ['Supervisor', 'Staff']) for (const role of ["Transporter/CEO's Field Driver", 'Accounts assistant', 'Chief Executive Officer', 'Operator']) {
    const user = { id:'EMP-22', name:'Olumide Victoria Gladness Gideon', status:'Active', accessTier, role, canManageAllProjects:true };
    assert.equal(hasFinanceAccess(user), false);
    for (const path of finance) assert.equal(routeAllowedFor(user,{path,tiers:['Admin','Accounts']}),false,`${accessTier}: ${role}: ${path}`);
    for (const path of ['backup','dataImport','pasteEntry','staffActivity','hr']) assert.equal(routeAllowedFor(user,{path,tiers:['Admin']}),false);
  }
});
test('finance, personal and operational responsibilities remain separate', () => {
  const user={id:'EMP-6',status:'Active',accessTier:'Supervisor'};
  assert.equal(routeAllowedFor(user,{path:'operations',tiers:['Admin','Supervisor']}),true);
  assert.equal(routeAllowedFor({...user,accessTier:'Staff',role:'Operator'},{path:'dailyStatus',tiers:['Admin','Supervisor']}),true);
  for(const id of ['EMP-26','EMP-28','EMP-27','EMP-35']) {
    const e={id,status:'Active',accessTier:['EMP-26','EMP-28'].includes(id)?'Admin':'Accounts'};
    for(const path of finance) assert.equal(routeAllowedFor(e,{path}),true);
    assert.equal(routeAllowedFor(e,{path:'backup'}),id==='EMP-26');
    assert.equal(routeAllowedFor(e,{path:'hr'}),id!=='EMP-35');
  }
  assert.equal(routeAllowedFor({...user,status:'Disengaged'},{path:'operations',tiers:['Supervisor']}),false);
  assert.equal(routeAllowedFor(null,{path:'accounting'}),false);
});
