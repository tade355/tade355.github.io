// Runs one decision across several fund requests. Each request is still checked
// and signed on its own through the same database function as a single decision.
import { supabase } from './supabaseClient.js';
import { store } from './store.js';
import { requestTotal } from './requestDuplicates.js';

// picks: [{ request, signature, action }]. Always the full requested amount: bulk
// never reduces an amount. Returns { done: [ids], failed: [{id, message}] }.
export async function decideBatch(picks, note) {
  const done = []; const failed = [];
  for (const { request, signature, action } of picks) {
    try {
      if (!signature || (signature.current_updated_at && new Date(signature.current_updated_at).getTime() !== new Date(request.updatedAt).getTime())) {
        throw new Error('This request changed. Review it again.');
      }
      const amount = signature.authorized_amount ?? requestTotal(request);
      const { error } = await supabase.rpc('decide_fund_request_signature', {
        p_id: request.id, p_action: action, p_amount: amount, p_note: String(note || '').trim(),
        p_hash: signature.current_hash, p_revision: signature.revision,
      });
      if (error) throw new Error(error.message);
      done.push(request.id);
    } catch (error) { failed.push({ id: request.id, message: error.message || String(error) }); }
  }
  await store.refreshCollection('fundRequests');
  return { done, failed };
}
