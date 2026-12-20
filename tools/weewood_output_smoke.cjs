// Synthetic data only. Verify the real dashboard and its downloaded HTML.
const fs=require('fs'),path=require('path'),http=require('http'),assert=require('node:assert/strict');
const {chromium}=require('playwright-core'),root=path.resolve(__dirname,'..');
(async()=>{
 const server=http.createServer((req,res)=>{
  const url=req.url.split('?')[0];
  if(url==='/test.html'){res.setHeader('Content-Type','text/html');return res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/erp/css/style.css"><main id="root" style="padding:16px"></main><div id="modalRoot"></div><div id="printArea"></div>');}
  const file=path.resolve(root,'.'+url);if(!file.startsWith(root+path.sep)||!fs.existsSync(file)){res.writeHead(404);return res.end();}
  res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/plain');fs.createReadStream(file).pipe(res);
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
 try{for(const width of [390,1440]){
  const ctx=await browser.newContext({viewport:{width,height:1000}});await ctx.route('**/*.supabase.co/**',r=>r.fulfill({status:200,contentType:'application/json',body:'[]'}));
  const page=await ctx.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('http://127.0.0.1:'+server.address().port+'/test.html');
  await page.evaluate(async()=>{
   const P='REX Forestry Project - Kangidi';const {store}=await import('/erp/js/store.js');store.ensureCollections=async()=>{};
   Object.assign(store.all(),{employees:[{id:'ADMIN',name:'Synthetic Admin',accessTier:'Admin',status:'Active'},{id:'OP',name:'Synthetic Operator',accessTier:'Staff',status:'Active'}],
    projects:[{id:'P',name:P,status:'Active',rate:100000,rateUnit:'per Ha'}],
    inventory:['Shaibu','Muhammed','Francis','EMG-008'].map(name=>({id:name,name,category:'Heavy Equipment',currentProject:P,ownership:'Rented',fleetStatus:'Active',ownerName:name==='EMG-008'?'Other vendor':'WeeWood Ltd'})),
    operations:[['Shaibu',8,.6,'Phase 1'],['Muhammed',3,.3,'Phase 1'],['Francis',4,1.75,'Phase 2'],['EMG-008',8,1,'Phase 1']].map(([equipment,hoursWorked,quantity,operationType])=>({id:equipment,date:'2026-12-19',siteName:P,equipment,hoursWorked,quantity,operationType,operatorId:'OP',timeResumed:'08:00',timeClosed:'16:00',fuelUsed:100}))});
   (await import('/erp/js/session.js')).setCurrentEmployeeId('ADMIN');(await import('/erp/js/ui.js')).initModalRoot();
   (await import('/erp/js/views/dailyDashboard.js')).renderDailyDashboard(document.querySelector('#root'));
   const date=document.querySelector('input[type="date"]');date.value='2026-12-19';date.dispatchEvent(new Event('change',{bubbles:true}));
  });
  const text=await page.locator('#root').innerText();assert.match(text,/WeeWood D7-equivalent/);assert.match(text,/Phase 2: 3.5 ha/);
  for(const [name,exp,pct]of [['Shaibu','1.00','60.0%'],['Muhammed','0.38','80.0%'],['Francis','1.75','100.0%'],['EMG-008','1.30','76.9%']]){
   const row=page.locator('.dd-table tbody tr').filter({has:page.getByText(name,{exact:true})}).first();
   const content=await row.textContent();assert.ok(content.includes(exp),name+' expected '+exp);assert.ok(content.includes(pct),name+' productivity '+pct);
  }
  await page.evaluate(()=>{URL.createObjectURL=b=>{window.exported=b;return 'blob:synthetic';};});
  await page.getByRole('link',{name:'Download HTML',exact:true}).click();
  const html=await page.evaluate(()=>window.exported.text());assert.match(html,/WeeWood D7-equivalent/);assert.match(html,/1\.75/);assert.match(html,/100\.0%/);
  await page.screenshot({path:path.join(root,'..','weewood-'+width+'.png'),fullPage:false});assert.deepEqual(errors,[]);await ctx.close();
  console.log('PASS '+width+': Phase 1, Phase 2, partial shifts, standard fleet, actual dashboard and HTML download.');
 }}finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
