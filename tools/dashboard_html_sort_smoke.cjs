// The downloaded dashboard's table sorting: groups sort separately, headings, cost lines and
// totals stay pinned, "−" is a real minus sign and blanks always sort last.
//   CHROMIUM_PATH=... node tools/dashboard_html_sort_smoke.cjs
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const { chromium } = require('playwright-core');
const M = '\u2212';
const td = (v) => `<td class="num">${v}</td>`;
const contribRow = (name, net, cls = '') => `<tr${cls ? ` class="${cls}"` : ''}><td>${name}</td>${td('1')}${td(net)}</tr>`;
const staffRow = (name, score) => `<tr><td>${name}</td>${td(score)}</tr>`;
const page = (tail) => `<!doctype html><body>
<table id="contrib"><thead><tr><th class="nosort">Dozer</th><th data-type="num">Hrs</th><th data-type="num">Net</th></tr></thead><tbody>
${contribRow('Shaibu', M + '85,500')}${contribRow('Onu', '+27,500')}${contribRow('Francis', '+147,125')}${contribRow('Ephraim', M + '1,563')}
${contribRow('Diesel logistics', M + '27,000', 'pin')}${contribRow('Diesel transportation', M + '26,000', 'pin')}${contribRow('Operations Profit', '227,450')}
</tbody></table>
<table id="staff"><thead><tr><th data-type="text">Name</th><th data-type="num">Score</th></tr></thead><tbody>
<tr><th colspan="2">Operators</th></tr>${staffRow('Jessie', '77.9%')}${staffRow('Onu', '\u2014 (18.0 hrs)')}${staffRow('Joshua', '90.2%')}${staffRow('Tope', '84.4%')}
<tr><th colspan="2">Supervisors</th></tr>${staffRow('Geisibi', '83.5%')}${staffRow('Godstime', '86.8%')}${staffRow('Newbie', '\u2014 (4.0 hrs)')}
</tbody></table>
<script>(function(){${tail}</script></body>`;
const names = (p, id) => p.$$eval(`#${id} tbody tr`, (rows) => rows.map((r) => r.children[0].textContent.trim()));
(async () => {
  const { SCRIPT_TAIL } = await import(pathToFileURL(path.join(__dirname, '../erp/js/dashboardHtml.js')).href);
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  const p = await (await browser.newContext()).newPage();
  const errors = []; p.on('pageerror', (e) => errors.push(e.message));
  await p.setContent(page(SCRIPT_TAIL));
  const pinned = ['Diesel logistics', 'Diesel transportation', 'Operations Profit'];
  await p.click('#contrib th:nth-child(3)'); // Net ascending: negatives first, then positives
  assert.deepEqual(await names(p, 'contrib'), ['Shaibu', 'Ephraim', 'Onu', 'Francis', ...pinned]);
  await p.click('#contrib th:nth-child(3)'); // Net descending
  assert.deepEqual(await names(p, 'contrib'), ['Francis', 'Onu', 'Ephraim', 'Shaibu', ...pinned]);
  await p.click('#staff th:nth-child(2)'); // Score ascending: operators and supervisors stay apart, blanks last
  assert.deepEqual(await names(p, 'staff'), ['Operators', 'Jessie', 'Tope', 'Joshua', 'Onu', 'Supervisors', 'Geisibi', 'Godstime', 'Newbie']);
  await p.click('#staff th:nth-child(2)'); // Score descending: blanks still last
  assert.deepEqual(await names(p, 'staff'), ['Operators', 'Joshua', 'Tope', 'Jessie', 'Onu', 'Supervisors', 'Godstime', 'Geisibi', 'Newbie']);
  await p.click('#staff th:nth-child(1)'); // Name sorts inside each group too
  assert.deepEqual(await names(p, 'staff'), ['Operators', 'Jessie', 'Joshua', 'Onu', 'Tope', 'Supervisors', 'Geisibi', 'Godstime', 'Newbie']);
  assert.deepEqual(errors, []);
  console.log('Dashboard HTML sort smoke passed: group-aware, pinned totals, minus signs, blanks last.');
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
