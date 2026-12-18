import test from 'node:test';
import assert from 'node:assert/strict';
import { welcomeFor } from './dailyWelcome.js';

test('daily welcome follows the Lagos day boundary, independently of device timezone', () => {
  const user = { id: 'test-staff', name: 'Joshua Paul' };
  const before = welcomeFor(user, new Date('2026-12-18T22:59:00Z'));
  const after = welcomeFor(user, new Date('2026-12-18T23:00:00Z'));
  assert.equal(before.day, '2026-12-18');
  assert.equal(after.day, '2026-12-19');
  assert.equal(after.greeting, 'Good morning, Joshua.');
  assert.notEqual(before.message, after.message);
  assert.notEqual(before.key, welcomeFor({ id: 'other' }).key);
  assert.equal(welcomeFor(null), null);
});
