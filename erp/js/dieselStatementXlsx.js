// Uses the ERP's vendored ExcelJS, loaded only when Excel is requested.
// Calculation basis contains only numeric drivers, never unselected remarks,
// people or physical readings. Visible dozer sheets respect column order.
export function buildDieselStatementWorkbook(ExcelJS,model){
 const wb=new ExcelJS.Workbook();wb.creator='Emagrims ERP';wb.calcProperties={fullCalcOnLoad:true};
 const summary=wb.addWorksheet('Summary'),basis=wb.addWorksheet('Calculation basis');
 basis.state='hidden';basis.addRow(['Dozer','Date','Opening seed','Net supplied','Hours','Trek hours','First rate','Extra rate','Trek rate','Use adjustment','Balance reconciliation (not supply)','Opening','Used','Closing','Opening adjustment','Closing adjustment']);
 const safe=name=>String(name).replace(/[\\/?*\[\]:]/g,' ').slice(0,31)||'Dozer';
 const usedNames=new Set(['summary','calculation basis']);
 const sheetName=name=>{let out=safe(name),i=2;while(usedNames.has(out.toLowerCase()))out=safe(name).slice(0,26)+' '+i++;usedNames.add(out.toLowerCase());return out;};
 const ref=(name,address)=>`'${name.replaceAll("'","''")}'!${address}`;
 const formula=(cell,text,result)=>{cell.value={formula:text,result:result??''};};
 const columns=model.columns,nf='#,##0.000;[Red]-#,##0.000;0',font={name:'Arial',size:11};
 function style(ws,count){ws.eachRow(row=>row.eachCell(cell=>{cell.font={...font};cell.alignment={...cell.alignment,vertical:'middle',wrapText:true};if(typeof cell.value==='number'||cell.value?.formula){cell.numFmt=nf;cell.alignment.horizontal='right';}}));ws.getRow(5).height=36;ws.getRow(5).eachCell(c=>{c.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF166534'}};c.font={...font,bold:true,color:{argb:'FFFFFFFF'}};});for(let i=1;i<=count;i++)ws.getColumn(i).width=columns[i-1]?.kind==='text'?35:20;ws.views=[{state:'frozen',ySplit:5}];ws.pageSetup={orientation:'landscape',fitToPage:true,fitToWidth:1,fitToHeight:0,printTitlesRow:'5:5'};}
 const summaryCols=columns.filter(c=>['opening','suppliedDrilled','hours','used','closing','hectares','physical','difference'].includes(c.key));
 summary.getCell('A1').value='Emagrims Ltd — Diesel Statement';summary.getCell('A2').value=`${model.project||'Permitted projects'}: ${model.from} to ${model.to}`;
 summary.getRow(5).values=['Dozer',...summaryCols.map(c=>c.label)];
 let basisRow=1;
 for(const [gi,g]of model.groups.entries()){
  const ws=wb.addWorksheet(sheetName(g.equipment));ws.getCell('A1').value=g.equipment+' — Diesel Statement';ws.getCell('A2').value=`${model.from} to ${model.to}. Quantities in litres.`;
  ws.getRow(5).values=columns.map(c=>c.label);let previousBasis=null,previousMain=null;
  const visibleRefs=new Map(columns.map((c,i)=>[c.key,i+1]));
  for(const [i,r]of g.rows.entries()){
   const row=6+i,b=++basisRow;
   const main=key=>visibleRefs.has(key)?ref(ws.name,ws.getCell(row,visibleRefs.get(key)).address):null;
   const seed=r.basis.previous===null?r.opening===null?null:r.opening-r.suppliedDrilled-(r.basis.openingAdjustment??r.correction):r.basis.previous;
   basis.getRow(b).values=[g.equipment,r.date,seed,r.suppliedDrilled,r.hours??0,r.basis.trekHours,r.basis.rates.first8h,r.basis.rates.after8h,r.basis.rates.trekking,r.basis.usedAdjustment,r.correction];
   basis.getCell(b,15).value=r.basis.openingAdjustment??r.correction;
   basis.getCell(b,16).value=r.basis.closingAdjustment??0;
   if(main('suppliedDrilled'))formula(basis.getCell(b,4),main('suppliedDrilled'),r.suppliedDrilled);
   if(main('hours'))formula(basis.getCell(b,5),main('hours'),r.hours??0);
   if(previousBasis&&Date.parse(r.date)-Date.parse(g.rows[i-1].date)===86400000){const prior=previousMain||`N${previousBasis}`;formula(basis.getCell(b,3),`IF(${prior}="","",${prior})`,r.basis.previous);}
   formula(basis.getCell(b,12),`IF(C${b}="","",C${b}+D${b}+O${b})`,r.opening);
   formula(basis.getCell(b,13),`MIN(MAX(0,E${b}-F${b}),8)*G${b}+MAX(0,E${b}-F${b}-8)*H${b}+F${b}*I${b}+J${b}`,r.used);
   const o=main('opening')||`L${b}`,u=main('used')||`M${b}`;
   formula(basis.getCell(b,14),`IF(${o}="",${r.closing===null?'""':Number(r.closing)},${o}-${u}+P${b})`,r.closing);
   for(const [j,c]of columns.entries()){
    const cell=ws.getCell(row,j+1),value=r[c.key];
    if(['opening','used','closing'].includes(c.key)){formula(cell,ref(basis.name,`${{opening:'L',used:'M',closing:'N'}[c.key]}${b}`),value);}
    else if(c.key==='difference'){const physical=main('physical');if(physical)formula(cell,`IF(OR(${main('closing')||ref(basis.name,'N'+b)}="",${physical}=""),"",${main('closing')||ref(basis.name,'N'+b)}-${physical})`,r.difference);else if(r.physical!==null)formula(cell,`IF(${ref(basis.name,'N'+b)}="","",${ref(basis.name,'N'+b)}-${r.physical})`,r.difference);else cell.value=null;}
    else cell.value=value===null||value===undefined?null:value;
    if(c.kind==='number'){cell.numFmt=nf;cell.alignment={horizontal:'right'};}
   }
   previousBasis=b;previousMain=main('closing');
  }
  let noteRow=7+g.rows.length;ws.getCell(noteRow++,1).value='Opening = prior reconciled closing + net supply + opening adjustment. Closing = opening − used + closing adjustment. Reconciliation adjustments are not fuel supplies; review notes explain differences.';
  ws.getCell(noteRow++,1).value='No hours recorded is not proof of zero consumption. Blank readings are not zero.';
  for(const x of g.exceptions)ws.getCell(noteRow++,1).value=x.date+': '+x.text;
  for(let r=7+g.rows.length;r<noteRow;r++){ws.mergeCells(r,1,r,Math.max(columns.length,1));ws.getRow(r).height=Math.min(409,Math.max(35,14*Math.ceil(String(ws.getCell(r,1).value||'').length/(columns.length*16))));}
  style(ws,columns.length);ws.getCell('A1').font={...font,size:15,bold:true};
  const sr=6+gi;summary.getCell(sr,1).value=g.equipment;
  for(const [j,c]of summaryCols.entries()){
   const col=visibleRefs.get(c.key),firstAddress=ws.getCell(6,col).address,lastAddress=ws.getCell(5+g.rows.length,col).address,first=ref(ws.name,firstAddress),last=ref(ws.name,lastAddress);
   const text=c.key==='opening'?first:['closing','physical','difference'].includes(c.key)?last:`SUM(${ref(ws.name,firstAddress+':'+lastAddress)})`;
   if(!g.rows.length)summary.getCell(sr,j+2).value=null;
   else if(['physical','difference'].includes(c.key))formula(summary.getCell(sr,j+2),`IF(${ref(basis.name,'B'+previousBasis)}<>"${model.to}","",IF(${last}="","",${last}))`,g.totals[c.key]);
   else formula(summary.getCell(sr,j+2),text,g.totals[c.key]);
  }
 }
 style(summary,1+summaryCols.length);summary.getCell('A1').font={...font,size:15,bold:true};summary.getCell('A4').value='Opening and closing are balances, not sums. Physical readings require the selected end date.';
 return wb;
}
