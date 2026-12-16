import { store } from './store.js';
import { filterFundRequests, getCurrentUserId } from './session.js';

export async function loadBeneficiaryAccountHistory() {
  const actor = getCurrentUserId();
  if (!actor) throw new Error('Sign in to view previously used accounts.');
  await store.ensureCollections(['fundRequests','recordSupersessions']);
  if (getCurrentUserId() !== actor) throw new Error('Your session changed. Reopen the form.');
  return filterFundRequests(store.get('fundRequests'));
}
