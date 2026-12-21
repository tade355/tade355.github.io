// Synthetic sessions; no production access or writes.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {chromium}=require('playwright-core'),root=path.resolve(__dirname,'..'),out=path.join(root,'smoke-tmp/map-coverage');
fs.mkdirSync(out,{recursive:true});process.env.TEMP=out;process.env.TMP=out;
const server=http.createServer((req,res)=>{if(req.url==='/test.html'){res.setHeader('Content-Type','text/html');return res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/erp/css/style.css"><main id="root" style="padding:12px"></main><div id="printArea"></div>');}const file=path.resolve(root,'.'+req.url.split('?')[0]);if(!file.startsWith(root+path.sep)||!fs.existsSync(file)){res.writeHead(404);return res.end();}res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/plain');fs.createReadStream(file).pipe(res);});
(async()=>{await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});try{
 for(const width of [390,1440])for(const theme of ['light','dark']){
  const context=await browser.newContext({viewport:{width,height:1000}}),page=await context.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));await context.route('**/*.supabase.co/**',r=>r.fulfill({status:200,contentType:'application/json',body:'[]'}));
  await context.route('**/*.tile.openstreetmap.org/**',r=>r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#eff3ee"/></svg>'}));
  await page.goto('http://127.0.0.1:'+server.address().port+'/test.html');
  await page.evaluate(async({theme})=>{
   document.documentElement.dataset.theme=theme;
   const {store}=await import('/erp/js/store.js'),{coverageGeometryKey}=await import('/erp/js/mapCoverage.js');
   const data=store.all();for(const key of Object.keys(data))data[key]=[];
   data.employees=[{id:'U',name:'Test manager',accessTier:'Admin',isOwner:true,status:'Active'}];data.projects=[{name:'P',status:'Active'}];
   const atoms=[{dozers:['Test A'],areaHa:.8},{dozers:['Test B'],areaHa:.5},{dozers:['Test C'],areaHa:.4},{dozers:['Test A','Test B'],areaHa:.2}];
   data.operations=['Test A','Test B','Test C'].map((equipment,i)=>{
    const coords=[[1,2+i*.001],[1,2.002+i*.001],[1.002,2.002+i*.001],[1,2+i*.001]],geometries=[{type:'Polygon',coords}];
    const kml='<kml><Document><Placemark><Polygon><outerBoundaryIs><LinearRing><coordinates>'+coords.map(([lat,lng])=>lng+','+lat+',0').join(' ')+'</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark></Document></kml>';
    return {id:'R'+i,date:'2026-12-21',siteName:'P',equipment,operatorId:'U',operationType:i===0?'Trekking':'Phase 1',quantity:i===0?1:.4,hoursWorked:8,fuelUsed:200,attachments:[{name:'union.kml',dataUrl:'data:application/vnd.google-earth.kml+xml;base64,'+btoa(kml),coverageAudit:{version:1,id:'TEST-COVERAGE',date:'2026-12-21',project:'P',equipment,areaHa:atoms.filter(a=>a.dozers.includes(equipment)).reduce((s,a)=>s+a.areaHa,0),atoms,geometryKey:coverageGeometryKey(geometries)}}]};
   });
   window.sourceSnapshot=JSON.stringify(data.operations);store.save=()=>{throw Error('Map must not write work or financial records');};
   (await import('/erp/js/session.js')).setCurrentEmployeeId('U');window.print=()=>window.printCalls=(window.printCalls||0)+1;
   (await import('/erp/js/views/operationsMap.js')).renderOperationsMap(document.querySelector('#root'));
  },{theme});
  await page.locator('.leaflet-container').waitFor();
  const inputs=page.locator('.filter-bar input[type=date]');await inputs.first().fill('2026-12-21');await inputs.first().dispatchEvent('change');await inputs.last().fill('2026-12-21');await inputs.last().dispatchEvent('change');
  await page.waitForFunction(()=>document.querySelector('.map-coverage-summary').textContent.includes('1.9000 ha'));
  assert.equal(await page.locator('.map-coverage-summary tbody tr').count(),3);assert.match(await page.locator('.map-coverage-summary').innerText(),/0\.2000 ha/);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'Phone document overflow');
  await page.getByRole('button',{name:'Print Map (PDF)',exact:true}).click();await page.waitForFunction(()=>window.printCalls===1);
  assert.match(await page.locator('#printArea').innerText(),/1\.9000 Ha/);assert.match(await page.locator('#printArea').innerText(),/left unattributed/);
  assert.match(await page.locator('#printArea').innerText(),/GPS boundary area/);assert.equal(await page.evaluate(async()=>JSON.stringify((await import('/erp/js/store.js')).store.all().operations)===window.sourceSnapshot),true);
  await page.locator('#root').screenshot({path:path.join(out,`${width}-${theme}.png`)});
  assert.deepEqual(errors,[]);console.log(`PASS ${width} ${theme}: mapped union, shared area, first trekking activity, printed unique total, unchanged source and responsive layout.`);await context.close();
 }
}finally{await browser.close();server.close();}})().catch(e=>{console.error(e);server.close();process.exitCode=1;});
