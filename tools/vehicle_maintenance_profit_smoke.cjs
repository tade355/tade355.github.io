// Synthetic local table interaction test. No login, production data or writes.
const fs=require('fs'),path=require('path'),http=require('http'),assert=require('node:assert/strict');
const {chromium}=require('playwright-core');const root=path.resolve(__dirname,'..');
(async()=>{
 const server=http.createServer((req,res)=>{if(req.url==='/test.html'){res.setHeader('Content-Type','text/html');return res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/erp/css/style.css"><main id="view" style="padding:16px"></main><div id="modalRoot"></div>');}const file=path.resolve(root,'.'+req.url.split('?')[0]);if(!file.startsWith(root+path.sep)||!fs.existsSync(file)){res.writeHead(404);return res.end();}res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/plain');fs.createReadStream(file).pipe(res);});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
 try{for(const width of [390,1440]){
 const context=await browser.newContext({viewport:{width,height:1000}});await context.route('**/*.supabase.co/**',r=>r.fulfill({status:200,contentType:'application/json',body:'[]'}));const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('http://127.0.0.1:'+server.address().port+'/test.html');
 const result=await page.evaluate(async()=>{
  const {store}=await import('/erp/js/store.js'),state=store.all();const project='REX Forestry Project - Kangidi',date='2026-12-10';
  Object.assign(state,{employees:[{id:'EMP-26',name:'Test manager',status:'Active',accessTier:'Admin',isOwner:true}],projects:[{id:'P1',name:project,status:'Active'}],inventory:[],operations:[],fundRequests:[],expenses:[]});
  (await import('/erp/js/session.js')).setCurrentEmployeeId('EMP-26');const {computeProjectStats,renderProfitability}=await import('/erp/js/views/profitability.js');
  const stats=()=>computeProjectStats(project,date,date),before=stats();
  const request={id:'VEHICLE-1',project,date,status:'Approved',costHead:'Vehicle Maintenance',approvedAmount:20000,description:'Pickup vehicle repairs',items:[{description:'Repair',amount:20000}]};state.fundRequests.push(request);const approved=stats();
  request.status='Paid';request.paidAmount=20000;request.paidAt='2026-12-11';state.expenses.push({id:'PAYMENT-1',fundRequestId:request.id,project,date:'2026-12-11',category:'Vehicle Maintenance',amount:20000});const paid=stats();
  const nextDay=computeProjectStats(project,'2026-12-11','2026-12-11');
  const {dailyDashboardFor,liveContext}=await import('/erp/js/reportContext.js');const dashboard=dailyDashboardFor(project,date,date);const {buildDashboardHtml}=await import('/erp/js/dashboardHtml.js');const html=buildDashboardHtml(dashboard);
  const {buildProfitReport}=await import('/erp/js/profitReportData.js');const {buildProfitReportHtml}=await import('/erp/js/profitReportHtml.js');const reportHtml=buildProfitReportHtml(buildProfitReport(liveContext(project),{project,from:date,to:date,sections:['summary']}));
  const rollup=liveContext('all').statsFor(date,date);renderProfitability(document.querySelector('#view'));
  return {before:before.totalCost,approved:approved.totalCost,paid:paid.totalCost,cost:paid.vehicleMaintenanceCost,profitDelta:paid.opsProfit-before.opsProfit,nextDay:nextDay.vehicleMaintenanceCost,rollup:rollup.vehicleMaintenanceCost,dashboard:dashboard.profit.today.vehicleMaintenanceCost,html:html.includes('Vehicle maintenance'),report:reportHtml.includes('Vehicle maintenance')};
 });
 assert.equal(result.approved-result.before,20000);assert.equal(result.paid,result.approved);assert.equal(result.cost,20000);assert.equal(result.profitDelta,-20000);assert.equal(result.nextDay,0);assert.equal(result.rollup,20000);assert.equal(result.dashboard,20000);assert.equal(result.html,true);assert.equal(result.report,true);
 await page.locator('select[name="project"]').selectOption('REX Forestry Project - Kangidi');await page.getByText('Vehicle maintenance',{exact:true}).first().waitFor();await page.getByText('Vehicle maintenance — cost sources',{exact:true}).click();await page.getByText('VEHICLE-1',{exact:true}).waitFor();assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));assert.deepEqual(errors,[]);await context.close();console.log('PASS: '+width+'px project/daily/cumulative/export integration, approval-to-payment cost stability, later payment exclusion and source details.');
 }}finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
