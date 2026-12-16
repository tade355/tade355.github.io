import { supabase } from './supabaseClient.js';

export async function requestEntryStorageAvailable(requests=[]) {
  if(requests.some(row=>(row.items||[]).some(item=>Object.hasOwn(item,'supplierName')&&Object.hasOwn(item,'categoryReview'))))return true;
  try {
    const {error}=await supabase.from('fund_request_items').select('supplier_name,category_review').limit(0);
    return !error;
  } catch {return false;}
}
