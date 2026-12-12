// Offline smoke test: serves the repo, replaces Supabase with a small fake, signs in as an Admin and opens every
// page (and every tab on it) at desktop and phone width. Fails on any script error or sideways page scroll.
//   node tools/smoke_test.cjs                 # built-in tiny dataset
//   FIXTURE=rows.json node tools/smoke_test.cjs   # {"table_name": [snake_case rows]} to test with real-shaped data
// No password or network is needed. Chromium: set CHROMIUM_PATH if it is not found.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');

const ROOT = path.resolve(__dirname, '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.xlsx': 'application/octet-stream' };
const UID = '00000000-0000-0000-0000-000000000001';
const T = (iso, d) => { const x = new Date(iso + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + d); return x.toISOString().slice(0, 10); };
const today = new Date().toISOString().slice(0, 10);

function builtIn() {
  const ops = [0, 1, 2].map((i) => ({ id: `OP-${i}`, date: T(today, -i), site_name: 'REX Forestry Project - Kangidi', operation_type: 'Phase 1', equipment: 'EMG-004', operator_id: 'EMP-11', supervisor_id: 'EMP-1', hours_worked: 8, quantity: 1.2, fuel_used: 200, closing_diesel: 50, time_resumed: '07:00', time_closed: '15:00' }));
  return {
    employees: [
      { id: 'EMP-26', name: 'Olumide Davidson', role: 'Chief Operations Officer', department: 'Administration', status: 'Active', access_tier: 'Admin', auth_user_id: UID, is_owner: true },
      { id: 'EMP-1', name: 'Oki Christopher', role: 'General Manager/Site Manager', department: 'Administration', status: 'Active', access_tier: 'Supervisor' },
      { id: 'EMP-11', name: 'Adebayo Tope', role: 'Operator/EMG004', department: 'Operations', status: 'Active', access_tier: 'Staff' },
    ],
    projects: [{ id: 'PRJ-1', name: 'REX Forestry Project - Kangidi', status: 'Active', client: 'Rex' }],
    inventory: [{ id: 'INV-1', name: 'EMG-004', category: 'Heavy Equipment', ownership: 'Company', fleet_status: 'Active', current_project: 'REX Forestry Project - Kangidi', quantity: 1, reorder_level: 0 }],
    operations: ops.map((r,i)=>({...r,opening_diesel:i===0?250:250,diesel_supplied:200,manager_diesel_supplied:200,measured_closing_diesel:i===0?50:null,diesel_safeguard_version:i===0?1:null,diesel_finalized:i===0?true:null})),
    machine_status_reports:[{id:'MS1',date:today,project:'REX Forestry Project - Kangidi',submitted_by:'EMP-1',machine_status_report_lines:[{equipment:'EMG-004',status:'Active',notes:'Ready',sort_order:0}]}],
    diesel_stock_counts:[{id:'SC1',date:T(today,-1),project:'REX Forestry Project - Kangidi',counted_litres:0},{id:'SC2',date:today,project:'REX Forestry Project - Kangidi',counted_litres:0}],
    diesel_receipts:[{id:'DR1',date:today,project:'REX Forestry Project - Kangidi',litres:200}],
    fund_requests: [{ id: 'FR-1', date: today, description: 'Oil for Tope', status: 'Approved', approved_amount:100000,paid_amount:0,cost_head: 'Maintenance', submitted_by: 'EMP-1', project: 'REX Forestry Project - Kangidi', fund_request_items: [{ description: 'Engine oil', amount: 100000,account_name:'Test recipient',bank_name:'Test bank',account_number:'TEST-ACCOUNT', sort_order: 0 }] }],
    diesel_site_distributions: [{id:'DSD-T',date:today,project:'REX Forestry Project - Kangidi',equipment:'EMG-004',purpose:'Dozer',litres:200},{ id: 'DSD-1', date: T(today, -1), equipment: 'EMG-004', litres: 250, project: 'REX Forestry Project - Kangidi' }],
    fuel_credit_collections: [{ id: 'FCC-1', date: T(today, -1), station: 'Midejab Ltd', fuel_type: 'Diesel', litres: 500, unit_price: 1900, notes: '' }],

  };
}


