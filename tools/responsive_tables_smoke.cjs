// Synthetic local table interaction test. No login, production data or writes.
const fs=require('fs'),path=require('path'),http=require('http'),assert=require('node:assert/strict');
const {chromium}=require('playwright-core');const root=path.resolve(__dirname,'..');
(async()=>{
 const server=http.createServer((req,res)=>{
  if(req.url==='/test.html'){res.setHeader('Content-Type','text/html');return res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/erp/css/style.css"><main id="view" style="padding:16px"><h2>Equipment records</h2><div id="records"></div></main>');}
  const file=path.resolve(root,'.'+req.url.split('?')[0]);if(!file.startsWith(root+path.sep)||!fs.existsSync(file)){res.writeHead(404);return res.end();}res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/plain');fs.createReadStream(file).pipe(res);
 });await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
 try{for(const width of [390,1440])for(const theme of ['light','dark']){
  const context=await browser.newContext({viewport:{width,height:1000}});
  await context.route('**/*.supabase.co/**',r=>r.fulfill({status:200,contentType:'application/json',body:'[]'}));
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('http://127.0.0.1:'+server.address().port+'/test.html');
  await page.evaluate(async theme=>{
   document.documentElement.dataset.theme=theme;const {el}=await import('/erp/js/utils.js');const {renderTable,statusPill}=await import('/erp/js/ui.js');
   window.clicks=0;window.rows=[{date:'11 Dec 2026',name:'Test machine one',notes:'Supporting maintenance report. '.repeat(20),status:'Active',amount:100,project:'Test Project',reference:'A long reference '+('x'.repeat(100))},{date:'10 Dec 2026',name:'Test machine two',notes:'Second record',status:'Pending',amount:200,project:'Test Project',reference:'REF-2'}];
   window.columns=[{key:'date',label:'Date'},{key:'name',label:'Machine'},{key:'notes',label:'Notes'},{key:'status',label:'Status',render:r=>statusPill(r.status)},{key:'amount',label:'Amount'},{key:'project',label:'Project'},{key:'reference',label:'Reference'},{key:'inspect',label:'Inspection',sort:false,render:()=>el('button',{class:'btn btn-ghost',onClick:()=>window.clicks++},'Inspect')},{key:'actions',label:'Actions',sort:false,render:()=>el('div',{class:'row-actions'},[el('button',{class:'btn btn-ghost',onClick:()=>window.clicks++},'Open')])}];
   window.draw=()=>renderTable(document.querySelector('#records'),{columns,rows,exportFilename:'test-records'});draw();
  },theme);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'no sideways page overflow');
  assert.equal(await page.getByRole('button',{name:'Inspect',exact:true,includeHidden:true}).count(),2,'secondary controls must exist exactly once per row');
  if(width===390){
   assert.equal(await page.locator('tbody tr').first().evaluate(e=>getComputedStyle(e).display),'grid');
   assert.equal(await page.getByRole('button',{name:'Inspect',exact:true,includeHidden:true}).first().isVisible(),false);
   await page.getByRole('button',{name:'More details',exact:true}).first().click();
   await page.getByRole('button',{name:'Inspect',exact:true,includeHidden:true}).first().click();assert.equal(await page.evaluate(()=>clicks),1);
   await page.getByRole('button',{name:'Fewer details',exact:true}).click();
   await page.getByRole('combobox',{name:'Sort records'}).selectOption('4:desc');
   assert.match(await page.locator('tbody tr').first().innerText(),/Test machine two/);
   await page.getByRole('button',{name:'Table view',exact:true}).click();
   assert.equal(await page.locator('tbody tr').first().evaluate(e=>getComputedStyle(e).display),'table-row');
   await page.evaluate(()=>draw());assert.equal(await page.getByRole('button',{name:'Card view',exact:true}).isVisible(),true,'comparison choice is remembered');
   await page.getByRole('button',{name:'Card view',exact:true}).click();
  }else{
   assert.equal(await page.locator('tbody tr').first().evaluate(e=>getComputedStyle(e).display),'table-row');
   await page.getByTitle('Sort by Amount',{exact:true}).click();
   assert.match(await page.locator('tbody tr').first().innerText(),/Test machine one/);
   await page.getByTitle('Sort by Amount',{exact:true}).click();
   assert.match(await page.locator('tbody tr').first().innerText(),/Test machine two/);
  }
  const csv=await page.evaluate(async()=>{const {tableToCSV}=await import('/erp/js/csv.js');return tableToCSV(columns,rows);});
  assert.ok(csv.includes('Supporting maintenance report. '.repeat(20)),'export must retain the full notes and hidden phone fields');
  assert.ok(csv.includes('Reference'));
  await page.screenshot({path:path.resolve(root,'..',`responsive-records-${width}-${theme}.png`),fullPage:true});assert.deepEqual(errors,[]);await context.close();
  console.log(`PASS: ${width}px ${theme}, details, single interactive controls, sorting, comparison preference, full export and no overflow.`);
 }}finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
