// Local, synthetic mobile/desktop test. All Supabase requests are mocked.
const fs=require('fs'),path=require('path'),http=require('http'),assert=require('node:assert/strict');
const {chromium}=require('playwright-core');const root=path.resolve(__dirname,'..');
(async()=>{
 const server=http.createServer((req,res)=>{if(req.url==='/test.html'){res.setHeader('Content-Type','text/html');return res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/erp/css/style.css"><link rel="stylesheet" href="/erp/css/workflows.css"><main id="root" style="padding:16px"></main><div id="modalRoot"></div>');}const file=path.resolve(root,'.'+req.url.split('?')[0]);if(!file.startsWith(root+path.sep)||!fs.existsSync(file)){res.writeHead(404);return res.end();}res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/plain');fs.createReadStream(file).pipe(res);});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try{for(const width of [390,1440])for(const theme of ['light','dark']){
 const context=await browser.newContext({viewport:{width,height:1000}}),page=await context.newPage(),errors=[];let writes=0;page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*.supabase.co/**',route=>{if(!['GET','HEAD'].includes(route.request().method()))writes++;return route.fulfill({status:200,contentType:'application/json',body:'[]'});});
 await page.goto('http://127.0.0.1:'+server.address().port+'/test.html');
 await page.evaluate(async theme=>{
 document.documentElement.dataset.theme=theme;
 const {store}=await import('/erp/js/store.js');
 const account=(n,num,bank)=>({description:'Synthetic item',amount:1000,accountName:n,accountNumber:num,bankName:bank});
 Object.assign(store.all(),{employees:[{id:'SUP',name:'Test Supervisor',status:'Active',accessTier:'Supervisor',role:'Site Supervisor',assignedProject:'Test Project'}],projects:[{id:'P1',name:'Test Project',status:'Active'}],fundRequests:[
 {id:'F1',date:'2026-12-01',submittedBy:'SUP',status:'Paid',items:[account('Sample Recipient','0000000001','Test Bank')]},
 {id:'F2',date:'2026-12-02',submittedBy:'SUP',status:'Approved',items:[account('Sample Recipient','0000000002','Other Bank')]},
 {id:'PRIVATE',date:'2026-12-03',submittedBy:'OTHER',status:'Paid',items:[account('Hidden Person','0000000003','Hidden Bank')]}]});
 (await import('/erp/js/session.js')).setCurrentEmployeeId('SUP');(await import('/erp/js/ui.js')).initModalRoot();
 (await import('/erp/js/views/fundRequests.js')).openProjectFundRequest({project:'Test Project',date:'2026-12-16'});
 },theme);
 const name=page.locator('input[name="recipientName"]'),number=page.locator('input[name="recipientNumber"]'),bank=page.locator('input[name="recipientBank"]');
 await name.fill('Sample');assert.equal(await page.locator('.beneficiary-option').count(),2);assert.equal(await number.inputValue(),'','no ambiguous automatic fill');
 await name.press('ArrowDown');assert.equal(await page.locator('.beneficiary-option').first().evaluate(b=>document.activeElement===b),true);
 await page.keyboard.press('Enter');assert.equal(await number.inputValue(),'0000000002');assert.equal(await bank.inputValue(),'Other Bank');assert.equal(await name.inputValue(),'Sample Recipient');
 await bank.fill('Edited bank');assert.equal(await bank.inputValue(),'Edited bank');
 await name.fill('Hidden');assert.equal(await page.locator('.beneficiary-option').count(),0,'out-of-scope beneficiary must not leak');assert.equal(await number.inputValue(),'','changing selected name clears stale autofill');assert.equal(await bank.inputValue(),'Edited bank','manual changes remain editable');
 await name.fill('Sample');await page.locator('.beneficiary-option').filter({hasText:'0000000001'}).click();assert.equal(await number.inputValue(),'0000000001');assert.equal(await bank.inputValue(),'Test Bank');
 await name.fill('Sample ');await name.press('Escape');assert.equal(await page.locator('.beneficiary-suggestions').isVisible(),false);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'no page overflow');
 assert.ok(await page.locator('.modal-dialog').evaluate(e=>e.scrollWidth<=e.clientWidth+2),'no modal overflow');
 await name.fill('Sample');await page.locator('.beneficiary-option').first().scrollIntoViewIfNeeded();
 await page.screenshot({path:path.resolve(root,'smoke-tmp','beneficiary-'+width+'-'+theme+'.png'),fullPage:true});
 assert.equal(writes,0,'suggestions never submit or save');assert.deepEqual(errors,[]);await context.close();console.log('PASS '+width+' '+theme+': permitted history, multiple accounts, explicit selection, leading zeros, keyboard, manual edits, stale fill clearing and layout.');
 }}finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
