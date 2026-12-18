import {statementDisplay,DIESEL_STATEMENT_EXPLANATION} from './dieselStatementHtml.js';

// Real PDF bytes (not a screenshot or a renamed HTML file). PDF-LIB is loaded
// on demand. Headers repeat on each page; long rows and review notes paginate.
export async function buildDieselStatementPdf(PDFLib,model){
 const {PDFDocument,StandardFonts,rgb}=PDFLib,doc=await PDFDocument.create();
 const font=await doc.embedFont(StandardFonts.Helvetica),bold=await doc.embedFont(StandardFonts.HelveticaBold);
 doc.setTitle('Emagrims Diesel Statement');doc.setCreator('Emagrims ERP');
 const clean=text=>String(text??'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[−–—]/g,'-').replace(/[‘’]/g,"'").replace(/[“”]/g,'"').replace(/[^\x20-\x7e\n]/g,'?');
 const columns=model.columns,wide=columns.length>9,width=wide?1191:842,height=wide?842:595,margin=30,size=10;
 const weights=columns.map(c=>c.kind==='text'?2:c.key==='date'?1.35:1.15),total=weights.reduce((a,b)=>a+b,0),widths=weights.map(w=>(width-2*margin)*w/total);
 function wrap(text,maxWidth,face=font){const output=[];for(const paragraph of clean(text).split('\n')){let line='';for(const word of paragraph.split(/\s+/)){let rest=word;while(face.widthOfTextAtSize(rest,size)>maxWidth){let cut=rest.length-1;while(cut>1&&face.widthOfTextAtSize(rest.slice(0,cut),size)>maxWidth)cut--;if(line){output.push(line);line='';}output.push(rest.slice(0,cut));rest=rest.slice(cut);}if(!rest)continue;const next=line?line+' '+rest:rest;if(face.widthOfTextAtSize(next,size)>maxWidth){output.push(line);line=rest;}else line=next;}output.push(line);}return output;}
 let page,y;
 const text=(t,x,top,face=font,color=rgb(.1,.2,.14))=>page.drawText(clean(t),{x,y:top-size,font:face,size,color});
 function newPage(name,table=true){page=doc.addPage();page.setSize(width,height);y=height-margin;text('Emagrims Ltd - Diesel Statement',margin,y,bold);y-=20;text(name,margin,y,bold);y-=19;text(`${model.from} to ${model.to} | ${model.project||'Permitted projects'} | Litres unless stated`,margin,y);y-=24;if(table){const lines=columns.map((c,i)=>wrap(c.label,widths[i]-12,bold)),h=Math.max(...lines.map(l=>l.length))*13+14;page.drawRectangle({x:margin,y:y-h,width:width-2*margin,height:h,color:rgb(.086,.392,.204)});let x=margin;lines.forEach((ls,i)=>{ls.forEach((l,j)=>text(l,x+6,y-7-j*13,bold,rgb(1,1,1)));x+=widths[i];});y-=h;}}
 for(const group of model.groups){
  newPage(group.equipment);
  for(const row of group.rows){
   const cells=columns.map((c,i)=>wrap(statementDisplay(row[c.key],c.kind),widths[i]-12));let start=0;
   const lineCount=Math.max(...cells.map(c=>c.length));
   while(start<lineCount){if(y<margin+40)newPage(group.equipment+' (continued)');const available=Math.max(1,Math.floor((y-margin-18)/13)),count=Math.min(lineCount-start,available),h=count*13+12;let x=margin;
    cells.forEach((ls,i)=>{ls.slice(start,start+count).forEach((l,j)=>{const right=columns[i].kind==='number';text(l,right?x+widths[i]-6-font.widthOfTextAtSize(l,size):x+6,y-6-j*13);});x+=widths[i];});page.drawLine({start:{x:margin,y:y-h},end:{x:width-margin,y:y-h},thickness:.4,color:rgb(.82,.87,.83)});y-=h;start+=count;
   }
  }
  const notes=[DIESEL_STATEMENT_EXPLANATION,...group.exceptions.map(x=>x.date+': '+x.text)];
  y-=18;
  for(const note of notes){for(const line of wrap(note,width-2*margin)){if(y<margin+22)newPage(group.equipment+' - notes',false);text(line,margin,y);y-=13;}y-=8;}
 }
 for(const [i,p]of doc.getPages().entries())p.drawText(`Page ${i+1} of ${doc.getPageCount()}`,{x:width-margin-90,y:14,font,size:9,color:rgb(.35,.4,.36)});
 return doc.save();
}
