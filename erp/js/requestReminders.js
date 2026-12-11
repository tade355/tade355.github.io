import { supabase } from './supabaseClient.js';
import { store } from './store.js';
import { getCurrentUserId } from './session.js';
import { openModal } from './ui.js';
import { el } from './utils.js';
import { canSendRequestReminder, reminderKinds, reminderWait, activeRequestReminder } from './requestReminderRules.js';

export async function loadRequestReminders() {
  const { data, error } = await supabase.rpc('fund_request_reminder_states');
  if (error) {
    if (['PGRST202','42883'].includes(error.code)) return null;
    throw new Error(error.message);
  }
  return new Map((data || []).map(row => [row.request_id,row]));
}
export function requestReminderPanel(request, signature, state, onRefresh, available = true) {
  const kinds = reminderKinds(request,signature);
  const actor = getCurrentUserId();
  const panel = el('div',{class:'request-reminder-panel'});
  const active = activeRequestReminder(request,signature,state);
  if (active) panel.append(el('p',{class:'request-reminder-label'}, (active.kind === 'payment' ? 'Payment' : 'Approval') + ' reminder · existing request'));
  for (const kind of ['approval','payment']) {
    const last = state?.[kind];
    if (!last) continue;
    const person = store.find('employees',last.actor)?.name || last.actor;
    const when = new Date(last.sent_at).toLocaleString('en-GB',{timeZone:'Africa/Lagos'}) + ' WAT';
    panel.append(el('p',{},`${kind === 'payment' ? 'Payment' : 'Approval'} reminder by ${person} · ${when}`));
    if(last.note)panel.append(el('p',{},last.note));
  }
  if (!kinds.length || !canSendRequestReminder(request,actor)) return panel;
  if (!available) {
    panel.append(el('p',{},'Reminders are unavailable. Ask Olumide to check the reminder setup or reload the page.'));
    return panel;
  }
  const buttons = el('div',{class:'row-actions'});
  for (const kind of kinds) {
    const wait = reminderWait(state,kind);
    buttons.append(el('button',{type:'button',class:'btn btn-ghost btn-sm',...(wait > 0 ? {disabled:true} : {}),
      title:wait ? `Another ${kind} reminder can be sent in ${wait} minute(s).` : `Remind without creating a new request`,
      onClick:() => {
        const token = crypto.randomUUID();
        openModal({title:`Send ${kind} reminder · ${request.id}`,fields:[
          {name:'note',label:'Reminder note (optional, up to 500 characters)',type:'textarea'},
        ],initial:{note:''},submitLabel:'Send reminder',onSubmit:async data => {
          if (String(data.note || '').length > 500) throw new Error('Keep the reminder note within 500 characters.');
          const {error} = await supabase.rpc('send_fund_request_reminder',{p_id:request.id,p_kind:kind,p_note:String(data.note || '').trim(),p_token:token});
          if (error) throw new Error(error.message);
          await onRefresh();
        }});
      }},wait ? `Reminder sent · wait ${wait} min` : `Remind for ${kind}`));
  }
  panel.append(buttons);
  if(state?.approval || state?.payment){
    const history=el('details',{},[el('summary',{},'Reminder history')]);
    history.addEventListener('toggle',async()=>{
      if(!history.open || history.dataset.loaded)return;
      const {data,error}=await supabase.from('fund_request_reminders').select('kind,actor,note,sent_at').eq('request_id',request.id).order('sent_at',{ascending:false}).limit(100);
      if(error){history.append(el('p',{},'History could not be loaded.'));return;}
      history.dataset.loaded='true';
      history.append(...(data||[]).map(row=>el('p',{},`${row.kind} · ${store.find('employees',row.actor)?.name || row.actor} · ${new Date(row.sent_at).toLocaleString('en-GB',{timeZone:'Africa/Lagos'})} WAT${row.note ? ' · '+row.note : ''}`)));
    });
    panel.append(history);
  }
  return panel;
}
