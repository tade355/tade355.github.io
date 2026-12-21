// Automatic hectares for uploaded KML/GPX boundaries.
// Every polygon (and every GPS track that closes back on itself) is projected to local metres and
// the exact union is measured with a slab sweep: the plane is cut at every vertex and every edge
// crossing, so inside one slab the edge order cannot change and the covered length is linear.
// Duplicates and overlaps are therefore counted once, and each piece of ground is tagged with the
// set of dozers that covered it, so per-dozer, exclusive, shared and combined hectares agree.
const R = 6371008.8, EPS = 1e-9, CLOSE_M = 30;
const rad = d => d * Math.PI / 180;
export function projectRing(coords, lat0, lng0) {
  const k = Math.cos(rad(lat0));
  return coords.map(([lat, lng]) => [R * rad(lng - lng0) * k, R * rad(lat - lat0)]);
}
export function ringAreaM2(ring) {
  let s = 0; for (let i = 0; i < ring.length; i++) { const [x1, y1] = ring[i], [x2, y2] = ring[(i + 1) % ring.length]; s += x1 * y2 - x2 * y1; }
  return Math.abs(s) / 2;
}
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
function edgesOf(shapeIndex, ring) {
  const out = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    if (a[0] === b[0] && a[1] === b[1]) continue;
    out.push({ s: shapeIndex, x1: Math.min(a[0], b[0]), x2: Math.max(a[0], b[0]), ax: a[0], ay: a[1], bx: b[0], by: b[1] });
  }
  return out;
}
const yAt = (e, x) => e.bx === e.ax ? (e.ay + e.by) / 2 : e.ay + (e.by - e.ay) * (x - e.ax) / (e.bx - e.ax);
function crossX(p, q) {
  const dx1 = p.bx - p.ax, dy1 = p.by - p.ay, dx2 = q.bx - q.ax, dy2 = q.by - q.ay, den = dx1 * dy2 - dy1 * dx2;
  if (Math.abs(den) < 1e-12) return null;
  const t = ((q.ax - p.ax) * dy2 - (q.ay - p.ay) * dx2) / den, u = ((q.ax - p.ax) * dy1 - (q.ay - p.ay) * dx1) / den;
  return t > 0 && t < 1 && u > 0 && u < 1 ? p.ax + t * dx1 : null;
}
// shapes: [{ dozer, ring: [[x, y], ...] }] in metres. Returns [{ dozers: [...sorted], areaM2 }].
export function unionAtoms(shapes) {
  const seen = new Set(), list = [];
  for (const s of shapes) {
    if (!s || s.ring.length < 3) continue;
    const key = s.dozer + '|' + s.ring.map(p => p[0].toFixed(3) + ',' + p[1].toFixed(3)).join(';');
    if (seen.has(key)) continue; seen.add(key); list.push(s);
  }
  const edges = list.flatMap((s, i) => edgesOf(i, s.ring)).sort((a, b) => a.x1 - b.x1);
  const xs = [];
  for (const e of edges) { xs.push(e.x1, e.x2); }
  for (let i = 0; i < edges.length; i++) for (let j = i + 1; j < edges.length && edges[j].x1 < edges[i].x2; j++) {
    const x = crossX(edges[i], edges[j]); if (x !== null) xs.push(x);
  }
  xs.sort((a, b) => a - b);
  const cuts = xs.filter((x, i) => !i || x - xs[i - 1] > EPS);
  const atoms = new Map();
  let active = [], next = 0;
  for (let k = 0; k + 1 < cuts.length; k++) {
    const x0 = cuts[k], x1 = cuts[k + 1], xm = (x0 + x1) / 2, w = x1 - x0;
    while (next < edges.length && edges[next].x1 <= x0 + EPS) active.push(edges[next++]);
    active = active.filter(e => e.x2 >= x1 - EPS);
    const ys = new Map();
    for (const e of active) if (e.x1 <= xm && e.x2 >= xm && e.ax !== e.bx) { (ys.get(e.s) || ys.set(e.s, []).get(e.s)).push(yAt(e, xm)); }
    const byDozer = new Map();
    for (const [si, arr] of ys) {
      arr.sort((a, b) => a - b);
      const d = list[si].dozer, iv = byDozer.get(d) || byDozer.set(d, []).get(d);
      for (let i = 0; i + 1 < arr.length; i += 2) iv.push([arr[i], arr[i + 1]]);
    }
    const events = [];
    for (const [d, iv] of byDozer) {
      iv.sort((a, b) => a[0] - b[0]);
      let cur = null;
      for (const [lo, hi] of iv) { if (cur && lo <= cur[1]) cur[1] = Math.max(cur[1], hi); else { if (cur) events.push([cur[0], 1, d], [cur[1], -1, d]); cur = [lo, hi]; } }
      if (cur) events.push([cur[0], 1, d], [cur[1], -1, d]);
    }
    events.sort((a, b) => a[0] - b[0]);
    const on = new Set();
    for (let i = 0; i < events.length - 1; i++) {
      const [y, delta, d] = events[i]; delta > 0 ? on.add(d) : on.delete(d);
      const len = events[i + 1][0] - y;
      if (len > 0 && on.size) { const key = [...on].sort().join('\u0000'); atoms.set(key, (atoms.get(key) || 0) + len * w); }
    }
  }
  return [...atoms].map(([key, areaM2]) => ({ dozers: key.split('\u0000'), areaM2 })).filter(a => a.areaM2 > 1e-6);
}
// A closed ring: a Polygon, or a GPS track whose start and end meet within CLOSE_M metres.
export function ringsFromGeometries(geometries, lat0, lng0) {
  const rings = []; let open = 0, points = 0;
  for (const g of geometries || []) {
    if (g.type === 'Point') { points++; continue; }
    if (g.type === 'Polygon') { if (g.coords.length >= 3) rings.push(projectRing(g.coords, lat0, lng0)); continue; }
    if (g.type === 'LineString') {
      const ring = projectRing(g.coords, lat0, lng0);
      if (ring.length >= 4 && dist(ring[0], ring[ring.length - 1]) <= CLOSE_M) rings.push(ring); else open++;
    }
  }
  return { rings, open, points };
}
// One stable colour per dozer name, shared by the on-screen map and the printed map.
export const DOZER_COLOURS = ['#e6194b', '#3cb44b', '#4363d8', '#f58231', '#911eb4', '#008080', '#f032e6', '#9a6324', '#800000', '#808000', '#000075', '#469990', '#c9a400', '#a9a9a9'];
export const dozerColourMap = names => Object.fromEntries([...new Set(names.map(n => n || 'Unknown'))].sort().map((n, i) => [n, i < DOZER_COLOURS.length ? DOZER_COLOURS[i] : `hsl(${(i * 47) % 360}, 65%, 40%)`]));
const ha = m2 => m2 / 10000;
// entries: [{ date, equipment, geometries, project? }] -> hectares per project, per dozer and combined.
export function autoMapCoverage(entries, projectOf = e => e.project || '') {
  const projects = new Map(); let open = 0, points = 0, files = 0;
  for (const e of entries || []) {
    if (!e.geometries?.length) continue; files++;
    const key = projectOf(e) || 'Unassigned site';
    (projects.get(key) || projects.set(key, []).get(key)).push(e);
  }
  const groups = [], dozerTotals = new Map();
  let rawM2 = 0, unionM2 = 0, sharedM2 = 0;
  for (const [project, list] of [...projects].sort((a, b) => a[0].localeCompare(b[0]))) {
    const pts = list.flatMap(e => e.geometries.flatMap(g => g.coords));
    if (!pts.length) continue;
    const lat0 = pts.reduce((s, p) => s + p[0], 0) / pts.length, lng0 = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    const shapes = [], raw = new Map();
    for (const e of list) {
      const dozer = String(e.equipment || 'Unknown');
      const r = ringsFromGeometries(e.geometries, lat0, lng0); open += r.open; points += r.points;
      for (const ring of r.rings) { shapes.push({ dozer, ring }); raw.set(dozer, (raw.get(dozer) || 0) + ringAreaM2(ring)); }
    }
    if (!shapes.length) continue;
    const atoms = unionAtoms(shapes), total = atoms.reduce((s, a) => s + a.areaM2, 0);
    const dozers = [...new Set(shapes.map(s => s.dozer))].sort().map(name => {
      const own = atoms.filter(a => a.dozers.includes(name));
      const area = own.reduce((s, a) => s + a.areaM2, 0), excl = own.filter(a => a.dozers.length === 1).reduce((s, a) => s + a.areaM2, 0);
      return { equipment: name, areaHa: ha(area), exclusiveHa: ha(excl), sharedHa: ha(area - excl), uploadedHa: ha(raw.get(name) || 0) };
    });
    for (const d of dozers) { const t = dozerTotals.get(d.equipment) || { equipment: d.equipment, areaHa: 0, exclusiveHa: 0, sharedHa: 0, uploadedHa: 0 }; for (const k of ['areaHa', 'exclusiveHa', 'sharedHa', 'uploadedHa']) t[k] += d[k]; dozerTotals.set(d.equipment, t); }
    const shared = atoms.filter(a => a.dozers.length > 1).reduce((s, a) => s + a.areaM2, 0), rawTotal = [...raw.values()].reduce((s, v) => s + v, 0);
    rawM2 += rawTotal; unionM2 += total; sharedM2 += shared;
    groups.push({ project, areaHa: ha(total), sharedHa: ha(shared), uploadedHa: ha(rawTotal), dozers });
  }
  return { groups, dozers: [...dozerTotals.values()].sort((a, b) => a.equipment.localeCompare(b.equipment)), totalHa: ha(unionM2), uploadedHa: ha(rawM2), removedHa: ha(Math.max(0, rawM2 - unionM2)), sharedHa: ha(sharedM2), openTracks: open, points, files };
}
// The same outline is often attached to several dozers (a team file). Drawn one after another the
// last colour would hide the rest, so shared outlines are stroked in alternating dashes of every colour.
export const shapeKey = g => g.type + '|' + g.coords.map(([lat, lng]) => Math.round(lat * 1e6) + ',' + Math.round(lng * 1e6)).join(';');
export function shapeColours(entries, colourOf) {
  const map = new Map();
  for (const e of entries) for (const g of e.geometries || []) {
    const k = shapeKey(g), c = colourOf(e), list = map.get(k) || map.set(k, []).get(k);
    if (!list.includes(c)) list.push(c);
  }
  return map;
}
export const dashFor = (index, count, size = 8) => count > 1 ? { dashArray: `${size} ${size * (count - 1)}`, dashOffset: -index * size } : null;
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const f4 = n => n.toFixed(4);
// Daily Operations records in the period that report work but have no usable KML/GPX boundary.
export function unmappedReports(rows, mappedIds, employees = []) {
  const names = new Map((employees || []).map(e => [e.id, e.name]));
  const list = (rows || []).filter(r => !mappedIds.has(r.id) && r.workType !== 'Business' && (Number(r.quantity) > 0 || Number(r.hoursWorked) > 0))
    .map(r => ({ date: r.date, operatorName: names.get(r.operatorId) || 'Unknown', equipment: r.equipment || 'Unknown', operationType: r.operationType || '', quantity: r.quantity, hours: r.hoursWorked, site: r.siteName || '' }));
  list.sort((a, b) => a.date.localeCompare(b.date) || a.equipment.localeCompare(b.equipment));
  return list;
}
export function unmappedReportsHtml(list, mappedDozers = []) {
  if (!list || !list.length) return '';
  const never = [...new Set(list.map(r => r.equipment))].filter(d => !mappedDozers.includes(d)).sort();
  return `<section class="print-block"><h3>Reported work without a KML/GPX boundary</h3>
 <p>${list.length} record(s) report work but have no boundary file, so their hectares are not measured on the map.${never.length ? ` Dozers with no boundary at all in this period: <strong>${never.map(esc).join(', ')}</strong>.` : ''}</p>
 <div class="table-wrap"><table class="print-table" style="width:100%;border-collapse:collapse"><thead><tr><th>Date</th><th>Site</th><th>Dozer</th><th>Operator</th><th>Operation</th><th>Reported</th><th>Hours</th></tr></thead><tbody>
 ${list.map(r => `<tr><td>${esc(r.date)}</td><td>${esc(r.site)}</td><td>${esc(r.equipment)}</td><td>${esc(r.operatorName)}</td><td>${esc(r.operationType)}</td><td>${r.quantity ?? ''}</td><td>${r.hours ?? ''}</td></tr>`).join('')}
 </tbody></table></div></section>`;
}
export function autoCoverageHtml(c, colors = {}) {
  if (!c || !c.groups.length) return c && (c.openTracks || c.points) ? `<p class="table-empty">No enclosed boundary found in the uploaded files, so no hectares could be calculated${c.openTracks ? ` (${c.openTracks} open GPS track(s) do not enclose an area)` : ''}.</p>` : '';
  return `<section class="print-block"><h3>Mapped hectares (calculated from the uploaded KML/GPX files)</h3>
 <p><strong>Combined total: ${f4(c.totalHa)} ha</strong> — overlaps and duplicate uploads counted once.
 Uploaded outlines add up to ${f4(c.uploadedHa)} ha; ${f4(c.removedHa)} ha of duplicate or overlapping ground was removed.</p>
 <div class="table-wrap"><table class="print-table" style="width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums"><thead><tr><th>Dozer</th><th>Hectares covered</th><th>Only this dozer (ha)</th><th>Shared with another dozer (ha)</th><th>Uploaded before clean-up (ha)</th></tr></thead><tbody>
 ${c.dozers.map(d => `<tr><td>${colors[d.equipment] ? `<span style="display:inline-block;width:.8rem;height:.8rem;border-radius:2px;margin-right:.4rem;vertical-align:middle;background:${esc(colors[d.equipment])}"></span>` : ''}${esc(d.equipment)}</td><td style="text-align:right;padding:.45rem"><strong>${f4(d.areaHa)}</strong></td><td style="text-align:right;padding:.45rem">${f4(d.exclusiveHa)}</td><td style="text-align:right;padding:.45rem">${f4(d.sharedHa)}</td><td style="text-align:right;padding:.45rem">${f4(d.uploadedHa)}</td></tr>`).join('')}
 <tr><td><strong>Combined (no double counting)</strong></td><td style="text-align:right;padding:.45rem"><strong>${f4(c.totalHa)}</strong></td><td style="text-align:right;padding:.45rem">${f4(c.totalHa - c.sharedHa)}</td><td style="text-align:right;padding:.45rem">${f4(c.sharedHa)}</td><td style="text-align:right;padding:.45rem">${f4(c.uploadedHa)}</td></tr>
 </tbody></table></div>
 ${c.groups.length > 1 ? `<p>By site: ${c.groups.map(g => `${esc(g.project)} ${f4(g.areaHa)} ha`).join(' · ')}</p>` : ''}
 <p>Each dozer's figure is the ground inside its own uploaded outlines, with duplicates and its own overlaps counted once. Ground shared by two or more dozers appears in each of their figures but only once in the combined total, so do not add the dozer rows together. Polygons and GPS tracks that close on themselves (start and end within 30 m) are measured${c.openTracks ? `; ${c.openTracks} open track(s) enclose no area and are not counted` : ''}${c.points ? `; ${c.points} point marker(s) are ignored` : ''}. Areas are measured on a local flat projection of each site (within about 0.5% of the area stated in the files themselves).</p></section>`;
}
