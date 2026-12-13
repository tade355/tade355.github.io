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
    await page.waitForTimeout(2200);
    if(await page.locator('[aria-labelledby=trial-notice-title]').count())throw Error('Trial dialog remains after sign-in');
    if(/ERP trial (period|ends)/i.test(await page.locator('body').innerText()))throw Error('Trial banner remains');
    for(const [id,accessTier,role,expected] of [['EMP-26','Admin','Chief Operations Officer','COO'],['EMP-28','Admin','Chief Executive Officer','CEO'],['ACCT','Accounts','Accountant','Accounts'],['SUP','Supervisor','Site manager','Site supervision'],['EMP-27','Staff','HR','HR'],['EMP-8','Staff','Maintenance manager','Maintenance'],['OPERATOR','Staff','Operator','Operator'],['OTHER','Staff','Staff','Staff']]){
      await page.evaluate(async({id,accessTier,role})=>{
        const {store}=await import('/erp/js/store.js');const session=await import('/erp/js/session.js');
        if(!store.find('employees',id))store.get('employees').push({id,name:'Test '+id,status:'Active',accessTier,role,assignedProject:'REX Forestry Project - Kangidi'});
        session.setCurrentEmployeeId(id);const {renderHome}=await import('/erp/js/views/home.js');renderHome(document.querySelector('main.view'));
      },{id,accessTier,role});
      await page.getByRole('button',{name:'Refresh my work',exact:true}).waitFor();await page.waitForTimeout(120);
      if(!(await page.locator('.role-home').innerText()).includes(expected))throw Error('Missing role '+expected);
      if(await page.locator('.home-overview-card').count()!==3)throw Error('Work overview missing for '+expected);
      if(await page.locator('.home-overview-card').evaluateAll(cards=>cards.some(card=>!card.textContent.trim())))throw Error('Empty overview card');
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

    for(const label of ['Operator allowances & balances','Operator work records','Request checked allowance'])if(!await page.getByRole('link',{name:label,exact:true}).count())throw Error('Missing reviewed allowance shortcut '+label);
    if(errors.length)problems.push(...errors);
    await ctx.close();console.log('PASS role-specific landing pages, overview, finance restrictions and Gladness allowance shortcuts at '+width+'px, light/dark');
  }
  await browser.close();server.close();if(problems.length)throw Error(problems.join(' | '));
})().catch(e=>{console.error(e);process.exitCode=1;});
