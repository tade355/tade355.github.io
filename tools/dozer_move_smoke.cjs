// Offline browser check of Fleet > Roster > Move / Demobilize Dozer. All Supabase calls use fixtures.
// NODE_PATH must include playwright-core; CHROMIUM_PATH may point to Chrome.
const fs=require('fs');const path=require('path');const http=require('http');const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const ROOT=path.resolve(__dirname,'..');const UID='00000000-0000-0000-0000-000000000001';
const K='REX Forestry Project - Kangidi',B='Blue Sky Project - Ajue-Ore';
const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Lagos',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const stamp='2026-12-01T08:00:00+00:00';
const seed={employees:[{id:'EMP-26',name:'Report Tester',role:'Chief Operations Officer',status:'Active',access_tier:'Admin',auth_user_id:UID,is_owner:true,updated_at:stamp},
 {id:'EMP-OP',name:'Test Operator',role:'Operator',status:'Active',access_tier:'Staff',assigned_project:K,assigned_dozer:'EMG-006',updated_at:stamp}],
 projects:[{id:'P1',name:B,status:'Active'},{id:'P2',name:K,status:'Active'},{id:'P3',name:'Delta State Project',status:'Completed'}],
 inventory:[{id:'I1',name:'EMG-006',category:'Heavy Equipment',current_project:K,current_project_since:'2026-11-01',fleet_status:'Active',ownership:'Company',updated_at:stamp},
  {id:'I2',name:'EMG-007',category:'Heavy Equipment',current_project:B,fleet_status:'Active',ownership:'Company',updated_at:stamp}],
 dozer_movements:[],
 operations:[{id:'OP-1',date:'2026-12-09',site_name:K,equipment:'EMG-006',hours_worked:8,status:'Completed'}]};
