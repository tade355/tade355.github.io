// Uploaded GIS union analysis. Disjoint coverage atoms count shared ground
// once without assigning it to either operator. Match analysed vertices first.
export const coverageGeometryKey=geometries=>geometries.map(g=>g.type+'|'+g.coords.map(([lat,lng])=>Number(lat).toFixed(8)+','+Number(lng).toFixed(8)).join(';')).join('||');
export const coverageEntryKey=a=>a.id+'|'+a.date+'|'+a.project+'|'+a.equipment;
const positive=n=>typeof n==='number'&&Number.isFinite(n)&&n>0;
const track=a=>/\.(kml|gpx)$/i.test(a.name||'')||/vnd\.google-earth\.kml|gpx\+xml/.test(a.dataUrl||'');
const signature=atoms=>JSON.stringify(atoms.map(a=>({dozers:[...a.dozers].sort(),areaHa:a.areaHa})).sort((a,b)=>a.dozers.join('|').localeCompare(b.dozers.join('|'))));
export function mapCoverageFor(record,geometries){
 const attachments=(record.attachments||[]).filter(track);if(attachments.length!==1)return null;
 const a=attachments[0].coverageAudit;
 if(!a||a.version!==1||typeof a.id!=='string'||!a.id||a.date!==record.date||a.project!==record.siteName
   ||![a.equipment,...(Array.isArray(a.aliases)?a.aliases:[])].some(n=>typeof n==='string'&&n.trim().toLowerCase()===String(record.equipment||'').trim().toLowerCase())
   ||!positive(a.areaHa)||!Array.isArray(a.atoms)||!a.atoms.length||a.atoms.length>127
   ||a.geometryKey!==coverageGeometryKey(geometries))return null;
 const keys=new Set();for(const atom of a.atoms){
  if(!positive(atom.areaHa)||!Array.isArray(atom.dozers)||!atom.dozers.length||atom.dozers.some(n=>typeof n!=='string'||!n)
    ||new Set(atom.dozers).size!==atom.dozers.length)return null;
  const key=[...atom.dozers].sort().join('|');if(keys.has(key))return null;keys.add(key);
 }
 const measured=a.atoms.filter(x=>x.dozers.includes(a.equipment)).reduce((sum,x)=>sum+x.areaHa,0);
 if(Math.abs(measured-a.areaHa)>1e-6)return null;
 return {...a,atomSignature:signature(a.atoms)};
}
export function mapCoverageGroups(entries){
 const groups=new Map();for(const entry of entries){const a=entry.coverage;if(!a)continue;
  const key=a.id+'|'+a.date+'|'+a.project;
  const group=groups.get(key)||{id:a.id,date:a.date,project:a.project,atoms:a.atoms,atomSignature:a.atomSignature,dozers:new Set(),valid:true};
  if(group.atomSignature!==a.atomSignature)group.valid=false;
  group.dozers.add(a.equipment);groups.set(key,group);
 }
 return [...groups.values()].filter(g=>g.valid).map(g=>{
  const atoms=g.atoms.filter(a=>a.dozers.some(n=>g.dozers.has(n)));
  const areaHa=atoms.reduce((s,a)=>s+a.areaHa,0);
  const sharedHa=atoms.filter(a=>a.dozers.filter(n=>g.dozers.has(n)).length>1).reduce((s,a)=>s+a.areaHa,0);
  const dozers=[...g.dozers].sort().map(equipment=>{const own=atoms.filter(a=>a.dozers.includes(equipment));
   return {equipment,areaHa:own.reduce((s,a)=>s+a.areaHa,0),exclusiveHa:own.filter(a=>a.dozers.filter(n=>g.dozers.has(n)).length===1).reduce((s,a)=>s+a.areaHa,0),
    sharedHa:own.filter(a=>a.dozers.filter(n=>g.dozers.has(n)).length>1).reduce((s,a)=>s+a.areaHa,0)};
  });return {id:g.id,date:g.date,project:g.project,areaHa,sharedHa,dozers};
 });
}
const text=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function mapCoverageHtml(entries){return mapCoverageGroups(entries).map(g=>`<section class="print-block"><h3>GPS boundary coverage — ${text(g.date)}</h3>
 <p><strong>Non-duplicated mapped area: ${g.areaHa.toFixed(4)} ha</strong> · ${text(g.project)}</p>
 <div class="table-wrap"><table class="print-table" style="width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums"><thead><tr><th>Dozer</th><th>Mapped footprint (ha)</th><th>Exclusive area (ha)</th><th>Shared area (ha)</th></tr></thead><tbody>
 ${g.dozers.map(d=>`<tr><td>${text(d.equipment)}</td><td style="text-align:right;padding:.45rem">${d.areaHa.toFixed(4)}</td><td style="text-align:right;padding:.45rem">${d.exclusiveHa.toFixed(4)}</td><td style="text-align:right;padding:.45rem">${d.sharedHa.toFixed(4)}</td></tr>`).join('')}
 </tbody></table></div><p>Shared ground: ${g.sharedHa.toFixed(4)} ha, counted once in the combined total and left unattributed. Footprints include each dozer's shared ground; do not add them together. Uploaded GIS analysis does not change reported output, hours, fuel, rental or revenue.</p></section>`).join('');}
