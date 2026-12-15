// Controlled slow-table test. Local browser and synthetic Supabase responses only.
const fs=require('fs'),path=require('path'),http=require('http'),assert=require('node:assert/strict');const {chromium}=require('playwright-core'),root=path.resolve(__dirname,'..');
const cp=require('child_process'),gitRoot=fs.existsSync(path.join(root,'.git'))?root:path.join(root,'smoke-tmp/repo-history');
const before=Object.fromEntries(['erp/js/main.js','erp/js/store.js','erp/js/router.js','erp/js/views/home.js'].map(p=>[p,cp.execFileSync('git',['show','3538271285b512b83cc0f314bd8bfa9d567c1e50:'+p],{cwd:gitRoot,encoding:'utf8'})]));
const session={access_token:'test-only-token',refresh_token:'test-only-refresh',token_type:'bearer',expires_in:3600,expires_at:Math.floor(Date.now()/1000)+3600,user:{id:'00000000-0000-4000-8000-000000000001',aud:'authenticated',role:'authenticated',email:'synthetic@example.invalid',app_metadata:{provider:'email'},user_metadata:{},created_at:'2026-01-01T00:00:00Z'}};
(async()=>{const server=http.createServer((req,res)=>{let url=req.url.split('?')[0],old=url.startsWith('/before/');if(old)url=url.slice('/before'.length);const f=path.resolve(root,'.'+url);if(!f.startsWith(root+path.sep)||!fs.existsSync(f)){res.writeHead(404);return res.end();}const type=f.endsWith('.js')?'text/javascript':f.endsWith('.css')?'text/css':f.endsWith('.html')?'text/html':'text/plain';res.setHeader('Content-Type',type+'; charset=utf-8');const key=path.relative(root,f).replaceAll(path.sep,'/');if(old&&before[key])return res.end(before[key]);fs.createReadStream(f).pipe(res);});await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH}),base='http://127.0.0.1:'+server.address().port;
async function scenario({old=false,width=390,fail=false,signedOut=false}){
 const ctx=await browser.newContext({viewport:{width,height:950}}),queries=[];let budgetDone=false;
 if(!signedOut)await ctx.addInitScript(s=>localStorage.setItem('sb-ydjutniskysecomvgrwi-auth-token',JSON.stringify(s)),session);
 await ctx.route('**/fonts.googleapis.com/**',r=>r.abort());await ctx.route('**/fonts.gstatic.com/**',r=>r.abort());
 await ctx.route('**/*.supabase.co/**',async route=>{const req=route.request(),name=new URL(req.url()).pathname.split('/').pop();queries.push(name);let data=[];
  if(name==='fund_requests'){await new Promise(r=>setTimeout(r,4000));budgetDone=true;if(fail)return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({message:'Synthetic slow table unavailable'})});}
  if(name==='user')data=session.user;
  if(name==='employees')data=[{id:'EMP-26',auth_user_id:session.user.id,name:'Synthetic COO',status:'Active',access_tier:'Admin',role:'Chief Operating Officer',is_owner:true}];
  if(name==='erp_field_reference_data')data=null;
  if(name==='projects')data=[{id:'PRJ-TEST',name:'Test Project',status:'Active'}];
  if(name==='fund_requests')data=[{id:'FR-TEST',date:'2026-12-13',status:'Pending',submitted_by:'EMP-26',description:'Synthetic maintenance request',cost_head:'Maintenance',fund_request_items:[{description:'Test part',amount:1000}]}];
  if(req.method()==='HEAD')return route.fulfill({status:200,headers:{'access-control-expose-headers':'content-range','content-range':'0-0/0'},body:''});
  return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(data)});
 });
 const page=await ctx.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));const started=Date.now();await page.goto(base+(old?'/before':'')+'/erp/index.html#/home',{waitUntil:'domcontentloaded'});
 async function go(path){if(width<700)await page.locator('#menuToggle').click();await page.locator('#sidebarNav a[href="#/'+path+'"]').click();}
 if(signedOut){await page.locator('#userGate input[name=username]').waitFor();assert.equal(queries.includes('fund_requests'),false);
  await page.evaluate(async()=>{const {store}=await import('/erp/js/store.js'),original=store.loadAllCollections;try{let calls=0,release;store.loadAllCollections=()=>{calls++;return new Promise(r=>release=r);};const a=store.refreshAll(),b=store.refreshAll();if(a!==b||store.whenReady()!==a||calls!==1||!store.isLoading())throw Error('Readiness must share the active refresh');release();await a;if(store.isLoading())throw Error('Readiness did not settle');let failures=0;store.loadAllCollections=async()=>{failures++;throw Error('Synthetic offline');};await store.refreshAll().catch(()=>{});await store.refreshAll().catch(()=>{});if(failures!==2||store.isLoading())throw Error('Failed refresh must permit retry');}finally{store.loadAllCollections=original;}});
  await ctx.close();return;}
 await page.locator('#view .role-home').waitFor({timeout:15000});const homeMs=Date.now()-started;
 if(old)assert.equal(budgetDone,true,'baseline waits for the unrelated table');
 else{
  assert.equal(budgetDone,false,'verified home opens before the slow table');assert.match(await page.locator('.home-load-status').innerText(),/Loading/);assert.match(await page.locator('.home-overview').innerText(),/—/,'unloaded queue counts remain unknown');
  await go('fundRequests');await page.getByText('Loading records for this page…',{exact:true}).waitFor();assert.equal(await page.getByRole('heading',{name:'Fund Requests and Approvals',exact:true}).count(),0,'financial records cannot render before completeness checks');
  if(fail){await go('home');await page.locator('#view .role-home').waitFor();await page.waitForFunction(async()=>!(await import('/erp/js/store.js')).store.isLoading());assert.equal(await page.locator('#view .role-home').count(),1,'stale pending navigation cannot replace home');await go('fundRequests');await page.locator('#view [role=alert]').waitFor();assert.match(await page.locator('#view [role=alert]').innerText(),/fundRequests/);}
  else{await page.getByRole('heading',{name:'Fund Requests and Approvals',exact:true}).waitFor({timeout:10000});await go('home');await page.locator('#view .role-home').waitFor();assert.doesNotMatch(await page.locator('.home-load-status').innerText(),/Loading your project/);}
  assert.equal(queries.filter(x=>x==='employees').length,1,'authenticated employee snapshot is not fetched twice');
 }
 assert.deepEqual(errors,[]);await ctx.close();return homeMs;
}
try{const baseline=await scenario({old:true});for(const width of [390,1440]){const updated=await scenario({width});assert.ok(updated<baseline*.75,'home meaningfully improves under a controlled slow-table response');console.log(JSON.stringify({width,slowTableMs:4000,beforeHomeMs:baseline,afterHomeMs:updated}));}await scenario({fail:true});await scenario({signedOut:true});console.log('PASS: early authenticated home, safe financial loading, failure guard, navigation race, one identity fetch and signed-out isolation.');}finally{await browser.close();server.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
