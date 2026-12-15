// Real app boot, synthetic sessions/data only. Slow unrelated attachments must
// not delay work pages; required failures must not produce plausible balances.
const fs=require('fs'),path=require('path'),http=require('http'),cp=require('child_process'),assert=require('assert/strict');
const {chromium}=require('playwright-core'),root=path.resolve(__dirname,'..'),history=path.join(root,'smoke-tmp/repo-history');
const baseline='eff961a',old=Object.fromEntries(['main.js','store.js','router.js','views/home.js'].map(p=>['erp/js/'+p,cp.execFileSync('git',['-C',history,'show',baseline+':erp/js/'+p],{encoding:'utf8',maxBuffer:2e6})]));
const uid='00000000-0000-4000-8000-000000000001',session={access_token:'synthetic-only',refresh_token:'synthetic-refresh',token_type:'bearer',expires_in:3600,expires_at:Math.floor(Date.now()/1000)+3600,user:{id:uid,aud:'authenticated',role:'authenticated',email:'test@example.invalid',app_metadata:{provider:'email'},user_metadata:{},created_at:'2026-01-01T00:00:00Z'}};
const ops=Array.from({length:2001},(_,i)=>({id:'TEST-'+i,date:'2026-12-14',equipment:'Test Dozer',operator_id:'TEST-OP',site_name:'Test Site',hours_worked:1,operation_type:'Phase 1',quantity:0.1,work_type:'Office',notes:'Synthetic work',attachments:[]}));
(async()=>{
 const server=http.createServer((req,res)=>{let url=req.url.split('?')[0],before=url.startsWith('/before/');if(before)url=url.slice(7);let file=path.resolve(root,'.'+url);if(!file.startsWith(root+path.sep)||!fs.existsSync(file)){res.writeHead(404);return res.end();}res.setHeader('Content-Type',url.endsWith('.js')?'text/javascript':url.endsWith('.css')?'text/css':'text/html');const key=path.relative(root,file).split(path.sep).join('/');res.end(before&&old[key]?old[key]:fs.readFileSync(file));});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH}),base='http://127.0.0.1:'+server.address().port;
 async function run({width=390,before=false,fail=false}={}){
  const ctx=await browser.newContext({viewport:{width,height:950},acceptDownloads:true});let failed=fail;
  await ctx.addInitScript(s=>localStorage.setItem('sb-ydjutniskysecomvgrwi-auth-token',JSON.stringify(s)),session);
  const requests=[],errors=[];
  await ctx.route('**/fonts.*google*/*',r=>r.abort());
  await ctx.route('**/*.supabase.co/**',async route=>{
   const req=route.request(),name=new URL(req.url()).pathname.split('/').pop();requests.push(name);let data=[];
   if(name==='user')data=session.user;
   if(['training_programs','notice_board_posts','budgets'].includes(name)){await new Promise(r=>setTimeout(r,3000));if(name!=='budgets')data=[{id:'ATTACHMENT-TEST',attachments:[{name:'Synthetic attachment',data:'data:application/pdf;base64,'+'A'.repeat(2400000)}]}];}
   if(name==='fund_requests'){await new Promise(r=>setTimeout(r,350));if(failed)return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({message:'Synthetic required records unavailable'})});data=[{id:'FR-TEST',date:'2026-12-14',status:'Pending',submitted_by:'EMP-26',description:'Test request',cost_head:'Maintenance',fund_request_items:[{description:'Test part',amount:1000}]}];}
   if(name==='employees')data=[{id:'EMP-26',auth_user_id:uid,name:'Test COO',status:'Active',access_tier:'Admin',role:'Chief Operating Officer',is_owner:true}];
   if(name==='erp_field_reference_data'||name==='erp_machine_operational_data')data=null;
   if(name==='projects')data=[{id:'P-TEST',name:'Test Site',status:'Active'}];
   if(name==='inventory')data=[{id:'I-TEST',name:'Test Dozer',ownership:'Owned',current_project:'Test Site',status:'Active'}];
   if(name==='operations'){const url=new URL(req.url()),range=req.headers().range||'0-999',start=Number(url.searchParams.get('offset')||range.split('-')[0]),limit=Number(url.searchParams.get('limit')||1000);data=ops.slice(start,start+limit);}
   if(req.method()==='HEAD')return route.fulfill({status:200,headers:{'content-range':'0-0/0'},body:''});
   return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(data)});
  });
  const page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{window.maxEventLag=0;let last=performance.now();setInterval(()=>{const now=performance.now();window.maxEventLag=Math.max(window.maxEventLag,now-last-50);last=now;},50);});
  const started=Date.now();await page.goto(base+(before?'/before':'')+'/erp/index.html#/home',{waitUntil:'domcontentloaded'});await page.locator('#view .role-home').waitFor({timeout:20000});const homeMs=Date.now()-started;
  const go=async path=>{await page.evaluate(path=>location.hash='#/'+path,path);};
  if(before){await go('fundRequests');await page.getByRole('heading',{name:'Fund Requests and Approvals',exact:true}).waitFor();const result={homeMs,requestMs:Date.now()-started};await ctx.close();return result;}
  await go('fundRequests');
  if(fail){await page.locator('#view [role=alert]').waitFor();assert.match(await page.locator('#view [role=alert]').innerText(),/fundRequests|unavailable/i);assert.equal(await page.getByRole('heading',{name:'Fund Requests and Approvals',exact:true}).count(),0);failed=false;if(width<700)await page.locator('#menuToggle').click();await page.locator('#refreshDataBtn').click();}
  await page.getByRole('heading',{name:'Fund Requests and Approvals',exact:true}).waitFor({timeout:12000});const requestMs=Date.now()-started;
  for(const name of ['training_programs','notice_board_posts','budgets'])assert.ok(!requests.includes(name),'unrelated '+name+' loaded');
  await go('operations');await page.getByRole('heading',{name:'Daily Land Clearing Operations',exact:true}).waitFor();
  assert.equal(await page.evaluate(async()=>(await import('/erp/js/store.js')).store.get('operations').length),2001,'all server pages loaded');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'page overflow');
  const incomplete=await page.evaluate(async()=>{try{(await import('/erp/js/store.js')).store.exportSnapshot();return false;}catch{return true;}});assert.equal(incomplete,true,'partial global backup must remain blocked');
  await go('home');await page.locator('#view .role-home').waitFor();await go('fundRequests');await go('operations');await page.getByRole('heading',{name:'Daily Land Clearing Operations',exact:true}).waitFor();assert.equal(await page.locator('#view .role-home').count(),0,'stale navigation cannot replace current page');
  // Complete backup intentionally fetches everything, including slow content.
  await go('backup');await page.getByRole('heading',{name:'Backup & Data',exact:true}).waitFor({timeout:20000});
  const counts=await page.evaluate(async()=>{const data=JSON.parse((await import('/erp/js/store.js')).store.exportSnapshot());return {operations:data.operations.length,training:data.trainingPrograms.length,notices:data.noticeBoardPosts.length};});assert.deepEqual(counts,{operations:2001,training:1,notices:1});
  assert.deepEqual(errors,[]);const lag=await page.evaluate(()=>window.maxEventLag);const result={width,homeMs,requestMs,maxEventLagMs:Math.round(lag),completeOperations:counts.operations};await ctx.close();return result;
 }
 try{const oldResult=await run({before:true});console.log('BASELINE '+JSON.stringify(oldResult));for(const width of [390,1440]){const result=await run({width});assert.ok(result.requestMs<oldResult.requestMs*0.8,'page must open materially faster than the global barrier');console.log('IMPROVED '+JSON.stringify(result));}await run({fail:true});console.log('PASS required-record failure and retry, unrelated attachment isolation, full 2001-row history, complete backup and navigation races.');}
 finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
