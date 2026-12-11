import test from 'node:test';
import assert from 'node:assert/strict';
import { routeAllowedFor, hasFinanceAccess, canRequestOperatorAllowance } from './roleAccess.js';
test('only supervisors, explicit HR, Olumide and finance-designated Gladness can initiate operator allowance requests',()=>{
 const route={path:'operatorAllowances',tiers:['Admin','Accounts','Supervisor']};
 for(const user of [{id:'EMP-26',accessTier:'Admin'},{id:'EMP-27',accessTier:'Accounts'},{id:'SUP',accessTier:'Supervisor'},{id:'EMP-35',accessTier:'Accounts'},{id:'EMP-35',accessTier:'Admin'}]){
  assert.equal(canRequestOperatorAllowance({...user,status:'Active'}),true);assert.equal(routeAllowedFor({...user,status:'Active'},route),true);
 }
 for(const user of [{id:'OP',accessTier:'Staff',role:'Operator'},{id:'EMP-35',accessTier:'Staff'},{id:'ACCOUNTS',accessTier:'Accounts'},{id:'EMP-28',accessTier:'Admin'},{id:'CLERK',accessTier:'Staff',role:'HR supervisor'}]){
  assert.equal(canRequestOperatorAllowance({...user,status:'Active'}),false);assert.equal(routeAllowedFor({...user,status:'Active'},route),false);
 }
 assert.equal(canRequestOperatorAllowance({id:'EMP-26',accessTier:'Admin',status:'Suspended'}),false);
 assert.equal(canRequestOperatorAllowance({id:'EMP-35',accessTier:'Accounts',status:'Suspended'}),false);
});
const finance = ['dashboard', 'askErp', 'projects', 'sales', 'purchasing', 'accounting', 'fleet','operatorReview'];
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
