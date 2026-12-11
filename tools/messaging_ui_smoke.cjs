// Local, synthetic mobile/desktop test. All Supabase requests are mocked.
const fs=require('fs'),path=require('path'),http=require('http'),assert=require('node:assert/strict');
const {chromium}=require('playwright-core');const root=path.resolve(__dirname,'..');
(async()=>{
 const server=http.createServer((req,res)=>{
  if(req.url==='/test.html'){res.setHeader('Content-Type','text/html');return res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/erp/css/style.css"><main id="root" style="padding:12px"></main><div id="modalRoot"></div>');}
  const file=path.resolve(root,'.'+decodeURIComponent(req.url.split('?')[0]));if(!file.startsWith(root+path.sep)||!fs.existsSync(file)){res.writeHead(404);return res.end();}res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/plain');fs.createReadStream(file).pipe(res);
 });await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
 try{for(const width of [390,1280])for(const theme of ['light','dark']){
  const context=await browser.newContext({viewport:{width,height:900}});let inbox=[],rows=[],attempts=[],failed=false;
  await context.route('**/*.supabase.co/**',async route=>{
   const req=route.request(),url=new URL(req.url()),data=req.postDataJSON();let result=[];
   if(url.pathname.endsWith('erp_chat_directory'))result={staff:[{id:'A',name:'Test Operator'},{id:'B',name:'Test Manager'}],projects:['Test Project']};
   else if(url.pathname.endsWith('erp_chat_inbox'))result=inbox;
   else if(url.pathname.endsWith('erp_chat_open')){inbox=[{id:'11111111-1111-1111-1111-111111111111',title:'Test Manager',kind:'direct',unread:0}];result=inbox[0].id;}
   else if(url.pathname.endsWith('erp_chat_send')){
    attempts.push(data);if(!failed){failed=true;return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({message:'Temporary connection failure'})});}
    if(!rows.some(r=>r.id===data.p_id))rows.push({id:data.p_id,seq:1,sender_id:'A',body:data.p_body,record_path:data.p_record_path,created_at:'2026-12-11T13:00:00Z'});result=data.p_id;
   }else if(url.pathname.endsWith('/erp_messages'))result=url.searchParams.get('seq')?.startsWith('gt.')?[]:rows;
   else if(url.pathname.endsWith('/erp_message_reads'))result=[{employee_id:'B',last_seq:1}];
   return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(result)});
  });
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(`http://127.0.0.1:${server.address().port}/test.html`);
  await page.evaluate(async theme=>{document.documentElement.dataset.theme=theme;(await import('/erp/js/session.js')).setCurrentEmployeeId('A');(await import('/erp/js/ui.js')).initModalRoot();(await import('/erp/js/views/messages.js')).renderMessages(document.querySelector('#root'));},theme);
  await page.getByRole('button',{name:'New message',exact:true}).click();
  await page.getByRole('searchbox',{name:'Search staff'}).fill('Te');
  await page.getByRole('button',{name:'Test Manager',exact:true}).click();
  await page.getByRole('button',{name:'Open conversation',exact:true}).click();
  await page.getByRole('textbox',{name:'Message',exact:true}).fill('A work update <script>unsafe()</script>');
  await page.getByRole('button',{name:'Send',exact:true}).click();
  await page.getByRole('button',{name:'Retry',exact:true}).waitFor();
  assert.match(await page.getByRole('textbox',{name:'Message',exact:true}).inputValue(),/work update/);
  await page.getByRole('button',{name:'Retry',exact:true}).click();
  await page.locator('.message-bubble').waitFor();
  assert.equal(attempts.length,2);assert.equal(attempts[0].p_id,attempts[1].p_id);
  assert.equal(await page.locator('.message-bubble script').count(),0,'message text must never become HTML');
  assert.match(await page.locator('.message-bubble').innerText(),/2:00 pm.*Read/i);
  assert.equal(await page.getByRole('textbox',{name:'Message',exact:true}).inputValue(),'');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'no sideways page overflow');
  if(width===390){assert.equal(await page.locator('.message-inbox').isVisible(),false);await page.getByRole('button',{name:'← Conversations'}).click();assert.equal(await page.locator('.message-inbox').isVisible(),true);}
  assert.deepEqual(errors,[]);await page.screenshot({path:path.resolve(root,'..',`erp-messages-${width}-${theme}.png`),fullPage:true});
  await context.close();console.log(`PASS: ${width}px ${theme}, staff search, retry, deduplication, safe rendering, read status and mobile navigation.`);
 }}finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
