import test from 'node:test';
import assert from 'node:assert/strict';
import {previousDieselClosing,unallocatedDieselSupply} from './dieselReportChain.js';
import {siteFuelIssues,siteFuelComparisons} from './fuelLedger.js';
test('supply on a non-working day carries to the next report',()=>{
 const reports=[{id:'A',equipment:'Emma (Osaro)',date:'2026-12-01',closingDiesel:167}];
 const distributions=[{equipment:'Emma (Osaro)',date:'2026-12-04',litres:180,purpose:'Dozer'}];
 assert.equal(previousDieselClosing(reports,{equipment:'Emma (Osaro)',date:'2026-12-06'},distributions),347);
});
test('manager proposal is visible but never added to confirmed stock under safeguards',()=>{
 const ops=[{equipment:'E',siteName:'P',date:'2026-12-06',dieselSupplied:0,managerDieselSupplied:240,dieselSafeguardVersion:1}];
 assert.equal(siteFuelIssues([],ops).length,0);
 assert.equal(siteFuelComparisons([],ops)[0].reported,240);
 const dist=[{equipment:'E',project:'P',date:'2026-12-06',litres:200,purpose:'Dozer'},
  {equipment:'E',project:'P',date:'2026-12-06',litres:50,purpose:'Dozer',dieselSuperseded:true}];
 assert.equal(siteFuelIssues(dist,ops).reduce((n,r)=>n+r.litres,0),200);
 assert.equal(siteFuelComparisons(dist,ops)[0].confirmed,200);
 assert.equal(unallocatedDieselSupply([],{equipment:'E',siteName:'P',date:'2026-12-06'},dist),200);
});
