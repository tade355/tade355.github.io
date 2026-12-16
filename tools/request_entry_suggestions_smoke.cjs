// Local, synthetic mobile/desktop test. All Supabase requests are mocked.
const fs=require('fs'),path=require('path'),http=require('http'),assert=require('node:assert/strict');
const {chromium}=require('playwright-core');const root=path.resolve(__dirname,'..');
(async()=>{
 const server=http.createServer((req,res)=>{if(req.url==='/test.html'){res.setHeader('Content-Type','text/html');return res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/erp/css/style.css"><link rel="stylesheet" href="/erp/css/workflows.css"><main id="root" style="padding:16px"></main><div id="modalRoot"></div>');}const file=path.resolve(root,'.'+req.url.split('?')[0]);if(!file.startsWith(root+path.sep)||!fs.existsSync(file)){res.writeHead(404);return res.end();}res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/plain');fs.createReadStream(file).pipe(res);});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try{for(const width of [390,1440])for(const ready of [true,false]){
 const context=await browser.newContext({viewport:{width,height:1100}}),page=await context.newPage(),errors=[],alerts=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',async d=>{alerts.push(d.message());await d.accept();});
 await page.route('**/*.supabase.co/**',route=>{const old=route.request().url().includes('/fund_request_items?')&&!ready;return route.fulfill({status:old?400:200,contentType:'application/json',body:JSON.stringify(old?{code:'42703',message:'column supplier_name does not exist'}:[])});});
 await page.goto('http://127.0.0.1:'+server.address().port+'/test.html');
 await page.evaluate(async ready=>{
 document.documentElement.dataset.theme='dark';window.savedRequests=[];
 const {store}=await import('/erp/js/store.js');const item=(name,supplier)=>({description:name,quantity:4,unit:'L',rate:900,amount:3600,accountName:'Cash Receiver',accountNumber:'0000000001',bankName:'Test Bank',...(supplier?{supplierName:supplier}:{})});
 Object.assign(store.all(),{employees:[{id:'SUP',name:'Test Supervisor',role:'Site Supervisor',accessTier:'Supervisor',status:'Active',assignedProject:'Test Project'}],projects:[{id:'P',name:'Test Project',status:'Active'}],inventory:[{name:'EMG-004',category:'Heavy Equipment',ownership:'Company'}],fundRequests:[
 {id:'GOOD',date:'2026-12-01',status:'Approved',submittedBy:'SUP',project:'Test Project',costHead:'Maintenance',description:'Routine engine servicing',items:[item('Engine oil','Actual Provider')]},
 {id:'BAD',date:'2026-12-02',status:'Paid',submittedBy:'SUP',project:'Test Project',costHead:'Other',description:'Older erroneous category',items:[item('Engine oil')]},
 {id:'SECRET',date:'2026-12-03',status:'Paid',submittedBy:'OTHER',project:'Other Project',costHead:'Maintenance',description:'Hidden private wording',items:[item('Secret part','Hidden Supplier')]}]});
 store.add=async(collection,payload)=>{if(collection!=='fundRequests')throw Error('Unexpected write');window.savedRequests.push(payload);return {...payload,id:'NEW'};};
 (await import('/erp/js/session.js')).setCurrentEmployeeId('SUP');(await import('/erp/js/ui.js')).initModalRoot();
 (await import('/erp/js/views/fundRequests.js')).openProjectFundRequest({project:'Test Project',date:'2026-12-16'});
 },ready);
 const line=page.locator('.request-item-card').first(),name=line.locator('.li-description');
 await line.locator('.li-quantity').fill('2');await line.locator('.li-rate').fill('125');assert.equal(await line.locator('.li-amount').inputValue(),'250.00');
 await name.fill('Secret');assert.equal(await line.locator('.request-entry-option').count(),0,'no out-of-scope item suggestion');
 await name.fill('Engine');await line.locator('.request-entry-option').filter({hasText:'Engine oil'}).click();
 assert.equal(await line.locator('.li-quantity').inputValue(),'2');assert.equal(await line.locator('.li-rate').inputValue(),'125');assert.equal(await line.locator('.li-amount').inputValue(),'250.00');
 assert.equal(await page.locator('select[name=costHead]').inputValue(),'','category never auto-selected');
 await page.getByRole('button',{name:'Use Bulldozer maintenance',exact:true}).click();assert.equal(await page.locator('select[name=costHead]').inputValue(),'Maintenance');
 assert.equal(await page.getByRole('checkbox',{name:'I confirm the request category'}).isChecked(),false);
 const unit=line.locator('.li-unit');await unit.fill('lit');
 await line.locator('.request-entry-option').filter({hasText:'litre'}).first().click();assert.equal(await unit.inputValue(),'litre');assert.equal(await line.locator('.li-amount').inputValue(),'250.00');
 const supplier=line.locator('.li-supplier-name');
 if(ready){await supplier.fill('Actual');await line.locator('.request-entry-option').filter({hasText:'Actual Provider'}).click();assert.equal(await supplier.inputValue(),'Actual Provider');}
 else {await page.getByText(/Supplier history is unavailable or awaiting administrator/).waitFor();assert.equal(await supplier.isDisabled(),true);}
 const description=page.locator('textarea[name=description]');await description.fill('Routine');await page.locator('.request-entry-option').filter({hasText:'Routine engine servicing'}).click();assert.equal(await description.inputValue(),'Routine engine servicing');
 await page.locator('input[name=recipientName]').fill('Cash Receiver');await page.locator('input[name=recipientNumber]').fill('0000000001');await page.locator('input[name=recipientBank]').fill('Test Bank');
 await page.getByRole('button',{name:'Submit Request',exact:true}).click();assert.match(alerts.pop(),/Confirm the request category/);assert.equal(await page.evaluate(()=>savedRequests.length),0);
 const confirm=page.getByRole('checkbox',{name:'I confirm the request category'});await confirm.check();await name.fill('Engine oil ');assert.equal(await confirm.isChecked(),false,'editing items resets confirmation');await confirm.check();
 assert.ok(await page.locator('.modal-dialog').evaluate(e=>e.scrollWidth<=e.clientWidth+2));assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));await page.locator('.modal-dialog').screenshot({path:path.resolve(root,'smoke-tmp','entry-suggestions-'+width+'-'+ready+'.png')});
 await page.getByRole('button',{name:'Submit Request',exact:true}).click();await page.waitForFunction(()=>savedRequests.length===1);const saved=await page.evaluate(()=>savedRequests[0]);
 assert.equal(saved.costHead,'Maintenance');assert.equal(saved.items[0].amount,250);assert.equal(saved.items[0].quantity,2);assert.equal(saved.items[0].rate,125);assert.equal(saved.items[0].unit,'litre');assert.equal(saved.items[0].accountName,'Cash Receiver');assert.equal(saved.items[0].costBasis,null);
 if(ready){assert.equal(saved.items[0].supplierName,'Actual Provider');assert.deepEqual(saved.items[0].categoryReview,{confirmed:true,category:'Maintenance'});}else{assert.equal('supplierName' in saved.items[0],false);assert.equal('categoryReview' in saved.items[0],false);}
 assert.deepEqual(errors,[]);await context.close();console.log('PASS '+width+'px setup='+ready+': scoped item/unit/supplier/description hints, no money defaults, explicit/resettable category confirmation, supplier separate from payee and backward-compatible payload.');
 }}finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
