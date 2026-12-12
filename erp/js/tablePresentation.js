export function prioritizeTableColumns(columns, keys = []) {
  return [...keys.map(key => columns.find(column => column.key === key)).filter(Boolean),
    ...columns.filter(column => !keys.includes(column.key))];
}

// Presentation only: CSV exports continue to use the original complete columns.
export function compactColumnPlan(columns, keys) {
  const selected = new Set(keys);
  return { visible: [...selected].map(key => columns.find(c => c.key === key)).filter(Boolean), details: columns.filter(c => !selected.has(c.key)) };
}

export function isMetricColumn(column) {
  return /amount|total|balance|outstanding|cost|price|rate|hours|litres|quantity|principal|repaid|earned|paid|fuelused|closingdiesel/i.test(column.key || '')
    && !/date|at$|status|name|note|method|basis|type/i.test(column.key || '');
}

// Keep identity, a main figure, status and actions visible; extra fields remain
// available in the same record, without duplicating interactive DOM controls.
export function primaryColumnIndexes(columns, preferredKeys) {
  if (preferredKeys?.length) return new Set(columns.map((c,i)=>preferredKeys.includes(c.key)?i:-1).filter(i=>i>=0));
  const selected = new Set();
  const add = index => { if(index>=0 && selected.size<6)selected.add(index); };
  add(0);add(1);
  add(columns.findIndex(c=>c.key==='actions'));
  add(columns.findIndex(c=>/^(status|state)$/.test(c.key||'')));
  add(columns.findIndex(c=>isMetricColumn(c)));
  columns.forEach((column,index)=>{if(!/notes?|description|remarks|feedback|signature|attachment|address/i.test(column.key||''))add(index);});
  columns.forEach((_,index)=>add(index));
  return selected;
}
