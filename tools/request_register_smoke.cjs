// Local, synthetic mobile/desktop test. All Supabase requests are mocked.
const fs=require('fs'),path=require('path'),http=require('http'),assert=require('node:assert/strict');
const {chromium}=require('playwright-core');const root=path.resolve(__dirname,'..');
(async()=>{
 const server=http.createServer((req,res)=>{if(req.url==='/test.html'){res.setHeader('Content-Type','text/html');return res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/erp/css/style.css"><main id="root" style="padding:16px"></main><div id="modalRoot"></div>');}const file=path.resolve(root,'.'+req.url.split('?')[0]);if(!file.startsWith(root+path.sep)||!fs.existsSync(file)){res.writeHead(404);return res.end();}res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/plain');fs.createReadStream(file).pipe(res);});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
 try{for(const width of [390,1440])for(const theme of ['light','dark']){
 const context=await browser.newContext({viewport:{width,height:1000}});let writes=0;
 await context.route('**/*.supabase.co/**',route=>{const req=route.request(),url=req.url();if(req.method()!=='GET'&&!url.includes('/rpc/'))writes++;return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(url.includes('fund_request_signature_states')?[{request_id:'FR-1',b_status:'Pending',a_status:'Pending'}]:[])});});
 const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('http://127.0.0.1:'+server.address().port+'/test.html');
 await page.evaluate(async theme=>{document.documentElement.dataset.theme=theme;const {store}=await import('/erp/js/store.js');Object.assign(store.all(),{employees:[{id:'TEST',name:'Test Requester',status:'Active',accessTier:'Admin'}],fundRequests:[{id:'FR-1',date:'2026-12-11',status:'Pending',submittedBy:'TEST',project:'Test Project',description:'Parts needed for repairs and servicing of project equipment. '+('Long supporting description. '.repeat(12)),costHead:'Maintenance',items:[{description:'Replacement part',amount:74000}],attachments:[]},{id:'FR-2',date:'2026-12-10',status:'Paid',submittedBy:'TEST',description:'Completed request',project:'Test Project',paidAmount:1000,items:[{description:'Other',amount:1000}]}]});(await import('/erp/js/session.js')).setCurrentEmployeeId('TEST');(await import('/erp/js/ui.js')).initModalRoot();(await import('/erp/js/views/fundRequests.js')).renderFundRequests(document.querySelector('#root'));},theme);
 await page.locator('.request-register-table').waitFor();
 await page.getByRole('button',{name:'+ Submit Fund Request',exact:true}).click();
 const category=page.locator('select[name="costHead"]');
 await category.selectOption('Vehicle Maintenance');
 assert.equal(await category.locator('option:checked').innerText(),'Vehicle maintenance');
 await page.getByRole('button',{name:'Close',exact:true}).click();
 assert.equal(await page.locator('.request-register-table th').count(),6);
 assert.equal(await page.locator('.request-register-table tbody tr').count(),1,'acted-on requests stay out of landing list');
 const style=await page.locator('.request-register-table').evaluate(t=>({collapse:getComputedStyle(t).borderCollapse,border:getComputedStyle(t.querySelector('td')).borderBottomWidth,background:getComputedStyle(t.closest('.table-wrap')).backgroundColor}));assert.equal(style.collapse,'collapse','base shared table styles must load');
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'no page overflow');
 const descriptionHeight=await page.locator('.request-register-title').evaluate(e=>e.getBoundingClientRect().height);assert.ok(descriptionHeight<60,'long descriptions must stay compact');
 if(width===390)assert.equal(await page.locator('.request-register-table tbody tr').evaluate(e=>getComputedStyle(e).display),'grid');
 else assert.equal(await page.locator('.request-register-table').evaluate(e=>getComputedStyle(e).display),'table');
 await page.getByRole('button',{name:'View details',exact:true}).click();await page.getByRole('heading',{name:'Fund request · FR-1'}).waitFor();assert.match(await page.locator('.request-record-details').innerText(),/Replacement part/);assert.match(await page.locator('.request-record-details').innerText(),/Approval & payment/);
 await page.getByRole('button',{name:'Close',exact:true}).click();
 await page.screenshot({path:path.resolve(root,'..','request-register-'+width+'-'+theme+'.png'),fullPage:true});
 await page.getByRole('button',{name:'History',exact:true}).click();
 await page.getByText('Completed request',{exact:true}).waitFor();assert.equal(writes,0);assert.deepEqual(errors,[]);await context.close();console.log('PASS: '+width+'px '+theme+', shared styling, compact rows, details, history and no writes.');
 }}finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
