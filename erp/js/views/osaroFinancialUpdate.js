import {dataForModule} from '../dataRequirements.js';
import {store} from '../store.js';
import {el} from '../utils.js';
import {openCustomModal,closeModal} from '../ui.js';
import {getCurrentUser,getCurrentUserId} from '../session.js';
import {hasFinanceAccess} from '../roleAccess.js';
import {buildOsaroFinancialMessage} from '../osaroFinancialMessage.js';
import {vendorChargeRecord} from '../vendorCharges.js';
import {rentalVendorKey} from '../rentalStatement.js';
export function rentalFinanceContext(){return {inventory:store.get('inventory'),operations:store.get('operations'),credits:store.get('dozerRentalCredits'),transfers:store.get('dozerRentalTransfers'),rateHistory:store.get('dozerRateHistory'),fundRequests:store.get('fundRequests'),fundRequestPayments:store.get('fundRequestPayments'),expenses:store.get('expenses'),vendorCredits:store.get('dozerVendorCredits'),vendorCheckpoints:store.get('rentalVendorCheckpoints'),checkpointPayments:store.get('rentalVendorCheckpointPayments'),vendorCharges:store.get('rentalVendorCharges'),vendorChargesUnavailable:!!store.getHealth().rentalVendorCharges?.optionalUnavailable};}
export function renderOsaroFinancialUpdate(container,{vendor,date,onChange=()=>{}}){
 if(!hasFinanceAccess(getCurrentUser())||!/(ogbomo|osaro)/i.test(vendor||''))return;
 const preview=el('textarea',{readOnly:true,rows:18,'aria-label':'Osaro financial WhatsApp message'}),status=el('p',{role:'status',class:'section-subtitle'});
 const copy=el('button',{type:'button',class:'btn btn-primary'},'Copy financial update');
 const add=el('button',{type:'button',class:'btn btn-ghost'},'+ Record other charge');
 const panel=el('details',{class:'osaro-financial-update'},[el('summary',{},'Osaro financial update (₦)'),el('p',{class:'section-subtitle'},'Separate vendor account statement. The daily work and prepaid-day message above stays unchanged.'),status,preview,el('div',{class:'toolbar-actions'},[copy,add])]);
 function refresh(){try{store.assertComplete(dataForModule('views/osaroFinancialUpdate.js'));preview.value=buildOsaroFinancialMessage(rentalFinanceContext(),{vendor,date});status.textContent='Opening, payments and charges use the vendor account. Payments and their rental allocations are counted once.';copy.disabled=false;}catch(e){preview.value='';status.textContent=e.message;copy.disabled=true;}add.disabled=!!store.getHealth().rentalVendorCharges?.optionalUnavailable;}
 copy.addEventListener('click',async()=>{try{if(!hasFinanceAccess(getCurrentUser()))throw new Error('Finance access required.');store.assertComplete(dataForModule('views/osaroFinancialUpdate.js'));const message=buildOsaroFinancialMessage(rentalFinanceContext(),{vendor,date});preview.value=message;await navigator.clipboard.writeText(message);status.textContent='Financial update copied. Paste it into the owner’s WhatsApp chat.';}catch(e){preview.focus();preview.select();status.textContent=e.message||'Select and copy the preview.';}});
 add.addEventListener('click',()=>{
  const checkpoint=rentalFinanceContext().vendorCheckpoints.filter(c=>rentalVendorKey(c.vendor)===vendor&&c.asOf<=date).sort((a,b)=>b.asOf.localeCompare(a.asOf))[0];if(!checkpoint){status.textContent='Record the accepted opening first.';return;}
  openCustomModal({title:'Record vendor other charge',wide:false,build:body=>{
   const field=(label,input)=>el('label',{class:'field'},[el('span',{class:'field-label'},label),input]);
   const day=el('input',{type:'date',value:date,'aria-label':'Other charge date'}),description=el('input',{type:'text',maxLength:300,'aria-label':'Other charge description'}),amount=el('input',{type:'number',min:'0.01',step:'0.01','aria-label':'Other charge amount'}),reference=el('input',{type:'text',maxLength:150,placeholder:'FR number, invoice or statement reference','aria-label':'Other charge reference'});
   const category=el('select',{'aria-label':'Other charge category'},['Transportation','Repairs','Other'].map(v=>el('option',{value:v},v)));
   const feedback=el('p',{role:'status'}),save=el('button',{type:'button',class:'btn btn-primary'},'Record charge');let saving=false;
   save.addEventListener('click',async()=>{if(saving)return;try{if(!hasFinanceAccess(getCurrentUser()))throw new Error('Finance access required.');saving=true;save.disabled=true;await store.refreshCollection('rentalVendorCharges');const record=vendorChargeRecord(rentalFinanceContext(),{checkpointId:checkpoint.id,date:day.value,description:description.value,category:category.value,amount:amount.value,reference:reference.value,createdBy:getCurrentUserId()});await store.add('rentalVendorCharges',record);closeModal();refresh();onChange();}catch(e){feedback.textContent=e.message;saving=false;save.disabled=false;}});
   body.append(el('p',{class:'section-subtitle'},'Record an agreed non-rental amount charged by the vendor, such as transport or repairs. This updates the vendor balance and does not record another cash payment.'),el('div',{class:'form-grid-2'},[field('Date',day),field('Category',category),field('Description',description),field('Amount (₦)',amount),field('Source reference',reference)]),feedback,el('div',{class:'modal-actions'},[el('button',{type:'button',class:'btn btn-ghost',onClick:closeModal},'Cancel'),save]));
  }});
 });
 container.append(panel);refresh();
}
