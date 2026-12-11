// Explicit reviewed line classifications preserve one request and payment.
// Untagged historical items continue to use their request's category.
const categoryTag = /^\[Category:\s*(Maintenance|Manual Operations)\]\s*/i;
export function requestLineCategory(request, item) {
  const match = categoryTag.exec(String(item?.description || ''));
  return match ? (/^maintenance$/i.test(match[1]) ? 'Maintenance' : 'Manual Operations') : request.costHead || '';
}
export function requestLineDescription(item) {
  return String(item?.description || '').replace(categoryTag, '');
}
export function requestCategoryLabel(request) {
  const categories = [...new Set((request.items || []).map(item => requestLineCategory(request, item)))].filter(Boolean);
  const label = category => category === 'Maintenance' ? 'Bulldozer maintenance' : category === 'Administration' ? 'Admin / office' : category === 'Vehicle Maintenance' ? 'Vehicle maintenance' : category;
  return categories.length > 1 ? 'Mixed: ' + categories.map(label).join(' / ') : label(categories[0] || request.costHead || '—');
}
// Split a reporting amount, including a partial cash payment, without posting
// records or changing the total. Every allocation retains its source ID.
export function classifiedRequestCostRows(request, row) {
  const groups = new Map();
  for (const item of request.items || []) {
    const category = requestLineCategory(request,item) || 'Uncategorized';
    groups.set(category,(groups.get(category)||0)+(Number(item.amount)||0));
  }
  if (groups.size < 2) return [{...row,costHead:groups.keys().next().value || row.costHead}];
  const total = [...groups.values()].reduce((sum,value)=>sum+value,0);
  if (!(total>0)) return [row];
  let allocated=0;
  return [...groups].map(([costHead,value],index)=>{
    const amount=index===groups.size-1?Number(row.amount)-allocated:Number(row.amount)*value/total;
    allocated+=amount;
    return {...row,costHead,amount,description:row.description+' — '+costHead+' allocation'};
  });
}
