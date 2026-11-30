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
  const component=select('Transport component',[['','— Select component —'],...LOGISTICS_COMPONENTS.map(c=>[c,c])],b.component||inferLogisticsComponent(initial.description));
  const date=el('input',{type:'date','aria-label':'Date cost incurred'});date.value=b.incurredDate||config.date();
  const treatment=select('Cost treatment',[
    ['Incurred','Actual cost incurred'],['Additional','Additional trip / separate cost'],
    ['Linked','Pay an existing recorded cost'],['Settlement','Previous balance / settlement only'],
    ['Estimate','Planned / estimate'],
  ],b.treatment||(initial.description?'':'Incurred'));
  // Existing legacy rows stay unclassified until the reviewer explicitly chooses.
  if(initial.description&&!b.treatment) {
    treatment.prepend(el('option',{value:''},'— Classify this existing line —'));treatment.value='';
  }
  const service=el('input',{type:'text','aria-label':'Trip or receipt reference',placeholder:'Provider, trip or receipt reference'});
  service.value=b.serviceRef||'';
  const source=select('Existing incurred cost',[['','— Select existing cost —']],b.sourceRef);
  const note=el('input',{type:'text','aria-label':'Reconciliation reason',placeholder:'Reason for an additional trip or balance'});
  note.value=b.note||'';
  const message=el('small',{'aria-live':'polite'});
  const serviceField=label('Trip / receipt reference',service),sourceField=label('Existing cost',source),noteField=label('Reason / notes',note);
  const box=el('fieldset',{class:'request-item-name'},[
    el('legend',{},'Logistics: date and cost basis'),
    el('p',{},'Actual costs count immediately. Linking or paying a recorded cost does not add it again. Enter one dated line per transport component.'),
    el('div',{class:'form-grid-2'},[label('Component',component),label('Date incurred',date),label('Cost treatment',treatment),
      serviceField,sourceField,noteField]),message,
  ]);
  row.append(box);
  function read() {
    if(!treatment.value) return null;
    return {component:component.value,incurredDate:date.value,treatment:treatment.value,eventRef,
      sourceRef:source.value,serviceRef:service.value.trim(),note:note.value.trim()};
  }
  function refresh() {
    box.hidden=!config.enabled(); if(box.hidden)return;
    const selected=source.value||b.sourceRef||'';
    const ctx=config.context();
    ctx.fundRequests=(ctx.fundRequests||[]).filter(r=>r.id!==config.requestId);
    const register=buildLogisticsRegister(ctx,config.project(),date.value,date.value);
    const actual=register.rows.filter(r=>r.counted&&r.status==='Actual'&&r.component===component.value);
    source.replaceChildren(el('option',{value:''},'— Select existing cost —'),
      ...actual.map(r=>el('option',{value:r.ref},r.date+' · '+r.source+' · '+formatCurrency(r.amount))));
    source.value=selected;
    source.disabled=!['Linked','Settlement'].includes(treatment.value);
    sourceField.hidden=!['Linked','Settlement'].includes(treatment.value);
    serviceField.hidden=treatment.value!=='Additional';
    noteField.hidden=!['Additional','Settlement'].includes(treatment.value);
    message.textContent=!config.project()?'You may submit without a project. This cost enters project profitability only after a project is assigned.':actual.length
      ? 'Already recorded: '+actual.map(r=>r.source+' '+formatCurrency(r.amount)).join('; ')+'. Link this line, or identify a genuine additional trip.'
      : treatment.value==='Estimate'?'Planned costs remain estimates; actual costs replace them.':'Approval and payment do not delay this cost being included.';
  }
  for(const control of [component,date,treatment,service,source,note]) control.addEventListener('change',refresh);
  row.readLogisticsBasis=read;
  row.refreshLogistics=refresh;
  row.validateLogistics=()=>{
    if(!config.enabled())return '';
    const basis=read();
    if(!basis)return 'Classify each logistics line before saving.';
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
