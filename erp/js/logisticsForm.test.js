import test from 'node:test';
import assert from 'node:assert/strict';
import { attachLogisticsFields } from './logisticsForm.js';

class Node {
  constructor(tag){this.tagName=tag;this.children=[];this.attributes={};this.events={};this.value='';this.hidden=false;}
  setAttribute(key,value){this.attributes[key]=value;if(key==='value')this.value=value;}
  appendChild(child){child.parent=this;this.children.push(child);return child;}
  append(...children){children.forEach(child=>this.appendChild(child));}
  prepend(...children){children.forEach(child=>child.parent=this);this.children.unshift(...children);}
  replaceChildren(...children){this.children=[];this.append(...children);}
  addEventListener(name,fn){(this.events[name]||=[]).push(fn);}
  change(value){this.value=value;(this.events.change||[]).forEach(fn=>fn());}
}
function controls(row){
 const all=[];const visit=node=>{all.push(node);(node.children||[]).forEach(visit);};visit(row);
 return name=>all.find(node=>node.attributes?.['aria-label']===name);
}
function fixture(fn){
 const original=globalThis.document;
 globalThis.document={createElement:tag=>new Node(tag),createTextNode:text=>({textContent:text})};
 try {fn();} finally {globalThis.document=original;}
}
const project='Site A',day='2026-11-01';
const config=()=>({enabled:()=>true,date:()=>day,today:()=> '2026-11-10',project:()=>project,
 context:()=>({expenses:[{id:'E1',date:day,project,category:'Logistics',description:'Daily logistics — Staff transport',amount:100}],fundRequests:[]})});

test('the existing request line can link a recorded cost instead of creating a duplicate',()=>fixture(()=>{
 const row=new Node('div');attachLogisticsFields(row,{},config());const get=controls(row);
 get('Transport component').change('Staff transport');
 assert.match(row.validateLogistics(),/already recorded/);
 get('Cost treatment').change('Linked');
 assert.equal(get('Existing incurred cost').parent.hidden,false);
 get('Existing incurred cost').change('expense:E1');
 assert.equal(row.validateLogistics(),'');
 assert.equal(row.readLogisticsBasis().sourceRef,'expense:E1');
 assert.equal(row.readLogisticsBasis().eventRef,row.readLogisticsBasis().eventRef);
}));
test('additional-trip fields appear only when needed and require evidence',()=>fixture(()=>{
 const row=new Node('div');attachLogisticsFields(row,{},config());const get=controls(row);
 assert.equal(get('Trip or receipt reference').parent.hidden,true);
 get('Transport component').change('Staff transport');
 get('Cost treatment').change('Additional');
 assert.equal(get('Trip or receipt reference').parent.hidden,false);
 assert.match(row.validateLogistics(),/reference/);
 get('Trip or receipt reference').change('Trip B');
 get('Reconciliation reason').change('Second journey after the first delivery');
 assert.equal(row.validateLogistics(),'');
}));
test('non-logistics requests keep their normal form and incur no additional validation',()=>fixture(()=>{
 const row=new Node('div');const c=config();c.enabled=()=>false;
 attachLogisticsFields(row,{},c);
 assert.equal(row.children[0].hidden,true);assert.equal(row.validateLogistics(),'');
}));
test('future requests must remain estimates and actual dates stay explicit',()=>fixture(()=>{
 const row=new Node('div');attachLogisticsFields(row,{},config());const get=controls(row);
 get('Transport component').change('Diesel transport');get('Date cost incurred').change('2026-11-11');
 assert.equal(get('Cost treatment').value,'Estimate');assert.equal(row.validateLogistics(),'');
 get('Cost treatment').change('Incurred');assert.match(row.validateLogistics(),/Future/);
 get('Cost treatment').change('Estimate');assert.equal(row.validateLogistics(),'');
}));

test('simple new lines default to new cost and keep advanced options folded',()=>fixture(()=>{
 const row=new Node('div');const c=config();c.context=()=>({fundRequests:[],expenses:[]});
 attachLogisticsFields(row,{},c);const get=controls(row);
 get('Transport component').change('Diesel transport');
 assert.equal(row.readLogisticsBasis().treatment,'Incurred');
 assert.equal(row.readLogisticsBasis().incurredDate,day);
 const details=row.children[0].children.find(n=>n.tagName==='details');
 assert.ok(!details.open);assert.equal(row.validateLogistics(),'');
}));
test('legacy logistics lines still require review and never silently become new costs',()=>fixture(()=>{
 const row=new Node('div');const c=config();c.requestId='FR-old';
 attachLogisticsFields(row,{description:'Staff transport'},c);
 assert.equal(row.readLogisticsBasis(),null);
 assert.match(row.validateLogistics(),/choose whether/);
}));
