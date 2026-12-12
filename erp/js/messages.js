import { createChatPresence } from './chatPresence.js';
import { getCurrentUserId } from './session.js';
import { supabase } from './supabaseClient.js';
import { el, ico } from './utils.js';
import { messageUnread } from './messageRules.js';

export async function chatRPC(name, args = {}) {
  const {data,error} = await supabase.rpc('erp_chat_'+name,args);
  if (error) throw new Error(['PGRST202','42883'].includes(error.code)
    ? 'Messaging is awaiting database setup. Please contact the administrator.'
    : error.message || 'Could not connect. Please try again.');
  return data;
}
let presence, presenceUser;
export function getChatPresence() {
  const id=getCurrentUserId();
  if(!presence || presenceUser!==id){presence?.stop();presenceUser=id;presence=createChatPresence({rpc:chatRPC,employeeId:id,notify:detail=>window.dispatchEvent(new CustomEvent('erp-chat-presence',{detail}))});presence.start();}
  return presence;
}
export function initMessages(container) {
  getChatPresence();
  const badge=el('span',{class:'notification-count','aria-hidden':'true'});badge.hidden=true;
  const button=el('a',{href:'#/messages',class:'notification-bell erp-message-button','aria-label':'Messages',title:'Messages'},[ico('chat'),badge]);
  container.prepend(button);
  let busy=false;
  async function refresh() {
    if(busy||document.hidden||!navigator.onLine)return;
    busy=true;
    try { const rows=await chatRPC('inbox');const n=messageUnread(rows||[]);badge.textContent=n>99?'99+':String(n);badge.hidden=!n;button.setAttribute('aria-label',n?`Messages, ${n} unread`:'Messages'); }
    catch { button.title='Messages — open to check connection'; }
    finally {busy=false;}
  }
  window.addEventListener('erp-messages-changed',refresh);
  document.addEventListener('visibilitychange',refresh);
  window.addEventListener('online',refresh);
  setInterval(refresh,15000);refresh();
}
