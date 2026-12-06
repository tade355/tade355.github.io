import test from 'node:test';
import assert from 'node:assert/strict';
import { printDozerRentalStatement } from './print.js';

test('owner print caps official work and omits private work and extra fields', async () => {
  const previous={document:globalThis.document,window:globalThis.window,raf:globalThis.requestAnimationFrame,timer:globalThis.setTimeout};
  const area={innerHTML:'',querySelectorAll:()=>[]};
  globalThis.document={getElementById:()=>area,fonts:{ready:Promise.resolve()}};
  globalThis.window={print(){}};
  globalThis.requestAnimationFrame=fn=>fn();
  globalThis.setTimeout=fn=>{fn();return 0;};
  try {
    printDozerRentalStatement({equipment:'Hired test',vendor:'Owner',rate:440000,firstDate:'2026-11-01',daysPaid:0,
      workedDays:1,remainingDays:-1,credits:[],transfers:[],
      work:[{date:'2026-12-06',hoursWorked:10,workType:'Office',extraHours:2,businessHours:3},
        {date:'2026-12-06',hoursWorked:3,workType:'Business',project:'PRIVATE_SIDE_JOB'}]});
    await new Promise(resolve=>setImmediate(resolve));
    assert.match(area.innerHTML,/8\.0 hrs/);
    assert.doesNotMatch(area.innerHTML,/10\.0 hrs|PRIVATE_SIDE_JOB|businessHours|extraHours/);
  } finally {
    globalThis.document=previous.document;globalThis.window=previous.window;
    globalThis.requestAnimationFrame=previous.raf;globalThis.setTimeout=previous.timer;
  }
});
