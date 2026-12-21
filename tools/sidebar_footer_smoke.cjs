// Synthetic sessions only. No production login, financial data or writes.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {chromium}=require('playwright-core'),root=path.resolve(__dirname,'..');
const uid='00000000-0000-0000-0000-000000000001';
const server=http.createServer((req,res)=>{let p=decodeURIComponent(req.url.split('?')[0]);if(p.endsWith('/'))p+='index.html';const file=path.resolve(root,'.'+p);if(!file.startsWith(root+path.sep)||!fs.existsSync(file)){res.writeHead(404);return res.end()}res.setHeader('Content-Type',file.endsWith('.html')?'text/html':file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.png')?'image/png':'text/plain');fs.createReadStream(file).pipe(res)});
(async()=>{await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});try{
 for(const width of [320,390,1440])for(const tier of ['Admin','Supervisor','Staff','Accounts']){
  const ctx=await browser.newContext({viewport:{width,height:800},colorScheme:'dark'}),page=await ctx.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  const writes=[];let failRefresh=false;
  await ctx.route('https://fonts.googleapis.com/**',r=>r.abort());
  await ctx.route('**/*.supabase.co/**',async r=>{const req=r.request(),url=new URL(req.url());const send=(status,body)=>r.fulfill({status,contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify(body)});
   if(req.method()==='OPTIONS')return r.fulfill({status:204,headers:{'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'*'}});
   if(url.pathname.startsWith('/auth/v1/token'))return send(200,{access_token:'x.y.z',token_type:'bearer',expires_in:3600,refresh_token:'r',user:{id:uid,aud:'authenticated',email:'test@example.invalid'}});
   if(url.pathname.startsWith('/auth/v1/'))return send(200,{});
   if(url.pathname.includes('/rpc/'))return send(200,null);
   if(req.method()!=='GET'){writes.push(url.pathname);return send(201,[])}
   if(failRefresh&&url.pathname.endsWith('/employees'))return send(503,{message:'Synthetic unavailable data'});
   if(url.pathname.endsWith('/employees'))return send(200,[{id:tier==='Admin'?'EMP-26':'TEST',name:'Test Person With A Long Full Name',access_tier:tier,status:'Active',auth_user_id:uid,is_owner:tier==='Admin'}]);
   return send(200,[]);
  });
  await page.addInitScript(()=>{window.geoCalls=0;Object.defineProperty(navigator,'geolocation',{configurable:true,value:{getCurrentPosition:success=>{window.geoCalls++;success({coords:{latitude:6.42,longitude:5.62}})}}})});
  await page.goto('http://127.0.0.1:'+server.address().port+'/erp/');
  await page.fill('input[name=username]','test');await page.fill('input[name=password]','synthetic');await page.click('button[type=submit]');
  await page.locator('#sidebarAccount').waitFor({state:'attached',timeout:20000});
  await page.locator('#sidebarUsageNotice .usage-notice').waitFor({state:'attached'});
  await page.getByRole('button',{name:'Continue to ERP',exact:true}).click({timeout:1200}).catch(()=>{});
  if(width<1000)await page.locator('#menuToggle').click();
  assert.ok(await page.locator('#sidebar').evaluate(e=>e.classList.contains('open')||getComputedStyle(e).position==='sticky'));
  const footer=page.locator('.sidebar-footer');assert.ok(await footer.evaluate(e=>e.getBoundingClientRect().height<220));
  assert.equal(await page.evaluate(()=>window.geoCalls),0);
  assert.equal(await footer.getByText('ERP visits and activity are logged.',{exact:false}).isVisible(),false);
  assert.equal(await footer.getByText('Company website (LinkedIn)',{exact:true}).isVisible(),false);
  assert.equal(await page.getByRole('button',{name:/^Notifications(?:,|$)/}).count(),1);
  const adminCount=await page.locator('#sidebarAdminTools').count();assert.equal(adminCount,['Admin','Accounts'].includes(tier)?1:0);
  if(adminCount){await page.locator('#sidebarAdminTools > summary').click();assert.ok(await page.locator('#sidebarAdminToolsPanel').isVisible());const labels=await page.locator('#sidebarAdminToolsPanel a').allTextContents();assert.equal(labels.includes('Backup & Data'),tier==='Admin');assert.ok(labels.includes('Operator Allowance Review'));}
  await page.locator('#sidebarSettings > summary').click();
  if(adminCount)assert.equal(await page.locator('#sidebarAdminTools').evaluate(e=>e.open),false);
  assert.ok(await page.locator('#themeSwitch').isVisible());
  for(const theme of ['light','dark','system']){await page.locator(`[data-theme-choice=${theme}]`).click();assert.equal(await page.evaluate(()=>document.documentElement.getAttribute('data-theme')),theme==='system'?null:theme);assert.equal(await page.locator(`[data-theme-choice=${theme}]`).evaluate(e=>e.classList.contains('active')),true);}
  assert.equal(await page.evaluate(()=>window.geoCalls),0);
  await page.getByRole('button',{name:'Share approximate location',exact:true}).click();assert.equal(await page.evaluate(()=>window.geoCalls),1);await page.getByRole('button',{name:'Approximate location shared',exact:true}).waitFor();
  let rect=await page.locator('#sidebarSettingsPanel').boundingBox();assert.ok(rect.x>=0&&rect.y>=0&&rect.x+rect.width<=width+1,JSON.stringify(rect));
  assert.ok(await page.locator('#sidebarSettingsPanel').evaluate(e=>e.scrollWidth<=e.clientWidth+1));
  await page.keyboard.press('Escape');assert.equal(await page.locator('#sidebarSettings').evaluate(e=>e.open),false);assert.equal(await page.locator('#sidebarSettings > summary').evaluate(e=>e===document.activeElement),true);
  await page.locator('#sidebarAccount > summary').focus();await page.keyboard.press('Enter');await page.getByRole('button',{name:'Change Password',exact:true}).click();await page.getByRole('heading',{name:'Change Password',exact:true}).waitFor();assert.equal(await page.locator('#sidebarAccount').evaluate(e=>e.open),false);await page.locator('#modalRoot .modal-close').click();
  await page.getByRole('button',{name:'Refresh Data',exact:true}).click();await page.waitForFunction(()=>document.getElementById('sidebarSyncStatus').textContent.startsWith('Updated '));assert.equal(await page.getByRole('button',{name:'Refresh Data',exact:true}).isEnabled(),true);
  failRefresh=true;await page.getByRole('button',{name:'Refresh Data',exact:true}).click();await page.waitForFunction(()=>/unavailable|failed/.test(document.getElementById('sidebarSyncStatus').textContent));assert.equal(await page.getByRole('button',{name:'Refresh Data',exact:true}).isEnabled(),true);
  failRefresh=false;
  if(width===390&&tier==='Admin')await footer.screenshot({path:path.join(root,'..','footer-phone.png')});
  await page.locator('#sidebarSettings > summary').click();await page.mouse.click(width-5,10);assert.equal(await page.locator('#sidebarSettings').evaluate(e=>e.open),false);
  if(width===1440&&tier==='Admin'){await page.locator('#sidebarSettings > summary').click();await page.locator('#sidebar').screenshot({path:path.join(root,'..','footer-desktop-settings.png')});}
  assert.ok(writes.every(p=>/\/(erp_presence|erp_user_presence|erp_message_presence|erp_push_subscriptions|employees|erp_notifications|staff_action_items)$/.test(p)),JSON.stringify(writes));assert.deepEqual(errors,[]);console.log(`Footer passed: ${tier} at ${width}px`);await ctx.close();
 }
 console.log('Passed: phone/desktop roles, themes, optional location, menu keyboard/focus, permitted links, refresh success/failure and zero financial writes.');
}finally{await browser.close();server.close()}})().catch(e=>{console.error(e);process.exitCode=1;server.close()});
