// Presentation for separately built tables. Cells and controls are never cloned
// or moved: sorting, editable inputs, totals and existing event handlers remain intact.
const decoratedRows = new WeakSet();
export function enhanceCustomTables(root) {
  if (!root) return;
  root.querySelectorAll('table.data-table').forEach(table => {
    if (table.classList.contains('table-responsive-list') || table.classList.contains('request-register-table')) return;
    table.classList.add('compact-record-table');
    const headerRows = [...(table.tHead?.rows || [])];
    const headers = [...(headerRows[0]?.cells || [])];
    const rows = [...table.tBodies].flatMap(body=>[...body.rows]);
    const regular = headerRows.length===1 && headers.length && headers.every(c=>c.colSpan===1&&c.rowSpan===1)
      && rows.every(row=>row.cells.length===headers.length && [...row.cells].every(c=>c.colSpan===1&&c.rowSpan===1));
    if (!regular) { table.classList.add('compact-matrix-table'); table.classList.remove('custom-responsive-table'); table._compactToolbar?.remove(); table._compactToolbar=null; return; }
    table.classList.remove('compact-matrix-table');
    const labels=headers.map((c,i)=>c.textContent.trim() || (i===headers.length-1?'Actions':'Field '+(i+1)));
    // This class is separate from renderTable's class: future custom redraws
    // must still be decorated by the view's existing mutation observer.
    table.classList.add('custom-responsive-table');
    headers.forEach((th,i)=>{if(/amount|cost|rate|balance|hours|litres|total|earned|payment/i.test(labels[i]))th.classList.add('table-cell-metric');});
    const parent=table.parentElement;
    if (!table._compactToolbar?.isConnected) {
      const toolbar=document.createElement('div');toolbar.className='custom-table-toolbar';
      const toggle=document.createElement('button');toggle.type='button';toggle.className='btn btn-ghost btn-sm';toggle.textContent='Table view';toggle.setAttribute('aria-pressed','false');
      toggle.addEventListener('click',()=>{const comparison=table.classList.toggle('table-phone-comparison');toggle.textContent=comparison?'Card view':'Table view';toggle.setAttribute('aria-pressed',String(comparison));});
      toolbar.append(toggle);table.before(toolbar);table._compactToolbar=toolbar;
    }
    rows.forEach(row=>{
      if(decoratedRows.has(row))return;
      decoratedRows.add(row);
      const cells=[...row.cells];
      cells.forEach((cell,i)=>{
        cell.dataset.label=labels[i];
        if(headers[i].classList.contains('table-cell-metric'))cell.classList.add('table-cell-metric');
        const text=cell.textContent.trim();
        if(text.length>180 && !cell.querySelector('input,select,textarea,button,a,details')){
          const details=document.createElement('details');details.className='table-long-text';
          const summary=document.createElement('summary');summary.textContent=text.slice(0,100).trim()+'…';
          const full=document.createElement('div');while(cell.firstChild)full.append(cell.firstChild);
          details.append(summary,full);cell.append(details);
        }
      });
    });
  });
}
