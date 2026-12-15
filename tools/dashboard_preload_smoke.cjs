// After Home has its data, the Dashboard's tables load in the background for an
// Admin, so opening the Dashboard needs no long wait; a Staff user preloads nothing.
// Local browser and synthetic Supabase responses only.
const fs=require('fs'),path=require('path'),http=require('http'),assert=require('node:assert/strict');
const {chromium}=require('playwright-core'),root=path.resolve(__dirname,'..');
const session={access_token:'test-only-token',refresh_token:'test-only-refresh',token_type:'bearer',expires_in:3600,expires_at:Math.floor(Date.now()/1000)+3600,user:{id:'00000000-0000-4000-8000-000000000001',aud:'authenticated',role:'authenticated',email:'synthetic@example.invalid',app_metadata:{provider:'email'},user_metadata:{},created_at:'2026-01-01T00:00:00Z'}};
(async()=>{
 const server=http.createServer((req,res)=>{const f=path.resolve(root,'.'+req.url.split('?')[0]);if(!f.startsWith(root+path.sep)||!fs.existsSync(f)){res.writeHead(404);return res.end();}
  res.setHeader('Content-Type',(f.endsWith('.js')?'text/javascript':f.endsWith('.css')?'text/css':f.endsWith('.html')?'text/html':'text/plain')+'; charset=utf-8');fs.createReadStream(f).pipe(res);});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']}),base='http://127.0.0.1:'+server.address().port;
 async function run(tier){
  const ctx=await browser.newContext({viewport:{width:1440,height:900}}),queries=[];
  await ctx.addInitScript(s=>localStorage.setItem('sb-ydjutniskysecomvgrwi-auth-token',JSON.stringify(s)),session);
  await ctx.route('**/fonts.*/**',r=>r.abort());
  await ctx.route('**/*.supabase.co/**',route=>{const req=route.request(),name=new URL(req.url()).pathname.split('/').pop();queries.push(name);let data=[];
   if(name==='user')data=session.user;
   if(name==='employees')data=[{id:'EMP-26',auth_user_id:session.user.id,name:'Synthetic User',status:'Active',access_tier:tier,role:tier==='Admin'?'Chief Operating Officer':'Operator',is_owner:tier==='Admin'}];
   if(name==='erp_field_reference_data')data=null;
   if(req.method()==='HEAD')return route.fulfill({status:200,headers:{'access-control-expose-headers':'content-range','content-range':'0-0/0'},body:''});
   return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(data)});});
  const page=await ctx.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base+'/erp/index.html#/home',{waitUntil:'domcontentloaded'});await page.locator('#view .role-home').waitFor({timeout:15000});
  await page.waitForTimeout(4500);
  // Tables only the Dashboard needs (not Home).
  const dashboardOnly=['invoices','loans','purchase_orders','diesel_receipts','dozer_payroll_runs'].filter(t=>queries.includes(t));
  assert.deepEqual(errors,[]);await ctx.close();return dashboardOnly;
 }
 try{
  const admin=await run('Admin');assert.equal(admin.length,5,'Admin: Dashboard tables preloaded after Home ('+admin+')');
  const staff=await run('Staff');assert.deepEqual(staff,[],'Staff: nothing extra is preloaded');
  console.log('PASS: Admin preloads the Dashboard tables after Home; Staff preloads nothing.');
 }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
