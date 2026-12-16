import { el } from './utils.js';
import { requestTextSuggestions, suggestRequestCategories } from './requestEntryHistory.js';

export function attachRequestTextSuggestions(input,rows,{empty=false,label='Previous entries'}={}) {
  const host=el('div',{class:'request-entry-suggestions','aria-label':label});host.hidden=true;
  const id='entry-'+crypto.randomUUID();host.id=id;input.setAttribute('aria-controls',id);input.setAttribute('aria-expanded','false');input.autocomplete='off';
  let choosing=false;
  const hide=()=>{host.hidden=true;input.setAttribute('aria-expanded','false');};
  const refresh=()=>{
    const options=requestTextSuggestions(typeof rows==='function'?rows():rows,input.value,{empty});host.replaceChildren();
    if(!options.length){hide();return;}
    for(const option of options)host.append(el('button',{type:'button',class:'request-entry-option',onClick:()=>{
      choosing=true;input.value=option.value;input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));choosing=false;hide();input.focus();hide();
    }},[el('strong',{},option.value),el('small',{},option.known===false?'Previous payee — confirm this is the supplier':option.known?'Recorded supplier':option.source)]));
    host.hidden=false;input.setAttribute('aria-expanded','true');
  };
  input.addEventListener('input',()=>{if(!choosing)refresh();});input.addEventListener('focus',()=>{if(!choosing)refresh();});
  input.addEventListener('keydown',event=>{if(event.key==='Escape')hide();if((event.key==='ArrowDown'||event.key==='Enter'&&input.tagName!=='TEXTAREA')&&!host.hidden){event.preventDefault();host.querySelector('button')?.focus();}});
  host.addEventListener('keydown',event=>{if(event.key==='Escape'){hide();choosing=true;input.focus();choosing=false;}});
  input.parentElement.append(host);
  input.parentElement.addEventListener('focusout',event=>{if(!input.parentElement.contains(event.relatedTarget))hide();});
  return host;
}

export function requestCategoryReview({history,select,itemNames}) {
  const suggestions=el('div',{class:'request-category-suggestions'});
  const checked=el('input',{type:'checkbox','aria-label':'I confirm the request category'});
  const text=el('span');
  const confirmation=el('label',{class:'request-category-confirmation'},[checked,text]);
  const update=()=>{
    checked.checked=false;
    const selected=select.selectedOptions[0]?.textContent||'';
    checked.disabled=!select.value;text.textContent=select.value?'I have checked the items and confirm the category: '+selected+'.':'Choose a category, then confirm it here before submitting.';
    const choices=suggestRequestCategories(history,itemNames()).filter(choice=>[...select.options].some(option=>option.value===choice.category));
    suggestions.replaceChildren();suggestions.hidden=!choices.length;
    if(choices.length>1)suggestions.append(el('p',{class:'section-subtitle'},'These items match more than one category. Review them before submitting.'));
    for(const choice of choices){
      const option=[...select.options].find(option=>option.value===choice.category);
      suggestions.append(el('div',{class:'request-category-choice'},[el('span',{},'Suggested: '+option.textContent+' · '+choice.sources.length+' matching '+(choice.sources.length===1?'record':'records')+(choice.reviewed?' (reviewed classification available)':' (matches category guidance)')),
        el('button',{type:'button',class:'btn btn-ghost btn-sm',onClick:()=>{select.value=choice.category;select.dispatchEvent(new Event('change',{bubbles:true}));}},'Use '+option.textContent)]));
    }
  };
  select.addEventListener('change',update);update();
  return {suggestions,confirmation,invalidate:update,confirmed:()=>checked.checked,error:()=>checked.checked?'':'Confirm the request category before submitting.'};
}
