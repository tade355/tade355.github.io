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
 try{for(const width of [1400,400]){
  const context=await browser.newContext({viewport:{width,height:1000}});const errors=[];
  await context.route('**/*.supabase.co/**',r=>r.fulfill({status:200,contentType:'application/json',body:'[]'}));
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/test.html`);
  await page.evaluate(async()=>{
   const {store}=await import('/erp/js/store.js');const state=store.all();
   Object.assign(state,{employees:[{id:'EMP-26',name:'Test owner',status:'Active',accessTier:'Admin',role:'COO'}],projects:[{name:'Site',status:'Active'}],
    inventory:[{name:'Test dozer',category:'Heavy Equipment',ownership:'Company',currentProject:'Site'}],operations:[],customers:[],dieselSiteDistributions:[]});
   store.dieselSafeguardsAvailable=async()=>true;
   (await import('/erp/js/session.js')).setCurrentEmployeeId('EMP-26');
   (await import('/erp/js/ui.js')).initModalRoot();
   (await import('/erp/js/views/operations.js')).renderOperations(document.querySelector('#root'));
  });
  await page.getByRole('button',{name:'+ Log Daily Report',exact:true}).click();
  await page.getByLabel('Measured closing tank level (optional)').waitFor();
  await page.locator('input[name="hoursWorked"]').fill('8');
  await page.locator('input[name="dieselSupplied"]').fill('240');
  assert.equal(await page.locator('input[name="closingDiesel"]').inputValue(),'-200.0','unconfirmed proposal must not fill the tank');
  await page.getByText(/Insufficient confirmed fuel/).waitFor();
  assert.equal(await page.locator('input[name="openingDiesel"]').isDisabled(),true);
  await page.getByRole('switch',{name:'Edit diesel figures'}).check();
  await page.getByLabel('Reason for correction (required)').waitFor();
  assert.equal(await page.locator('input[name="closingDiesel"]').isDisabled(),false);
  await page.getByRole('switch',{name:'Edit diesel figures'}).uncheck();
  assert.equal(await page.getByLabel('Reason for correction (required)').isVisible(),false);
  assert.equal(await page.locator('input[name="closingDiesel"]').isDisabled(),true);
  assert.equal(await page.locator('input[name="closingDiesel"]').inputValue(),'-200.0');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false,'horizontal overflow');
  await page.locator('input[name="closingDiesel"]').scrollIntoViewIfNeeded();
  await page.screenshot({path:path.join(ROOT,'..',`diesel-safeguards-${width}.png`),fullPage:true});
  assert.deepEqual(errors,[]);await context.close();console.log(`PASS: locked figures, proposal isolation, negative warning, measured reading and reason switch at ${width}px.`);
 }}finally{await browser.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
