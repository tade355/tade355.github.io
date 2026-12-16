import { el } from './utils.js';
import { attachBeneficiarySuggestions } from './beneficiarySuggestions.js';
import { permittedBeneficiaryHistory } from './beneficiaryAccountAccess.js';

// Reference-only account lookup. Its unnamed fields never enter ledger payloads.
export function paymentAccountLookup({history=permittedBeneficiaryHistory,initialName='',approved=false}={}) {
  const name=el('input',{'aria-label':'Find payment account',type:'text'});
  const number=el('input',{'aria-label':'Selected account number',readonly:true});
  const bank=el('input',{'aria-label':'Selected account bank',readonly:true});
  const field=(label,input)=>el('label',{class:'field'},[el('span',{class:'field-label'},label),input]);
  const status=el('small',{class:'beneficiary-hint',role:'status'});
  const body=el('div',{class:'payment-account-lookup-body'},[
    el('p',{class:'beneficiary-hint'},approved ? 'Use the account details on this approved request. Changes require the request review process.' : 'Find and copy a previously used account. Confirm it against the payment instruction. This lookup does not change the payment record.'),
    field('Find by account name',name),attachBeneficiarySuggestions({name,number,bank,history}),
    el('div',{class:'form-grid-2'},[field('Account number',number),field('Bank',bank)]),
  ]);
  const actions=el('div',{class:'payment-account-copy-actions'});
  for(const [label,input] of [['Copy account name',name],['Copy account number',number],['Copy bank',bank]]){
    const button=el('button',{type:'button',class:'btn btn-ghost btn-sm',onClick:async()=>{
      if(!/^\d{10}$/.test(number.value)||!bank.value)return;
      try{await navigator.clipboard.writeText(input.value);status.textContent=label.replace('Copy','Copied');}
      catch{input.focus();input.select();status.textContent='Select and copy the highlighted details.';}
    }},label);
    button.disabled=true;
    const enable=()=>{button.disabled=!/^\d{10}$/.test(number.value)||!bank.value;};
    for(const control of [name,number,bank])control.addEventListener('input',enable);
    actions.append(button);
  }
  body.append(actions,status);
  const panel=el('details',{class:'payment-account-lookup'},[el('summary',{},approved?'Approved payment account':'Previously used accounts'),body]);
  name.addEventListener('keydown',event=>{if(event.key==='Enter')event.preventDefault();});
  panel.setQuery=value=>{
    name.value=value||'';number.value='';bank.value='';status.textContent='';
    for(const button of actions.children)button.disabled=true;
    if(panel.open)name.dispatchEvent(new Event('input',{bubbles:true}));
  };
  panel.setQuery(initialName);
  panel.addEventListener('toggle',()=>{if(panel.open){name.focus();name.dispatchEvent(new Event('input',{bubbles:true}));}});
  return panel;
}
