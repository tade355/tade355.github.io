import { isOperatorAccount } from './operatorPortalData.js';
import { awaitingSignature, paymentAuthorization, remainingAuthorizedPayment } from './fundSignatureRules.js';
import { machineProjectRows, canManageMachineCases } from './machineScope.js';
import { buildFuelingRoster } from './fuelingRoster.js';
import { KNOWN_PROJECT_REDEPLOYMENTS } from './dailyDashboardData.js';
import { siteFuelComparisons } from './fuelLedger.js';
import { dieselEquipmentName } from './dieselReportChain.js';
import { isClosingDieselStockCount } from './dieselReconciliation.js';

export function homeRole(user) {
  if(user?.id==='EMP-28'&&user.accessTier==='Admin')return {key:'ceo',label:'CEO'};
  if(user?.id==='EMP-26'&&user.accessTier==='Admin')return {key:'coo',label:'COO'};
  if(user?.id==='EMP-27')return {key:'hr',label:'HR'};
  if(user?.id==='EMP-8'||(canManageMachineCases(user)&&/maintenance|mechanical|fleet manager/i.test(user.role||'')))return {key:'maintenance',label:'Maintenance'};
  if(user?.accessTier==='Admin')return {key:'management',label:'Management'};
  if(user?.accessTier==='Accounts')return {key:'accounts',label:'Accounts'};
  if(user?.accessTier==='Supervisor')return {key:'supervisor',label:'Site supervision'};
  if(isOperatorAccount(user))return {key:'operator',label:'Operator'};
  return {key:'staff',label:'Staff'};
}
const short = value => String(value||'').slice(0,130);
const queueLink=queue=>'#/fundRequests?tab=Approvals&queue='+queue;
const activeTask=row=>['Open','In Progress'].includes(row.status||'Open');

