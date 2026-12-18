const fs=require('fs'),path=require('path'),http=require('http'),assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
(async()=>{
 const server=http.createServer((req,res)=>{const file=path.join(root,req.url.split('?')[0]);if(!fs.existsSync(file)){res.writeHead(404);return res.end();}res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':'text/css');fs.createReadStream(file).pipe(res);});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const base=`http://127.0.0.1:${server.address().port}`;
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
 try {for(const width of [390,1440])for(const theme of ['light','dark']){
  const context=await browser.newContext({viewport:{width,height:850}}),page=await context.newPage();
  await page.goto(base+'/erp/js/dailyWelcome.js');
  await page.setContent(`<link rel="stylesheet" href="${base}/erp/css/style.css"><div class="app-main"><main id="view"><input id="work" value="Keep this draft"></main></div>`);
  await page.evaluate(t=>document.documentElement.setAttribute('data-theme',t),theme);
  await page.locator('#work').focus();
  const result=await page.evaluate(async(base)=>{
   const m=await import(base+'/erp/js/dailyWelcome.js');const user={id:'welcome-test',name:'Joshua Paul'};const now=new Date('2026-12-18T08:00:00Z');
   const first=m.showDailyWelcome(user,{now});const again=m.showDailyWelcome(user,{now});return {first,again,focus:document.activeElement.id};
  },base);
  assert.deepEqual(result,{first:true,again:false,focus:'work'});
  assert.equal(await page.locator('#dailyWelcome').count(),1);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.screenshot({path:path.join(root,'..',`welcome-${width}-${theme}.png`)});
  await page.getByRole('button',{name:'Dismiss daily encouragement'}).click();
  assert.equal(await page.locator('#dailyWelcome').count(),0);
  const outcomes=await page.evaluate(async(base)=>{
   const m=await import(base+'/erp/js/dailyWelcome.js?reload=1');const now=new Date('2026-12-18T08:00:00Z');const u={id:'welcome-test',name:'Joshua'};
   const reload=m.showDailyWelcome(u,{now});const next=m.showDailyWelcome(u,{now:new Date('2026-12-18T23:01:00Z')});document.getElementById('dailyWelcome')?.remove();
   const other=m.showDailyWelcome({id:'another',name:'Other'},{now});document.getElementById('dailyWelcome')?.remove();
   const blocked=m.showDailyWelcome({id:'blocked'},{now,storage:{getItem(){throw Error('blocked')}}});
   return {reload,next,other,blocked,draft:document.getElementById('work').value};
  },base);
  assert.deepEqual(outcomes,{reload:false,next:true,other:true,blocked:true,draft:'Keep this draft'});
  await context.close();
 }
 console.log('Daily welcome smoke passed: phone/desktop, light/dark, dismissal, reload, Lagos rollover, accounts, blocked storage and draft preservation.');
 }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exit(1)});
