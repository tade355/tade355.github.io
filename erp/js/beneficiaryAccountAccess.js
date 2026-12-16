// Optional lookup boundary: fetch account history only when a form uses it.
export async function permittedBeneficiaryHistory() {
  const { loadBeneficiaryAccountHistory } = await import('./beneficiaryAccountHistory.js');
  return loadBeneficiaryAccountHistory();
}
