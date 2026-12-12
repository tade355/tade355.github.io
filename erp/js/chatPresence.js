import { chatActive, CHAT_STATUSES } from './messageRules.js';

// One heartbeat for this browser page, shared by header and Messages. Sessions
// expire independently, so closing a tab never signs another device out.
export function createChatPresence({rpc,employeeId,notify=()=>{},now=()=>Date.now()}) {
  const session=crypto.randomUUID(),events=new AbortController();
  let lastInput=now(),lastTyping=0,conversation=null,typingTimer,timer,busy=false,lastPulse=0,retryAfter=0,pendingStatus=null,pending=false,stopped=false;
  let state={supported:null,status:'available',error:''};
  const active=()=>chatActive(lastInput,now(),!document.hidden,document.hasFocus());
  const publish=()=>notify({...state});
  async function pulse(status){
    if(status!==undefined)pendingStatus=status;
    if(busy){pending=true;return;}
    if(stopped||!employeeId||!navigator.onLine||now()<retryAfter)return;
    busy=true;lastPulse=now();const chosen=pendingStatus;pendingStatus=null;
    try{
      const result=await rpc('heartbeat',{p_session:session,p_active:active(),p_conversation:conversation,p_typing:state.status!=='offline'&&!!conversation&&now()-lastTyping<4000,p_status:chosen});
      state={supported:true,status:result||state.status,error:''};retryAfter=0;publish();
    }catch(e){state={...state,supported:false,error:e.message};retryAfter=now()+60000;publish();}
    finally{busy=false;if((pendingStatus!==null||pending)&&!stopped){pending=false;void pulse();}}
  }
  function activity(){const wasActive=active();lastInput=now();if(!wasActive||now()-lastPulse>20000)void pulse();}
  function clearTyping(){clearTimeout(typingTimer);lastTyping=0;void pulse();}
  function typing(id){
    if(!id){conversation=null;clearTyping();return;}
    const first=!lastTyping || conversation!==id;
    conversation=id;lastInput=now();lastTyping=now();clearTimeout(typingTimer);
    if(first||now()-lastPulse>1800)void pulse();
    typingTimer=setTimeout(clearTyping,4000);
  }
  function refresh(){retryAfter=0;void pulse();}
  return {
    snapshot:()=>({...state}),
    start(){if(timer)return;document.addEventListener('pointerdown',activity,{passive:true,signal:events.signal});document.addEventListener('keydown',activity,{signal:events.signal});document.addEventListener('visibilitychange',()=>{if(document.hidden)lastTyping=0;void pulse();},{signal:events.signal});window.addEventListener('focus',activity,{signal:events.signal});window.addEventListener('blur',()=>{lastTyping=0;void pulse();},{signal:events.signal});window.addEventListener('online',refresh,{signal:events.signal});window.addEventListener('offline',()=>{state={...state,supported:false,error:'Offline'};publish();},{signal:events.signal});timer=setInterval(()=>void pulse(),25000);void pulse();},
    typing,
    clearTyping,
    async setStatus(status){if(!CHAT_STATUSES.some(s=>s.value===status))throw new Error('Choose a presence status.');retryAfter=0;await pulse(status);return {...state};},
    refresh,
    stop(){stopped=true;events.abort();clearInterval(timer);clearTimeout(typingTimer);}
  };
}
