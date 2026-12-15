import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { versionHtml } from '../../tools/version_modules.cjs';
import {createHash} from 'node:crypto';

const files = ['./js/store.js', './js/main.js', './js/views/fundRequests.js'];
const fixture = '<html><head><title>ERP</title></head><body><script type="module" src="js/main.js?release=old"></script></body></html>';
const readMap = html => JSON.parse(html.match(/<script type="importmap" id="releaseModules">([\s\S]*?)<\/script>/)[1]).imports;

test('releasing an already-versioned page replaces the entry point and every module URL', () => {
  const first = versionHtml(fixture, files, 'release-a');
  const second = versionHtml(first, files, 'release-b');
  assert.equal((second.match(/type="importmap"/g) || []).length, 1);
  assert.equal((second.match(/name="emagrims-release"/g) || []).length, 1);
  assert.match(second, /src="js\/main\.js\?release=release-b"/);
  for (const file of files) assert.equal(readMap(second)[file], `${file}?release=release-b`);
  assert.equal(versionHtml(second, files, 'release-b'), second);
  assert.ok(!second.includes('release-a'));
});

test('release refuses missing or duplicate app entries instead of silently publishing a stale map', () => {
  assert.throws(() => versionHtml('<html></html>', files, 'v1'), /exactly one/);
  assert.throws(() => versionHtml(fixture + fixture, files, 'v1'), /exactly one/);
});

test('shipped module addresses match file contents and the entry uses the same graph', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const release = html.match(/name="emagrims-release" content="([^"]+)"/)[1];
  const map = readMap(html);
  for (const [file, url] of Object.entries(map)) {
    const content=await readFile(new URL('../'+file.slice(2),import.meta.url));
    assert.equal(url,`${file}?release=${createHash('sha256').update(content).digest('hex').slice(0,16)}`,file);
  }
  assert.ok(html.includes(`src="${map['./js/main.js'].slice(2)}"`));
  assert.ok(release);
});

test('an unrelated release reuses unchanged module URLs',()=>{
 const hashes={'./js/store.js':'same','./js/main.js':'entry','./js/views/fundRequests.js':'one'};
 const first=readMap(versionHtml(fixture,files,'one',hashes));
 const second=readMap(versionHtml(fixture,files,'two',{...hashes,'./js/views/fundRequests.js':'two'}));
 assert.equal(first['./js/store.js'],second['./js/store.js']);assert.notEqual(first['./js/views/fundRequests.js'],second['./js/views/fundRequests.js']);
});
