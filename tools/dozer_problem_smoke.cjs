// Offline browser check of Machine Status & Maintenance > Suggested problems. All Supabase calls use fixtures.
// NODE_PATH must include playwright-core; CHROMIUM_PATH may point to Chrome.
const fs=require('fs');const path=require('path');const http=require('http');const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const ROOT=path.resolve(__dirname,'..');const UID='00000000-0000-0000-0000-000000000001';
const K='REX Forestry Project - Kangidi',B='Blue Sky Project - Ajue-Ore';
const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Lagos',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const stamp='2026-12-01T08:00:00+00:00';
const daysAgo=n=>{const d=new Date(today+'T00:00:00Z');d.setUTCDate(d.getUTCDate()-n);return d.toISOString().slice(0,10);};
const fr=(id,days,equipment,text,amount=20000)=>({id,date:daysAgo(days),project:K,equipment,cost_head:'Maintenance',status:'Approved',description:text,updated_at:stamp,fund_request_items:[{id:id+'-1',description:text,amount,sort_order:0}]});
const seed={employees:[{id:'EMP-26',name:'Report Tester',role:'Chief Operations Officer',status:'Active',access_tier:'Admin',auth_user_id:UID,is_owner:true,updated_at:stamp}],
 projects:[{id:'P2',name:K,status:'Active'}],
 inventory:[{id:'I1',name:'EMG-006',category:'Heavy Equipment',current_project:K,fleet_status:'Active',ownership:'Company',updated_at:stamp},
  {id:'I2',name:'EMG-007',category:'Heavy Equipment',current_project:K,fleet_status:'Active',ownership:'Company',updated_at:stamp}],
 fund_requests:[fr('FR-501',12,'EMG-006','Hydraulic hose x2'),fr('FR-502',3,'EMG-006','Hydraulic cylinder seal kit'),fr('FR-503',2,'EMG-007','Track roller broken, machine down'),fr('FR-504',4,'EMG-007','Lunch for staff')],
 dozer_issues:[],dozer_problem_decisions:[],maintenance_logs:[],operations:[]};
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
    if(table==='dozer_problem_decisions'&&missing)return json(404,{code:'PGRST205',message:'Could not find the table'});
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
   await page.locator('a[href="#/dailyStatus"]').first().waitFor({state:'attached'});await page.evaluate(()=>{location.hash='#/dailyStatus';});
   await page.getByRole('tab',{name:'Suggested problems'}).click();
   await page.getByText('2 suggested problems').waitFor();
   const text=await page.locator('.maintenance-case-list').innerText();
   assert.match(text,/EMG-006[\s\S]*Hydraulics[\s\S]*2 times in 30 days/);
   assert.match(text,/EMG-007[\s\S]*Undercarriage[\s\S]*failing/);
   assert.doesNotMatch(text,/Lunch/);
   assert.equal(data.dozer_issues.length,0,'nothing is logged until a person confirms');
   // Confirm raises a real fault case and remembers the decision.
   const first=page.locator('article.issue-card').filter({hasText:'EMG-007'});
   await first.getByRole('button',{name:/Confirm/}).click();
   await page.getByText('1 suggested problem').waitFor();
   assert.equal(data.dozer_issues.length,1);
   assert.equal(data.dozer_issues[0].equipment,'EMG-007');assert.equal(data.dozer_issues[0].project,K);assert.equal(data.dozer_issues[0].priority,'Urgent');
   assert.match(data.dozer_issues[0].description,/^\[Suggested: Undercarriage\]/);
   if(!missing){
    assert.equal(data.dozer_problem_decisions.length,1);assert.equal(data.dozer_problem_decisions[0].status,'Confirmed');
    // Dismiss hides the other one.
    await page.locator('article.issue-card').filter({hasText:'EMG-006'}).getByRole('button',{name:'Dismiss'}).click();
    await page.getByText('0 suggested problems').waitFor();
    assert.equal(data.dozer_problem_decisions.length,2);assert.equal(data.dozer_problem_decisions[1].status,'Dismissed');
   } else {
    await page.getByText(/20261219_dozer_problem_decisions\.sql/).waitFor();
    assert.equal(await page.locator('article.issue-card').filter({hasText:'EMG-006'}).getByRole('button',{name:'Dismiss'}).isDisabled(),true);
   }
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth+8),false,'no sideways scroll');
   assert.deepEqual(errors,[]);
   console.log('Suggested problems OK at',width);
   await context.close();
  }
 }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exit(1);});
