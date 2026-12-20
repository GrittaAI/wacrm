// ============================================================
// Choosing an agent for the "Assign conversation" automation step.
//
// Modes:
//   specific    — always the configured agent
//   least_busy  — the pool member with the fewest open (open/pending)
//                 conversations right now
//   round_robin — the pool member with the fewest conversations
//                 assigned overall, so new chats are shared out evenly
//                 over time
//
// The pool is `agent_ids` when set, else every owner/admin/agent of the
// account (viewers can't reply). With `only_online`, members whose
// presence heartbeat is live ('online') are preferred; if nobody is
// online the whole pool is used, so a chat is never left unassigned
// just because the team is away. Ties go to the member who has waited
// longest for a chat, then to user id, so the choice is stable.
// ============================================================

import type { DataClient } from '@/lib/data'
import type { AssignConversationStepConfig } from '@/types'
import { derivePresence, type StoredPresence } from '@/lib/presence'
import { isOutOfOffice } from '@/lib/out-of-office'

export interface AgentLoad {
  userId: string
  /** Conversations currently open or pending. */
  open: number
  /** Conversations ever assigned (any status). */
  total: number
  /** Newest assigned conversation's last activity, ISO; null if none. */
  lastAssignedAt: string | null
  online: boolean
}

export const ASSIGNABLE_ROLES = ['owner', 'admin', 'agent']

/** Pure choice among candidates; null when the pool is empty. */
export function pickAgent(
  mode: 'least_busy' | 'round_robin',
  candidates: AgentLoad[],
  onlyOnline: boolean
): string | null {
  if (candidates.length === 0) return null
  const online = candidates.filter((c) => c.online)
  const pool = onlyOnline && online.length > 0 ? online : candidates
  const key = (c: AgentLoad) => (mode === 'least_busy' ? c.open : c.total)
  const sorted = [...pool].sort(
    (a, b) =>
      key(a) - key(b) ||
      // Longest without a chat first; never-assigned members lead.
      (a.lastAssignedAt ?? '').localeCompare(b.lastAssignedAt ?? '') ||
      a.userId.localeCompare(b.userId)
  )
  return sorted[0].userId
}

/** Resolve the agent for one assign step. Null = nobody to assign. */
export async function resolveAssignee(
  db: DataClient,
  accountId: string,
  cfg: AssignConversationStepConfig,
  now: number = Date.now()
): Promise<string | null> {
  if (cfg.mode === 'specific' && !cfg.agent_id) return null

  const { data: members, error } = await db
    .from('profiles')
    .select('user_id, account_role, out_of_office_until')
    .eq('account_id', accountId)
  if (error) throw new Error(error.message)

  if (cfg.mode === 'specific') {
    // The configured agent may have left the account or been made a
    // viewer since the automation was saved. Assigning them would hand
    // the chat to someone who can't see or answer it, so leave it
    // unassigned instead.
    const stillAssignable = (members ?? []).some(
      (m) =>
        m.user_id === cfg.agent_id &&
        ASSIGNABLE_ROLES.includes(m.account_role as string)
    )
    return stillAssignable ? (cfg.agent_id as string) : null
  }

  const wanted = new Set(cfg.agent_ids?.filter(Boolean) ?? [])
  const pool = (members ?? [])
    .filter((m) => ASSIGNABLE_ROLES.includes(m.account_role as string))
    .filter((m) => !isOutOfOffice(m.out_of_office_until as string | null, now))
    .map((m) => m.user_id as string)
    .filter((id) => wanted.size === 0 || wanted.has(id))
  if (pool.length === 0) return null

  const loads = await loadAgentLoads(db, accountId, pool, !!cfg.only_online, now)

  const mode = cfg.mode === 'least_busy' ? 'least_busy' : 'round_robin'
  return pickAgent(mode, loads, !!cfg.only_online)
}

/** Current load (and, if asked, presence) for each member of `pool`. */
export async function loadAgentLoads(
  db: DataClient,
  accountId: string,
  pool: string[],
  withPresence: boolean,
  now: number
): Promise<AgentLoad[]> {
  const [{ data: convs, error: convErr }, { data: presence }] = await Promise.all([
    db
      .from('conversations')
      .select('assigned_agent_id, status, updated_at')
      .eq('account_id', accountId)
      .in('assigned_agent_id', pool),
    withPresence
      ? db
          .from('member_presence')
          .select('user_id, status, last_seen_at')
          .eq('account_id', accountId)
          .in('user_id', pool)
      : Promise.resolve({ data: [] as { user_id: string; status: string; last_seen_at: string }[] }),
  ])
  if (convErr) throw new Error(convErr.message)

  const loads = new Map<string, AgentLoad>(
    pool.map((id) => [id, { userId: id, open: 0, total: 0, lastAssignedAt: null, online: false }])
  )
  for (const c of convs ?? []) {
    const load = loads.get(c.assigned_agent_id as string)
    if (!load) continue
    load.total++
    if (c.status === 'open' || c.status === 'pending') load.open++
    const at = c.updated_at as string | null
    if (at && (!load.lastAssignedAt || at > load.lastAssignedAt)) load.lastAssignedAt = at
  }
  for (const p of presence ?? []) {
    const load = loads.get(p.user_id as string)
    if (load) load.online = derivePresence(p.status as StoredPresence, p.last_seen_at as string, now) === 'online'
  }
  return [...loads.values()]
}
