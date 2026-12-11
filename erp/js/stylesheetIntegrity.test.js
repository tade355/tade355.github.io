import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('shared stylesheet retains table, tab, badge and action-control styles', () => {
  const css = readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /tokens truncated|original token count|<<<<<<<|>>>>>>>/i);
  for (const selector of ['.table-sort', '.data-table', '.icon-btn', '.pill', '.tab-btn.active']) {
    assert.ok(css.includes(selector), `Missing shared component style: ${selector}`);
  }
});
