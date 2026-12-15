import test from 'node:test';import assert from 'node:assert/strict';
import {createCollectionLoader} from './collectionLoader.js';
const tick=()=>new Promise(r=>setTimeout(r,5));
test('bounded loading shares requests and promotes a queued page ahead of background work',async()=>{
 const started=[],release={},commits=[];
 const loader=createCollectionLoader({concurrency:1,load:key=>{started.push(key);return new Promise(r=>release[key]=r);},commit:(...args)=>commits.push(args)});
 const a=loader.request('a',2),b=loader.request('b',2),c=loader.request('c',2);
 assert.equal(loader.request('c',0),c);await tick();assert.deepEqual(started,['a']);assert.equal(commits.length,0);
 release.a([1]);await a;await tick();assert.deepEqual(started,['a','c']);release.c([3]);await c;await tick();release.b([2]);await b;await tick();
 assert.equal(loader.pending,0);assert.deepEqual(commits.map(c=>c[0]),['a','c','b']);
});
test('a failed collection is reported once, leaves no stuck job and permits retry',async()=>{
 let attempts=0;const commits=[];
 const loader=createCollectionLoader({load:async()=>{if(++attempts===1)throw Error('Offline');return [1];},commit:(...args)=>commits.push(args)});
 await assert.rejects(loader.request('a'),/Offline/);await tick();assert.equal(loader.pending,0);assert.match(commits[0][2].message,/Offline/);
 assert.deepEqual(await loader.request('a'),[1]);await tick();assert.equal(attempts,2);
});
