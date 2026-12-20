// Synthetic ledger only: exercise all three real report interfaces.
const fs=require('fs'),path=require('path'),http=require('http'),assert=require('node:assert/strict');
const {chromium}=require('playwright-core'),root=path.resolve(__dirname,'..');
(async()=>{
 const server=http.createServer((req,res)=>{
  const url=req.url.split('?')[0];
  if(url==='/test.html'){res.setHeader('Content-Type','text/html');return res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/erp/css/style.css"><main id="root" style="padding:16px"></main><div id="modalRoot"></div><div id="printArea"></div>');}
  const file=path.resolve(root,'.'+url);if(!file.startsWith(root+path.sep)||!fs.existsSync(file)){res.writeHead(404);return res.end();}
  res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/plain');fs.createReadStream(file).pipe(res);
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
 try{for(const width of [390,1440])for(const theme of ['light','dark']){
  const ctx=await browser.newContext({viewport:{width,height:1000}}),page=await ctx.newPage(),errors=[],writes=[];
  await ctx.route('**/*.supabase.co/**',r=>{if(!['GET','OPTIONS'].includes(r.request().method()))writes.push(r.request().method());return r.fulfill({status:200,contentType:'application/json',body:'[]'});});
  page.on('pageerror',e=>errors.push(e.message));await page.goto('http://127.0.0.1:'+server.address().port+'/test.html');
  await page.evaluate(async theme=>{
   document.documentElement.dataset.theme=theme;const P='REX Forestry Project - Kangidi',day='2026-12-19';window.testProject=P;
   const {store}=await import('/erp/js/store.js');store.ensureCollections=async()=>{};
   Object.assign(store.all(),{employees:[{id:'OWNER',name:'Synthetic Owner',accessTier:'Admin',status:'Active',isOwner:true}],
    projects:[{id:'P',name:P,status:'Active',rate:845000,rateUnit:'per Ha'}],
    inventory:[{id:'D',name:'Test Dozer',category:'Heavy Equipment',currentProject:P,ownership:'Rented',fleetStatus:'Active',hourlyRate:55000,rentalRatePerDay:440000}],
    operations:[{id:'OP',date:day,siteName:P,equipment:'Test Dozer',hoursWorked:8,quantity:1,operationType:'Phase 1',fuelUsed:200}],
    dieselSiteDistributions:[{id:'DIST',project:P,date:day,equipment:'Test Dozer',litres:200,purpose:'Dozer'}],
    fuelCreditCollections:[{id:'FCC',project:P,date:day,station:'Test station',fuelType:'Diesel',litres:200,unitPrice:1775}],
    expenses:[{id:'EX',project:P,date:day,category:'Logistics',description:'Daily logistics — Staff transport',amount:24000}],
    invoices:[{id:'INVOICE',project:P,date:day,items:[{qty:1,price:600000}]}]});
   window.sourceBefore=JSON.stringify(store.all());(await import('/erp/js/session.js')).setCurrentEmployeeId('OWNER');(await import('/erp/js/ui.js')).initModalRoot();
   URL.createObjectURL=b=>{window.exported=b;return 'blob:synthetic';};HTMLAnchorElement.prototype.click=function(){};window.open=()=>null;window.print=()=>{};
   document.addEventListener('click',e=>{if(e.target.closest('a[download]'))e.preventDefault();});
   (await import('/erp/js/views/dailyDashboard.js')).renderDailyDashboard(document.querySelector('#root'));
   const bar=document.querySelector('#root > .filter-bar');bar.querySelector('select').value=P;bar.querySelector('select').dispatchEvent(new Event('change'));
   for(const input of bar.querySelectorAll('input[type="date"]')){input.value=day;input.dispatchEvent(new Event('change'));}
  },theme);
  const mainPicker=page.locator('.profit-cost-picker').first();await mainPicker.locator('summary').click();
  await mainPicker.getByRole('button',{name:'Rental + diesel',exact:true}).click();
  const expected=await page.evaluate(async()=>{const {computeProjectStats}=await import('/erp/js/views/profitability.js');return computeProjectStats(testProject,'2026-12-19','2026-12-19',['rental','diesel']);});
  assert.equal(expected.totalCost,795000);assert.equal(expected.opsProfit,50000);assert.equal(expected.verifiedProfit,-195000);assert.equal(expected.totalProfit,50000);
  assert.equal(await page.locator('.profit-cost-picker input:checked').count(),4,'two synchronized controls each select two costs');
  await page.getByRole('link',{name:'Download HTML',exact:true}).click();
  let html=await page.evaluate(()=>exported.text());for(const label of ['Operations Profit','Verified Profit','Total Profit','Selected-cost analysis'])assert.ok(html.includes(label));assert.match(html,/195,000/);
  const reportPanel=page.locator('details.dd-tool').filter({has:page.locator('summary').filter({hasText:'Operations Profitability Report'})});await reportPanel.locator(':scope > summary').click();
  await reportPanel.locator('input[type="date"]').evaluateAll(inputs=>inputs.forEach(i=>i.value='2026-12-19'));
  await reportPanel.getByRole('button',{name:'Download report (HTML)',exact:true}).click();html=await page.evaluate(()=>exported.text());assert.match(html,/Selected-cost analysis/);assert.match(html,/195,000/);
  const peerPicker=reportPanel.locator('.profit-cost-picker');await peerPicker.locator('summary').click();
  await peerPicker.getByRole('button',{name:'Diesel + logistics',exact:true}).click();
  assert.equal(await mainPicker.locator('input:checked').count(),3,'a builder change updates the dashboard too');
  await page.evaluate(async()=>{(await import('/erp/js/views/profitability.js')).renderProfitability(document.querySelector('#root'));const r=document.querySelector('#root');r.querySelector('select[name="project"]').value=testProject;r.querySelector('select[name="project"]').dispatchEvent(new Event('change'));for(const i of r.querySelectorAll('input[type="date"]')){i.value='2026-12-19';i.dispatchEvent(new Event('change'));}});
  assert.equal(await page.locator('.profit-cost-picker input:checked').count(),3,'cost selection follows navigation during the session');
  const picker=page.locator('.profit-cost-picker');await picker.locator('summary').click();
  await picker.getByRole('button',{name:'Rental + diesel',exact:true}).click();
  await page.getByRole('button',{name:'Print Report',exact:true}).click();
  const printed=await page.locator('#printArea').innerHTML();for(const label of ['Operations Profit','Verified Profit','Total Profit','Selected-cost analysis'])assert.ok(printed.includes(label),label+' missing. Errors: '+JSON.stringify(errors)+' Print: '+printed.slice(-700));assert.match(printed,/195,000/);
  await picker.getByRole('button',{name:'All costs',exact:true}).click();
  assert.equal(await picker.locator('input:checked').count(),12);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'no page-width overflow');
  assert.equal(await page.evaluate(async()=>JSON.stringify((await import('/erp/js/store.js')).store.all())),await page.evaluate(()=>sourceBefore),'analysis never mutates ledger records');
  await picker.locator('summary').click();
  await page.screenshot({path:path.join(root,'..',`profit-cost-${width}-${theme}.png`),fullPage:false});assert.deepEqual(errors,[]);assert.deepEqual(writes,[]);
  await ctx.close();console.log('PASS '+width+' '+theme+': shared choices, three profit figures, accounting print, dashboard and detailed HTML, all-cost reset, unchanged ledger, no writes.');
 }}finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
