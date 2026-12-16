// Synthetic settlement regression: no actual operator/payment data or writes.
const fs=require('fs'),path=require('path'),http=require('http'),assert=require('node:assert/strict'),{chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
(async()=>{const server=http.createServer((req,res)=>{const url=req.url.split('?')[0];if(url==='/test.html'){res.setHeader('Content-Type','text/html');return res.end('<main></main>');}const file=path.resolve(root,'.'+url);if(!file.startsWith(root+path.sep)||!fs.existsSync(file)){res.writeHead(404);return res.end();}res.setHeader('Content-Type','text/javascript');fs.createReadStream(file).pipe(res);});await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});try{const page=await browser.newPage();await page.route('**/*.supabase.co/**',r=>r.fulfill({status:200,contentType:'application/json',body:'[]'}));await page.goto('http://127.0.0.1:'+server.address().port+'/test.html');const results=await page.evaluate(async()=>{
 const {store}=await import('/erp/js/store.js'),{buildOperatorAllowanceStatement:build}=await import('/erp/js/views/operatorAllowanceStatement.js'),{liveBalanceOwed}=await import('/erp/js/views/dozerPayroll.js');
 const line={employeeId:'TEST',equipment:'EMG-004',daysWorked:0,dayRate:0,overtimeHours:0,overtimeRate:0,businessEarnings:0,deductions:0,amountPaid:0};
 const work=(id,date,hours,type='Phase 1')=>({id,date,hoursWorked:hours,equipment:'EMG-004',operatorId:'TEST',operationType:type});
 Object.assign(store.all(),{employees:[{id:'TEST',name:'Test Operator',dayRate:30000,status:'Active'}],inventory:[{name:'EMG-004',ownership:'Company',category:'Heavy Equipment'}],dozerPayrollRuns:[{id:'TEST-OLD',status:'Approved',periodStart:'2026-11-01',periodEnd:'2026-11-01',lines:[{...line,daysWorked:1,dayRate:30000}]},{id:'TEST-ZERO',status:'Approved',periodStart:'2026-11-12',periodEnd:'2026-11-12',lines:[{...line,entryKind:'Opening balance',sourceReference:'TEST-SETTLEMENT'}]}],operations:[work('OLD','2026-11-02',8),work('ON-CUTOFF','2026-11-12',8),work('NEXT','2026-11-13',8),work('TREK','2026-11-14',2,'Trekking'),work('REPAIR','2026-11-15',2,'Maintenance')],expenses:[{id:'TEST-PAID',date:'2026-11-12',amount:123750,payee:'Test Operator',category:'Salary and Allowance'},{id:'TEST-LATER',date:'2026-11-16',amount:10000,payee:'Test Operator',category:'Salary and Allowance'}],fundRequests:[],fundRequestPayments:[]});
 const before=JSON.stringify(store.all()),settled=build('TEST','2026-11-01','2026-11-12'),later=build('TEST','2026-11-13','2026-11-16'),live=liveBalanceOwed('TEST');
 const clean=before===JSON.stringify(store.all());
 const excluded=later.rows.filter(r=>r.excludedHours); if(excluded.length!==2||excluded.some(r=>r.earned!==0))throw Error('Excluded days missing or payable');
 // Same-day working plus excluded activity; another operator must not leak in.
 store.all().operations.push(work('MIXED','2026-11-13',2,'Trekking'),{...work('OTHER','2026-11-14',5,'Repairs'),operatorId:'OTHER'});
 const mixed=build('TEST','2026-11-13','2026-11-16');if(mixed.earned!==30000||mixed.rows.find(r=>r.date==='2026-11-13').hours!==8||mixed.rows.find(r=>r.date==='2026-11-13').excludedHours!==2)throw Error('Mixed day totals changed');

 // Saved later earnings must replace the corresponding live work, not double it.
 store.all().dozerPayrollRuns.push({id:'TEST-NEXT-RUN',status:'Approved',periodStart:'2026-11-13',periodEnd:'2026-11-13',lines:[{...line,daysWorked:1,dayRate:30000}]});const saved=build('TEST','2026-11-13','2026-11-16');
 const {renderOperatorAllowanceStatements:render}=await import('/erp/js/views/operatorAllowanceStatement.js');
 const root=document.querySelector('main');root.id='root';document.body.insertAdjacentHTML('beforeend','<div id="printArea"></div>');render(root);
 const set=(label,value)=>{const input=root.querySelector('[aria-label="'+label+'"]');input.value=value;input.dispatchEvent(new Event('change'));};
 set('Allowance statement operator','TEST');set('Allowance statement from','2026-11-13');set('Allowance statement to','2026-11-16');
 const preview=root.textContent; if(!preview.includes('no allowance for this activity.')||!preview.includes('Maintenance')||!preview.includes('0 / 2'))throw Error('Preview excluded details missing');
 let csv='',captured;const old=URL.createObjectURL;URL.createObjectURL=blob=>{captured=blob;return 'blob:test';};HTMLAnchorElement.prototype.click=()=>{};
 [...root.querySelectorAll('button')].find(b=>b.textContent.includes('Export CSV')).click();if(captured)csv=await captured.text();URL.createObjectURL=old;
 if(!csv.includes('no allowance for this activity.')||!csv.includes('Maintenance'))throw Error('CSV reasons missing: '+csv);
 window.print=()=>{};[...root.querySelectorAll('button')].find(b=>b.textContent.includes('Print / Save PDF')).click();
 const printed=document.getElementById('printArea').innerHTML;if(!printed.includes('<th>Details</th>')||!printed.includes('no allowance for this activity.')||!printed.includes('0 / 2'))throw Error('Print reasons missing');
 return {settled,later,live,saved,clean};
 });assert.equal(results.settled.opening,0);assert.equal(results.settled.closing,0);assert.equal(results.settled.rows.length,0);for(const s of [results.later,results.saved]){assert.equal(s.opening,0);assert.equal(s.earned,30000);assert.equal(s.paid,10000);assert.equal(s.closing,20000);assert.equal(s.rows.some(r=>r.date<='2026-11-12'),false);}assert.equal(results.live,20000);assert.equal(results.clean,true);console.log('PASS: excluded days/zero pay/mixed days/saved coverage/CSV/print checked.  settled day zero; older work/payment excluded; later work 30000 less payment 10000 = 20000; trekking/maintenance excluded; saved-run work not duplicated; source untouched.');}finally{await browser.close();server.close();}})().catch(e=>{console.error(e);process.exitCode=1;});

