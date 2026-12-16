// Callers supply only records the current user may already view.
const text = value => String(value ?? '').trim();
const normal = value => text(value).normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();

export function beneficiaryHistory(requests = []) {
  const accounts = new Map();
  for (const request of requests) {
    if (request.status === 'Rejected') continue;
    for (const item of request.items || []) {
      const accountName = text(item.accountName), bankName = text(item.bankName);
      const accountNumber = text(item.accountNumber).replace(/[\s-]/g,'');
      if (!accountName || !bankName || !/^\d{10}$/.test(accountNumber)) continue;
      const key = normal(bankName) + ':' + accountNumber;
      const lastUsed = text(request.submittedAt || request.date);
      const existing = accounts.get(key);
      const names = new Set([...(existing?.names || []), normal(accountName)]);
      if (!existing || lastUsed > existing.lastUsed) {
        accounts.set(key, {accountName,accountNumber,bankName,lastUsed,names:[...names]});
      } else existing.names = [...names];
    }
  }
  return [...accounts.values()].sort((a,b) => b.lastUsed.localeCompare(a.lastUsed) || a.accountName.localeCompare(b.accountName));
}

export function suggestBeneficiaries(accounts, query, limit = 6) {
  const search = normal(query);
  if (search.length < 2) return [];
  const digitsOnly = /^\d+$/.test(search);
  const tokens = search.split(/\s+/);
  return accounts.filter(account => digitsOnly ? account.accountNumber.includes(search)
    : account.names.some(name => tokens.every(token => name.includes(token))))
    .sort((a,b) => {
      const rank = account => account.names.some(name => name === search) ? 0
        : account.names.some(name => name.startsWith(search)) ? 1 : 2;
      return rank(a)-rank(b) || b.lastUsed.localeCompare(a.lastUsed) || a.accountName.localeCompare(b.accountName);
    }).slice(0,limit);
}
