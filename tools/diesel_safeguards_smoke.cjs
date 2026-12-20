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
 try{for(const tier of ['Admin','Supervisor'])for(const width of [1400,400])for(const theme of ['light','dark']){
  const context=await browser.newContext({viewport:{width,height:1000}});const errors=[];
  await context.route('**/*.supabase.co/**',r=>r.fulfill({status:200,contentType:'application/json',body:'[]'}));
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/test.html`);
  await page.evaluate(theme=>{document.documentElement.dataset.theme=theme;},theme);
  await page.evaluate(async tier=>{
   const userId=tier==='Admin'?'EMP-26':'EMP-6';
   const {store}=await import('/erp/js/store.js');const state=store.all();
   Object.assign(state,{employees:[{id:userId,name:'Test manager',status:'Active',accessTier:tier,role:tier==='Admin'?'COO':'Site Manager',assignedProject:'REX Forestry Project - Kangidi'}],projects:[{name:'REX Forestry Project - Kangidi',status:'Active'}],
    inventory:[{name:'Test dozer',category:'Heavy Equipment',ownership:'Company',currentProject:'REX Forestry Project - Kangidi'}],operations:[{id:'previous',date:'2026-12-10',siteName:'REX Forestry Project - Kangidi',equipment:'Test dozer',operatorId:userId,supervisorId:userId,operationType:'Phase 1',closingDiesel:80,dieselSafeguardVersion:1}],customers:[],dieselSiteDistributions:[]});
   store.dieselSafeguardsAvailable=async()=>true;
   (await import('/erp/js/session.js')).setCurrentEmployeeId(userId);
   (await import('/erp/js/ui.js')).initModalRoot();
   (await import('/erp/js/views/operations.js')).renderOperations(document.querySelector('#root'));
  },tier);
  await page.getByRole('button',{name:'+ Log Daily Report',exact:true}).click();
  await page.getByLabel('Closing tank reading (L)').waitFor();
  assert.equal(await page.locator('.daily-report-section').count(),5);
  assert.equal(await page.getByRole('button',{name:'Remove activity',exact:true}).count(),0,'single activity cannot be removed');
  assert.equal(await page.locator('.report-manager-panel input[name=measuredClosingDiesel]').isEnabled(),true);
  assert.equal(await page.locator('.report-erp-panel input[name=measuredClosingDiesel]').count(),0);
  await page.locator('.modal-dialog').screenshot({path:path.join(ROOT,'smoke-tmp',`report-top-${tier}-${width}-${theme}.png`)});
  await page.locator('input[name="date"]').fill('2026-12-11');
  await page.locator('select[name="siteName"]').selectOption('REX Forestry Project - Kangidi');
  assert.equal(await page.getByTestId('previous-day-diesel-closing').innerText(),'80.0 L');
  await page.locator('input[name="hoursWorked"]').fill('8');
  await page.locator('input[name="dieselSupplied"]').fill('240');
  assert.equal(await page.locator('input[name="closingDiesel"]').inputValue(),'-120.0','confirmed balance must exclude unconfirmed proposal');
  assert.equal(await page.getByTestId('expected-diesel-closing').innerText(),'-120.0 L');
  assert.match(await page.getByTestId('pending-diesel-supply').innerText(),/240.0 L awaiting confirmation/);
  assert.equal(await page.locator('input[name="closingDiesel"]').isVisible(),false,'technical figures stay collapsed');
  await page.locator('input[name="hoursWorked"]').fill('4');
  assert.equal(await page.getByTestId('expected-diesel-closing').innerText(),'-20.0 L');
  await page.locator('input[name="hoursWorked"]').fill('10');
  assert.equal(await page.getByTestId('expected-diesel-closing').innerText(),'-160.0 L','tiered overtime fuel rate');
  await page.locator('input[name="measuredClosingDiesel"]').fill('75');
  assert.equal(await page.locator('input[name="dieselMeasurementNote"]').isVisible(),true);
  for(const [litres,expected] of [[240,'80.0 L'],[220,'60.0 L'],[0,'-160.0 L']]) {
   await page.evaluate(async litres=>{const {store}=await import('/erp/js/store.js');store.all().dieselSiteDistributions=[{date:'2026-12-11',project:'REX Forestry Project - Kangidi',equipment:'Test dozer',litres}];window.dispatchEvent(new CustomEvent('erp-data-health'));},litres);
   assert.ok((await page.getByTestId('expected-diesel-closing').innerText()).endsWith(expected));
   assert.equal((await page.getByTestId('pending-diesel-supply').innerText()).includes('awaiting confirmation'),false);
  }
  await page.evaluate(async()=>{(await import('/erp/js/store.js')).store.all().dieselSiteDistributions=[];window.dispatchEvent(new CustomEvent('erp-data-health'));});
  await page.locator('input[name="hoursWorked"]').fill('8');
  await page.locator('input[name="measuredClosingDiesel"]').fill('120');
  assert.equal(await page.locator('input[name="dieselMeasurementNote"]').isVisible(),true);
  await page.locator('input[name="dieselMeasurementNote"]').fill('Reported supply is awaiting site confirmation.');
  assert.equal(await page.locator('input[name="openingDiesel"]').isDisabled(),true);
  if(tier==='Admin') {
  await page.getByRole('switch',{name:'Edit diesel figures'}).check();
  await page.getByLabel('Reason for correction (required)').waitFor();
  assert.equal(await page.locator('input[name="closingDiesel"]').isVisible(),true);
  assert.equal(await page.locator('input[name="closingDiesel"]').isDisabled(),false);
  await page.getByRole('switch',{name:'Edit diesel figures'}).uncheck();
  } else assert.equal(await page.getByRole('switch',{name:'Edit diesel figures'}).count(),0);
  assert.equal(await page.locator('input[name="closingDiesel"]').isDisabled(),true);
  assert.equal(await page.locator('input[name="closingDiesel"]').inputValue(),'-120.0');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false,'horizontal overflow');
  await page.getByTestId('expected-diesel-closing').scrollIntoViewIfNeeded();
  await page.screenshot({path:path.join(ROOT,'smoke-tmp',`report-diesel-${tier}-${width}-${theme}.png`),fullPage:true});
  await page.evaluate(async()=>{const {store}=await import('/erp/js/store.js');store.add=async(collection,payload)=>{window.savedReport={collection,payload};return payload;};});
  await page.locator('input[name="quantity"]').fill('1');
  await page.getByRole('button',{name:'Log Report',exact:true}).click();
  const saved=await page.evaluate(()=>window.savedReport);
  assert.equal(saved.collection,'operations');
  assert.equal(saved.payload.managerDieselSupplied,240);
  assert.equal(saved.payload.closingDiesel,-120,'provisional estimate must not be saved as confirmed fuel');
  assert.equal(saved.payload.measuredClosingDiesel,120,'physical reading stays separately reported');
  assert.deepEqual(errors,[]);console.log(`PASS: matching calculation, tiered hours, confirmation replacement, safe save, physical variance and compact layout for ${tier} at ${width}px.`);
  // Reproduce the reported 50 L mismatch in both create/edit form code paths.
  await page.evaluate(async()=>{const {store}=await import('/erp/js/store.js');store.all().operations[0].closingDiesel=50;store.all().operations[0].measuredClosingDiesel=0;
   store.all().dieselSiteDistributions=[{date:'2026-12-11',project:'REX Forestry Project - Kangidi',equipment:'Test dozer',litres:90}];
   store.all().operations.push({id:'CURRENT-TEST',date:'2026-12-11',siteName:'REX Forestry Project - Kangidi',equipment:'Test dozer',operatorId:store.all().employees[0].id,supervisorId:store.all().employees[0].id,operationType:'Phase 1',hoursWorked:4.032,quantity:0.5,openingDiesel:140,dieselSupplied:90,managerDieselSupplied:90,fuelUsed:100.8,closingDiesel:39.2,measuredClosingDiesel:0,status:'Completed',dieselSafeguardVersion:1});
   await (await import('/erp/js/views/operations.js')).openProjectOperationReport({project:'REX Forestry Project - Kangidi',date:'2026-12-11',reportId:'CURRENT-TEST'});
  });
  await page.locator('input[name="date"]').fill('2026-12-11');
  await page.locator('input[name="hoursWorked"]').fill('4.032');
  await page.locator('input[name="measuredClosingDiesel"]').fill('0');
  assert.equal(await page.locator('input[name="openingDiesel"]').inputValue(),'140.0');
  assert.equal(await page.locator('input[name="fuelUsed"]').inputValue(),'100.8');
  assert.equal(await page.locator('input[name="closingDiesel"]').inputValue(),'39.2');
  assert.equal(await page.getByTestId('expected-diesel-closing').innerText(),'39.2 L');
  assert.match(await page.getByTestId('pending-diesel-supply').innerText(),/39.2 L lower/);
  await page.locator('.report-diesel-details').evaluate(node=>{node.open=true;});
  await page.locator('.report-erp-panel').screenshot({path:path.join(ROOT,'smoke-tmp',`closing-39-${tier}-${width}-${theme}.png`)});
  assert.deepEqual(errors,[]);await context.close();
 }}finally{await browser.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
