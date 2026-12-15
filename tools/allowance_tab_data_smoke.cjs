// (Also: recording a second identical payment by hand asks, then keeps both.)
// Operator Allowance tab opened with no other page having loaded payments: the history must
// still fill, and deleting a payment updates it in place with a visible confirmation.
// Local browser and synthetic Supabase responses only.
const fs=require('fs'),path=require('path'),http=require('http'),assert=require('node:assert/strict');
const {chromium}=require('playwright-core'),root=path.resolve(__dirname,'..');
const session={access_token:'test-only-token',refresh_token:'test-only-refresh',token_type:'bearer',expires_in:3600,expires_at:Math.floor(Date.now()/1000)+3600,user:{id:'00000000-0000-4000-8000-000000000001',aud:'authenticated',role:'authenticated',email:'synthetic@example.invalid',app_metadata:{provider:'email'},user_metadata:{},created_at:'2026-01-01T00:00:00Z'}};
(async()=>{
 const server=http.createServer((req,res)=>{const f=path.resolve(root,'.'+req.url.split('?')[0]);if(!f.startsWith(root+path.sep)||!fs.existsSync(f)){res.writeHead(404);return res.end();}
  res.setHeader('Content-Type',(f.endsWith('.js')?'text/javascript':f.endsWith('.css')?'text/css':f.endsWith('.html')?'text/html':'text/plain')+'; charset=utf-8');fs.createReadStream(f).pipe(res);});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']}),base='http://127.0.0.1:'+server.address().port;
 const ctx=await browser.newContext({viewport:{width:1440,height:900}});
 await ctx.addInitScript(()=>{Object.defineProperty(navigator,'connection',{value:{saveData:true}});});await ctx.addInitScript(s=>localStorage.setItem('sb-ydjutniskysecomvgrwi-auth-token',JSON.stringify(s)),session);
 await ctx.route('**/fonts.*/**',r=>r.abort());
 let expenses=[
  {id:'EXP-10',date:'2026-12-15',payee:'Paul Joshua',category:'Salary and Allowance',amount:20000,description:'Operator allowance payment — manual entry'},
  {id:'EXP-11',date:'2026-12-14',payee:'Paul Joshua',category:'Salary and Allowance',amount:10000,description:'Operator allowance payment — manual entry'},
  {id:'EXP-12',date:'2026-12-13',payee:'Paul Joshua',category:'Salary and Allowance',amount:5000,description:'Operator allowance payment — manual entry'}];
 const log=[];
 await ctx.route('**/*.supabase.co/**',route=>{const req=route.request(),u=new URL(req.url()),name=u.pathname.split('/').pop();let data=[];
  if(req.method()==='DELETE'){const id=(u.searchParams.get('id')||'').replace('eq.','');expenses=expenses.filter(e=>e.id!==id);log.push('DELETE '+id);return route.fulfill({status:204,body:''});}
  if(req.method()==='GET'&&name==='expenses')log.push('GET expenses -> '+expenses.length);
  if(name==='user')data=session.user;
  if(name==='employees')data=[{id:'EMP-26',auth_user_id:session.user.id,name:'Synthetic Admin',status:'Active',access_tier:'Admin',role:'COO',is_owner:true},{id:'OP-1',name:'Paul Joshua',status:'Active',access_tier:'Staff',role:'Operator',day_rate:30000}];
  if(name==='next_record_id')data='EXP-99';
  if(name==='save_record_checked'){log.push('SAVE '+JSON.stringify(req.postDataJSON().p_row.amount));return route.fulfill({status:200,contentType:'application/json',body:'null'});}
  if(name==='expenses')data=u.searchParams.get('id')?[]:expenses;
  if(name==='erp_field_reference_data')data=null;
  if(req.method()==='HEAD')return route.fulfill({status:200,headers:{'access-control-expose-headers':'content-range','content-range':'0-0/0'},body:''});
  return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(data)});});
 const errors=[];const page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
 await page.goto(base+'/erp/index.html#/home',{waitUntil:'domcontentloaded'});await page.locator('#view .role-home').waitFor({timeout:20000});await page.evaluate(()=>{location.hash='#/hr';});
 await page.locator('.tab-btn',{hasText:/Allowance/}).first()
 .click({timeout:20000});
 const hist=page.locator('.dd-tool:has(h3:text("Allowance payment history"))'),form=page.locator('.dd-tool:has(h3:text("Record a later"))');
 await hist.locator('tbody tr').first().waitFor({timeout:20000});
 assert.equal(await hist.locator('tbody tr').count(),3,'history fills without another page loading payments first');
 const options=await form.locator('select option').count();
 const del=hist.getByRole('button',{name:'Delete payment'});
 // Record a second identical payment by hand: it asks first, then both stay listed.
 await form.locator('.imp-row select').selectOption({label:'Paul Joshua'});await form.locator('input[type=date]').fill('2026-12-15');await form.locator('input[type=number]').fill('20000');
 let asked='';page.removeAllListeners('dialog');page.once('dialog',d=>{asked=d.message();d.dismiss();});
 await form.getByRole('button',{name:'Record payment'}).click();await page.waitForTimeout(400);
 assert.match(asked,/already recorded/);assert.equal(log.filter(l=>l.startsWith('SAVE')).length,0,'declining saves nothing');
 page.once('dialog',d=>d.accept());await form.getByRole('button',{name:'Record payment'}).click();
 await page.waitForFunction(()=>document.querySelectorAll('button[aria-label="Delete payment"]').length===4);
 assert.deepEqual(log.filter(l=>l.startsWith('SAVE')),['SAVE 20000']);
 page.on('dialog',d=>d.accept());
 await del.first().click();
 await hist.locator('tbody tr').nth(1).waitFor();await page.waitForFunction(()=>document.querySelectorAll('button[aria-label="Delete payment"]').length===3);
 assert.equal(await form.locator('select option').count(),options,'the form is not reset');
 assert.match(await page.locator('[role=status]',{hasText:/^Deleted:/}).innerText(),/Deleted: Paul Joshua, .*20,000/);
 assert.equal(log.filter(l=>l.startsWith('DELETE')).length,1);
 for(let k=0;k<3;k++){await del.first().click();await page.waitForTimeout(150);}
 await hist.getByText('No operator allowance payments recorded yet.').waitFor();
 assert.deepEqual(errors,[]);
 console.log('PASS: tab loads its own payments; delete updates in place with a confirmation; emptying the list shows the empty message.');
 await browser.close();server.close();
})().catch(e=>{console.error(e);process.exit(1);});
