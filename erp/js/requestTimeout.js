// Bound read/auth waits. Never automatically abort or retry a financial write
// whose server outcome could already be committed.
export async function requestWithTimeout(input,init={},fetcher=globalThis.fetch,timeoutMs=25000){
 const method=String(init.method||input?.method||'GET').toUpperCase(),url=String(input?.url||input);
 const readRpc=/\/rpc\/(erp_field_reference_data|erp_machine_operational_data)(?:\?|$)/.test(url);
 if(!['GET','HEAD'].includes(method)&&!readRpc&&!url.includes('/auth/v1/'))return fetcher(input,init);
 const controller=new AbortController(),parent=init.signal||input?.signal;
 const cancel=()=>controller.abort(parent.reason);
 if(parent?.aborted)cancel();else parent?.addEventListener('abort',cancel,{once:true});
 const timer=setTimeout(()=>controller.abort(new Error('Connection timed out. Retry loading; check saved records before resubmitting.')),timeoutMs);
 try{return await fetcher(input,{...init,signal:controller.signal});}
 finally{clearTimeout(timer);parent?.removeEventListener('abort',cancel);}
}
