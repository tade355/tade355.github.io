import { supabase } from '../supabaseClient.js';
import { getCurrentUserId, getCurrentUser } from '../session.js';
import { el, ico } from '../utils.js';
import { openCustomModal } from '../ui.js';
import { chatRPC, getChatPresence } from '../messages.js';
import { messageRecordPath, messageTime, messageDay, messageInitials, messageReaders, CHAT_STATUSES, chatStatusLabel } from '../messageRules.js';

export function renderMessages(container) {
  const me=getCurrentUserId();let directory={staff:[],projects:[]},threads=[],active=null,rows=[],busy=false,loading=false,token=0,lastSignature='',hasOlder=false;
  const requested=new URLSearchParams(location.hash.split('?')[1]||'').get('conversation');
  const root=el('section',{class:'erp-messages'});
  const notice=el('p',{class:'message-feedback',role:'status','aria-live':'polite'});
  const list=el('div',{class:'message-thread-list','aria-label':'Conversations'});
  const presence=getChatPresence();let lastListSignature='',signals={staff:[],typing:[]},signalsKnown=false,signalsLoading=false,unreadOnly=false,messageLoading=new Set(),marked=new Map();
  const statusSelect=el('select',{'aria-label':'Your availability'},CHAT_STATUSES.map(s=>el('option',{value:s.value},s.label)));statusSelect.disabled=true;
  const setupNote=el('p',{class:'message-presence-note',role:'status','aria-live':'polite'});
  const search=el('input',{type:'search',class:'message-search-input',placeholder:'Search chats','aria-label':'Search conversations'});
  const unreadFilter=el('button',{type:'button',class:'message-filter', 'aria-pressed':'false',onClick:()=>{unreadOnly=!unreadOnly;unreadFilter.setAttribute('aria-pressed',String(unreadOnly));renderList();}},'Unread');
  const heading=el('h2',{},'Chat');
  const inbox=el('aside',{class:'message-inbox'},[el('div',{class:'message-toolbar'},[heading,el('button',{type:'button',class:'btn btn-primary',onClick:newConversation},'New message')]),list]);
  inbox.prepend(el('div',{class:'message-self'},[avatar(getCurrentUser()?.name||'You'),el('div',{},[el('strong',{},getCurrentUser()?.name||'Your availability'),statusSelect])]));
  inbox.insertBefore(el('div',{class:'message-inbox-search'},[search,el('div',{class:'message-filters'},[el('span',{},'Conversations'),unreadFilter])]),list);
  const panel=el('section',{class:'message-panel','aria-label':'Conversation'});
  root.append(inbox,panel);container.append(notice,setupNote,root);
  const current=()=>container.contains(root)&&document.body.contains(root);
  const name=id=>directory.staff.find(p=>p.id===id)?.name||'Former staff member';
  let textarea,recordInput,sendButton,feed,older,feedback,linkBox,typingBox,threadPresence,pendingSend=null;
  function peerId(thread){if(thread.peer_id)return thread.peer_id;const matches=directory.staff.filter(p=>p.id!==me&&p.name===thread.title);return matches.length===1?matches[0].id:null;}
  function personStatus(id){return signalsKnown && navigator.onLine && presence.snapshot().supported===true ? signals.staff.find(p=>p.employee_id===id)?.status || null : null;}
  function avatar(label,status){return el('span',{class:'message-avatar','aria-hidden':'true'},[el('span',{},messageInitials(label)),status?el('i',{class:'message-presence-dot status-'+status}):null]);}
  function errorText(e){notice.textContent=e.message||'Connection failed. Please try again.';}
  function signal(){window.dispatchEvent(new Event('erp-messages-changed'));}
  function renderList(){
    const q=search.value.trim().toLocaleLowerCase();
    const signature=JSON.stringify([q,unreadOnly,active?.id,threads.map(t=>[t.id,t.title,t.preview,t.unread,t.updated_at,personStatus(peerId(t))])]);
    if(signature===lastListSignature)return;lastListSignature=signature;list.replaceChildren();
    const visible=threads.filter(t=>(!unreadOnly||Number(t.unread)>0)&&(!q||(t.title+' '+(t.preview||'')).toLocaleLowerCase().includes(q)));
    if(!visible.length)list.append(el('p',{class:'table-empty'},threads.length?'No chats match this filter.':'No conversations yet. Start a new message.'));
    for(const thread of visible){const status=thread.kind==='direct'?personStatus(peerId(thread)):null;
      const b=el('button',{type:'button',class:'message-thread'+(thread.id===active?.id?' selected':''),'aria-current':thread.id===active?.id?'true':'false',onClick:()=>openThread(thread)},[
        avatar(thread.title||'Conversation',status),el('span',{class:'message-thread-content'},[
          el('span',{class:'message-thread-heading'},[el('strong',{},thread.title||'Conversation'),thread.updated_at?el('time',{},new Date(thread.updated_at).toLocaleTimeString('en-GB',{timeZone:'Africa/Lagos',hour:'numeric',minute:'2-digit',hour12:true})):null]),
          el('span',{class:'message-preview'},thread.preview||(thread.kind==='project'?'Project conversation':'Private conversation')),
          el('span',{class:'message-thread-meta'},[el('span',{},thread.kind==='project'?'Project':chatStatusLabel(status)),Number(thread.unread)>0?el('span',{class:'message-unread'},String(thread.unread)+' unread'):null])
        ])]);list.append(b);
    }
  }
  function showSignals(){
    const snapshot=presence.snapshot();statusSelect.disabled=snapshot.supported!==true;
    if(CHAT_STATUSES.some(s=>s.value===snapshot.status))statusSelect.value=snapshot.status;
    setupNote.textContent=snapshot.supported===false?(snapshot.error.includes('awaiting database setup')?'Availability and typing indicators are not active yet. Your messages still work.':'Availability is temporarily unavailable. Use Refresh to reconnect.') : '';
    if(threadPresence&&active){const status=active.kind==='direct'?personStatus(peerId(active)):null;threadPresence.replaceChildren(active.kind==='project'?el('span',{},'Project conversation · current members'):el('span',{class:'message-person-status'},[status?el('i',{class:'message-presence-dot status-'+status}):null,chatStatusLabel(status)]));}
    if(typingBox){const ids=signalsKnown?signals.typing||[]:[];typingBox.replaceChildren();if(ids.length){const names=ids.slice(0,2).map(name);typingBox.append(el('span',{class:'message-typing-dots','aria-hidden':'true'},[el('i'),el('i'),el('i')]),names.join(' and ')+(ids.length>2?' and others':'')+(ids.length===1?' is typing…':' are typing…'));}}
    renderList();
  }
  async function loadSignals(){
    if(signalsLoading||!current()||document.hidden||!navigator.onLine)return;
    if(presence.snapshot().supported===false){showSignals();return;}
    signalsLoading=true;const id=active?.id||null;
    try{const result=await chatRPC('signals',{p_conversation:id});if(!current()||id!==(active?.id||null))return;signals=result||{staff:[],typing:[]};signalsKnown=true;showSignals();}
    catch{signalsKnown=false;signals={staff:[],typing:[]};if(current())showSignals();}
    finally{signalsLoading=false;}
  }
  search.addEventListener('input',renderList);
  statusSelect.addEventListener('change',async()=>{statusSelect.disabled=true;const requested=statusSelect.value;await presence.setStatus(requested);if(!current())return;showSignals();await loadSignals();});
  const presenceEvents=new AbortController();window.addEventListener('erp-chat-presence',()=>{if(current())showSignals();},{signal:presenceEvents.signal});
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
    if(active?.id===thread.id&&root.classList.contains('conversation-open'))return;
    if(textarea?.value.trim()&&!window.confirm('Discard the unsent message and open this conversation?'))return;
    presence.typing(null);
    active=thread;rows=[];lastSignature='';pendingSend=null;token++;root.classList.add('conversation-open');renderList();
    const back=el('button',{type:'button',class:'btn btn-ghost message-back',onClick:()=>{presence.typing(null);root.classList.remove('conversation-open');if(typingBox)typingBox.replaceChildren();}},'← Conversations');
    feed=el('div',{class:'message-feed','aria-label':'Message history',tabindex:'0'});
    typingBox=el('div',{class:'message-typing',role:'status','aria-live':'polite'});
    threadPresence=el('div',{class:'message-thread-presence'});
    older=el('button',{type:'button',class:'btn btn-ghost',onClick:()=>loadMessages(true)},'Load earlier messages');older.style.display='none';
    textarea=el('textarea',{rows:2,maxlength:4000,placeholder:'Type a message…','aria-label':'Message'});
    textarea.addEventListener('input',()=>{if(textarea.value.trim())presence.typing(active.id);else presence.typing(null);});
    textarea.addEventListener('blur',()=>presence.typing(null));
    textarea.addEventListener('keydown',event=>{if(event.key==='Enter'&&(event.ctrlKey||event.metaKey)){event.preventDefault();textarea.form.requestSubmit();}});
    recordInput=el('input',{type:'text',placeholder:'Paste an ERP page or record link','aria-label':'ERP record link',maxlength:500});
    linkBox=el('details',{class:'message-link-box'},[el('summary',{},'Link an ERP record (optional)'),recordInput,el('small',{},'Only colleagues with access can open the linked record.')]);
    feedback=el('p',{class:'message-feedback',role:'status','aria-live':'polite'});
    sendButton=el('button',{type:'submit',class:'btn btn-primary'},[ico('send'),'Send']);
    const form=el('form',{class:'message-compose',onSubmit:send},[textarea,linkBox,el('div',{class:'message-send-row'},[el('small',{class:'message-compose-hint'},'Ctrl + Enter to send'),feedback,sendButton])]);
    panel.replaceChildren(el('div',{class:'message-toolbar'},[back,el('div',{},[el('h2',{},thread.title||'Conversation'),threadPresence,el('small',{class:'message-privacy'},thread.kind==='project'?'Visible to current project members and management':'Private conversation')])]),older,feed,typingBox,form);
    showSignals();await Promise.all([loadMessages(false),loadSignals()]);if(current()&&active?.id===thread.id)textarea.focus();
  }
  async function loadMessages(earlier){
    const id=active?.id,t=token;if(!id||!current())return;
    const lock=id+':'+earlier;if(messageLoading.has(lock))return;messageLoading.add(lock);
    try {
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
    const signature=JSON.stringify([rows.map(r=>r.id),receipts.data,!!receipts.error]);
    const nearBottom=feed.scrollHeight-feed.scrollTop-feed.clientHeight<100;
    if(signature!==lastSignature){const oldHeight=feed.scrollHeight;feed.replaceChildren();
      if(!rows.length)feed.append(el('p',{class:'table-empty'},'Start the conversation.'));
      let previousDay='';
      for(const row of rows){const own=row.sender_id===me,day=messageDay(row.created_at);
        if(day!==previousDay){feed.append(el('div',{class:'message-day'},el('span',{},day)));previousDay=day;}
        const readers=messageReaders(row,receipts.error?[]:receipts.data,me),link=messageRecordPath(row.record_path);
        const receipt=own?el('span',{class:'message-receipt'+(readers.length?' seen':''),'aria-label':receipts.error?'Read status unavailable':readers.length?'Read by '+readers.map(name).join(', '):'Sent',title:readers.length?'Read by '+readers.map(name).join(', '):'Saved successfully; no read receipt yet'},[ico(readers.length?'eye':'check'),receipts.error?'Sent · Read status unavailable':readers.length?(active.kind==='direct'?'Read':'Seen by '+readers.length):'Sent']):null;
        feed.append(el('article',{class:'message-item'+(own?' own':'')},[!own?avatar(name(row.sender_id),personStatus(row.sender_id)):null,el('div',{class:'message-bubble'+(own?' own':'')},[el('div',{class:'message-bubble-heading'},[el('strong',{},own?'You':name(row.sender_id)),el('time',{datetime:row.created_at},new Date(row.created_at).toLocaleTimeString('en-GB',{timeZone:'Africa/Lagos',hour:'numeric',minute:'2-digit',hour12:true}))]),el('p',{},row.body),link?el('a',{href:link},'Open related ERP record'):null,receipt])]));
      }
      if(earlier)feed.scrollTop=feed.scrollHeight-oldHeight;else if(nearBottom||!lastSignature)feed.scrollTop=feed.scrollHeight;
      lastSignature=signature;
    }
    older.style.display=hasOlder?'':'none';
    // Do not mark unseen messages read while the user is looking further up.
    if(!document.hidden&&document.hasFocus()&&feed.getClientRects().length&&feed.getBoundingClientRect().bottom<=innerHeight+1&&feed.getBoundingClientRect().bottom>0&&feed.scrollHeight-feed.scrollTop-feed.clientHeight<100&&rows.length&&Number(marked.get(id)||0)<Number(rows[rows.length-1].seq)){
      const latestSeq=Number(rows[rows.length-1].seq);
      try{await chatRPC('read',{p_conversation:id,p_last_seq:latestSeq});marked.set(id,latestSeq);const item=threads.find(x=>x.id===id);if(item)item.unread=0;renderList();signal();}catch{/* Keep unread on failure. */}
    }
    } catch {if(t===token&&current())feedback.textContent='Could not refresh messages. Use Refresh to retry.';}
    finally {messageLoading.delete(lock);}
  }
  async function send(event){
    event.preventDefault();if(busy||!active)return;
    const body=textarea.value.trim(),path=messageRecordPath(recordInput.value,location.origin);
    if(!body){feedback.textContent='Write a message first.';return;}
    if(path===null){feedback.textContent='Use a link from this ERP.';return;}
    if(!navigator.onLine){feedback.textContent='Offline — your text is still here. Retry when connected.';return;}
    const data={p_conversation:active.id,p_body:body,p_record_path:path};
    if(!pendingSend||JSON.stringify(pendingSend.data)!==JSON.stringify(data))pendingSend={id:crypto.randomUUID(),data};
    presence.typing(null);busy=true;sendButton.disabled=true;textarea.disabled=true;recordInput.disabled=true;feedback.textContent='Sending…';
    try{await chatRPC('send',{...data,p_id:pendingSend.id});pendingSend=null;textarea.value='';recordInput.value='';linkBox.open=false;feedback.textContent='Sent';signal();await loadMessages(false);await refreshInbox();}
    catch(e){feedback.textContent=e.message+' Your text is kept; tap Retry.';sendButton.textContent='Retry';}
    finally{busy=false;sendButton.disabled=false;textarea.disabled=false;recordInput.disabled=false;if(!pendingSend)sendButton.replaceChildren(ico('send'),'Send');}
  }
  const refresh=el('button',{type:'button',class:'btn btn-ghost',onClick:()=>{presence.refresh();void refreshInbox();void loadSignals();}},'Refresh');inbox.querySelector('.message-toolbar').append(refresh);
  panel.append(el('div',{class:'message-welcome'},[ico('chat'),el('h2',{},'Keep work moving'),el('p',{},'Choose a chat or start a conversation with a colleague.'),el('small',{},'Private chats and project conversations, together in one place.')]));
  async function init(){try{directory=await chatRPC('directory')||directory;await Promise.all([refreshInbox(),loadSignals()]);showSignals();}catch(e){if(current())errorText(e);}}
  init();
  const timer=setInterval(()=>{if(!current()){clearInterval(timer);clearInterval(liveTimer);presenceEvents.abort();presence.typing(null);return;}if(!document.hidden&&navigator.onLine)refreshInbox();},10000);
  const liveTimer=setInterval(()=>{if(!current()){clearInterval(liveTimer);return;}if(!document.hidden&&navigator.onLine){void loadSignals();if(active&&feed?.getClientRects().length)void loadMessages(false);}else if(typingBox)typingBox.replaceChildren();},3000);
}
