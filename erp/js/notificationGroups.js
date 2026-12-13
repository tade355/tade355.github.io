// Group only explicit request references; never infer identity from a description.
export function notificationRequestId(row) {
  if (row.action_id) return null;
  const event=/^fund:(FR-\d+):/i.exec(row.event_key||'');
  if(event)return event[1].toUpperCase();
  if(!/^#\/(fundRequests|accounting)(\?|$)/.test(row.target_path||''))return null;
  const title=String(row.title||''),message=String(row.message||'');
  if(!/request|payment|recommend|approv|authoriz/i.test(title))return null;
  const titleIds=[...new Set(title.toUpperCase().match(/\bFR-\d+\b/g)||[])];
  if(titleIds.length===1)return titleIds[0];
  const explicit=/^\s*(FR-\d+)\s*[—–:]/i.exec(message)||/\((FR-\d+)\)\s*$/i.exec(message);
  if(explicit)return explicit[1].toUpperCase();
  const ids=[...new Set(message.toUpperCase().match(/\bFR-\d+\b/g)||[])];
  return ids.length===1?ids[0]:null;
}
const rank=row=>/request paid|fully paid/i.test(row.title||'')?6:/held|cancel|reject|returned/i.test(row.title||'')?5:/approv/i.test(row.title||'')&&!/reminder/i.test(row.title||'')?4:/recommend/i.test(row.title||'')?3:0;
export function compareNotifications(a,b){return (Date.parse(b.created_at)||0)-(Date.parse(a.created_at)||0)||rank(b)-rank(a)||String(a.id).localeCompare(String(b.id));}
export function groupNotifications(rows){
  const groups=new Map();
  for(const row of [...rows].sort(compareNotifications)){
    const requestId=notificationRequestId(row),key=requestId||'notification:'+row.id;
    if(!groups.has(key))groups.set(key,{key,requestId,rows:[],latest:row,unread:0});
    const group=groups.get(key);group.rows.push(row);if(!row.read_at)group.unread++;
  }
  return [...groups.values()].sort((a,b)=>compareNotifications(a.latest,b.latest));
}
