export function canRequestOperatorAllowance(user) {
  return !!user && user.status==='Active' && (['EMP-26','EMP-27'].includes(user.id)||user.accessTier==='Supervisor'||(user.id==='EMP-35'&&['Admin','Accounts'].includes(user.accessTier)));
}

// Access is assigned on the employee record. Names and descriptive job titles
// must never grant privileges (for example, "CEO's Field Driver" is not CEO).
export function hasFinanceAccess(user) {
  return !!user && user.status === 'Active' && ['Admin', 'Accounts'].includes(user.accessTier);
}

export function routeAllowedFor(user, route) {
  if (!user || user.status !== 'Active' || !route) return false;
  if(route.path==='operatorAllowances')return canRequestOperatorAllowance(user);
  if (['dataImport', 'pasteEntry', 'backup', 'staffActivity'].includes(route.path)) return user.id === 'EMP-26';
  if (route.path === 'hr') return user.accessTier === 'Admin' || user.id === 'EMP-27';
  if (['dashboard', 'askErp', 'projects', 'sales', 'purchasing', 'accounting', 'fleet','operatorReview'].includes(route.path)) return hasFinanceAccess(user);
  if (user.accessTier === 'Admin' || user.accessTier === 'Accounts') return true;
  // Machine management is an operational responsibility, never finance access.
  if (user.id === 'EMP-8' && ['dailyStatus', 'dozerIssues', 'operations'].includes(route.path)) return true;
  if (route.path === 'dailyStatus' && user.accessTier === 'Staff' && (/operator/i.test(user.role || '') || user.assignedDozer)) return true;
  return !!route.tiers?.includes(user.accessTier);
}
