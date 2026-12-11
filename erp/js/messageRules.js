const RECORD_ROUTES = new Set(['fundRequests','operations','dailyDashboard','dailyStatus','dozerIssues','resourceManagement','projects','actionCenter']);
export function messageRecordPath(value, origin = 'https://tade355.github.io') {
  let path = String(value || '').trim();
  if (!path) return '';
  if (!path.startsWith('#/')) {
    try { const url = new URL(path); if (url.origin !== origin || !url.pathname.startsWith('/erp/')) return null; path = url.hash; } catch { return null; }
  }
  const match = path.match(/^#\/([A-Za-z]+)(?:\?[A-Za-z0-9%&=+_.~-]*)?$/);
  return path.length <= 500 && match && RECORD_ROUTES.has(match[1]) ? path : null;
}
export function messageUnread(rows) { return rows.reduce((sum,row)=>sum+Math.max(0,Number(row.unread)||0),0); }
export function messageTime(value) {
  return new Date(value).toLocaleString('en-GB',{timeZone:'Africa/Lagos',day:'2-digit',month:'short',hour:'numeric',minute:'2-digit',hour12:true});
}
