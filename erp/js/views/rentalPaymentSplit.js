import {hasFinanceAccess} from '../roleAccess.js';
import {getCurrentUser} from '../session.js';
import {store} from '../store.js';
import {el,formatCurrency} from '../utils.js';
import {openCustomModal,closeModal} from '../ui.js';
import {todayISOString} from '../dateUtils.js';
import {rentalStatementAssets} from '../rentalStatement.js';
import {rentalAllocationPlan} from '../rentalAllocation.js';
import {dozerRatesAsOf} from '../rateHistory.js';
import {getCurrentUserId} from '../session.js';
export function openRentalPaymentSplit(requests,refresh){
 if(!hasFinanceAccess(getCurrentUser()))return;
 const assets=rentalStatementAssets(store.get('inventory'),store.get('dozerRentalCredits'));
 const field=(label,input)=>el('label',{class:'field'},[el('span',{class:'field-label'},label),input]);
 const option=(value,label)=>el('option',{value},label);
 openCustomModal({title:'Allocate Rental Payment',wide:true,build:container=>{
  const request=el('select',{'aria-label':'Recorded rental payment'},[option('','Select payment'),...requests.map(r=>option(r.id,r.id+' · '+formatCurrency(r.availableToAllocate)+' · '+r.description))]);
  const vendor=el('select',{'aria-label':'Rental vendor'},[option('','Select vendor'),...[...new Map(assets.map(d=>[d.vendorKey,d.vendor]))].map(([k,n])=>option(k,n))]);
  const date=el('input',{type:'date',value:todayISOString(),'aria-label':'Rental payment date'}),ref=el('input',{type:'text','aria-label':'Rental payment reference'});
  const list=el('div',{class:'rental-allocation-lines'}),total=el('p',{class:'notice notice-info',role:'status'}),lines=[];
  const add=el('button',{type:'button',class:'btn btn-ghost'},'+ Add dozer'),save=el('button',{type:'button',class:'btn btn-primary'},'Save Payment Breakdown');let saving=false;
  const selected=()=>requests.find(r=>r.id===request.value);
  const values=()=>lines.map(l=>({equipment:l.dozer.value,daysPaid:l.days.value,dailyRate:l.rate.value}));
  function recalc(){let sum=0;lines.forEach(l=>{const n=Math.round(Number(l.days.value||0)*Number(l.rate.value||0)*100)/100;sum+=n;l.amount.textContent=formatCurrency(n);});const available=selected()?.availableToAllocate||0;
   total.textContent='Available: '+formatCurrency(available)+' · Allocated: '+formatCurrency(sum)+' · '+(sum>available?'Over by: ':'Unallocated: ')+formatCurrency(Math.abs(available-sum));
   save.disabled=saving||!selected()||!lines.length||sum<=0||sum>available+0.005;
  }
  function addLine(){const choices=assets.filter(d=>d.vendorKey===vendor.value);if(!choices.length)return;
   const dozer=el('select',{'aria-label':'Allocated dozer'},[option('','Select dozer'),...choices.map(d=>option(d.name,d.name))]);
   const days=el('input',{type:'number',min:'0.01',step:'0.01','aria-label':'Days allocated'}),rate=el('input',{type:'number',min:'0.01',step:'0.01','aria-label':'Daily rental rate'}),amount=el('strong');
   const remove=el('button',{type:'button',class:'btn btn-ghost'},'Remove'),line={dozer,days,rate,amount};
   const card=el('div',{class:'rental-allocation-line'},[el('div',{class:'form-grid-2'},[field('Dozer',dozer),field('Days allocated',days),field('Rate per day (₦)',rate),field('Allocated amount',amount)]),remove]);
   remove.addEventListener('click',()=>{lines.splice(lines.indexOf(line),1);card.remove();recalc();});
   dozer.addEventListener('change',()=>{const d=choices.find(d=>d.name===dozer.value);rate.value=d?dozerRatesAsOf(d.name,date.value).rentalRatePerDay||d.rentalRatePerDay||'':'';recalc();});
   [days,rate].forEach(f=>f.addEventListener('input',recalc));lines.push(line);list.append(card);recalc();
  }
  vendor.addEventListener('change',()=>{lines.length=0;list.replaceChildren();addLine();});add.addEventListener('click',addLine);
  request.addEventListener('change',()=>{const r=selected();if(r){date.value=(r.paidAt||r.date||todayISOString()).slice(0,10);ref.value=r.paymentReference||'';}recalc();});
  save.addEventListener('click',async()=>{if(saving)return;try{
   const records=rentalAllocationPlan({request:selected(),credits:store.get('dozerRentalCredits'),vendorCredits:store.get('dozerVendorCredits'),inventory:assets,lines:values(),vendor:vendor.value,paymentDate:date.value,paymentReference:ref.value,createdBy:getCurrentUserId()});
   saving=true;save.disabled=true;add.disabled=true;await store.addRentalCreditBatch(records);closeModal();refresh();
  }catch(error){window.alert(error.message);if(saving){save.textContent='Refresh and review allocations';save.disabled=true;}else recalc();}});
  container.append(el('p',{class:'section-subtitle'},'Record payment once in Accounts, then allocate different days to each dozer here. This allocation does not create another payment or expense.'),el('a',{class:'btn btn-ghost',href:'#/accounting?tab=Request+Payments',onClick:closeModal},'Record / view payment in Accounts'),el('div',{class:'form-grid-2'},[field('Recorded rental payment',request),field('Vendor',vendor),field('Payment date',date),field('Payment reference',ref)]),list,add,total,el('div',{class:'modal-actions'},[el('button',{type:'button',class:'btn btn-ghost',onClick:closeModal},'Cancel'),save]));recalc();
 }});
}
