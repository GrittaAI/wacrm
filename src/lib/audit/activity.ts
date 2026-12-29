// Shapes shared by the activity log API and screen.

export interface ActivityEntry {
  id: number | string
  occurred_at: string
  actor_user_id: string | null
  actor_name: string | null
  actor_role: string | null
  action: string
  category: string
  record_table: string | null
  record_id: string | null
  record_label: string | null
  /** field -> [before, after]; null on the side that doesn't exist. */
  changes: Record<string, unknown> | null
  ip: string | null
  user_agent: string | null
  owner_only: boolean
  /** No person: who the system acted for (migration 078), or null for "System". */
  actor_kind?: 'automation' | 'ai' | 'website_form' | 'google_sheet' | null
  /** The automation's name, with actor_kind 'automation'. */
  actor_label?: string | null
}

export const ACTIVITY_CATEGORIES = [
  'contacts',
  'chats',
  'deals',
  'clients',
  'broadcasts',
  'automations',
  'flows',
  'templates',
  'quick_replies',
  'fields',
  'tags',
  'team',
  'settings',
  'whatsapp',
  'ai',
  'api',
  'security',
] as const

export const ACTIVITY_ACTIONS = [
  'create',
  'update',
  // A card moved up or down inside its stage (migration 076).
  'reorder',
  'delete',
  // A tag put on or taken off a contact (migration 078).
  'tag_added',
  'tag_removed',
  'role_changed',
  'member_joined',
  'member_left',
  'signed_in',
  'exported',
  'access_denied',
] as const

/** Field names from the database, readable. */
export function fieldLabel(field: string): string {
  const s = field.replace(/_id$/, '').replace(/_/g, ' ')
  return s.charAt(0).toUpperCase() + s.slice(1)
}

/** One value as short text for the screen and the download. */
export function valueText(v: unknown): string {
  if (v === null || v === undefined) return ''
  if (typeof v === 'string') return v
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  return JSON.stringify(v)
}

/** Field changes as [field, before, after], skipping malformed entries. */
export function changeList(changes: ActivityEntry['changes']): Array<[string, string, string]> {
  if (!changes || typeof changes !== 'object') return []
  const out: Array<[string, string, string]> = []
  for (const [k, v] of Object.entries(changes)) {
    if (Array.isArray(v) && v.length === 2) out.push([k, valueText(v[0]), valueText(v[1])])
    else out.push([k, '', valueText(v)])
  }
  return out
}

function csvCell(v: string): string {
  // Neutralise spreadsheet formulas (=, +, -, @) and quote everything.
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v
  return `"${safe.replace(/"/g, '""')}"`
}

export function activityCsv(rows: ActivityEntry[]): string {
  const head = ['When (UTC)', 'Who', 'Role', 'Action', 'Area', 'Record', 'Changes', 'IP', 'Device']
  const lines = [head.map(csvCell).join(',')]
  for (const r of rows) {
    const changes = changeList(r.changes)
      .map(([f, a, b]) => `${fieldLabel(f)}: ${a || '-'} -> ${b || '-'}`)
      .join('; ')
    lines.push(
      [
        r.occurred_at,
        r.actor_name ??
          (r.actor_user_id
            ? r.actor_user_id
            : r.actor_kind === 'automation'
              ? `Automation: ${r.actor_label ?? ''}`
              : r.actor_kind === 'ai'
                ? 'AI reply'
                : r.actor_kind === 'website_form'
                  ? 'Website form'
                : r.actor_kind === 'google_sheet'
                  ? 'Google Sheet'
                : 'System'),
        r.actor_role ?? '',
        r.action,
        r.category,
        r.record_label ?? r.record_id ?? '',
        changes,
        r.ip ?? '',
        r.user_agent ?? '',
      ]
        .map((c) => csvCell(String(c)))
        .join(','),
    )
  }
  return lines.join('\r\n') + '\r\n'
}
