import { isChristmasSeason, CHRISTMAS_END } from './holidaySeason.js';

const HAT = '<svg viewBox="0 0 64 42" aria-hidden="true" focusable="false"><path d="M8 32C13 17 21 3 33 3c10 0 17 7 23 18l-10 3c-4-7-6-10-10-10l5 19Z" fill="#c93442"/><path d="M10 30c10-3 22-3 33 0l-1 9c-11-2-23-2-34 0Z" fill="#fff8ec" stroke="#dfd7c7" stroke-width="1"/><circle cx="55" cy="24" r="6" fill="#fff8ec" stroke="#dfd7c7" stroke-width="1"/></svg>';
const CSS = `
.festive-logo{position:relative;display:inline-block;flex:none;line-height:0;overflow:visible}
.festive-logo>img{display:block}
.festive-logo-brand{width:44px;height:44px}
.festive-logo-gate{display:block;width:64px;height:64px;margin:0 auto}
.festive-logo-topbar{display:none;width:28px;height:28px}
.festive-logo .festive-cap{position:absolute;left:12%;top:-36%;width:96%;height:76%;pointer-events:none;transform:rotate(-12deg)}
.festive-cap svg{display:block;width:100%;height:100%}
.erp-christmas .topbar{border-bottom:2px solid #c2a151}
.erp-christmas .topbar-tag{color:var(--text-primary);border-color:#b99a54}
.festive-banner{display:flex;align-items:center;gap:10px;padding:7px 12px;margin:10px 16px 0;border:1px solid var(--border,#d9dfd9);border-left:3px solid #b99a54;border-radius:10px;background:var(--surface-1,#fcfcfb);color:var(--text-primary,#18342a);font-size:13px;line-height:1.4}
.festive-banner-text{flex:1;min-width:0;overflow-wrap:anywhere}
.festive-banner-text strong{display:block;font-size:13px}
.festive-banner-dismiss{flex:none;min-width:44px;min-height:44px;border:0;border-radius:8px;background:transparent;color:inherit;font:inherit;font-size:23px;cursor:pointer}
@media(max-width:900px){.festive-logo-topbar{display:inline-block}}
@media print{.festive-cap,.festive-banner{display:none!important}.erp-christmas .topbar{border-bottom:1px solid var(--border)}}
`;

// Deferred by main.js. No images to download, data reads, intervals or animations.
export function initFestiveTheme({doc=document,win=window,now=()=>new Date(),storage}={}) {
  if (!isChristmasSeason(now()) || doc.getElementById('festiveThemeStyle')) return () => {};
  let active=true,observer,expiry;
  const tag=doc.querySelector('.topbar-tag'),originalTag=tag?.textContent;
  const style=doc.createElement('style');style.id='festiveThemeStyle';style.textContent=CSS;doc.head.append(style);
  doc.documentElement.classList.add('erp-christmas');
  if(tag)tag.textContent="Season's greetings";
  function capLogos(root=doc) {
    for(const image of root.querySelectorAll('.brand-mark,.topbar-mark,.gate-logo')){
      if(image.parentElement?.classList.contains('festive-logo'))continue;
      const wrapper=doc.createElement('span');wrapper.className='festive-logo '+(image.classList.contains('gate-logo')?'festive-logo-gate':image.classList.contains('topbar-mark')?'festive-logo-topbar':'festive-logo-brand');
      const cap=doc.createElement('span');cap.className='festive-cap';cap.setAttribute('aria-hidden','true');cap.innerHTML=HAT;
      image.before(wrapper);wrapper.append(image,cap);
    }
  }
  capLogos();
  // Only the login/loading roots are observed, not tables or the application body.
  observer=new win.MutationObserver(()=>{if(active)for(const id of ['userGate','loadingScreen']){const root=doc.getElementById(id);if(root)capLogos(root);}});
  for(const id of ['userGate','loadingScreen']){const root=doc.getElementById(id);if(root)observer.observe(root,{childList:true,subtree:true});}
  const dismissalKey='emagrims_christmas_banner_2026_dismissed';
  let dismissed=false;try{storage??=win.localStorage;dismissed=storage.getItem(dismissalKey)==='1';}catch{/* Optional browser storage. */}
  const view=doc.getElementById('view');
  if(view&&!dismissed){
    const banner=doc.createElement('section');banner.id='festiveBanner';banner.className='festive-banner';banner.setAttribute('aria-label','Seasonal greeting');
    const text=doc.createElement('div');text.className='festive-banner-text';
    const title=doc.createElement('strong');title.textContent='Merry Christmas & Happy New Year';
    const message=doc.createElement('span');message.textContent='Thank you for your hard work and teamwork. Stay safe this festive season.';text.append(title,message);
    const dismiss=doc.createElement('button');dismiss.type='button';dismiss.className='festive-banner-dismiss';dismiss.textContent='\u00d7';dismiss.setAttribute('aria-label','Dismiss festive greeting');
    dismiss.addEventListener('click',()=>{banner.remove();try{storage.setItem(dismissalKey,'1');}catch{/* No effect on using the ERP. */}});
    banner.append(text,dismiss);view.before(banner);
  }
  function cleanup() {
    if(!active)return;active=false;observer?.disconnect();win.clearTimeout(expiry);
    doc.removeEventListener('visibilitychange',refresh);win.removeEventListener('pageshow',refresh);
    doc.getElementById('festiveBanner')?.remove();
    for(const wrapper of doc.querySelectorAll('.festive-logo')){const image=wrapper.querySelector('img');if(image)wrapper.replaceWith(image);else wrapper.remove();}
    doc.documentElement.classList.remove('erp-christmas');style.remove();if(tag&&tag.textContent==="Season's greetings")tag.textContent=originalTag;
    // Refresh an already-visible seasonal quote after the cutoff as well.
    void import('./dailyWelcome.js').then(({motivationFor})=>{
      const message=motivationFor(now());
      for(const node of doc.querySelectorAll('.daily-welcome-message,#loadingQuoteText,.loading-quote'))if(!node.querySelector('#loadingQuoteText'))node.textContent=message;
    }).catch(()=>{});
  }
  function refresh(){if(!isChristmasSeason(now()))cleanup();}
  doc.addEventListener('visibilitychange',refresh);win.addEventListener('pageshow',refresh);
  expiry=win.setTimeout(refresh,Math.min(CHRISTMAS_END-now().getTime()+20,2147483647));
  return cleanup;
}
