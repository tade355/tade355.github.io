import test from 'node:test';
import assert from 'node:assert/strict';
import { eligibilityChecks, fileProblem, fileManifest, refereeProblem, canManageRecruitment, APPLICATION_STAGES, safeCsvValue } from './recruitmentRules.js';
const applicant = { qualification: 'HND', years_experience: 5, details: { qualification_relevant: true, heavy_equipment: true, diesel: true, hydraulics: true, mechanical: true, field_ready: true } };
test('Core checks use declared job requirements, not photographs or personal characteristics', () => {
  assert.ok(eligibilityChecks(applicant).every(x => x.met));
  assert.deepEqual(eligibilityChecks({ ...applicant, photo: 'anything', age: 65, gender: 'anything' }), eligibilityChecks(applicant));
  assert.equal(eligibilityChecks({ ...applicant, years_experience: 4.5 })[1].met, false);
  assert.equal(eligibilityChecks({ ...applicant, details: {} })[0].met, false);
});
test('only named active HR/management reviewers may access recruitment', () => {
  for (const id of ['EMP-26', 'EMP-27', 'EMP-28']) assert.equal(canManageRecruitment({ id, status: 'Active' }), true);
  for (const user of [null, { id: 'EMP-1', status: 'Active', accessTier: 'Admin' }, { id: 'EMP-26', status: 'Disengaged' }]) assert.equal(canManageRecruitment(user), false);
});
test('required files reject wrong type, empty, oversized, executable and mismatched MIME', () => {
  for (const f of [null, { name: 'x.pdf', size: 0 }, { name: 'x.exe', size: 20 }, { name: 'x.pdf', size: 6 * 1024 * 1024 }, { name: 'x.pdf', size: 20, type: 'image/jpeg' }]) assert.ok(fileProblem(f, 'cv'));
  assert.equal(fileProblem({ name: 'CV.PDF', size: 5242880, type: 'application/pdf' }, 'cv'), '');
  assert.equal(fileProblem({ name: 'cover.docx', size: 20, type: '' }, 'cover_letter'), '');
  assert.ok(fileProblem({ name: 'photo.png', size: 2097153, type: 'image/png' }, 'photo'));
  assert.equal(fileProblem({ name: 'photo.jpg', size: 2097152, type: 'image/jpeg' }, 'photo'), '');
  assert.equal(fileManifest({ name: 'CV.PDF', size: 30 }).type, 'application/pdf');
});
test('requires two distinct complete referees, neither the applicant', () => {
  const r = [{ full_name: 'Test Ref One', organisation: 'Example', relationship: 'Manager', phone: '08000000001', email: 'one@example.test' }, { full_name: 'Test Ref Two', organisation: 'Example', relationship: 'Manager', phone: '08000000002', email: 'two@example.test' }];
  assert.equal(refereeProblem(r, 'applicant@example.test'), '');
  assert.ok(refereeProblem([r[0], { ...r[1], email: ' ONE@EXAMPLE.TEST ' }], 'a@example.test'));
  assert.ok(refereeProblem(r, 'one@example.test'));
  assert.ok(refereeProblem(r.slice(0, 1), 'a@example.test'));
});
test('CSV exports cannot execute candidate formulas; review stages include full lifecycle', () => {
  assert.equal(safeCsvValue('=HYPERLINK("x")'), '\'=HYPERLINK("x")');
  assert.equal(safeCsvValue('  +SUM(1,2)'), "'  +SUM(1,2)");
  assert.equal(safeCsvValue('Candidate'), 'Candidate');
  assert.ok(APPLICATION_STAGES.includes('Shortlisted')); assert.ok(APPLICATION_STAGES.includes('Interview'));
});
