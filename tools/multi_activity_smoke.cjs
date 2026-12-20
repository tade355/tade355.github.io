// Synthetic offline UI test: no credentials or production writes.
const fs=require('fs'),path=require('path'),http=require('http'),assert=require('node:assert/strict');
const {chromium}=require('playwright-core');const ROOT=path.resolve(__dirname,'..');
(async()=>{
 const server=http.createServer((req,res)=>{
  if(req.url==='/test.html'){res.setHeader('Content-Type','text/html');return res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/erp/css/style.css"><main id="root" style="padding:16px"></main><div id="modalRoot"></div>');}
  const file=path.join(ROOT,decodeURIComponent(req.url.split('?')[0]));if(!file.startsWith(ROOT)||!fs.existsSync(file)){res.writeHead(404);return res.end();}
  res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/plain');fs.createReadStream(file).pipe(res);
 });await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
 try{for(const tier of ['Admin','Supervisor'])for(const width of [1400,400]){
  const context=await browser.newContext({viewport:{width,height:1000}});const errors=[];
  await context.route('**/*.supabase.co/**',r=>r.fulfill({status:200,contentType:'application/json',body:'[]'}));
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/test.html`);
  await page.evaluate(async tier=>{
   const userId=tier==='Admin'?'EMP-26':'EMP-6';
   const {store}=await import('/erp/js/store.js');const state=store.all();
   Object.assign(state,{employees:[{id:userId,name:'Test manager',status:'Active',accessTier:tier,role:tier==='Admin'?'COO':'Site Manager',assignedProject:'REX Forestry Project - Kangidi'}],projects:[{name:'REX Forestry Project - Kangidi',status:'Active'}],
    inventory:[{name:'Test dozer',category:'Heavy Equipment',ownership:'Company',currentProject:'REX Forestry Project - Kangidi'}],operations:[{id:'previous',date:'2026-12-10',siteName:'REX Forestry Project - Kangidi',equipment:'Test dozer',operatorId:userId,supervisorId:userId,operationType:'Phase 1',closingDiesel:80,dieselSafeguardVersion:1}],customers:[],dieselSiteDistributions:[]});
   store.dieselSafeguardsAvailable=async()=>true;store.multiActivityReportsAvailable=async()=>true;
   (await import('/erp/js/session.js')).setCurrentEmployeeId(userId);
   (await import('/erp/js/ui.js')).initModalRoot();
   (await import('/erp/js/views/operations.js')).renderOperations(document.querySelector('#root'));
  },tier);
  await page.getByRole('button',{name:'+ Log Daily Report',exact:true}).click();
  await page.getByLabel('Closing tank reading (L)').waitFor();

  await page.locator('input[name="date"]').fill('2026-12-12');
  await page.locator('input[name="hoursWorked"]').fill('8');
  await page.locator('input[name="dieselSupplied"]').fill('350');
  await page.getByRole('button',{name:'+ Add activity',exact:true}).click();
  await page.locator('.activity-report-card select').nth(0).selectOption('Trekking');
  await page.locator('input[name="activityHours"]').nth(0).fill('3');
  await page.locator('.activity-report-card select').nth(1).selectOption('Phase 1');
  await page.locator('input[name="activityHours"]').nth(1).fill('5');
  await page.locator('input[name="activityQuantity"]').fill('1.2');
  assert.equal(await page.getByTestId('expected-diesel-closing').innerText(),'-105.0 L');
  assert.equal(await page.locator('input[name="fuelUsed"]').inputValue(),'185.0');
  await page.locator('input[name="measuredClosingDiesel"]').fill('245');
  await page.locator('input[name="dieselMeasurementNote"]').fill('Reported supply is awaiting site confirmation.');
  await page.evaluate(async()=>{const {store}=await import('/erp/js/store.js');store.saveActivityReport=async(group,entries,previous)=>{window.saved={group,entries,previous};};});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false,'phone form overflow');
  await page.getByRole('button',{name:'Log Report',exact:true}).click();
  const saved=await page.evaluate(()=>window.saved);
  assert.equal(saved.entries.length,2);assert.equal(saved.entries.reduce((s,r)=>s+r.hoursWorked,0),8);
  assert.equal(saved.entries.reduce((s,r)=>s+r.fuelUsed,0),185);
  assert.equal(saved.entries.reduce((s,r)=>s+r.managerDieselSupplied,0),350);
  assert.equal(saved.entries[0].measuredClosingDiesel,null);assert.equal(saved.entries[1].measuredClosingDiesel,245);
  await page.evaluate(async()=>{
    const {store}=await import('/erp/js/store.js');
    store.all().operations.push(...window.saved.entries.map((r,i)=>({...r,id:'ACT-'+i,updatedAt:'2026-12-12T12:00:00Z'})));
    await (await import('/erp/js/views/operations.js')).openProjectOperationReport({project:'REX Forestry Project - Kangidi',date:'2026-12-12',reportId:'ACT-1'});
  });
  assert.equal(await page.locator('.activity-report-card').count(),2,'editing either line opens the full report');
  assert.equal(await page.locator('input[name="hoursWorked"]').inputValue(),'8');
  assert.equal(await page.locator('input[name="activityHours"]').nth(0).inputValue(),'3');
  assert.equal(await page.locator('input[name="activityHours"]').nth(1).inputValue(),'5');
  assert.equal(await page.locator('input[name="fuelUsed"]').inputValue(),'185.0','edit excludes its own activities from diesel history');
  assert.deepEqual(errors,[]);await context.close();console.log(`PASS: multi-activity total, diesel, one supply, one measured tank and phone layout for ${tier} at ${width}px.`);
 }}finally{await browser.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
