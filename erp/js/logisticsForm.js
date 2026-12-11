import { el, formatCurrency } from './utils.js';
import { buildLogisticsRegister, LOGISTICS_COMPONENTS, inferLogisticsComponent, validateCostBasis } from './logisticsRegister.js';

export function attachLogisticsFields(row, initial, config) {
  const b=initial.costBasis||{};
  const eventRef=b.eventRef||crypto.randomUUID();
  const label=(text,control)=>el('label',{class:'field'},[el('span',{class:'field-label'},text),control]);
  const select=(name,options,value)=>{
    const input=el('select',{'aria-label':name},options.map(([value,text])=>el('option',{value},text)));
    input.value=value||'';return input;
  };
  const component=select('Transport component',[['','— What is this for? —'],...LOGISTICS_COMPONENTS.map(c=>[c,c==='Hotel / accommodation'?'Accommodation':c])],b.component||inferLogisticsComponent(initial.description));
  const date=el('input',{type:'date','aria-label':'Date cost incurred'});date.value=b.incurredDate||config.date();
  const treatment=select('Cost treatment',[
    ['Incurred','New cost'],['Additional','Separate extra trip / cost'],
    ['Linked','Pay a cost already recorded'],['Settlement','Pay a previous balance'],
    ['Estimate','Planned / estimate'],
  ],b.treatment||(config.requestId && initial.description?'':'Incurred'));
  // Existing legacy rows stay unclassified until the reviewer explicitly chooses.
  if(config.requestId&&initial.description&&!b.treatment) {
    treatment.prepend(el('option',{value:''},'— Classify this existing line —'));treatment.value='';
  }
  const service=el('input',{type:'text','aria-label':'Trip or receipt reference',placeholder:'Provider, trip or receipt reference'});
  service.value=b.serviceRef||'';
  const source=select('Existing incurred cost',[['','— Select existing cost —']],b.sourceRef);
  const note=el('input',{type:'text','aria-label':'Reconciliation reason',placeholder:'Reason for an additional trip or balance'});
  note.value=b.note||'';
  const message=el('small',{'aria-live':'polite'});
  const serviceField=label('Trip / receipt reference',service),sourceField=label('Existing cost',source),noteField=label('Reason / notes',note);
  const options=el('details',{class:'request-item-name'},[
    el('summary',{},'Date and payment options'),
    el('div',{class:'form-grid-2'},[label('Cost incurred on',date),label('Is this a new cost?',treatment),serviceField,sourceField,noteField]),
  ]);
  const box=el('fieldset',{class:'request-item-name'},[
    el('legend',{},'Logistics'),label('What is this for?',component),
    el('small',{},'Check the suggested choice before sending. The cost date defaults to the request date.'),
    options,message,
  ]);
  let componentChosen=!!b.component, dateChosen=!!b.incurredDate, treatmentChosen=!!b.treatment;
  const description=row.querySelector?.('.li-description');
  description?.addEventListener('input',()=>{
    if(!componentChosen)component.value=inferLogisticsComponent(description.value);
    refresh();
  });
  component.addEventListener('change',()=>{componentChosen=true;});
  date.addEventListener('change',()=>{dateChosen=true;});
  treatment.addEventListener('change',()=>{treatmentChosen=true;});
  if(description)row.insertBefore(box,description.parentElement.nextSibling);else row.append(box);
  function read() {
    if(!treatment.value) return null;
    return {component:component.value,incurredDate:date.value,treatment:treatment.value,eventRef,
      sourceRef:source.value,serviceRef:service.value.trim(),note:note.value.trim()||(component.value==='Other logistics'?(description?.value||initial.description||'').trim():'')};
  }
  function refresh() {
    box.hidden=!config.enabled(); if(box.hidden)return;
    if(!dateChosen)date.value=config.date();
    if(!treatmentChosen&&!(config.requestId&&initial.description))treatment.value=date.value>config.today()?'Estimate':'Incurred';
    const selected=source.value||b.sourceRef||'';
    const ctx=config.context();
    ctx.fundRequests=(ctx.fundRequests||[]).filter(r=>r.id!==config.requestId);
    const register=buildLogisticsRegister(ctx,config.project(),date.value,date.value);
    const actual=register.rows.filter(r=>r.counted&&r.status==='Actual'&&r.component===component.value);
    source.replaceChildren(el('option',{value:''},'— Select existing cost —'),
      ...actual.map(r=>el('option',{value:r.ref},r.date+' · '+r.source+' · '+formatCurrency(r.amount))));
    source.value=selected;
    source.disabled=!['Linked','Settlement'].includes(treatment.value);
    sourceField.hidden=!['Linked','Settlement'].includes(treatment.value);if(sourceField.style)sourceField.style.display=sourceField.hidden?'none':'';
    serviceField.hidden=treatment.value!=='Additional';if(serviceField.style)serviceField.style.display=serviceField.hidden?'none':'';
    noteField.hidden=!['Additional','Settlement'].includes(treatment.value);if(noteField.style)noteField.style.display=noteField.hidden?'none':'';
    if(actual.length||!treatment.value||treatment.value!=='Incurred'||dateChosen)options.open=true;
    message.textContent=!config.project()?'You may submit without a project. This cost enters project profitability only after a project is assigned.':actual.length
      ? 'Possible duplicate: '+actual.map(r=>r.source+' '+formatCurrency(r.amount)).join('; ')+'. Open Date and payment options to pay the existing cost or explain a separate cost.'
      : treatment.value==='Estimate'?'Planned costs remain estimates; actual costs replace them.':'New costs are included on the cost date. Payment will not count them twice.';
  }
  for(const control of [component,date,treatment,service,source,note]) control.addEventListener('change',refresh);
  row.readLogisticsBasis=read;
  row.refreshLogistics=refresh;
  row.validateLogistics=()=>{
    if(!config.enabled())return '';
    const basis=read();
    if(!basis)return 'Open Date and payment options and choose whether this is a new cost or a payment for an existing cost.';
    const error=validateCostBasis(basis,config.today());if(error)return error;
    if(!config.project())return ''; // Unassigned requests remain allowed.
    const ctx=config.context();ctx.fundRequests=(ctx.fundRequests||[]).filter(r=>r.id!==config.requestId);
    const register=buildLogisticsRegister(ctx,config.project(),basis.incurredDate,basis.incurredDate);
    const matches=register.rows.filter(r=>r.counted&&r.status==='Actual'&&r.component===basis.component);
    if(basis.treatment==='Incurred'&&matches.length)return 'This component is already recorded for this day. Choose Pay an existing recorded cost, or Additional trip with a reason.';
    if(basis.treatment==='Additional'&&matches.some(r=>r.serviceRef&&r.serviceRef.trim().toLowerCase()===basis.serviceRef.trim().toLowerCase()))
      return 'This trip or receipt reference is already recorded. Link its existing cost instead of adding it again.';
    if(basis.treatment==='Linked'&&!matches.some(r=>r.ref===basis.sourceRef))return 'The selected cost must match this project, date and transport component.';
    return '';
  };
  refresh();
}