// Elements that stick out past the screen and are not inside something that scrolls on its own.
const offenders = (page) => page.evaluate(() => {
  const scrolls = (e) => { for (let n = e.parentElement; n && n !== document.body; n = n.parentElement) { const o = getComputedStyle(n).overflowX; if (o === 'auto' || o === 'scroll') return true; } return false; };
  const out = [];
  document.querySelectorAll('main.view *').forEach((e) => {
    const r = e.getBoundingClientRect();
    if (r.width && r.right > window.innerWidth + 4 && !scrolls(e)) out.push(`${e.tagName.toLowerCase()}.${String(e.className).split(' ')[0] || '-'} (${Math.round(r.right)}px)`);
  });
  return [...new Set(out)].slice(0, 3).join(', ');
});

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let p = decodeURIComponent(req.url.split('?')[0]);
      if (p.endsWith('/')) p += 'index.html';
      const file = path.join(ROOT, p);
      if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
      fs.createReadStream(file).pipe(res);
    }).listen(0, '127.0.0.1', () => resolve(server));
  });
}

(async () => {
  const data = process.env.FIXTURE ? JSON.parse(fs.readFileSync(process.env.FIXTURE, 'utf8')) : builtIn();
  data.machine_status_reports.push({id:'MS2',date:today,project:'Blue Sky Project - Ajue-Ore',submitted_by:'EMP-1',machine_status_report_lines:[{equipment:'EMG-007',status:'Active',notes:'Other-project history'}]}); const writes = [];
  if(process.env.ACTOR==='Supervisor'){data.employees[0].auth_user_id=null;data.employees[1].auth_user_id=UID;data.employees[1].assigned_project='REX Forestry Project - Kangidi';}
  data.projects.push({id:'PRJ-2',name:'Blue Sky Project - Ajue-Ore',status:'Active'});
  const server = await startServer();
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  const problems = [];
  const routes = ['projectWorkspace'];

  for (const width of (process.env.WIDTHS||'1400,400').split(',').map(Number)) {
    let allowanceClaimed=false,allowanceSubmissions=0;
    const ctx = await browser.newContext({ viewport: { width, height: 900 } });
    await ctx.route('**/*.supabase.co/**', async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const json = (status, body) => route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
      if (url.pathname.startsWith('/auth/v1/token')) return json(200, { access_token: 'x.y.z', token_type: 'bearer', expires_in: 3600, refresh_token: 'r', user: { id: UID, aud: 'authenticated', email: 'olumide@emagrims-erp.app' } });
      if (url.pathname.startsWith('/auth/v1/')) return json(200, {});
      if (url.pathname.startsWith('/rest/v1/rpc/')) {
        const name = url.pathname.split('/').pop();
        if(name==='multi_activity_reports_version')return json(200,1);
        if(name==='erp_allowance_request_operators')return json(200,[{id:'EMP-11',name:'Test operator',project:'REX Forestry Project - Kangidi'}]);
        if(name==='erp_operator_allowance_request_preview')return json(200,{employeeId:'EMP-11',canRequest:true,through:T(today,-1),latestCompletedDate:T(today,-1),cycleStart:allowanceClaimed?today:today.slice(0,7)+'-01',cycleEarned:allowanceClaimed?0:80000,cyclePaid:0,broughtForward:allowanceClaimed?100000:20000,outstanding:100000,claimable:allowanceClaimed?0:80000,version:allowanceClaimed?'claimed':'reviewed',claims:allowanceClaimed?[{requestId:'FR-CLAIM',from:today.slice(0,7)+'-01',to:T(today,-1),amount:80000,paid:0,status:'Pending'}]:[],rows:[],beneficiary:{name:'Test Operator',number:'0000000000',bank:'Test Bank'}});
        if(name==='submit_operator_allowance_claim'){
          const p=req.postDataJSON();if(allowanceClaimed||p.p_version!=='reviewed'||p.p_employee!=='EMP-11'||p.p_end!==T(today,-1))return json(409,{message:'Period already requested or records changed'});
          allowanceClaimed=true;allowanceSubmissions++;return json(200,{requestId:'FR-CLAIM',amount:80000});
        }
        if(name==='diesel_safeguards_version')return json(200,1); if(name==='fund_request_signature_states')return json(200,[{request_id:'FR-1',b_status:'Recommended',a_status:'Pending',signed_hash:'v1',current_hash:'v1',authorized_amount:100000}]);
        if(name==='record_signed_fund_request_payment'){const p=req.postDataJSON();writes.push(p);data.fund_requests[0].status='Paid';data.fund_requests[0].paid_amount=p.p_amount;data.fund_request_payments=[{id:'FRP-'+p.p_token,request_id:p.p_id,date:p.p_date,reference:p.p_reference,amount:p.p_amount}];return json(200,{});}
        if (name === 'erp_field_reference_data') return json(200, null);
        if (name === 'next_record_id') return json(200, 'NEW-1');
        return json(404, { code: 'PGRST202', message: 'Could not find the function public.' + name });
      }
      if (url.pathname.startsWith('/rest/v1/')) {
        const table = url.pathname.split('/').pop();
        if (req.method() !== 'GET') { writes.push(`${req.method()} ${table}`); return json(201, []); }
        const rows = data[table] || [];
        const offset = +(url.searchParams.get('offset') || 0);
        const limit = +(url.searchParams.get('limit') || rows.length || 1);
        const single = /vnd.pgrst.object/.test(req.headers().accept || '');
        const page = rows.slice(offset, offset + limit);
        return json(200, single ? (page[0] || null) : page);
      }
      return json(404, {});
    });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|favicon|net::ERR/.test(m.text())) errors.push('console: ' + m.text()); });
    await page.goto(`${base}/erp/`, { waitUntil: 'load' });
    await page.fill('input[name=username]', 'olumide');
    await page.fill('input[name=password]', 'test-password');
    await page.click('button[type=submit]');
    await page.waitForSelector('main.view', { timeout: 20000 });
    await page.getByRole('button',{name:'Continue to ERP',exact:true}).click({timeout:1000}).catch(()=>{});
    if(!page.url().includes('#/home'))throw Error('Fresh sign-in did not land on My Work Today');
    await page.getByRole('heading',{name:'My Work Today',exact:true}).waitFor();
    for(const [id,accessTier,role,expected] of [['EMP-26','Admin','Chief Operations Officer','COO'],['EMP-28','Admin','Chief Executive Officer','CEO'],['ACCT','Accounts','Accountant','Accounts'],['SUP','Supervisor','Site manager','Site supervision'],['EMP-27','Staff','HR','HR'],['EMP-8','Staff','Maintenance manager','Maintenance'],['OPERATOR','Staff','Operator','Operator'],['OTHER','Staff','Staff','Staff']]){
      await page.evaluate(async({id,accessTier,role})=>{
        const {store}=await import('/erp/js/store.js');const session=await import('/erp/js/session.js');
        if(!store.find('employees',id))store.get('employees').push({id,name:'Test '+id,status:'Active',accessTier,role,assignedProject:'REX Forestry Project - Kangidi'});
        session.setCurrentEmployeeId(id);const {renderHome}=await import('/erp/js/views/home.js');renderHome(document.querySelector('main.view'));
      },{id,accessTier,role});
      await page.getByRole('button',{name:'Refresh my work',exact:true}).waitFor();await page.waitForTimeout(120);
      if(!(await page.locator('.role-home').innerText()).includes(expected))throw Error('Missing role '+expected);
      if(['OPERATOR','OTHER','EMP-8','SUP','EMP-27'].includes(id)&&await page.locator('.role-home a[href*="queue=payments"]').count())throw Error('Finance shortcut leaked to '+id);
      const over=await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth);if(over>8)throw Error('Home overflow '+id+' '+width+': '+over);
      if(id==='EMP-26')await page.screenshot({path:'home-COO-'+width+'.png',fullPage:true});
      await page.evaluate(()=>document.documentElement.setAttribute('data-theme','dark'));
      if(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)>8)throw Error('Dark home overflow '+id);
      if(id==='EMP-26')await page.screenshot({path:'home-COO-dark-'+width+'.png',fullPage:true});
      await page.evaluate(()=>document.documentElement.setAttribute('data-theme','light'));
    }
    await page.evaluate(async()=>{
      const {store}=await import('/erp/js/store.js');store.get('employees').push({id:'EMP-35',name:'Test Gladness',status:'Active',accessTier:'Accounts'});
      (await import('/erp/js/session.js')).setCurrentEmployeeId('EMP-35');(await import('/erp/js/views/home.js')).renderHome(document.querySelector('main.view'));
    });
    await page.getByRole('heading',{name:'Operator allowance cross-check',exact:true}).waitFor();
    await page.getByRole('button',{name:'Continue to ERP',exact:true}).click({timeout:1500}).catch(()=>{});
    await page.screenshot({path:'home-Gladness-'+width+'.png',fullPage:true});
    await page.getByRole('link',{name:'Operator allowances & balances',exact:true}).click();
    await page.getByRole('heading',{name:'Period allowance statement',exact:true}).waitFor();
    await page.getByLabel('Allowance statement operator').selectOption('EMP-11');
    if(!/running balance/i.test(await page.locator('main.view').innerText()))throw Error('Allowance detail missing: '+await page.locator('main.view').innerText());
    await page.getByRole('tab',{name:'Work records',exact:true}).click();
    await page.getByLabel('Work-record operator').selectOption('EMP-11');
    if(!(await page.locator('main.view').innerText()).includes('8'))throw Error('Saved work hours missing');
    if(await page.getByRole('button',{name:/Log Daily Report|Submit.*request|Request outstanding allowance|Add Expense/}).count())throw Error('Read-only review exposes write action');
    if(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)>8)throw Error('Review overflow '+width);
    await page.screenshot({path:'operator-review-'+width+'.png',fullPage:true});
    await page.getByRole('link',{name:'Request checked allowance',exact:true}).click();
    await page.getByLabel('Operator',{exact:true}).selectOption('EMP-11');
    await page.getByRole('button',{name:'Request outstanding allowance',exact:true}).click();
    const checked=page.getByLabel('I have cross-checked this allowance request',{exact:true});
    if(!await checked.evaluate(e=>e.required&&!e.checked))throw Error('Cross-check confirmation is not required');
    if(await page.locator('form').last().evaluate(e=>e.checkValidity()))throw Error('Unreviewed request can submit');
    await checked.check();
    await page.screenshot({path:'gladness-claim-review-'+width+'.png',fullPage:true});
    await page.getByRole('button',{name:'Submit ₦80,000 request',exact:true}).click();
    await page.getByText(/FR-CLAIM submitted for/).waitFor();
    if(allowanceSubmissions!==1)throw Error('Claim submitted more than once');
    if(!await page.getByRole('button',{name:'Request outstanding allowance',exact:true}).isDisabled())throw Error('Already-requested period can be claimed again');
    if(!(await page.locator('main.view').innerText()).includes('₦100,000'))throw Error('Unpaid earlier claims lost from B/F');
    if(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)>8)throw Error('Claim page overflow '+width);
    await page.evaluate(async(id)=>{const {setCurrentEmployeeId}=await import('/erp/js/session.js');setCurrentEmployeeId(id);},process.env.ACTOR==='Supervisor'?'EMP-1':'EMP-26');
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT, fullPage: true });
    for (const route of routes) {
      const before = errors.length;
      await page.goto(`${base}/erp/#/${route}?project=REX+Forestry+Project+-+Kangidi&date=${today}`, { waitUntil: 'load' });
      await page.waitForSelector('main.view', { timeout: 15000 }).catch(() => {});
      await page.waitForFunction(() => (document.querySelector('main.view')?.innerText || '').trim().length > 20, null, { timeout: 8000 }).catch(() => {});
      await page.waitForTimeout(500);
      await page.waitForTimeout(1500);
      await page.getByRole('button',{name:'Continue to ERP',exact:true}).click({timeout:1500}).catch(()=>{});
      await page.getByRole('heading',{name:'Daily Project Workspace',exact:true}).waitFor();
      if(await page.locator('.workspace-section').count()!==5)throw Error('Missing numbered workspace sections');
      const actor=process.env.ACTOR||'Admin';
      if(actor==='Supervisor'&&await page.locator('[aria-label="Workspace project"] option').count()!==1)throw Error('Supervisor project scope failed');
      if(!await page.getByText('Clear diesel statement',{exact:true}).count())throw Error('Statement missing');
      if(!(await page.locator('.workspace-site').innerText()).includes('Physical site count: 0 L'))throw Error('Saved physical zero was lost');
      await page.getByRole('button',{name:'Open statement for EMG-004',exact:true}).click();
      if(!await page.getByText('Explicit physical tank reading',{exact:true}).count())throw Error('Physical field missing');
      if(!await page.getByText('Source records',{exact:true}).count())throw Error('Sources missing');
      await page.evaluate(async()=>{(await import('/erp/js/ui.js')).closeModal();});
      await page.getByRole('button',{name:'Open report',exact:true}).first().click();
      await page.waitForSelector('#modalRoot input[name=date]');
      if(await page.locator('#modalRoot input[name=date]').inputValue()!==today)throw Error('Report date not seeded');
      if(await page.locator('#modalRoot select[name=siteName]').inputValue()!=='REX Forestry Project - Kangidi')throw Error('Report project not seeded');
      await page.locator('#modalRoot select[name=operationType]').selectOption('Corrections');
      if(await page.locator('#modalRoot select[name=operationType]').inputValue()!=='Corrections')throw Error('Corrections activity is unavailable');
      if(await page.locator('#modalRoot input[name=quantity]').isVisible())throw Error('Corrections still requests new output');
      if(await page.locator('#modalRoot input[name=quantity]').inputValue()!=='0')throw Error('Corrections retains new hectares');
      await page.locator('#modalRoot select[name=operationType]').selectOption('Phase 1');
      await page.getByRole('button',{name:'+ Add activity',exact:true}).click();
      await page.locator('#modalRoot select[name=activityType]').selectOption('Corrections');
      await page.locator('#modalRoot input[name=activityHours]').nth(0).fill('5');
      await page.locator('#modalRoot input[name=activityHours]').nth(1).fill('3');
      if(await page.locator('#modalRoot input[name=activityQuantity]').isVisible())throw Error('Additional correction activity requests hectares');
      await page.getByText('Corrections count toward work hours, diesel and rental costs. No new hectares or revenue are added.',{exact:true}).last().waitFor();
      await page.screenshot({path:'correction-activities-'+width+'.png',fullPage:true});
      await page.evaluate(async()=>{(await import('/erp/js/ui.js')).closeModal();});
      await page.getByRole('button',{name:'Open machine status',exact:true}).click();
      if(await page.locator('.workspace-section').first().isVisible())throw Error('Workspace summary crowds active form');
      if(!await page.getByRole('heading',{name:'Edit Report',exact:true}).count())throw Error('Existing daily status not reused');
      if((await page.locator('.machine-status-history').textContent()).includes('Blue Sky Project'))throw Error('Embedded history escaped project scope');
      if(await page.locator('[aria-label="Machine report date"]').inputValue()!==today)throw Error('Handover date not seeded');
      if(await page.locator('[aria-label="Machine report project"]').inputValue()!=='REX Forestry Project - Kangidi')throw Error('Handover project not seeded');
      await page.getByRole('button',{name:'Back to daily checklist',exact:true}).click();
      if(!await page.locator('.workspace-section').first().isVisible())throw Error('Back failed to restore sections');
      await page.getByRole('button',{name:'Open diesel confirmation',exact:true}).click();
      if(await page.locator('[aria-label="Site confirmed litres for EMG-004"]').inputValue()!=='200')throw Error('Saved confirmation not shown');
      await page.getByRole('button',{name:'Back to daily checklist',exact:true}).click();
      await page.getByRole('button',{name:'Plan tomorrow’s fuel',exact:true}).click();
      if(!await page.locator('.workspace-task').getByRole('heading',{name:'Planner',exact:true}).count())throw Error('Planner not embedded');
      await page.getByRole('button',{name:'Back to daily checklist',exact:true}).click();
      await page.evaluate(()=>window.scrollTo(0,0));
      await page.screenshot({path:'workspace-'+actor+'-'+width+'.png',fullPage:true});
      if(writes.some(row=>typeof row==='string'&&/ (operations|machine_status_reports|diesel_site_distributions|fund_requests|diesel_stock_counts)$/.test(row)))throw Error('Read-only review unexpectedly wrote business records');
      console.log('Workspace sources, seeded forms, existing status reuse, confirmations and planner passed for '+actor+' at '+width+'px');
      const tabs = await page.$$eval('main.view .tab-btn', (b) => b.map((x) => x.textContent.trim()));
      const check = async (label) => {
        const info = await page.evaluate(() => {
          const v = document.querySelector('main.view');
          return { text: (v?.innerText || '').trim().length, over: document.documentElement.scrollWidth - document.documentElement.clientWidth };
        });
        if (info.text < 20) problems.push(`[${width}] ${label}: page is empty`);
        if (width <= 480 && info.over > 8) problems.push(`[${width}] ${label}: scrolls sideways by ${info.over}px; wide: ${await offenders(page)}`);
        if (errors.length > before) problems.push(`[${width}] ${label}: ${errors.slice(before).join(' | ')}`);
      };
      await check(route);
      for (const tab of tabs) {
        const b = errors.length;
        await page.click(`main.view .tab-btn:has-text("${tab.replace(/"/g, '')}")`, { timeout: 3000 }).catch(() => {});
        await page.waitForTimeout(350);
        const info = await page.evaluate(() => ({ text: (document.querySelector('main.view')?.innerText || '').trim().length, over: document.documentElement.scrollWidth - document.documentElement.clientWidth }));
        if (info.text < 20) problems.push(`[${width}] ${route} > ${tab}: empty`);
        if (width <= 480 && info.over > 8) problems.push(`[${width}] ${route} > ${tab}: scrolls sideways by ${info.over}px; wide: ${await offenders(page)}`);
        if (errors.length > b) problems.push(`[${width}] ${route} > ${tab}: ${errors.slice(b).join(' | ')}`);
      }
    }
    await ctx.close();
  }
  await browser.close();
  server.close();
  console.log(`${routes.length} pages opened at 2 widths.`);
  if (problems.length) { console.log('PROBLEMS:\n' + [...new Set(problems)].join('\n')); process.exit(1); }
  console.log('No script errors, no empty pages, no sideways scroll on a phone.');
})().catch((e) => { console.error(e); process.exit(1); });
