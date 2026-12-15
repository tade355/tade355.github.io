import {dataForModule} from '../dataRequirements.js';
import {renderOsaroFinancialUpdate} from './osaroFinancialUpdate.js';
import {store} from '../store.js';
import {getCurrentUser} from '../session.js';
import {hasFinanceAccess} from '../roleAccess.js';
import {el} from '../utils.js';
import {todayISOString} from '../dateUtils.js';
import {rentalStatementAssets} from '../rentalStatement.js';
import {buildRentalOwnerMessage} from '../rentalOwnerMessage.js';
export function renderRentalOwnerMessages(container,{unallocatedPayments=0}={}){
 if(!hasFinanceAccess(getCurrentUser()))return;
 const vendors=[...new Map(rentalStatementAssets(store.get('inventory'),store.get('dozerRentalCredits')).map(a=>[a.vendorKey,a.vendor]))];
 const vendor=el('select',{'aria-label':'Owner message vendor'},[el('option',{value:''},'Select vendor'),...vendors.map(([value,label])=>el('option',{value},label))]);
 const date=el('input',{type:'date',value:todayISOString(),'aria-label':'Owner message date'}),note=el('input',{type:'text',maxLength:500,placeholder:'Optional: no work due to rain','aria-label':'Owner message note'});
 const chineseNote=el('input',{type:'text',maxLength:500,placeholder:'可选：因下雨未工作','aria-label':'Chinese owner note'});
 const chineseField=el('label',{class:'filter-field',style:'display:none'},[el('span',{},'Chinese note (optional)'),chineseNote]);
 const previews=el('div',{class:'rental-owner-previews'}),status=el('p',{role:'status',class:'section-subtitle'});
 const field=(label,input)=>el('label',{class:'filter-field'},[el('span',{},label),input]);
 const panel=el('details',{class:'rental-statements-panel rental-owner-messages'},[el('summary',{},'WhatsApp daily owner update'),el('p',{class:'section-subtitle'},'Choose a vendor and date. Preview and copy the daily hours and rental balance. WeeWood has separate English and Chinese messages.'),el('div',{class:'filter-bar'},[field('Vendor',vendor),field('Report date',date),field('English note (optional)',note),chineseField]),status,previews]);
 function refresh(){chineseField.style.display=vendor.value.includes('weewood')?'':'none';previews.replaceChildren();status.textContent='';if(!vendor.value)return;
  try{store.assertComplete(dataForModule('views/rentalOwnerMessages.js'));if(unallocatedPayments>0)status.textContent='Some recorded rental payments remain unallocated. Review their allocations before sharing day balances.';const ctx={inventory:store.get('inventory'),operations:store.get('operations'),credits:store.get('dozerRentalCredits'),transfers:store.get('dozerRentalTransfers')};
   for(const language of vendor.value.includes('weewood')?['en','zh']:['en']){
    const message=buildRentalOwnerMessage(ctx,{vendor:vendor.value,date:date.value,language,note:language==='zh'?chineseNote.value:note.value}),label=language==='en'?'English':'Chinese';
    const preview=el('textarea',{rows:16,readOnly:true,'aria-label':label+' owner message'});preview.value=message;
    const copy=el('button',{type:'button',class:'btn btn-primary'},'Copy '+label);
    copy.addEventListener('click',async()=>{try{if(!hasFinanceAccess(getCurrentUser()))throw new Error('Finance access required.');store.assertComplete(dataForModule('views/rentalOwnerMessages.js'));await navigator.clipboard.writeText(message);status.textContent=label+' message copied. Paste it into the owner’s WhatsApp chat.';}catch{preview.focus();preview.select();status.textContent='Select and copy the preview, then paste it into WhatsApp.';}});
    previews.append(el('div',{class:'rental-owner-preview'},[el('h3',{},label),preview,copy]));
   }
   renderOsaroFinancialUpdate(previews,{vendor:vendor.value,date:date.value,onChange:()=>container._refreshRentalStatements?.()});
  }catch(error){previews.replaceChildren();status.textContent=error.message;}
 }
 [vendor,date].forEach(f=>f.addEventListener('change',refresh));[note,chineseNote].forEach(f=>f.addEventListener('input',refresh));container.append(panel);
}
