import { supabase } from '../supabaseClient.js';
import { getCurrentUserId } from '../session.js';
import { el } from '../utils.js';
import { openCustomModal } from '../ui.js';
import { chatRPC } from '../messages.js';
import { messageRecordPath, messageTime } from '../messageRules.js';

export function renderMessages(container) {
  const me=getCurrentUserId();let directory={staff:[],projects:[]},threads=[],active=null,rows=[],busy=false,loading=false,token=0,lastSignature='',hasOlder=false;
  const requested=new URLSearchParams(location.hash.split('?')[1]||'').get('conversation');
  const root=el('section',{class:'erp-messages'});
  const notice=el('p',{class:'message-feedback',role:'status','aria-live':'polite'});
  const list=el('div',{class:'message-thread-list','aria-label':'Conversations'});
  const heading=el('h2',{},'Messages');
  const inbox=el('aside',{class:'message-inbox'},[el('div',{class:'message-toolbar'},[heading,el('button',{type:'button',class:'btn btn-primary',onClick:newConversation},'New message')]),list]);
  const panel=el('section',{class:'message-panel','aria-label':'Conversation'});
  root.append(inbox,panel);container.append(notice,root);
  const current=()=>container.contains(root)&&document.body.contains(root);
  const name=id=>directory.staff.find(p=>p.id===id)?.name||'Former staff member';
  let textarea,recordInput,sendButton,feed,older,feedback,linkBox,pendingSend=null;
  function errorText(e){notice.textContent=e.message||'Connection failed. Please try again.';}
  function signal(){window.dispatchEvent(new Event('erp-messages-changed'));}
  function renderList(){
    list.replaceChildren();
    if(!threads.length)list.append(el('p',{class:'table-empty'},'No conversations yet. Tap New message.'));
    for(const thread of threads){const b=el('button',{type:'button',class:'message-thread'+(thread.id===active?.id?' selected':''),onClick:()=>openThread(thread)},[
      el('strong',{},thread.title||'Conversation'),el('span',{},thread.kind==='project'?'Project conversation':'Private conversation'),
      Number(thread.unread)>0?el('span',{class:'message-unread'},String(thread.unread)+' unread'):null]);list.append(b);}
  }
  async function refreshInbox(){
    if(loading||!current()||document.hidden)return;
    loading=true;
    try{
      threads=await chatRPC('inbox')||[];
      if(!current())return;
      notice.textContent=navigator.onLine?'':'You are offline. Messages will send when you retry.';
      if(active&&!threads.some(t=>t.id===active.id)){token++;active=null;panel.replaceChildren(el('p',{},'This conversation is no longer available.'));root.classList.remove('conversation-open');}
      renderList();
      if(!active&&requested&&threads.some(t=>t.id===requested))await openThread(threads.find(t=>t.id===requested));
      else if(active)await loadMessages(false);
    }catch(e){if(current())errorText(e);}finally{loading=false;}
  }
  function newConversation(){
    openCustomModal({title:'New message',build(body,close){
      let selected=null;
      const search=el('input',{type:'search',class:'message-search-input',placeholder:'Type a staff name…','aria-label':'Search staff',autocomplete:'off'});
      const results=el('div',{class:'message-search-results'});
      const project=el('select',{'aria-label':'Project conversation'},[el('option',{value:''},'Or choose your project'),...directory.projects.map(p=>el('option',{value:p},p))]);
      const status=el('p',{role:'status'});
      const start=el('button',{type:'button',class:'btn btn-primary',onClick:async()=>{
        if(!selected&&!project.value){status.textContent='Choose a staff member or project.';return;}start.disabled=true;
        try{const id=await chatRPC('open',{p_person:selected,p_project:selected?null:project.value});await refreshInbox();const thread=threads.find(t=>t.id===id);if(!thread)throw new Error('Conversation could not be opened. Please retry.');close();await openThread(thread);}
        catch(e){status.textContent=e.message;}finally{start.disabled=false;}
      }},'Open conversation');
      search.addEventListener('input',()=>{selected=null;project.value='';results.replaceChildren();const q=search.value.trim().toLocaleLowerCase();if(q.length<2)return;
        const matches=directory.staff.filter(p=>p.id!==me&&p.name.toLocaleLowerCase().includes(q)).slice(0,8);
        for(const p of matches)results.append(el('button',{type:'button',class:'btn btn-ghost',onClick:()=>{selected=p.id;search.value=p.name;results.replaceChildren();}},p.name));
        if(!matches.length)results.append(el('p',{},'No matching staff.'));
      });
      project.addEventListener('change',()=>{selected=null;search.value='';results.replaceChildren();});
      body.append(el('label',{},['Message a colleague',search]),results);
      if(directory.projects.length)body.append(project);
      body.append(status,start);
    }});
  }
  async function openThread(thread){
    if(busy){notice.textContent='Wait for the current message to finish sending.';return;}
    if(textarea?.value.trim()&&!window.confirm('Discard the unsent message and open this conversation?'))return;
    active=thread;rows=[];lastSignature='';pendingSend=null;token++;root.classList.add('conversation-open');renderList();
    const back=el('button',{type:'button',class:'btn btn-ghost message-back',onClick:()=>{root.classList.remove('conversation-open');}},'← Conversations');
    feed=el('div',{class:'message-feed','aria-label':'Messages'});
    older=el('button',{type:'button',class:'btn btn-ghost',onClick:()=>loadMessages(true)},'Load earlier messages');older.style.display='none';
    textarea=el('textarea',{rows:2,maxlength:4000,placeholder:'Write a message…','aria-label':'Message'});
    recordInput=el('input',{type:'text',placeholder:'Paste an ERP page or record link','aria-label':'ERP record link',maxlength:500});
    linkBox=el('details',{class:'message-link-box'},[el('summary',{},'Link an ERP record (optional)'),recordInput,el('small',{},'The recipient still needs permission to open the record.')]);
    feedback=el('p',{class:'message-feedback',role:'status','aria-live':'polite'});
    sendButton=el('button',{type:'submit',class:'btn btn-primary'},'Send');
    const form=el('form',{class:'message-compose',onSubmit:send},[textarea,linkBox,el('div',{class:'message-send-row'},[feedback,sendButton])]);
    panel.replaceChildren(el('div',{class:'message-toolbar'},[back,el('div',{},[el('h2',{},thread.title||'Conversation'),el('small',{},thread.kind==='project'?'Visible to current project members and management':'Only the two participants can read this conversation')])]),older,feed,form);
    await loadMessages(false);textarea.focus();
  }
  async function loadMessages(earlier){
    const id=active?.id,t=token;if(!id||!current())return;
    let query=supabase.from('erp_messages').select('id,seq,sender_id,body,record_path,created_at').eq('conversation_id',id).order('seq',{ascending:!earlier&&rows.length>0}).limit(50);
    if(earlier&&rows.length)query=query.lt('seq',rows[0].seq);
    else if(rows.length)query=query.gt('seq',rows[rows.length-1].seq);
    const result=await query;
    if(t!==token||!current())return;
    if(result.error){feedback.textContent='Could not load messages. Use Refresh to try again.';return;}
    const batch=(!earlier&&rows.length)?(result.data||[]):(result.data||[]).reverse();
    if(earlier){rows=[...batch,...rows];hasOlder=batch.length===50;}
    else{const map=new Map(rows.map(r=>[r.id,r]));batch.forEach(r=>map.set(r.id,r));rows=[...map.values()].sort((a,b)=>Number(a.seq)-Number(b.seq));if(!lastSignature)hasOlder=batch.length===50;}
    const receipts=await supabase.from('erp_message_reads').select('employee_id,last_seq').eq('conversation_id',id);
    if(t!==token||!current())return;
    const signature=JSON.stringify([rows.map(r=>r.id),receipts.data]);
    const nearBottom=feed.scrollHeight-feed.scrollTop-feed.clientHeight<100;
    if(signature!==lastSignature){const oldHeight=feed.scrollHeight;feed.replaceChildren();
      if(!rows.length)feed.append(el('p',{class:'table-empty'},'Start the conversation.'));
      for(const row of rows){const own=row.sender_id===me;
        const read=active.kind==='direct'&&(receipts.data||[]).some(r=>r.employee_id!==me&&Number(r.last_seq)>=Number(row.seq));
        const link=messageRecordPath(row.record_path);
        feed.append(el('article',{class:'message-bubble'+(own?' own':'')},[el('strong',{},own?'You':name(row.sender_id)),el('p',{},row.body),link?el('a',{href:link},'Open related ERP record'):null,el('small',{},messageTime(row.created_at)+(own?(read?' · Read':' · Sent'):''))]));
      }
      if(earlier)feed.scrollTop=feed.scrollHeight-oldHeight;else if(nearBottom||!lastSignature)feed.scrollTop=feed.scrollHeight;
      lastSignature=signature;
    }
    older.style.display=hasOlder?'':'none';
    // Do not mark unseen messages read while the user is looking further up.
    if(!document.hidden&&document.hasFocus()&&feed.scrollHeight-feed.scrollTop-feed.clientHeight<100&&rows.length){
      try{await chatRPC('read',{p_conversation:id,p_last_seq:rows[rows.length-1].seq});const item=threads.find(x=>x.id===id);if(item)item.unread=0;renderList();signal();}catch{/* Keep unread on failure. */}
    }
  }
  async function send(event){
    event.preventDefault();if(busy||!active)return;
    const body=textarea.value.trim(),path=messageRecordPath(recordInput.value,location.origin);
    if(!body){feedback.textContent='Write a message first.';return;}
    if(path===null){feedback.textContent='Use a link from this ERP.';return;}
    if(!navigator.onLine){feedback.textContent='Offline — your text is still here. Retry when connected.';return;}
    const data={p_conversation:active.id,p_body:body,p_record_path:path};
    if(!pendingSend||JSON.stringify(pendingSend.data)!==JSON.stringify(data))pendingSend={id:crypto.randomUUID(),data};
    busy=true;sendButton.disabled=true;textarea.disabled=true;recordInput.disabled=true;feedback.textContent='Sending…';
    try{await chatRPC('send',{...data,p_id:pendingSend.id});pendingSend=null;textarea.value='';recordInput.value='';linkBox.open=false;feedback.textContent='Sent';signal();await loadMessages(false);await refreshInbox();}
    catch(e){feedback.textContent=e.message+' Your text is kept; tap Retry.';sendButton.textContent='Retry';}
    finally{busy=false;sendButton.disabled=false;textarea.disabled=false;recordInput.disabled=false;if(!pendingSend)sendButton.textContent='Send';}
  }
  const refresh=el('button',{type:'button',class:'btn btn-ghost',onClick:refreshInbox},'Refresh');inbox.querySelector('.message-toolbar').append(refresh);
  panel.append(el('p',{class:'table-empty'},'Choose a conversation or start a new message.'));
  async function init(){try{directory=await chatRPC('directory')||directory;await refreshInbox();}catch(e){if(current())errorText(e);}}
  init();
  const timer=setInterval(()=>{if(!current()){clearInterval(timer);return;}if(!document.hidden&&navigator.onLine)refreshInbox();},10000);
}
