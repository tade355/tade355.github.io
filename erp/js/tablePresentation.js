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

// Wide registers retain identity, key figures, review state and all actions.
// Other source fields remain in Details and complete exports.
export function defaultCompactColumns(columns, preferred = []) {
  if (columns.some(c=>!c.key) || new Set(columns.map(c=>c.key)).size !== columns.length) return null;
  if (columns.length <= 8) return columns.map(c => c.key);
  const selected = new Set();
  const add = c => { if (c && selected.size < 7) selected.add(c.key); };
  columns.slice(0,2).forEach(add);
  preferred.map(key=>columns.find(c=>c.key===key)).filter(c=>c&&!/action/i.test(c.key)).slice(0,4).forEach(add);
  columns.filter(c=>/^(status|state|review|balance|outstanding|total|amount|hoursWorked|quantity)$/i.test(c.key||'')).forEach(add);
  columns.filter(c=>isMetricColumn(c)&&!/rate|price|unit/i.test(c.key||'')).forEach(add);
  columns.filter(c=>!/notes?|remarks?|description|attachment|address|reference|signature/i.test(c.key||'')).forEach(add);
  columns.forEach(add);
  columns.filter(c=>/action|controls|tools|select|include|checkbox/i.test(c.key||'')||!c.label).forEach(c=>selected.add(c.key));
  return [...selected];
}
