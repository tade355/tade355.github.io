// Local, synthetic mobile/desktop test. All Supabase requests are mocked.
const fs=require('fs'),path=require('path'),http=require('http'),assert=require('node:assert/strict');
const {chromium}=require('playwright-core');const root=path.resolve(__dirname,'..');
(async()=>{
 const server=http.createServer((req,res)=>{if(req.url==='/test.html'){res.setHeader('Content-Type','text/html');return res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/erp/css/style.css"><link rel="stylesheet" href="/erp/css/workflows.css"><main id="root" style="padding:16px"></main><div id="modalRoot"></div>');}const file=path.resolve(root,'.'+req.url.split('?')[0]);if(!file.startsWith(root+path.sep)||!fs.existsSync(file)){res.writeHead(404);return res.end();}res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/plain');fs.createReadStream(file).pipe(res);});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try{for(const width of [390,1440])for(const theme of ['light','dark']){
 const context=await browser.newContext({viewport:{width,height:1100}}),page=await context.newPage(),errors=[],submitted=[];let claimed=false;page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*.supabase.co/**',route=>{const req=route.request(),url=req.url();let data=[];
 if(url.endsWith('/erp_operator_allowance_request_preview'))data={employeeId:'OP',canRequest:true,through:'2026-12-15',latestCompletedDate:'2026-12-15',cycleStart:claimed?'2026-12-16':'2026-12-01',cycleEarned:claimed?0:30000,cyclePaid:0,broughtForward:claimed?30000:0,outstanding:30000,claimable:claimed?0:30000,version:claimed?'reserved':'reviewed',beneficiary:{name:'Test Operator',number:'0000000001',bank:'Test Bank'},claims:[],rows:[]};
 if(url.endsWith('/submit_operator_allowance_claim')){submitted.push(req.postDataJSON());claimed=true;data={requestId:'FR-SYNTHETIC',amount:30000};}
 return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(data)});
 });
 await page.goto('http://127.0.0.1:'+server.address().port+'/test.html');
 await page.evaluate(async theme=>{
 document.documentElement.dataset.theme=theme;const {store}=await import('/erp/js/store.js');window.historyLoads=[];store.ensureCollections=async keys=>{window.historyLoads.push(keys);};
 const item=(n,num,bank)=>({accountName:n,accountNumber:num,bankName:bank,amount:1000});
 Object.assign(store.all(),{employees:[{id:'SUP',name:'Test Supervisor',role:'Site Supervisor',status:'Active',accessTier:'Supervisor'},{id:'OP',name:'Test Operator',role:'Operator',status:'Active',accessTier:'Staff'}],fundRequests:[{id:'F1',date:'2026-12-01',submittedBy:'SUP',status:'Paid',items:[item('Test Operator','0000000001','Test Bank')]},{id:'F2',date:'2026-12-02',submittedBy:'SUP',status:'Paid',items:[item('Test Operator','0000000002','Other Bank')]},{id:'SECRET',date:'2026-12-03',submittedBy:'OTHER',status:'Paid',items:[item('Hidden Person','0000000003','Hidden Bank')]}]});
 (await import('/erp/js/session.js')).setCurrentEmployeeId('SUP');(await import('/erp/js/ui.js')).initModalRoot();
 await(await import('/erp/js/views/operatorAllowanceClaims.js')).renderMyAllowanceCycles(document.querySelector('#root'),{id:'OP',name:'Test Operator'},{requestFor:true});
 },theme);
 assert.equal(await page.evaluate(()=>historyLoads.length),0,'no history load before opening allowance form');
 await page.getByRole('button',{name:'Request outstanding allowance',exact:true}).click();await page.waitForFunction(()=>document.querySelectorAll('.beneficiary-option').length===2);
 assert.deepEqual(await page.evaluate(()=>historyLoads),[['fundRequests','recordSupersessions']]);
 const form=page.locator('.allowance-beneficiary-form'),name=form.getByLabel('Account name',{exact:true});
 await name.press('Enter');assert.equal(submitted.length,0,'search Enter must not submit a claim');
 await page.locator('.beneficiary-option').filter({hasText:'0000000002'}).click();assert.equal(await form.getByLabel('10-digit account number').inputValue(),'0000000002');assert.equal(await form.getByLabel('Bank',{exact:true}).inputValue(),'Other Bank');
 await name.fill('Hidden');assert.equal(await form.locator('.beneficiary-option').count(),0);await name.fill('Test Operator');await form.locator('.beneficiary-option').filter({hasText:'0000000002'}).click();
 await form.getByLabel('I have cross-checked this allowance request').check();await form.getByRole('button',{name:/Submit.*request/}).click();await page.getByText(/FR-SYNTHETIC submitted/).waitFor();
 assert.equal(submitted.length,1);assert.equal(submitted[0].p_account_number,'0000000002');assert.equal(submitted[0].p_bank_name,'Other Bank');assert.equal(submitted[0].p_employee,'OP');assert.equal(submitted[0].p_end,'2026-12-15');assert.equal(submitted[0].p_version,'reviewed');
 // Reference lookups never alter ledger values or approved beneficiaries.
 await page.evaluate(async()=>{window.savedPayment=null;const {openModal}=await import('/erp/js/ui.js');openModal({title:'Synthetic completed payment',fields:[{name:'amount',label:'Amount',type:'number',required:true},{name:'reference',label:'Reference',required:true}],initial:{amount:1234,reference:'TEST-TRANSFER'},paymentAccounts:{approved:true,initialName:'Approved Person',history:[{status:'Approved',items:[{accountName:'Approved Person',accountNumber:'0000000004',bankName:'Approved Bank'}]}]},onSubmit:async data=>{window.savedPayment=data;}});});
 await page.locator('.payment-account-lookup>summary').click();await page.locator('.payment-account-lookup .beneficiary-option').waitFor();
 const search=page.getByRole('textbox',{name:'Find payment account',exact:true});await search.fill('Hidden');assert.equal(await page.locator('.payment-account-lookup .beneficiary-option').count(),0,'approved lookup cannot substitute another account');await search.press('Enter');assert.equal(await page.evaluate(()=>savedPayment),null);
 await search.fill('Approved');await page.locator('.payment-account-lookup .beneficiary-option').click();assert.equal(await page.getByRole('textbox',{name:'Selected account number'}).inputValue(),'0000000004');assert.equal(await page.locator('input[name=amount]').inputValue(),'1234');
 assert.ok(await page.locator('.modal-dialog').evaluate(e=>e.scrollWidth<=e.clientWidth+2));assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));await page.locator('.modal-dialog').screenshot({path:path.resolve(root,'smoke-tmp','payment-lookup-'+width+'-'+theme+'.png')});
 await page.getByRole('button',{name:'Save',exact:true}).click();await page.waitForFunction(()=>savedPayment!==null);assert.deepEqual(await page.evaluate(()=>savedPayment),{amount:1234,reference:'TEST-TRANSFER'});
 assert.equal(await page.evaluate(()=>historyLoads.length),1,'approved account lookup does not load unrelated history');assert.deepEqual(errors,[]);await context.close();console.log('PASS '+width+' '+theme+': scoped on-demand history, allowance submission integrity, no search auto-submit, approved-only accounts and unchanged payment payload.');
 }}finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
