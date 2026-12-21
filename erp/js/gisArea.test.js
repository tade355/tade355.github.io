import test from 'node:test';
import assert from 'node:assert/strict';
import { unionAtoms, autoMapCoverage, autoCoverageHtml } from './gisArea.js';
const sq = (x, y, w, h = w) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
const total = a => a.reduce((s, x) => s + x.areaM2, 0);
const by = (atoms, ...d) => atoms.find(a => a.dozers.join('|') === d.join('|'))?.areaM2 || 0;
test('duplicate and overlapping squares are counted once, with exact shared ground', () => {
  const atoms = unionAtoms([{ dozer: 'A', ring: sq(0, 0, 100) }, { dozer: 'A', ring: sq(0, 0, 100) }, { dozer: 'B', ring: sq(50, 0, 100) }]);
  assert.ok(Math.abs(total(atoms) - 15000) < 1e-6);
  assert.ok(Math.abs(by(atoms, 'A', 'B') - 5000) < 1e-6); assert.ok(Math.abs(by(atoms, 'A') - 5000) < 1e-6); assert.ok(Math.abs(by(atoms, 'B') - 5000) < 1e-6);
});
test('a dozer overlapping itself and a three-way overlap are not double counted', () => {
  const atoms = unionAtoms([{ dozer: 'A', ring: sq(0, 0, 100) }, { dozer: 'A', ring: sq(50, 50, 100) }, { dozer: 'B', ring: sq(25, 25, 100) }, { dozer: 'C', ring: sq(40, 40, 20) }]);
  const expectedA = 10000 + 10000 - 2500;
  const aTotal = atoms.filter(a => a.dozers.includes('A')).reduce((s, a) => s + a.areaM2, 0);
  assert.ok(Math.abs(aTotal - expectedA) < 1e-6);
  assert.ok(by(atoms, 'A', 'B', 'C') > 0);
});
test('crossing triangles and non-convex shapes give the exact union', () => {
  const tri1 = { dozer: 'A', ring: [[0, 0], [100, 0], [50, 100]] }, tri2 = { dozer: 'B', ring: [[0, 100], [100, 100], [50, 0]] };
  const atoms = unionAtoms([tri1, tri2]);
  assert.ok(Math.abs(total(atoms) - (5000 + 5000 - by(atoms, 'A', 'B'))) < 1e-6);
  const L = { dozer: 'A', ring: [[0, 0], [100, 0], [100, 40], [40, 40], [40, 100], [0, 100]] };
  assert.ok(Math.abs(total(unionAtoms([L])) - (100 * 40 + 40 * 60)) < 1e-6);
});
const deg = m => m / 111194.9266, COS = Math.cos(6 * Math.PI / 180);
const lngDeg = m => deg(m) / COS;
const kmlSquare = (lat, lng, mw) => ({ type: 'Polygon', coords: [[lat, lng], [lat, lng + lngDeg(mw)], [lat + deg(mw), lng + lngDeg(mw)], [lat + deg(mw), lng], [lat, lng]] });
test('uploaded geometries give hectares per dozer and a combined total without duplicates', () => {
  const e = (equipment, g, date = '2026-12-01') => ({ date, equipment, project: 'P', geometries: [g] });
  const c = autoMapCoverage([e('A', kmlSquare(6, 4, 100)), e('A', kmlSquare(6, 4, 100), '2026-12-02'), e('B', kmlSquare(6, 4 + lngDeg(50), 100))]);
  assert.ok(Math.abs(c.totalHa - 1.5) < 0.01, String(c.totalHa));
  assert.ok(Math.abs(c.uploadedHa - 3) < 0.02); assert.ok(Math.abs(c.removedHa - 1.5) < 0.02);
  assert.ok(Math.abs(c.dozers.find(d => d.equipment === 'A').areaHa - 1) < 0.01);
  assert.ok(Math.abs(c.sharedHa - 0.5) < 0.01);
  assert.match(autoCoverageHtml(c), /Combined total: 1\.50/);
});
test('closed GPS tracks count, open tracks and points do not, and labels are escaped', () => {
  const ring = kmlSquare(6, 4, 200).coords;
  const c = autoMapCoverage([{ equipment: '<b>', project: 'P', geometries: [{ type: 'LineString', coords: ring.slice(0, 4).concat([[6 + 0.0000001, 4]]) }, { type: 'LineString', coords: [[6, 4], [6.01, 4.01], [6.02, 4.0]] }, { type: 'Point', coords: [[6, 4]] }] }]);
  assert.ok(Math.abs(c.totalHa - 4) < 0.05); assert.equal(c.openTracks, 1); assert.equal(c.points, 1);
  assert.doesNotMatch(autoCoverageHtml(c), /<b>/);
});
test('files with no enclosed boundary report no hectares instead of zero', () => {
  const c = autoMapCoverage([{ equipment: 'A', project: 'P', geometries: [{ type: 'LineString', coords: [[6, 4], [6.01, 4.01]] }] }]);
  assert.equal(c.groups.length, 0); assert.match(autoCoverageHtml(c), /No enclosed boundary/);
});
import { shapeColours, shapeKey, dashFor, unmappedReports, unmappedReportsHtml } from './gisArea.js';
test('an outline shared by several dozers is stroked in alternating dashes of every colour', () => {
  const g = { type: 'Polygon', coords: [[6, 4], [6, 4.001], [6.001, 4.001]] };
  const m = shapeColours([{ equipment: 'A', geometries: [g] }, { equipment: 'B', geometries: [g] }, { equipment: 'A', geometries: [g] }], e => e.equipment === 'A' ? '#f00' : '#00f');
  assert.deepEqual(m.get(shapeKey(g)), ['#f00', '#00f']);
  assert.equal(dashFor(0, 1), null);
  assert.deepEqual(dashFor(1, 2), { dashArray: '8 8', dashOffset: -8 });
});
test('records with reported work but no boundary are listed; mapped and private records are not', () => {
  const rows = [{ id: 'M', date: '2026-12-21', equipment: 'A', quantity: 1 }, { id: 'N', date: '2026-12-21', equipment: 'B', quantity: .7, operatorId: 'E1', siteName: 'S', operationType: 'Phase 1' },
    { id: 'P', date: '2026-12-21', equipment: 'C', quantity: 1, workType: 'Business' }, { id: 'Z', date: '2026-12-21', equipment: 'D', quantity: 0, hoursWorked: 0 }];
  const list = unmappedReports(rows, new Set(['M']), [{ id: 'E1', name: 'Tope <b>' }]);
  assert.equal(list.length, 1); assert.equal(list[0].equipment, 'B');
  const html = unmappedReportsHtml(list, ['A']);
  assert.match(html, /Dozers with no boundary at all in this period: <strong>B<\/strong>/); assert.doesNotMatch(html, /<b>/);
  assert.equal(unmappedReportsHtml([], []), '');
});
