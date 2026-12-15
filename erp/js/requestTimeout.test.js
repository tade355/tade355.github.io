import test from 'node:test';import assert from 'node:assert/strict';import {requestWithTimeout} from './requestTimeout.js';
test('a hung read times out once without automatic retries',async()=>{
 let calls=0;
 const fetcher=(_url,{signal})=>{calls++;return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));};
 await assert.rejects(requestWithTimeout('/rows',{},fetcher,15),/timed out/);assert.equal(calls,1);
});
test('a mutating request is neither automatically aborted nor resubmitted',async()=>{
 let calls=0;
 const response=await requestWithTimeout('/rest/v1/rpc/save_record_checked',{method:'POST'},async(_url,init)=>{calls++;assert.equal(init.signal,undefined);await new Promise(r=>setTimeout(r,20));return 'saved';},1);
 assert.equal(response,'saved');assert.equal(calls,1);
});
test('caller cancellation propagates and successful requests retain the response',async()=>{
 const c=new AbortController();
 const p=requestWithTimeout('/rows',{signal:c.signal},(_,{signal})=>new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true})),1000);
 c.abort(new Error('Cancelled'));await assert.rejects(p,/Cancelled/);
 const response={status:200};assert.equal(await requestWithTimeout('/rows',{},async()=>response,1000),response);
});
