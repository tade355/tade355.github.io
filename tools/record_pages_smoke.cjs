// Synthetic local table interaction test. No login, production data or writes.
const fs=require('fs'),path=require('path'),http=require('http'),assert=require('node:assert/strict');
const {chromium}=require('playwright-core');const root=path.resolve(__dirname,'..');
(async()=>{
 const original=fs.readFileSync(path.join(root,'tools/smoke_test.cjs'),'utf8');const a=original.indexOf('function builtIn()'),b=original.indexOf('// Elements that stick');const today='2026-12-11',UID='00000000-0000-0000-0000-000000000001',T=(iso,d)=>{const x=new Date(iso+'T00:00:00Z');x.setUTCDate(x.getUTCDate()+d);return x.toISOString().slice(0,10);};const data=new Function('today','UID','T',original.slice(a,b)+';return builtIn();')(today,UID,T);
 const server=http.createServer((req,res)=>{if(req.url==='/test.html'){res.setHeader('Content-Type','text/html');return res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/erp/css/style.css"><main id="view" style="padding:16px;min-width:0"></main><div id="modalRoot"></div>');}const file=path.resolve(root,'.'+req.url.split('?')[0]);if(!file.startsWith(root+path.sep)||!fs.existsSync(file)){res.writeHead(404);return res.end();}res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/plain');fs.createReadStream(file).pipe(res);});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});let checks=0;
 try{for(const width of [390,1440]){
 const context=await browser.newContext({viewport:{width,height:1000}});await context.route('**/*.supabase.co/**',r=>{const req=r.request(),url=new URL(req.url()),name=url.pathname.split('/').pop();if(url.pathname.includes('/rpc/'))return r.fulfill({status:404,contentType:'application/json',body:JSON.stringify({code:'PGRST202',message:'Optional setup not in fixture'})});const rows=data[name]||[],single=/vnd.pgrst.object/.test(req.headers().accept||'');return r.fulfill({status:200,contentType:'application/json',body:JSON.stringify(single?(rows[0]||null):rows)});});
 const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('http://127.0.0.1:'+server.address().port+'/test.html');
 const paths=await page.evaluate(async()=>{const {store}=await import('/erp/js/store.js');await store.init({sessionReady:true});store.assertComplete=()=>{};(await import('/erp/js/session.js')).setCurrentEmployeeId('EMP-26');(await import('/erp/js/ui.js')).initModalRoot();window.routes=(await import('/erp/js/router.js')).ROUTES;return routes.filter(r=>!r.legacyAlias&&!r.hideFromNav).map(r=>r.path);});
 for(const name of paths){const start=errors.length;await page.evaluate(async name=>{const root=document.querySelector('#view');root.replaceChildren();const fn=await routes.find(r=>r.path===name).load();fn(root);},name);await page.waitForTimeout(150);
 const tabs=await page.locator('#view .tab-btn').allTextContents();
 const verify=async label=>{assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'Overflow '+width+' '+label);assert.equal(errors.length,start,errors.slice(start).join(';'));checks++;};
 await verify(name);for(const tab of tabs){const exact=page.locator('#view .tab-btn').filter({hasText:new RegExp('^'+tab.replace(/[.*+?^${}()|[]\\]/g,'\\$&')+'$')});if(await exact.count()===1){await exact.click({timeout:1500});await page.waitForTimeout(80);await verify(name+' / '+tab);}}
 console.log('PASS '+width+' '+name);
 }
 await context.close();}}
 finally{await browser.close();server.close();}
 console.log('PASS: '+checks+' page/tab layouts, no script errors or horizontal page overflow.');
})().catch(e=>{console.error(e);process.exitCode=1;});
