import { store } from './store.js';

// Shared inventory selection without loading the Fleet page and its reports.
export function fleetItems() {
  return store.get('inventory').filter(item => item.category === 'Heavy Equipment');
}