let data;let missing=false;
const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.json':'application/json'};
(async()=>{
 const server=http.createServer((req,res)=>{const file=path.join(ROOT,decodeURIComponent(req.url.split('?')[0]).replace(/\/$/,'/index.html'));if(!file.startsWith(ROOT)||!fs.existsSync(file)||fs.statSync(file).isDirectory()){res.writeHead(404);return res.end();}res.writeHead(200,{'content-type':types[path.extname(file)]||'application/octet-stream'});fs.createReadStream(file).pipe(res);});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined});
 try{
  for(const width of [1400,400]){
   data=structuredClone(seed);missing=(width===400);const patches=[];const errors=[];
   const context=await browser.newContext({viewport:{width,height:1000},timezoneId:'Africa/Lagos'});
   await context.addInitScript(()=>{localStorage.setItem('emagrims_trial_notice_EMP-26_2026-12-05',String(Date.now()));});
   await context.route('https://fonts.googleapis.com/**',r=>r.abort());
   await context.route('**/*.supabase.co/**',async route=>{
    const req=route.request(),url=new URL(req.url());const json=(status,body)=>route.fulfill({status,contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify(body)});
    if(req.method()==='OPTIONS')return route.fulfill({status:204,headers:{'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'*'}});
    if(url.pathname.startsWith('/auth/v1/token'))return json(200,{access_token:'x.y.z',token_type:'bearer',expires_in:3600,refresh_token:'r',user:{id:UID,aud:'authenticated',email:'test@example.com'}});
    if(url.pathname.startsWith('/auth/v1/'))return json(200,{});
    if(url.pathname.endsWith('/rpc/erp_field_reference_data'))return json(200,null);
    if(url.pathname.endsWith('/rpc/next_record_id'))return json(200,req.postDataJSON().p_prefix+'-'+(100+Math.floor(Math.random()*800)));
    if(url.pathname.endsWith('/rpc/save_record_checked')){
     const p=req.postDataJSON();const row=(data[p.p_table]||[]).find(r=>r.id===p.p_row.id);
     patches.push({table:p.p_table,id:p.p_row.id,body:p.p_row});if(row)Object.assign(row,p.p_row,{updated_at:new Date().toISOString()});
     return json(200,null);
    }
    if(url.pathname.startsWith('/rest/v1/rpc/'))return json(404,{code:'PGRST202',message:'Function not found'});
    const table=url.pathname.split('/').pop();const wantsObject=/vnd.pgrst.object/.test(req.headers().accept||'');
    if(table==='dozer_movements'&&missing)return json(404,{code:'PGRST205',message:'Could not find the table'});
    if(req.method()==='POST'&&data[table]){const body=req.postDataJSON();const row={...(Array.isArray(body)?body[0]:body),created_at:new Date().toISOString(),updated_at:new Date().toISOString()};data[table].push(row);patches.push({table,id:row.id,body:row,created:true});return json(201,wantsObject?row:[row]);}
    if(req.method()==='PATCH'){
     const body=req.postDataJSON();const id=(url.searchParams.get('id')||'').slice(3);const row=(data[table]||[]).find(r=>r.id===id);
     patches.push({table,id,body});if(row)Object.assign(row,body,{updated_at:new Date().toISOString()});
     return json(200,wantsObject?(row||null):(row?[row]:[]));
    }
    if(req.method()!=='GET')return json(201,[]);
    let rows=data[table]||[];const idq=url.searchParams.get('id');if(idq)rows=rows.filter(r=>r.id===idq.slice(3));
    const offset=+(url.searchParams.get('offset')||0);const limit=+(url.searchParams.get('limit')||1000);const page=rows.slice(offset,offset+limit);
    return json(200,wantsObject?(page[0]||null):page);
   });
   const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));const dialogs=[];page.on('dialog',d=>{dialogs.push(d.message());d.accept();});
   await page.goto(base+'/erp/',{waitUntil:'domcontentloaded'});await page.fill('[name=username]','olumide');await page.fill('[name=password]','test');await page.click('button[type=submit]');
   await page.locator('a[href="#/fleet"]').waitFor({state:'attached'});await page.evaluate(()=>{location.hash='#/fleet';});
   await page.getByRole('button',{name:'Move / Demobilize Dozer'}).waitFor();
   await page.getByRole('button',{name:'Move / Demobilize Dozer'}).click();
   const dialog=page.locator('.modal-dialog');await dialog.waitFor();
   await dialog.locator('select').first().selectOption({label:'EMG-006 — '+K});
   assert.match(await dialog.innerText(),/Now on REX Forestry Project - Kangidi/);
   const toOptions=await dialog.locator('select').nth(1).locator('option').allTextContents();
   assert.deepEqual(toOptions,['— Demobilise only (no new project) —',B],'only active projects other than the current one');
   // Leaving before the last report is refused.
   await dialog.locator('input[type=date]').first().fill('2026-12-08');await dialog.locator('select').nth(1).selectOption(B);
   await dialog.getByRole('button',{name:'Save move'}).click();
   assert.match(await dialog.locator('[role=status]').innerText(),/cannot leave before that day/);
   assert.equal(patches.length,0);
   // A valid move saves the dozer first, then its operator.
   await dialog.locator('input[type=date]').first().fill('2026-12-10');await dialog.locator('input[type=date]').nth(1).fill('2026-12-11');
   await dialog.getByRole('button',{name:'Save move'}).click();
   await page.locator('.modal-dialog').waitFor({state:'detached'});
   assert.deepEqual(patches.filter(p=>!p.created).map(p=>[p.table,p.id]),[['inventory','I1'],['employees','EMP-OP']]);
   assert.equal(patches[0].body.current_project,B);assert.equal(patches[0].body.current_project_since,'2026-12-11');assert.equal(patches[0].body.demobilized_at,null);
   assert.equal(patches[0].body.deployment_from,K);assert.equal(patches[1].body.assigned_project,B);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth+8),false,'no sideways scroll');
   assert.deepEqual(errors,[]);
   if(!missing){
    const log=patches.find(p=>p.table==='dozer_movements'&&p.created);
    assert.ok(log,'the move is logged: '+JSON.stringify(dialogs)+JSON.stringify(patches.map(p=>p.table)));
    assert.deepEqual([log.body.equipment,log.body.from_project,log.body.to_project,log.body.left_on,log.body.started_on,log.body.operators],['EMG-006',K,B,'2026-12-10','2026-12-11','Test Operator']);
    // The Movements tab lists it and the latest entry can be corrected, which also corrects the dozer.
    await page.getByRole('tab',{name:'Movements',exact:true}).click();
    await page.locator('table tbody tr').first().waitFor();
    assert.match(await page.locator('table tbody tr').first().innerText(),/EMG-006/);
    patches.length=0;
    await page.locator('table tbody tr').first().getByTitle('Edit').click();
    const edit=page.locator('.modal-dialog');await edit.waitFor();
    assert.match(await edit.innerText(),/latest movement of EMG-006/);
    await edit.locator('input[name=startedOn]').fill('2026-12-12');await edit.locator('textarea[name=notes]').fill('Arrived a day later');
    await edit.getByRole('button',{name:'Save correction'}).click();
    await edit.waitFor({state:'detached'});
    assert.deepEqual(patches.map(p=>p.table),['dozer_movements','inventory']);
    assert.equal(patches[0].body.started_on,'2026-12-12');assert.equal(patches[1].body.current_project_since,'2026-12-12');
    assert.match(await page.locator('table tbody tr').first().innerText(),/12 Dec 2026/);
    await page.getByRole('tab',{name:'Roster',exact:true}).click();
   } else {
    assert.ok(dialogs.some(m=>/20261218_dozer_movements\.sql/.test(m)),'tells the owner to run the migration');
    await page.getByRole('tab',{name:'Movements',exact:true}).click();
    await page.getByText(/movement log is not set up yet/).waitFor();
    await page.getByRole('tab',{name:'Roster',exact:true}).click();
   }
   assert.deepEqual(errors,[]);
   // Demobilise only.
   patches.length=0;data.inventory[0].current_project_since='2026-12-11';
   await page.getByRole('button',{name:'Move / Demobilize Dozer'}).click();await dialog.waitFor();
   await dialog.locator('select').first().selectOption({label:'EMG-006 — '+B});
   await dialog.locator('input[type=date]').first().fill('2026-12-15');
   await dialog.getByRole('button',{name:'Save move'}).click();
   await page.locator('.modal-dialog').waitFor({state:'detached'});
   assert.equal(patches[0].body.current_project,null);assert.equal(patches[0].body.demobilized_at,'2026-12-15');assert.equal(patches[0].body.fleet_status,'Idle');
   assert.deepEqual(patches[1].body.assigned_dozer,null);
   assert.deepEqual(errors,[]);
   console.log('Move dozer OK at',width);
   await context.close();
  }
 }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exit(1);});
