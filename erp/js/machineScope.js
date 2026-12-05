// Mirrors the explicit operational assignment in roleAccess. Never use names
// or free-text job titles to grant permissions, and never scope finance here.
export function canManageMachineCases(user){return !!user&&user.status==='Active'&&(['Admin','Supervisor'].includes(user.accessTier)||user.id==='EMP-8');}
export function machineProjectRows(rows,user,key='name'){
  if(!user||user.status!=='Active')return [];
  if(['Admin','Accounts'].includes(user.accessTier)||user.id==='EMP-8'||(user.accessTier==='Supervisor'&&user.canManageAllProjects))return rows;
  return user.assignedProject?rows.filter(row=>row[key]===user.assignedProject):[];
}
