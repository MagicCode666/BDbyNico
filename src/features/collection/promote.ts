import { supabase } from '../../lib/supabase'

/**
 * Fait passer une envie en possédé et la date de maintenant, pour qu'elle figure dans les derniers
 * ajouts. Sans effet (false) sur un album déjà possédé : sa date d'ajout ne bouge pas.
 */
export async function promoteWish(match: { id: string } | { user_id: string; isbn: string }) {
  const { data, error } = await supabase
    .from('collection_items')
    .update({ status: 'owned', created_at: new Date().toISOString() })
    .match(match)
    .eq('status', 'wanted')
    .select('id')
  if (error) throw error
  return data.length > 0
}