export function buildRoleHome(ctx) {
  const {user,today}=ctx,role=homeRole(user),queues=[];
  if(!user||user.status!=='Active')return {role,today,tasks:[],tasksAvailable:false,queues:[],waiting:[],waitingAvailable:false,shortcuts:[],unavailable:true};
  const healthy=key=>ctx.health?.[key]?.ok!==false&&!ctx.health?.[key]?.optionalUnavailable;
  const add=(key,title,rows,href,action,description,available=true)=>queues.push({key,title,count:available?rows.length:null,rows:available?rows:[],href,action,description,available});
  const ownTasks=(ctx.tasks||[]).filter(row=>row.assigneeId===user.id&&activeTask(row))
    .slice().sort((a,b)=>Number(!!b.dueDate&&b.dueDate<today)-Number(!!a.dueDate&&a.dueDate<today)||Number(b.priority==='High')-Number(a.priority==='High')||String(a.dueDate||'9999').localeCompare(String(b.dueDate||'9999')));
  const taskRows=ownTasks.map(row=>({id:row.id,label:row.title||'Assigned action',detail:row.dueDate?(row.dueDate<today?'Overdue · ':'Due ')+row.dueDate:'No due date',href:'#/actionCenter'}));
  const requests=ctx.requests||[],ownRequests=requests.filter(row=>row.submittedBy===user.id);
  const feedback=ownRequests.filter(row=>row.status==='Pending'&&/clarification requested/i.test(row.approvalNote||''));
  add('feedback','My requests with feedback',feedback.map(row=>({id:row.id,label:short(row.description),detail:short(row.approvalNote),href:'#/fundRequests?tab=Requests'})),
    '#/fundRequests?tab=Requests','Review feedback','Review the approver’s clarification before resubmitting.',healthy('fundRequests'));
  if(['coo','ceo','accounts'].includes(role.key)) {
    const states=ctx.signatures instanceof Map?ctx.signatures:undefined;
    const complete=ctx.signatureState==='ready'&&states instanceof Map&&healthy('fundRequests')&&requests.filter(row=>['Pending','Approved','Partially Approved',...(role.key==='ceo'?['Paid','Rejected']:[])].includes(row.status)).every(row=>states.has(row.id));
    if(role.key!=='accounts') {
      const pending=requests.filter(row=>awaitingSignature(row,states?.get(row.id),user.id));
      add('approval',role.key==='coo'?'B · Requests to recommend':'A · Requests to approve / validate',pending.map(row=>({id:row.id,label:short(row.description),detail:row.status==='Paid'?'Already paid · A validation pending':row.status,href:queueLink('mine')})),
        queueLink('mine'),'Open my decisions',role.key==='coo'?'Your COO recommendation is needed.':'Includes transactions paid after B recommendation that still need CEO validation.',complete);
      const changed=requests.filter(row=>['Approved','Partially Approved'].includes(row.status)&&states?.get(row.id)?.signed_hash&&states.get(row.id).signed_hash!==states.get(row.id).current_hash);
      if(changed.length)add('changed','Changed requests needing review',changed.map(row=>({id:row.id,label:short(row.description),detail:'Request changed after signing',href:queueLink('all')})),queueLink('all'),'Review changed requests','Review changes before signing or recording payment.',complete);
    }
    const payable=requests.filter(row=>paymentAuthorization(row,states?.get(row.id)).allowed&&remainingAuthorizedPayment(row,states?.get(row.id))>0);
    const href=role.key==='accounts'?'#/accounting?tab=Request+Payments':queueLink('payments');
    add('payments','Authorized requests awaiting payment records',payable.map(row=>({id:row.id,label:short(row.description),detail:Number(row.paidAmount||0)>0?'Part-paid · balance remains':'Authorized · payment not recorded',href})),href,'Open payment queue','Held, rejected, stale and fully paid requests are excluded. Record a payment only after it has actually been made.',complete);
  }
  if(['coo','ceo','supervisor','management'].includes(role.key)) {
    const projects=machineProjectRows((ctx.projects||[]).filter(row=>row.status==='Active'),user);
    for(const project of projects){
      const roster=buildFuelingRoster(ctx,{project:project.name,planDate:today,includeInactive:true,knownRedeployments:KNOWN_PROJECT_REDEPLOYMENTS}).rows;
      const reports=(ctx.operations||[]).filter(row=>row.siteName===project.name&&row.date===today);
      const statuses=(ctx.machineStatusReports||[]).filter(row=>row.project===project.name&&row.date===today).flatMap(row=>row.lines||[]);
      const missingStatus=roster.filter(row=>!statuses.some(s=>dieselEquipmentName(s.equipment)===dieselEquipmentName(row.equipment)));
      const missingWork=roster.filter(row=>(row.status==='Active'||row.selectedByPlan===true)&&!reports.some(r=>dieselEquipmentName(r.equipment)===dieselEquipmentName(row.equipment)));
      const supply=siteFuelComparisons(ctx.distributions||[],ctx.operations||[]).filter(row=>row.project===project.name&&row.date===today&&!row.hasConfirmation&&row.reported>0);
      const pendingFuel=new Set([...supply.map(row=>row.equipment),...reports.filter(row=>row.dieselSafeguardVersion===1&&!row.dieselFinalized).map(row=>row.equipment)]);
      const count=(ctx.counts||[]).some(row=>row.project===project.name&&row.date===today&&isClosingDieselStockCount(row));
      const href='#/projectWorkspace?'+new URLSearchParams({project:project.name,date:today});
      const rows=[...missingStatus.map(row=>({id:row.equipment,label:'Record today’s machine status',detail:row.equipment,href})),
        ...missingWork.map(row=>({id:row.equipment,label:'Complete today’s work report',detail:row.equipment,href})),
        ...[...pendingFuel].map(name=>({id:name,label:'Review diesel confirmation',detail:name,href})),
        ...(!count?[{id:'site-count',label:'Record today’s physical site count',detail:'A saved count of zero is valid; a missing count is not zero.',href}]:[])];
      add('project:'+project.name,project.name,rows,href,'Open project workspace','Today’s reporting checklist. These are pending entries, not automatically overdue tasks.',
        ['projects','inventory','operations','machineStatusReports','dieselSiteDistributions','dieselStockCounts','fuelWorkflows'].every(healthy));
    }
  }
  if(role.key==='hr') {
    const leaves=(ctx.leaveRequests||[]).filter(row=>row.status==='Pending');
    add('leave','Leave requests awaiting HR',leaves.map(row=>({id:row.id,label:row.leaveType||'Leave request',detail:row.startDate+' to '+row.endDate,href:'#/fundRequests?tab=Approvals'})),
      '#/fundRequests?tab=Approvals','Review leave requests','HR approval is required for these requests.',healthy('leaveRequests'));
    const applicants=(ctx.applications||[]).filter(row=>['Received','Under review'].includes(row.status));
    add('applications','Applications awaiting review',applicants.map(row=>({id:row.reference||row.id,label:'Application '+(row.reference||row.id),detail:row.status,href:'#/hr?tab=Recruitment'})),
      '#/hr?tab=Recruitment','Open recruitment','Received applications and reviews still in progress.',ctx.applicationState==='ready');
  }
  if(['maintenance','operator'].includes(role.key)) {
    const allowedProjects=new Set(machineProjectRows(ctx.projects||[],user).map(row=>row.name));
    const issues=(ctx.issues||[]).filter(row=>row.status!=='Resolved'&&(role.key==='operator'?(ctx.operatorProjection===true||(row.reported_by??row.reportedBy)===user.id):allowedProjects.has(row.project)))
      .slice().sort((a,b)=>Number(!!b.safety_risk)-Number(!!a.safety_risk)||String(a.created_at||'').localeCompare(String(b.created_at||'')));
    const href=role.key==='operator'?'#/dailyStatus':'#/dailyStatus?tab=Faults+%26+repairs';
    add('repairs',role.key==='operator'?'My open dozer concerns':'Open repair cases',issues.map(row=>({id:row.id,label:row.equipment,detail:(row.safety_risk?'Safety concern · ':'')+short(row.description)+' · '+row.status,href})),href,
      role.key==='operator'?'View concerns / report a fault':'Update repair cases',role.key==='operator'?'Concerns visible for your assigned dozer and maintenance responses.':'Update progress, blockers, responsible people and the next action.',ctx.issueState==='ready'&&(role.key==='operator'||healthy('projects')));
  }
  const links={
    coo:[['Project workspace','#/projectWorkspace'],['My approval queue',queueLink('mine')],['Management dashboard','#/dashboard']],
    ceo:[['My approval queue',queueLink('mine')],['Project workspace','#/projectWorkspace'],['Management dashboard','#/dashboard']],
    management:[['Project workspace','#/projectWorkspace'],['Management dashboard','#/dashboard']],
    accounts:[['Request payments','#/accounting?tab=Request+Payments'],['Finance overview','#/accounting'],['My requests','#/fundRequests?tab=Requests']],
    supervisor:[['Project workspace','#/projectWorkspace'],['Operator allowance requests','#/operatorAllowances'],['My requests','#/fundRequests?tab=Requests']],
    hr:[['HR & employees','#/hr'],['Recruitment','#/hr?tab=Recruitment'],['Operator allowance requests','#/operatorAllowances']],
    maintenance:[['Machine status & handover','#/dailyStatus'],['Faults & repairs','#/dailyStatus?tab=Faults+%26+repairs']],
    operator:[['My pay & allowances','#/mySalary'],['My work and dozer','#/dailyDashboard'],['Report a dozer concern','#/dailyStatus']],
    staff:[['My requests','#/fundRequests?tab=Requests'],['My pay & allowances','#/mySalary'],['Leave & attendance','#/leave'],['Training','#/training']],
  };
  return {role,today,tasks:healthy('staffActionItems')?taskRows:[],tasksAvailable:healthy('staffActionItems'),queues,
    waiting:healthy('fundRequests')?ownRequests.filter(row=>['Pending','Approved','Partially Approved'].includes(row.status)).map(row=>({id:row.id,label:short(row.description),detail:row.status,href:'#/fundRequests?tab=Requests'})):[],waitingAvailable:healthy('fundRequests'),
    shortcuts:links[role.key]||links.staff,allowanceReview:user.id==='EMP-35'&&['Admin','Accounts'].includes(user.accessTier),unavailable:queues.some(row=>!row.available)||!healthy('staffActionItems')};
}
