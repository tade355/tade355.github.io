// Offline browser verification; all Supabase requests use synthetic fixtures.
// NODE_PATH must include playwright-core; CHROMIUM_PATH may point to Chrome.
const fs=require('fs');const path=require('path');const http=require('http');const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const ROOT=path.resolve(__dirname,'..');const UID='00000000-0000-0000-0000-000000000001';
const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Lagos',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const marker='\n--- Maintenance handover ---\n';
const data={employees:[{id:'EMP-26',name:'Report Tester',role:'Chief Operations Officer',status:'Active',access_tier:'Admin',auth_user_id:UID,is_owner:true},
 {id:'EMP-SUP',name:'Site Supervisor',role:'Site Manager',status:'Active',access_tier:'Supervisor',assigned_project:'Blue Sky Project - Ajue-Ore'}],
 projects:[{id:'P1',name:'Blue Sky Project - Ajue-Ore',status:'Active'},{id:'P2',name:'REX Forestry Project - Kangidi',status:'Active'}],
 inventory:[{id:'I1',name:'EMG-004',category:'Heavy Equipment',current_project:'Blue Sky Project - Ajue-Ore',fleet_status:'Active'},
 {id:'I2',name:'EMG-006',category:'Heavy Equipment',current_project:'REX Forestry Project - Kangidi',fleet_status:'Active'},
 {id:'I3',name:'EMG-007',category:'Heavy Equipment',current_project:'Blue Sky Project - Ajue-Ore',fleet_status:'Active'}],
 operations:[{id:'OP-1',date:today,site_name:'Blue Sky Project - Ajue-Ore',equipment:'EMG-004',hours_worked:2,status:'Completed',notes:'Oil leak noticed at the end of the day',attachments:[{name:'hose.png',caption:'Oil around hose joint',dataUrl:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6nwsAAAAASUVORK5CYII='}]},
 {id:'OP-2',date:today,site_name:'REX Forestry Project - Kangidi',equipment:'EMG-006',notes:'Other project report'}],
 machine_status_reports:[{id:'M1',date:today,project:'Blue Sky Project - Ajue-Ore',submitted_by:'EMP-26',machine_status_report_lines:[{equipment:'EMG-004',status:'Breakdown',notes:'Injector fault'+marker+'Repair progress: Awaiting parts\nWork done today: Inspection completed\nStopped / blocker: Replacement injector pending\nNext action / tomorrow: Fit injector\nResponsible person: Test mechanic\nExpected return: '+today}]}],
 dozer_issues:[{id:'D1',equipment:'EMG-004',project:'Blue Sky Project - Ajue-Ore',description:'Injector fault',status:'Open',created_at:today+'T08:00:00Z'}]};
const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.json':'application/json'};
(async()=>{
 const server=http.createServer((req,res)=>{const file=path.join(ROOT,decodeURIComponent(req.url.split('?')[0]).replace(/\/$/,'/index.html'));if(!file.startsWith(ROOT)||!fs.existsSync(file)||fs.statSync(file).isDirectory()){res.writeHead(404);return res.end();}res.setHeader('Content-Type',types[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(res);});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined});
 try{
 for(const width of [1400,400]){
  const context=await browser.newContext({viewport:{width,height:1000},timezoneId:'Africa/Lagos',acceptDownloads:true});const writes=[];const errors=[];let installed=false;const snapshots=[];
  await context.addInitScript(()=>{localStorage.setItem('emagrims_trial_notice_EMP-26_2026-12-05',String(Date.now()));});
  await context.route('https://fonts.googleapis.com/**',r=>r.abort());
  await context.route('**/*.supabase.co/**',async route=>{
   const req=route.request(),url=new URL(req.url());const json=(status,body)=>route.fulfill({status,contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify(body)});
   if(req.method()==='OPTIONS')return route.fulfill({status:204,headers:{'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'*'}});
   if(url.pathname.startsWith('/auth/v1/token'))return json(200,{access_token:'x.y.z',token_type:'bearer',expires_in:3600,refresh_token:'r',user:{id:UID,aud:'authenticated',email:'test@example.com'}});
   if(url.pathname.startsWith('/auth/v1/'))return json(200,{});
   if(url.pathname.startsWith('/rest/v1/rpc/'))return json(404,{code:'PGRST202',message:'Function not found'});
   const table=url.pathname.split('/').pop();
   if(table==='daily_machine_handover_reports'){
    if(!installed)return json(404,{code:'PGRST205',message:'Migration not installed'});
    if(req.method()==='POST'){const body=req.postDataJSON();const record={...body,id:'SNAP-'+(snapshots.length+1),revision:snapshots.length+1,created_at:new Date().toISOString()};snapshots.push(record);writes.push(table);return json(201,record);}
    return json(200,snapshots.filter(s=>s.report_date===url.searchParams.get('report_date')?.slice(3)&&s.project_scope===url.searchParams.get('project_scope')?.slice(3)));
   }
   if(req.method()!=='GET'){writes.push(table);return json(201,[]);}
   const rows=data[table]||[];const offset=+(url.searchParams.get('offset')||0);const limit=+(url.searchParams.get('limit')||1000);const page=rows.slice(offset,offset+limit);
   return json(200,/vnd.pgrst.object/.test(req.headers().accept||'')?(page[0]||null):page);
  });
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base+'/erp/',{waitUntil:'domcontentloaded'});await page.fill('[name=username]','olumide');await page.fill('[name=password]','test');await page.click('button[type=submit]');
  await page.locator('a[href="#/dailyStatus"]').waitFor({state:'attached'});await page.evaluate(()=>{location.hash='#/dailyStatus';});
  await page.getByLabel('Fault details for EMG-004',{exact:true}).waitFor();
  assert.match(await page.getByLabel('Fault details for EMG-004',{exact:true}).inputValue(),/Oil leak noticed/);
  assert.match(await page.getByLabel('Fault details for EMG-004',{exact:true}).inputValue(),/Oil around hose joint/);
  assert.equal(await page.getByLabel('Machine status for EMG-004',{exact:true}).inputValue(),'','Operations Completed must not confirm machine condition');
  assert.equal(await page.getByLabel('Review daily operations remarks for EMG-004',{exact:true}).isChecked(),false);
  await page.getByRole('button',{name:'View hose.png from OP-1',exact:true}).click();await page.getByRole('button',{name:'Close',exact:true}).click();
  await page.getByText('Preview / print daily report',{exact:true}).click();
  const button=page.getByRole('button',{name:'Preview Report',exact:true});await button.waitFor();await button.click();
  const frame=page.frameLocator('iframe[title="Daily machine status report preview"]');await frame.getByRole('heading',{name:'Daily Machine Status & Maintenance Handover',exact:true}).waitFor();
  await frame.getByText('Oil leak noticed at the end of the day',{exact:false}).first().waitFor();
  await frame.getByText('Inspection completed',{exact:false}).first().waitFor();assert.match(await frame.locator('body').innerText(),/No update submitted today/);
  assert.equal(await page.getByRole('button',{name:'Finalise / Save Revision'}).isDisabled(),true);
  await page.getByLabel('Machine report project',{exact:true}).selectOption('Blue Sky Project - Ajue-Ore');await button.click();
  await frame.getByRole('heading',{name:'Blue Sky Project - Ajue-Ore',exact:true}).waitFor();assert.ok(!(await frame.locator('body').innerText()).includes('REX Forestry'));
  const card=page.locator('.machine-status-card').filter({has:page.getByRole('heading',{name:'EMG-004',exact:true})});
  await page.getByLabel('Machine status for EMG-004',{exact:true}).selectOption('Breakdown');
  assert.equal(await card.locator('.machine-status-repair').getAttribute('open'),'');
  await page.getByLabel('Next action / tomorrow for EMG-004',{exact:true}).fill('Fit the new injector tomorrow');
  await page.getByLabel('Machine status for EMG-004',{exact:true}).selectOption('Active');
  assert.equal(await card.locator('.machine-status-repair').getAttribute('open'),null);
  assert.equal(await page.getByLabel('Next action / tomorrow for EMG-004',{exact:true}).inputValue(),'Fit the new injector tomorrow');
  await page.getByLabel('Machine status for EMG-004',{exact:true}).selectOption('Breakdown');
  const htmlWait=page.waitForEvent('download');await page.getByRole('button',{name:'Download HTML',exact:true}).click();const htmlDownload=await htmlWait;const htmlFile=await htmlDownload.path();const html=fs.readFileSync(htmlFile,'utf8');assert.match(html,/Injector fault/);assert.ok(!html.includes('<script'));
  if(width===1400){const printed=await context.newPage();await printed.setContent(html);const pdf=await printed.pdf({preferCSSPageSize:true,printBackground:true});assert.equal(pdf.subarray(0,4).toString(),'%PDF');if(process.env.OUTPUT_DIR)fs.writeFileSync(path.join(process.env.OUTPUT_DIR,'machine-status-print.pdf'),pdf);await printed.close();}
  const imageWait=page.waitForEvent('download');await page.getByRole('button',{name:'Download Images',exact:true}).click();const imageDownload=await imageWait;const png=fs.readFileSync(await imageDownload.path());assert.equal(png.readUInt32BE(16),1200);assert.ok(png.readUInt32BE(20)>500);
  if(process.env.OUTPUT_DIR){fs.mkdirSync(process.env.OUTPUT_DIR,{recursive:true});await page.locator('.machine-status-form').screenshot({path:path.join(process.env.OUTPUT_DIR,`entry-form-${width}.png`)});await page.screenshot({path:path.join(process.env.OUTPUT_DIR,`handover-${width}.png`),fullPage:true});await imageDownload.saveAs(path.join(process.env.OUTPUT_DIR,`mechanic-report-${width}.png`));}
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth+8),false,`No horizontal page overflow at ${width}px`);
  // Editing a confirmed report keeps the maintenance manager's own fault text;
  // imported source notes remain separately visible for review.
  await page.getByText('Previous reports',{exact:true}).click();await page.locator('.machine-status-history button[title="Edit"]').first().click();
  assert.equal(await page.getByLabel('Fault details for EMG-004',{exact:true}).inputValue(),'Injector fault');
  await page.getByLabel('Machine status for EMG-007',{exact:true}).selectOption('Active');
  const reviewAlert=page.waitForEvent('dialog').then(async alert=>{assert.match(alert.message(),/Review the daily operations/);await alert.accept();});await page.getByRole('button',{name:'Save Changes',exact:true}).click();await reviewAlert;
  await page.getByLabel('Review daily operations remarks for EMG-004',{exact:true}).check();
  // Simulate an already persisted review in the offline store for revision tests.
  await page.evaluate(async()=>{const {store}=await import('/erp/js/store.js');const m=await import('/erp/js/machineHandover.js');const r=store.get('machineStatusReports')[0];const line=r.lines.find(l=>l.equipment==='EMG-004');const source=m.operationsHandoverSource(store.get('operations'),{date:r.date,project:r.project,equipment:'EMG-004'});const previous=m.readHandover(line.notes);line.notes=m.writeHandover(previous.fault,{...previous,operationsReview:source.token});});
  installed=true;await page.getByLabel('Machine report project',{exact:true}).selectOption('REX Forestry Project - Kangidi');await page.getByLabel('Machine report project',{exact:true}).selectOption('Blue Sky Project - Ajue-Ore');await button.click();await frame.getByRole('heading',{name:'Blue Sky Project - Ajue-Ore',exact:true}).waitFor();
  const finalise=page.getByRole('button',{name:'Finalise / Save Revision'});await finalise.waitFor();await page.waitForFunction(()=>!Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Finalise / Save Revision')?.disabled);
  page.once('dialog',dialog=>dialog.accept());await finalise.click();await frame.getByText(/FINALISED · Revision 1/).waitFor();assert.equal(snapshots.length,1);assert.equal(snapshots[0].project_scope,'Blue Sky Project - Ajue-Ore');assert.equal(await finalise.isDisabled(),true);
  assert.deepEqual(errors,[]);assert.deepEqual(writes.filter(t=>!['erp_notifications','staff_action_items','daily_machine_handover_reports'].includes(t)),[],'Preview and downloads must not write operational or financial data');
  await page.evaluate(async()=>{const session=await import('/erp/js/session.js');session.setCurrentEmployeeId('EMP-SUP');location.hash='#/operations';});
  await page.waitForFunction(()=>location.hash==='#/operations');await page.evaluate(()=>{location.hash='#/dailyStatus';});await page.getByText('Preview / print daily report',{exact:true}).click();await button.waitFor();
  await page.evaluate(()=>{document.querySelectorAll('dialog[open]').forEach(d=>d.close());});
  assert.deepEqual(await page.getByLabel('Machine report project',{exact:true}).locator('option').allTextContents(),['Blue Sky Project - Ajue-Ore']);
  await button.click();await frame.getByRole('heading',{name:'Blue Sky Project - Ajue-Ore',exact:true}).waitFor();assert.ok(!(await frame.locator('body').innerText()).includes('REX Forestry'));
  console.log(`PASS ${width}px: project/all-project preview, supervisor scope, carried faults, handover fields, HTML and PNG, no operational writes`);
  await context.close();
 }
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(e=>{console.error(e);process.exitCode=1;});
