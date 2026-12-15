// Synthetic UI check for the Delete button on the allowance payment history.
// All backend calls are mocked; no live record is changed.
const fs=require('fs'),path=require('path'),http=require('http'),assert=require('node:assert/strict');
const {chromium}=require('playwright-core'),root=path.resolve(__dirname,'..');
(async()=>{
 const server=http.createServer((req,res)=>{if(req.url==='/test.html'){res.setHeader('Content-Type','text/html');return res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/erp/css/style.css"><link rel="stylesheet" href="/erp/css/hr-payroll.css"><main id="root" style="padding:16px"></main><div id="printArea"></div>');}
  const file=path.resolve(root,'.'+req.url.split('?')[0]);if(!file.startsWith(root+path.sep)||!fs.existsSync(file)){res.writeHead(404);return res.end();}
  res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/plain');fs.createReadStream(file).pipe(res);});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
 try{for(const width of [390,1440]){
  const ctx=await browser.newContext({viewport:{width,height:900}}),deletes=[];
  await ctx.route('**/*.supabase.co/**',route=>{const req=route.request();
   if(req.method()==='DELETE'){deletes.push(req.url());return route.fulfill({status:204,body:''});}
   return route.fulfill({status:200,contentType:'application/json',body:'[]'});});
  const page=await ctx.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:'+server.address().port+'/test.html');
  await page.evaluate(async()=>{
   const {store}=await import('/erp/js/store.js');Object.assign(store.all(),{
    employees:[{id:'EMP-1',name:'Test Admin',status:'Active',accessTier:'Admin'},{id:'OP-1',name:'Paul Joshua',status:'Active',accessTier:'Staff',role:'Operator',dayRate:30000}],
    expenses:[
     {id:'EXP-10',date:'2026-12-15',payee:'Paul Joshua',category:'Salary and Allowance',amount:20000,description:'Operator allowance payment — manual entry'},
     {id:'EXP-11',date:'2026-12-14',payee:'Paul Joshua',category:'Salary and Allowance',amount:10000,description:'Linked payment',fundRequestId:'FR-206'}]});
   (await import('/erp/js/session.js')).setCurrentEmployeeId('EMP-1');
   (await import('/erp/js/views/operatorAllowanceReconciliation.js')).renderOperatorAllowanceTools(document.querySelector('#root'),()=>{});});
  const del=page.getByRole('button',{name:'Delete payment'});
  assert.equal(await del.count(),2);
  assert.equal(await del.nth(0).isEnabled(),true,'manual payment can be deleted');
  assert.equal(await del.nth(1).isDisabled(),true,'fund-request payment is protected');
  // Cancelling the confirmation deletes nothing.
  page.once('dialog',d=>d.dismiss());await del.nth(0).click();assert.equal(deletes.length,0);
  // Confirming deletes exactly that record and removes the row.
  let message='';page.once('dialog',d=>{message=d.message();d.accept();});await del.nth(0).click();
  await page.waitForFunction(()=>document.querySelectorAll('button[aria-label="Delete payment"]').length===1);
  assert.equal(deletes.length,1);assert.match(deletes[0],/expenses\?id=eq\.EXP-10/);assert.match(message,/Paul Joshua/);assert.match(message,/20,000/);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'no sideways scroll');
  assert.deepEqual(errors,[]);await ctx.close();console.log('PASS '+width+': delete confirms, removes only the chosen payment, protects linked payments.');
 }}finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
