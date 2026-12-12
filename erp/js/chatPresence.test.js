import test from 'node:test';
import assert from 'node:assert/strict';
import { createChatPresence } from './chatPresence.js';
const settle=()=>new Promise(resolve=>setImmediate(resolve));
function environment(){Object.defineProperty(globalThis,'navigator',{configurable:true,value:{onLine:true}});globalThis.document={hidden:false,hasFocus:()=>true};}
test('typing clears explicitly, contains no draft text and uses a page-specific session',async()=>{
 environment();const calls=[];const make=()=>createChatPresence({employeeId:'TEST',now:()=>100000,rpc:async(name,args)=>{calls.push({name,args});return 'available';}});
 const a=make(),b=make();try{a.typing('thread');await settle();assert.equal(calls.at(-1).args.p_typing,true);assert.equal(calls.at(-1).args.p_conversation,'thread');assert.deepEqual(Object.keys(calls.at(-1).args).sort(),['p_active','p_conversation','p_session','p_status','p_typing']);const session=calls.at(-1).args.p_session;a.clearTyping();await settle();assert.equal(calls.at(-1).args.p_typing,false);assert.equal(calls.at(-1).args.p_session,session);b.typing('thread');await settle();assert.notEqual(calls.at(-1).args.p_session,session);}finally{a.stop();b.stop();}
});
test('manual status is queued behind an in-flight heartbeat instead of being lost',async()=>{
 environment();let release;const calls=[];const client=createChatPresence({employeeId:'TEST',now:()=>100000,rpc:async(name,args)=>{calls.push(args);if(calls.length===1)await new Promise(r=>release=r);return args.p_status||'available';}});
 try{const first=client.setStatus('available');await client.setStatus('busy');release();await first;await settle();assert.equal(calls.at(-1).p_status,'busy');assert.equal(client.snapshot().status,'busy');await assert.rejects(()=>client.setStatus('invalid'));}finally{client.stop();}
});
test('offline mode never claims successful presence and keeps typing private',async()=>{
 environment();let calls=0;const client=createChatPresence({employeeId:'TEST',now:()=>100000,rpc:async()=>{calls++;return 'offline';}});
 try{navigator.onLine=false;await client.setStatus('busy');assert.equal(calls,0);assert.notEqual(client.snapshot().supported,true);navigator.onLine=true;await client.setStatus('offline');assert.equal(client.snapshot().status,'offline');}finally{client.stop();}
});
