// A report entry is not the same unit as a unique reporting dozer.
export function workReportMachineKey(value) {
 const raw=String(value||'').trim().toUpperCase().replace(/\s+/g,' ');
 if(/^(BIG[- ]?0*1|BIG FISH)$/.test(raw))return 'EMG-005';
 const emg=/^EMG[- _]*0*(\d+)$/.exec(raw);
 return emg?'EMG-'+emg[1].padStart(3,'0'):raw;
}
export function buildWorkReportCoverage(machines,reports,statusFor=machine=>machine.status||machine.fleetStatus||'Unreported') {
 const registry=new Map(),aliases=new Map();
 for(const m of machines) {
  const key=workReportMachineKey(m.name);if(!key)continue;
  registry.set(key,{name:m.name,status:statusFor(m)});
  for(const name of [m.name,m.sku,m.assetCode]) {
   const alias=workReportMachineKey(name);if(alias)aliases.set(alias,key);
  }
 }
 const active=new Map([...registry].filter(([,m])=>String(m.status).trim().toLowerCase()==='active'));
 const represented=new Map();let unnamedEntries=0;
 for(const report of reports) {
  const alias=workReportMachineKey(report.equipment);
  if(!alias){unnamedEntries++;continue;}
  const key=aliases.get(alias)||alias;
  const known=registry.get(key);
  if(!represented.has(key))represented.set(key,{key,name:known?.name||String(report.equipment).trim(),status:known?.status||'Not in fleet list',entries:0});
  represented.get(key).entries++;
 }
 const activeReported=[...represented.values()].filter(m=>active.has(m.key));
 const outsideActive=[...represented.values()].filter(m=>!active.has(m.key));
 const missing=[...active].filter(([key])=>!represented.has(key)).map(([,m])=>m.name);
 const additionalEntries=[...represented.values()].reduce((s,m)=>s+Math.max(0,m.entries-1),0);
 return {activeTotal:active.size,activeReported:activeReported.length,missing,reportEntries:reports.length,uniqueReported:represented.size,additionalEntries,unnamedEntries,outsideActive,represented:[...represented.values()]};
}
export function workReportCoverageText(c) {
 const word=(n,one,many=one+'s')=>n+' '+(n===1?one:many);
 return {
  activeValue:c.activeTotal?c.activeReported+' of '+c.activeTotal:'No active dozers',
  activeHint:word(c.missing.length,'active dozer')+' awaiting a work report',
  entriesValue:String(c.reportEntries),
  entriesHint:[
   word(c.uniqueReported,'unique dozer')+' represented',
   c.additionalEntries?word(c.additionalEntries,'additional entry','additional entries')+' for already-reported dozers':null,
   c.outsideActive.length?word(c.outsideActive.length,'reported dozer')+' outside the Active list':null,
   c.unnamedEntries?word(c.unnamedEntries,'entry','entries')+' without a dozer name':null,
  ].filter(Boolean).join(' · '),
 };
}
