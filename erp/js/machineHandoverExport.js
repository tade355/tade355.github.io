export const handoverEscape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const E = handoverEscape;
const operationsRemarksHTML = row => !(row.operationsReports||[]).length ? '' : `<div style="margin-top:10px;padding-top:8px;border-top:1px solid #ccd9cf"><b>Daily operations — ${row.operationsReviewed?'Reviewed':'Awaiting maintenance review'}</b>${row.operationsReports.map(source=>`<p><b>${E(source.id)} · ${E(source.date)}</b><br>${E(source.remarks)}${source.attachments.map(a=>`<br>${E(a.name)}${a.caption?': '+E(a.caption):' (photo available in ERP)'}`).join('')}</p>`).join('')}</div>`;
export const handoverTitle = report => `Daily Machine Status & Maintenance Handover — ${report.date}`;
export const handoverCSS = `
:root{color-scheme:light}html{background:#fff}*{box-sizing:border-box}body{font:14px Arial,sans-serif;color:#17382b;margin:24px;background:#fff}h1{font-size:23px;margin:0 0 8px}h2{font-size:18px;margin-top:24px;border-bottom:2px solid #17643b;padding-bottom:8px}h3{font-size:15px;margin:12px 0}.meta,.muted{color:#52665b;font-size:12px}.banner{padding:10px;background:#edf5ef;border-left:4px solid #17643b;margin:14px 0}.warning{background:#fff0ce}.stats{display:flex;flex-wrap:wrap;gap:8px;margin:16px 0}.stat{border:1px solid #ccd9cf;border-radius:6px;padding:10px;min-width:125px}.stat b{font-size:22px;display:block}table{width:100%;border-collapse:collapse;font-size:12px;table-layout:fixed}th{background:#17643b;color:#fff;text-align:left;padding:9px}td{border:1px solid #d3ded6;padding:9px;vertical-align:top;white-space:pre-wrap;overflow-wrap:anywhere}tr.down td{background:#fff1ed}tr.missing td{border-top:3px solid #c99833}.notes{white-space:pre-wrap;padding:10px;border:1px solid #d3ded6}.page-footer{margin-top:20px;font-size:11px;color:#52665b}thead{display:table-header-group}tr{break-inside:avoid}@page{size:A4 landscape;margin:10mm}@media print{body{margin:0;font-size:12px}h2{break-after:avoid}.stat{padding:6px}th{print-color-adjust:exact;-webkit-print-color-adjust:exact}}
`;
export function machineHandoverHTML(report) {
  const state = report.finalised ? `FINALISED · Revision ${report.revision} · ${report.finalisedAt || ''}` : 'PREVIEW — not finalised';
  const stats = [['Machines',report.summary.total],['Available (confirmed)',report.summary.available],['Worked today',report.summary.working],['Idle (confirmed)',report.summary.idle],['Under maintenance',report.summary.down],['Missing today’s update',report.summary.missing]];
  const groups = report.groups.map(group => `<h2>${E(group.project)}</h2><table><thead><tr>${['Dozer / Operator','Condition / update','Fault / challenge','Progress / work done today','Stopped / blocker','Next action / tomorrow','Responsible / deadline','Expected return'].map(t=>`<th>${E(t)}</th>`).join('')}</tr></thead><tbody>${group.rows.map(r=>`<tr class="${r.status==='Under maintenance'?'down ':''}${!r.fresh?'missing':''}"><td><b>${E(r.equipment)}</b><br>${E(r.operator)}</td><td><b>${E(r.status)}</b><br>${r.working?'Worked today<br>':''}${E(r.fresh?'Updated today':'No update submitted today')}<br>${E(r.lastReport?'Last report: '+r.lastReport:'No status report')}${!r.fresh&&r.lastKnownStatus?'<br>Last known: '+E(r.lastKnownStatus):''}${r.downDays!=null?'<br>Down: '+E(r.downDays)+' calendar day(s)':''}</td><td>${E(r.fault)}${operationsRemarksHTML(r)}${r.openIssues.length?'<br><b>Open issues:</b><br>'+r.openIssues.map(E).join('<br>'):''}</td><td>${E(r.progress)}<br>${E(r.workDone)}${r.issueResponses.length?'<br>Issue response: '+r.issueResponses.map(E).join('; '):''}</td><td>${E(r.blocker)}</td><td>${E(r.nextAction)}</td><td>${E(r.responsible)}<br>Due: ${E(r.deadline)}</td><td>${E(r.expectedReturn)}</td></tr>`).join('')}</tbody></table>`).join('');
  const earlier = report.rows.flatMap(r=>(r.earlierUnresolved||[]).map(item=>({...item,equipment:r.equipment,project:r.project})));
  const earlierHTML = earlier.length ? '<h2>Earlier unresolved records — verification required</h2><p>These are historical open records, not confirmed faults for today. Review or resolve the repair case; they are not automatically closed by an Active status.</p>'+earlier.map(item=>`<div class="notes"><b>${E(item.project)} · ${E(item.equipment)} · ${E(item.date)}</b><br>${E(item.source)} ${E(item.id||'')} · ${E(item.status)}<br>${E(item.description)}</div>`).join('') : '';
  const actions = report.actions.length ? `<table><thead><tr>${['Project / dozer','Action / blocker','Responsible','Deadline'].map(t=>`<th>${t}</th>`).join('')}</tr></thead><tbody>${report.actions.map(a=>`<tr><td>${E(a.project)}<br><b>${E(a.equipment)}</b></td><td>${E(a.action)}<br>${E(a.blocker)}</td><td>${E(a.responsible)}</td><td>${E(a.deadline)}</td></tr>`).join('')}</tbody></table>` : '<p>No outstanding actions recorded.</p>';
  const accessibleTables = content => content.replace(/<table>([\s\S]*?)<\/table>/g, (table, inside) => {
    const labels = [...inside.matchAll(/<th>(.*?)<\/th>/g)].map(m=>m[1]);
    return '<table>' + inside.replace(/<tr(?: class="[^"]*")?>[\s\S]*?<\/tr>/g, row => {
      if(row.includes('<th>'))return row;let column=0;
      return row.replace(/<td>/g,()=>`<td data-label="${labels[column++] || ''}">`);
    }) + '</table>';
  });
  const mobileCSS = '@media screen and (max-width:700px){body{margin:16px}h1{font-size:21px}.stats{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}.stat{min-width:0}table,tbody,tr,td{display:block;width:100%}thead{display:none}tr{border:1px solid #ccd9cf;border-radius:6px;margin-bottom:14px;overflow:hidden}td{border:0;border-bottom:1px solid #d3ded6;font-size:14px}td::before{content:attr(data-label);display:block;font-weight:bold;font-size:12px;color:#17643b;margin-bottom:5px}}';
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${E(handoverTitle(report))}</title><style>${handoverCSS}${mobileCSS}</style></head><body><header><p>EMAGRIMS LTD · DAILY FIELD REPORT</p><h1>Daily Machine Status &amp; Maintenance Handover</h1><div class="meta">Date: ${E(report.date)} · Scope: ${E(report.project)} · Prepared by: ${E(report.preparedBy || 'Not recorded')}</div><div class="banner">${E(state)}</div>${report.warning?'<div class="banner warning">'+E(report.warning)+'</div>':''}</header><div class="stats">${stats.map(([label,value])=>`<div class="stat"><b>${E(value)}</b>${E(label)}</div>`).join('')}</div>${accessibleTables(groups) || '<p>No machines found for this scope and date.</p>'}<h2>Management Action Required / Next-day Handover</h2>${accessibleTables(actions)}${earlierHTML}${report.generalNotes.map(n=>`<h3>${E(n.project)} — General notes</h3><div class="notes">${E(n.notes)}</div>`).join('')}<footer class="page-footer">${E(report.basis)}<br>Prepared for management and the maintenance team. Availability and work counts overlap; they are not additive.</footer></body></html>`;
}
export function downloadHandoverBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Canvas text, rather than remote screenshots or external fonts: works offline,
// wraps long handovers, and splits long reports into WhatsApp-friendly images.
export async function machineHandoverImages(report) {
  const images = [];
  const canvas = document.createElement('canvas'); canvas.width = 1200;
  const ctx = canvas.getContext('2d');
  const wrap = (text, width) => {
    const lines = []; let line = '';
    for (const token of String(text || '—').split(/\s+/)) {
      if (ctx.measureText(token).width > width) {
        if(line){lines.push(line);line='';}
        for(const character of token){if(line && ctx.measureText(line+character).width>width){lines.push(line);line='';}line+=character;}
      } else {
        if (line && ctx.measureText(line + ' ' + token).width > width) { lines.push(line); line = ''; }
        line += (line ? ' ' : '') + token;
      }
    }
    if (line) lines.push(line);
    return lines;
  };
  for (const group of report.groups) {
    let page = 1; let blocks = []; let height = 280;
    const emit = async () => {
      canvas.height = height + 100; ctx.fillStyle = '#ffffff'; ctx.fillRect(0,0,1200,canvas.height);
      ctx.fillStyle = '#17643b'; ctx.fillRect(0,0,1200,115);
      ctx.fillStyle = '#ffffff'; ctx.font = 'bold 28px Arial'; ctx.fillText('EMAGRIMS · DAILY MACHINE STATUS', 36, 45);
      ctx.font = '20px Arial'; ctx.fillText(`${report.date} · ${report.finalised?'Finalised R'+report.revision:'Preview — not finalised'} · Page ${page++}`,36,83);
      ctx.fillStyle = '#17382b'; ctx.font = 'bold 24px Arial';
      let y = 150;
      for (const line of wrap(group.project,1128)) { ctx.fillText(line,36,y); y += 30; }
      ctx.font = '18px Arial'; ctx.fillText(`Prepared by: ${report.preparedBy || 'Not recorded'}`,36,y+8);
      ctx.fillText(`${group.rows.length} machines · ${group.rows.filter(r=>r.status==='Under maintenance').length} under maintenance · ${group.rows.filter(r=>!r.fresh).length} missing updates`,36,y+34);
      y = Math.max(235,y+40);
      for (const block of blocks) {
        ctx.fillStyle = block.down ? '#fff1ed' : '#eef5f0'; ctx.fillRect(24,y-22,1152,block.height-8);
        for (const [text,bold] of block.lines) { ctx.font = bold?'bold 21px Arial':'19px Arial'; ctx.fillStyle='#17382b'; ctx.fillText(text,40,y); y += 26; }
        y += 18;
      }
      ctx.font='16px Arial'; ctx.fillStyle='#52665b'; ctx.fillText('Older entries are carried forward. Missing updates do not confirm availability.',36,canvas.height-34);
      const blob = await new Promise(resolve => canvas.toBlob(resolve,'image/png'));
      if (!blob) throw new Error('Image export failed. Use Print / Save PDF instead.');
      images.push({ blob, project:group.project, page:page-1 }); blocks=[]; height=280;
    };
    for (const row of group.rows) {
      ctx.font='19px Arial';
      const text = [
        [`${row.equipment} · ${row.operator} · ${row.status}`,true],
        [row.fresh?'Updated today':`NO UPDATE TODAY · Last report: ${row.lastReport||'Not submitted'}`,true],
        [`Fault: ${row.fault}`,false], [`Progress: ${row.progress} · Work today: ${row.workDone}`,false],
        ...(row.operationsReports||[]).flatMap(source=>[
          [`Daily operations ${source.id} · ${source.date} · ${row.operationsReviewed?'Reviewed':'Awaiting maintenance review'}`,true],
          ...(source.remarks?[[source.remarks,false]]:[]),
          ...source.attachments.map(a=>[`${a.name}: ${a.caption||'Photo available in ERP'}`,false]),
        ]),
        [`Stopped / blocker: ${row.blocker}`,false], [`Tomorrow / action: ${row.nextAction}`,false],
        [`Responsible: ${row.responsible} · Due: ${row.deadline} · Return: ${row.expectedReturn}`,false],
        ...row.openIssues.map(t=>['Open issue: '+t,false]), ...row.issueResponses.map(t=>['Issue response: '+t,false]),
        ...(row.earlierUnresolved||[]).map(item=>[`EARLIER RECORD — verify: ${item.date} · ${item.source} · ${item.description}`,false]),
      ].flatMap(([t,bold])=>wrap(t,1100).map(line=>[line,bold]));
      // Split exceptionally long notes rather than clipping them.
      for (let offset=0;offset<text.length;offset+=90) {
        const lines=text.slice(offset,offset+90); const size=lines.length*26+22;
        if (height+size>3800 && blocks.length) await emit();
        blocks.push({lines,height:size,down:row.status==='Under maintenance'}); height+=size;
      }
    }
    for (const note of report.generalNotes.filter(n=>n.project===group.project)) {
      ctx.font='19px Arial'; const lines=wrap('General notes: '+note.notes,1100).map(t=>[t,false]);
      for(let offset=0;offset<lines.length;offset+=90){const part=lines.slice(offset,offset+90);const size=part.length*26+22;if(height+size>3800&&blocks.length)await emit();blocks.push({lines:part,height:size});height+=size;}
    }
    if(blocks.length) await emit();
  }
  return images;
}
