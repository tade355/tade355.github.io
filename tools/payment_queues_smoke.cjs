// Synthetic requests only. No live financial records or payment writes.
const fs=require('fs'),path=require('path'),http=require('http'),assert=require('node:assert/strict');
const {chromium}=require('playwright-core'),root=path.resolve(__dirname,'..');
(async()=>{
 const server=http.createServer((req,res)=>{if(req.url==='/test.html'){res.setHeader('Content-Type','text/html');return res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/erp/css/style.css"><main id="root" style="padding:16px"></main><div id="modalRoot"></div>');}const file=path.resolve(root,'.'+req.url.split('?')[0]);if(!file.startsWith(root+path.sep)||!fs.existsSync(file)){res.writeHead(404);return res.end();}res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/plain');fs.createReadStream(file).pipe(res);});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
 try{for(const width of [390,1440])for(const theme of ['light','dark']){
  const today=new Date().toLocaleDateString('en-CA',{timeZone:'Africa/Lagos'}),old='2026-01-01';
  const requests=[1,2,3,4,5].map(i=>({id:'FR-'+i,date:i===4?old:today,createdAt:(i===4?old:today)+`T0${i}:00:00Z`,status:i===5?'Paid':'Approved',submittedBy:'EMP-35',approvedAmount:[75000,45000,80000,172000,1000][i-1],paidAmount:i===1?20000:i===5?1000:0,project:i%2?'Blue Sky Project - Ajue-Ore':'REX Forestry Project - Kangidi',description:'Test payment request '+i+': '+('Supporting project work and transport explanation. '.repeat(i%2?1:8)),costHead:'Logistics',items:[{description:'Test service '+i,amount:[75000,45000,80000,172000,1000][i-1],accountName:'Test Beneficiary',accountNumber:'0000000000',bankName:'Test Bank'}]}));
  const signatures=requests.map(r=>({request_id:r.id,b_status:'Recommended',a_status:r.id==='FR-3'?'Held':'Pending',signed_hash:'v1',current_hash:r.id==='FR-4'?'v2':'v1',authorized_amount:r.approvedAmount}));
  const context=await browser.newContext({viewport:{width,height:1000}});let writes=0;
  await context.route('**/*.supabase.co/**',route=>{const req=route.request(),url=req.url();if(req.method()!=='GET'&&!url.includes('/rpc/'))writes++;let data=[];
   if(url.includes('fund_request_signature_states'))data=signatures;
   else if(url.includes('fund_request_reminder_states'))data=[{request_id:'FR-2',payment:{kind:'payment',actor:'EMP-26',sent_at:today+'T01:00:00Z',note:'Existing unpaid request'}}];
   else if(url.includes('fund_request_approval_audit'))data=requests.map(r=>({id:r.id,request_id:r.id,to_status:'Approved',acted_at:r.createdAt}));
   else if(url.includes('/fund_requests?'))data=requests.map(r=>({id:r.id,date:r.date,created_at:r.createdAt,status:r.status,submitted_by:r.submittedBy,approved_amount:r.approvedAmount,paid_amount:r.paidAmount,project:r.project,description:r.description,cost_head:r.costHead,fund_request_items:r.items.map(i=>({description:i.description,amount:i.amount,account_name:i.accountName,account_number:i.accountNumber,bank_name:i.bankName}))}));
   return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(data)});
  });
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('http://127.0.0.1:'+server.address().port+'/test.html');
  await page.evaluate(async({theme,requests})=>{document.documentElement.dataset.theme=theme;const {store}=await import('/erp/js/store.js');Object.assign(store.all(),{employees:[{id:'EMP-35',name:'Test Accounts',status:'Active',accessTier:'Accounts'},{id:'STAFF',name:'Test Staff',status:'Active',accessTier:'Staff'}],fundRequests:requests});(await import('/erp/js/session.js')).setCurrentEmployeeId('EMP-35');(await import('/erp/js/ui.js')).initModalRoot();(await import('/erp/js/views/requestPayments.js')).renderRequestPayments(document.querySelector('#root'));},{theme,requests});
  await page.locator('.request-payment-card').first().waitFor();await page.waitForTimeout(100);
  await page.locator('.payment-age-group').evaluateAll(groups=>groups.forEach(g=>g.open=true));
  assert.equal(await page.locator('.request-payment-card').count(),4,'paid request excluded');
  assert.ok(await page.locator('.payment-age-group').count()>=2,'reminders and dated groups retained');
  const first=page.locator('[data-request-id="FR-1"]');assert.equal(await first.locator('.payment-due h3').innerText(),'₦55,000');assert.match(await first.locator('.payment-card-amounts').innerText(),/₦20,000/);
  for(const id of ['FR-3','FR-4'])assert.equal(await page.locator(`[data-request-id="${id}"]`).getByRole('button',{name:'Record payment made',exact:true}).isDisabled(),true,'held/stale request blocked');
  assert.equal(await first.getByRole('button',{name:'Record payment made',exact:true}).isEnabled(),true);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'payment queue has no page overflow');
  if(width>1000){const geometry=await page.locator('.request-payment-card').evaluateAll(cards=>cards.map(c=>({top:c.getBoundingClientRect().top,footer:c.querySelector('.approval-card-footer').getBoundingClientRect().top})));for(const a of geometry)for(const b of geometry)if(Math.abs(a.top-b.top)<2)assert.ok(Math.abs(a.footer-b.footer)<2,'payment actions aligned');}
  await page.screenshot({path:path.resolve(root,'payment-queues-'+width+'-'+theme+'.png'),fullPage:true});
  await first.locator('.approval-card-details>summary').click();assert.match(await first.locator('.payment-card').innerText(),/0000000000/);assert.equal(await first.getByRole('button',{name:'Copy account no.',exact:true}).count(),1);
  await first.getByRole('button',{name:'Record payment made',exact:true}).click();await page.getByRole('heading',{name:'Record payment already made · FR-1',exact:true}).waitFor();assert.equal(await page.locator('input[name=amount]').inputValue(),'55000');assert.equal(await page.locator('select[name=paymentConfirmed]').inputValue(),'');await page.getByRole('button',{name:'Close',exact:true}).click();
  await page.getByLabel('Search payments').fill('FR-1');assert.equal(await page.locator('.request-payment-card').count(),1);await page.getByLabel('Search payments').fill('');
  await page.evaluate(async()=>{(await import('/erp/js/session.js')).setCurrentEmployeeId('STAFF');(await import('/erp/js/views/requestPayments.js')).renderRequestPayments(document.querySelector('#root'));});assert.match(await page.locator('#root').innerText(),/Accounts access is required/);
  assert.equal(writes,0);assert.deepEqual(errors,[]);await context.close();console.log('PASS payments '+width+'px '+theme+': aligned cards, correct partial balance, held/stale protection, search, details and no writes.');
 }}finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
