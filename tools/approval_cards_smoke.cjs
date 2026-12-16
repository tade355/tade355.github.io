// Synthetic layout test. Never connects to live financial data.
const fs=require('fs'),path=require('path'),http=require('http'),assert=require('node:assert/strict');
const {chromium}=require('playwright-core'),root=path.resolve(__dirname,'..');
(async()=>{
 const server=http.createServer((req,res)=>{if(req.url==='/test.html'){res.setHeader('Content-Type','text/html');return res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/erp/css/style.css"><main id="root" style="padding:16px"></main><div id="modalRoot"></div>');}const file=path.resolve(root,'.'+req.url.split('?')[0]);if(!file.startsWith(root+path.sep)||!fs.existsSync(file)){res.writeHead(404);return res.end();}res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/plain');fs.createReadStream(file).pipe(res);});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
 try{for(const width of [390,1440,1660])for(const theme of ['light','dark'])for(const actor of ['EMP-26','EMP-28']){
  let writes=0,historyReads=0;const context=await browser.newContext({viewport:{width,height:1000}});
  await context.route('**/*.supabase.co/**',route=>{const req=route.request(),url=req.url();if(req.method()!=='GET'&&!url.includes('/rpc/'))writes++;
   let data=[];
   if(url.includes('fund_request_signature_states'))data=[1,2,3,4].map(i=>({request_id:'FR-'+i,b_status:'Pending',a_status:'Pending',signed_hash:'v1',current_hash:'v1'}));
   if(url.includes('fund_request_reminder_states'))data=[{request_id:'FR-2',approval:{kind:'approval',actor:'REQUESTER',sent_at:'2026-12-10T09:00:00Z',note:'Please review the original request.'}}];
   if(url.includes('fund_request_signature_events'))historyReads++;
   return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(data)});
  });
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('http://127.0.0.1:'+server.address().port+'/test.html');
  await page.evaluate(async({theme,actor})=>{document.documentElement.dataset.theme=theme;const {store}=await import('/erp/js/store.js');
   Object.assign(store.all(),{employees:[{id:actor,name:'Test Approver',status:'Active',accessTier:'Admin'},{id:'REQUESTER',name:'Test Site Manager',status:'Active'}],fundRequests:[1,2,3,4].map((i)=>({id:'FR-'+i,date:'2026-12-12',createdAt:`2026-12-12T0${i}:00:00Z`,status:'Pending',submittedBy:'REQUESTER',project:i%2?'Blue Sky Project - Ajue-Ore':'REX Forestry Project - Kangidi',description:'Request '+i+': '+(i%2?'Purchase one maintenance item.':'Staff transportation, diesel transport and a detailed supporting explanation that remains available in the full request view. '.repeat(3)),costHead:i===2?'Logistics':'Maintenance',equipment:i%2?'EMG-004':'EMG-007, EMG-004',items:[{description:'Test requested item '+i,amount:[75000,45000,80000,172000][i-1],quantity:1,accountName:'Test Beneficiary '+i,accountNumber:'0000000000',bankName:i===4?'':'Test Bank'}],attachments:[]}))});
   (await import('/erp/js/session.js')).setCurrentEmployeeId(actor);(await import('/erp/js/ui.js')).initModalRoot();(await import('/erp/js/views/approvals.js')).renderApprovals(document.querySelector('#root'));
  },{theme,actor});
  await page.locator('.approval-request-card').first().waitFor();await page.waitForTimeout(150);
  assert.equal(await page.locator('.approval-request-card').count(),4);
  assert.equal(await page.getByRole('button',{name:actor==='EMP-26'?'B · Recommend for payment':'A · Approve for payment',exact:true}).count(),4);
  assert.equal(await page.getByRole('button',{name:'Edit',exact:true}).count(),4);
  if(actor==='EMP-26')assert.equal(await page.getByRole('button',{name:'Reject',exact:true}).count(),4);
  assert.equal(await page.getByText('Beneficiary details incomplete — review before approval.',{exact:true}).count(),1);
  assert.equal(await page.locator('.approval-card-alert').filter({hasText:'Approval reminder · existing request'}).count(),1);
  const geometry=await page.locator('.approval-request-card').evaluateAll(cards=>cards.map(c=>{const r=c.getBoundingClientRect(),f=c.querySelector('.approval-card-footer').getBoundingClientRect();return{top:r.top,height:r.height,footer:f.top};}));
  if(width>=1000){for(const a of geometry)for(const b of geometry)if(Math.abs(a.top-b.top)<2)assert.ok(Math.abs(a.footer-b.footer)<2,'decision rows align');assert.ok(Math.max(...geometry.map(g=>g.height))<600,'cards remain compact');}
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'no sideways page scroll');
  await page.screenshot({path:path.resolve(root,'approval-cards-'+actor+'-'+width+'-'+theme+'.png'),fullPage:true});
  const first=page.locator('.approval-request-card').first();
  await first.locator('.approval-card-details>summary').click();
  assert.match(await first.locator('.payment-card').innerText(),/0000000000/);
  assert.match(await first.locator('.signature-summary').innerText(),/Payment/);
  await first.locator('.approval-card-followup>summary').click();
  assert.equal(await first.getByRole('button',{name:'Ask for clarification',exact:true}).count(),1);
  assert.equal(await first.getByRole('button',{name:'Remind for approval',exact:true}).count(),1);
  const historyResponse=page.waitForResponse(response=>response.url().includes('fund_request_signature_events'));await first.getByText('Signature history',{exact:true}).click();await historyResponse;assert.equal(historyReads,1);
  assert.equal(writes,0);assert.deepEqual(errors,[]);await context.close();console.log('PASS '+actor+' '+width+'px '+theme+': compact alignment, details, reminders and history; no writes.');
 }}finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
