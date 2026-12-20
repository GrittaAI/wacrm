// Auto-assign rules as stored in accounts.auto_assign (migration 067).
// Pure, no I/O: shared by the webhook (auto-assign.ts) and the
// Settings > Inbox card.

export type AutoAssignMode = 'round_robin' | 'least_busy'

export interface CountryRule {
  /** Calling codes, digits only, e.g. ["91"] or ["1876"]. */
  codes: string[]
  agent_ids: string[]
}

export interface AutoAssignSettings {
  enabled: boolean
  mode: AutoAssignMode
  only_online: boolean
  /** General pool. Empty = every owner, admin and agent. */
  agent_ids: string[]
  country_rules: CountryRule[]
}

export const DEFAULT_AUTO_ASSIGN: AutoAssignSettings = {
  enabled: false,
  mode: 'round_robin',
  only_online: false,
  agent_ids: [],
  country_rules: [],
}

const digits = (s: unknown) => String(s ?? '').replace(/\D/g, '')

/** Read whatever is stored (possibly `{}` or older shapes) safely. */
export function normalizeAutoAssign(raw: unknown): AutoAssignSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const ids = (v: unknown) =>
    Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && x !== ''))] : []
  const rules = Array.isArray(r.country_rules) ? r.country_rules : []
  return {
    enabled: r.enabled === true,
    mode: r.mode === 'least_busy' ? 'least_busy' : 'round_robin',
    only_online: r.only_online === true,
    agent_ids: ids(r.agent_ids),
    country_rules: rules
      .map((x) => {
        const rule = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>
        const codes = Array.isArray(rule.codes)
          ? [...new Set(rule.codes.map(digits).filter((c) => c.length >= 1 && c.length <= 4))]
          : []
        return { codes, agent_ids: ids(rule.agent_ids) }
      })
      .filter((rule) => rule.codes.length > 0 && rule.agent_ids.length > 0),
  }
}

/** The rule whose calling code is the longest prefix of `phone`. */
export function matchCountryRule(phone: string | null | undefined, rules: CountryRule[]): CountryRule | null {
  const p = digits(phone)
  if (!p) return null
  let best: CountryRule | null = null
  let bestLen = 0
  for (const rule of rules) {
    for (const code of rule.codes) {
      if (code.length > bestLen && p.startsWith(code)) {
        best = rule
        bestLen = code.length
      }
    }
  }
  return best
}

