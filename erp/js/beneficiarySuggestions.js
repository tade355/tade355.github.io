import { el } from './utils.js';
import { beneficiaryHistory, suggestBeneficiaries } from './beneficiaryHistory.js';

// No persistence or writes. An optional history loader is called on first use.
export function attachBeneficiarySuggestions({name,number,bank,history}) {
  let accounts = beneficiaryHistory(Array.isArray(history) ? history : []);
  let loaded = typeof history !== 'function', loading = false;
  const id = 'beneficiary-' + crypto.randomUUID();
  const hint = el('small',{id:id+'-hint',class:'beneficiary-hint'},'Type an account name to find previously used accounts. Check all details before submitting.');
  const list = el('div',{id,class:'beneficiary-suggestions','aria-label':'Previously used beneficiary accounts'});
  list.hidden = true;
  name.setAttribute('aria-controls',id);
  name.setAttribute('aria-expanded','false');
  name.setAttribute('aria-describedby',id+'-hint');
  name.autocomplete = 'off';
  let applied = null, filling = false, dismissed = false;
  async function ensureHistory() {
    if(loaded || loading)return;
    loading=true;hint.textContent='Loading previously used accounts…';
    try {
      const rows=await history();
      accounts=beneficiaryHistory(rows);loaded=true;
      hint.textContent=accounts.length ? 'Choose a previous account and check all details before submitting.' : 'No complete previous accounts found. Enter and check the payment details.';
      if(host.isConnected && !dismissed)refresh();
    } catch {
      hint.textContent='Previous accounts could not be loaded. You can still enter the payment details manually.';
    } finally {loading=false;}
  }
  function hide() { list.hidden=true;name.setAttribute('aria-expanded','false'); }
  function refresh() {
    const matches = suggestBeneficiaries(accounts,name.value);
    list.replaceChildren();
    if (dismissed || !matches.length) {hide();return;}
    list.append(el('small',{class:'beneficiary-hint'},'Choose an account to fill its details'));
    matches.forEach(account => list.append(el('button',{type:'button',class:'beneficiary-option',onClick:()=>{
      filling=true;
      name.value=account.accountName;number.value=account.accountNumber;bank.value=account.bankName;
      for (const input of [name,number,bank]) {
        input.dispatchEvent(new Event('input',{bubbles:true}));
        input.dispatchEvent(new Event('change',{bubbles:true}));
      }
      filling=false;applied=account;dismissed=true;hide();
      hint.textContent='Previous account selected. Check the name, number and bank before submitting.';
      number.focus();
    }},[el('strong',{},account.accountName),el('span',{},account.bankName+' · '+account.accountNumber)])));
    list.hidden=false;name.setAttribute('aria-expanded','true');
  }
  name.addEventListener('input',()=>{
    if(filling)return;
    if(applied && name.value!==applied.accountName) {
      if(number.value===applied.accountNumber)number.value='';
      if(bank.value===applied.bankName)bank.value='';
      applied=null;
      hint.textContent='Account name changed. Choose an account or enter and check its details.';
    }
    dismissed=false;ensureHistory();refresh();
  });
  name.addEventListener('focus',()=>{ensureHistory();if(!dismissed)refresh();});
  name.addEventListener('keydown',event=>{
    if(event.key==='Escape'){dismissed=true;hide();}
    if(event.key==='ArrowDown'&&!list.hidden){event.preventDefault();list.querySelector('button')?.focus();}
    if(event.key==='Enter'&&!list.hidden){event.preventDefault();list.querySelector('button')?.focus();}
  });
  const host=el('div',{class:'beneficiary-lookup'},[hint,list]);
  host.addEventListener('keydown',event=>{if(event.key==='Escape'){dismissed=true;hide();name.focus();}});
  return host;
}
