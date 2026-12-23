// ============================================================
// Auto-assign: route an unassigned inbound chat to an agent.
//
// An admin turns it on in Settings > Inbox (accounts.auto_assign,
// migration 067). When a customer writes into a conversation nobody
// owns, the webhook calls autoAssignConversation:
//
//   1. Country rules first. The contact's phone (digits, country code
//      first) is matched against each rule's calling codes; the longest
//      matching code wins, so "1" and "1876" can both exist. The chat
//      goes to one of that rule's agents.
//   2. Otherwise, or when every agent of the matching rule is out of
//      office, the chat goes to the general pool (`agent_ids`, or every
//      owner/admin/agent when empty).
//
// Within the chosen group the agent is picked the same way as the
// "Assign conversation" automation step (see automations/assign.ts):
// round robin = fewest chats overall, least busy = fewest open chats,
// and with only_online, members online right now are preferred.
//
// Members who are out of office (profiles.out_of_office_until in the
// future) and viewers are never picked. When nobody is left the chat
// stays unassigned, for an admin to route by hand.
// ============================================================

import type { DataClient } from '@/lib/data'
import { ASSIGNABLE_ROLES, loadAgentLoads, pickAgent } from '@/lib/automations/assign'
import { isOutOfOffice } from '@/lib/out-of-office'
import {
  matchCountryRule,
  normalizeAutoAssign,
  type AutoAssignSettings,
} from './auto-assign-settings'

export * from './auto-assign-settings'

/**
 * Choose the agent for a chat from `phone`. Pure apart from the reads;
 * null when nobody can take it.
 */
export async function chooseAutoAssignee(
  db: DataClient,
  accountId: string,
  settings: AutoAssignSettings,
  phone: string | null | undefined,
  now: number = Date.now()
): Promise<string | null> {
  const { data: members, error } = await db
    .from('profiles')
    .select('user_id, account_role, out_of_office_until')
    .eq('account_id', accountId)
  if (error) throw new Error(error.message)

  const available = new Set(
    (members ?? [])
      .filter((m) => ASSIGNABLE_ROLES.includes(m.account_role as string))
      .filter((m) => !isOutOfOffice(m.out_of_office_until as string | null, now))
      .map((m) => m.user_id as string)
  )
  if (available.size === 0) return null

  const inPool = (ids: string[]) => ids.filter((id) => available.has(id))

  const rule = matchCountryRule(phone, settings.country_rules)
  const groups: string[][] = []
  if (rule) groups.push(inPool(rule.agent_ids))
  groups.push(settings.agent_ids.length > 0 ? inPool(settings.agent_ids) : [...available])

  for (const pool of groups) {
    if (pool.length === 0) continue
    const loads = await loadAgentLoads(db, accountId, pool, settings.only_online, now)
    const picked = pickAgent(settings.mode, loads, settings.only_online)
    if (picked) return picked
  }
  return null
}

/**
 * Assign an unassigned conversation per the account's rules. Returns
 * the agent it was given to, or null (rules off, nobody available,
 * already assigned, or someone assigned it in the meantime). Never
 * throws: routing must not break message intake.
 */
export async function autoAssignConversation(
  db: DataClient,
  accountId: string,
  conversation: { id: string; assigned_agent_id?: string | null },
  phone: string | null | undefined,
  now: number = Date.now()
): Promise<string | null> {
  if (conversation.assigned_agent_id) return null
  try {
    const { data: account, error } = await db
      .from('accounts')
      .select('auto_assign')
      .eq('id', accountId)
      .maybeSingle()
    if (error) throw new Error(error.message)
    const settings = normalizeAutoAssign(account?.auto_assign)
    if (!settings.enabled) return null

    const agentId = await chooseAutoAssignee(db, accountId, settings, phone, now)
    if (!agentId) return null

    // Only if still unassigned: an admin (or a second message being
    // processed at the same time) may have got there first.
    const { data: updated, error: updErr } = await db
      .from('conversations')
      .update({ assigned_agent_id: agentId })
      .eq('id', conversation.id)
      .is('assigned_agent_id', null)
      .select('id')
    if (updErr) throw new Error(updErr.message)
    if (!updated || updated.length === 0) return null

    conversation.assigned_agent_id = agentId
    return agentId
  } catch (err) {
    console.error('[auto-assign] failed:', err)
    return null
  }
}

/**
 * Give a chat the AI just handed off to the next available agent, using
 * the account's auto-assign pool, country rules and mode, whether or not
 * auto-assign is switched on for new chats. Agents see only chats
 * assigned to them (migration 065), so a hand-off left unassigned would
 * be visible to owners and admins only. Returns the agent, or null when
 * nobody can take it or the chat already has an owner. Never throws.
 */
export async function assignHandoffConversation(
  db: DataClient,
  accountId: string,
  conversationId: string,
  contactId: string,
  now: number = Date.now()
): Promise<string | null> {
  try {
    const [{ data: account, error: accErr }, { data: contact, error: ctErr }] = await Promise.all([
      db.from('accounts').select('auto_assign').eq('id', accountId).maybeSingle(),
      db.from('contacts').select('phone').eq('id', contactId).maybeSingle(),
    ])
    if (accErr) throw new Error(accErr.message)
    if (ctErr) throw new Error(ctErr.message)
    const settings = normalizeAutoAssign(account?.auto_assign)

    const agentId = await chooseAutoAssignee(db, accountId, settings, contact?.phone as string | null, now)
    if (!agentId) return null

    const { data: updated, error: updErr } = await db
      .from('conversations')
      .update({ assigned_agent_id: agentId })
      .eq('id', conversationId)
      .is('assigned_agent_id', null)
      .select('id')
    if (updErr) throw new Error(updErr.message)
    return updated && updated.length > 0 ? agentId : null
  } catch (err) {
    console.error('[auto-assign] hand-off routing failed:', err)
    return null
  }
}
