import test from 'node:test';
import assert from 'node:assert/strict';
import {isChristmasSeason,christmasMotivation} from './holidaySeason.js';
import {motivationFor,welcomeFor} from './dailyWelcome.js';

test('Christmas season switches off at midnight 4 January Nigeria time',()=>{
 assert.equal(isChristmasSeason(new Date('2026-12-19T22:59:59Z')),false);
 assert.equal(isChristmasSeason(new Date('2026-12-19T23:00:00Z')),true);
 assert.equal(isChristmasSeason(new Date('2027-01-03T22:59:59Z')),true);
 assert.equal(isChristmasSeason(new Date('2027-01-03T23:00:00Z')),false);
 assert.equal(isChristmasSeason(new Date('2027-12-25T08:00:00Z')),false);
 assert.equal(isChristmasSeason(new Date('invalid')),false);
});
test('daily and loading greetings use seasonal messages only during the fixed window',()=>{
 const now=new Date('2026-12-25T08:00:00Z'),user={id:'TEST',name:'Team Member'};
 assert.equal(welcomeFor(user,now).message,christmasMotivation(now));
 assert.equal(motivationFor(now),christmasMotivation(now));
 const after=new Date('2027-01-03T23:00:00Z');assert.equal(christmasMotivation(after),null);
 assert.notEqual(motivationFor(after),motivationFor(now));
 assert.match(christmasMotivation(new Date('2027-01-01T09:00:00Z')),/New Year|2027/);
});
