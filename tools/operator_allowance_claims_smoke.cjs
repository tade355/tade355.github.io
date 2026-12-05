// Offline browser flow, synthetic personal data only.
const fs=require('fs'),path=require('path'),http=require('http'),assert=require('node:assert/strict');
const {chromium}=require('playwright-core');const ROOT=path.resolve(__dirname,'..');
(async()=>{
 const server=http.createServer((req,res)=>{if(req.url==='/test.html'){res.setHeader('Content-Type','text/html');return res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/erp/css/style.css"><main id="root" style="padding:16px;min-width:0"></main>');}
 const file=path.join(ROOT,decodeURIComponent(req.url.split('?')[0]));if(!file.startsWith(ROOT)||!fs.existsSync(file)){res.writeHead(404);return res.end();}res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/plain');fs.createReadStream(file).pipe(res);});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
 try{for(const width of [1400,400]){
 const context=await browser.newContext({viewport:{width,height:1000}});let submitted=false,posts=[],missing=false;const errors=[];
 await context.route('**/*.supabase.co/**',async route=>{
 const req=route.request(),url=new URL(req.url());const json=(data,status=200)=>route.fulfill({status,contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify(data)});
 if(req.method()==='OPTIONS')return route.fulfill({status:204,headers:{'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'*'}});
 if(url.pathname.endsWith('/erp_allowance_request_operators'))return json([{id:'OP',name:'Test Operator',project:'Site'}]);
 if(url.pathname.endsWith('/erp_my_allowance_cycles')||url.pathname.endsWith('/erp_operator_allowance_request_preview')){if(missing)return json({code:'PGRST202'},404);
 return json({canRequest:true,employeeId:'OP',name:'Test Operator',through:'2026-12-04',latestCompletedDate:'2026-12-04',cycleStart:submitted?'2026-12-05':'2026-11-26',version:submitted?'v2':'v1',outstanding:75000,broughtForward:submitted?75000:25000,claimable:submitted?0:50000,cycleEarned:50000,cyclePaid:0,
 claims:submitted?[{requestId:'FR-TEST',from:'2026-11-26',to:'2026-12-04',amount:50000,paid:0,status:'Pending'}]:[],rows:[{date:'2026-11-25',ref:'OPEN',opening:25000,earned:0,paid:0,kind:'Opening balance B/F'},{date:'2026-12-04',ref:'WORK',earned:50000,paid:0,opening:0,kind:'Work allowance estimate'}]});}
 if(url.pathname.endsWith('/submit_operator_allowance_claim')){posts.push(req.postDataJSON());await new Promise(r=>setTimeout(r,100));submitted=true;return json({requestId:'FR-TEST',amount:50000});}
 return json([]);
 });
 const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));await page.goto('http://127.0.0.1:'+server.address().port+'/test.html');
 const render=(requestFor=false)=>page.evaluate(async(requestFor)=>{const m=await import('/erp/js/views/operatorAllowanceClaims.js');document.querySelector('#root').replaceChildren();await m.renderMyAllowanceCycles(document.querySelector('#root'),{id:'OP',name:'Test Operator'},{requestFor});},requestFor);
 await render();assert.equal(await page.getByRole('button',{name:'Request outstanding allowance',exact:true}).count(),0);await page.getByText(/View only/).waitFor();
 await page.evaluate(async()=>{const {store}=await import('/erp/js/store.js');store.all().employees=[{id:'SUP',name:'Supervisor',status:'Active',accessTier:'Supervisor',assignedProject:'Site'}];const session=await import('/erp/js/session.js');session.setCurrentEmployeeId('SUP');const m=await import('/erp/js/views/operatorAllowanceClaims.js');await m.renderOperatorAllowanceRequests(document.querySelector('#root'));});
 await page.getByRole('combobox',{name:'Operator',exact:true}).selectOption('OP');
 await page.getByRole('button',{name:'Request outstanding allowance',exact:true}).click();
 await page.getByLabel('10-digit account number').fill('0000000000');await page.getByLabel('Bank',{exact:true}).fill('Test bank');
 await page.locator('form').evaluate(f=>{f.requestSubmit();f.requestSubmit();});
 await page.getByText(/FR-TEST submitted/).waitFor();assert.equal(posts.length,1);assert.equal(posts[0].p_version,'v1');assert.ok(posts[0].p_token);assert.equal(posts[0].p_employee,'OP');assert.equal(posts[0].p_amount,undefined);
 assert.equal(await page.getByRole('button',{name:'Request outstanding allowance',exact:true}).isDisabled(),true);
 await page.getByText('Allowance statement and payments',{exact:true}).click();await page.getByRole('columnheader',{name:'Running balance'}).waitFor();
 const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1);assert.equal(overflow,false,'page overflow at '+width);
 await page.screenshot({path:path.join(ROOT,'..','operator-allowance-'+width+'.png'),fullPage:true});
 missing=true;await render(true);await page.getByText(/awaiting database setup/).waitFor();assert.equal(await page.getByRole('button',{name:'Request outstanding allowance',exact:true}).count(),0);
 assert.deepEqual(errors,[]);await context.close();console.log('Operator claim flow, duplicate click, new cycle/BF, setup fallback and responsive layout passed at '+width+'px');
 }}finally{await browser.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
